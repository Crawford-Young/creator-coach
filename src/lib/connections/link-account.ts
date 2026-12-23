import { collections, type Platform, type PlatformAccountDoc } from '@/db'
import { assertWritable } from '@/db/writable'

export interface AccountLink {
  readonly creatorId: string
  readonly platform: Platform
  readonly externalId: string
  readonly handle: string
  /** What every connect renews; a field left out keeps its stored value. */
  readonly fields: Pick<PlatformAccountDoc, 'accessToken' | 'scopes' | 'status'> &
    Partial<Pick<PlatformAccountDoc, 'refreshToken' | 'tokenExpiresAt' | 'lastSyncAt'>>
}

/**
 * Connects a channel, or renews its connection. Returns false, and changes
 * nothing, when the creator already has another channel on that platform.
 *
 * No write here can touch another channel's row, so nothing depends on a read
 * that may be stale. Not one upsert with externalId in its filter: that would
 * add a second row wherever the unique (creatorId, platform) index is missing.
 */
export async function linkPlatformAccount(link: AccountLink): Promise<boolean> {
  const { creatorId, platform, externalId, handle, fields } = link
  const { platformAccounts } = collections()
  const renew = async (): Promise<boolean> => {
    const result = await platformAccounts.updateOne(
      { creatorId, platform, externalId },
      { $set: fields },
    )
    return result.matchedCount === 1
  }

  if (await renew()) return true
  await assertWritable('platformAccounts')
  const { upsertedCount } = await platformAccounts.updateOne(
    { creatorId, platform },
    { $setOnInsert: { ...fields, externalId, handle, linkedAt: new Date() } },
    { upsert: true },
  )
  // A row that appeared in between may be this same channel, connected in parallel.
  return upsertedCount === 1 || renew()
}
