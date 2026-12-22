import { describe, expect, it } from 'vitest'
import {
  assembleProfile,
  CHAPTERS,
  chapterFields,
  toFormState,
  validateChapter,
  type FieldDef,
  type FieldErrors,
  type PersonaFormState,
} from '@/components/onboarding/persona-fields'
import {
  PERSONA_ITEM_MAX,
  PERSONA_ITEMS_MAX,
  PERSONA_TEXT_MAX,
  personaInputSchema,
} from '@/lib/persona/schema'
import { validPersonaProfile } from '../../fixtures/persona-profile'

const VALID = toFormState(validPersonaProfile)
const FIELDS = CHAPTERS.flatMap(chapterFields)
const LISTS = FIELDS.filter(({ type }) => type === 'list' || type === 'lines')
const TEXTS = FIELDS.filter(({ type }) => type === 'text')

const separator = (field: FieldDef): string => (field.type === 'lines' ? '\n' : ',')

function errorsOf(state: PersonaFormState): FieldErrors {
  return Object.assign({}, ...CHAPTERS.map((chapter) => validateChapter(chapter, state)))
}

function accepted(state: PersonaFormState): boolean {
  return personaInputSchema.safeParse(assembleProfile(state)).success
}

describe('persona answer limits', () => {
  it.each(TEXTS)('names $label when it is longer than a save allows', (field) => {
    // Space around an answer is trimmed on save, so it does not count.
    const longest = { ...VALID, [field.key]: ` ${'a'.repeat(PERSONA_TEXT_MAX)} ` }
    expect(errorsOf(longest)).toEqual({})
    expect(accepted(longest)).toBe(true)

    const over = { ...VALID, [field.key]: 'a'.repeat(PERSONA_TEXT_MAX + 1) }
    expect(errorsOf(over)).toEqual({
      [field.key]: `${field.label} has 2,001 characters, the limit is 2,000`,
    })
    expect(accepted(over)).toBe(false)
  })

  it.each(LISTS)('names $label when one entry is too long', (field) => {
    const entry = 'a'.repeat(PERSONA_ITEM_MAX)
    const longest = { ...VALID, [field.key]: [entry, entry].join(separator(field)) }
    expect(errorsOf(longest)).toEqual({})
    expect(accepted(longest)).toBe(true)

    const over = { ...VALID, [field.key]: ['a', `${entry}a`].join(separator(field)) }
    expect(errorsOf(over)).toEqual({
      [field.key]: `One entry in ${field.label} has 501 characters, the limit is 500`,
    })
    expect(accepted(over)).toBe(false)
  })

  it.each(LISTS)('names $label when it has too many entries', (field) => {
    const entries = Array.from({ length: PERSONA_ITEMS_MAX }, (_, index) => `entry ${index}`)
    const longest = { ...VALID, [field.key]: entries.join(separator(field)) }
    expect(errorsOf(longest)).toEqual({})
    expect(accepted(longest)).toBe(true)

    const over = { ...VALID, [field.key]: [...entries, 'one more'].join(separator(field)) }
    expect(errorsOf(over)).toEqual({
      [field.key]: `${field.label} has 51 entries, the limit is 50`,
    })
    expect(accepted(over)).toBe(false)
  })
})
