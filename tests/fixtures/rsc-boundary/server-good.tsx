// A Server Component module (no banner) using every LEGAL shape the guard
// must leave alone. tests/unit/rsc-boundary.test.ts expects zero findings.
import Link from 'next/link'
import type { ButtonProps } from '@/lib/ui'
import { Badge, Button, Card, CardContent } from '@/lib/ui'
import { ClientWidget } from './client-widget'
import * as actions from './actions'
import { saveDraft, saveDraftFor, selectItem } from './actions'
import { createPost, pickPost } from './inline-actions'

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
        <ClientWidget
          label="nested data"
          items={[{ label: 'one' }]}
          options={{ title: 'Menu' }}
          lookup={{ first: { label: 'one' } }}
          since={new Date(0)}
        />
        <ServerOnly render={() => <span>ok</span>} />
      </CardContent>
    </Card>
  )
}

export type GoodButtonProps = React.ComponentProps<typeof Button>

// Server Actions cross the boundary as server references, not functions.

export function FormServerAction(): React.JSX.Element {
  return (
    <form action={saveDraft}>
      <button type="submit">Save</button>
    </form>
  )
}

export function ServerActionProp(): React.JSX.Element {
  return <ClientWidget label="d" onSelect={selectItem} />
}

export function NamespacedServerActionProp(): React.JSX.Element {
  return <ClientWidget label="e" onSelect={actions.selectItem} />
}

export function BoundServerAction(): React.JSX.Element {
  return (
    <form action={saveDraftFor.bind(null, 'draft-1')}>
      <button type="submit">Save</button>
    </form>
  )
}

export function InlineServerAction(): React.JSX.Element {
  return (
    <form
      action={async (formData: FormData) => {
        'use server'
        await saveDraft(formData)
      }}
    >
      <button type="submit">Save</button>
    </form>
  )
}

export function InlineServerActionExpression(): React.JSX.Element {
  return (
    <ClientWidget
      label="f"
      onSelect={async function pick(value: string) {
        'use server'
        await selectItem(value)
      }}
    />
  )
}

// Parentheses around an inline action are not part of the value.
export function ParenthesizedInlineServerAction(): React.JSX.Element {
  return (
    <form
      // prettier-ignore
      action={(async (formData: FormData) => {
        'use server'
        await saveDraft(formData)
      })}
    >
      <button type="submit">Save</button>
    </form>
  )
}

// Next's documented in-component shape: a function declared in the Server
// Component whose own body opens with the directive.
export function LocalFunctionServerAction(): React.JSX.Element {
  async function create(formData: FormData): Promise<void> {
    'use server'
    await saveDraft(formData)
  }
  return (
    <form action={create}>
      <button type="submit">Save</button>
    </form>
  )
}

export function LocalArrowServerAction(): React.JSX.Element {
  const create = async (formData: FormData): Promise<void> => {
    'use server'
    await saveDraft(formData)
  }
  return (
    <form action={create}>
      <button type="submit">Save</button>
    </form>
  )
}

// Function-level directives in a banner-less module: inline-actions.ts.
export function FunctionLevelServerAction(): React.JSX.Element {
  return (
    <form action={createPost}>
      <button type="submit">Save</button>
    </form>
  )
}

export function FunctionLevelServerActionProp(): React.JSX.Element {
  return <ClientWidget label="g" onSelect={pickPost} />
}
