import { useRef, useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, FileSpreadsheet, Image as ImageIcon, File as FileIcon } from 'lucide-react'
import { sendMsg, stopMsg, branchMsg, getMsgs } from '../../API/Msg'
import { runPythonInBrowser, reportPythonResult, warmUpPython } from '../../API/ClientPython'
import type { StreamMessage, ToolEventPayload, FileInfo } from '../../API/Msg'
import { uploadFile, deleteFileFromRAG } from '../../API/File'
import type { UploadResponse } from '../../API/File'
import { createChat } from '../../API/Chat'
import { useChatStore } from '../../Context/ChatContext'
import type { Message } from '../../Context/ChatContext'

const toErrorInfo = (err: unknown): { name: string; message: string } => {
  if (typeof err === 'object' && err !== null) {
    const e = err as { name?: unknown; message?: unknown }
    return {
      name: typeof e.name === 'string' ? e.name : '',
      message: typeof e.message === 'string' ? e.message : '',
    }
  }
  return { name: '', message: typeof err === 'string' ? err : '' }
}

// Token counting utility (approximate: 1 token ≈ 4 characters)
const MAX_TOKENS = 400
const TOKEN_CHAR_RATIO = 4

const countTokens = (text: string): number => {
  return Math.ceil(text.length / TOKEN_CHAR_RATIO)
}

const trimToTokenLimit = (text: string): string => {
  const tokenCount = countTokens(text)
  if (tokenCount <= MAX_TOKENS) {
    return text
  }
  // Trim to approximately 100 tokens
  const maxChars = MAX_TOKENS * TOKEN_CHAR_RATIO
  return text.slice(0, maxChars)
}

export const useSendMessage = (chatId: string, vectorDBAvailable: boolean = false) => {
  const navigate = useNavigate()
  const [input, _setInput] = useState('')
  const inputRef = useRef('')
  const setInput = (value: string | ((prev: string) => string)) => {
    _setInput((prev) => {
      const next = typeof value === 'function' ? (value as (prev: string) => string)(prev) : value
      inputRef.current = next
      return next
    })
  }
  const {
    getMessages,
    setMessages,
    appendMessage,
    appendToken,
    appendReasoningToken,
    updateMessage,
    removeMessage,
    updateToolCall,
    isLoading,
    setLoading,
    activeNodeId,
    setActiveNodeId
  } = useChatStore()

  const messageAbortControllerRef = useRef<AbortController | null>(null)
  const uploadAbortControllerRef = useRef<AbortController | null>(null)

  const [uploading, setUploading] = useState(false)
  const uploadingRef = useRef(false)

  const setUploadingSync = (val: boolean) => {
    uploadingRef.current = val
    setUploading(val)
  }

  const currentFileName = useRef<string | null>(null)
  const [pendingCode, setPendingCode] = useState<{ name: string; content: string } | null>(null)
  const loading = isLoading(chatId)

  const [selectedModel, setSelectedModel] = useState<'small' | 'large' | 'thinking' | 'critiq'>('small')
  const [researchPaperMode, setResearchPaperMode] = useState(false)
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const clearError = () => setErrorMessage(null)

  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const previewUrlRef = useRef<string | null>(null)
  const inputContainerRef = useRef<HTMLDivElement | null>(null)

  const setPreviewUrlSync = (url: string | null) => {
    previewUrlRef.current = url
    setPreviewUrl(url)
  }

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    }
  }, [])

  const clearStaging = () => {
    setPendingFile(null)
    setPendingCode(null)
    setPreviewUrl(null)
  }

  const setCodeContext = (name: string, content: string) => {
    setPendingCode({ name, content })
  }

  const stopGeneration = async () => {
    if (uploadAbortControllerRef.current) {
      uploadAbortControllerRef.current.abort()
      uploadAbortControllerRef.current = null
    }
    if (messageAbortControllerRef.current) {
      messageAbortControllerRef.current.abort()
      messageAbortControllerRef.current = null
    }

    if (uploadingRef.current && currentFileName.current) {
      try {
        await deleteFileFromRAG(currentFileName.current, chatId)
      } catch (err) {
        console.error('Cleanup error:', err)
      } finally {
        setUploadingSync(false)
        currentFileName.current = null
      }
      setLoading(chatId, false)
      setActiveTool(null)
      return
    }

    try {
      await stopMsg(chatId)
    } catch (err) {
      console.error('Stop error:', err)
    } finally {
      setLoading(chatId, false)
      setActiveTool(null)
    }
  }

  // useSendMessage.ts
  const handleFileUpload = async (
    file: File,
    targetChatId: string,
    onUploaded: (data: UploadResponse) => void
  ): Promise<string | null> => {
    if (!file || !targetChatId || uploadingRef.current) return null
    setUploadingSync(true)
    currentFileName.current = file.name
    uploadAbortControllerRef.current = new AbortController()

    try {
      const res = await uploadFile(file, targetChatId, uploadAbortControllerRef.current.signal)
      if (res) {
        if (res.indexed === false) {
          console.warn('File saved but AI indexing failed:', res.indexWarning)
        }
        onUploaded(res)
      }
      return null
    } catch (err) {
      const error = toErrorInfo(err)
      const serverMsg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error
      if (error.name !== 'AbortError' && error.name !== 'CanceledError') {
        console.error(err)
        const message = serverMsg || error.message || 'File upload encountered an error.'
        setErrorMessage(message)
        return message
      }
      return null
    } finally {
      setUploadingSync(false)
      currentFileName.current = null
      uploadAbortControllerRef.current = null
    }
  }

  useEffect(() => {
    warmUpPython()
  }, [])

  const executeBrowserPython = async (targetChatId: string, toolCallId: string, code: string) => {
    let result
    try {
      result = await runPythonInBrowser(code)
    } catch (err) {
      const message = toErrorInfo(err).message || 'Browser Python sandbox failed.'
      setErrorMessage(message)
      result = { stdout: '', stderr: message, exit_code: 1, timed_out: false }
    }

    try {
      await reportPythonResult(targetChatId, toolCallId, result)
    } catch (err) {
      // A stopped stream (or a closed chat) has no pending call on the server;
      // log it instead of showing a second, confusing error to the user.
      console.warn('[ClientPython] Could not deliver the browser result:', toErrorInfo(err).message || err)
    }
  }

  const sendMessage = async (
    forcedContent?: string,
    passedChatId?: string,
    uploadedFileInfo?: FileInfo,
    uploadedFileContent?: string,
    optimisticMsgId?: string,
    customParentId?: string,
    customThreadRootId?: string
  ) => {
    const content = forcedContent ?? input.trim()
    if (!content && !uploadedFileInfo) return

    setInput('')
    const targetChatId = passedChatId || chatId
    setLoading(targetChatId, true)
    setErrorMessage(null)
    setActiveTool(null)

    let effectiveOptimisticId = optimisticMsgId
    if (!effectiveOptimisticId) {
      effectiveOptimisticId = crypto.randomUUID()
      appendMessage(targetChatId, {
        _id: effectiveOptimisticId,
        role: 'user',
        content: content || '',
        fileInfo: uploadedFileInfo,
        file: uploadedFileContent,
        parentId: customParentId || null,
        threadRootId: customThreadRootId || null,
        threadHeadId: customThreadRootId ? effectiveOptimisticId : null,
        createdAt: new Date().toISOString()
      })
      if (!customThreadRootId) {
        setActiveNodeId(targetChatId, effectiveOptimisticId)
      }
    }

    messageAbortControllerRef.current = new AbortController()
    const streamingId = crypto.randomUUID()
    let currentUserMsgId = effectiveOptimisticId
    // Whether the server confirmed & persisted the user message. If it never
    // did (pre-stream errors: 503 not-configured, 429 quota, provider down),
    // we keep the local bubble flagged as failed instead of deleting it.
    let userMsgPersisted = false

    try {
      await sendMsg(
        targetChatId,
        content,
        selectedModel,

        (token: string) => {
          setActiveTool(null)
          appendToken(targetChatId, streamingId, token, customThreadRootId, currentUserMsgId)
        },

        (userMsg: StreamMessage) => {
          userMsgPersisted = true
          const confirmedId = userMsg._id || effectiveOptimisticId || crypto.randomUUID()
          currentUserMsgId = confirmedId
          const confirmedMsg: Message = {
            _id: confirmedId,
            role: 'user',
            content: userMsg.content || uploadedFileContent || content,
            fileInfo: userMsg.fileInfo || uploadedFileInfo,
            file: userMsg.file ?? uploadedFileContent,
            parentId: userMsg.parentId !== undefined ? userMsg.parentId : (customParentId || null),
            threadRootId: userMsg.threadRootId !== undefined ? userMsg.threadRootId : (customThreadRootId || null),
            threadHeadId: userMsg.threadHeadId !== undefined ? userMsg.threadHeadId : (customThreadRootId ? (effectiveOptimisticId || confirmedId) : null),
            createdAt: userMsg.createdAt || new Date().toISOString()
          }
          if (effectiveOptimisticId) {
            updateMessage(targetChatId, effectiveOptimisticId, confirmedMsg)
          } else {
            appendMessage(targetChatId, confirmedMsg)
          }
          // Update the streaming assistant message's parentId to point to the confirmed user message id
          updateMessage(targetChatId, streamingId, { parentId: confirmedId })
        },

        (toolPayload: ToolEventPayload) => {
          const tool = toolPayload?.tool_call ?? toolPayload
          const toolName = tool?.name ?? tool?.tool ?? 'unknown'
          const toolId = tool?.id ?? toolName
          const status = toolPayload?.status ?? 'running'

          if (status === 'running') {
            setActiveTool(toolName)
            if (toolName === 'run_python' && typeof toolPayload?.code === 'string') {
              void executeBrowserPython(targetChatId, toolId, toolPayload.code)
            }
          } else {
            setActiveTool(null)
          }

          updateToolCall(targetChatId, streamingId, {
            id: toolId,
            name: toolName,
            status: status as 'running' | 'completed' | 'failed',
            result: toolPayload?.result,
            error: toolPayload?.error,
            code: typeof toolPayload?.code === 'string' ? toolPayload.code : undefined,
            urls: Array.isArray(toolPayload?.urls) ? toolPayload.urls : undefined,
          }, customThreadRootId, currentUserMsgId)
        },

        async (assistantMsg: StreamMessage) => {
          setActiveTool(null)
          updateMessage(targetChatId, streamingId, assistantMsg)
          const isThreadMessage = !!(assistantMsg.threadRootId || customThreadRootId)
          if (!isThreadMessage && targetChatId === chatId) {
            setActiveNodeId(targetChatId, assistantMsg._id || streamingId)
          }
          setLoading(targetChatId, false)
        },

        (errData: { type?: string; message: string; threadRootId?: string | null }) => {
          setActiveTool(null)
          removeMessage(targetChatId, streamingId)
          // The assistant stream was never persisted → drop it. The user message
          // only gets dropped if the server never confirmed it; otherwise keeping
          // it avoids "all messages gone" on quota / provider failures.
          if (!userMsgPersisted && effectiveOptimisticId) {
            updateMessage(targetChatId, effectiveOptimisticId, { failed: true })
          }
          setErrorMessage(errData.message || 'A streaming worker pipeline exception occurred.')
          setLoading(targetChatId, false)
          if (targetChatId === chatId) {
            setLoading(chatId, false)
          }
        },

        messageAbortControllerRef.current.signal,

        (reasoningToken: string) => {
          setActiveTool(null)
          appendReasoningToken(targetChatId, streamingId, reasoningToken, customThreadRootId, currentUserMsgId)
        },

        uploadedFileInfo,
        uploadedFileContent,
        customParentId,
        customThreadRootId,
        selectedModel !== 'small' && researchPaperMode
      )
    } catch (err) {
      // Network drops (internet disconnect) throw TypeError/NetworkError — treat
      // these like an abort: clean up silently so the user can retry immediately
      // without being blocked by the error banner.
      const error = toErrorInfo(err)
      const isNetworkError = error.name === 'TypeError' || error.name === 'NetworkError' || error.message === 'Failed to fetch'
      if (error.name !== 'AbortError' && !isNetworkError) {
        console.error(err)
        setErrorMessage(error.message || 'An unexpected engine execution fault occurred.')
      } else {
        console.warn('[useSendMessage] Stream interrupted (network/abort):', error.message)
      }
      if (error.name === 'AbortError') {
        const existingStream = getMessages(targetChatId).find((m) => m._id === streamingId)
        if (existingStream) {
          updateMessage(targetChatId, streamingId, { stopped: true })
        } else if (userMsgPersisted) {
          appendMessage(targetChatId, {
            _id: streamingId,
            role: 'assistant',
            content: '',
            stopped: true,
            parentId: currentUserMsgId,
            threadRootId: customThreadRootId || null,
            createdAt: new Date().toISOString(),
          })
          if (!customThreadRootId && targetChatId === chatId) {
            setActiveNodeId(targetChatId, streamingId)
          }
        }
      }
      setActiveTool(null)
      if (!userMsgPersisted && effectiveOptimisticId) {
        updateMessage(targetChatId, effectiveOptimisticId, { failed: true })
      }
      setLoading(targetChatId, false)
      setLoading(chatId, false)
    }
  }

  const branchMessage = async (
    originalMsgId: string,
    forcedContent?: string,
    passedChatId?: string,
    uploadedFileInfo?: FileInfo,
    uploadedFileContent?: string,
  ) => {
    const content = forcedContent ?? input.trim()
    if (!content && !uploadedFileInfo) return

    setInput('')
    const targetChatId = passedChatId || chatId
    setLoading(targetChatId, true)
    setErrorMessage(null)
    setActiveTool(null)

    const allMsgs = getMessages(targetChatId)
    const origMsg = allMsgs.find((m) => m._id === originalMsgId)
    const branchParentId = origMsg?.parentId || null
    const threadRootId = origMsg?.threadRootId || null

    const optimisticId = crypto.randomUUID()
    let currentUserMsgId: string = optimisticId

    appendMessage(targetChatId, {
      _id: optimisticId,
      role: 'user',
      content: content || '',
      fileInfo: uploadedFileInfo,
      file: uploadedFileContent,
      parentId: branchParentId,
      threadRootId,
      createdAt: new Date().toISOString()
    })

    if (!threadRootId) {
      setActiveNodeId(targetChatId, optimisticId)
    }

    messageAbortControllerRef.current = new AbortController()
    const streamingId = crypto.randomUUID()
    // Whether the server confirmed & persisted this branched user message.
    let userMsgPersisted = false

    try {
      await branchMsg(
        targetChatId,
        originalMsgId,
        content,
        selectedModel,

        (token: string) => {
          setActiveTool(null)
          appendToken(targetChatId, streamingId, token, threadRootId, currentUserMsgId)
        },

        (userMsg: StreamMessage) => {
          userMsgPersisted = true
          const confirmedId = userMsg._id || optimisticId || crypto.randomUUID()
          currentUserMsgId = confirmedId
          const confirmedMsg: Message = {
            _id: confirmedId,
            role: 'user',
            content: userMsg.content || content,
            fileInfo: userMsg.fileInfo || uploadedFileInfo,
            file: userMsg.file ?? uploadedFileContent,
            parentId: userMsg.parentId !== undefined ? userMsg.parentId : branchParentId,
            threadRootId: userMsg.threadRootId !== undefined ? userMsg.threadRootId : threadRootId,
            createdAt: userMsg.createdAt || new Date().toISOString()
          }
          updateMessage(targetChatId, optimisticId, confirmedMsg)
          updateMessage(targetChatId, streamingId, { parentId: confirmedId })
        },

        (toolPayload: ToolEventPayload) => {
          const tool = toolPayload?.tool_call ?? toolPayload
          const toolName = tool?.name ?? tool?.tool ?? 'unknown'
          const toolId = tool?.id ?? toolName
          const status = toolPayload?.status ?? 'running'
          if (status === 'running') {
            setActiveTool(toolName)
            if (toolName === 'run_python' && typeof toolPayload?.code === 'string') {
              void executeBrowserPython(targetChatId, toolId, toolPayload.code)
            }
          } else {
            setActiveTool(null)
          }
          updateToolCall(targetChatId, streamingId, {
            id: toolId, name: toolName,
            status: status as 'running' | 'completed' | 'failed',
            result: toolPayload?.result, error: toolPayload?.error,
            code: typeof toolPayload?.code === 'string' ? toolPayload.code : undefined,
            urls: Array.isArray(toolPayload?.urls) ? toolPayload.urls : undefined,
          }, threadRootId, currentUserMsgId)
        },

        async (assistantMsg: StreamMessage) => {
          setActiveTool(null)
          updateMessage(targetChatId, streamingId, assistantMsg)
          if (!assistantMsg.threadRootId && targetChatId === chatId) {
            setActiveNodeId(targetChatId, assistantMsg._id || streamingId)
          }
          setLoading(targetChatId, false)
        },

        (errData: { type?: string; message: string }) => {
          setActiveTool(null)
          removeMessage(targetChatId, streamingId)
          if (!userMsgPersisted) {
            updateMessage(targetChatId, optimisticId, { failed: true })
          }
          setErrorMessage(errData.message || 'Branch streaming error.')
          setLoading(targetChatId, false)
        },

        messageAbortControllerRef.current.signal,

        (reasoningToken: string) => {
          setActiveTool(null)
          appendReasoningToken(targetChatId, streamingId, reasoningToken, threadRootId, currentUserMsgId)
        },

        uploadedFileInfo,
        uploadedFileContent,
        selectedModel !== 'small' && researchPaperMode
      )
    } catch (err) {
      const error = toErrorInfo(err)
      const isNetworkError = error.name === 'TypeError' || error.name === 'NetworkError' || error.message === 'Failed to fetch'
      if (error.name !== 'AbortError' && !isNetworkError) {
        console.error(err)
        setErrorMessage(error.message || 'An unexpected branch error occurred.')
      } else {
        console.warn('[useSendMessage] Branch stream interrupted (network/abort):', error.message)
      }
      if (error.name === 'AbortError') {
        const existingStream = getMessages(targetChatId).find((m) => m._id === streamingId)
        if (existingStream) {
          updateMessage(targetChatId, streamingId, { stopped: true })
        } else if (userMsgPersisted) {
          appendMessage(targetChatId, {
            _id: streamingId,
            role: 'assistant',
            content: '',
            stopped: true,
            parentId: currentUserMsgId,
            threadRootId: threadRootId || null,
            createdAt: new Date().toISOString(),
          })
          if (!threadRootId && targetChatId === chatId) {
            setActiveNodeId(targetChatId, streamingId)
          }
        }
      }
      setActiveTool(null)
      if (!userMsgPersisted) {
        updateMessage(targetChatId, optimisticId, { failed: true })
      }
      setLoading(targetChatId, false)
    }
  }

  const handleSendAction = async (customParentId?: string | unknown, customThreadRootId?: string) => {
    // Guard: when used as onClick handler, React passes the MouseEvent as first arg.
    const parentIdArg = typeof customParentId === 'string' ? customParentId : undefined
    const threadRootIdArg = typeof customThreadRootId === 'string' ? customThreadRootId : undefined
    let cachedInput = (inputRef.current || input).trim()
    let fileToUpload = pendingFile

    if (loading || uploadingRef.current) return

    if (!fileToUpload && pendingCode) {
      fileToUpload = new File([pendingCode.content], pendingCode.name, { type: 'text/plain' })
    }

    if (!fileToUpload && !cachedInput) return

    // Enforce token limit on user input
    const finalInput = trimToTokenLimit(cachedInput)
    cachedInput = finalInput

    let targetChatId = chatId
    let isNewChat = false
    if (!targetChatId || targetChatId === 'new') {
      const nameSource = cachedInput || (fileToUpload ? fileToUpload.name : 'New Chat')
      const firstLine = nameSource.split('\n')[0].trim()
      const title = firstLine.length > 28 ? firstLine.slice(0, 25) + '...' : firstLine
      try {
        const newChat = await createChat(title)
        targetChatId = newChat.id
        isNewChat = true
      } catch (err) {
        console.error('Failed to create new chat:', err)
        setErrorMessage('Failed to create new chat.')
        return
      }
    }

    const parentNodeId = activeNodeId(targetChatId)

    if (fileToUpload) {
      const snapshotPreviewUrl = previewUrlRef.current
      const capturedFile = fileToUpload

      const optimisticId = crypto.randomUUID()
      const ext = '.' + (capturedFile.name.split('.').pop() || '').toLowerCase()
      const isImage = capturedFile.type.startsWith('image/')

      appendMessage(targetChatId, {
        _id: optimisticId,
        role: 'user',
        content: cachedInput || '',
        file: isImage ? (snapshotPreviewUrl || undefined) : undefined,
        fileInfo: {
          name: capturedFile.name,
          size: capturedFile.size,
          mimeType: capturedFile.type,
          extension: ext
        },
        parentId: parentIdArg || parentNodeId || null,
        threadRootId: threadRootIdArg,
        createdAt: new Date().toISOString()
      })
      if (!customThreadRootId) {
        setActiveNodeId(targetChatId, optimisticId)
      }

      // NOTE: staging (file + typed text) is intentionally NOT cleared until the
      // upload succeeds, so a failure never wipes the user's composition.
      setLoading(targetChatId, true)

      let uploadedFileInfo: FileInfo | null = null
      let uploadedFileContent: string | undefined = undefined

      const uploadError = await handleFileUpload(capturedFile, targetChatId, (data) => {
        uploadedFileInfo = data.fileInfo
        uploadedFileContent = data.file

        if (snapshotPreviewUrl) URL.revokeObjectURL(snapshotPreviewUrl)
        previewUrlRef.current = null
      })

      if (!uploadedFileInfo) {
        updateMessage(targetChatId, optimisticId, { failed: true })
        if (uploadError) setErrorMessage(uploadError)
        else setErrorMessage('File upload failed. Please try again.')
        setLoading(targetChatId, false)
        return
      }

      clearStaging()
      setInput('')

      await sendMessage(cachedInput, targetChatId, uploadedFileInfo, uploadedFileContent, optimisticId, parentIdArg || parentNodeId || undefined, threadRootIdArg)

    } else {
      const optimisticId = crypto.randomUUID()
      appendMessage(targetChatId, {
        _id: optimisticId,
        role: 'user',
        content: cachedInput,
        parentId: parentIdArg || parentNodeId || null,
        threadRootId: threadRootIdArg,
        createdAt: new Date().toISOString()
      })
      if (!threadRootIdArg) {
        setActiveNodeId(targetChatId, optimisticId)
      }
      if (isNewChat) navigate(`/${targetChatId}`, { replace: true })
      setInput('')
      await sendMessage(cachedInput, targetChatId, undefined, undefined, optimisticId, parentIdArg || parentNodeId || undefined, threadRootIdArg)
    }
  }

  const [historyIndex, setHistoryIndex] = useState<number>(-1)
  const draftInputRef = useRef<string>('')
  const historyHydratedFor = useRef<Set<string>>(new Set())

  // Reset history navigation index when chatId changes
  useEffect(() => {
    setHistoryIndex(-1)
    draftInputRef.current = ''
  }, [chatId])

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (loading || uploading || errorMessage) return
      if (!input.trim() && !pendingFile && !pendingCode) return
      setHistoryIndex(-1)
      draftInputRef.current = ''
      handleSendAction()
      return
    }

    // Terminal-style history cycling with Shift + Up / Shift + Down
    const isUp = e.key === 'ArrowUp' || e.key === 'Up'
    const isDown = e.key === 'ArrowDown' || e.key === 'Down'

    if (e.shiftKey && (isUp || isDown)) {
      // Prefer the in-memory store; if this chat's messages aren't loaded yet
      // (e.g. right after a page refresh), hydrate them from the backend so the
      // history shortcut keeps working across sessions.
      let allMsgs = getMessages(chatId)
      if (!allMsgs?.length && chatId && chatId !== 'new' && !historyHydratedFor.current.has(chatId)) {
        // Only ever call the backend once per chat per session; empty chats
        // return [] so this flag prevents one request per keypress.
        historyHydratedFor.current.add(chatId)
        try {
          const fetched = await getMsgs(chatId)
          if (Array.isArray(fetched) && fetched.length) {
            allMsgs = fetched
            setMessages(chatId, fetched)
          }
        } catch (err) {
          console.error('Failed to load message history for Shift+Up/Down:', err)
        }
      }

      // Extract unique sequential non-empty user text messages
      const userMsgs: string[] = []
      allMsgs?.forEach((m) => {
        if (m.role === 'user' && m.content && typeof m.content === 'string' && m.content.trim()) {
          const txt = m.content.trim()
          if (userMsgs[userMsgs.length - 1] !== txt) {
            userMsgs.push(txt)
          }
        }
      })

      if (userMsgs.length === 0) return

      if (isUp) {
        e.preventDefault()
        let nextIndex = historyIndex
        if (historyIndex === -1) {
          draftInputRef.current = input
          nextIndex = userMsgs.length - 1
        } else if (historyIndex > 0) {
          nextIndex = historyIndex - 1
        }
        setHistoryIndex(nextIndex)
        const chosen = userMsgs[nextIndex]
        setInput(chosen)
        setTimeout(() => {
          const el = e.currentTarget
          if (el) {
            el.selectionStart = el.selectionEnd = chosen.length
          }
        }, 0)
      } else if (isDown) {
        e.preventDefault()
        if (historyIndex !== -1) {
          if (historyIndex < userMsgs.length - 1) {
            const nextIndex = historyIndex + 1
            setHistoryIndex(nextIndex)
            const chosen = userMsgs[nextIndex]
            setInput(chosen)
            setTimeout(() => {
              const el = e.currentTarget
              if (el) {
                el.selectionStart = el.selectionEnd = chosen.length
              }
            }, 0)
          } else {
            setHistoryIndex(-1)
            const draft = draftInputRef.current
            setInput(draft)
            setTimeout(() => {
              const el = e.currentTarget
              if (el) {
                el.selectionStart = el.selectionEnd = draft.length
              }
            }, 0)
          }
        }
      }
    }
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData.items
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const file = items[i].getAsFile()
        if (file) {
          e.preventDefault()
          setPendingFile(file)
          const url = URL.createObjectURL(file)
          setPreviewUrlSync(url)
          break
        }
      }
    }
  }

  // Handle paste for text content: only trim to token limit if oversized, insert at cursor
  const handleTextPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedText = e.clipboardData.getData('text/plain')
    if (!pastedText) return

    const target = e.currentTarget
    const start = target.selectionStart ?? input.length
    const end = target.selectionEnd ?? input.length

    const before = input.slice(0, start)
    const after = input.slice(end)
    const combined = before + pastedText + after
    const trimmed = trimToTokenLimit(combined)

    if (trimmed !== combined) {
      e.preventDefault()
      setInput(trimmed)
    }
    // If not exceeding token limit, let native browser paste work seamlessly
  }

  // Handle drag over event
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    if (errorMessage) return

    // Allow drop only for images
    const hasImage = Array.from(e.dataTransfer.items).some(
      item => item.type.startsWith('image/')
    )
    if (hasImage) {
      e.dataTransfer.dropEffect = 'copy'
      inputContainerRef.current?.classList.add('border-amber-400', 'ring-1', 'ring-amber-400/50')
    } else {
      e.dataTransfer.dropEffect = 'none'
    }
  }

  // Handle drag leave event
  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    inputContainerRef.current?.classList.remove('border-amber-400', 'ring-1', 'ring-amber-400/50')
  }

  // Handle drop event
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    inputContainerRef.current?.classList.remove('border-amber-400', 'ring-1', 'ring-amber-400/50')

    if (errorMessage) return
    if (uploadingRef.current) return

    const files = e.dataTransfer.files
    const imageFiles = Array.from(files).filter(file => file.type.startsWith('image/'))

    if (imageFiles.length === 0) {
      setErrorMessage('Please drag and drop image files only.')
      return
    }

    // Handle the first image file found
    const file = imageFiles[0]
    setPendingFile(file)
    const url = URL.createObjectURL(file)
    setPreviewUrlSync(url)
  }

  const onFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setPendingFile(file)
    const url = URL.createObjectURL(file)
    setPreviewUrlSync(url)
  }

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
  }

  const getFileIcon = (ext: string) => {
    const e = ext.toLowerCase()
    if (['.pdf', '.doc', '.docx', '.txt', '.md'].includes(e))
      return <FileText size={18} className="text-blue-500" />
    if (['.csv', '.xlsx', '.xls'].includes(e))
      return <FileSpreadsheet size={18} className="text-green-500" />
    if (['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(e))
      return <ImageIcon size={18} className="text-purple-500" />
    return <FileIcon size={18} className="text-gray-400" />
  }

  const formatTime = (date: string) =>
    new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  // Clearing the banner on new input is intentional; reacting to errorMessage
  // itself would immediately dismiss freshly surfaced errors.
  useEffect(() => {
    if (input.trim() && errorMessage) {
      setErrorMessage(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input])

  return {
    input, setInput, sendMessage, branchMessage, stopGeneration, handleFileUpload, loading, uploading, 
    pendingFile, previewUrl, clearStaging, handleSendAction, handleKeyDown, pendingCode, setCodeContext,
    handlePaste, handleTextPaste, countTokens, onFileSelect, formatFileSize, getFileIcon, formatTime,
    activeTool, setActiveTool, errorMessage, setErrorMessage, selectedModel, setSelectedModel, researchPaperMode, setResearchPaperMode, clearError,
    vectorDBAvailable, handleDragOver, handleDragLeave, handleDrop, inputContainerRef
  }
}