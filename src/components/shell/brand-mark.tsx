interface BrandMarkProps {
  readonly size: number
}

/** Rank chevrons on an accent tile. Decorative: the product name sits beside it. */
export function BrandMark({ size }: BrandMarkProps): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect width="24" height="24" rx="6" className="fill-accent" />
      <path
        d="M6.5 12.5 12 7l5.5 5.5M6.5 18l5.5-5.5 5.5 5.5"
        className="stroke-accent-foreground"
        strokeWidth="2.5"
        strokeLinecap="square"
      />
    </svg>
  )
}
