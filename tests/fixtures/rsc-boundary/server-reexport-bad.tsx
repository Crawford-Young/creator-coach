// Client components reached through banner-less re-exports.
// tests/unit/rsc-boundary.test.ts lists the expected findings in source order —
// keep the two in step.
import DefaultWidget, {
  Anchor,
  ClientWidget,
  ImportedWidget,
  RenamedWidget,
  widgets,
} from './reexports'
import * as barrel from './reexports'
import { PlainWidget, ClientWidget as TwiceRemoved } from './reexports-star'
import { Button } from './reexports-ui'
import AssertedWidget from './default-exports/asserted'
import MemberWidget from './default-exports/namespace-member'
import ParenthesizedWidget from './default-exports/parenthesized'

function handle(): void {
  return undefined
}

export function Named(): React.JSX.Element {
  return <ClientWidget label="a" onSelect={handle} />
}

export function Renamed(): React.JSX.Element {
  return <RenamedWidget label="b" onSelect={handle} />
}

export function ImportThenExport(): React.JSX.Element {
  return <ImportedWidget label="c" onSelect={handle} />
}

export function DefaultExport(): React.JSX.Element {
  return <DefaultWidget label="d" onSelect={handle} />
}

export function NamespaceReexport(): React.JSX.Element {
  return <widgets.ClientWidget label="e" onSelect={handle} />
}

export function NamespaceImport(): React.JSX.Element {
  return <barrel.ClientWidget label="f" onSelect={handle} />
}

export function ClientPackage(): React.JSX.Element {
  return (
    <Anchor href="/" onClick={handle}>
      Home
    </Anchor>
  )
}

export function BannerOnAMiddleHop(): React.JSX.Element {
  return <PlainWidget onSelect={handle} />
}

export function StarThenNamed(): React.JSX.Element {
  return <TwiceRemoved label="g" onSelect={handle} />
}

export function StarredUi(): React.JSX.Element {
  return <Button onClick={handle}>Go</Button>
}

export function DefaultNamespaceMember(): React.JSX.Element {
  return <MemberWidget label="h" onSelect={handle} />
}

export function DefaultParenthesized(): React.JSX.Element {
  return <ParenthesizedWidget label="i" onSelect={handle} />
}

export function DefaultAsserted(): React.JSX.Element {
  return <AssertedWidget label="j" onSelect={handle} />
}
