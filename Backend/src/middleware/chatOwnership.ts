import { Response, NextFunction } from 'express'
import { AuthRequest } from './auth'
import { findOwnedChat } from '../services/chatAccess'

/**
 * Enforces chat ownership once for every route mounted under
 * `/api/chats/:chatId/...`. Without this, authenticated users could read,
 * stream into, stop, or delete another user's chat by guessing its id.
 */
export const requireChatParam = async (
  req: AuthRequest<{ chatId: string }>,
  res: Response,
  next: NextFunction
) => {
  const chat = await findOwnedChat(req.userId, req.params.chatId)
  if (!chat) return res.status(404).json({ error: 'Chat not found' })
  next()
}
