import mongoose from 'mongoose'
import { User } from '../models/user'

/**
 * Resolve optional `userId` and/or `username` query parameters into a safe
 * MongoDB `userId` filter value without throwing ObjectId CastErrors.
 *
 * Returns `undefined` when neither filter is provided, an `ObjectId` for exact
 * ID matches, or `{ $in: ObjectId[] }` when matching by username/email.
 */
export async function resolveUserFilter(
  rawUserId?: string,
  rawUsername?: string,
): Promise<mongoose.Types.ObjectId | { $in: mongoose.Types.ObjectId[] } | undefined> {
  const userId = (rawUserId || '').trim()
  const username = (rawUsername || '').trim()

  // If `userId` is non-empty but not a valid ObjectId, treat it as a username
  // search so callers never trigger a Mongoose CastError.
  const effectiveUsername =
    username || (userId && !mongoose.Types.ObjectId.isValid(userId) ? userId : '')
  const exactObjectId =
    userId && mongoose.Types.ObjectId.isValid(userId)
      ? new mongoose.Types.ObjectId(userId)
      : null

  if (!effectiveUsername) {
    return exactObjectId ?? undefined
  }

  const escaped = effectiveUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matchedUsers = await User.find({
    $or: [
      { name: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ],
  })
    .select('_id')
    .lean()

  const ids: mongoose.Types.ObjectId[] = matchedUsers.map(
    (u: any) => new mongoose.Types.ObjectId(u._id),
  )

  if (mongoose.Types.ObjectId.isValid(effectiveUsername)) {
    const asId = new mongoose.Types.ObjectId(effectiveUsername)
    if (!ids.some((id) => id.equals(asId))) {
      ids.push(asId)
    }
  }

  if (exactObjectId) {
    return ids.some((id) => id.equals(exactObjectId))
      ? exactObjectId
      : { $in: [] }
  }

  return { $in: ids }
}
