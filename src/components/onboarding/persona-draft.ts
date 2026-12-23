import { z } from 'zod'
import { CHAPTERS, INITIAL_STATE, type FieldKey, type PersonaFormState } from './persona-fields'

// Unsaved answers, kept in this tab so a reload does not lose them. Storage can
// be blocked or full, and the wizard must work all the same: nothing here throws.

export interface PersonaDraft {
  readonly chapterIndex: number
  readonly state: PersonaFormState
}

const KEY_PREFIX = 'creator-coach:persona-draft:'

const answers = Object.fromEntries(
  Object.keys(INITIAL_STATE).map((key) => [key, z.string()]),
) as Record<FieldKey, z.ZodString>

// Strict, so a draft from a form with other fields is not half restored.
const draftSchema = z.strictObject({
  chapterIndex: z
    .number()
    .int()
    .min(0)
    .max(CHAPTERS.length - 1),
  state: z.strictObject(answers),
})

export function readDraft(userId: string): PersonaDraft | null {
  try {
    const stored = sessionStorage.getItem(KEY_PREFIX + userId)
    return stored === null ? null : draftSchema.parse(JSON.parse(stored))
  } catch {
    return null
  }
}

export function writeDraft(userId: string, draft: PersonaDraft): void {
  try {
    sessionStorage.setItem(KEY_PREFIX + userId, JSON.stringify(draft))
  } catch {
    // The answers then last only as long as the page.
  }
}

export function clearDraft(userId: string): void {
  try {
    sessionStorage.removeItem(KEY_PREFIX + userId)
  } catch {
    // Storage that cannot be reached holds no draft to remove.
  }
}
