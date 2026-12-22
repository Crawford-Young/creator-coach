'use client'

import {
  FormControl,
  FormDescription,
  FormField,
  FormLabel,
  FormMessage,
  Input,
  Textarea,
} from '@/lib/ui'
import { cn } from '@/lib/utils'
import { TimezoneSelect } from './timezone-select'
import { WILDCARD_MAX, WILDCARD_MIN, type FieldDef, type FieldKey } from './persona-fields'

const LINES_ROWS = 3

interface PersonaFieldProps {
  readonly field: FieldDef
  readonly idPrefix: string
  readonly value: string
  readonly error?: string
  readonly onChange: (key: FieldKey, value: string) => void
}

export function PersonaField({
  field,
  idPrefix,
  value,
  error,
  onChange,
}: PersonaFieldProps): React.JSX.Element {
  const hintId = `${idPrefix}-${field.key}-hint`
  const errorId = `${idPrefix}-${field.key}-error`
  const describedBy = [error && errorId, field.hint && hintId].filter(Boolean).join(' ')
  const control = {
    name: field.key,
    value,
    'aria-required': field.required,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy || undefined,
  }

  return (
    <FormField className={cn(field.type === 'lines' && 'sm:col-span-2')}>
      <FormLabel className="block">
        {field.label}
        {!field.required && <span className="font-normal text-muted-foreground"> (optional)</span>}
      </FormLabel>
      <FormControl>
        {field.type === 'timezone' ? (
          <TimezoneSelect {...control} onValueChange={(zone) => onChange(field.key, zone)} />
        ) : field.type === 'lines' ? (
          <Textarea
            {...control}
            rows={LINES_ROWS}
            onChange={(event) => onChange(field.key, event.target.value)}
          />
        ) : (
          <Input
            {...control}
            {...(field.type === 'number' && {
              type: 'number',
              min: WILDCARD_MIN,
              max: WILDCARD_MAX,
              className: 'font-mono tabular-nums',
            })}
            autoComplete="off"
            onChange={(event) => onChange(field.key, event.target.value)}
          />
        )}
      </FormControl>
      <FormMessage id={errorId}>{error}</FormMessage>
      <FormDescription id={hintId} className="text-xs">
        {field.hint}
      </FormDescription>
    </FormField>
  )
}
