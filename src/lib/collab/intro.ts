// Pure: no env, database or driver import, so client code may import it.

/** The intro to copy when there is no draft in your own voice. */
export function plainIntro(displayName: string, sharedCategories: readonly string[]): string {
  const [shared] = sharedCategories
  const reason =
    shared === undefined
      ? 'I think our communities would get along.'
      : `We both stream ${shared}, and I think our communities would get along.`
  return `Hi ${displayName}! ${reason} Would you be up for a collab sometime?`
}
