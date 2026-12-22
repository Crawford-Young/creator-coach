import type { Metadata } from 'next'
import Link from 'next/link'
import { SearchX } from 'lucide-react'
import { StatusMessage } from '@/components/shell/status-message'
import { Button } from '@/lib/ui'

export const metadata: Metadata = { title: 'Page not found' }

export default function NotFound(): React.JSX.Element {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center">
      <StatusMessage
        icon={<SearchX />}
        title="Page not found"
        detail="There is no page at this address."
        action={
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        }
      />
    </main>
  )
}
