import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const UI_ROOT = join(process.cwd(), 'node_modules/@crawfordyoung/ui')
const UI_SOURCE = join(UI_ROOT, 'src')
const TEXT_TOKEN_CLASS = /\btext-([a-z0-9]+(?:-[a-z0-9]+)*-text)\b/g

function textTokens(): readonly string[] {
  const found = new Set<string>()
  for (const file of readdirSync(UI_SOURCE, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || /\.(test|stories)\.tsx?$/.test(file)) continue
    const source = readFileSync(join(UI_SOURCE, file), 'utf8')
    for (const [, token] of source.matchAll(TEXT_TOKEN_CLASS)) found.add(token as string)
  }
  return [...found].sort()
}

function block(css: string, selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  return css.slice(start, css.indexOf('\n}', start))
}

// Tailwind drops a class whose color token is missing, with no error: the text
// just inherits the body color. Status text needs its own step
// in each theme; the block below covers every other library color.
describe('ui text tokens', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const tokens = textTokens()

  it('finds the classes the ui library uses', () => {
    expect(tokens).toEqual(expect.arrayContaining(['destructive-text', 'warning-text']))
  })

  it.each(tokens)('defines %s in both themes and maps it to a Tailwind color', (token) => {
    expect(block(css, ':root')).toContain(`--${token}: `)
    expect(block(css, '.dark')).toContain(`--${token}: `)
    expect(block(css, '@theme inline')).toContain(`--color-${token}: var(--${token});`)
  })
})

/** Colors for library charts and calendars, which this app does not render. */
const UNUSED_FAMILY = /^(chart|event)-/

// The library writes its colors as bare channels ("16 185 129"), which tells them
// from its lengths, timings and fonts.
function libraryColors(): readonly string[] {
  const css = readFileSync(join(UI_ROOT, 'dist/styles.css'), 'utf8')
  const names = [...css.matchAll(/--([\w-]+):\s*\d+ \d+ \d+\s*;/g)].map(
    ([, name]) => name as string,
  )
  return [...new Set(names)].filter((name) => !UNUSED_FAMILY.test(name)).sort()
}

describe('ui library colors', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')
  const colors = libraryColors()

  it('finds the colors the library defines', () => {
    expect(colors).toEqual(expect.arrayContaining(['accent', 'overlay', 'switch-thumb']))
  })

  it.each(colors)('defines %s and maps it to a Tailwind color', (color) => {
    expect(block(css, ':root')).toMatch(new RegExp(`\\n  --${color}: #[0-9a-f]{6};`))
    expect(block(css, '@theme inline')).toContain(`--color-${color}: var(--${color});`)
  })
})
