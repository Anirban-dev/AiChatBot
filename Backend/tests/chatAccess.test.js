"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
jest.mock('../src/models/chat', () => ({
    Chat: { findOne: jest.fn() },
}));
const chat_1 = require("../src/models/chat");
const chatAccess_1 = require("../src/services/chatAccess");
describe('findOwnedChat', () => {
    it('returns null when userId or chatId is missing', async () => {
        await expect((0, chatAccess_1.findOwnedChat)(undefined, 'chat-1')).resolves.toBeNull();
        await expect((0, chatAccess_1.findOwnedChat)('user-1', undefined)).resolves.toBeNull();
        expect(chat_1.Chat.findOne).not.toHaveBeenCalled();
    });
    it('queries by both chat id and owner', async () => {
        const chat = { _id: 'chat-1', userId: 'user-1' };
        chat_1.Chat.findOne.mockResolvedValue(chat);
        await expect((0, chatAccess_1.findOwnedChat)('user-1', 'chat-1')).resolves.toBe(chat);
        expect(chat_1.Chat.findOne).toHaveBeenCalledWith({
            _id: 'chat-1',
            userId: 'user-1',
        });
    });
    it('treats cast/database errors as not found', async () => {
        ;
        chat_1.Chat.findOne.mockRejectedValue(new Error('Cast to ObjectId failed'));
        await expect((0, chatAccess_1.findOwnedChat)('user-1', 'not-an-id')).resolves.toBeNull();
    });
});
