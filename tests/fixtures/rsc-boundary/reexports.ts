// A banner-less barrel. What it re-exports from a client module stays a client
// reference; what it re-exports from a server module stays a server component.
// server-reexport-bad.tsx and server-good.tsx import these.
import { ClientWidget as ImportedWidget } from './client-widget'

export { ClientWidget } from './client-widget'
export { ClientWidget as RenamedWidget } from './client-widget'
export { ImportedWidget }
export default ImportedWidget
export * as widgets from './client-widget'
export { default as Anchor } from 'next/link'
export { PlainWidget as ServerWidget } from './plain-widget'
