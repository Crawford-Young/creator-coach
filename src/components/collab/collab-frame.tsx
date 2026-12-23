'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { BlockableButton } from '@/components/raids/blockable-button'
import { RAIDS_FRAME, RaidsHeading } from '@/components/raids/raids-heading'
import { RaidsTabs } from '@/components/raids/raids-tabs'

const ICON_SIZE = 16

/** Everything on the Collab tab that does not wait for Twitch. */
export function CollabFrame({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  const router = useRouter()
  const [isRefreshing, startRefresh] = useTransition()
  return (
    <div className={RAIDS_FRAME}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <RaidsHeading />
        <BlockableButton
          variant="outline"
          isBlocked={isRefreshing}
          onClick={() => startRefresh(() => router.refresh())}
        >
          <RefreshCw size={ICON_SIZE} aria-hidden />
          {isRefreshing ? 'Refreshing' : 'Refresh'}
        </BlockableButton>
      </header>
      <RaidsTabs active="collab" />
      {children}
    </div>
  )
}
