// A Server Component module (no banner) committing every boundary violation
// the guard knows. tests/unit/rsc-boundary.test.ts lists the expected findings
// in source order — keep the two in step.
import Link from 'next/link'
import { Button, EmptyState, MOTION, SidebarContext, buttonVariants } from '@/lib/ui'
import { ClientWidget } from './client-widget'

function handleClick(): void {
  return undefined
}

const pick = (value: string): string => value

export function ArrowProp(): React.JSX.Element {
  return <Button onClick={() => undefined}>Go</Button>
}

export function FunctionExpressionProp(): React.JSX.Element {
  return (
    <EmptyState
      message="Nothing here"
      renderCta={function cta() {
        return null
      }}
    />
  )
}

export function DeclaredFunctionProp(): React.JSX.Element {
  return <ClientWidget label="a" onSelect={handleClick} />
}

export function BoundArrowProp(): React.JSX.Element {
  return <ClientWidget label="b" onSelect={pick} />
}

export function RenderPropChild(): React.JSX.Element {
  return <ClientWidget label="c">{(value: string) => value}</ClientWidget>
}

export function SpreadHandler(): React.JSX.Element {
  const handlers = { onClick: handleClick }
  return <Button {...handlers}>Go</Button>
}

export function LinkHandler(): React.JSX.Element {
  return (
    <Link href="/" onClick={handleClick}>
      Home
    </Link>
  )
}

export function HostHandler(): React.JSX.Element {
  return (
    <button type="button" onClick={handleClick}>
      Go
    </button>
  )
}

export function CallsUiFunction(): React.JSX.Element {
  return (
    <a className={buttonVariants({ variant: 'ghost' })} href="https://example.com">
      Elsewhere
    </a>
  )
}

export function ReadsUiConstant(): React.JSX.Element {
  return <span data-duration={MOTION.fast}>Fade</span>
}

export const SIDEBAR_CONTEXT = SidebarContext
