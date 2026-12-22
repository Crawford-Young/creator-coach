// `export *` leaves the default export behind, so reexports-star.ts has none
// although the client default of reexports.ts sits right behind it.
// @ts-expect-error -- TypeScript rejects the import for the same reason; the guard must agree
import MissingDefault from './reexports-star'

export function StarredDefault(): React.JSX.Element {
  return <MissingDefault label="a" onSelect={() => undefined} />
}
