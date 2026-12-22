'use client'

import { Suspense, use } from 'react'
import { ErrorBoundary, Skeleton } from '@/lib/ui'

/** Fit sentences by stream id. A missing entry is normal. */
export type FitSentences = Readonly<Record<string, string>>

interface SentenceTextProps {
  readonly sentences: Promise<FitSentences>
  readonly streamId: string
}

function SentenceText({ sentences, streamId }: SentenceTextProps): React.JSX.Element | null {
  const sentence = use(sentences)[streamId]
  if (sentence === undefined) return null
  return (
    <p className="text-sm text-foreground" data-testid="fit-sentence">
      {sentence}
    </p>
  )
}

export interface FitSentenceProps extends SentenceTextProps {
  /** Identifies the page load that `sentences` belongs to. */
  readonly loadedAt: string
}

/**
 * One line of model-written text, once it is there. The key gives every page
 * load a new boundary: a refresh is a transition, and React holds a transition
 * back until boundaries already on screen are ready, which here would be the
 * whole list waiting for the model. The error boundary is for a response cut
 * off halfway, the one way this promise can reject.
 */
export function FitSentence({ loadedAt, ...sentence }: FitSentenceProps): React.JSX.Element {
  return (
    <ErrorBoundary key={loadedAt} fallback={null}>
      <Suspense
        fallback={
          <Skeleton
            className="h-4 w-72 max-w-full bg-muted"
            aria-hidden
            data-testid="fit-pending"
          />
        }
      >
        <SentenceText {...sentence} />
      </Suspense>
    </ErrorBoundary>
  )
}
