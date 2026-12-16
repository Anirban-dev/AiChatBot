import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface FileMetadata {
  name: string
  size: number
  mimeType: string
  extension: string
}

export interface ToolCall {
  id: string
  name: string
  status: 'running' | 'completed' | 'failed'
  result?: string
  error?: string
  code?: string
  urls?: string[]
}

export type ThinkingStepItem =
  | { kind: 'reasoning'; text: string }
  | { kind: 'tool'; toolCallId: string }

export interface Message {
  _id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  fileInfo?: FileMetadata
  file?: string | undefined
  toolCalls?: ToolCall[]
  thinkingSteps?: ThinkingStepItem[]
  createdAt: string
  parentId?: string | null
  threadRootId?: string | null
  threadHeadId?: string | null
  threadReplyCount?: number
  failed?: boolean
  stopped?: boolean
}

const appendReasoningStep = (steps: ThinkingStepItem[] | undefined, token: string): ThinkingStepItem[] => {
  const list = steps ?? []
  const last = list[list.length - 1]
  if (last && last.kind === 'reasoning') {
    return [...list.slice(0, -1), { kind: 'reasoning', text: last.text + token }]
  }
  return [...list, { kind: 'reasoning', text: token }]
}

const appendToolStep = (steps: ThinkingStepItem[] | undefined, toolCallId: string): ThinkingStepItem[] => {
  const list = steps ?? []
  if (list.some((s) => s.kind === 'tool' && s.toolCallId === toolCallId)) return list
  return [...list, { kind: 'tool', toolCallId }]
}

interface ChatState {
  store: Record<string, Message[]>
  loadingChats: Record<string, boolean>
  activeNodeIds: Record<string, string | null>
  pendingActiveMsgIds: Record<string, string | null>

  getMessages: (chatId: string) => Message[]
  setMessages: (chatId: string, msgs: Message[]) => void
  appendMessage: (chatId: string, msg: Message) => void
  updateMessage: (chatId: string, msgId: string, update: Partial<Message>) => void
  removeMessage: (chatId: string, msgId: string) => void
  removeMessages: (chatId: string, msgIds: string[]) => void
  appendToken: (chatId: string, msgId: string, token: string, threadRootId?: string | null, parentId?: string | null) => void
  appendReasoningToken: (chatId: string, msgId: string, token: string, threadRootId?: string | null, parentId?: string | null) => void
  updateToolCall: (chatId: string, msgId: string, toolCall: ToolCall, threadRootId?: string | null, parentId?: string | null) => void
  setLoading: (chatId: string, val: boolean) => void
  isLoading: (chatId: string) => boolean
  getActivePath: (chatId: string, activeNodeId: string) => Message[]
  setActiveNodeId: (chatId: string, nodeId: string) => void
  activeNodeId: (chatId: string) => string | null
  getBranchInfo: (chatId: string, nodeId: string, scopeThreadRootId?: string | null) => { branchCount: number; currentIndex: number }
  switchBranch: (chatId: string, currentMsgId: string, direction: 'prev' | 'next', scopeThreadRootId?: string | null) => void
  setPendingActiveMsgId: (chatId: string, msgId: string) => void
  pendingActiveMsgId: (chatId: string) => string | null
  clearPendingActiveMsgId: (chatId: string) => void
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      store: {},
      loadingChats: {},
      activeNodeIds: {},
      pendingActiveMsgIds: {},

      getMessages: (chatId) => get().store[chatId] || [],

      setMessages: (chatId, msgs) => {
        set((state) => ({ store: { ...state.store, [chatId]: msgs } }))
        if (msgs.length > 0) {
          const mainMsgs = msgs.filter((m) => !m.threadRootId)
          if (mainMsgs.length > 0) {
            const parentIds = new Set(mainMsgs.map((m) => m.parentId ? String(m.parentId) : null).filter(Boolean))
            const leaves = mainMsgs.filter((m) => !parentIds.has(String(m._id)))
            const activeLeaf = leaves.length > 0 ? leaves[leaves.length - 1] : mainMsgs[mainMsgs.length - 1]
            set((state) => ({ activeNodeIds: { ...state.activeNodeIds, [chatId]: String(activeLeaf._id) } }))
          } else {
            set((state) => ({ activeNodeIds: { ...state.activeNodeIds, [chatId]: String(msgs[msgs.length - 1]._id) } }))
          }
        }
      },

      appendMessage: (chatId, msg) => {
        set((state) => ({
          store: { ...state.store, [chatId]: [...(state.store[chatId] || []), msg] },
        }))
        if (!msg.threadRootId && msg._id) {
          set((state) => ({ activeNodeIds: { ...state.activeNodeIds, [chatId]: String(msg._id) } }))
        }
      },

      updateMessage: (chatId, msgId, update) => {
        const newId = update._id && update._id !== msgId ? String(update._id) : null
        set((state) => {
          const msgs = state.store[chatId] || []
          const updatedList = msgs.map((m) => {
            if (m._id === msgId) return { ...m, ...update }
            let item = m
            if (newId && item.parentId === msgId) item = { ...item, parentId: newId }
            if (newId && item.threadHeadId === msgId) item = { ...item, threadHeadId: newId }
            return item
          })
          return { store: { ...state.store, [chatId]: updatedList } }
        })
        if (newId) {
          set((state) => state.activeNodeIds[chatId] === msgId ? { activeNodeIds: { ...state.activeNodeIds, [chatId]: newId } } : state)
        }
      },

      removeMessage: (chatId, msgId) => {
        set((state) => ({
          store: {
            ...state.store,
            [chatId]: (state.store[chatId] || []).filter((m) => m._id !== msgId),
          },
        }))
        set((state) => {
          if (state.activeNodeIds[chatId] === msgId) {
            const msgs = state.store[chatId] || []
            const removed = msgs.find((m) => m._id === msgId)
            const fallbackId = removed?.parentId || (msgs.length > 1 ? msgs[msgs.length - 2]._id : null)
            return { activeNodeIds: { ...state.activeNodeIds, [chatId]: fallbackId } }
          }
          return state
        })
      },

      removeMessages: (chatId, msgIds) => {
        const setIds = new Set(msgIds)
        set((state) => ({
          store: {
            ...state.store,
            [chatId]: (state.store[chatId] || []).filter((m) => !setIds.has(m._id)),
          },
        }))
      },

      appendToken: (chatId, msgId, token, explicitThreadRootId, explicitParentId) => {
        set((state) => {
          const msgs = state.store[chatId] || []
          const exists = msgs.find((m) => m._id === msgId)
          if (exists) {
            return {
              store: {
                ...state.store,
                [chatId]: msgs.map((m) => m._id === msgId ? { ...m, content: m.content + token } : m),
              },
            }
          } else {
            const lastMsg = msgs[msgs.length - 1]
            const threadRootId = explicitThreadRootId !== undefined ? explicitThreadRootId : (lastMsg?.threadRootId || null)
            const parentId = explicitParentId !== undefined ? explicitParentId : (lastMsg ? lastMsg._id : null)
            const parentMsg = msgs.find((m) => m._id === parentId)
            const threadHeadId = threadRootId ? (parentMsg?.threadHeadId || (String(parentId) === String(threadRootId) ? msgId : parentId)) : null
            return {
              store: {
                ...state.store,
                [chatId]: [...msgs, {
                  _id: msgId,
                  role: 'assistant' as const,
                  content: token,
                  parentId,
                  threadRootId,
                  threadHeadId,
                  createdAt: new Date().toISOString(),
                }],
              },
            }
          }
        })
        const state = get()
        const msg = (state.store[chatId] || []).find((m) => m._id === msgId)
        if (msg && !msg.threadRootId) {
          set((prev) => ({ activeNodeIds: { ...prev.activeNodeIds, [chatId]: msgId } }))
        }
      },

      appendReasoningToken: (chatId, msgId, token, explicitThreadRootId, explicitParentId) => {
        set((state) => {
          const msgs = state.store[chatId] || []
          const exists = msgs.find((m) => m._id === msgId)
          if (exists) {
            return {
              store: {
                ...state.store,
                [chatId]: msgs.map((m) => m._id === msgId ? {
                  ...m,
                  reasoning: (m.reasoning || '') + token,
                  thinkingSteps: appendReasoningStep(m.thinkingSteps, token),
                } : m),
              },
            }
          } else {
            const lastMsg = msgs[msgs.length - 1]
            const threadRootId = explicitThreadRootId !== undefined ? explicitThreadRootId : (lastMsg?.threadRootId || null)
            const parentId = explicitParentId !== undefined ? explicitParentId : (lastMsg ? lastMsg._id : null)
            const parentMsg = msgs.find((m) => m._id === parentId)
            const threadHeadId = threadRootId ? (parentMsg?.threadHeadId || (String(parentId) === String(threadRootId) ? msgId : parentId)) : null
            return {
              store: {
                ...state.store,
                [chatId]: [...msgs, {
                  _id: msgId,
                  role: 'assistant' as const,
                  content: '',
                  reasoning: token,
                  thinkingSteps: [{ kind: 'reasoning' as const, text: token }],
                  parentId,
                  threadRootId,
                  threadHeadId,
                  createdAt: new Date().toISOString(),
                }],
              },
            }
          }
        })
        const state = get()
        const msg = (state.store[chatId] || []).find((m) => m._id === msgId)
        if (msg && !msg.threadRootId) {
          set((prev) => ({ activeNodeIds: { ...prev.activeNodeIds, [chatId]: msgId } }))
        }
      },

      updateToolCall: (chatId, msgId, toolCall, explicitThreadRootId, explicitParentId) => {
        set((state) => {
          const msgs = state.store[chatId] || []
          const existingIdx = msgs.findIndex((m) => m._id === msgId)
          if (existingIdx > -1) {
            return {
              store: {
                ...state.store,
                [chatId]: msgs.map((m) => {
                  if (m._id !== msgId) return m
                  const existingCalls = m.toolCalls || []
                  const tcIdx = existingCalls.findIndex((tc) => tc.id === toolCall.id)
                  const updatedCalls = tcIdx > -1
                    ? existingCalls.map((tc, i) => i === tcIdx ? {
                        ...tc,
                        ...toolCall,
                        code: toolCall.code ?? tc.code,
                        urls: toolCall.urls?.length ? toolCall.urls : tc.urls,
                      } : tc)
                    : [...existingCalls, toolCall]
                  return {
                    ...m,
                    toolCalls: updatedCalls,
                    thinkingSteps: tcIdx > -1 ? m.thinkingSteps : appendToolStep(m.thinkingSteps, toolCall.id),
                  }
                }),
              },
            }
          } else {
            const lastMsg = msgs[msgs.length - 1]
            const threadRootId = explicitThreadRootId !== undefined ? explicitThreadRootId : (lastMsg?.threadRootId || null)
            const parentId = explicitParentId !== undefined ? explicitParentId : (lastMsg ? lastMsg._id : null)
            const parentMsg = msgs.find((m) => m._id === parentId)
            const threadHeadId = threadRootId ? (parentMsg?.threadHeadId || (String(parentId) === String(threadRootId) ? msgId : parentId)) : null
            return {
              store: {
                ...state.store,
                [chatId]: [...msgs, {
                  _id: msgId,
                  role: 'assistant' as const,
                  content: '',
                  parentId,
                  threadRootId,
                  threadHeadId,
                  toolCalls: [toolCall],
                  thinkingSteps: [{ kind: 'tool' as const, toolCallId: toolCall.id }],
                  createdAt: new Date().toISOString(),
                }],
              },
            }
          }
        })
        const state = get()
        const msg = (state.store[chatId] || []).find((m) => m._id === msgId)
        if (msg && !msg.threadRootId) {
          set((prev) => ({ activeNodeIds: { ...prev.activeNodeIds, [chatId]: msgId } }))
        }
      },

      setLoading: (chatId, val) => set((state) => ({ loadingChats: { ...state.loadingChats, [chatId]: val } })),

      isLoading: (chatId) => get().loadingChats[chatId] || false,

      getActivePath: (chatId, activeNodeId) => {
        const msgs = get().store[chatId] || []
        const mainMsgs = msgs.filter((m) => !m.threadRootId)
        if (mainMsgs.length === 0) return []

        let targetId = activeNodeId
        if (!targetId || !msgs.some((m) => m._id === targetId)) {
          targetId = mainMsgs[mainMsgs.length - 1]._id
        }

        const path: Message[] = []
        const visited = new Set<string>()
        let currentId: string | null = targetId

        while (currentId && !visited.has(currentId)) {
          visited.add(currentId)
          const msg = msgs.find((m) => m._id === currentId)
          if (!msg) break
          if (!msg.threadRootId) path.unshift(msg)
          currentId = msg.parentId || null
        }

        return path
      },

      setActiveNodeId: (chatId, nodeId) => set((state) => ({ activeNodeIds: { ...state.activeNodeIds, [chatId]: nodeId } })),

      activeNodeId: (chatId) => get().activeNodeIds[chatId] || null,

      getBranchInfo: (chatId, nodeId, scopeThreadRootId) => {
        const msgs = get().store[chatId] || []
        const msg = msgs.find((m) => m._id === nodeId)
        if (!msg) return { branchCount: 0, currentIndex: 0 }

        const siblings = msgs.filter((m) => {
          const sameScope = scopeThreadRootId
            ? String(m.threadRootId) === String(scopeThreadRootId) &&
              ((m.threadHeadId && msg.threadHeadId) ? String(m.threadHeadId) === String(msg.threadHeadId) : true)
            : !m.threadRootId && !msg.threadRootId
          return m.role === msg.role && (m.parentId === msg.parentId || (!m.parentId && !msg.parentId)) && sameScope
        })

        if (siblings.length <= 1) return { branchCount: 0, currentIndex: 0 }

        const currentIndex = siblings.findIndex((s) => s._id === nodeId)
        return { branchCount: siblings.length, currentIndex: currentIndex + 1 }
      },

      switchBranch: (chatId, currentMsgId, direction, scopeThreadRootId) => {
        const msgs = get().store[chatId] || []
        const msg = msgs.find((m) => m._id === currentMsgId)
        if (!msg) return

        const siblings = msgs.filter((m) => {
          const sameScope = scopeThreadRootId
            ? String(m.threadRootId) === String(scopeThreadRootId) &&
              ((m.threadHeadId && msg.threadHeadId) ? String(m.threadHeadId) === String(msg.threadHeadId) : true)
            : !m.threadRootId && !msg.threadRootId
          return m.role === msg.role && (m.parentId === msg.parentId || (!m.parentId && !msg.parentId)) && sameScope
        })

        if (siblings.length <= 1) return

        const currentIndex = siblings.findIndex((s) => s._id === currentMsgId)
        const newIndex = direction === 'prev'
          ? (currentIndex > 0 ? currentIndex - 1 : siblings.length - 1)
          : (currentIndex < siblings.length - 1 ? currentIndex + 1 : 0)

        const targetSibling = siblings[newIndex]
        let currentId = targetSibling._id
        while (true) {
          const children = msgs.filter((m) => {
            const sameScope = scopeThreadRootId
              ? String(m.threadRootId) === String(scopeThreadRootId) &&
                ((m.threadHeadId && targetSibling.threadHeadId) ? String(m.threadHeadId) === String(targetSibling.threadHeadId) : true)
              : !m.threadRootId && !targetSibling.threadRootId
            return m.parentId === currentId && sameScope
          })
          if (children.length === 0) break
          currentId = children[children.length - 1]._id
        }

        if (scopeThreadRootId) return
        get().setActiveNodeId(chatId, currentId)
      },

      setPendingActiveMsgId: (chatId, msgId) => set((state) => ({ pendingActiveMsgIds: { ...state.pendingActiveMsgIds, [chatId]: msgId } })),

      pendingActiveMsgId: (chatId) => get().pendingActiveMsgIds[chatId] || null,

      clearPendingActiveMsgId: (chatId) => set((state) => ({ pendingActiveMsgIds: { ...state.pendingActiveMsgIds, [chatId]: null } })),
    }),
    { name: 'chatMessages' }
  )
)
