'use client'

import { useTheme } from 'next-themes'
import { Toaster } from 'sonner'

// Sonner's own red and green are under 4.5:1 on its light toasts. It names the
// green as our theme does, so `inherit` takes the theme's value from the page.
const READABLE_TEXT = {
  '--error-text': 'var(--destructive-text)',
  '--success-text': 'inherit',
} as React.CSSProperties

/** Toasts in the theme on screen. Sonner's own default is light. */
export function Toasts(): React.JSX.Element {
  const { resolvedTheme } = useTheme()

  return (
    <Toaster
      richColors
      theme={resolvedTheme === 'light' ? 'light' : 'dark'}
      style={READABLE_TEXT}
    />
  )
}
