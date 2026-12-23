// @vitest-environment node
import { Collection, ObjectId } from 'mongodb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { collections, type PlatformAccountDoc } from '@/db'
import { linkPlatformAccount, type AccountLink } from '@/lib/connections/link-account'

function link(creatorId: string, externalId: string, attempt = externalId): AccountLink {
  return {
    creatorId,
    platform: 'youtube',
    externalId,
    handle: `handle-${externalId}`,
    fields: {
      accessToken: `v1:${attempt}`,
      refreshToken: `v1:refresh-${attempt}`,
      scopes: ['scope'],
      status: 'active',
      lastSyncAt: new Date(),
    },
  }
}

const rowsOf = (creatorId: string): Promise<PlatformAccountDoc[]> =>
  collections().platformAccounts.find({ creatorId }).toArray()

/** Lets `rival` connect right after the next connect has found no row of its own. */
function overtakeWith(rival: AccountLink): void {
  const real = Collection.prototype.updateOne
  vi.spyOn(Collection.prototype, 'updateOne').mockImplementationOnce(async function (
    this: Collection,
    ...args
  ) {
    const result = await real.apply(this, args)
    await linkPlatformAccount(rival)
    return result
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('linkPlatformAccount', () => {
  it('lets one of many parallel first connects of different channels win, whole', async () => {
    const creatorId = new ObjectId().toHexString()
    const channels = Array.from({ length: 8 }, (_, i) => `channel-${i}`)

    const linked = await Promise.all(
      channels.map((channel) => linkPlatformAccount(link(creatorId, channel))),
    )

    const winners = channels.filter((_, i) => linked[i])
    expect(winners).toHaveLength(1)
    const rows = await rowsOf(creatorId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      externalId: winners[0],
      handle: `handle-${winners[0]}`,
      accessToken: `v1:${winners[0]}`,
      refreshToken: `v1:refresh-${winners[0]}`,
    })
  })

  it('accepts every parallel first connect of the same channel, in one row', async () => {
    const creatorId = new ObjectId().toHexString()

    const linked = await Promise.all(
      Array.from({ length: 8 }, (_, i) => linkPlatformAccount(link(creatorId, 'same', `try-${i}`))),
    )

    expect(linked).toEqual(Array(8).fill(true))
    expect(await rowsOf(creatorId)).toHaveLength(1)
  })

  it('stores its own tokens when the same channel was connected in between', async () => {
    const creatorId = new ObjectId().toHexString()
    overtakeWith(link(creatorId, 'same', 'rival'))

    expect(await linkPlatformAccount(link(creatorId, 'same', 'mine'))).toBe(true)

    const rows = await rowsOf(creatorId)
    expect(rows.map((row) => row.accessToken)).toEqual(['v1:mine'])
  })

  it('gives way when another channel was connected in between', async () => {
    const creatorId = new ObjectId().toHexString()
    overtakeWith(link(creatorId, 'other'))

    expect(await linkPlatformAccount(link(creatorId, 'mine'))).toBe(false)

    const rows = await rowsOf(creatorId)
    expect(rows.map((row) => [row.externalId, row.accessToken])).toEqual([['other', 'v1:other']])
  })
})
