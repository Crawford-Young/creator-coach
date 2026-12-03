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
