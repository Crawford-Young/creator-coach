'use client'

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Card, CardContent, CardFooter, CardHeader, toast } from '@/lib/ui'
import { cn } from '@/lib/utils'
import { personaProfileSchema } from '@/lib/persona/schema'
import { savePersonaProfile } from '@/lib/actions/persona'
import { focusField } from './focus-field'
import { clearDraft, readDraft, writeDraft } from './persona-draft'
import { PersonaSections } from './persona-sections'
import { PersonaSpecCard } from './persona-spec-card'
import { browserTimezone } from './timezone-select'
import {
  assembleProfile,
  CHAPTERS,
  chapterFields,
  INITIAL_STATE,
  validateChapter,
  type FieldErrors,
  type FieldKey,
  type PersonaFormState,
} from './persona-fields'

// Not `disabled`, which would drop keyboard focus when a save fails.
const PENDING_CLASS = 'aria-disabled:cursor-default aria-disabled:opacity-50'

// False on the server and while hydrating, true from then on.
const subscribeToNothing = (): (() => void) => () => undefined
const onClient = (): boolean => true
const onServer = (): boolean => false

export interface PersonaWizardProps {
  /** Keys the draft, so another account in the same tab never sees it. */
  readonly userId: string
}

export function PersonaWizard({ userId }: PersonaWizardProps): React.JSX.Element {
  const router = useRouter()
  const idPrefix = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const movedByUser = useRef(false)
  // Set by the first answer or chapter change: an untouched form is not written.
  const touched = useRef(false)
  const [chapterIndex, setChapterIndex] = useState(0)
  const [state, setState] = useState<PersonaFormState>(INITIAL_STATE)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const hydrated = useSyncExternalStore(subscribeToNothing, onClient, onServer)
  const [restored, setRestored] = useState(false)

  // Once, and only after hydration: the server has no tab storage, and its
  // markup has to match.
  if (hydrated && !restored) {
    setRestored(true)
    const draft = readDraft(userId)
    if (draft !== null) {
      setState(draft.state)
      setChapterIndex(draft.chapterIndex)
    }
  }

  const chapter = CHAPTERS[chapterIndex]
  const isLastChapter = chapterIndex === CHAPTERS.length - 1

  useEffect(() => {
    if (touched.current) writeDraft(userId, { chapterIndex, state })
  }, [userId, chapterIndex, state])

  // The buttons sit under the fields, so a new chapter would open scrolled past
  // its first question. Its heading takes focus, but not for a restored chapter.
  useEffect(() => {
    if (!movedByUser.current) return
    movedByUser.current = false
    headingRef.current?.focus()
  }, [chapterIndex])

  function setField(key: FieldKey, value: string): void {
    // Typed during a save, it would be lost when the page moves on.
    if (submitting) return
    touched.current = true
    setState((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => ({ ...prev, [key]: undefined }))
  }

  function showChapter(index: number): void {
    if (submitting) return
    touched.current = true
    movedByUser.current = true
    setErrors({})
    setChapterIndex(index)
  }

  async function save(): Promise<void> {
    setSubmitting(true)
    try {
      await savePersonaProfile(personaProfileSchema.parse(assembleProfile(state)))
      clearDraft(userId)
      toast.success('Persona profile saved')
      router.push('/')
    } catch {
      setSubmitting(false)
      toast.error('Could not save your persona profile')
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (submitting) return
    const found = validateChapter(chapter, state)
    const firstInvalid = chapterFields(chapter).find((field) => found[field.key])
    if (firstInvalid) {
      setErrors(found)
      focusField(formRef.current, firstInvalid.key)
      return
    }
    if (isLastChapter) {
      await save()
      return
    }
    const nextIndex = chapterIndex + 1
    if (chapterFields(CHAPTERS[nextIndex]).some(({ key }) => key === 'timezone')) {
      setState((prev) => ({ ...prev, timezone: prev.timezone || browserTimezone() }))
    }
    showChapter(nextIndex)
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <form ref={formRef} noValidate onSubmit={handleSubmit}>
        <Card>
          <CardHeader className="gap-4 p-4 md:p-6">
            <div aria-hidden="true" className="flex gap-1">
              {CHAPTERS.map(({ title }, index) => (
                <div
                  key={title}
                  className={cn(
                    'h-1 flex-1 rounded-full',
                    index <= chapterIndex ? 'bg-accent' : 'bg-muted',
                  )}
                />
              ))}
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                Chapter {chapterIndex + 1} of {CHAPTERS.length}
              </p>
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="scroll-mt-24 text-lg font-semibold outline-none"
              >
                {chapter.title}
              </h2>
            </div>
          </CardHeader>
          <CardContent className="p-4 pt-0 md:p-6 md:pt-0">
            <PersonaSections
              chapter={chapter}
              idPrefix={idPrefix}
              state={state}
              errors={errors}
              onChange={setField}
            />
          </CardContent>
          <CardFooter className="justify-between gap-2 p-4 pt-0 md:p-6 md:pt-0">
            {chapterIndex > 0 && (
              <Button
                type="button"
                variant="outline"
                aria-disabled={submitting}
                className={PENDING_CLASS}
                onClick={() => showChapter(chapterIndex - 1)}
              >
                Back
              </Button>
            )}
            <Button
              type="submit"
              aria-disabled={submitting}
              className={cn(PENDING_CLASS, 'ml-auto')}
            >
              {isLastChapter ? (submitting ? 'Saving…' : 'Save profile') : 'Next'}
            </Button>
          </CardFooter>
        </Card>
      </form>
      <div className="lg:sticky lg:top-8">
        <PersonaSpecCard state={state} />
      </div>
    </div>
  )
}
