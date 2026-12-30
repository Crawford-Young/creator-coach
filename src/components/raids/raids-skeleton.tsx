import { RefreshCw } from 'lucide-react'
import { Skeleton } from '@/lib/ui'
import { BlockableButton } from '@/components/raids/blockable-button'
import { RAIDS_FRAME, RaidsHeading } from '@/components/raids/raids-heading'
import { RaidsTabs } from '@/components/raids/raids-tabs'

const ICON_SIZE = 16
const ROWS = ['first', 'second', 'third']

/**
 * The Raid tab while Twitch answers. Its header, tabs and status line take the
 * same room as RaidsView's, so nothing above the list moves when that arrives.
 */
export function RaidsSkeleton(): React.JSX.Element {
  return (
    <div className={RAIDS_FRAME}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <RaidsHeading />
        <BlockableButton variant="outline" isBlocked>
          <RefreshCw size={ICON_SIZE} aria-hidden />
          Refresh
        </BlockableButton>
      </header>

      <RaidsTabs active="raid" />

      <div className="flex min-h-11 items-center text-sm text-foreground sm:min-h-8">
        <p role="status">Asking Twitch…</p>
      </div>

      <div className="divide-y divide-border border-t border-border" aria-hidden>
        {ROWS.map((row) => (
          <div key={row} className="py-4">
            <Skeleton className="h-28 w-full bg-muted" />
          </div>
        ))}
      </div>
    </div>
  )
}
