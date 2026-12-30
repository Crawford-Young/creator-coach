'use server'

import { isDeepStrictEqual } from 'node:util'
import { MongoServerError } from 'mongodb'
import { z } from 'zod'
import { collections } from '@/db'
import { assertWritable } from '@/db/writable'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import { personaInputSchema } from '@/lib/persona/schema'

const DUPLICATE_KEY = 11000
const CHANGED_MESSAGE =
  'Your profile was changed in another tab or device. Reload to see it, then make your change again.'
// Set-up is closed once there is a profile, so a reload leads to the dashboard.
const ALREADY_SET_UP_MESSAGE =
  'Your profile was already saved in another tab or device. Reload to see it, then change it in Settings.'
const versionSchema = z.date().nullable()

// Returned, not thrown: production hides the message of a thrown error.
export type SavePersonaResult =
  { readonly ok: true; readonly updatedAt: Date } | { readonly ok: false; readonly message: string }

/**
 * `formUserId` is the user the form was opened for. It never decides whose
 * profile is written; a form left open across a change of account is refused.
 * `openedAt` is the version the form was opened on, null when there was no
 * profile yet; a profile changed since then is left as it is.
 */
export async function savePersonaProfile(
  input: unknown,
  formUserId: unknown,
  openedAt: unknown,
): Promise<SavePersonaResult> {
  const creator = await requireCreator().catch((error: unknown) => {
    if (error instanceof UnauthorizedError) return null
    throw error
  })
  // The session cookie is shared by the tabs, so signing in elsewhere is enough.
  if (!creator) {
    return { ok: false, message: "You're signed out. Sign in again in another tab, then save." }
  }
  if (z.string().parse(formUserId) !== creator.userId) {
    return {
      ok: false,
      message: "You're signed in to a different account now. Reload the page.",
    }
  }
  const parsed = personaInputSchema.parse(input)
  const version = versionSchema.parse(openedAt)
  // Past the version it replaces even within one millisecond, so no other form
  // still matches.
  const now = new Date(Math.max(Date.now(), (version?.getTime() ?? 0) + 1))
  await assertWritable('personaProfiles')
  // The version is part of the filter, so the database checks and writes as one.
  // Only a first save may insert; where a profile exists, the unique index
  // refuses the second row.
  const written = await collections()
    .personaProfiles.updateOne(
      { creatorId: creator.id, updatedAt: version ?? { $exists: false } },
      {
        $set: {
          archetype: parsed.identity.archetype,
          timezone: parsed.constraints.timezone,
          data: parsed,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: version === null },
    )
    .catch((error: unknown) => {
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) return null
      throw error
    })
  if (!written || written.matchedCount + written.upsertedCount === 0) {
    // The answer to a save can get lost on its way; the same save sent again is
    // not a change made elsewhere.
    const stored = await collections().personaProfiles.findOne({ creatorId: creator.id })
    if (stored && isDeepStrictEqual(stored.data, parsed)) {
      return { ok: true, updatedAt: stored.updatedAt }
    }
    return { ok: false, message: version === null ? ALREADY_SET_UP_MESSAGE : CHANGED_MESSAGE }
  }
  return { ok: true, updatedAt: now }
}
