/** Plain thousands-separated integers — the default for every metric figure. */
export const NUMBER_FORMAT = new Intl.NumberFormat('en-US')

/**
 * A calendar date ("Aug 3, 2026") in UTC — the same day boundary every
 * dashboard day key uses, so a publish date and its first chart point agree.
 */
export const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

/** Always-signed, for a change figure where the sign carries the meaning. */
export const DELTA_FORMAT = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero' })
