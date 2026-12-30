'use client'

import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { BlockableButton } from '@/components/raids/blockable-button'
import { RAIDS_FRAME, RaidsHeading } from '@/components/raids/raids-heading'
import { RaidsTabs } from '@/components/raids/raids-tabs'
import {
  NOT_REFRESHED_MESSAGE,
  useReachableRefresh,
} from '@/components/raids/use-reachable-refresh'

const ICON_SIZE = 16

/** Everything on the Collab tab that does not wait for Twitch. */
export function CollabFrame({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { isRefreshing, refresh } = useReachableRefresh()
  const [isUnreachable, setIsUnreachable] = useState(false)
  return (
    <div className={RAIDS_FRAME}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <RaidsHeading />
        <BlockableButton
          variant="outline"
          isBlocked={isRefreshing}
          onClick={() => {
            setIsUnreachable(false)
            refresh(() => setIsUnreachable(true))
          }}
        >
          <RefreshCw size={ICON_SIZE} aria-hidden />
          {isRefreshing ? 'Refreshing' : 'Refresh'}
        </BlockableButton>
      </header>
      <RaidsTabs active="collab" />
      {/* Always there, so the message is announced; takes no room while empty. */}
      <p aria-live="polite" className="text-sm text-foreground empty:sr-only">
        {isUnreachable && NOT_REFRESHED_MESSAGE}
      </p>
      {children}
    </div>
  )
}
