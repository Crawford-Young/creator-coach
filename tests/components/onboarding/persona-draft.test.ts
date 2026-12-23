import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearDraft, readDraft, writeDraft } from '@/components/onboarding/persona-draft'
import { CHAPTERS, INITIAL_STATE } from '@/components/onboarding/persona-fields'

const USER = 'user-1'
const DRAFT = { chapterIndex: 1, state: { ...INITIAL_STATE, mainDraw: 'Honest tutorials' } }

/** The key is the module's own business: take whichever one it wrote. */
function storeRaw(raw: string): void {
  writeDraft(USER, DRAFT)
  sessionStorage.setItem(sessionStorage.key(0) as string, raw)
}

function refuse(): never {
  throw new DOMException('blocked', 'SecurityError')
}

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('persona draft', () => {
  it('reads back what was written, for that user only', () => {
    writeDraft(USER, DRAFT)

    expect(readDraft(USER)).toEqual(DRAFT)
    expect(readDraft('user-2')).toBeNull()
    expect(sessionStorage.key(0)).toContain(USER)
  })

  it('has nothing before a write or after a clear', () => {
    expect(readDraft(USER)).toBeNull()

    writeDraft(USER, DRAFT)
    clearDraft(USER)

    expect(readDraft(USER)).toBeNull()
    expect(sessionStorage).toHaveLength(0)
  })

  const missingKey = Object.fromEntries(
    Object.entries(DRAFT.state).filter(([key]) => key !== 'handle'),
  )

  it.each([
    ['not JSON', '{'],
    ['not an object', 'null'],
    ['a missing field', JSON.stringify({ ...DRAFT, state: missingKey })],
    ['an unknown field', JSON.stringify({ ...DRAFT, state: { ...DRAFT.state, old: '' } })],
    ['a number for text', JSON.stringify({ ...DRAFT, state: { ...DRAFT.state, dos: 1 } })],
    ['no chapter', JSON.stringify({ state: DRAFT.state })],
    ['a chapter below the first', JSON.stringify({ ...DRAFT, chapterIndex: -1 })],
    ['a chapter past the last', JSON.stringify({ ...DRAFT, chapterIndex: CHAPTERS.length })],
    ['a chapter between two', JSON.stringify({ ...DRAFT, chapterIndex: 0.5 })],
  ])('ignores %s', (_name, raw) => {
    storeRaw(raw)

    expect(readDraft(USER)).toBeNull()
  })

  it('carries on when storage refuses every call', () => {
    vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })

    expect(() => writeDraft(USER, DRAFT)).not.toThrow()
    expect(() => clearDraft(USER)).not.toThrow()
    expect(readDraft(USER)).toBeNull()
  })
})
