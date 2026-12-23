'use client'

import { useState } from 'react'
import { Copy } from 'lucide-react'
import { Button, Textarea } from '@/lib/ui'

const ICON_SIZE = 16
const TEXT_ROWS = 4

/** Intro drafts by broadcaster id. */
export type Intros = Readonly<Record<string, string>>

export interface CopyIntroProps {
  readonly name: string
  readonly broadcasterId: string
  readonly intros: Promise<Intros>
  /** Copied when there is no draft, or none yet. */
  readonly plainText: string
}

interface CopyResult {
  readonly text: string
  readonly message: string
}

/**
 * Null while the drafts are still being written. Asked at the click, not kept in state: a click
 * replayed during hydration comes before any effect has run.
 */
async function arrivedIntros(intros: Promise<Intros>): Promise<Intros | null> {
  const notYet = new Promise<null>((resolve) => setTimeout(() => resolve(null)))
  try {
    return await Promise.race([intros, notYet])
  } catch {
    // The response was cut off halfway, so no draft is coming.
    return {}
  }
}

/** Writes to the clipboard and nowhere else: sending the intro is up to you. */
export function CopyIntro({
  name,
  broadcasterId,
  intros,
  plainText,
}: CopyIntroProps): React.JSX.Element {
  const [result, setResult] = useState<CopyResult | null>(null)

  async function handleCopy(): Promise<void> {
    // Emptied first, so copying the same text twice is announced twice.
    setResult(null)
    const arrived = await arrivedIntros(intros)
    const text = arrived?.[broadcasterId] ?? plainText
    try {
      await navigator.clipboard.writeText(text)
      const message =
        arrived === null
          ? 'Plain intro copied. One in your own voice is still being written.'
          : `Intro copied. Paste it into a message to ${name}.`
      setResult({ text, message })
    } catch {
      const message = 'Your browser did not allow copying. Select the text below and copy it.'
      setResult({ text, message })
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-start gap-2 lg:w-64">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="h-auto min-h-11 whitespace-normal sm:min-h-8"
        aria-label={`Copy intro for ${name}`}
        onClick={handleCopy}
      >
        <Copy size={ICON_SIZE} aria-hidden />
        Copy intro
      </Button>
      <p role="status" className="min-w-0 text-sm break-words text-foreground">
        {result?.message}
      </p>
      {result && (
        <Textarea
          readOnly
          rows={TEXT_ROWS}
          aria-label={`Intro for ${name}`}
          value={result.text}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  )
}
