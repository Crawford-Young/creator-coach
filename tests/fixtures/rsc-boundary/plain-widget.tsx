// A banner-less component module: client only when it is reached through a
// 'use client' module (client-barrel.ts), a server component otherwise.

export interface PlainWidgetProps {
  readonly onSelect?: (value: string) => void
}

export function PlainWidget({ onSelect }: PlainWidgetProps): React.JSX.Element {
  onSelect?.('rendered')
  return <span>plain</span>
}

export function StarredWidget({ onSelect }: PlainWidgetProps): React.JSX.Element {
  return <PlainWidget onSelect={onSelect} />
}
