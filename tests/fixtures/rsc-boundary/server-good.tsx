// A Server Component module (no banner) using every LEGAL shape the guard
// must leave alone. tests/unit/rsc-boundary.test.ts expects zero findings.
import Link from 'next/link'
import type { ButtonProps } from '@/lib/ui'
import { Badge, Button, Card, CardContent } from '@/lib/ui'
import { ClientWidget } from './client-widget'

function format(value: number): string {
  return value.toFixed(0)
}

interface ServerOnlyProps {
  readonly render: () => React.ReactNode
}

// A server-to-server render prop never crosses the Flight boundary.
function ServerOnly({ render }: ServerOnlyProps): React.JSX.Element {
  return <div>{render()}</div>
}

interface GoodProps {
  readonly variant: ButtonProps['variant']
  readonly onSelect?: undefined
}

export function Good({ variant, onSelect }: GoodProps): React.JSX.Element {
  return (
    <Card>
      <CardContent>
        <Badge variant="secondary">{format(3)}</Badge>
        <Button asChild variant={variant}>
          <Link href="/">Home</Link>
        </Button>
        <ClientWidget label={format(1)} onSelect={onSelect}>
          <span>child element</span>
        </ClientWidget>
        <ServerOnly render={() => <span>ok</span>} />
      </CardContent>
    </Card>
  )
}

export type GoodButtonProps = React.ComponentProps<typeof Button>
