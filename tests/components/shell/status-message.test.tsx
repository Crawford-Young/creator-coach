import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import Link from 'next/link'
import { axe } from 'jest-axe'
import { StatusMessage } from '@/components/shell/status-message'

function renderMessage(digest?: string): HTMLElement {
  return render(
    <main>
      <StatusMessage
        icon={<svg data-testid="icon" />}
        title="Page not found"
        detail="Nothing is published at this address."
        action={<Link href="/">Back to home</Link>}
        digest={digest}
      />
    </main>,
  ).container
}

describe('StatusMessage', () => {
  it('names the page with its headline and offers the action', () => {
    renderMessage()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page not found')
    expect(screen.getByText('Nothing is published at this address.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/')
  })

  it('hides the icon from assistive technology', () => {
    renderMessage()

    expect(screen.getByTestId('icon').closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('shows the digest only when there is one', () => {
    const { container, rerender } = render(
      <StatusMessage icon={null} title="t" detail="d" action={null} digest="1234567890" />,
    )
    expect(screen.getByText(/^Error ID/)).toHaveTextContent('Error ID 1234567890')

    rerender(<StatusMessage icon={null} title="t" detail="d" action={null} />)
    expect(container.querySelector('code')).toBeNull()
  })

  it('has no axe violations', async () => {
    const results = await axe(renderMessage('1234567890'))

    expect(results.violations.map((violation) => violation.id)).toEqual([])
  })
})
