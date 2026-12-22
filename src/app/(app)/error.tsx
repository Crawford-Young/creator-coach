'use client'

import { ErrorMessage, type ErrorMessageProps } from '@/components/shell/error-message'

/** Keeps the shell, and so the navigation, when a page inside it fails. */
export default function AppError({ error, retry }: ErrorMessageProps): React.JSX.Element {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center">
      <ErrorMessage error={error} retry={retry} />
    </div>
  )
}
