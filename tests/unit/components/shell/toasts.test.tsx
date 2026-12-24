import { ThemeProvider } from 'next-themes'
import { toast } from 'sonner'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { Toasts } from '@/components/shell/toasts'

beforeEach(() => {
  localStorage.clear()
})

describe('Toasts', () => {
  it.each(['dark', 'light'] as const)('shows a toast in the %s theme', async (theme) => {
    render(
      <ThemeProvider attribute="class" defaultTheme={theme}>
        <Toasts />
      </ThemeProvider>,
    )

    act(() => {
      toast.error(`Saved in ${theme}`)
    })

    const message = await screen.findByText(`Saved in ${theme}`)
    expect(message.closest('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', theme)
  })
})
