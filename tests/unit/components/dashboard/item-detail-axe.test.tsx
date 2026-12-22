import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { axe } from 'jest-axe'
import AppLayout from '@/app/(app)/layout'
import { ItemDetail } from '@/components/dashboard/item-detail'
import {
  ITEM_NOW,
  TWITCH_ITEM,
  TWITCH_ITEM_SERIES,
  YOUTUBE_ITEM,
  YOUTUBE_ITEM_SERIES,
} from '../../../fixtures/item-detail'

vi.mock('next/navigation', () => ({ usePathname: () => '/content/64b000000000000000000002' }))

async function violationIds(container: HTMLElement): Promise<string[]> {
  const results = await axe(container)
  return results.violations.map((violation) => violation.id)
}

// The shipped surface inside the real shell: AppShell's <main>, the sidebar's
// navigation beside the range picker's, the real charts and their sr-only
// tables — landmark uniqueness and heading order cross those boundaries.
describe('Item drill-down accessibility', () => {
  it('raises no violations for a charted YouTube item', async () => {
    const { container } = render(
      <AppLayout>
        <ItemDetail item={YOUTUBE_ITEM} series={YOUTUBE_ITEM_SERIES} range="7d" now={ITEM_NOW} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations for a Twitch item with one chart', async () => {
    const { container } = render(
      <AppLayout>
        <ItemDetail item={TWITCH_ITEM} series={TWITCH_ITEM_SERIES} range="30d" now={ITEM_NOW} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })

  it('raises no violations for the empty metric history', async () => {
    const { container } = render(
      <AppLayout>
        <ItemDetail item={YOUTUBE_ITEM} series={[]} range="30d" now={ITEM_NOW} />
      </AppLayout>,
    )

    expect(await violationIds(container)).toEqual([])
  })
})
