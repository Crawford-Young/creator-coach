import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'jest-axe'
import { ErrorMessage } from '@/components/shell/error-message'

const SECRET = 'connect ECONNREFUSED mongodb://internal'

describe('ErrorMessage', () => {
  it('retries when asked', async () => {
    const retry = vi.fn()
    render(<ErrorMessage error={new Error(SECRET)} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(retry).toHaveBeenCalledOnce()
  })

  it('says it is trying until the retry settles, and asks once', async () => {
    const attempt = Promise.withResolvers<void>()
    const retry = vi.fn(() => attempt.promise)
    render(<ErrorMessage error={new Error(SECRET)} retry={retry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await userEvent.click(screen.getByRole('button', { name: 'Trying…' }))
    expect(retry).toHaveBeenCalledOnce()

    await act(async () => attempt.resolve())
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('moves focus to the headline and names the tab', () => {
    render(<ErrorMessage error={new Error(SECRET)} retry={vi.fn()} />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(document.title).toBe('Something went wrong | Creator Coach')
  })

  it('shows the digest and never the message', () => {
    const { container } = render(
      <ErrorMessage
        error={Object.assign(new Error(SECRET), { digest: '1234567890' })}
        retry={vi.fn()}
      />,
    )

    expect(screen.getByText('1234567890')).toBeInTheDocument()
    expect(container).not.toHaveTextContent(SECRET)
  })

  // Next passes on whatever was thrown, which need not be an Error.
  it.each([
    ['a string', SECRET],
    ['null', null],
    ['undefined', undefined],
    ['an error without a digest', new Error(SECRET)],
    ['a digest that is not text', { digest: 42 }],
  ])('shows no digest for %s', (_label, error) => {
    const { container } = render(<ErrorMessage error={error} retry={vi.fn()} />)

    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(container.querySelector('code')).toBeNull()
    expect(container).not.toHaveTextContent(SECRET)
  })

  it('has no axe violations', async () => {
    const { container } = render(
      <main>
        <ErrorMessage error={new Error(SECRET)} retry={vi.fn()} />
      </main>,
    )
    const results = await axe(container)

    expect(results.violations.map((violation) => violation.id)).toEqual([])
  })
})
