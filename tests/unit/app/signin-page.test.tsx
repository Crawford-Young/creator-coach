import { render, screen } from '@testing-library/react'
import { axe } from 'jest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SigninPage from '@/app/signin/page'
import { auth } from '@/lib/auth'

vi.mock('next-auth/react', () => ({
  getCsrfToken: vi.fn(),
  getProviders: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))

const mockAuth = vi.mocked(auth as unknown as () => Promise<unknown>)

const EMAIL = 'aria@example.test'
const signedInAs = (name: string | null): void => {
  mockAuth.mockResolvedValue({ user: { id: 'u1', name, email: EMAIL } })
}

beforeEach(() => {
  mockAuth.mockReset().mockResolvedValue(null)
})

async function openPage(params: Record<string, string | string[]> = {}): Promise<Element> {
  const page = await SigninPage({ searchParams: Promise.resolve(params) })
  return render(page).container
}

describe('/signin', () => {
  it('shows no alert without an error', async () => {
    await openPage()

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['OAuthCallbackError', /twitch did not finish/i],
    [
      'OAuthAccountNotLinked',
      /^That Twitch account, or its email address, belongs to another account here\. Use the Twitch account you signed in with first\. If your first sign-in never finished, try again in a few minutes\.$/,
    ],
    [
      'AccountNotLinked',
      /^This Twitch account can't open this account\. Sign in with the one you started with\.$/,
    ],
    ['Configuration', /on our side/i],
  ])('says what happened and what to do for %s', async (error, sentence) => {
    await openPage({ error })

    expect(screen.getByRole('alert')).toHaveTextContent(sentence)
    expect(screen.getByRole('button', { name: /continue with twitch/i })).toBeInTheDocument()
  })

  it.each([
    ['an unknown code', '<b>call 555</b>'],
    ['an object key', 'constructor'],
    ['an empty code', ''],
    ['a repeated code', ['Configuration', 'call 555']],
  ])('shows the general sentence, never the value, for %s', async (_label, error) => {
    await openPage({ error })

    expect(screen.getByRole('alert')).toHaveTextContent(/^Sign-in did not finish\. Try again\.$/)
  })

  it.each(['dark', 'light'])('has no accessibility violations in %s', async (theme) => {
    document.documentElement.className = theme

    const results = await axe(await openPage({ error: 'Configuration' }))

    expect(results.violations).toEqual([])
  })
})

describe('/signin for someone signed in', () => {
  const WHAT_TO_DO =
    'Sign out first to use another Twitch account. To reconnect your own, switch to it on twitch.tv.'
  const twitchButton = (): HTMLElement | null =>
    screen.queryByRole('button', { name: /continue with twitch/i })

  it('says who is signed in and offers Continue and Sign out instead of Twitch', async () => {
    signedInAs('Aria')

    const page = await openPage()

    expect(page).toHaveTextContent('You are signed in as Aria')
    expect(page).not.toHaveTextContent(EMAIL)
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    expect(twitchButton()).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it.each(['AccountNotLinked', 'OAuthAccountNotLinked'])(
    'says once who is signed in and what to do after %s',
    async (error) => {
      signedInAs('Aria')

      const page = await openPage({ error })

      expect(screen.getByRole('alert')).toHaveTextContent(`You're signed in as Aria. ${WHAT_TO_DO}`)
      expect(page).not.toHaveTextContent('You are signed in as')
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
      expect(twitchButton()).toBeNull()
    },
  )

  it('says nothing changed after a stop on Twitch', async () => {
    signedInAs('Aria')

    const page = await openPage({ error: 'OAuthCallbackError' })

    expect(screen.getByRole('alert')).toHaveTextContent(
      /^Twitch did not finish that, so nothing changed\. You are still signed in\.$/,
    )
    expect(page).toHaveTextContent('You are signed in as Aria')
    expect(screen.getByRole('link', { name: 'Continue' })).toBeInTheDocument()
    expect(twitchButton()).toBeNull()
  })

  it.each(['MissingCSRF', 'Configuration'])(
    'says who is still signed in and to try again after %s',
    async (error) => {
      signedInAs('Aria')

      const page = await openPage({ error })

      expect(screen.getByRole('alert')).toHaveTextContent(
        /^That did not work, and you are still signed in\. Try again\.$/,
      )
      expect(page).toHaveTextContent('You are signed in as Aria')
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
      expect(twitchButton()).toBeNull()
    },
  )

  it.each([['<b>call 555</b>'], ['constructor'], [''], [['AccountNotLinked', 'call 555']]])(
    'shows who is signed in and no error for %s',
    async (error) => {
      signedInAs('Aria')

      const page = await openPage({ error })

      expect(screen.queryByRole('alert')).toBeNull()
      expect(page).toHaveTextContent('You are signed in as Aria')
    },
  )

  it.each([null, '', '  '])('never falls back to the email for the name %j', async (name) => {
    signedInAs(name)

    const plain = await openPage()
    expect(screen.getByText('You are signed in.')).toBeInTheDocument()
    expect(plain).not.toHaveTextContent(EMAIL)

    const refused = await openPage({ error: 'AccountNotLinked' })
    expect(refused).toHaveTextContent(`You're signed in. ${WHAT_TO_DO}`)
  })

  it.each(['dark', 'light'])('has no accessibility violations in %s', async (theme) => {
    document.documentElement.className = theme
    signedInAs('Aria')

    const results = await axe(await openPage({ error: 'AccountNotLinked' }))

    expect(results.violations).toEqual([])
  })
})
