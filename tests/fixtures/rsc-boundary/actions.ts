'use server'

// A Server Actions module: the top-level directive makes every export a server
// reference, which Flight serializes as an id — legal to hand to a client
// component or a form. server-good.tsx imports these.

export async function saveDraft(formData: FormData): Promise<void> {
  await Promise.resolve(formData)
}

export async function saveDraftFor(id: string, formData: FormData): Promise<void> {
  await Promise.resolve([id, formData])
}

export async function selectItem(value: string): Promise<void> {
  await Promise.resolve(value)
}

export async function selectWith(
  options: { readonly pick?: (value: string) => void; readonly id: string },
  value: string,
): Promise<void> {
  await Promise.resolve([options, value])
}

export async function selectThen(
  next: (value: string) => void | Promise<void>,
  value: string,
): Promise<void> {
  await Promise.resolve([next, value])
}

// Types are erased, so a Server Actions module may export them. A property of
// one holds whatever the caller put there, not a Server Action.
export interface SelectHandlers {
  readonly onSelect: (value: string) => void
}
