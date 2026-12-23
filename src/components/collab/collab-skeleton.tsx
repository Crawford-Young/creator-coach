import { Skeleton } from '@/lib/ui'

const ROWS = ['first', 'second', 'third']

export function CollabSkeleton(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm text-muted-foreground">
        Loading channels
      </p>
      {ROWS.map((row) => (
        <Skeleton key={row} className="h-24 w-full bg-muted" aria-hidden />
      ))}
    </div>
  )
}
