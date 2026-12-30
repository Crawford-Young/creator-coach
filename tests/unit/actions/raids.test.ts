// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/tenant', () => ({
  requireCreator: vi.fn(),
  UnauthorizedError: class UnauthorizedError extends Error {},
}))
vi.mock('@/lib/raids/commands', () => ({
  startRaidFor: vi.fn(async () => ({ ok: true, startedAt: '2026-08-08T12:00:00.000Z' })),
  cancelRaidFor: vi.fn(async () => ({ ok: true })),
  excludeChannelFor: vi.fn(async () => ({ ok: true })),
  suggestChannelAgainFor: vi.fn(async () => ({ ok: true })),
}))

import { cancelRaid, dontSuggestChannel, startRaid, suggestChannelAgain } from '@/lib/actions/raids'
import {
  cancelRaidFor,
  excludeChannelFor,
  startRaidFor,
  suggestChannelAgainFor,
} from '@/lib/raids/commands'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'

const commands = [startRaidFor, cancelRaidFor, excludeChannelFor, suggestChannelAgainFor]

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireCreator).mockResolvedValue({ id: 'session-creator' } as never)
})

describe('raid actions', () => {
  it('run as the session creator, ignoring a creatorId in the payload', async () => {
    const input = { broadcasterId: '501', creatorId: 'someone-else' }
    await expect(startRaid(input)).resolves.toMatchObject({ ok: true })
    await expect(dontSuggestChannel(input)).resolves.toEqual({ ok: true })
    await expect(cancelRaid()).resolves.toEqual({ ok: true })
    await expect(suggestChannelAgain(input)).resolves.toEqual({ ok: true })
    expect(suggestChannelAgainFor).toHaveBeenCalledExactlyOnceWith('session-creator', '501')
    expect(startRaidFor).toHaveBeenCalledExactlyOnceWith('session-creator', '501')
    expect(excludeChannelFor).toHaveBeenCalledExactlyOnceWith('session-creator', '501')
    expect(cancelRaidFor).toHaveBeenCalledExactlyOnceWith('session-creator')
  })

  it.each([
    undefined,
    {},
    { broadcasterId: 501 },
    { broadcasterId: '' },
    { broadcasterId: '1'.repeat(21) },
    { broadcasterId: '501&to_broadcaster_id=7' },
    { broadcasterId: '501\n' },
    { broadcasterId: { $ne: null } },
  ])('reject %j before any command runs', async (input) => {
    await expect(startRaid(input as never)).rejects.toThrow()
    await expect(dontSuggestChannel(input as never)).rejects.toThrow()
    await expect(suggestChannelAgain(input as never)).rejects.toThrow()
    for (const command of commands) expect(command).not.toHaveBeenCalled()
  })

  it('say the caller is signed out, and run nothing', async () => {
    vi.mocked(requireCreator).mockRejectedValue(new UnauthorizedError())
    const signedOut = { ok: false, code: 'signed_out' }
    await expect(startRaid({ broadcasterId: '501' })).resolves.toEqual(signedOut)
    await expect(cancelRaid()).resolves.toEqual(signedOut)
    await expect(dontSuggestChannel({ broadcasterId: '501' })).resolves.toEqual(signedOut)
    await expect(suggestChannelAgain({ broadcasterId: '501' })).resolves.toEqual(signedOut)
    for (const command of commands) expect(command).not.toHaveBeenCalled()
  })

  it('do nothing when the session cannot be checked', async () => {
    vi.mocked(requireCreator).mockRejectedValue(new Error('Not authenticated'))
    await expect(startRaid({ broadcasterId: '501' })).rejects.toThrow('Not authenticated')
    await expect(cancelRaid()).rejects.toThrow('Not authenticated')
    await expect(dontSuggestChannel({ broadcasterId: '501' })).rejects.toThrow('Not authenticated')
    await expect(suggestChannelAgain({ broadcasterId: '501' })).rejects.toThrow('Not authenticated')
    for (const command of commands) expect(command).not.toHaveBeenCalled()
  })
})
