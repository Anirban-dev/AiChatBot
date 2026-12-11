"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
jest.mock('../src/models/user', () => ({
    User: { find: jest.fn() },
}));
const mongoose_1 = __importDefault(require("mongoose"));
const user_1 = require("../src/models/user");
const userFilter_1 = require("../src/utils/userFilter");
const idA = new mongoose_1.default.Types.ObjectId('64b000000000000000000001');
const idB = new mongoose_1.default.Types.ObjectId('64b000000000000000000002');
function mockUserSearch(ids = []) {
    const lean = jest.fn().mockResolvedValue(ids.map((id) => ({ _id: id })));
    const select = jest.fn().mockReturnValue({ lean });
    user_1.User.find.mockReturnValue({ select });
    return { select, lean };
}
describe('resolveUserFilter', () => {
    it('returns undefined when no filter is provided', async () => {
        await expect((0, userFilter_1.resolveUserFilter)()).resolves.toBeUndefined();
        await expect((0, userFilter_1.resolveUserFilter)('', '   ')).resolves.toBeUndefined();
        expect(user_1.User.find).not.toHaveBeenCalled();
    });
    it('returns an ObjectId for a valid id only', async () => {
        const result = await (0, userFilter_1.resolveUserFilter)(idA.toHexString());
        expect(result).toBeInstanceOf(mongoose_1.default.Types.ObjectId);
        expect(result.equals(idA)).toBe(true);
        expect(user_1.User.find).not.toHaveBeenCalled();
    });
    it('treats a non-ObjectId userId as a username search', async () => {
        const { select } = mockUserSearch([idA]);
        const result = await (0, userFilter_1.resolveUserFilter)('alice');
        expect(user_1.User.find).toHaveBeenCalledTimes(1);
        expect(select).toHaveBeenCalledWith('_id');
        expect(result.$in).toHaveLength(1);
        expect(result.$in[0].equals(idA)).toBe(true);
    });
    it('matches usernames case-insensitively and escapes regex characters', async () => {
        mockUserSearch([]);
        await (0, userFilter_1.resolveUserFilter)(undefined, 'a.b*c');
        expect(user_1.User.find).toHaveBeenCalledWith({
            $or: [
                { name: { $regex: 'a\\.b\\*c', $options: 'i' } },
                { email: { $regex: 'a\\.b\\*c', $options: 'i' } },
            ],
        });
    });
    it('keeps a valid userId when it is also matched by username', async () => {
        mockUserSearch([idA, idB]);
        const result = await (0, userFilter_1.resolveUserFilter)(idA.toHexString(), 'alice');
        expect(result).toBeInstanceOf(mongoose_1.default.Types.ObjectId);
        expect(result.equals(idA)).toBe(true);
    });
    it('returns an empty $in when a valid id does not match the username search', async () => {
        mockUserSearch([idB]);
        const result = await (0, userFilter_1.resolveUserFilter)(idA.toHexString(), 'alice');
        expect(result).toEqual({ $in: [] });
    });
});
