import Link from 'next/link'
import { SearchX } from 'lucide-react'
import { StatusMessage } from '@/components/shell/status-message'
import { Button } from '@/lib/ui'

/** Inside the shell, which already provides <main>. Only an item page gets here. */
export default function ItemNotFound(): React.JSX.Element {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center">
      <StatusMessage
        icon={<SearchX />}
        title="Item not found"
        detail="Your content library has no item at this address."
        action={
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        }
      />
    </div>
  )
}
