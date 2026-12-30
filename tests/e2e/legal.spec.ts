import { test, expect } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'

// First navigation pays the dev-mode compile of the route.
const FILE_TIMEOUT_MS = 60_000
const OK_STATUS = 200
const PHONE = { width: 375, height: 812 }
const PAGES = [
  { path: '/privacy', title: 'Privacy', other: 'Terms' },
  { path: '/terms', title: 'Terms', other: 'Privacy' },
] as const

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

for (const { path, title, other } of PAGES) {
  test(`${path} is readable signed out and links on`, async ({ page }) => {
    const response = await page.goto(path)

    expect(response?.status()).toBe(OK_STATUS)
    await expect(page).toHaveURL(path)
    await expect(page).toHaveTitle(`${title} | Creator Coach`)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()

    const legal = page.getByRole('navigation', { name: 'Legal' })
    await expect(legal.getByRole('link', { name: 'Back to Creator Coach' })).toHaveAttribute(
      'href',
      '/',
    )
    await legal.getByRole('link', { name: other }).click()
    await expect(page.getByRole('heading', { level: 1, name: other })).toBeVisible()
  })

  test(`${path} does not scroll sideways on a phone`, async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto(path)

    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(PHONE.width)
  })

  for (const theme of THEMES) {
    test(`${path} has no axe violations in ${theme}`, async ({ page }) => {
      await preferTheme(page, theme)
      await page.goto(path)
      await expectNoAxeViolations(page, theme)
    })
  }
}
