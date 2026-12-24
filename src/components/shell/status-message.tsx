'use client'

import type { ReactNode, Ref } from 'react'

export interface StatusMessageProps {
  /** Rendered at 24px and decorative: the headline carries the meaning. */
  readonly icon: ReactNode
  readonly title: string
  readonly detail: string
  readonly action: ReactNode
  /** The id Next logs with a server error, to match a report to its log line. */
  readonly digest?: string
  /** For a caller that moves focus here; the headline is then focusable from code. */
  readonly headingRef?: Ref<HTMLHeadingElement>
}

/** What a page shows instead of its content. The headline is the page's h1. */
export function StatusMessage({
  icon,
  title,
  detail,
  action,
  digest,
  headingRef,
}: StatusMessageProps): React.JSX.Element {
  return (
    <div className="flex flex-col items-center gap-4 p-4 text-center">
      <div aria-hidden="true" className="text-muted-foreground [&>svg]:size-6">
        {icon}
      </div>
      <div className="space-y-1">
        <h1
          ref={headingRef}
          tabIndex={headingRef === undefined ? undefined : -1}
          className="text-sm font-medium outline-none"
        >
          {title}
        </h1>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      {action}
      {digest !== undefined && (
        <p className="text-xs text-muted-foreground">
          Error ID <code className="font-mono break-all">{digest}</code>
        </p>
      )}
    </div>
  )
}
