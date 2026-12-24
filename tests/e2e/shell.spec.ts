import { test, expect, type BrowserContext } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
import { seedCreator, seedPersona, seedSession, wipe } from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const PHONE = { width: 390, height: 844 }
const MIN_TARGET_PX = 44
const COLLAPSED_WIDTH_PX = 56
// First navigation pays the dev-mode compile of the dashboard module graph.
const FILE_TIMEOUT_MS = 60_000

async function signIn(context: BrowserContext): Promise<void> {
  const { sessionToken, userId } = await seedSession()
  await seedPersona(await seedCreator(userId))
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async ({ context }) => {
  await wipe()
  await signIn(context)
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE })

  test('the page gets the full width and sections move to the bottom', async ({ page }) => {
    await page.goto('/')
    const nav = page.getByRole('navigation', { name: 'Bottom navigation' })
    await expect(nav).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('complementary', { name: 'Main sidebar' })).toBeHidden()

    const main = await page.getByRole('main').boundingBox()
    expect(main?.width).toBe(PHONE.width)
    for (const link of await nav.getByRole('link').all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(MIN_TARGET_PX)
    }

    await nav.getByRole('link', { name: 'Content' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Content' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Content' })).toHaveAttribute('aria-current', 'page')
  })

  for (const theme of THEMES) {
    test(`axe finds nothing in ${theme}`, async ({ page }) => {
      await preferTheme(page, theme)
      await page.goto('/')
      await expect(page.getByRole('navigation', { name: 'Bottom navigation' })).toBeVisible()
      await expectNoAxeViolations(page, theme)
    })
  }
})

test('signing out from the sidebar ends the session', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('navigation', { name: 'Bottom navigation' })).toBeHidden()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(`${BASE_URL}/signin`)

  await page.goto('/')
  await expect(page).toHaveURL(`${BASE_URL}/signin`)
})

test('the page is set in Geist, and reduced motion stops the sidebar sliding', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('body')).toHaveCSS('font-family', /^"?Geist/)
  await expect(page.getByRole('complementary', { name: 'Main sidebar' })).toHaveCSS(
    'transition-duration',
    /^(1e-05|0\.00001)s$/,
  )
})

for (const theme of THEMES) {
  test(`a hovered range never looks like the selected one in ${theme}`, async ({ page }) => {
    await preferTheme(page, theme)
    await page.goto('/')
    const ranges = page.getByRole('navigation', { name: 'Date range' })
    const selected = ranges.locator('[aria-current="page"]')
    const other = ranges.getByRole('link', { name: '7 days' })
    await other.hover()

    const fill = await selected.evaluate((node) => getComputedStyle(node).backgroundColor)
    await expect(other).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(fill).not.toBe('rgba(0, 0, 0, 0)')
  })
}

test('Sign out hovers like the navigation rows beside it', async ({ page }) => {
  await page.goto('/')
  const sidebar = page.getByRole('complementary', { name: 'Main sidebar' })
  const background = (node: Element): string => getComputedStyle(node).backgroundColor

  const row = sidebar.getByRole('link', { name: 'Settings' })
  const atRest = await row.evaluate(background)
  await row.hover()
  await expect(row).not.toHaveCSS('background-color', atRest)
  await expect.poll(() => row.evaluate((node) => node.getAnimations().length)).toBe(0)
  const hovered = await row.evaluate(background)

  const signOut = sidebar.getByRole('button', { name: 'Sign out' })
  await signOut.hover()
  await expect(signOut).toHaveCSS('background-color', hovered)
})

test.describe('on a touch tablet', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true })

  test('every control in the collapsed sidebar is a 44px target', async ({ page }) => {
    await page.goto('/')
    const sidebar = page.getByRole('complementary', { name: 'Main sidebar' })
    await sidebar.getByRole('button', { name: 'Collapse sidebar' }).tap()
    await expect(sidebar.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()

    const controls = [
      ...(await sidebar.getByRole('navigation').getByRole('link').all()),
      ...(await sidebar.getByRole('button').all()),
    ]
    for (const control of controls) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(MIN_TARGET_PX)
    }

    // The two boxes are read one after the other, so the slide has to be over.
    await expect(sidebar).toHaveCSS('width', `${COLLAPSED_WIDTH_PX}px`)
    const row = await sidebar.getByRole('button', { name: 'Sign out' }).boundingBox()
    const toggle = await sidebar.getByRole('button', { name: 'Toggle theme' }).boundingBox()
    expect({ x: toggle?.x, width: toggle?.width }).toEqual({ x: row?.x, width: row?.width })
  })
})
