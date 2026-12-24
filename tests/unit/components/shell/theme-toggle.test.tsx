import { ThemeProvider } from 'next-themes'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeToggle } from '@/components/shell/theme-toggle'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('class')
})

describe('ThemeToggle', () => {
  it('switches the page from dark to light and back', async () => {
    const user = userEvent.setup()
    render(
      <ThemeProvider attribute="class" defaultTheme="dark">
        <ThemeToggle />
      </ThemeProvider>,
    )
    const root = document.documentElement
    const toggle = screen.getByRole('button', { name: 'Toggle theme' })
    expect(root).toHaveClass('dark')

    await user.click(toggle)
    expect(root).toHaveClass('light')
    expect(localStorage.getItem('theme')).toBe('light')

    await user.click(toggle)
    expect(root).toHaveClass('dark')
  })
})
