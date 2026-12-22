// Near-misses of a Server Action: async functions WITHOUT the 'use server'
// directive where Flight needs it. The server-action exemption must not cover
// them. tests/unit/rsc-boundary.test.ts lists the expected findings in source
// order — keep the two in step.
import { selectItem } from './actions'
import { ClientWidget } from './client-widget'
import { draftPreview } from './inline-actions'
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

// A banner-less module's directive marks single functions: its sibling without
// one is not an action.
export function DirectiveSibling(): React.JSX.Element {
  return <ClientWidget label="f" onSelect={draftPreview} />
}

// A local function declaration is held to the same prologue rule.
export function LocalOtherDirective(): React.JSX.Element {
  async function cached(value: string): Promise<void> {
    'use cache'
    await notAnAction(value)
  }
  return <ClientWidget label="g" onSelect={cached} />
}

// Following an alias must land on the same rules: none of these is an action.
export function AliasedPlainFunction(): React.JSX.Element {
  const alias = refresh
  return <ClientWidget label="h" onSelect={alias} />
}

export function ConstHeldPlainBind(): React.JSX.Element {
  const bound = notAnAction.bind(null)
  return <ClientWidget label="i" onSelect={bound} />
}

// A `let` can be reassigned, so its initializer says nothing about its value.
export function ReassignedAlias(): React.JSX.Element {
  let current = selectItem
  current = refresh
  return <ClientWidget label="j" onSelect={current} />
}
