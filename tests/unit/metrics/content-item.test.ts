// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ObjectId } from 'mongodb'
import { collections, type ContentItemDoc } from '@/db'
import { getContentItem } from '@/lib/metrics/content-item'

function newCreatorId(): string {
  return new ObjectId().toHexString()
}

async function insertItem(
  creatorId: string,
  overrides: Partial<ContentItemDoc> = {},
): Promise<ContentItemDoc> {
  const now = new Date()
  const doc: ContentItemDoc = {
    _id: new ObjectId(),
    creatorId,
    platform: 'twitch',
    type: 'vod',
    externalId: `ext-${randomUUID()}`,
    title: 'A stream',
    publishedAt: new Date('2026-08-01T12:00:00.000Z'),
    url: 'https://www.twitch.tv/videos/1',
    raw: { secret: 'verbatim payload' },
    firstSeenAt: now,
    lastSyncAt: now,
    ...overrides,
  }
  await collections().contentItems.insertOne(doc)
  return doc
}

describe('getContentItem', () => {
  it('returns the creator’s own item: hex id, display fields and the series key, no raw', async () => {
    const creatorId = newCreatorId()
    const item = await insertItem(creatorId, {
      platform: 'youtube',
      type: 'video',
      title: 'Patch notes',
      url: 'https://www.youtube.com/watch?v=abc',
      thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
      durationSec: 600,
    })

    const detail = await getContentItem(creatorId, item._id.toHexString())

    expect(detail).toEqual({
      id: item._id.toHexString(),
      platform: 'youtube',
      type: 'video',
      externalId: item.externalId,
      title: 'Patch notes',
      publishedAt: item.publishedAt,
      url: 'https://www.youtube.com/watch?v=abc',
      thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
      durationSec: 600,
    })
  })

  it('omits the optional fields an item never had', async () => {
    const creatorId = newCreatorId()
    const item = await insertItem(creatorId)

    const detail = await getContentItem(creatorId, item._id.toHexString())

    expect(detail).not.toBeNull()
    expect(detail).not.toHaveProperty('thumbnailUrl')
    expect(detail).not.toHaveProperty('durationSec')
  })

  // The URL id is never trusted alone: an id that exists but belongs to
  // another tenant reads exactly like one that does not exist.
  it('returns null for another creator’s item', async () => {
    const owner = newCreatorId()
    const item = await insertItem(owner)

    expect(await getContentItem(newCreatorId(), item._id.toHexString())).toBeNull()
  })

  it('returns null for a well-formed id that matches no item', async () => {
    expect(await getContentItem(newCreatorId(), new ObjectId().toHexString())).toBeNull()
  })

  // `ObjectId.isValid` accepts any 12-character string as 12 raw bytes, so it
  // is not the guard; only the canonical 24-char lowercase hex form passes.
  it.each([
    ['a word', 'not-an-id'],
    ['an empty segment', ''],
    ['a 12-character string ObjectId.isValid would accept', 'abcdefghijkl'],
    ['24 characters that are not hex', 'zzzzzzzzzzzzzzzzzzzzzzzz'],
    ['uppercase hex', '64B000000000000000000001'],
    ['a hex id with trailing junk', '64b000000000000000000001x'],
  ])('returns null, rather than throwing, for %s', async (_label, id) => {
    expect(await getContentItem(newCreatorId(), id)).toBeNull()
  })
})
