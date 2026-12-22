'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { NAV_ITEMS, SETTINGS_ITEM, isActivePath } from '@/components/shell/sidebar'
import { cn } from '@/lib/utils'

/** Navigation for phones, where a sidebar would squeeze the page. */
export function BottomNav(): React.JSX.Element {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Bottom navigation"
      className="flex shrink-0 border-t border-border bg-surface md:hidden"
    >
      {[...NAV_ITEMS, SETTINGS_ITEM].map((item) => {
        const isActive = isActivePath(pathname, item.href)
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors',
              isActive ? 'text-accent-text' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span aria-hidden="true">{item.icon}</span>
            <span className="max-w-full truncate px-1">{item.shortLabel ?? item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
