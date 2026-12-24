import type { FieldKey } from './persona-fields'

export function focusField(form: HTMLFormElement | null, key: FieldKey): void {
  form?.querySelector<HTMLElement>(`[name="${key}"]`)?.focus()
}
