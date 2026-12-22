import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import type { RawSearchParams } from '@/lib/search-params'
import { signinErrorMessage } from '@/lib/signin-error'
import { Alert, AlertDescription, Card, CardContent, CardDescription, CardHeader } from '@/lib/ui'
import { AuthBackdrop } from '@/components/shell/auth-backdrop'
import { BrandMark } from '@/components/shell/brand-mark'
import { SigninButton } from '@/components/shell/signin-button'

const MARK_SIZE = 40
const LINK_CLASS =
  'self-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground'

export const metadata: Metadata = { title: 'Sign in' }

interface SigninPageProps {
  readonly searchParams: Promise<RawSearchParams>
}

// Sits outside the (app) group — no sidebar shell. Twitch is the only
// sign-IN provider (src/lib/auth.ts); Google is link-only, never rendered
// here. Auth.js sends every failed sign-in back to this page with an `error` code.
// Someone signed in gets their name and a way out instead of the Twitch button.
export default async function SigninPage({
  searchParams,
}: SigninPageProps): Promise<React.JSX.Element> {
  const message = signinErrorMessage((await searchParams).error)
  const session = await auth()
  // A failed reconnect lands here with the old session still valid. Stay, so
  // the message is seen, and offer the way back.
  if (session?.user && message === null) redirect('/')

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-4">
      <AuthBackdrop />
      <div className="flex w-full max-w-sm flex-col gap-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <BrandMark size={MARK_SIZE} />
          <h1 className="text-2xl font-semibold tracking-tight">Sign in to Creator Coach</h1>
        </div>
        <Card className="relative overflow-hidden">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-px bg-accent" />
          <CardHeader className="text-center">
            <CardDescription>Connect your Twitch account to continue.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {message !== null && (
              <Alert variant="destructive">
                <AlertDescription>{message}</AlertDescription>
              </Alert>
            )}
            <SigninButton className="w-full" />
          </CardContent>
        </Card>
        <Link href="/privacy" className={LINK_CLASS}>
          Privacy
        </Link>
        {session?.user && (
          <Link href="/" className={LINK_CLASS}>
            Back to overview
          </Link>
        )}
      </div>
    </main>
  )
}
