// A banner-less module whose Server Actions carry the directive in their own
// body: Next's documented app/lib/actions.ts shape. The directive marks one
// function, not the module, so draftPreview below is an ordinary server
// function. server-good.tsx imports the actions; server-action-bad.tsx imports
// draftPreview.

export async function createPost(formData: FormData): Promise<void> {
  'use server'
  await Promise.resolve(formData)
}

export async function pickPost(value: string): Promise<void> {
  'use server'
  await Promise.resolve(value)
}

export async function draftPreview(value: string): Promise<void> {
  await Promise.resolve(value)
}
