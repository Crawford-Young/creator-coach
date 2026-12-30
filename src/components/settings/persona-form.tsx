'use client'

import { useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { focusField } from '@/components/onboarding/focus-field'
import { PersonaSections } from '@/components/onboarding/persona-sections'
import { PersonaSpecCard } from '@/components/onboarding/persona-spec-card'
import {
  assembleProfile,
  CHAPTERS,
  chapterFields,
  toFormState,
  validateChapter,
  type FieldErrors,
  type FieldKey,
  type PersonaFormState,
} from '@/components/onboarding/persona-fields'
import { useHydrated } from '@/components/onboarding/use-hydrated'
import { savePersonaProfile } from '@/lib/actions/persona'
import { personaProfileSchema, type PersonaProfile } from '@/lib/persona/schema'
import { Button, Card, CardContent, CardFooter, CardHeader, toast } from '@/lib/ui'

const ALL_FIELDS = CHAPTERS.flatMap(chapterFields)

export interface PersonaFormProps {
  readonly profile: PersonaProfile
  /** The version of `profile`; the save is refused once another has replaced it. */
  readonly updatedAt: Date
  /** Whose answers these are; the save is refused for any other account. */
  readonly userId: string
}

/** The saved persona, every chapter at once: editing needs no walkthrough. */
export function PersonaForm({ profile, updatedAt, userId }: PersonaFormProps): React.JSX.Element {
  const router = useRouter()
  const idPrefix = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const [state, setState] = useState<PersonaFormState>(() => toFormState(profile))
  const [saved, setSaved] = useState(state)
  // State, not the prop: it belongs to the answers on screen, which new props
  // do not replace.
  const [openedAt, setOpenedAt] = useState(updatedAt)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const hydrated = useHydrated()

  const edited = ALL_FIELDS.some(({ key }) => state[key] !== saved[key])

  function setField(key: FieldKey, value: string): void {
    // Typed during a save, it would look saved without being so.
    if (submitting) return
    setState((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => ({ ...prev, [key]: undefined }))
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (submitting) return
    const found: FieldErrors = Object.assign(
      {},
      ...CHAPTERS.map((chapter) => validateChapter(chapter, state)),
    )
    setErrors(found)
    const firstInvalid = ALL_FIELDS.find((field) => found[field.key])
    if (firstInvalid) {
      focusField(formRef.current, firstInvalid.key)
      return
    }
    setSubmitting(true)
    try {
      const result = await savePersonaProfile(
        personaProfileSchema.parse(assembleProfile(state)),
        userId,
        openedAt,
      )
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      setSaved(state)
      setOpenedAt(result.updatedAt)
      toast.success('Persona profile saved')
      // Drops the client cache, so coming back shows the saved answers.
      router.refresh()
    } catch {
      toast.error('Could not save your persona profile')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <form ref={formRef} noValidate onSubmit={handleSubmit}>
        <fieldset disabled={!hydrated} className="contents">
          <Card className="divide-y divide-border">
            {CHAPTERS.map((chapter) => (
              <div key={chapter.title}>
                <CardHeader className="p-4">
                  <h3 className="text-base font-semibold">{chapter.title}</h3>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <PersonaSections
                    chapter={chapter}
                    idPrefix={idPrefix}
                    state={state}
                    errors={errors}
                    onChange={setField}
                  />
                </CardContent>
              </div>
            ))}
            <CardFooter className="items-center justify-end gap-4 p-4">
              {edited && <p className="text-sm text-muted-foreground">Unsaved changes</p>}
              <Button
                type="submit"
                // Not `disabled`, which would drop keyboard focus.
                aria-disabled={submitting}
                className="aria-disabled:cursor-default aria-disabled:opacity-50"
              >
                {submitting ? 'Saving…' : 'Save profile'}
              </Button>
            </CardFooter>
          </Card>
        </fieldset>
      </form>
      <div className="hidden lg:sticky lg:top-6 lg:block">
        <PersonaSpecCard state={state} />
      </div>
    </div>
  )
}
