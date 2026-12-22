import { Minus, Plus } from 'lucide-react'
import { Badge } from '@/lib/ui'
import { contentLabelText } from '@/components/raids/raid-text'
import type { ReasonChip, ReasonTone } from '@/lib/raids/score'

const CHIP_ICON_SIZE = 12
// Badge never wraps on its own, which pushes a narrow page sideways.
const CHIP = 'max-w-full px-2 font-medium whitespace-normal'

interface ToneMark {
  readonly icon: React.ReactNode
  readonly text: string
}

// The sign carries the tone; its color only repeats it.
const TONE_MARK: Readonly<Record<ReasonTone, ToneMark | null>> = {
  positive: {
    icon: <Plus size={CHIP_ICON_SIZE} className="shrink-0 text-success" aria-hidden />,
    text: 'Plus: ',
  },
  negative: {
    icon: <Minus size={CHIP_ICON_SIZE} className="shrink-0 text-warning" aria-hidden />,
    text: 'Minus: ',
  },
  neutral: null,
}

export function ReasonBadge({
  chip,
}: {
  readonly chip: Pick<ReasonChip, 'tone' | 'label'>
}): React.JSX.Element {
  const mark = TONE_MARK[chip.tone]
  return (
    <Badge variant="outline" className={`gap-1 ${CHIP}`}>
      {mark && (
        <>
          {mark.icon}
          <span className="sr-only">{mark.text}</span>
        </>
      )}
      <span>{chip.label}</span>
    </Badge>
  )
}

export interface RaidChipsProps {
  readonly chips: readonly ReasonChip[]
  readonly labels: readonly string[] | null
}

/** Why a channel ranks where it does, then Twitch's content labels for it. */
export function RaidChips({ chips, labels }: RaidChipsProps): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <ReasonBadge key={chip.kind} chip={chip} />
      ))}
      {labels === null ? (
        <Badge variant="secondary" className={CHIP}>
          Labels unknown
        </Badge>
      ) : (
        labels.map((label) => (
          <Badge key={label} variant="secondary" className={CHIP}>
            {contentLabelText(label)}
          </Badge>
        ))
      )}
    </div>
  )
}
