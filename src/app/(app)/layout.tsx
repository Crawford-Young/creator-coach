import { AppShell } from '@/lib/ui'
import { BottomNav } from '@/components/shell/bottom-nav'
import { AppSidebar } from '@/components/shell/sidebar'

interface AppLayoutProps {
  readonly children: React.ReactNode
}

// No auth here — a partial-render trap (the shell would flash before a
// redirect resolves). Each page owns requireDashboardCreator() itself.
export default function AppLayout({ children }: AppLayoutProps): React.JSX.Element {
  return (
    // dvh, not vh: a phone's browser bars would push BottomNav off screen.
    <div className="flex h-dvh flex-col">
      <AppShell sidebar={<AppSidebar />} topbar={null} className="h-auto min-h-0 flex-1">
        {/* AppShell's scrolling <main> is unpositioned, so absolutely positioned
            descendants (the charts' sr-only tables) would lay out against <body>
            and grow a page-level scrollbar. This wrapper is their containing block. */}
        <div className="relative">{children}</div>
      </AppShell>
      <BottomNav />
    </div>
  )
}
