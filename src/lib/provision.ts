import { MongoServerError, ObjectId } from 'mongodb'
import { collections, toCreator, type Creator } from '@/db'

const DEFAULT_DISPLAY_NAME = 'Creator'
const TWITCH_PLATFORM = 'twitch'

const DUPLICATE_KEY = 11000

/**
 * Sign-in goes through here, so it has to be right without the unique index on
 * userId too: a new creator takes its user's id (Auth.js ids are ObjectIds), and
 * concurrent calls collide on `_id`. The loser then finds the winner's row.
 */
export async function provisionCreator(userId: string, displayName: string): Promise<Creator> {
  try {
    return await upsertCreator(userId, displayName)
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== DUPLICATE_KEY) throw error
    return upsertCreator(userId, displayName)
  }
}

async function upsertCreator(userId: string, displayName: string): Promise<Creator> {
  const { creators } = collections()
  // $setOnInsert applies only when the upsert inserts a new
  // document, so an existing creator's platforms array (mutated later via
  // $addToSet at platform-link time) is never touched by re-provisioning.
  const doc = await creators.findOneAndUpdate(
    { userId },
    {
      $setOnInsert: {
        _id: new ObjectId(userId),
        userId,
        displayName: displayName || DEFAULT_DISPLAY_NAME,
        timezone: 'UTC',
        platforms: [TWITCH_PLATFORM],
        createdAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after' },
  )
  if (!doc) {
    // upsert: true guarantees a matched-or-inserted document; findOneAndUpdate's
    // return type is nullable only for the non-upsert case.
    throw new Error(`provisionCreator: findOneAndUpdate returned no document for userId ${userId}`)
  }
  return toCreator(doc)
}
