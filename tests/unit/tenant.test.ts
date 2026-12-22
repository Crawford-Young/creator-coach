// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ObjectId } from 'mongodb'

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))

import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import { auth } from '@/lib/auth'
import { collections, type CreatorDoc } from '@/db'

const mockAuth = auth as unknown as ReturnType<typeof vi.fn>

beforeEach(() => vi.resetAllMocks())

describe('requireCreator', () => {
  it('throws UnauthorizedError when auth() returns null (unauthenticated)', async () => {
    mockAuth.mockResolvedValueOnce(null)

    const rejection = requireCreator()
    await expect(rejection).rejects.toThrow(UnauthorizedError)
    await expect(rejection).rejects.toThrow('Not authenticated')
  })

  it.each([
    ['Streamer', 'Streamer'],
    [null, 'Creator'],
  ])('creates the missing creator of a signed-in user named %s, once', async (name, saved) => {
    const userId = randomUUID()
    mockAuth.mockResolvedValue({ user: { id: userId, name } })

    const creator = await requireCreator()

    expect(creator).toMatchObject({ userId, displayName: saved })
    expect(await requireCreator()).toEqual(creator)
    expect(await collections().creators.countDocuments({ userId })).toBe(1)
  })

  it('returns the mapped creator when authenticated and creator doc exists', async () => {
    const userId = randomUUID()
    const createdAt = new Date()
    const doc: CreatorDoc = {
      _id: new ObjectId(),
      userId,
      displayName: 'Streamer',
      timezone: 'UTC',
      platforms: ['twitch'],
      createdAt,
    }
    await collections().creators.insertOne(doc)

    mockAuth.mockResolvedValueOnce({ user: { id: userId } })

    const result = await requireCreator()
    expect(result).toEqual({
      id: doc._id.toHexString(),
      userId,
      displayName: 'Streamer',
      timezone: 'UTC',
      platforms: ['twitch'],
      createdAt,
    })
  })
})
