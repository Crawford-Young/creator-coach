import { describe, it, expect } from 'vitest'
import {
  PERSONA_ITEM_MAX,
  PERSONA_ITEMS_MAX,
  PERSONA_TEXT_MAX,
  personaInputSchema,
  personaProfileSchema,
} from '@/lib/persona/schema'

const valid = {
  identity: { mainDraw: 'community heart', archetype: 'community-heart' },
  contentPillars: {
    anchor: { name: 'CS2', mode: 'ranked + squad nights' },
    rotation: ['Valorant'],
  },
  voice: {
    toneWords: ['calm'],
    sampleLines: ['gg'],
    dos: ['uplift'],
    donts: ['rage'],
    wildcardDial: 6,
  },
  philosophy: { values: ['care'], statement: 'people first' },
  audience: { description: 'the campfire', servesWho: 'regulars' },
  constraints: {
    timezone: 'Europe/London',
    weeklySchedule: 'eves',
    collabAvailability: 'weekends',
  },
  sustainability: {
    energyPatterns: 'morning low',
    burnoutTriggers: ['over-streaming'],
    restNeeds: '1 day/wk',
  },
  platforms: { primary: { type: 'twitch', handle: 'x' }, clipTargets: ['tiktok'] },
}

describe('personaProfileSchema', () => {
  it('accepts a complete profile', () => {
    expect(personaProfileSchema.parse(valid)).toBeTruthy()
  })

  it('rejects a missing identity.archetype', () => {
    const bad = { ...valid, identity: { mainDraw: 'x' } }
    expect(() => personaProfileSchema.parse(bad)).toThrow()
  })

  it('rejects wildcardDial > 10', () => {
    expect(() =>
      personaProfileSchema.parse({ ...valid, voice: { ...valid.voice, wildcardDial: 11 } }),
    ).toThrow()
  })

  it('rejects wildcardDial < 0', () => {
    expect(() =>
      personaProfileSchema.parse({ ...valid, voice: { ...valid.voice, wildcardDial: -1 } }),
    ).toThrow()
  })

  it('accepts wildcardDial at boundary 0', () => {
    expect(
      personaProfileSchema.parse({ ...valid, voice: { ...valid.voice, wildcardDial: 0 } }),
    ).toBeTruthy()
  })

  it('accepts wildcardDial at boundary 10', () => {
    expect(
      personaProfileSchema.parse({ ...valid, voice: { ...valid.voice, wildcardDial: 10 } }),
    ).toBeTruthy()
  })

  it('rejects non-integer wildcardDial', () => {
    expect(() =>
      personaProfileSchema.parse({ ...valid, voice: { ...valid.voice, wildcardDial: 6.5 } }),
    ).toThrow()
  })

  it('rejects empty string in identity.mainDraw', () => {
    expect(() =>
      personaProfileSchema.parse({ ...valid, identity: { mainDraw: '', archetype: 'x' } }),
    ).toThrow()
  })

  it('rejects missing contentPillars.anchor.name', () => {
    expect(() =>
      personaProfileSchema.parse({
        ...valid,
        contentPillars: { anchor: { mode: 'ranked' }, rotation: [] },
      }),
    ).toThrow()
  })

  it('rejects missing philosophy.statement', () => {
    expect(() =>
      personaProfileSchema.parse({
        ...valid,
        philosophy: { values: ['care'] },
      }),
    ).toThrow()
  })

  it('rejects empty string in audience.description', () => {
    expect(() =>
      personaProfileSchema.parse({
        ...valid,
        audience: { description: '', servesWho: 'regulars' },
      }),
    ).toThrow()
  })

  it('rejects missing platforms.primary.handle', () => {
    expect(() =>
      personaProfileSchema.parse({
        ...valid,
        platforms: { primary: { type: 'twitch' }, clipTargets: [] },
      }),
    ).toThrow()
  })
})

interface Leaf {
  readonly path: readonly string[]
  readonly value: unknown
}

function leaves(value: unknown, path: readonly string[] = []): Leaf[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [{ path, value }]
  return Object.entries(value).flatMap(([key, child]) => leaves(child, [...path, key]))
}

function withValue(path: readonly string[], value: unknown): unknown {
  const copy: unknown = structuredClone(valid)
  const parent = path
    .slice(0, -1)
    .reduce<unknown>((node, key) => Reflect.get(Object(node), key), copy)
  Reflect.set(Object(parent), path[path.length - 1] ?? '', value)
  return copy
}

const fields = leaves(valid)
const textPaths = fields.filter(({ value }) => typeof value === 'string').map(({ path }) => path)
const listPaths = fields.filter(({ value }) => Array.isArray(value)).map(({ path }) => path)

describe('personaInputSchema', () => {
  it('covers every text and list field', () => {
    expect(textPaths).toHaveLength(14)
    expect(listPaths).toHaveLength(8)
  })

  it.each(textPaths.map((path) => [path.join('.'), path] as const))(
    'limits %s, which a stored profile may still exceed',
    (_, path) => {
      const longest = withValue(path, 'a'.repeat(PERSONA_TEXT_MAX))
      const tooLong = withValue(path, 'a'.repeat(PERSONA_TEXT_MAX + 1))

      expect(personaInputSchema.safeParse(longest).success).toBe(true)
      expect(personaInputSchema.safeParse(tooLong).error?.issues.map((i) => i.path)).toEqual([path])
      expect(personaProfileSchema.safeParse(tooLong).success).toBe(true)
      expect(personaInputSchema.safeParse(withValue(path, '')).success).toBe(false)
    },
  )

  it.each(listPaths.map((path) => [path.join('.'), path] as const))(
    'limits the entries of %s and their length, which a stored profile may still exceed',
    (_, path) => {
      const full = withValue(path, Array(PERSONA_ITEMS_MAX).fill('a'.repeat(PERSONA_ITEM_MAX)))
      const tooMany = withValue(path, Array(PERSONA_ITEMS_MAX + 1).fill('a'))
      const tooLong = withValue(path, ['a'.repeat(PERSONA_ITEM_MAX + 1)])

      expect(personaInputSchema.safeParse(full).success).toBe(true)
      for (const [input, issuePath] of [
        [tooMany, path],
        [tooLong, [...path, 0]],
      ] as const) {
        expect(personaInputSchema.safeParse(input).error?.issues.map((i) => i.path)).toEqual([
          issuePath,
        ])
        expect(personaProfileSchema.safeParse(input).success).toBe(true)
      }
    },
  )
})
