'use client'

import './globals.css'
import { ErrorMessage, type ErrorMessageProps } from '@/components/shell/error-message'

/**
 * Replaces the root layout when that itself fails, so nothing from it applies:
 * no theme provider (the class below is the site's dark default) and no font.
 */
export default function GlobalError({ error, retry }: ErrorMessageProps): React.JSX.Element {
  return (
    <html lang="en" className="dark">
      <body>
        <main className="flex min-h-dvh flex-col items-center justify-center">
          <ErrorMessage error={error} retry={retry} />
        </main>
      </body>
    </html>
  )
}
