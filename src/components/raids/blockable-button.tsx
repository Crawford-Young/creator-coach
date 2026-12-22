'use client'

import type { ComponentProps } from 'react'
import { Button } from '@/lib/ui'

export interface BlockableButtonProps extends ComponentProps<typeof Button> {
  readonly isBlocked: boolean
}

/**
 * A button that stays focusable while it does nothing. The native `disabled`
 * drops keyboard focus when a click disables its own button, and hides the
 * reason in `aria-describedby` from anyone tabbing through.
 */
export function BlockableButton({
  isBlocked,
  onClick,
  className = '',
  ...props
}: BlockableButtonProps): React.JSX.Element {
  return (
    <Button
      type="button"
      size="sm"
      {...props}
      aria-disabled={isBlocked}
      onClick={isBlocked ? undefined : onClick}
      className={`min-h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:min-h-0 ${className}`}
    />
  )
}
