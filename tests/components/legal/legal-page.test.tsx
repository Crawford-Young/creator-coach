import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { axe } from 'jest-axe'
import { LegalPage, LegalSection } from '@/components/legal/legal-page'

function renderPage(current: 'privacy' | 'terms'): HTMLElement {
  return render(
    <LegalPage current={current}>
      <LegalSection title="Signing in">
        <p>Body text.</p>
      </LegalSection>
    </LegalPage>,
  ).container
}

describe('LegalPage', () => {
  it.each([
    ['privacy', 'Privacy', 'Terms', '/terms'],
    ['terms', 'Terms', 'Privacy', '/privacy'],
  ] as const)('titles %s and links to the other page', (current, title, other, otherHref) => {
    renderPage(current)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title)
    const footer = within(screen.getByRole('navigation', { name: 'Legal' }))
    expect(footer.getByRole('link', { name: other })).toHaveAttribute('href', otherHref)
    expect(footer.queryByRole('link', { name: title })).toBeNull()
    // One link that is true signed in or out: the home page sends each where they belong.
    expect(footer.getByRole('link', { name: 'Back to Creator Coach' })).toHaveAttribute('href', '/')
    expect(footer.queryByRole('link', { name: 'Sign in' })).toBeNull()
  })

  it('links the brand mark home under an accessible name', () => {
    renderPage('privacy')

    expect(screen.getByRole('link', { name: 'Creator Coach home' })).toHaveAttribute('href', '/')
  })

  it('labels each section with its heading', () => {
    renderPage('privacy')

    const section = screen.getByRole('region', { name: 'Signing in' })
    expect(within(section).getByRole('heading', { level: 2 })).toHaveTextContent('Signing in')
    expect(section).toHaveTextContent('Body text.')
  })

  it('has no axe violations', async () => {
    const results = await axe(renderPage('terms'))

    expect(results.violations.map((violation) => violation.id)).toEqual([])
  })
})
