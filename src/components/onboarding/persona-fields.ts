import { NUMBER_FORMAT } from '@/lib/format'
import {
  PERSONA_ITEM_MAX,
  PERSONA_ITEMS_MAX,
  PERSONA_TEXT_MAX,
  type PersonaProfile,
} from '@/lib/persona/schema'

export const WILDCARD_MIN = 0
export const WILDCARD_MAX = 10
const WILDCARD_DEFAULT = '5'

/** `list` is one line split on commas; `lines` is one entry per line, so an entry can hold a comma. */
type FieldType = 'text' | 'number' | 'list' | 'lines' | 'timezone'

export interface PersonaFormState {
  readonly mainDraw: string
  readonly archetype: string
  readonly description: string
  readonly servesWho: string
  readonly anchorName: string
  readonly anchorMode: string
  readonly rotation: string
  readonly toneWords: string
  readonly sampleLines: string
  readonly dos: string
  readonly donts: string
  readonly wildcardDial: string
  readonly values: string
  readonly statement: string
  readonly timezone: string
  readonly weeklySchedule: string
  readonly collabAvailability: string
  readonly energyPatterns: string
  readonly burnoutTriggers: string
  readonly restNeeds: string
  readonly platformType: string
  readonly handle: string
  readonly clipTargets: string
}

export type FieldKey = keyof PersonaFormState
export type FieldErrors = Partial<Record<FieldKey, string>>

export interface FieldDef {
  readonly key: FieldKey
  readonly label: string
  readonly type: FieldType
  readonly required?: boolean
  readonly hint?: string
}

export interface SectionDef {
  readonly title: string
  readonly fields: readonly FieldDef[]
}

export interface ChapterDef {
  readonly title: string
  readonly sections: readonly SectionDef[]
}

const COMMA_HINT = 'Separate with commas.'
const LINE_HINT = 'One per line.'
const LIST_JOINER = ', '

export const CHAPTERS: readonly ChapterDef[] = [
  {
    title: 'Identity and draw',
    sections: [
      {
        title: 'Identity',
        fields: [
          {
            key: 'mainDraw',
            label: 'Main draw',
            type: 'text',
            required: true,
            hint: 'Why people come to your channel.',
          },
          {
            key: 'archetype',
            label: 'Archetype',
            type: 'text',
            required: true,
            hint: 'For example mentor, competitor or host.',
          },
        ],
      },
      {
        title: 'Audience',
        fields: [
          { key: 'description', label: 'Audience description', type: 'text', required: true },
          { key: 'servesWho', label: 'Who it serves', type: 'text', required: true },
        ],
      },
    ],
  },
  {
    title: 'Voice and pillars',
    sections: [
      {
        title: 'Content pillars',
        fields: [
          {
            key: 'anchorName',
            label: 'Anchor name',
            type: 'text',
            required: true,
            hint: 'The game or topic you return to most.',
          },
          {
            key: 'anchorMode',
            label: 'Anchor mode',
            type: 'text',
            required: true,
            hint: 'How you usually play or present it.',
          },
          { key: 'rotation', label: 'Rotation', type: 'list', hint: COMMA_HINT },
        ],
      },
      {
        title: 'Voice',
        fields: [
          { key: 'toneWords', label: 'Tone words', type: 'list', hint: COMMA_HINT },
          {
            key: 'wildcardDial',
            label: 'Wildcard dial',
            type: 'number',
            required: true,
            hint: `From ${WILDCARD_MIN}, predictable, to ${WILDCARD_MAX}, anything goes.`,
          },
          { key: 'sampleLines', label: 'Sample lines', type: 'lines', hint: LINE_HINT },
          { key: 'dos', label: 'Dos', type: 'lines', hint: LINE_HINT },
          { key: 'donts', label: "Don'ts", type: 'lines', hint: LINE_HINT },
        ],
      },
      {
        title: 'Philosophy',
        fields: [
          { key: 'values', label: 'Values', type: 'list', hint: COMMA_HINT },
          { key: 'statement', label: 'Philosophy statement', type: 'text', required: true },
        ],
      },
    ],
  },
  {
    title: 'Rhythm and platforms',
    sections: [
      {
        title: 'Schedule',
        fields: [
          {
            key: 'timezone',
            label: 'Timezone',
            type: 'timezone',
            required: true,
            hint: 'The zone your schedule is in.',
          },
          { key: 'weeklySchedule', label: 'Weekly schedule', type: 'text', required: true },
          {
            key: 'collabAvailability',
            label: 'Collab availability',
            type: 'text',
            required: true,
          },
        ],
      },
      {
        title: 'Energy',
        fields: [
          { key: 'energyPatterns', label: 'Energy patterns', type: 'text', required: true },
          { key: 'restNeeds', label: 'Rest needs', type: 'text', required: true },
          { key: 'burnoutTriggers', label: 'Burnout triggers', type: 'list', hint: COMMA_HINT },
        ],
      },
      {
        title: 'Platforms',
        fields: [
          {
            key: 'platformType',
            label: 'Primary platform',
            type: 'text',
            required: true,
            hint: 'For example Twitch.',
          },
          { key: 'handle', label: 'Handle', type: 'text', required: true },
          { key: 'clipTargets', label: 'Clip targets', type: 'list', hint: COMMA_HINT },
        ],
      },
    ],
  },
]

export const INITIAL_STATE: PersonaFormState = {
  mainDraw: '',
  archetype: '',
  description: '',
  servesWho: '',
  anchorName: '',
  anchorMode: '',
  rotation: '',
  toneWords: '',
  sampleLines: '',
  dos: '',
  donts: '',
  wildcardDial: WILDCARD_DEFAULT,
  values: '',
  statement: '',
  timezone: '',
  weeklySchedule: '',
  collabAvailability: '',
  energyPatterns: '',
  burnoutTriggers: '',
  restNeeds: '',
  platformType: '',
  handle: '',
  clipTargets: '',
}

function splitTrimmed(value: string, separator: string): string[] {
  return value
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function toList(value: string): string[] {
  return splitTrimmed(value, ',')
}

export function toLines(value: string): string[] {
  return splitTrimmed(value, '\n')
}

function isDialValue(value: string): boolean {
  const parsed = Number(value)
  return (
    value.trim() !== '' &&
    Number.isInteger(parsed) &&
    parsed >= WILDCARD_MIN &&
    parsed <= WILDCARD_MAX
  )
}

function limitError(subject: string, count: number, unit: string, max: number): string | undefined {
  if (count <= max) return undefined
  return `${subject} has ${NUMBER_FORMAT.format(count)} ${unit}, the limit is ${NUMBER_FORMAT.format(max)}`
}

function entriesError(label: string, entries: readonly string[]): string | undefined {
  const longest = Math.max(0, ...entries.map((entry) => entry.length))
  return (
    limitError(label, entries.length, 'entries', PERSONA_ITEMS_MAX) ??
    limitError(`One entry in ${label}`, longest, 'characters', PERSONA_ITEM_MAX)
  )
}

function fieldError(field: FieldDef, value: string): string | undefined {
  if (field.type === 'number') {
    if (isDialValue(value)) return undefined
    return `${field.label} must be a whole number from ${WILDCARD_MIN} to ${WILDCARD_MAX}`
  }
  if (field.type === 'list') return entriesError(field.label, toList(value))
  if (field.type === 'lines') return entriesError(field.label, toLines(value))
  const answer = value.trim()
  if (field.required && !answer) return `${field.label} is required`
  return limitError(field.label, answer.length, 'characters', PERSONA_TEXT_MAX)
}

export function chapterFields(chapter: ChapterDef): readonly FieldDef[] {
  return chapter.sections.flatMap((section) => section.fields)
}

export function validateChapter(chapter: ChapterDef, state: PersonaFormState): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of chapterFields(chapter)) {
    const error = fieldError(field, state[field.key])
    if (error) errors[field.key] = error
  }
  return errors
}

export function assembleProfile(state: PersonaFormState): PersonaProfile {
  return {
    identity: { mainDraw: state.mainDraw.trim(), archetype: state.archetype.trim() },
    contentPillars: {
      anchor: { name: state.anchorName.trim(), mode: state.anchorMode.trim() },
      rotation: toList(state.rotation),
    },
    voice: {
      toneWords: toList(state.toneWords),
      sampleLines: toLines(state.sampleLines),
      dos: toLines(state.dos),
      donts: toLines(state.donts),
      wildcardDial: Number(state.wildcardDial),
    },
    philosophy: { values: toList(state.values), statement: state.statement.trim() },
    audience: { description: state.description.trim(), servesWho: state.servesWho.trim() },
    constraints: {
      timezone: state.timezone.trim(),
      weeklySchedule: state.weeklySchedule.trim(),
      collabAvailability: state.collabAvailability.trim(),
    },
    sustainability: {
      energyPatterns: state.energyPatterns.trim(),
      burnoutTriggers: toList(state.burnoutTriggers),
      restNeeds: state.restNeeds.trim(),
    },
    platforms: {
      primary: { type: state.platformType.trim(), handle: state.handle.trim() },
      clipTargets: toList(state.clipTargets),
    },
  }
}

/** The reverse of `assembleProfile`, for editing a saved profile. */
export function toFormState(profile: PersonaProfile): PersonaFormState {
  const { identity, contentPillars, voice, philosophy, audience } = profile
  const { constraints, sustainability, platforms } = profile
  return {
    mainDraw: identity.mainDraw,
    archetype: identity.archetype,
    description: audience.description,
    servesWho: audience.servesWho,
    anchorName: contentPillars.anchor.name,
    anchorMode: contentPillars.anchor.mode,
    rotation: contentPillars.rotation.join(LIST_JOINER),
    toneWords: voice.toneWords.join(LIST_JOINER),
    sampleLines: voice.sampleLines.join('\n'),
    dos: voice.dos.join('\n'),
    donts: voice.donts.join('\n'),
    wildcardDial: String(voice.wildcardDial),
    values: philosophy.values.join(LIST_JOINER),
    statement: philosophy.statement,
    timezone: constraints.timezone,
    weeklySchedule: constraints.weeklySchedule,
    collabAvailability: constraints.collabAvailability,
    energyPatterns: sustainability.energyPatterns,
    burnoutTriggers: sustainability.burnoutTriggers.join(LIST_JOINER),
    restNeeds: sustainability.restNeeds,
    platformType: platforms.primary.type,
    handle: platforms.primary.handle,
    clipTargets: platforms.clipTargets.join(LIST_JOINER),
  }
}
