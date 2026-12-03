// A Server Component module (no banner) hiding functions inside object and
// array props. Flight walks plain objects and arrays, so a nested function
// fails exactly like a top-level one. tests/unit/rsc-boundary.test.ts lists the
// expected findings in source order — keep the two in step.
import { ClientWidget, type ClientWidgetItem } from './client-widget'

function handlePick(): void {
  return undefined
}

const OPTIONS = { title: 'Menu', onOpen: handlePick }

// Typed by a repo interface rather than inferred from a literal.
const ITEMS: readonly ClientWidgetItem[] = [{ label: 'one', onPick: handlePick }]

// Typed as a record, so the function sits behind an index signature.
const LOOKUP: Readonly<Record<string, ClientWidgetItem>> = {
  first: { label: 'one', onPick: handlePick },
}

export function ArrayOfObjects(): React.JSX.Element {
  return <ClientWidget label="a" items={[{ label: 'one', onPick: handlePick }]} />
}

export function InterfaceArray(): React.JSX.Element {
  return <ClientWidget label="e" items={ITEMS} />
}

export function BoundObject(): React.JSX.Element {
  return <ClientWidget label="b" options={OPTIONS} />
}

export function RecordValues(): React.JSX.Element {
  return <ClientWidget label="c" lookup={LOOKUP} />
}

export function SpreadNested(): React.JSX.Element {
  const props = { label: 'd', options: OPTIONS }
  return <ClientWidget {...props} />
}
