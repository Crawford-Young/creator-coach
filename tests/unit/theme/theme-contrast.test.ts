import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const TEXT_MIN = 4.5
const GRAPHIC_MIN = 3
/** Alert draws status text on a 10% tint of the same status color. */
const TINT_ALPHA = 0.1

type Rgb = readonly [number, number, number]

const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

function declarations(selector: string): ReadonlyMap<string, string> {
  const start = css.indexOf(`\n${selector} {`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v] as const))
}

const THEMES = {
  light: declarations(':root'),
  dark: new Map([...declarations(':root'), ...declarations('.dark')]),
}

function color(theme: keyof typeof THEMES, token: string): Rgb {
  const value = THEMES[theme].get(token)
  const hex = /^#([0-9a-f]{6})$/.exec(value ?? '')?.[1]
  if (hex === undefined) throw new Error(`--${token} is not a #rrggbb color: ${value}`)
  const part = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16)
  return [part(0), part(2), part(4)]
}

function tint(over: Rgb, under: Rgb): Rgb {
  const mix = (i: 0 | 1 | 2): number => over[i] * TINT_ALPHA + under[i] * (1 - TINT_ALPHA)
  return [mix(0), mix(1), mix(2)]
}

/** WCAG 2.2 relative luminance. */
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as unknown as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

const SURFACES = ['background', 'surface', 'card', 'surface-raised', 'popover', 'muted']
const FILLS = [
  'primary',
  'secondary',
  'accent',
  'accent-hover',
  'accent-subtle',
  'accent-active',
  'destructive',
  'warning',
  'success',
  'info',
]
const STATUSES = ['destructive', 'warning', 'success', 'info']
const GRAPHICS = ['ring', 'series-twitch', 'series-youtube']

describe.each(['light', 'dark'] as const)('%s theme contrast', (theme) => {
  it.each(SURFACES)('body and muted text read on %s', (surface) => {
    for (const text of ['foreground', 'muted-foreground', 'accent-text']) {
      expect(contrast(color(theme, text), color(theme, surface)), text).toBeGreaterThanOrEqual(
        TEXT_MIN,
      )
    }
  })

  it.each(FILLS)('%s carries its own foreground', (fill) => {
    expect(contrast(color(theme, `${fill}-foreground`), color(theme, fill))).toBeGreaterThanOrEqual(
      TEXT_MIN,
    )
  })

  it.each(STATUSES)('%s text reads on its tint and on the page', (status) => {
    const text = color(theme, `${status}-text`)
    for (const surface of ['background', 'card']) {
      const under = color(theme, surface)
      expect(contrast(text, under), surface).toBeGreaterThanOrEqual(TEXT_MIN)
      expect(
        contrast(text, tint(color(theme, status), under)),
        `${surface} tint`,
      ).toBeGreaterThanOrEqual(TEXT_MIN)
    }
  })

  it.each(GRAPHICS)('%s stands out from the page and cards', (graphic) => {
    for (const surface of ['background', 'card']) {
      expect(
        contrast(color(theme, graphic), color(theme, surface)),
        surface,
      ).toBeGreaterThanOrEqual(GRAPHIC_MIN)
    }
  })
})

// Tailwind drops a utility whose color is not in the theme, without an error.
describe('ui library surface tokens', () => {
  it.each([
    'surface',
    'surface-raised',
    'item-hover',
    'accent-hover',
    'accent-subtle',
    'accent-active',
    'border-subtle',
    'warning-foreground',
    'success-foreground',
    'info-foreground',
  ])('maps %s to a Tailwind color', (token) => {
    expect(declarations('@theme inline').get(`color-${token}`)).toBe(`var(--${token})`)
  })
})
