// Near-misses of a Server Action: async functions WITHOUT the 'use server'
// directive where Flight needs it. The server-action exemption must not cover
// them. tests/unit/rsc-boundary.test.ts lists the expected findings in source
// order — keep the two in step.
import { ClientWidget } from './client-widget'
import { refresh } from './plain-helpers'

async function notAnAction(value: string): Promise<void> {
  await Promise.resolve(value)
}

export function LocalAsyncProp(): React.JSX.Element {
  return <ClientWidget label="a" onSelect={notAnAction} />
}

export function ImportedAsyncProp(): React.JSX.Element {
  return <ClientWidget label="b" onSelect={refresh} />
}

export function BoundAsyncProp(): React.JSX.Element {
  return <ClientWidget label="c" onSelect={notAnAction.bind(null)} />
}

// A different directive in the prologue: 'use cache' does not make an action.
export function OtherDirective(): React.JSX.Element {
  return (
    <ClientWidget
      label="d"
      onSelect={async (value: string) => {
        'use cache'
        await notAnAction(value)
      }}
    />
  )
}

// An expression body has no prologue to carry a directive.
export function ExpressionBodyAsync(): React.JSX.Element {
  return <ClientWidget label="e" onSelect={async (value: string) => notAnAction(value)} />
}
