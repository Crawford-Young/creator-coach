import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { axe } from 'jest-axe'
import AppLayout from '@/app/(app)/layout'
import { ContentLibrary } from '@/components/dashboard/content-library'
import { DEFAULT_CONTENT_QUERY } from '@/lib/content-query'
import { CONTENT_ROWS } from '../../../fixtures/content'

vi.mock('next/navigation', () => ({ usePathname: () => '/content' }))

async function violationIds(container: HTMLElement): Promise<string[]> {
  const results = await axe(container)
  return results.violations.map((violation) => violation.id)
}

// The shipped surface inside the real shell: AppShell's <main>, the sidebar's
// navigation landmark beside the two filter navs, and the real table.
describe('Content surface accessibility', () => {
  it('raises no violations for a populated, sorted table', async () => {
    const { container } = render(
      <AppLayout>
        <ContentLibrary rows={CONTENT_ROWS} query={{ sort: 'views', dir: 'desc' }} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations with the truncated-list notice', async () => {
    const { container } = render(
      <AppLayout>
        <ContentLibrary rows={CONTENT_ROWS} query={DEFAULT_CONTENT_QUERY} truncated />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations with both page links', async () => {
    const { container } = render(
      <AppLayout>
        <ContentLibrary
          rows={CONTENT_ROWS}
          query={{ ...DEFAULT_CONTENT_QUERY, page: 2 }}
          truncated
        />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations past the last page', async () => {
    const { container } = render(
      <AppLayout>
        <ContentLibrary rows={[]} query={{ ...DEFAULT_CONTENT_QUERY, page: 9 }} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations for the empty library', async () => {
    const { container } = render(
      <AppLayout>
        <ContentLibrary rows={[]} query={DEFAULT_CONTENT_QUERY} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations when the filters match nothing', async () => {
    const { container } = render(
      <AppLayout>
        <ContentLibrary rows={[]} query={{ ...DEFAULT_CONTENT_QUERY, platform: 'youtube' }} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })
})
