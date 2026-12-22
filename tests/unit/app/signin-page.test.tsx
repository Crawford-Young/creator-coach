import { render, screen } from '@testing-library/react'
import { axe } from 'jest-axe'
import { describe, expect, it, vi } from 'vitest'
import SigninPage from '@/app/signin/page'

vi.mock('next-auth/react', () => ({ getProviders: vi.fn(), signIn: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn().mockResolvedValue(null) }))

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
