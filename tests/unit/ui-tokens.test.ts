import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const UI_SOURCE = join(process.cwd(), 'node_modules/@crawfordyoung/ui/src')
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
// just inherits the body color. This covers the ui library's text-<name>-text
// classes only; other color classes it uses are not checked.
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
