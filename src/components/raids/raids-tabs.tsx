'use client'

import Link, { useLinkStatus } from 'next/link'

export type RaidsTab = 'raid' | 'collab'

const TABS: readonly { readonly tab: RaidsTab; readonly label: string; readonly href: string }[] = [
  { tab: 'raid', label: 'Raid', href: '/raids' },
  { tab: 'collab', label: 'Collab', href: '/raids?tab=collab' },
]

/**
 * Marks the clicked tab until its page arrives, which takes as long as Twitch
 * does: a dashed line, unlike the current tab's solid one, and a message for
 * screen readers. Both are always there, so showing them moves nothing and the
 * change is announced.
 */
function PendingMark({ label }: { readonly label: string }): React.JSX.Element {
  const { pending } = useLinkStatus()
  return (
    <>
      <span
        aria-hidden
        data-pending={pending || undefined}
        className="absolute inset-x-0 -bottom-0.5 border-t-2 border-dashed border-foreground opacity-0 data-pending:opacity-100 motion-safe:data-pending:animate-pulse"
      />
      <span aria-live="polite" className="sr-only">
        {pending ? `Loading ${label}` : ''}
      </span>
    </>
  )
}

/** Links, not client state: each tab has its own URL and is rendered by the server. */
export function RaidsTabs({ active }: { readonly active: RaidsTab }): React.JSX.Element {
  return (
    <nav aria-label="Raids and collabs" className="flex gap-1 border-b border-border">
      {TABS.map(({ tab, label, href }) => (
        <Link
          key={tab}
          href={href}
          // Loading the raid tab records who is live, so it must take a click.
          prefetch={false}
          // The loading message inside would otherwise join the name.
          aria-label={label}
          aria-current={tab === active ? 'page' : undefined}
          className="relative -mb-px inline-flex min-h-11 min-w-11 items-center justify-center rounded-t border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
        >
          {label}
          <PendingMark label={label} />
        </Link>
      ))}
    </nav>
  )
}
