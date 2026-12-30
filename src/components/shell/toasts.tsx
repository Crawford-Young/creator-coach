'use client'

import { useTheme } from 'next-themes'
import { Toaster } from 'sonner'

/** On a phone a toast is as wide as the page: one at the top starts below the page's heading. */
const BELOW_HEADING_PX = 72
/** One at the bottom ends above BottomNav (56 px and its border), which stays in reach. */
const ABOVE_BOTTOM_NAV_PX = 72

/** Toasts in the theme on screen. Sonner's own default is light. */
export function Toasts(): React.JSX.Element {
  const { resolvedTheme } = useTheme()

  return (
    <Toaster
      theme={resolvedTheme === 'light' ? 'light' : 'dark'}
      mobileOffset={{ top: BELOW_HEADING_PX, bottom: ABOVE_BOTTOM_NAV_PX }}
    />
  )
}
