import type { Metadata } from 'next'
import Link from 'next/link'
import { auth } from '@/lib/auth'
import type { RawSearchParams } from '@/lib/search-params'
import { isRefusal, signedInMessage, signinErrorMessage } from '@/lib/signin-error'
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/lib/ui'
import { cn } from '@/lib/utils'
import { AuthBackdrop } from '@/components/shell/auth-backdrop'
import { BrandMark } from '@/components/shell/brand-mark'
import { SigninButton } from '@/components/shell/signin-button'
import { SignoutButton } from '@/components/shell/signout-button'

const MARK_SIZE = 40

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
  const { error } = await searchParams
  // Null when signed out, and when the session cannot be read.
  const user = (await auth())?.user
  const name = user?.name?.trim()
  const message = user ? signedInMessage(error, name) : signinErrorMessage(error)

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-4">
      <AuthBackdrop />
      <div className="flex w-full max-w-sm flex-col gap-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <BrandMark size={MARK_SIZE} />
          <h1 className="text-2xl font-semibold tracking-tight">
            {user ? 'Creator Coach' : 'Sign in to Creator Coach'}
          </h1>
        </div>
        <Card className="relative overflow-hidden">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-px bg-accent" />
          {/* A refusal names the person itself. */}
          {!(user && isRefusal(error)) && (
            <CardHeader className="text-center">
              <CardDescription className="break-words">
                {!user && 'Connect your Twitch account to continue.'}
                {user && (name ? `You are signed in as ${name}` : 'You are signed in.')}
              </CardDescription>
            </CardHeader>
          )}
          <CardContent className={cn('flex flex-col gap-4', user && isRefusal(error) && 'pt-6')}>
            {message && (
              <Alert variant="destructive">
                <AlertDescription className="break-words">{message}</AlertDescription>
              </Alert>
            )}
            {user ? (
              <div className="flex flex-wrap gap-3">
                <Button asChild className="flex-1">
                  <Link href="/">Continue</Link>
                </Button>
                <SignoutButton variant="outline" className="flex-1" />
              </div>
            ) : (
              <SigninButton className="w-full" />
            )}
          </CardContent>
        </Card>
        <Link
          href="/privacy"
          className="self-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          Privacy
        </Link>
      </div>
    </main>
  )
}
