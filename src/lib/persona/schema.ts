import { z } from 'zod'

/** The longest single answer the wizard may save, in characters. */
export const PERSONA_TEXT_MAX = 2000
/** The longest entry in a list answer, in characters. */
export const PERSONA_ITEM_MAX = 500
/** The most entries in one list answer. */
export const PERSONA_ITEMS_MAX = 50

const WILDCARD_MIN = 0
const WILDCARD_MAX = 10

function profileSchema(text: z.ZodString, list: z.ZodArray<z.ZodString>) {
  return z.object({
    identity: z.object({ mainDraw: text, archetype: text }),
    contentPillars: z.object({
      anchor: z.object({ name: text, mode: text }),
      rotation: list,
    }),
    voice: z.object({
      toneWords: list,
      sampleLines: list,
      dos: list,
      donts: list,
      wildcardDial: z.number().int().min(WILDCARD_MIN).max(WILDCARD_MAX),
    }),
    philosophy: z.object({ values: list, statement: text }),
    audience: z.object({ description: text, servesWho: text }),
    constraints: z.object({ timezone: text, weeklySchedule: text, collabAvailability: text }),
    sustainability: z.object({ energyPatterns: text, burnoutTriggers: list, restNeeds: text }),
    platforms: z.object({
      primary: z.object({ type: text, handle: text }),
      clipTargets: list,
    }),
  })
}

/** Reads a stored profile. It has no maximum lengths, so one saved before they existed still loads. */
export const personaProfileSchema = profileSchema(z.string().min(1), z.array(z.string()))

/** Checks a profile before it is saved: the same shape, with maximum lengths. */
export const personaInputSchema = profileSchema(
  z.string().min(1).max(PERSONA_TEXT_MAX),
  z.array(z.string().max(PERSONA_ITEM_MAX)).max(PERSONA_ITEMS_MAX),
)

export type PersonaProfile = z.infer<typeof personaProfileSchema>
