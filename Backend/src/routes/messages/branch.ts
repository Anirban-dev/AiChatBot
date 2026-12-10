// src/routes/messages/branch.ts
//
// Handles branch creation: creating a new AI conversation branch from a given
// message.
//
// A "branch" is a new user message with the same parentId as the original
// message being branched from, plus a full context window so the AI has
// the proper history up to that branch point.
//
import { Router, Response } from 'express'
import { createParser } from 'eventsource-parser'
import { Message } from '../../models/msg'
import { AuthRequest } from '../../middleware/auth'
import { midLimiter } from '../../utils/ratelimitHelper'

const router = Router({ mergeParams: true })

const CONTEXT_LIMIT = 100

/**
 * Walk backwards from a parentId, collecting context for a branch.
 * Only follows main-timeline messages (threadRootId === null/undefined).
 */
async function buildBranchContext(parentId: string | null): Promise<any[]> {
  const ctx: any[] = []
  let currentId: string | null | undefined = parentId
  while (currentId && ctx.length < CONTEXT_LIMIT) {
    const msg: any = await Message.findById(currentId)
    if (!msg) break
    // Only main-timeline messages go into branch context
    if (!msg.threadRootId) {
      ctx.unshift(msg)
    }
    currentId = msg.parentId ?? null
  }
  return ctx
}

/**
 * Walk backwards from a parentId within a specific thread,
 * then append main-timeline context up to the thread anchor.
 */
async function buildThreadBranchContext(
  parentId: string | null,
  threadRootId: string
): Promise<any[]> {
  // Phase 1: thread replies up to the branch point
  const threadReplies: any[] = []
  let currentId: string | null | undefined = parentId
  while (currentId) {
    const msg: any = await Message.findById(currentId)
    if (!msg) break
    if (String(msg.threadRootId) !== String(threadRootId)) break
    threadReplies.unshift(msg)
    currentId = msg.parentId ?? null
  }

  // Phase 2: main-timeline context up to the anchor
  const mainCtx: any[] = []
  const anchorMsg = await Message.findById(threadRootId)
  if (anchorMsg) {
    mainCtx.unshift(anchorMsg)
    let walkId = anchorMsg.parentId
    while (walkId && mainCtx.length + threadReplies.length < CONTEXT_LIMIT) {
      const msg: any = await Message.findById(walkId)
      if (!msg) break
      if (!msg.threadRootId) mainCtx.unshift(msg)
      walkId = msg.parentId
    }
  }

  return [...mainCtx, ...threadReplies]
}

// ─── POST /:msgId/branch ──────────────────────────────────────────────────────
//
// Creates a new branch from the given message. The new user message gets the
// same parentId as the original (so they are siblings in the tree), and the
// AI receives the full context up to that point.
//
router.post('/:msgId/branch', midLimiter, async (req: AuthRequest<{ chatId: string; msgId: string }>, res: Response) => {
  const { msgId } = req.params
  const { content, model = 'small', fileInfo, file, researchPaperMode = false } = req.body
  const chatId = req.params.chatId
  const userId = req.userId!

  if (!content && !file) return res.status(400).json({ error: 'Content is required' })

  const validTiers = ['small', 'large', 'thinking', 'critiq']
  const targetTier = validTiers.includes(model) ? model : 'small'
  const researchPapersOnly = targetTier !== 'small' && Boolean(researchPaperMode)

  try {
    // Chat ownership was already verified by requireChatParam in the parent router.
    const originalMsg = await Message.findOne({ _id: msgId, chatId })
    if (!originalMsg) return res.status(404).json({ error: 'Message not found' })

    // The branch point parent: the original message's own parent.
    // This makes the new message a sibling to the original.
    // If the original has no parent (it's the first message), parentId stays null.
    const branchParentId = originalMsg.parentId ?? null
    const threadRootId   = (originalMsg as any).threadRootId ?? null
    const threadHeadId   = threadRootId
      ? ((originalMsg as any).threadHeadId || (String(branchParentId) === String(threadRootId) ? String(originalMsg._id) : null))
      : null

    // Build context up to the branch point (not including the original msg itself)
    const previousMessages = threadRootId
      ? await buildThreadBranchContext(branchParentId?.toString() ?? null, String(threadRootId))
      : await buildBranchContext(branchParentId?.toString() ?? null)

    // Create the new branched user message
    const newUserMessage = await Message.create({
      chatId,
      role: 'user',
      content,
      fileInfo,
      file,
      parentId: branchParentId,
      threadRootId: threadRootId,
      threadHeadId: threadHeadId,
    })

    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    if (res.flushHeaders) res.flushHeaders()

    res.write(`event: userMessage\ndata: ${JSON.stringify(newUserMessage)}\n\n`)

    // Call AI with the correct context window
    const response = await fetch(`${process.env.AI_API}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connection': 'keep-alive',
        'X-User-Id': userId,
        'X-Chat-Id': chatId,
      },
      body: JSON.stringify({
        message: content,
        fileInfo,
        file,
        chat_id: chatId,
        mode: targetTier,
        research_paper_mode: researchPapersOnly,
        activePath: previousMessages.map((m: any) => ({
          role: m.role,
          content: m.content,
          fileInfo: m.fileInfo,
          file: m.file,
        })),
      }),
    })

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}))
      const errMsg  = errBody?.detail ?? errBody?.error ?? `AI API error ${response.status}`
      res.write(`event: error\ndata: ${JSON.stringify({ message: errMsg })}\n\n`)
      return res.end()
    }

    if (!response.body) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: 'AI API returned empty body' })}\n\n`)
      return res.end()
    }

    // Stream the AI response
    const reader  = response.body.getReader()
    const decoder = new TextDecoder()
    let fullContent      = ''
    let reasoningContent = ''
    const activeToolCalls: Record<string, unknown>[] = []
    let isAborted  = false
    let isFinished = false

    res.on('close', () => {
      if (!isFinished) {
        isAborted = true
        fetch(`${process.env.AI_API}/stop`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ chat_id: chatId }),
        }).catch(err => console.error('Failed to call stop on client disconnect (branch):', err))
      }
    })

    function isToolCallPayload(data: string): boolean {
      try {
        const parsed = JSON.parse(data)
        return !!(parsed?.tool_call || parsed?.type === 'tool_call' || parsed?.functionCall)
      } catch { return false }
    }

    const parser = createParser({
      onEvent(event: { event?: string; data?: string }) {
        const evt = event.event
        const data = event.data

        if (evt === 'error' || data?.startsWith('ERROR:')) {
          res.write(`event: error\ndata: ${data ?? JSON.stringify({ message: 'Stream error' })}\n\n`)
          return
        }

        if (data && isToolCallPayload(data)) {
          try {
            const toolPayload = JSON.parse(data)
            const tc = toolPayload.tool_call ?? toolPayload.functionCall ?? toolPayload
            const toolId = tc?.id ?? 'unknown'
            const toolName = tc?.name ?? tc?.functionName ?? 'unknown'
            const toolStatus = toolPayload.status ?? 'running'
            const toolResult = toolPayload.result ?? ''
            const toolError = toolPayload.error ?? ''
            const existingIdx = activeToolCalls.findIndex((item: any) => item.id === toolId)
            const prev = existingIdx > -1 ? activeToolCalls[existingIdx] : undefined
            const toolCode = typeof toolPayload.code === 'string' ? toolPayload.code : prev?.code
            const toolUrls = Array.isArray(toolPayload.urls) ? toolPayload.urls : prev?.urls

            const entry = {
              id: toolId,
              name: toolName,
              status: toolStatus,
              result: toolResult,
              error: toolError,
              ...(toolCode !== undefined ? { code: toolCode } : {}),
              ...(toolUrls !== undefined ? { urls: toolUrls } : {}),
            }
            if (existingIdx > -1) {
              activeToolCalls[existingIdx] = entry
            } else {
              activeToolCalls.push(entry)
            }
            res.write(`event: tool\ndata: ${JSON.stringify({
              tool: toolName,
              id: toolId,
              status: toolStatus,
              result: toolResult,
              error: toolError,
              ...(toolCode !== undefined ? { code: toolCode } : {}),
              ...(toolUrls !== undefined ? { urls: toolUrls } : {}),
            })}\n\n`)
          } catch (e) {
            console.error('Failed to parse tool call payload (branch):', e)
          }
          return
        }

        if (data) {
          try {
            const parsed = JSON.parse(data)
            if (typeof parsed?.reasoning_token === 'string') {
              reasoningContent += parsed.reasoning_token
              res.write(`event: reasoning\ndata: ${JSON.stringify({ token: parsed.reasoning_token })}\n\n`)
            } else if (typeof parsed?.token === 'string') {
              fullContent += parsed.token
              res.write(`event: token\ndata: ${JSON.stringify({ token: parsed.token })}\n\n`)
            } else {
              fullContent += data
              res.write(`event: token\ndata: ${JSON.stringify({ token: data })}\n\n`)
            }
          } catch {
            fullContent += data
            res.write(`event: token\ndata: ${JSON.stringify({ token: data })}\n\n`)
          }
        }
      },
    })

    let streamAborted = false
    try {
      while (true) {
        if (isAborted || res.destroyed) {
          try { await reader.cancel() } catch {}
          break
        }
        const { done, value } = await reader.read()
        if (done) {
          const tail = decoder.decode()
          if (tail) parser.feed(tail)
          parser.feed('\n\n')
          break
        }
        const chunkText = decoder.decode(value, { stream: true })
        if (chunkText) parser.feed(chunkText)
      }
    } catch {
      streamAborted = true
    }

    if (fullContent.trim() || reasoningContent.trim() || activeToolCalls.length > 0) {
      const wasStopped = Boolean(isAborted || res.destroyed || streamAborted)
      const persistedContent = fullContent.trim()
        || (activeToolCalls.length > 0 ? '[Executed Tool Action]' : '')
      const assistantMsg = await Message.create({
        chatId,
        role: 'assistant',
        content: persistedContent,
        reasoning: reasoningContent || undefined,
        stopped: wasStopped,
        toolCalls: activeToolCalls,
        parentId: String(newUserMessage._id),
        threadRootId: threadRootId,
        threadHeadId: threadHeadId,
      })
      isFinished = true
      if (!wasStopped) {
        res.write(`event: done\ndata: ${JSON.stringify(assistantMsg)}\n\n`)
      }
    }

    res.end()
  } catch (err) {
    console.error('Branch Endpoint Error:', err)
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Failed to create message branch' })
    }
    res.write(`event: error\ndata: ${JSON.stringify({ message: 'Branch stream interrupted' })}\n\n`)
    res.end()
  }
})

export default router
