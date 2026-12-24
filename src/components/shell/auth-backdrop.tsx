/** Faint grid and accent glow behind the pages outside the app shell. */
export function AuthBackdrop(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(var(--foreground)_1px,transparent_1px),linear-gradient(90deg,var(--foreground)_1px,transparent_1px)] mask-radial-from-20% mask-radial-to-80% bg-size-[64px_64px] opacity-[0.04]" />
      <div className="absolute inset-x-0 top-0 h-[60vh] bg-radial-[at_50%_0%] from-accent/10 to-transparent to-70%" />
    </div>
  )
}
