import { SigninButton } from '@/components/shell/signin-button'

/** Signing in again is what grants new scopes and revives a dead token (the Auth.js signIn event). */
export function RaidSigninButton(): React.JSX.Element {
  return <SigninButton redirectTo="/raids" className="min-h-11 sm:min-h-0" />
}
