import { SAVED_DATA_TEXT } from '@/components/raids/raid-text'
import { NUMBER_FORMAT } from '@/lib/format'
import type { CollabFinder, CollabPick, PickSchedule, ReadyCollabFinder } from '@/lib/collab/finder'

/** Twitch leaves the display name empty for some accounts. */
export function pickName({ displayName, login }: CollabPick): string {
  return displayName || login
}

export function scheduleText(schedule: PickSchedule): string {
  switch (schedule.status) {
    case 'overlap':
      return `Both live ${schedule.windows.join(', ')}`
    case 'no_overlap':
      return 'No shared hours in the week from tomorrow'
    case 'none':
      return 'No schedule posted'
    case 'unreadable':
      return 'Their schedule could not be read'
    default:
      return 'They have a schedule on Twitch'
  }
}

export function sightingsText(sightings: number): string {
  return `Seen ${NUMBER_FORMAT.format(sightings)} ${sightings === 1 ? 'time' : 'times'}`
}

export function ownHoursText({ ownHours }: ReadyCollabFinder): string {
  switch (ownHours.status) {
    case 'twitch':
      return 'Your hours come from your Twitch schedule.'
    case 'persona':
      return `Your hours come from your profile: ${ownHours.windows.join(', ')}.`
    case 'missing':
      return 'Add a Twitch schedule to see overlap.'
    case 'profile_unreadable':
      return 'Your hours could not be read from your profile just now, so overlap is not shown. Refresh in a minute to try again.'
    default:
      return 'Your Twitch schedule could not be read, so overlap is not shown. Refresh to try again.'
  }
}

export function timeZoneText({ timeZone, unknownTimeZone }: ReadyCollabFinder): string {
  if (unknownTimeZone === null) return `Times are in ${timeZone}.`
  const quoted = unknownTimeZone && ` "${unknownTimeZone}"`
  return `We don't recognize your time zone${quoted}, so times are in ${timeZone}.`
}

export function emptyText(finder: CollabFinder): string {
  if (finder.status === 'ready') {
    // True whether you follow nobody or have hidden everyone you follow.
    return "No channels to suggest yet. Channels you follow on Twitch show up here after a refresh, unless you set them to Don't suggest."
  }
  if (finder.status === 'unavailable' && finder.cause === 'saved_data') {
    return SAVED_DATA_TEXT
  }
  return 'Could not load channels from Twitch. Refresh to try again.'
}
