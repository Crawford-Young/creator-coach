// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { loadRaidAccess } from '@/lib/raids/access'
import { ALL_RAID_SCOPES, seedTwitchAccount } from '../../fixtures/helix'

describe('loadRaidAccess', () => {
  it('is no_twitch when the creator has no Twitch account', async () => {
    await expect(loadRaidAccess(randomUUID())).resolves.toEqual({ status: 'no_twitch' })
  })

  it('does not count an account on another platform', async () => {
    const { creatorId } = await seedTwitchAccount({ platform: 'youtube' })
    await expect(loadRaidAccess(creatorId)).resolves.toEqual({ status: 'no_twitch' })
  })

  it.each(['reauth_required', 'disconnected'] as const)(
    'is reauth when the account status is %s, whatever its scopes',
    async (status) => {
      const { creatorId } = await seedTwitchAccount({ status, scopes: [] })
      await expect(loadRaidAccess(creatorId)).resolves.toEqual({ status: 'reauth' })
    },
  )

  it.each(['user:read:follows', 'channel:manage:raids'])(
    'is missing_scopes without %s',
    async (missing) => {
      const { creatorId } = await seedTwitchAccount({
        scopes: ALL_RAID_SCOPES.filter((scope) => scope !== missing),
      })
      await expect(loadRaidAccess(creatorId)).resolves.toEqual({ status: 'missing_scopes' })
    },
  )

  it('is ready, with the account, once active and holding both scopes', async () => {
    const account = await seedTwitchAccount()
    await seedTwitchAccount()
    await expect(loadRaidAccess(account.creatorId)).resolves.toEqual({ status: 'ready', account })
  })
})
