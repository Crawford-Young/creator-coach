import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { MongoClient, ObjectId } from 'mongodb'
import { RAID_SCOPES } from '@/lib/raids/scopes'
import { expectNoAxeViolations, preferTheme, THEMES } from './helpers/axe'
import { seedCreator, seedPersona, seedSession, wipe } from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const COLLAB_URL = '/raids?tab=collab'
const DB_NAME = 'creator-coach-e2e'
// First navigation pays the dev-mode compile of the raids module graph.
const FILE_TIMEOUT_MS = 60_000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const PHONE = { width: 375, height: 812 }
const MIN_TAP_PX = 44
const NOVA_DRAFT = 'Hey Nova, squad night with us?'
const PLAIN_NOVA = /^Hi Nova! We both stream Hades II/

// The first digit of the seeded Twitch id: see helpers/stub-upstreams.mjs.
const SCENARIO = { live: '1', claudeFails: '4', noSchedule: '5', hoursFail: '7' } as const

const client = new MongoClient('mongodb://127.0.0.1:27097')
let accounts = 0

interface SeedOptions {
  readonly scenario?: keyof typeof SCENARIO
  /** How long ago Pixel, whom you do not follow, was seen live. */
  readonly seenDaysAgo?: readonly number[]
}

/** A signed-in creator whose Twitch id is new, so no draft is cached for its channels. */
async function seedCollab(
  context: BrowserContext,
  { scenario = 'live', seenDaysAgo = [2, 9, 20] }: SeedOptions = {},
): Promise<void> {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  if (scenario === 'hoursFail') {
    await client
      .db(DB_NAME)
      .collection('personaProfiles')
      .updateOne(
        { creatorId },
        { $set: { 'data.constraints.weeklySchedule': 'e2e: hours cannot be read' } },
      )
  }
  accounts += 1
  const externalId = `${SCENARIO[scenario]}${Date.now()}${accounts}`
  const db = client.db(DB_NAME)
  await db.collection('platformAccounts').insertOne({
    _id: new ObjectId(),
    creatorId,
    platform: 'twitch',
    externalId,
    handle: 'e2e_twitch',
    accessToken: `e2e-${externalId}`,
    tokenExpiresAt: new Date(Date.now() + HOUR_MS),
    scopes: [...RAID_SCOPES],
    status: 'active',
    linkedAt: new Date(),
  })
  const seen = [
    { index: 1, login: 'nova_plays', viewers: 50 },
    { index: 3, login: 'pixel', viewers: 30 },
  ]
  await db.collection('channelSightings').insertMany(
    seen.flatMap(({ index, login, viewers }) =>
      seenDaysAgo.map((days) => ({
        seenAt: new Date(Date.now() - days * DAY_MS),
        meta: { creatorId, broadcasterId: `${externalId}${index}` },
        login,
        gameId: '700',
        categoryName: 'Hades II',
        viewers,
        language: 'en',
      })),
    ),
  )
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

const row = (page: Page, name: string) =>
  page
    .getByRole('list', { name: 'Channels to collab with' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: `${name} (opens in a new tab)` }) })

const copyButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Copy intro for ${name}` })

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test.afterAll(async () => {
  await client.close()
})

test('opens from the raid tab by keyboard and ranks the picks', async ({ page, context }) => {
  await seedCollab(context)
  await page.goto('/raids')
  await page.getByRole('link', { name: 'Collab', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(COLLAB_URL)

  const nova = row(page, 'Nova')
  await expect(nova).toContainText(/Both live \w{3} \d+–\d+ pm, \w{3} \d+–\d+ pm/)
  await expect(nova).toContainText('50 viewers on average')
  await expect(nova).toContainText('Both stream Hades II')
  await expect(nova).toContainText('Nova would get on with your regulars.')
  await expect(page.getByRole('listitem').filter({ hasText: 'Copy intro' }).first()).toContainText(
    'Nova',
  )
  await expect(row(page, 'Orbit')).toContainText('No schedule posted')
  await expect(row(page, 'Pixel')).toContainText('No shared hours in the week from tomorrow')
  await expect(page.getByText('Times are in Europe/London.')).toBeVisible()
  await expect(page.getByText(/^Still learning/)).toHaveCount(0)
})

test('marks the tab you clicked until its page arrives', async ({ page, context }) => {
  await seedCollab(context)
  await page.goto(COLLAB_URL)
  await expect(row(page, 'Nova')).toBeVisible()
  let answer: () => void = () => undefined
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route(
    (url) => url.pathname === '/raids' && !url.searchParams.has('tab'),
    async (route) => {
      await held
      await route.continue()
    },
  )
  const pendingMark = (name: string) =>
    page.getByRole('link', { name, exact: true }).locator('[data-pending]')
  await page.getByRole('link', { name: 'Raid', exact: true }).click()
  await expect(pendingMark('Raid')).toHaveCSS('height', '2px')
  await expect(pendingMark('Collab')).toHaveCount(0)

  answer()
  await expect(page).toHaveURL('/raids')
  await expect(pendingMark('Raid')).toHaveCount(0)
})

test('lists only followed channels while it is still learning', async ({ page, context }) => {
  await seedCollab(context, { seenDaysAgo: [1, 2, 3] })
  await page.goto(COLLAB_URL)
  await expect(page.getByText(/^Still learning/)).toBeVisible()
  await expect(row(page, 'Nova')).toBeVisible()
  await expect(row(page, 'Pixel')).toHaveCount(0)
})

test('reads your hours from your profile when you have no Twitch schedule', async ({
  page,
  context,
}) => {
  await seedCollab(context, { scenario: 'noSchedule' })
  await page.goto(COLLAB_URL)
  await expect(page.getByText(/^Your hours come from your profile: /)).toBeVisible()
  await expect(row(page, 'Nova')).toContainText('Both live')
})

for (const theme of THEMES) {
  test(`says your profile hours could not be read just now, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedCollab(context, { scenario: 'hoursFail' })
    await preferTheme(page, theme)
    await page.goto(COLLAB_URL)

    await expect(page.getByText(/^Your hours could not be read from your profile/)).toBeVisible()
    await expect(page.getByText('Add a Twitch schedule to see overlap.')).toHaveCount(0)
    await expectNoAxeViolations(page, theme)
  })
}

test('copies the draft to the clipboard and says so', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await seedCollab(context)
  await page.goto(COLLAB_URL)
  await expect(row(page, 'Nova')).toContainText('Nova would get on with your regulars.')
  await copyButton(page, 'Nova').click()
  await expect(row(page, 'Nova').getByRole('status')).toHaveText(
    'Intro copied. Paste it into a message to Nova.',
  )
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(NOVA_DRAFT)
})

test('with Claude down and the clipboard refused, still shows an intro to copy by hand', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('no', 'NotAllowedError'))
  })
  await seedCollab(context, { scenario: 'claudeFails' })
  await page.goto(COLLAB_URL)
  await copyButton(page, 'Nova').click()
  await expect(row(page, 'Nova').getByRole('status')).toContainText('did not allow copying')
  await expect(page.getByRole('textbox', { name: 'Intro for Nova' })).toHaveValue(PLAIN_NOVA)
  await expect(page.getByText('would get on with your regulars')).toHaveCount(0)
})

test('fits a phone without sideways scroll, with targets big enough to tap', async ({
  page,
  context,
}) => {
  await page.setViewportSize(PHONE)
  await seedCollab(context)
  await page.goto(COLLAB_URL)
  await copyButton(page, 'Nova').click()
  await expect(page.getByRole('textbox', { name: 'Intro for Nova' })).toBeVisible()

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
    expect(box?.width).toBeGreaterThanOrEqual(MIN_TAP_PX)
  }
})

for (const theme of THEMES) {
  test(`offline, Refresh keeps the collab tab and says why, in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    await seedCollab(context)
    await preferTheme(page, theme)
    await page.goto(COLLAB_URL)
    await expect(page.getByText('Nova would get on with your regulars.')).toBeVisible()
    await context.setOffline(true)

    await page.getByRole('button', { name: 'Refresh' }).click()

    await expect(page.getByText(/was not refreshed/)).toBeVisible()
    await expect(row(page, 'Nova')).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}

for (const theme of THEMES) {
  test(`collab tab has no axe violations in the ${theme} theme`, async ({ page, context }) => {
    await seedCollab(context)
    await preferTheme(page, theme)
    await page.goto(COLLAB_URL)
    await expect(page.getByText('Nova would get on with your regulars.')).toBeVisible()
    await expectNoAxeViolations(page, theme)

    await copyButton(page, 'Nova').click()
    await expect(page.getByRole('textbox', { name: 'Intro for Nova' })).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}
