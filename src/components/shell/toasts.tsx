'use client'

import { useTheme } from 'next-themes'
import { Toaster } from 'sonner'

/** On a phone a toast is as wide as the page: one at the top starts below the page's heading. */
const BELOW_HEADING_PX = 72
/** One at the bottom ends above BottomNav (56 px and its border) wherever that shows. */
const BOTTOM_OFFSET = '[--toasts-bottom:72px] md:[--toasts-bottom:24px]'
const BOTTOM = 'var(--toasts-bottom)'

/** Toasts in the theme on screen. Sonner's own default is light. */
export function Toasts(): React.JSX.Element {
  const { resolvedTheme } = useTheme()

  return (
    <Toaster
      theme={resolvedTheme === 'light' ? 'light' : 'dark'}
      className={BOTTOM_OFFSET}
      offset={{ bottom: BOTTOM }}
      mobileOffset={{ top: BELOW_HEADING_PX, bottom: BOTTOM }}
    />
  )
}
