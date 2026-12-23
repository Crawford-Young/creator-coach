'use client'

import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  buttonVariants,
} from '@/lib/ui'
import { BlockableButton } from '@/components/raids/blockable-button'
import { viewersText } from '@/components/raids/raid-text'

const DIALOG_BUTTON = 'min-h-11 sm:min-h-0'

export interface RaidButtonProps {
  readonly name: string
  readonly viewers: number
  readonly isBlocked: boolean
  /** The element that says why raids are blocked. */
  readonly reasonId: string
  readonly onConfirm: () => void
}

/** Raid, behind a confirm step: Twitch moves your viewers for real. */
export function RaidButton({
  name,
  viewers,
  isBlocked,
  reasonId,
  onConfirm,
}: RaidButtonProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => setIsOpen(open && !isBlocked)}>
      <AlertDialogTrigger asChild>
        <BlockableButton
          variant="secondary"
          isBlocked={isBlocked}
          aria-label={`Raid ${name}`}
          aria-describedby={isBlocked ? reasonId : undefined}
        >
          Raid
        </BlockableButton>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-w-[calc(100vw-2rem)] bg-background sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="leading-snug break-words">Raid {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {name} has {viewersText(viewers)}. Twitch counts down 90 seconds, then sends your
            viewers there. You can cancel until then.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className={DIALOG_BUTTON}>Go back</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ className: DIALOG_BUTTON })}
            onClick={onConfirm}
          >
            Queue raid
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
