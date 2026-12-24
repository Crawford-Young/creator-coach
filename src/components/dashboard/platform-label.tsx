import { platformColor } from '@/components/ui/chart/series-color'
import { PLATFORM_LABEL } from '@/lib/platform-labels'
import type { Platform } from '@/db'

export interface PlatformLabelProps {
  readonly platform: Platform
}

/** A platform's name beside a dot in its series color, so color is never the only cue. */
export function PlatformLabel({ platform }: PlatformLabelProps): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span
        data-testid="platform-dot"
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: platformColor(platform) }}
      />
      {PLATFORM_LABEL[platform]}
    </span>
  )
}
