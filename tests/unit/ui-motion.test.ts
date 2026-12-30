import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cyUIPreset } from '@crawfordyoung/ui/tailwind'
import { describe, expect, it } from 'vitest'

interface LibraryMotion {
  readonly animation: Readonly<Record<string, string>>
  readonly keyframes: Readonly<Record<string, Readonly<Record<string, Record<string, string>>>>>
  readonly transitionDuration: Readonly<Record<string, string>>
  readonly transitionTimingFunction: Readonly<Record<string, string>>
}

const motion = cyUIPreset.theme?.extend as unknown as LibraryMotion
const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')
const libraryCss = readFileSync(
  join(process.cwd(), 'node_modules/@crawfordyoung/ui/dist/styles.css'),
  'utf8',
)

/** The value behind a `var(--name)` in the library's own stylesheet. */
function resolved(reference: string): string {
  const name = /^var\((--[\w-]+)\)$/.exec(reference)?.[1]
  return new RegExp(`\\n\\s*${name}: ([^;]+);`).exec(libraryCss)?.[1] ?? `no value for ${name}`
}

function keyframesCss(name: string): string {
  const start = css.indexOf(`\n  @keyframes ${name} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('\n  }', start)).replace(/\s+/g, ' ')
}

const kebab = (property: string): string =>
  property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

// Tailwind drops an animation, duration or easing class it has no value for, with no
// error: the library's placeholders and pop-ups then just stand still.
describe('ui library motion', () => {
  // tests/e2e/raids.spec.ts checks that a dialog really fades.
  it('loads the classes behind animate-in and animate-out', () => {
    expect(css).toContain("@import 'tw-animate-css';")
  })

  it('finds the animations the library defines', () => {
    expect(Object.keys(motion.animation)).toEqual(expect.arrayContaining(['shimmer', 'radio-dot']))
  })

  it.each(Object.entries(motion.animation))('defines the %s animation', (name, value) => {
    expect(css).toContain(`\n  --animate-${name}: ${value};`)
  })

  it.each(Object.entries(motion.keyframes))('defines the %s keyframes', (name, steps) => {
    const body = keyframesCss(name)
    for (const [step, declarations] of Object.entries(steps)) {
      const lines = Object.entries(declarations).map(([key, value]) => `${kebab(key)}: ${value};`)
      expect(body).toContain(`${step} { ${lines.join(' ')} }`)
    }
  })

  it.each(Object.entries(motion.transitionDuration))('defines duration-%s', (name, value) => {
    expect(css).toContain(`\n  --transition-duration-${name}: ${resolved(value)};`)
  })

  it.each(Object.entries(motion.transitionTimingFunction))('defines ease-%s', (name, value) => {
    expect(css).toContain(`\n  --ease-${name}: ${resolved(value)};`)
  })
})
