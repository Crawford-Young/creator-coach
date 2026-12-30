import type { Metadata } from 'next'
import { requireDashboardCreator } from '@/lib/dashboard-auth'
import { listContent } from '@/lib/metrics/content-list'
import { parseContentQuery } from '@/lib/content-query'
import { toSearchParams, type RawSearchParams } from '@/lib/search-params'
import { ContentLibrary } from '@/components/dashboard/content-library'

export const metadata: Metadata = { title: 'Content' }

interface ContentPageProps {
  readonly searchParams: Promise<RawSearchParams>
}

// Fetch and compose only — src/app/** is coverage-excluded, so the URL parsing
// lives in content-query.ts and every rendering decision in ContentLibrary.
// Invalid params degrade to the defaults (newest first, no filters, page 1).
export default async function ContentPage({
  searchParams,
}: ContentPageProps): Promise<React.JSX.Element> {
  const creator = await requireDashboardCreator()
  const params = toSearchParams(await searchParams)
  const query = parseContentQuery(params)
  const { rows, truncated } = await listContent(creator.id, query)

  return <ContentLibrary rows={rows} query={query} params={params} truncated={truncated} />
}
