import { cache } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { contentTitle } from '@/lib/content-labels'
import { getContentItem } from '@/lib/metrics/content-item'
import { queryItemSeries } from '@/lib/metrics/query'
import { DEFAULT_ITEM_RANGE, parseRange, RANGE_PARAM } from '@/lib/metrics/range'
import { toSearchParams, type RawSearchParams } from '@/lib/search-params'
import { ItemDetail } from '@/components/dashboard/item-detail'

interface ItemPageProps {
  readonly params: Promise<{ readonly id: string }>
  readonly searchParams: Promise<RawSearchParams>
}

// The title and the page both need the item; cache() makes that one read per request.
const loadItem = cache(async (id: string) => {
  const creator = await requireDashboardCreator()
  return { creator, item: await getContentItem(creator.id, id) }
})

export async function generateMetadata({
  params,
}: Pick<ItemPageProps, 'params'>): Promise<Metadata> {
  const { item } = await loadItem((await params).id)
  // The not-found page brings its own title.
  return item === null ? {} : { title: contentTitle(item.title, item.type) }
}

// Fetch and compose only — src/app/** is coverage-excluded, so the id guard
// and tenant scoping live in getContentItem and every rendering decision in
// ItemDetail. A malformed id, a missing item and another creator's item all
// reach notFound() the same way: the URL never confirms a foreign item exists.
export default async function ItemPage({
  params,
  searchParams,
}: ItemPageProps): Promise<React.JSX.Element> {
  const { creator, item } = await loadItem((await params).id)
  if (item === null) notFound()

  const query = toSearchParams(await searchParams)
  const range = parseRange(query.get(RANGE_PARAM), DEFAULT_ITEM_RANGE)
  // One clock read for the whole request: the query window and the rendered
  // day axis must be measured back from the SAME instant.
  const now = new Date()
  const series = await queryItemSeries(creator.id, item.platform, item.externalId, range, now)

  return <ItemDetail item={item} series={series} range={range} params={query} now={now.getTime()} />
}
