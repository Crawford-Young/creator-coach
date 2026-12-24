'use client'

import { useEffect, useRef, useTransition } from 'react'
import { TriangleAlert } from 'lucide-react'
import { StatusMessage } from '@/components/shell/status-message'
import { Button } from '@/lib/ui'

export interface ErrorMessageProps {
  /** Whatever was thrown: Next does not promise an Error. */
  readonly error: unknown
  readonly retry: () => void
}

function digestOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('digest' in error)) return undefined
  return typeof error.digest === 'string' ? error.digest : undefined
}

/**
 * The body of every error boundary. It never shows the error's own message, and
 * it does not log: Next already writes caught errors to the browser console.
 *
 * Focus goes to the headline, so a screen reader says what happened and a retry
 * that fails again says so, instead of dropping focus with the old button.
 */
export function ErrorMessage({ error, retry }: ErrorMessageProps): React.JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [retrying, startRetry] = useTransition()

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  return (
    <>
      {/* Names the tab even when the failure came before the page had a title. */}
      <title>Something went wrong | Creator Coach</title>
      <StatusMessage
        icon={<TriangleAlert />}
        title="Something went wrong"
        detail="This page could not be shown."
        action={
          // Not `disabled` while it tries: that would drop keyboard focus.
          <Button variant="outline" onClick={() => !retrying && startRetry(retry)}>
            {retrying ? 'Trying…' : 'Try again'}
          </Button>
        }
        digest={digestOf(error)}
        headingRef={headingRef}
      />
    </>
  )
}
