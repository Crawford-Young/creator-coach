import { auth } from '@/lib/auth'
import { collections, toCreator, type Creator } from '@/db'
import { provisionCreator } from '@/lib/provision'

export class UnauthorizedError extends Error {
  constructor() {
    super('Not authenticated')
    this.name = 'UnauthorizedError'
  }
}

export async function requireCreator(): Promise<Creator> {
  const session = await auth()
  if (!session?.user?.id) throw new UnauthorizedError()
  const doc = await collections().creators.findOne({ userId: session.user.id })
  if (doc) return toCreator(doc)
  // Sign-in makes the creator, but Auth.js keeps the session when that fails.
  return provisionCreator(session.user.id, session.user.name ?? '')
}
