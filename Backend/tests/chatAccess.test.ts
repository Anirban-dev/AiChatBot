jest.mock('../src/models/chat', () => ({
  Chat: { findOne: jest.fn() },
}))

import { Chat } from '../src/models/chat'
import { findOwnedChat } from '../src/services/chatAccess'

describe('findOwnedChat', () => {
  it('returns null when userId or chatId is missing', async () => {
    await expect(findOwnedChat(undefined, 'chat-1')).resolves.toBeNull()
    await expect(findOwnedChat('user-1', undefined)).resolves.toBeNull()
    expect(Chat.findOne).not.toHaveBeenCalled()
  })

  it('queries by both chat id and owner', async () => {
    const chat = { _id: 'chat-1', userId: 'user-1' }
    ;(Chat.findOne as jest.Mock).mockResolvedValue(chat)

    await expect(findOwnedChat('user-1', 'chat-1')).resolves.toBe(chat)
    expect(Chat.findOne).toHaveBeenCalledWith({
      _id: 'chat-1',
      userId: 'user-1',
    })
  })

  it('treats cast/database errors as not found', async () => {
    ;(Chat.findOne as jest.Mock).mockRejectedValue(
      new Error('Cast to ObjectId failed'),
    )

    await expect(findOwnedChat('user-1', 'not-an-id')).resolves.toBeNull()
  })
})
