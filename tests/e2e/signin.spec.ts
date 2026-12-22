import { expect, test } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'

// Never leaves for Twitch: requests to our own Auth.js routes are cut off instead.
const START_FAILED = /could not start the sign-in/i

test('a failed sign-in ends on /signin, not on an Auth.js page or in a loop', async ({ page }) => {
  await page.goto('/api/auth/error?error=Configuration')

  await expect(page).toHaveURL(/\/signin\?error=Configuration$/)
  await expect(page.getByText(/failed on our side/i)).toBeVisible()
})

for (const theme of THEMES) {
  test(`axe: failed sign-in states have zero violations in the ${theme} theme`, async ({
    page,
  }) => {
    await preferTheme(page, theme)
    await page.route('**/api/auth/**', (route) => route.abort())
    await page.goto('/signin?error=OAuthCallbackError')
    await expect(page.getByText(/twitch did not finish/i)).toBeVisible()

    await page.getByRole('button', { name: 'Continue with Twitch' }).click()

    await expect(page.getByText(START_FAILED)).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}
