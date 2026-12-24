import { generateKeyPairSync, sign } from 'node:crypto'
import { http, HttpResponse } from 'msw'
import { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { env } from '@/env'
import { handlers } from '@/lib/auth'
import { server } from '../mocks/server'

const ORIGIN = 'http://localhost:3000'
const ISSUER = 'https://id.twitch.tv/oauth2'
const ONE_HOUR_S = 3600
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })

export interface FakePerson {
  readonly id: string
  /** Twitch leaves the claim out for an account without one. */
  readonly email?: string
  readonly name: string
}

export interface FakeTokens {
  readonly access: string
  readonly refresh: string
  readonly id: string
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function idToken(person: FakePerson): string {
  const now = Math.floor(Date.now() / 1000)
  const body = [
    base64url({ alg: 'RS256', kid: 'k1' }),
    base64url({
      iss: ISSUER,
      aud: env.AUTH_TWITCH_ID,
      sub: person.id,
      iat: now,
      exp: now + ONE_HOUR_S,
      email: person.email,
      preferred_username: person.name,
      picture: null,
    }),
  ].join('.')
  const signature = sign('sha256', Buffer.from(body), privateKey).toString('base64url')
  return `${body}.${signature}`
}

/** Answers Twitch's OIDC endpoints as `person`; returns the tokens it hands out. */
export function fakeTwitch(person: FakePerson): FakeTokens {
  const tokens = {
    access: `access-${person.id}`,
    refresh: `refresh-${person.id}`,
    id: idToken(person),
  }
  server.use(
    http.get(`${ISSUER}/.well-known/openid-configuration`, () =>
      HttpResponse.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/keys`,
        userinfo_endpoint: `${ISSUER}/userinfo`,
        response_types_supported: ['code'],
        id_token_signing_alg_values_supported: ['RS256'],
      }),
    ),
    http.post(`${ISSUER}/token`, () =>
      HttpResponse.json({
        access_token: tokens.access,
        refresh_token: tokens.refresh,
        id_token: tokens.id,
        token_type: 'bearer',
        expires_in: ONE_HOUR_S,
        scope: ['openid', 'user:read:email'],
      }),
    ),
  )
  return tokens
}

/** One browser: keeps cookies between requests to the real Auth.js handler. */
export class Browser {
  private readonly cookies = new Map<string, string>()

  private async send(path: string, form?: Record<string, string>): Promise<Response> {
    const request = new NextRequest(`${ORIGIN}${path}`, {
      method: form ? 'POST' : 'GET',
      headers: { cookie: this.cookieHeader() },
      ...(form && { body: new URLSearchParams(form) }),
    })
    const response = await (form ? handlers.POST(request) : handlers.GET(request))
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';')
      const at = pair.indexOf('=')
      if (at === pair.length - 1) this.cookies.delete(pair.slice(0, at))
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1))
    }
    return response
  }

  /** Runs the flow as a person clicking through would; returns where it ends. */
  async signIn(twitchAnswer: Record<string, string> = { code: 'code-1' }): Promise<string> {
    const { csrfToken } = (await (await this.send('/api/auth/csrf')).json()) as {
      csrfToken: string
    }
    const start = await this.send('/api/auth/signin/twitch', { csrfToken, callbackUrl: '/' })
    const target = new URL(start.headers.get('location') ?? '')
    if (target.origin !== new URL(ISSUER).origin) return target.pathname + target.search
    const state = target.searchParams.get('state')
    const query = new URLSearchParams({ ...twitchAnswer, ...(state && { state }) })
    const end = await this.send(`/api/auth/callback/twitch?${query}`)
    const landed = new URL(end.headers.get('location') ?? '')
    return landed.pathname + landed.search
  }

  /** Signs out as the button does; returns where Auth.js sends the browser. */
  async signOut(): Promise<string> {
    const { csrfToken } = (await (await this.send('/api/auth/csrf')).json()) as {
      csrfToken: string
    }
    const end = await this.send('/api/auth/signout', { csrfToken, callbackUrl: '/signin' })
    const landed = new URL(end.headers.get('location') ?? '')
    return landed.pathname + landed.search
  }

  /** The `cookie` header this browser would send now. */
  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  /** A second browser holding a copy of this one's cookies. */
  copy(): Browser {
    const browser = new Browser()
    for (const [name, value] of this.cookies) browser.cookies.set(name, value)
    return browser
  }

  /** What Auth.js says about this browser's session: null when signed out. */
  async session(): Promise<unknown> {
    return (await this.send('/api/auth/session')).json()
  }

  /** The user id behind this browser's session cookie. */
  async userId(): Promise<string | undefined> {
    const sessionToken = this.cookies.get('authjs.session-token')
    const session = await getDb().collection('sessions').findOne({ sessionToken })
    return session?.userId?.toString()
  }
}
