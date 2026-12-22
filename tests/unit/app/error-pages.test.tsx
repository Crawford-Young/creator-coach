import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import AppError from '@/app/(app)/error'
import RootError from '@/app/error'
import GlobalError from '@/app/global-error'

const SECRET = 'connect ECONNREFUSED mongodb://internal'

// src/app is outside coverage, and no e2e route fails on purpose, so nothing
// else renders these three.
describe('error pages', () => {
  it.each([
    // The shell around it already provides <main>.
    ['inside the shell', AppError, 0],
    ['outside the shell', RootError, 1],
    ['in place of the root layout', GlobalError, 1],
  ])('%s: says what happened, offers a retry and hides the cause', (_label, Page, mains) => {
    const html = renderToStaticMarkup(<Page error={new Error(SECRET)} retry={vi.fn()} />)

    expect(html).toContain('This page could not be shown.')
    expect(html).toContain('Try again')
    expect(html).not.toContain(SECRET)
    expect(html.match(/<main/g) ?? []).toHaveLength(mains)
  })

  it('brings its own document when the root layout failed', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error(SECRET)} retry={vi.fn()} />)

    expect(html).toMatch(/^<html lang="en" class="dark">/)
  })
})
