'use client'

import { useContext, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, ListVideo, RadioTower, Settings } from 'lucide-react'
import { BrandMark } from '@/components/shell/brand-mark'
import { SignoutButton } from '@/components/shell/signout-button'
import { ThemeToggle } from '@/components/shell/theme-toggle'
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

// Apart from the sections: the sidebar keeps it in the footer.
export const SETTINGS_ITEM: NavItem = {
  href: '/settings',
  label: 'Settings',
  icon: <Settings size={NAV_ICON_SIZE} />,
}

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
  // Expanding under a resting pointer sends no close either.
  if (!collapsed && open) setOpen(false)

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

// The library's 44px minimum would overflow the collapsed row. It has to be
// spelled the library's way to replace that class.
const COLLAPSED_WIDTH = '[@media(pointer:coarse)]:min-w-0'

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

/** SignoutButton as a nav row. The tooltip sits on a wrapper: the button's error renders beside it. */
function SidebarSignout(): React.JSX.Element {
  const { collapsed } = useContext(SidebarContext)

  return (
    <CollapsedTooltip label="Sign out">
      <div className="min-w-0 flex-1">
        <SignoutButton
          variant="ghost"
          className={cn(
            // The hover of the navigation rows, not the button's accent fill.
            'h-9 w-full text-muted-foreground hover:bg-item-hover hover:text-foreground',
            collapsed ? cn('px-0', COLLAPSED_WIDTH) : 'justify-start gap-3 px-3',
            COARSE_TARGET,
          )}
        />
      </div>
    </CollapsedTooltip>
  )
}

/** Sign out and the theme switch share a row, and stack once the sidebar is collapsed. */
function FooterActions(): React.JSX.Element {
  const { collapsed } = useContext(SidebarContext)

  return (
    <div className={cn('flex', collapsed ? 'flex-col' : 'items-start gap-1')}>
      <SidebarSignout />
      <ThemeToggle
        className={cn(
          'shrink-0 rounded-md text-muted-foreground',
          COARSE_TARGET,
          collapsed && cn('w-full', COLLAPSED_WIDTH),
        )}
      />
    </div>
  )
}

interface SidebarNavItemProps {
  readonly item: NavItem
}

function SidebarNavItem({ item }: SidebarNavItemProps): React.JSX.Element {
  const isActive = isActivePath(usePathname(), item.href)

  return (
    <SidebarItem
      icon={item.icon}
      label={item.label}
      href={item.href}
      isActive={isActive}
      className={cn(COARSE_TARGET, isActive && 'bg-accent-subtle text-accent-subtle-foreground')}
      asChild
    >
      {/* SidebarItem injects its own icon/label markup around this child when
          asChild is set: the link owns navigation only, and text of its own
          would render the label twice. */}
      <NavLink href={item.href} label={item.label} />
    </SidebarItem>
  )
}

export function AppSidebar(): React.JSX.Element {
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
        footer={
          <>
            <SidebarNavItem item={SETTINGS_ITEM} />
            <FooterActions />
          </>
        }
      >
        {NAV_ITEMS.map((item) => (
          <SidebarNavItem key={item.href} item={item} />
        ))}
      </Sidebar>
    </TooltipProvider>
  )
}
