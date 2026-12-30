// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Collection, MongoServerSelectionError, ObjectId } from 'mongodb'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SigninPage from '@/app/signin/page'
import { collections, getDb } from '@/db'
import { logger } from '@/lib/logger'
import { Browser, fakeTwitch, type FakePerson } from '../../helpers/fake-twitch'

// The real Auth.js handler, auth(), adapter and database; only Twitch is fake,
// and the request headers are the cookies of one test browser.
const request = vi.hoisted(() => ({ cookie: '' }))
vi.mock('next/headers', () => ({
  headers: () =>
    Promise.resolve(
      new Headers({
        cookie: request.cookie,
        host: 'localhost:3000',
        // Next sets it; without it Auth.js looks for the https cookie name.
        'x-forwarded-proto': 'http',
      }),
    ),
}))

function newPerson(name: string): FakePerson {
  const id = randomUUID()
  return { id, email: `${id}@example.test`, name }
}

async function signinPageFor(browser: Browser, error?: string): Promise<string> {
  request.cookie = browser.cookieHeader()
  const searchParams = Promise.resolve(error === undefined ? {} : { error })
  return renderToStaticMarkup(await SigninPage({ searchParams }))
}

beforeEach(() => {
  vi.spyOn(logger, 'error')
})
afterEach(() => vi.restoreAllMocks())

describe('/signin with a real session', () => {
  it('names the person signed in, and not their email', async () => {
    const aria = newPerson('Aria')
    fakeTwitch(aria)
    const browser = new Browser()
    await browser.signIn()

    const page = await signinPageFor(browser)

    expect(page).toContain('You are signed in as Aria')
    expect(page).toContain('Sign out')
    expect(page).not.toContain(aria.email)
  })

  it('fails, instead of showing the signed-out page, when the session cannot be read', async () => {
    fakeTwitch(newPerson('Aria'))
    const browser = new Browser()
    await browser.signIn()
    const real = Collection.prototype.findOne as (...args: unknown[]) => unknown
    vi.spyOn(Collection.prototype, 'findOne').mockImplementation(function (
      this: Collection,
      ...args: unknown[]
    ) {
      if (this.collectionName !== 'sessions') return real.apply(this, args) as never
      throw new MongoServerSelectionError('no server', {} as never)
    })

    await expect(signinPageFor(browser, 'Configuration')).rejects.toThrow(
      'The session could not be looked up',
    )
    // Without a cookie there is nothing to look up, so a failed sign-in still says so.
    const page = await signinPageFor(new Browser(), 'Configuration')
    expect(page).toContain('Continue with Twitch')
    expect(page).toContain('Sign-in failed on our side')
  })
})

describe('signing out', () => {
  it('removes the session, and another Twitch account then gets its own account', async () => {
    const aria = newPerson('Aria')
    const bram = newPerson('Bram')
    fakeTwitch(aria)
    const browser = new Browser()
    await browser.signIn()
    const ariaId = await browser.userId()
    const before = browser.copy()

    expect(await browser.signOut()).toBe('/signin')

    const sessions = getDb().collection('sessions')
    expect(await sessions.countDocuments({ userId: new ObjectId(ariaId) })).toBe(0)
    expect(await before.session()).toBeNull()
    expect(await signinPageFor(before)).toContain('Continue with Twitch')

    fakeTwitch(bram)
    expect(await browser.signIn()).toBe('/')
    const bramId = await browser.userId()
    expect(bramId).toBeDefined()
    expect(bramId).not.toBe(ariaId)
    const creator = await collections().creators.findOne({ userId: bramId })
    expect(creator?.displayName).toBe('Bram')
  })
})
