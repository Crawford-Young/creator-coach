'use client'

// A client module. Everything below is legal HERE — the guard must skip any
// file carrying the banner, so these patterns must raise nothing.
import { Button, buttonVariants } from '@/lib/ui'

export interface ClientWidgetItem {
  readonly label: string
  readonly onPick?: () => void
}

export interface ClientWidgetOptions {
  readonly title?: string
  readonly onOpen?: () => void
}

export interface ClientWidgetProps {
  readonly label: string
  readonly onSelect?: (value: string) => void
  readonly children?: React.ReactNode | ((value: string) => React.ReactNode)
  readonly items?: readonly ClientWidgetItem[]
  readonly options?: ClientWidgetOptions
  readonly lookup?: Readonly<Record<string, ClientWidgetItem>>
  readonly since?: Date
}

export function ClientWidget({
  label,
  onSelect,
  children,
  items,
  options,
}: ClientWidgetProps): React.JSX.Element {
  return (
    <div title={options?.title}>
      <Button className={buttonVariants({ variant: 'ghost' })} onClick={() => onSelect?.(label)}>
        {label}
      </Button>
      {items?.map((item) => (
        <Button key={item.label} onClick={item.onPick}>
          {item.label}
        </Button>
      ))}
      {typeof children === 'function' ? children(label) : children}
    </div>
  )
}
