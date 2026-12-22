import { Alert, AlertDescription, Card, CardContent, CardDescription, CardHeader } from '@/lib/ui'
import { SigninButton } from '@/components/shell/signin-button'
import type { RawSearchParams } from '@/lib/search-params'
import { signinErrorMessage } from '@/lib/signin-error'

interface SigninPageProps {
  readonly searchParams: Promise<RawSearchParams>
}

// Sits outside the (app) group — no sidebar shell. Twitch is the only
// sign-IN provider (src/lib/auth.ts); Google is link-only, never rendered
// here. Auth.js sends every failed sign-in back to this page with an `error` code.
export default async function SigninPage({
  searchParams,
}: SigninPageProps): Promise<React.JSX.Element> {
  const message = signinErrorMessage((await searchParams).error)

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8">
      <Card className="w-full max-w-sm">
        <CardHeader>
          {/* CardTitle is a fixed <h3>; this is the page's only heading, so it is
              a real <h1> carrying CardTitle's classes. */}
          <h1 className="leading-none font-semibold tracking-tight">Sign in to Creator Coach</h1>
          <CardDescription>Connect your Twitch account to continue.</CardDescription>
        </CardHeader>
        <CardContent>
          {message && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          <SigninButton />
        </CardContent>
      </Card>
    </main>
  )
}
