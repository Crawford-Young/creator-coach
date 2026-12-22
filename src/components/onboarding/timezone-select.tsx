'use client'

import { useSyncExternalStore } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

const UTC = 'UTC'
const NO_ZONES: readonly string[] = []

interface TimezoneSelectProps extends Omit<React.ComponentProps<'select'>, 'value' | 'onChange'> {
  readonly value: string
  readonly onValueChange: (timezone: string) => void
}

let browserZones: readonly string[] | undefined

function getBrowserZones(): readonly string[] {
  browserZones ??= [...new Set([UTC, ...Intl.supportedValuesOf('timeZone')])]
  return browserZones
}

function subscribeToNothing(): () => void {
  return () => undefined
}

/** `America/Indiana/Knox` reads as `Knox, Indiana`, so typing a city finds it. */
function zoneLabel(zone: string): string {
  const [region, ...places] = zone.replaceAll('_', ' ').split('/')
  return places.length > 0 ? places.reverse().join(', ') : region
}

function groupByRegion(zones: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const regions = new Map<string, string[]>()
  for (const zone of zones) {
    const region = zone.includes('/') ? zone.slice(0, zone.indexOf('/')) : ''
    regions.set(region, [...(regions.get(region) ?? []), zone])
  }
  return regions
}

function zoneOptions(zones: readonly string[]): React.ReactNode {
  return zones.map((zone) => (
    <option key={zone} value={zone}>
      {zoneLabel(zone)}
    </option>
  ))
}

export function TimezoneSelect({
  value,
  onValueChange,
  className,
  ...props
}: TimezoneSelectProps): React.JSX.Element {
  // The server's zone list can differ from the browser's, so it renders none.
  const known = useSyncExternalStore(subscribeToNothing, getBrowserZones, () => NO_ZONES)
  // A value saved before this was a list, "BST" say, stays visible until it is changed.
  const zones = !value || known.includes(value) ? known : [value, ...known]

  return (
    <div className="relative">
      <select
        {...props}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className={cn(
          'h-10 w-full appearance-none rounded-md border border-input bg-background pr-9 pl-3 text-base md:text-sm',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        {!value && (
          <option value="" disabled>
            Choose a timezone
          </option>
        )}
        {[...groupByRegion(zones)].map(([region, regionZones]) =>
          region ? (
            <optgroup key={region} label={region}>
              {zoneOptions(regionZones)}
            </optgroup>
          ) : (
            zoneOptions(regionZones)
          ),
        )}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}
