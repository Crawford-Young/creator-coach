import Link from 'next/link'
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/lib/ui'
import { SigninButton } from '@/components/shell/signin-button'
import { SignoutButton } from '@/components/shell/signout-button'
import { auth } from '@/lib/auth'
import type { RawSearchParams } from '@/lib/search-params'
import { isRefusal, signedInMessage, signinErrorMessage } from '@/lib/signin-error'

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
    <main className="flex min-h-screen flex-col items-center justify-center p-8">
      <Card className="w-full max-w-sm">
        <CardHeader>
          {/* CardTitle is a fixed <h3>; this is the page's only heading, so it is
              a real <h1> carrying CardTitle's classes. */}
          <h1 className="leading-none font-semibold tracking-tight">
            {user ? 'Creator Coach' : 'Sign in to Creator Coach'}
          </h1>
          {!user && <CardDescription>Connect your Twitch account to continue.</CardDescription>}
          {/* A refusal names the person itself. */}
          {user && !isRefusal(error) && (
            <CardDescription className="break-words">
              {name ? `You are signed in as ${name}` : 'You are signed in.'}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          {message && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription className="break-words">{message}</AlertDescription>
            </Alert>
          )}
          {user ? (
            <div className="flex flex-wrap gap-3">
              <Button asChild>
                <Link href="/">Continue</Link>
              </Button>
              <SignoutButton variant="ghost" />
            </div>
          ) : (
            <SigninButton />
          )}
        </CardContent>
      </Card>
    </main>
  )
}
