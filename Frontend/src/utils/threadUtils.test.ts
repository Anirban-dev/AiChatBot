import { describe, expect, it } from 'vitest'
import type { Message } from '../Context/ChatContext'
import {
  getEffectiveThreadHeadId,
  getThreadHeads,
  getThreadLeafId,
  getThreadPath,
} from './threadUtils'

function msg(id: string, overrides: Partial<Message> = {}): Message {
  return {
    _id: id,
    role: 'assistant',
    content: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

// A thread anchored on message "root":
//   h1 -> c2 -> c3
// plus a second head h2.
const messages: Message[] = [
  msg('root', { role: 'user' }),
  msg('h1', { threadRootId: 'root', parentId: 'root', createdAt: '2026-01-01T00:01:00.000Z' }),
  msg('c2', { threadRootId: 'root', threadHeadId: 'h1', parentId: 'h1', createdAt: '2026-01-01T00:02:00.000Z' }),
  msg('c3', { threadRootId: 'root', threadHeadId: 'h1', parentId: 'c2', createdAt: '2026-01-01T00:03:00.000Z' }),
  msg('h2', { threadRootId: 'root', parentId: 'root', createdAt: '2026-01-01T00:04:00.000Z' }),
]

describe('getEffectiveThreadHeadId', () => {
  it('returns null for messages outside a thread', () => {
    expect(getEffectiveThreadHeadId(messages, msg('plain'))).toBeNull()
  })

  it('uses an explicit threadHeadId when present', () => {
    expect(getEffectiveThreadHeadId(messages, messages[3])).toBe('h1')
  })

  it('walks up to the thread head when the field is missing', () => {
    expect(getEffectiveThreadHeadId(messages, messages[1])).toBe('h1')
  })
})

describe('getThreadHeads', () => {
  it('returns each distinct head once, ordered by creation time', () => {
    expect(getThreadHeads(messages, 'root').map((m) => m._id)).toEqual(['h1', 'h2'])
  })

  it('returns an empty list when the anchor has no threads', () => {
    expect(getThreadHeads(messages, 'missing')).toEqual([])
  })
})

describe('getThreadLeafId', () => {
  it('walks to the deepest descendant in the chain', () => {
    expect(getThreadLeafId(messages, 'h1', 'root')).toBe('c3')
  })
})

describe('getThreadPath', () => {
  it('returns the active path from head to leaf', () => {
    expect(getThreadPath(messages, 'h1').map((m) => m._id)).toEqual([
      'h1',
      'c2',
      'c3',
    ])
  })

  it('respects an explicit active node', () => {
    expect(getThreadPath(messages, 'h1', 'c2').map((m) => m._id)).toEqual([
      'h1',
      'c2',
    ])
  })

  it('returns an empty path for an unknown head', () => {
    expect(getThreadPath(messages, 'nope')).toEqual([])
  })
})
