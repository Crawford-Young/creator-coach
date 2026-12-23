import { collections, type PlatformAccountDoc } from '@/db'
import { RAID_SCOPES } from '@/lib/raids/scopes'

interface RaidAccessBlocked {
  readonly status: 'no_twitch' | 'reauth' | 'missing_scopes'
}

/** `account` holds the encrypted platform tokens: server only, never a prop or an action result. */
interface RaidAccessReady {
  readonly status: 'ready'
  readonly account: PlatformAccountDoc
}

export type RaidAccess = RaidAccessBlocked | RaidAccessReady

/** Whether this creator's Twitch account can be used to find and start raids. */
export async function loadRaidAccess(creatorId: string): Promise<RaidAccess> {
  const account = await collections().platformAccounts.findOne({ creatorId, platform: 'twitch' })
  if (!account) return { status: 'no_twitch' }
  if (account.status !== 'active') return { status: 'reauth' }
  if (!RAID_SCOPES.every((scope) => account.scopes.includes(scope))) {
    return { status: 'missing_scopes' }
  }
  return { status: 'ready', account }
}
