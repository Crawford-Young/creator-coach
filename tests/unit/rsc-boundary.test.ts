// @vitest-environment node
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type ts from 'typescript'
import {
  createBoundaryProgram,
  findRscBoundaryViolations,
  listSourceFiles,
  serverFiles,
  type RscViolation,
} from '../helpers/rsc-boundary'

// Static guard for the Server→Client (Flight) boundary. `@/lib/ui` is a
// 'use client' barrel, so every export is a client reference on the server: a
// Server Component that hands one a function prop (a render prop, a callback),
// or calls a non-component export (`buttonVariants`, `toast`, MOTION), fails
// at REQUEST time with a Flight serialization error. happy-dom renders the
// whole tree as one client tree and `next build` prerenders nothing dynamic,
// so neither sees it (T10 review Critical: EmptyState `renderCta`).

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, 'src')
const FIXTURE_DIR = path.join(ROOT, 'tests/fixtures/rsc-boundary')
// Building a type-checked program over src/ plus its node_modules types.
const PROGRAM_TIMEOUT_MS = 60_000

let program: ts.Program
let srcFiles: string[]
let fixtureFiles: string[]

function findings(file: string): string[] {
  return findRscBoundaryViolations(program, [path.join(FIXTURE_DIR, file)]).map(
    (violation) => `${violation.rule}: ${violation.detail}`,
  )
}

function describeViolation(violation: RscViolation): string {
  return `${path.relative(ROOT, violation.file)}:${violation.line} ${violation.rule}: ${violation.detail}`
}

beforeAll(() => {
  srcFiles = listSourceFiles(SRC_DIR)
  fixtureFiles = listSourceFiles(FIXTURE_DIR)
  program = createBoundaryProgram(ROOT, [...srcFiles, ...fixtureFiles])
}, PROGRAM_TIMEOUT_MS)

describe('RSC boundary guard — fixtures', () => {
  it('flags every function-valued prop and client value use in a server module', () => {
    expect(findings('server-bad.tsx')).toEqual([
      'client-value: MOTION is not a component',
      'client-value: buttonVariants is not a component',
      'function-prop: <Button onClick>',
      'function-prop: <EmptyState renderCta>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget children>',
      'function-prop: <Button {...} onClick>',
      'function-prop: <Link onClick>',
      'function-prop: <button onClick>',
      'client-value: SidebarContext is used outside a JSX tag',
    ])
  })

  it('flags async functions that are not Server Actions: no banner, no prologue directive', () => {
    expect(findings('server-action-bad.tsx')).toEqual([
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <ClientWidget onSelect>',
    ])
  })

  it('flags function props on client components reached through banner-less re-exports', () => {
    expect(findings('server-reexport-bad.tsx')).toEqual([
      'function-prop: <ClientWidget onSelect>',
      'function-prop: <RenamedWidget onSelect>',
      'function-prop: <ImportedWidget onSelect>',
      'function-prop: <DefaultWidget onSelect>',
      'function-prop: <widgets.ClientWidget onSelect>',
      'function-prop: <barrel.ClientWidget onSelect>',
      'function-prop: <Anchor onClick>',
      'function-prop: <PlainWidget onSelect>',
      'function-prop: <TwiceRemoved onSelect>',
      'function-prop: <Button onClick>',
      'function-prop: <MemberWidget onSelect>',
      'function-prop: <ParenthesizedWidget onSelect>',
      'function-prop: <AssertedWidget onSelect>',
    ])
  })

  it('does not follow a default import through `export *`, which never passes it on', () => {
    expect(findings('server-star-default.tsx')).toEqual([])
  })

  it('flags functions nested in plain object, array and record props', () => {
    expect(findings('server-nested-bad.tsx')).toEqual([
      'function-prop: <ClientWidget items[].onPick>',
      'function-prop: <ClientWidget items[].onPick>',
      'function-prop: <ClientWidget options.onOpen>',
      'function-prop: <ClientWidget lookup[string].onPick>',
      'function-prop: <ClientWidget {...} options.onOpen>',
    ])
  })

  it('leaves legal server shapes alone: data props, element props, type-only use, server render props, Server Actions', () => {
    expect(findings('server-good.tsx')).toEqual([])
  })

  it('skips modules carrying the use-client banner', () => {
    expect(findings('client-widget.tsx')).toEqual([])
  })
})

describe('RSC boundary guard — src/', () => {
  // Non-vacuity: a guard that silently scanned nothing would pass forever.
  it('scans the server modules and only those', () => {
    const scanned = serverFiles(program, srcFiles).map((file) => path.relative(ROOT, file))

    expect(scanned).toContain('src/components/dashboard/content-library.tsx')
    expect(scanned).toContain('src/components/dashboard/content-table.tsx')
    expect(scanned).toContain('src/components/dashboard/item-detail.tsx')
    expect(scanned).toContain('src/app/(app)/content/[id]/page.tsx')
    expect(scanned).toContain('src/app/(app)/layout.tsx')
    expect(scanned).not.toContain('src/components/shell/sidebar.tsx')
    expect(scanned).not.toContain('src/lib/ui.ts')
  })

  it('finds no server module passing a function to a client component or using a client value', () => {
    const violations = findRscBoundaryViolations(program, srcFiles).map(describeViolation)

    expect(violations).toEqual([])
  })
})
