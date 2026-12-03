'use client'

// A client module. Everything below is legal HERE — the guard must skip any
// file carrying the banner, so these patterns must raise nothing.
import { Button, buttonVariants } from '@/lib/ui'

export interface ClientWidgetProps {
  readonly label: string
  readonly onSelect?: (value: string) => void
  readonly children?: React.ReactNode | ((value: string) => React.ReactNode)
}

export function ClientWidget({ label, onSelect, children }: ClientWidgetProps): React.JSX.Element {
  return (
    <div>
      <Button className={buttonVariants({ variant: 'ghost' })} onClick={() => onSelect?.(label)}>
        {label}
      </Button>
      {typeof children === 'function' ? children(label) : children}
    </div>
  )
}
