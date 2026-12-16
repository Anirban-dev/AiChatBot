// src/routes/messages/toolResult.ts
//
// Browser Python results: the user's tab executes `run_python` with Pyodide
// (WebAssembly) and posts stdout/stderr here. AiCalls is already waiting on a
// future keyed by (chatId, toolCallId), so this endpoint only forwards the
// authenticated user's result to the internal AI service.
import { Router, Response } from 'express'
import { AuthRequest } from '../../middleware/auth'
import { midLimiter } from '../../utils/ratelimitHelper'

const router = Router({ mergeParams: true })

router.post('/tool-result/:toolCallId', midLimiter, async (req: AuthRequest<{ chatId: string; toolCallId: string }>, res: Response) => {
  const body = req.body ?? {}
  const { stdout = '', stderr = '', exitCode = 1, timedOut = false } = body

  if (typeof stdout !== 'string' || typeof stderr !== 'string') {
    return res.status(400).json({ error: 'stdout and stderr must be strings' })
  }

  const exit_code = Number.isInteger(exitCode) ? exitCode : 1

  try {
    const response = await fetch(`${process.env.AI_API}/tool-result`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': req.userId!,
        'X-Chat-Id': req.params.chatId,
      },
      body: JSON.stringify({
        chat_id: req.params.chatId,
        tool_call_id: req.params.toolCallId,
        stdout,
        stderr,
        exit_code,
        timed_out: Boolean(timedOut),
      }),
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      return res.status(502).json({
        error: `AI engine rejected the browser Python result${detail ? `: ${detail.slice(0, 200)}` : ''}`,
      })
    }

    return res.json({ ok: true })
  } catch (err) {
    console.error('Browser Python result proxy failed:', err)
    return res.status(502).json({ error: 'Could not reach the AI engine' })
  }
})

export default router
