// Near-misses of a Server Action: async functions WITHOUT the 'use server'
// directive where Flight needs it. The server-action exemption must not cover
// them. tests/unit/rsc-boundary.test.ts lists the expected findings in source
// order — keep the two in step.
import { selectItem, selectThen, selectWith, type SelectHandlers } from './actions'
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

// The arguments bound to an action are serialized with it, so a function among
// them fails like a function prop.
export function BoundFunctionArgument(): React.JSX.Element {
  return <ClientWidget label="k" onSelect={selectThen.bind(null, refresh)} />
}

export function ConstHeldBoundFunctionArgument(): React.JSX.Element {
  const bound = selectThen.bind(null, refresh)
  return <ClientWidget label="l" onSelect={bound} />
}

export function BoundNestedFunctionArgument(): React.JSX.Element {
  const options = { id: 'one', pick: refresh }
  return <ClientWidget label="m" onSelect={selectWith.bind(null, options)} />
}

// A property typed by an interface from a 'use server' module can hold any
// function: only the module's own functions are actions.
export function HandlerProperty(handlers: SelectHandlers): React.JSX.Element {
  return <ClientWidget label="n" onSelect={handlers.onSelect} />
}

export function ConstHeldHandlerProperty(handlers: SelectHandlers): React.JSX.Element {
  const select = handlers.onSelect
  return <ClientWidget label="o" onSelect={select} />
}

// Initialized with an action, then reassigned to an ordinary function.
export function ReassignedInlineAction(): React.JSX.Element {
  let current = async (value: string): Promise<void> => {
    'use server'
    await selectItem(value)
  }
  current = refresh
  return <ClientWidget label="p" onSelect={current} />
}
