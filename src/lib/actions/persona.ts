'use server'

import { z } from 'zod'
import { collections } from '@/db'
import { assertWritable } from '@/db/writable'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import { personaInputSchema } from '@/lib/persona/schema'

// Returned, not thrown: production hides the message of a thrown error.
export type SavePersonaResult =
  { readonly ok: true } | { readonly ok: false; readonly message: string }

/**
 * `formUserId` is the user the form was opened for. It never decides whose
 * profile is written; a form left open across a change of account is refused.
 */
export async function savePersonaProfile(
  input: unknown,
  formUserId: unknown,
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
  const now = new Date()
  await assertWritable('personaProfiles')
  await collections().personaProfiles.updateOne(
    { creatorId: creator.id },
    {
      $set: {
        archetype: parsed.identity.archetype,
        timezone: parsed.constraints.timezone,
        data: parsed,
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  )
  return { ok: true }
}
