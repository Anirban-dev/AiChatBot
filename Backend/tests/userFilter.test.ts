jest.mock('../src/models/user', () => ({
  User: { find: jest.fn() },
}))

import mongoose from 'mongoose'
import { User } from '../src/models/user'
import { resolveUserFilter } from '../src/utils/userFilter'

const idA = new mongoose.Types.ObjectId('64b000000000000000000001')
const idB = new mongoose.Types.ObjectId('64b000000000000000000002')

function mockUserSearch(ids: mongoose.Types.ObjectId[] = []) {
  const lean = jest.fn().mockResolvedValue(ids.map((id) => ({ _id: id })))
  const select = jest.fn().mockReturnValue({ lean })
  ;(User.find as jest.Mock).mockReturnValue({ select })
  return { select, lean }
}

describe('resolveUserFilter', () => {
  it('returns undefined when no filter is provided', async () => {
    await expect(resolveUserFilter()).resolves.toBeUndefined()
    await expect(resolveUserFilter('', '   ')).resolves.toBeUndefined()
    expect(User.find).not.toHaveBeenCalled()
  })

  it('returns an ObjectId for a valid id only', async () => {
    const result = await resolveUserFilter(idA.toHexString())

    expect(result).toBeInstanceOf(mongoose.Types.ObjectId)
    expect((result as mongoose.Types.ObjectId).equals(idA)).toBe(true)
    expect(User.find).not.toHaveBeenCalled()
  })

  it('treats a non-ObjectId userId as a username search', async () => {
    const { select } = mockUserSearch([idA])

    const result = await resolveUserFilter('alice') as { $in: mongoose.Types.ObjectId[] }

    expect(User.find).toHaveBeenCalledTimes(1)
    expect(select).toHaveBeenCalledWith('_id')
    expect(result.$in).toHaveLength(1)
    expect(result.$in[0].equals(idA)).toBe(true)
  })

  it('matches usernames case-insensitively and escapes regex characters', async () => {
    mockUserSearch([])

    await resolveUserFilter(undefined, 'a.b*c')

    expect(User.find).toHaveBeenCalledWith({
      $or: [
        { name: { $regex: 'a\\.b\\*c', $options: 'i' } },
        { email: { $regex: 'a\\.b\\*c', $options: 'i' } },
      ],
    })
  })

  it('keeps a valid userId when it is also matched by username', async () => {
    mockUserSearch([idA, idB])

    const result = await resolveUserFilter(idA.toHexString(), 'alice')

    expect(result).toBeInstanceOf(mongoose.Types.ObjectId)
    expect((result as mongoose.Types.ObjectId).equals(idA)).toBe(true)
  })

  it('returns an empty $in when a valid id does not match the username search', async () => {
    mockUserSearch([idB])

    const result = await resolveUserFilter(idA.toHexString(), 'alice')

    expect(result).toEqual({ $in: [] })
  })
})
