// Pure: client components and the server both import this.

/** Twitch's countdown is 90 seconds, so past this a queued raid has fired or is gone. */
export const PENDING_RAID_WINDOW_MS = 120_000

/** How many of the top rows get a sentence from Claude. */
export const FIT_SENTENCE_ROWS = 5
