import { Badge, Card, CardContent, CardHeader } from '@/lib/ui'
import { toLines, toList, WILDCARD_MAX, type PersonaFormState } from './persona-fields'

const NOT_SET = 'Not set yet'

interface SpecTextProps {
  readonly label: string
  readonly values: readonly string[]
}

/** One label and its answers, joined on a line; muted until something is typed. */
function SpecText({ label, values }: SpecTextProps): React.JSX.Element {
  const filled = values.map((value) => value.trim()).filter(Boolean)
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={
          filled.length > 0 ? 'text-sm wrap-anywhere' : 'text-sm text-muted-foreground italic'
        }
      >
        {filled.length > 0 ? filled.join(' · ') : NOT_SET}
      </dd>
    </div>
  )
}

interface PersonaSpecCardProps {
  readonly state: PersonaFormState
}

/** The answers that describe the persona best, filling in while the form is answered. */
export function PersonaSpecCard({ state }: PersonaSpecCardProps): React.JSX.Element {
  const toneWords = toList(state.toneWords)
  const [sampleLine] = toLines(state.sampleLines)

  return (
    <Card role="region" aria-label="Persona preview">
      <CardHeader className="gap-1 p-4 pb-0">
        <p className="text-xs text-muted-foreground">Your persona</p>
        <p className="text-lg font-semibold wrap-anywhere">
          {state.archetype.trim() || 'Your archetype'}
        </p>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {state.mainDraw.trim() || 'Your main draw'}
        </p>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        <dl className="space-y-4">
          <SpecText label="Audience" values={[state.description, state.servesWho]} />
          <SpecText label="Anchor" values={[state.anchorName, state.anchorMode]} />
          <SpecText label="Rotation" values={toList(state.rotation)} />
          <div className="space-y-1">
            <dt className="text-xs text-muted-foreground">Wildcard dial</dt>
            <dd className="font-mono text-sm tabular-nums">
              {state.wildcardDial.trim() || '–'}/{WILDCARD_MAX}
            </dd>
          </div>
          <SpecText label="Schedule" values={[state.weeklySchedule, state.timezone]} />
          <SpecText label="Platform" values={[state.platformType, state.handle]} />
        </dl>
        {toneWords.length > 0 && (
          <ul aria-label="Tone words" className="flex flex-wrap gap-2">
            {toneWords.map((word, index) => (
              <li key={`${index}-${word}`} className="max-w-full">
                <Badge variant="secondary" className="rounded-md wrap-anywhere whitespace-normal">
                  {word}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {sampleLine && (
          <blockquote className="border-l-2 pl-3 text-sm wrap-anywhere">{sampleLine}</blockquote>
        )}
      </CardContent>
    </Card>
  )
}
