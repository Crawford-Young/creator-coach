import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { MongoClient, ObjectId } from 'mongodb'
import { RAID_ERROR_MESSAGE } from '@/lib/raids/messages'
import { RAID_SCOPES } from '@/lib/raids/scopes'
import { raidBody, signMessage } from '../fixtures/eventsub'
import { expectNoAxeViolations, preferTheme, THEMES } from './helpers/axe'
import { seedCreator, seedPersona, seedSession, wipe } from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
// First navigation pays the dev-mode compile of the raids module graph.
const FILE_TIMEOUT_MS = 60_000
const HOUR_MS = 60 * 60 * 1000
const PHONE = { width: 375, height: 812 }
const MIN_TAP_PX = 44
const QUEUED_NOVA = 'Raid to Nova is queued. Twitch shows a 90-second countdown.'

// The first digit of the seeded Twitch id: see helpers/stub-upstreams.mjs.
const SCENARIO = { live: '1', offline: '2', rateLimited: '3', claudeFails: '4', slow: '6' } as const

const client = new MongoClient('mongodb://127.0.0.1:27097')
let accounts = 0

interface SeedOptions {
  readonly scenario?: keyof typeof SCENARIO
  readonly scopes?: readonly string[]
}

/** Returns the Twitch id of a signed-in creator. It is new each time, so no fit sentence is cached for its channels. */
async function seedRaider(
  context: BrowserContext,
  { scenario = 'live', scopes = RAID_SCOPES }: SeedOptions = {},
): Promise<string> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  accounts += 1
  const externalId = `${SCENARIO[scenario]}${Date.now()}${accounts}`
  await client
    .db('creator-coach-e2e')
    .collection('platformAccounts')
    .insertOne({
      _id: new ObjectId(),
      creatorId,
      platform: 'twitch',
      externalId,
      handle: 'e2e_twitch',
      accessToken: `e2e-${externalId}`,
      tokenExpiresAt: new Date(Date.now() + HOUR_MS),
      scopes: [...scopes],
      status: 'active',
      linkedAt: new Date(),
    })
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
  return externalId
}

/**
 * By way of the list's role, which leaves out the hidden copy that a streamed
 * page holds for a moment before it is shown.
 */
function novaSentence(page: Page): Locator {
  return page.getByRole('list', { name: 'Live channels' }).getByText('Nova suits your regulars.')
}

const raidButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Raid ${name}`, exact: true })

async function confirmRaid(page: Page, name: string): Promise<void> {
  await raidButton(page, name).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Queue raid' }).click()
}

/** Keeps every server action waiting until the returned function is called. */
async function holdActions(page: Page): Promise<() => void> {
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(
    (url) => url.pathname === '/raids',
    async (route) => {
      if (route.request().method() === 'POST') await held
      await route.continue()
    },
  )
  return release
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test.afterAll(async () => {
  await client.close()
})

test('lists live channels with their reasons and a sentence each', async ({ page, context }) => {
  await seedRaider(context)

  await page.goto('/raids')

  await expect(page.getByRole('heading', { level: 1, name: 'Raids & collabs' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Raids & collabs' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    "You're live with 40 viewers.",
  )
  await expect(page.getByRole('listitem')).toHaveCount(3)
  const nova = page.getByRole('listitem').first()
  await expect(nova.getByRole('link')).toHaveAttribute('href', 'https://www.twitch.tv/nova_plays')
  await expect(nova.getByText('50 viewers')).toBeVisible()
  await expect(nova.getByText('1.3x your size')).toBeVisible()
  await expect(nova.getByText('Same category')).toBeVisible()
  await expect(nova.getByText('Nova suits your regulars.')).toBeVisible()
  await expect(page.getByText('Mature game')).toBeVisible()
})

test('queues a raid after a confirm, keeps it over a reload, and cancels it', async ({
  page,
  context,
}) => {
  await seedRaider(context)
  await page.goto('/raids')

  await confirmRaid(page, 'Nova')
  await expect(page.getByRole('main').getByRole('status')).toHaveText(QUEUED_NOVA)
  await expect(raidButton(page, 'Orbit')).toBeDisabled()

  await page.reload()
  await expect(page.getByRole('main').getByRole('status')).toHaveText(QUEUED_NOVA)
  await expect(raidButton(page, 'Orbit')).toBeDisabled()

  await page.getByRole('button', { name: 'Cancel raid' }).click()
  await expect(page.getByText('Raid to Nova canceled.')).toBeVisible()
  await expect(raidButton(page, 'Orbit')).toBeEnabled()

  await page.reload()
  await expect(raidButton(page, 'Orbit')).toBeEnabled()
  await expect(page.getByText(QUEUED_NOVA)).toHaveCount(0)
})

test('shows who raided you, once their signed EventSub message arrives', async ({
  page,
  context,
  request,
}) => {
  const externalId = await seedRaider(context)
  const { headers, body } = signMessage(
    raidBody(externalId, { from_broadcaster_user_id: `${externalId}2` }),
  )
  const deliver = async (data: string): Promise<number> =>
    (await request.post('/api/eventsub/twitch', { headers, data: Buffer.from(data) })).status()

  expect(await deliver(body.replace('"viewers":12', '"viewers":99'))).toBe(403)
  expect(await deliver(body)).toBe(204)
  expect(await deliver(body)).toBe(204)

  await page.goto('/raids')
  const orbit = page.getByRole('listitem').filter({ has: raidButton(page, 'Orbit') })
  await expect(orbit.getByText('Raided you less than a day ago (12 viewers)')).toBeVisible()
  await expect(page.getByText(/^Raided you/)).toHaveCount(1)
})

test('says to wait when Twitch limits raid requests', async ({ page, context }) => {
  await seedRaider(context, { scenario: 'rateLimited' })
  await page.goto('/raids')

  await confirmRaid(page, 'Nova')

  await expect(page.getByText(RAID_ERROR_MESSAGE.rate_limited)).toBeVisible()
  await expect(raidButton(page, 'Nova')).toBeEnabled()
})

test('offline, lists followed channels and blocks raids', async ({ page, context }) => {
  await seedRaider(context, { scenario: 'offline' })

  await page.goto('/raids')

  await expect(page.getByRole('main').getByRole('status')).toHaveText('Go live to raid.')
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(raidButton(page, 'Nova')).toBeDisabled()
  await expect(raidButton(page, 'Nova')).toHaveAccessibleDescription('Go live to raid.')
  await expect(page.getByText(/your size/)).toHaveCount(0)
})

test('asks for another sign-in when the raid scopes are missing', async ({ page, context }) => {
  await seedRaider(context, { scopes: [] })
  await page.goto('/raids')

  await expect(page.getByRole('heading', { name: 'Sign in again to turn on raids' })).toBeVisible()

  // Stops before Twitch: only the request that starts the sign-in matters here.
  const signin = page.waitForRequest((request) => request.url().includes('/api/auth/signin/twitch'))
  await page.route('**/api/auth/signin/twitch**', (route) => route.abort())
  await page.getByRole('button', { name: 'Continue with Twitch' }).click()
  expect((await signin).postData()).toContain(encodeURIComponent('/raids'))
})

test('a channel you do not want suggested stays away', async ({ page, context }) => {
  await seedRaider(context)
  await page.goto('/raids')
  await expect(page.getByRole('listitem')).toHaveCount(3)

  const saved = page.waitForResponse((response) => response.request().method() === 'POST')
  await page.getByRole('button', { name: "Don't suggest Orbit" }).click()
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await saved

  await page.reload()
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText('Orbit', { exact: true })).toHaveCount(0)
})

for (const theme of THEMES) {
  test(`puts a channel back with Undo, in the ${theme} theme`, async ({ page, context }) => {
    await seedRaider(context)
    await preferTheme(page, theme)
    await page.goto('/raids')
    await expect(novaSentence(page)).toBeVisible()
    const channels = page.getByRole('listitem')

    await page.getByRole('button', { name: "Don't suggest Orbit" }).click()
    const undo = page.getByRole('button', { name: 'Undo: suggest Orbit again' })
    await expect(undo).toBeVisible()
    await expect(channels).toHaveCount(2)
    await expectNoAxeViolations(page, theme)

    await undo.click()
    await expect(page.getByText('Orbit can be suggested again.')).toBeVisible()
    await expect(channels).toHaveCount(3)
    await expect(page.getByRole('button', { name: "Don't suggest Orbit" })).toBeFocused()

    await page.reload()
    await expect(channels).toHaveCount(3)
    await expect(page.getByText('Orbit', { exact: true })).toBeVisible()
  })
}

test('keeps the reasons and shows no error when Claude fails', async ({ page, context }) => {
  await seedRaider(context, { scenario: 'claudeFails' })
  await page.goto('/raids')

  await expect(page.getByTestId('fit-pending')).toHaveCount(0)
  await expect(page.getByRole('listitem')).toHaveCount(3)
  await expect(page.getByText('Same category').first()).toBeVisible()
  await expect(page.getByTestId('fit-sentence')).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('status')).toHaveText(
    "You're live with 40 viewers.",
  )
})

test('fits a phone without sideways scroll, with buttons big enough to tap', async ({
  page,
  context,
}) => {
  await page.setViewportSize(PHONE)
  await seedRaider(context)
  await page.goto('/raids')
  await expect(novaSentence(page)).toBeVisible()

  const sidewaysOverflow = (): Promise<(number | null)[]> =>
    page.evaluate(() =>
      [document.documentElement, document.querySelector('main')].map(
        (element) => element && element.scrollWidth - element.clientWidth,
      ),
    )
  expect(await sidewaysOverflow()).toEqual([0, 0])

  for (const target of await page.locator('main').locator('a, button').all()) {
    const box = await target.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(MIN_TAP_PX)
  }
})

for (const theme of THEMES) {
  test(`offline, keeps the page and says why nothing happened, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedRaider(context)
    await preferTheme(page, theme)
    await page.goto('/raids')
    await expect(novaSentence(page)).toBeVisible()
    await context.setOffline(true)

    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByText(/was not refreshed/)).toBeVisible()
    await expectNoAxeViolations(page, theme)

    await confirmRaid(page, 'Nova')
    await expect(page.getByText(/The raid may already be queued/)).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Raids & collabs' })).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}

for (const theme of THEMES) {
  test(`says it is asking Twitch while the list loads, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedRaider(context, { scenario: 'slow' })
    await preferTheme(page, theme)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    const heading = page.getByRole('heading', { level: 1, name: 'Raids & collabs' })

    await page.getByRole('link', { name: 'Raids & collabs' }).click()

    await expect(page.getByRole('main').getByRole('status')).toHaveText('Asking Twitch…')
    const before = await heading.boundingBox()
    // The library's sheen is drawn in ::after, which reduced motion hides.
    const shimmer = await page
      .locator('main [aria-hidden] .bg-muted')
      .first()
      .evaluate((bar) => getComputedStyle(bar, '::after').display)
    expect(shimmer).toBe('none')
    await expectNoAxeViolations(page, theme)

    await expect(novaSentence(page)).toBeVisible({ timeout: 30_000 })
    expect(await heading.boundingBox()).toEqual(before)
  })
}

test('sends a signed-out visitor to sign in with a real redirect', async ({ request }) => {
  const response = await request.get('/raids', { maxRedirects: 0 })
  expect(response.status()).toBe(307)
  expect(response.headers().location).toBe('/signin')
})

for (const theme of THEMES) {
  test(`says it is canceling while the answer is on its way, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedRaider(context)
    await preferTheme(page, theme)
    await page.goto('/raids')
    await confirmRaid(page, 'Nova')
    await expect(page.getByRole('main').getByRole('status')).toHaveText(QUEUED_NOVA)
    const release = await holdActions(page)

    await page.getByRole('button', { name: 'Cancel raid' }).click()

    await expect(page.getByRole('main').getByRole('status')).toHaveText(
      'Asking Twitch to cancel the raid to Nova.',
    )
    await expect(page.getByRole('button', { name: 'Canceling' })).toBeDisabled()
    await expectNoAxeViolations(page, theme)
    release()
    await expect(page.getByText('Raid to Nova canceled.')).toBeVisible()
  })
}

for (const theme of THEMES) {
  test(`claims a channel is gone only once it is saved, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedRaider(context)
    await preferTheme(page, theme)
    await page.goto('/raids')
    await expect(novaSentence(page)).toBeVisible()
    const release = await holdActions(page)

    await page.getByRole('button', { name: "Don't suggest Orbit" }).click()

    await expect(page.getByText('Removing Orbit from your suggestions…')).toBeVisible()
    await expect(page.getByText('Orbit will not be suggested again.')).toHaveCount(0)
    await expectNoAxeViolations(page, theme)
    release()
    await expect(page.getByText('Orbit will not be suggested again.')).toBeVisible()
  })
}

for (const theme of THEMES) {
  test(`says you are signed out when the session ended elsewhere, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedRaider(context)
    await preferTheme(page, theme)
    await page.goto('/raids')
    await expect(novaSentence(page)).toBeVisible()
    await client.db('creator-coach-e2e').collection('sessions').deleteMany({})

    await page.getByRole('button', { name: "Don't suggest Orbit" }).click()

    await expect(
      page.getByText(`Orbit is back on the list. ${RAID_ERROR_MESSAGE.signed_out}`),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}

test('the raid dialog fades and grows into place', async ({ page, context }) => {
  await seedRaider(context)
  await page.goto('/raids')
  await expect(novaSentence(page)).toBeVisible()
  // Held on its first frame, so the check does not depend on the machine's speed.
  await page.addStyleTag({
    content: '[role=alertdialog] { animation-play-state: paused !important }',
  })

  await raidButton(page, 'Nova').click()

  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toHaveCSS('opacity', '0')
  await expect(dialog).toHaveCSS('transform', /^matrix(3d)?\(0\.95,/)
})

for (const theme of THEMES) {
  test(`raids page has no axe violations in the ${theme} theme`, async ({ page, context }) => {
    await seedRaider(context)
    await preferTheme(page, theme)

    await page.goto('/raids')
    await expect(novaSentence(page)).toBeVisible()
    await expectNoAxeViolations(page, theme)

    await raidButton(page, 'Nova').click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await expectNoAxeViolations(page, theme)

    await page.getByRole('button', { name: 'Queue raid' }).click()
    await expect(page.getByRole('main').getByRole('status')).toHaveText(QUEUED_NOVA)
    await expectNoAxeViolations(page, theme)
  })
}
