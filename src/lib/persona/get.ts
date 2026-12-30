import { collections } from '@/db'
import { requireCreator } from '@/lib/tenant'
import { personaProfileSchema, type PersonaProfile } from '@/lib/persona/schema'

export interface SavedPersona {
  readonly profile: PersonaProfile
  /** The version of the profile; a save from a form opened on it must still find it. */
  readonly updatedAt: Date
}

export async function getPersonaProfile(): Promise<SavedPersona | null> {
  const creator = await requireCreator()
  const row = await collections().personaProfiles.findOne({ creatorId: creator.id })
  if (!row) return null
  return { profile: personaProfileSchema.parse(row.data), updatedAt: row.updatedAt }
}
