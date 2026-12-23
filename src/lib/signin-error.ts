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

/** The refusals of a second Twitch account that can reach someone signed in. */
const REFUSALS: ReadonlySet<string> = new Set(['AccountNotLinked', 'OAuthAccountNotLinked'])

/**
 * What /signin tells someone signed in as `name` about its `error` query value.
 * Only a refusal gets a sentence: after any other code they are still signed in,
 * as when the return link from Twitch is opened twice.
 */
export function signedInRefusal(
  code: string | string[] | undefined,
  name: string | null | undefined,
): string | null {
  if (typeof code !== 'string' || !REFUSALS.has(code)) return null
  const who = name ? ` as ${name}` : ''
  return `You're signed in${who}. Sign out first to use another Twitch account.`
}

/**
 * The sentence /signin shows for its `error` query value, or null without one.
 * The value is anyone's to write, so it only picks a sentence and is never shown.
 */
export function signinErrorMessage(code: string | string[] | undefined): string | null {
  if (code === undefined) return null
  return (typeof code === 'string' && SENTENCES.get(code)) || GENERAL
}
