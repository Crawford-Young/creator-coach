// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/tenant', () => ({
  requireCreator: vi.fn(),
  UnauthorizedError: class UnauthorizedError extends Error {},
}))

import { savePersonaProfile } from '@/lib/actions/persona'
import { PERSONA_TEXT_MAX } from '@/lib/persona/schema'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import { collections } from '@/db'

const mockRequireCreator = requireCreator as unknown as ReturnType<typeof vi.fn>

const USER_ID = 'user-1'

const validProfile = {
  identity: { mainDraw: 'community heart', archetype: 'community-heart' },
  contentPillars: {
    anchor: { name: 'CS2', mode: 'ranked + squad nights' },
    rotation: ['Valorant'],
  },
  voice: {
    toneWords: ['calm'],
    sampleLines: ['gg'],
    dos: ['uplift'],
    donts: ['rage'],
    wildcardDial: 6,
  },
  philosophy: { values: ['care'], statement: 'people first' },
  audience: { description: 'the campfire', servesWho: 'regulars' },
  constraints: {
    timezone: 'Europe/London',
    weeklySchedule: 'eves',
    collabAvailability: 'weekends',
  },
  sustainability: {
    energyPatterns: 'morning low',
    burnoutTriggers: ['over-streaming'],
    restNeeds: '1 day/wk',
  },
  platforms: { primary: { type: 'twitch', handle: 'x' }, clipTargets: ['tiktok'] },
}

const CHANGED = {
  ok: false,
  message:
    'Your profile was changed in another tab or device. Reload to see it, then make your change again.',
}
const ALREADY_SET_UP = {
  ok: false,
  message:
    'Your profile was already saved in another tab or device. Reload to see it, then change it in Settings.',
}

function withStatement(statement: string): typeof validProfile {
  return { ...validProfile, philosophy: { ...validProfile.philosophy, statement } }
}

/** A save that must go through; returns the version it wrote. */
async function save(profile: typeof validProfile, openedAt: Date | null): Promise<Date> {
  const result = await savePersonaProfile(profile, USER_ID, openedAt)
  if (!result.ok) throw new Error(result.message)
  return result.updatedAt
}

beforeEach(() => vi.clearAllMocks())

describe('savePersonaProfile', () => {
  it('rejects an invalid payload and does not insert a document', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValueOnce({ id: creatorId, userId: USER_ID })

    await expect(savePersonaProfile({}, USER_ID, null)).rejects.toThrow()

    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(0)
  })

  it('refuses an answer over the maximum length and keeps the saved profile', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValue({ id: creatorId, userId: USER_ID })
    const openedAt = await save(validProfile, null)

    const tooLong = {
      ...validProfile,
      philosophy: { ...validProfile.philosophy, statement: 'a'.repeat(PERSONA_TEXT_MAX + 1) },
    }
    await expect(savePersonaProfile(tooLong, USER_ID, openedAt)).rejects.toThrow()

    const doc = await collections().personaProfiles.findOne({ creatorId })
    expect(doc?.data).toEqual(validProfile)
  })

  it('creates a document scoped to the session creator on a first save', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValueOnce({ id: creatorId, userId: USER_ID })

    const result = await savePersonaProfile(validProfile, USER_ID, null)

    const doc = await collections().personaProfiles.findOne({ creatorId })
    expect(result).toEqual({ ok: true, updatedAt: doc?.updatedAt })
    expect(doc).not.toBeNull()
    expect(doc?.creatorId).toBe(creatorId)
    expect(doc?.archetype).toBe('community-heart')
    expect(doc?.timezone).toBe('Europe/London')
    expect(doc?.data).toEqual(validProfile)
  })

  it('saves twice in a row from the same form, updating the single document in place', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValue({ id: creatorId, userId: USER_ID })

    const openedAt = await save(validProfile, null)
    const first = await collections().personaProfiles.findOne({ creatorId })

    const updatedProfile = {
      ...validProfile,
      philosophy: { ...validProfile.philosophy, statement: 'community first' },
    }
    await save(updatedProfile, openedAt)
    const second = await collections().personaProfiles.findOne({ creatorId })

    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(1)
    expect(second?.data.philosophy.statement).toBe('community first')
    expect(second?.createdAt).toEqual(first?.createdAt)
    expect(second?.updatedAt.getTime()).toBeGreaterThan(first?.updatedAt.getTime() ?? 0)
  })

  it('refuses a form opened before the profile last changed, and changes nothing', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValue({ id: creatorId, userId: USER_ID })
    const openedAt = await save(validProfile, null)
    await save(withStatement('saved in the other tab'), openedAt)
    const stored = await collections().personaProfiles.findOne({ creatorId })

    await expect(
      savePersonaProfile(withStatement('from the older tab'), USER_ID, openedAt),
    ).resolves.toEqual(CHANGED)

    await expect(collections().personaProfiles.findOne({ creatorId })).resolves.toEqual(stored)
  })

  it.each([
    ['a first save', null],
    ['a later one', validProfile],
  ])('accepts %s sent again after its answer was lost', async (_label, before) => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValue({ id: creatorId, userId: USER_ID })
    const openedAt = before && (await save(before, null))
    const profile = withStatement('sent twice')
    const savedAt = await save(profile, openedAt)

    await expect(savePersonaProfile(profile, USER_ID, openedAt)).resolves.toEqual({
      ok: true,
      updatedAt: savedAt,
    })
    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(1)
  })

  it('refuses a first save where a profile already exists, and changes nothing', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValue({ id: creatorId, userId: USER_ID })
    await save(validProfile, null)
    const stored = await collections().personaProfiles.findOne({ creatorId })

    await expect(
      savePersonaProfile(withStatement('from a left-open wizard'), USER_ID, null),
    ).resolves.toEqual(ALREADY_SET_UP)

    await expect(collections().personaProfiles.findOne({ creatorId })).resolves.toEqual(stored)
    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(1)
  })

  it('creates nothing for a form opened on a profile that is gone', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValueOnce({ id: creatorId, userId: USER_ID })

    await expect(savePersonaProfile(validProfile, USER_ID, new Date())).resolves.toEqual(CHANGED)

    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(0)
  })

  it('moves the version on even when the clock has not', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValue({ id: creatorId, userId: USER_ID })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const openedAt = await save(validProfile, null)
      const next = await save(withStatement('same millisecond'), openedAt)

      expect(next.getTime()).toBe(openedAt.getTime() + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects a version that is not a date', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValueOnce({ id: creatorId, userId: USER_ID })

    await expect(savePersonaProfile(validProfile, USER_ID, { $ne: null })).rejects.toThrow()

    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(0)
  })

  it('throws a write failure that is not a clash', async () => {
    mockRequireCreator.mockResolvedValueOnce({ id: randomUUID(), userId: USER_ID })
    const write = vi
      .spyOn(collections().personaProfiles.constructor.prototype, 'updateOne')
      .mockRejectedValueOnce(new Error('offline'))

    await expect(savePersonaProfile(validProfile, USER_ID, null)).rejects.toThrow('offline')
    write.mockRestore()
  })

  it('refuses answers from a form another account opened', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValueOnce({ id: creatorId, userId: USER_ID })

    await expect(savePersonaProfile(validProfile, 'user-2', null)).resolves.toEqual({
      ok: false,
      message: "You're signed in to a different account now. Reload the page.",
    })

    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(0)
  })

  it('refuses answers that do not say who they are for', async () => {
    const creatorId = randomUUID()
    mockRequireCreator.mockResolvedValueOnce({ id: creatorId, userId: USER_ID })

    await expect(savePersonaProfile(validProfile, undefined, null)).rejects.toThrow()

    await expect(collections().personaProfiles.countDocuments({ creatorId })).resolves.toBe(0)
  })

  it('says how to get back in when the session has ended', async () => {
    mockRequireCreator.mockRejectedValueOnce(new UnauthorizedError())
    const before = await collections().personaProfiles.countDocuments()

    await expect(savePersonaProfile(validProfile, USER_ID, null)).resolves.toEqual({
      ok: false,
      message: "You're signed out. Sign in again in another tab, then save.",
    })

    await expect(collections().personaProfiles.countDocuments()).resolves.toBe(before)
  })

  it('propagates any other requireCreator failure and does not insert a document', async () => {
    mockRequireCreator.mockRejectedValueOnce(new Error('database down'))
    const before = await collections().personaProfiles.countDocuments()

    await expect(savePersonaProfile(validProfile, USER_ID, null)).rejects.toThrow('database down')

    const after = await collections().personaProfiles.countDocuments()
    expect(after).toBe(before)
  })
})
