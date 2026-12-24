'use client'

import { useTheme } from 'next-themes'
import { ThemeToggle as UiThemeToggle } from '@/lib/ui'
import { cn } from '@/lib/utils'

interface ThemeToggleProps {
  readonly className?: string
}

/** The library toggle wired to next-themes. */
export function ThemeToggle({ className }: ThemeToggleProps): React.JSX.Element {
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <UiThemeToggle
      theme={resolvedTheme}
      onThemeChange={setTheme}
      // The hover of the navigation rows, not the library's accent fill.
      className={cn('hover:bg-item-hover hover:text-foreground', className)}
    />
  )
}
