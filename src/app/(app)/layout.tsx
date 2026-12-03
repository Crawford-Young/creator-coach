import { AppShell } from '@/lib/ui'
import { AppSidebar } from '@/components/shell/sidebar'

interface AppLayoutProps {
  readonly children: React.ReactNode
}

// No auth here — a partial-render trap (the shell would flash before a
// redirect resolves). Each page owns requireDashboardCreator() itself.
export default function AppLayout({ children }: AppLayoutProps): React.JSX.Element {
  return (
    <AppShell sidebar={<AppSidebar />} topbar={null}>
      {/* AppShell's scrolling <main> is unpositioned, so absolutely positioned
          descendants (the charts' sr-only tables) would lay out against <body>
          and grow a page-level scrollbar. This wrapper is their containing block. */}
      <div className="relative">{children}</div>
    </AppShell>
  )
}
