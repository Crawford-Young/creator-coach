// Client components import this module: keep it free of server imports.

export type RaidErrorCode =
  | 'signed_out'
  | 'no_twitch'
  | 'reauth'
  | 'missing_scopes'
  | 'self'
  | 'in_progress'
  | 'offline'
  | 'target_offline'
  | 'refused'
  | 'already_raiding'
  | 'rate_limited'
  | 'read_limited'
  | 'no_pending_raid'
  | 'not_sent'
  | 'failed'

interface RaidActionSuccess {
  readonly ok: true
}

export interface RaidActionFailure {
  readonly ok: false
  readonly code: RaidErrorCode
}

export type RaidActionResult = RaidActionSuccess | RaidActionFailure

/** `ok` means Twitch has the raid QUEUED, not that it happened. */
interface RaidQueued extends RaidActionSuccess {
  /** ISO 8601, the server's clock. */
  readonly startedAt: string
}

export type RaidStartResult = RaidQueued | RaidActionFailure

export const RAID_ERROR_MESSAGE: Readonly<Record<RaidErrorCode, string>> = {
  signed_out: "You're signed out. Sign in again, then try again.",
  no_twitch: 'Connect your Twitch account to raid.',
  reauth: 'Your Twitch sign-in has expired. Sign in again to raid.',
  missing_scopes: 'Sign in again to turn on raids.',
  self: "You can't raid your own channel.",
  in_progress: 'Your last raid request is still going through. Give it a moment.',
  offline: "You're not live. Go live to raid.",
  target_offline: 'That channel just went offline. Pick another one.',
  refused: "Twitch refused this raid. They may have blocked you, or they aren't accepting raids.",
  already_raiding: 'You already have a raid pending. Cancel it before you start another.',
  rate_limited:
    'Twitch allows 10 raid requests every 10 minutes. Wait a few minutes, then try again.',
  read_limited: 'Twitch is getting too many requests right now. Wait a minute, then try again.',
  no_pending_raid: 'There is no raid to cancel. It may have gone through already.',
  // Twitch or our own database can be the cause.
  not_sent: 'Something went wrong, so no raid request was sent. Wait a minute, then try again.',
  // The request may have reached Twitch before it failed, so this can't say "nothing happened".
  failed: 'Something went wrong. Check your channel on Twitch before you try again.',
}

const START_ERRORS: Readonly<Partial<Record<number, RaidErrorCode>>> = {
  400: 'refused',
  401: 'reauth',
  409: 'already_raiding',
  429: 'rate_limited',
}

const CANCEL_ERRORS: Readonly<Partial<Record<number, RaidErrorCode>>> = {
  401: 'reauth',
  404: 'no_pending_raid',
  429: 'rate_limited',
}

/** What a non-OK status from `POST /helix/raids` means to the creator. */
export function startErrorForStatus(status: number): RaidErrorCode {
  return START_ERRORS[status] ?? 'failed'
}

/** What a non-OK status from `DELETE /helix/raids` means to the creator. */
export function cancelErrorForStatus(status: number): RaidErrorCode {
  return CANCEL_ERRORS[status] ?? 'failed'
}
