// A banner-less module: its async functions are ordinary server functions, not
// Server Actions, so passing one to a client component fails Flight.

export async function refresh(value: string): Promise<void> {
  await Promise.resolve(value)
}
