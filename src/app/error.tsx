'use client'

import { ErrorMessage, type ErrorMessageProps } from '@/components/shell/error-message'

export default function RootError({ error, retry }: ErrorMessageProps): React.JSX.Element {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center">
      <ErrorMessage error={error} retry={retry} />
    </main>
  )
}
