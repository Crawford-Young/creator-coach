import NextAuth, { type NextAuthConfig, type Session } from 'next-auth'
import Twitch from 'next-auth/providers/twitch'
import type { Adapter } from 'next-auth/adapters'
import { MongoDBAdapter } from '@auth/mongodb-adapter'
import { getClient } from '@/db'
import { env } from '@/env'
import { showRefusal, signInAdapter } from '@/lib/auth-adapter'
import { logAuthError, logStepFailure } from '@/lib/auth-log'
import { provisionCreator } from '@/lib/provision'
import { lookUpSession } from '@/lib/session-lookup'
import { syncTwitchAccount } from '@/lib/connections/twitch-sync'
import { RAID_SCOPES } from '@/lib/raids/scopes'

export const authConfig: NextAuthConfig = {
  adapter: signInAdapter(
    MongoDBAdapter(getClient, { databaseName: env.MONGODB_DB }) as Required<Adapter>,
  ),
  providers: [
    Twitch({
      clientId: env.AUTH_TWITCH_ID,
      clientSecret: env.AUTH_TWITCH_SECRET,
      authorization: {
        params: {
          // openid is required: the provider is OIDC, and overriding `scope`
          // replaces (not extends) the default `openid user:read:email` set —
          // without it Twitch omits id_token and the callback route 500s.
          scope: [
            'openid',
            'user:read:email',
            'channel:read:subscriptions',
            'moderator:read:followers',
            ...RAID_SCOPES,
          ].join(' '),
        },
      },
    }),
  ],
  session: {
    strategy: 'database',
  },
  // Every failure ends on /signin with an `error` code, never on Auth.js's own pages.
  pages: { signIn: '/signin', error: '/signin' },
  logger: {
    error: (error) => {
      showRefusal(error)
      logAuthError(error)
    },
  },
  events: {
    // The session already exists here, and Auth.js swallows what an event
    // throws: each failure is logged and the person stays signed in.
    signIn: async ({ user, account }) => {
      if (!user.id) return
      try {
        await provisionCreator(user.id, user.name ?? '')
      } catch (error) {
        // The sync has no creator to attach the account to.
        logStepFailure('provision-creator', error)
        return
      }
      try {
        await syncTwitchAccount(user.id, user.name ?? '', account)
      } catch (error) {
        logStepFailure('sync-twitch-account', error)
      }
    },
  },
}

const nextAuth = NextAuth(authConfig)

export const { handlers, signIn, signOut } = nextAuth

/** The session, or null when there is none. Throws when it could not be looked up. */
export function auth(): Promise<Session | null> {
  return lookUpSession(() => nextAuth.auth())
}
