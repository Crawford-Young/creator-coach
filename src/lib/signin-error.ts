const GENERAL = 'Sign-in did not finish. Try again.'

/** Auth.js's codes for the failures a person can do something about. */
const SENTENCES: ReadonlyMap<string, string> = new Map([
  ['OAuthCallbackError', 'Twitch did not finish the sign-in. Try again and approve it on Twitch.'],
  [
    'OAuthAccountNotLinked',
    'That Twitch account, or its email address, belongs to another account here. Use the Twitch account you signed in with first. If your first sign-in never finished, try again in a few minutes.',
  ],
  [
    'AccountNotLinked',
    "This Twitch account can't open this account. Sign in with the one you started with.",
  ],
  ['Configuration', 'Sign-in failed on our side. Wait a minute, then try again.'],
])

/** The refusals of a second Twitch account that can reach someone signed in. */
const REFUSALS: ReadonlySet<string> = new Set(['AccountNotLinked', 'OAuthAccountNotLinked'])

/** The codes of a request that failed and left the session as it was. */
const RETRIES: ReadonlySet<string> = new Set(['MissingCSRF', 'Configuration'])

type ErrorCode = string | string[] | undefined

function isOneOf(codes: ReadonlySet<string>, code: ErrorCode): boolean {
  return typeof code === 'string' && codes.has(code)
}

/** Whether `code` refuses a second Twitch account; that sentence names who is signed in. */
export function isRefusal(code: ErrorCode): boolean {
  return isOneOf(REFUSALS, code)
}

/**
 * What /signin tells someone signed in as `name` about its `error` query value.
 * Any other code gets no sentence: they are signed in. Opening the return link
 * from Twitch a second time ends in `Configuration`.
 */
export function signedInMessage(code: ErrorCode, name: string | undefined): string | null {
  if (isRefusal(code)) {
    const who = name ? ` as ${name}` : ''
    return `You're signed in${who}. Sign out first to use another Twitch account. To reconnect your own, switch to it on twitch.tv.`
  }
  if (code === 'OAuthCallbackError') {
    return 'Twitch did not finish that, so nothing changed. You are still signed in.'
  }
  if (isOneOf(RETRIES, code)) return 'That did not work, and you are still signed in. Try again.'
  return null
}

/**
 * The sentence /signin shows for its `error` query value, or null without one.
 * The value is anyone's to write, so it only picks a sentence and is never shown.
 */
export function signinErrorMessage(code: ErrorCode): string | null {
  if (code === undefined) return null
  return (typeof code === 'string' && SENTENCES.get(code)) || GENERAL
}
