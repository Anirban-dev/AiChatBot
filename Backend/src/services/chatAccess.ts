import { Chat } from '../models/chat'

/**
 * Return the chat only when it belongs to the given user.
 * A missing/invalid id or a cast error is treated as "not found" so callers can
 * use one 404 path and never leak whether another user's chat exists.
 */
export async function findOwnedChat(userId: string | undefined, chatId: string | undefined) {
  if (!userId || !chatId) return null
  try {
    return await Chat.findOne({ _id: chatId, userId })
  } catch {
    return null
  }
}
