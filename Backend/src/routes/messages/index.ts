// src/routes/messages/index.ts
//
// Assembles all message-related sub-routers and mounts them at the right paths.
// Auth and chat ownership are enforced once here instead of being repeated (and
// sometimes forgotten) inside every sub-route.
//
import { Router } from 'express'
import authMiddleware from '../../middleware/auth'
import { requireChatParam } from '../../middleware/chatOwnership'
import sendRouter   from './send'
import stopRouter   from './stop'
import branchRouter from './branch'
import threadRouter from './thread'
import toolResultRouter from './toolResult'

const router = Router({ mergeParams: true })

router.use(authMiddleware)
router.use(requireChatParam)

// GET  /api/chats/:chatId/msgs          — fetch all messages
// POST /api/chats/:chatId/msgs          — send a message (streams AI response)
router.use('/', sendRouter)

// POST /api/chats/:chatId/msgs/stop     — stop AI generation
router.use('/stop', stopRouter)

// POST /api/chats/:chatId/msgs/tool-result/:toolCallId - browser Python result
router.use('/', toolResultRouter)

// POST /api/chats/:chatId/msgs/:msgId/branch  — create a branch from a message
router.use('/', branchRouter)

// DELETE /api/chats/:chatId/msgs/threads/:threadHeadId  — delete a thread branch & RAG files
router.use('/', threadRouter)

export default router
