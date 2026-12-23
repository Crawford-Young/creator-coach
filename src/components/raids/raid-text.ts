import { NUMBER_FORMAT } from '@/lib/format'

const MINUTE_MS = 60_000
const MINUTES_PER_HOUR = 60
const PERCENT = 100

const RATIO_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

export const SAVED_DATA_TEXT = 'Could not load your saved data for this page. Refresh to try again.'

/** Both arguments are ISO 8601. `now` is the server's, so server and client render the same text. */
export function uptimeText(startedAt: string, now: string): string {
  const elapsedMs = Math.max(0, Date.parse(now) - Date.parse(startedAt))
  const minutes = Math.floor(elapsedMs / MINUTE_MS)
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min`
  return `${Math.floor(minutes / MINUTES_PER_HOUR)} h ${minutes % MINUTES_PER_HOUR} min`
}

/** Their viewers over yours: a share while they are smaller, a multiple from there on. */
export function sizeText(ratio: number): string {
  return ratio < 1
    ? `${Math.round(ratio * PERCENT)}% of your size`
    : `${RATIO_FORMAT.format(ratio)}x your size`
}

export function viewersText(viewers: number): string {
  return `${NUMBER_FORMAT.format(viewers)} ${viewers === 1 ? 'viewer' : 'viewers'}`
}

export function channelHref(login: string): string {
  return `https://www.twitch.tv/${encodeURIComponent(login)}`
}

/** Twitch sends label ids such as `MatureGame`. Splitting them also covers ids it adds later. */
export function contentLabelText(label: string): string {
  const words = label.replace(/([a-z])([A-Z])/g, '$1 $2')
  return words.charAt(0) + words.slice(1).toLowerCase()
}
