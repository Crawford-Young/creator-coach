import { test, expect } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
import { seedCreator, seedPersona, seedPlatformAccount, seedSession, wipe } from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const PHONE = { width: 390, height: 844 }
// First navigation pays the dev-mode compile of the page's module graph.
const FILE_TIMEOUT_MS = 60_000

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

let creatorId: string

test.beforeEach(async ({ context }) => {
  await wipe()
  const { sessionToken, userId } = await seedSession()
  creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await seedPlatformAccount(creatorId, 'twitch', 'yak_live')
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
})

test('an edited persona is still there after a reload', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveTitle('Settings | Creator Coach')

  await page.getByLabel('Archetype').fill('The Mentor')
  await page.getByLabel('Timezone').selectOption('America/New_York')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Persona profile saved')).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Archetype')).toHaveValue('The Mentor')
  await expect(page.getByLabel('Timezone')).toHaveValue('America/New_York')
  await expect(page.getByLabel('Anchor name')).toHaveValue('CS2')
})

// The second is a phone on its side: too wide for sonner's phone layout, not for the navigation.
for (const viewport of [PHONE, { width: 667, height: 375 }]) {
  test(`a message leaves the bottom navigation in reach at ${viewport.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await page.goto('/settings')
    await page.getByLabel('Archetype').fill('The Mentor')
    await page.getByRole('button', { name: 'Save profile' }).click()

    const message = page.locator('[data-sonner-toast]', { hasText: 'Persona profile saved' })
    await expect(message).toBeVisible()
    // It slides in from below, so its first position is not its last.
    await expect(message).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
    const nav = await page.getByRole('navigation', { name: 'Bottom navigation' }).boundingBox()
    const box = await message.boundingBox()
    if (!nav || !box) throw new Error('the message or the navigation is not on screen')
    expect(box.y + box.height).toBeLessThanOrEqual(nav.y)
  })
}

test('an older tab never overwrites what a newer one saved', async ({ page, context }) => {
  const older = await context.newPage()
  await older.goto('/settings')
  await expect(older.getByRole('button', { name: 'Save profile' })).toBeEnabled()
  await page.goto('/settings')

  await page.getByLabel('Main draw').fill('saved first')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Persona profile saved')).toBeVisible()

  await older.getByLabel('Rest needs').fill('typed in the older tab')
  await older.getByRole('button', { name: 'Save profile' }).click()
  await expect(
    older.getByText('Your profile was changed after this page was opened.'),
  ).toBeVisible()
  await expect(older.getByLabel('Rest needs')).toHaveValue('typed in the older tab')

  await page.reload()
  await expect(page.getByLabel('Main draw')).toHaveValue('saved first')
  await expect(page.getByLabel('Rest needs')).not.toHaveValue('typed in the older tab')
})

test('an expired link says so without breaking the page', async ({ page }) => {
  // React reports markup the browser had to repair as an uncaught error.
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await seedPlatformAccount(creatorId, 'youtube', 'Yak Clips', 'reauth_required')

  await page.goto('/settings')
  await expect(page.getByText('Access expired')).toBeVisible()
  await page.getByLabel('Archetype').fill('The Mentor')
  await expect(page.getByText('Unsaved changes')).toBeVisible()
  expect(errors).toEqual([])
})

test('a failed YouTube link is reported once, beside the way to retry it', async ({ page }) => {
  await page.goto('/settings?googleLinkError=1')
  await expect(page.getByText('Could not connect YouTube.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Connect YouTube', exact: true })).toBeVisible()
  await expect(page).toHaveURL(`${BASE_URL}/settings`)

  await page.reload()
  await expect(page.getByRole('link', { name: 'Connect YouTube', exact: true })).toBeVisible()
  await expect(page.getByText('Could not connect YouTube.')).toBeHidden()
})

test('a sign-out that fails stays signed in and says so', async ({ page }) => {
  await page.route('**/api/auth/csrf', (route) => route.abort())
  await page.goto('/settings')
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click()

  await expect(
    page.getByText('Could not sign out. Check your connection, then try again.'),
  ).toBeVisible()
  await expect(page).toHaveURL(`${BASE_URL}/settings`)
})

test('the sidebar switches the theme and the choice survives a reload', async ({ page }) => {
  const root = page.locator('html')
  const toggle = page
    .getByRole('complementary', { name: 'Main sidebar' })
    .getByRole('button', { name: 'Toggle theme' })
  await page.goto('/settings')
  await expect(root).toHaveClass(/dark/)
  // The icon is drawn only after hydration; an earlier click does nothing.
  const icon = toggle.locator('svg')

  await expect(icon).toBeVisible()
  await toggle.click()
  await expect(root).toHaveClass(/light/)
  await page.reload()
  await expect(root).toHaveClass(/light/)
  await expect(icon).toBeVisible()
  await toggle.click()
  await expect(root).toHaveClass(/dark/)
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE })

  test('the theme is switched in settings, where there is no sidebar', async ({ page }) => {
    await page.goto('/settings')
    const toggle = page.getByRole('button', { name: 'Toggle theme' })
    await expect(toggle.locator('svg')).toBeVisible()
    await toggle.click()
    await expect(page.locator('html')).toHaveClass(/light/)
  })

  test('settings is one tap away and signs out', async ({ page }) => {
    await page.goto('/')
    await page
      .getByRole('navigation', { name: 'Bottom navigation' })
      .getByRole('link', { name: 'Settings' })
      .click()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(`${BASE_URL}/signin`)
  })
})

for (const theme of THEMES) {
  test(`axe finds nothing in ${theme}`, async ({ page }) => {
    await preferTheme(page, theme)
    await page.goto('/settings?googleLinkError=1')
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}
