import { notFound } from 'next/navigation'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { getContentItem } from '@/lib/metrics/content-item'
import { queryItemSeries } from '@/lib/metrics/query'
import { DEFAULT_ITEM_RANGE, parseRange, RANGE_PARAM } from '@/lib/metrics/range'
import { toSearchParams, type RawSearchParams } from '@/lib/search-params'
import { ItemDetail } from '@/components/dashboard/item-detail'

interface ItemPageProps {
  readonly params: Promise<{ readonly id: string }>
  readonly searchParams: Promise<RawSearchParams>
}

// Fetch and compose only — src/app/** is coverage-excluded, so the id guard
// and tenant scoping live in getContentItem and every rendering decision in
// ItemDetail. A malformed id, a missing item and another creator's item all
// reach notFound() the same way: the URL never confirms a foreign item exists.
export default async function ItemPage({
  params,
  searchParams,
}: ItemPageProps): Promise<React.JSX.Element> {
  const creator = await requireDashboardCreator()
  const { id } = await params
  const item = await getContentItem(creator.id, id)
  if (item === null) notFound()

  const query = toSearchParams(await searchParams)
  const range = parseRange(query.get(RANGE_PARAM), DEFAULT_ITEM_RANGE)
  // One clock read for the whole request: the query window and the rendered
  // day axis must be measured back from the SAME instant.
  const now = new Date()
  const series = await queryItemSeries(creator.id, item.platform, item.externalId, range, now)

  return <ItemDetail item={item} series={series} range={range} params={query} now={now.getTime()} />
}
