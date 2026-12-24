import { expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { AuthBackdrop } from '@/components/shell/auth-backdrop'

it('is hidden from assistive technology and never takes a click', () => {
  const { container } = render(<AuthBackdrop />)

  expect(container.firstChild).toHaveAttribute('aria-hidden', 'true')
  expect(container.firstChild).toHaveClass('pointer-events-none')
})
