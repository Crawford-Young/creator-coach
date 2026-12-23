import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
import {
  findYouTubeAccount,
  seedChannelDays,
  seedCreator,
  seedPersona,
  seedPlatformAccount,
  seedSession,
  wipe,
} from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const START_ROUTE = '**/api/connections/google/start'
const SEEDED_DAYS = 10
// First navigation pays the dev-mode compile of the dashboard and both route handlers.
const FILE_TIMEOUT_MS = 60_000

/** Signed in with Twitch, which has numbers, and no YouTube channel connected yet. */
async function seedTwitchCreator(context: BrowserContext): Promise<string> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await seedPlatformAccount(creatorId, 'twitch', 'e2e_twitch')
  await seedChannelDays(creatorId, 'twitch', SEEDED_DAYS, (day) => ({ followers: 1000 + day }))
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
  return creatorId
}

/**
 * Plays Google's consent page: takes our redirect to Google and sends the browser straight
 * back with `code`. It answers the start route rather than Google's address, because
 * Playwright doesn't route a request that follows a redirect.
 */
async function answerConsent(page: Page, code: string): Promise<void> {
  await page.route(START_ROUTE, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 })
    const consent = new URL(response.headers().location)
    expect(consent.host).toBe('accounts.google.com')
    const callback = new URL(consent.searchParams.get('redirect_uri') ?? '')
    callback.searchParams.set('code', code)
    callback.searchParams.set('state', consent.searchParams.get('state') ?? '')
    await route.fulfill({ response, headers: { ...response.headers(), location: callback.href } })
  })
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('connects a YouTube channel for the first time and brings in its history', async ({
  page,
  context,
}) => {
  const creatorId = await seedTwitchCreator(context)
  await answerConsent(page, 'granted')

  await page.goto('/')
  await page.getByRole('link', { name: 'Connect YouTube' }).click()

  const platforms = page.getByRole('region', { name: 'Platforms' })
  await expect(platforms.getByRole('heading', { name: 'YouTube', exact: true })).toBeVisible()
  await expect(page).toHaveURL(`${BASE_URL}/`)
  await expect(page.getByRole('link', { name: 'Connect YouTube' })).toHaveCount(0)

  const account = await findYouTubeAccount(creatorId)
  expect(account).toMatchObject({
    externalId: 'e2e-channel',
    handle: 'E2E YouTube',
    status: 'active',
  })
  expect(account?.accessToken).not.toContain('e2e-google')
  expect(account?.refreshToken).not.toContain('e2e-google')

  await expect(async () => {
    await page.reload()
    await expect(platforms.getByText('Watch time')).toBeVisible()
  }).toPass()
})

test('says what to do when Google access was refused, and offers another try', async ({
  page,
  context,
}) => {
  const creatorId = await seedTwitchCreator(context)
  await answerConsent(page, 'refused')

  await page.goto('/')
  await page.getByRole('link', { name: 'Connect YouTube' }).click()

  await expect(page.getByRole('main').getByRole('alert')).toContainText("YouTube didn't connect.")
  expect(await findYouTubeAccount(creatorId)).toBeNull()

  await page.unroute(START_ROUTE)
  await answerConsent(page, 'granted')
  await page.getByRole('link', { name: 'Connect YouTube' }).click()
  await expect(page.getByRole('heading', { name: 'YouTube', exact: true })).toBeVisible()
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
})

for (const theme of THEMES) {
  test(`axe: the connect card and a failed try have zero violations in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedTwitchCreator(context)
    await preferTheme(page, theme)

    await page.goto('/?googleLinkError=1')
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Connect YouTube' })).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}
