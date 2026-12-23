const GENERAL = 'Sign-in did not finish. Try again.'

/** Auth.js's codes for the failures a person can do something about. */
const SENTENCES: ReadonlyMap<string, string> = new Map([
  ['OAuthCallbackError', 'Twitch did not finish the sign-in. Try again and approve it on Twitch.'],
  [
    'OAuthAccountNotLinked',
    'Your email address belongs to another account here. Use the Twitch account you signed in with first, or try again in a few minutes.',
  ],
  [
    'AccountNotLinked',
    "This Twitch account can't open this account. Sign in with the one you started with.",
  ],
  ['Configuration', 'Sign-in failed on our side. Wait a minute, then try again.'],
])

/**
 * The sentence /signin shows for its `error` query value, or null without one.
 * The value is anyone's to write, so it only picks a sentence and is never shown.
 */
export function signinErrorMessage(code: string | string[] | undefined): string | null {
  if (code === undefined) return null
  return (typeof code === 'string' && SENTENCES.get(code)) || GENERAL
}
