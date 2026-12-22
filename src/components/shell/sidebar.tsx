'use client'

import { useContext, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { LayoutDashboard, ListVideo, LogOut, RadioTower } from 'lucide-react'
import { toast } from 'sonner'
import { BrandMark } from '@/components/shell/brand-mark'
import {
  Sidebar,
  SidebarBrand,
  SidebarContext,
  SidebarItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/lib/ui'
import { cn } from '@/lib/utils'

export interface NavItem {
  readonly href: string
  readonly label: string
  /** For the phone bar, where a long label would be cut off. */
  readonly shortLabel?: string
  readonly icon: React.ReactNode
}

// Design system: 16px is the dominant icon size, 24px the max.
const NAV_ICON_SIZE = 16
const BRAND_MARK_SIZE = 24
const SIGNED_OUT_PATH = '/signin'

export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Overview', icon: <LayoutDashboard size={NAV_ICON_SIZE} /> },
  { href: '/content', label: 'Content', icon: <ListVideo size={NAV_ICON_SIZE} /> },
  {
    href: '/raids',
    label: 'Raids & collabs',
    shortLabel: 'Raids',
    icon: <RadioTower size={NAV_ICON_SIZE} />,
  },
]

// A section owns its nested pages (/content/[id] lights Content), matched by
// whole path segment. '/' is exact-only, or it would own every route.
export function isActivePath(pathname: string, href: string): boolean {
  if (pathname === href) return true
  return href !== '/' && pathname.startsWith(`${href}/`)
}

interface CollapsedTooltipProps {
  readonly label: string
  readonly children: React.ReactElement
}

/** Names a control once the sidebar has collapsed its label away. */
function CollapsedTooltip({ label, children }: CollapsedTooltipProps): React.JSX.Element {
  const { collapsed } = useContext(SidebarContext)
  const [open, setOpen] = useState(false)

  return (
    // Hovering an expanded item must not be remembered: Radix sees a closed
    // tooltip, reports no close, and it would spring open on collapse.
    <Tooltip open={collapsed && open} onOpenChange={(next) => setOpen(collapsed && next)}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

// 44px targets for a coarse pointer. The collapsed sidebar leaves a row 39px
// wide, so an overlay widens it into the nav's own padding.
const COARSE_TARGET =
  'relative pointer-coarse:min-h-11 pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:inset-y-0 pointer-coarse:before:content-[""]'

interface NavLinkProps extends React.ComponentProps<typeof Link> {
  readonly label: string
}

function NavLink({ label, ...props }: NavLinkProps): React.JSX.Element {
  return (
    <CollapsedTooltip label={label}>
      <Link {...props} />
    </CollapsedTooltip>
  )
}

async function handleSignOut(): Promise<void> {
  try {
    await signOut({ redirectTo: SIGNED_OUT_PATH })
  } catch {
    toast.error('Could not sign out. Try again.')
  }
}

function SignOutButton(): React.JSX.Element {
  const { collapsed } = useContext(SidebarContext)

  return (
    <CollapsedTooltip label="Sign out">
      <button
        type="button"
        onClick={handleSignOut}
        className={cn(
          'flex w-full items-center rounded-md text-sm font-medium text-muted-foreground transition-colors hover:bg-item-hover hover:text-foreground',
          COARSE_TARGET,
        )}
      >
        <span className="flex h-9 w-10 shrink-0 items-center justify-center" aria-hidden="true">
          <LogOut size={NAV_ICON_SIZE} />
        </span>
        <span className={collapsed ? 'sr-only' : 'truncate pr-3'}>Sign out</span>
      </button>
    </CollapsedTooltip>
  )
}

export function AppSidebar(): React.JSX.Element {
  const pathname = usePathname()

  return (
    <TooltipProvider>
      <Sidebar
        // Phones get BottomNav instead. The library's collapse button takes no
        // class of its own, hence the descendant selector.
        className="hidden md:flex pointer-coarse:[&_button]:min-h-11"
        header={
          <SidebarBrand
            logo={<BrandMark size={BRAND_MARK_SIZE} />}
            title="Creator Coach"
            href="/"
          />
        }
        footer={<SignOutButton />}
      >
        {NAV_ITEMS.map((item) => {
          const isActive = isActivePath(pathname, item.href)
          return (
            <SidebarItem
              key={item.href}
              icon={item.icon}
              label={item.label}
              href={item.href}
              isActive={isActive}
              className={cn(
                COARSE_TARGET,
                isActive && 'bg-accent-subtle text-accent-subtle-foreground',
              )}
              asChild
            >
              {/* SidebarItem injects its own icon/label markup around this
                  child when asChild is set: the link owns navigation only, and
                  text of its own would render the label twice. */}
              <NavLink href={item.href} label={item.label} />
            </SidebarItem>
          )
        })}
      </Sidebar>
    </TooltipProvider>
  )
}
