import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

export const THEMES = ['dark', 'light'] as const
export type Theme = (typeof THEMES)[number]

/** Seeds next-themes' storage key; call before the navigation under test. */
export async function preferTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme)
}

// A colour read mid-transition is neither theme's colour. Infinite animations
// (spinners, pulses) never finish, so they are not waited for.
async function settleTransitions(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const finite = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
    await Promise.allSettled(finite.map((animation) => animation.finished))
  })
}

/** Axe sweep of the whole page, only once `theme` is applied and at rest. */
export async function expectNoAxeViolations(page: Page, theme: Theme): Promise<void> {
  await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
  await settleTransitions(page)

  const results = await new AxeBuilder({ page }).analyze()
  // failureSummary carries the colours and ratio of a contrast failure.
  const violations = results.violations.map((violation) => ({
    rule: violation.id,
    nodes: violation.nodes.map((node) => `${node.target.join(' ')}: ${node.failureSummary}`),
  }))
  expect(violations).toEqual([])
}
