'use client'

import { PersonaField } from './persona-field'
import type { ChapterDef, FieldErrors, FieldKey, PersonaFormState } from './persona-fields'

interface PersonaSectionsProps {
  readonly chapter: ChapterDef
  readonly idPrefix: string
  readonly state: PersonaFormState
  readonly errors: FieldErrors
  readonly onChange: (key: FieldKey, value: string) => void
}

/** One chapter's questions, the same in onboarding and in settings. */
export function PersonaSections({
  chapter,
  idPrefix,
  state,
  errors,
  onChange,
}: PersonaSectionsProps): React.JSX.Element {
  return (
    <div className="space-y-8">
      {chapter.sections.map((section) => (
        <fieldset key={section.title} className="space-y-4">
          <legend className="text-sm font-medium text-muted-foreground">{section.title}</legend>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {section.fields.map((field) => (
              <PersonaField
                key={field.key}
                field={field}
                idPrefix={idPrefix}
                value={state[field.key]}
                error={errors[field.key]}
                onChange={onChange}
              />
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  )
}
