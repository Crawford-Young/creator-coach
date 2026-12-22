'use server'

// A Server Actions module whose default export is an arrow. server-good.tsx
// imports it.
// eslint-disable-next-line import/no-anonymous-default-export -- the anonymous arrow is the case under test
export default async (value: string): Promise<void> => {
  await Promise.resolve(value)
}
