import { test, expect, type BrowserContext } from '@playwright/test'
import { THEMES, expectNoAxeViolations, preferTheme } from './helpers/axe'
import {
  countSessions,
  findPersonaProfile,
  seedCreator,
  seedPersona,
  seedSession,
  wipe,
} from './helpers/seed'

const SESSION_COOKIE_NAME = 'authjs.session-token'
const BASE_URL = 'http://localhost:3000'
const PHONE = { width: 390, height: 844 }
const WIZARD_TIMEOUT_MS = 90_000
// Deviation (in-scope, see task report): default 30s test timeout is too tight for a
// FIRST navigation to /onboarding — that route's module graph (mongodb driver,
// @auth/mongodb-adapter, twitch provider, UI form bundle) pays a one-time Next.js
// dev-mode compile cost on top of the page's own async auth()/getPersonaProfile()
// calls, observed exceeding 30s even for the plain anon-redirect case. Raised per-file
// rather than shrinking any test.
const FILE_TIMEOUT_MS = 60_000

async function authenticate(context: BrowserContext, sessionToken: string): Promise<void> {
  await context.addCookies([{ name: SESSION_COOKIE_NAME, value: sessionToken, url: BASE_URL }])
}

test.describe.configure({ mode: 'serial', timeout: FILE_TIMEOUT_MS })

test.beforeEach(async () => {
  await wipe()
})

test('anon visiting / is redirected to the sign-in page', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(`${BASE_URL}/signin`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sign in to Creator Coach', exact: true }),
  ).toBeVisible()
})

test('anon visiting /onboarding is redirected to the sign-in page', async ({ page }) => {
  await page.goto('/onboarding')
  await expect(page).toHaveURL(`${BASE_URL}/signin`)
})

test('seeded session with creator but no persona redirects / to /onboarding', async ({
  page,
  context,
}) => {
  const { sessionToken, userId } = await seedSession()
  await seedCreator(userId)
  await authenticate(context, sessionToken)

  await page.goto('/')
  await expect(page).toHaveURL(`${BASE_URL}/onboarding`)
})

test('seeded session with an existing persona redirects /onboarding to /', async ({
  page,
  context,
}) => {
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await seedPersona(creatorId)
  await authenticate(context, sessionToken)

  await page.goto('/onboarding')
  await expect(page).toHaveURL(`${BASE_URL}/`)
  // Lands on a rendered dashboard, not an RSC error page: the overview's
  // server components import the client-bannered @/lib/ui barrel.
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
})

test('full wizard walk persists a persona profile and re-gates onboarding', async ({
  page,
  context,
}) => {
  test.setTimeout(WIZARD_TIMEOUT_MS)
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await authenticate(context, sessionToken)

  await page.goto('/onboarding')

  // Chapter 1: Identity and draw
  await page.getByLabel('Main draw').fill('community heart')
  await page.getByLabel('Archetype').fill('community-heart')
  await page.getByLabel('Audience description').fill('the campfire')
  await page.getByLabel('Who it serves').fill('regulars')
  await page.getByRole('button', { name: 'Next', exact: true }).click()

  // Chapter 2: Voice and pillars
  await expect(page.getByRole('heading', { name: 'Voice and pillars' })).toBeInViewport()
  await page.getByLabel('Anchor name').fill('CS2')
  await page.getByLabel('Anchor mode').fill('ranked + squad nights')
  await page.getByLabel('Rotation').fill('Valorant')
  await page.getByLabel('Tone words').fill('calm')
  await page.getByLabel('Sample lines').fill('gg, well played')
  await page.getByLabel('Dos').fill('uplift')
  await page.getByLabel("Don'ts").fill('rage')
  await page.getByLabel('Wildcard dial').fill('6')
  await page.getByLabel('Values').fill('care')
  await page.getByLabel('Philosophy statement').fill('people first')
  await page.getByRole('button', { name: 'Next', exact: true }).click()

  // Chapter 3: Rhythm and platforms. The browser's own timezone is filled in.
  await expect(page.getByLabel('Timezone')).toHaveValue('America/New_York')
  await page.getByLabel('Timezone').selectOption('Europe/London')
  await page.getByLabel('Weekly schedule').fill('eves')
  await page.getByLabel('Collab availability').fill('weekends')
  await page.getByLabel('Energy patterns').fill('morning low')
  await page.getByLabel('Burnout triggers').fill('over-streaming')
  await page.getByLabel('Rest needs').fill('1 day/wk')
  await page.getByLabel('Primary platform').fill('twitch')
  await page.getByLabel('Handle').fill('x')
  await page.getByLabel('Clip targets').fill('tiktok')
  await page.getByRole('button', { name: 'Save profile' }).click()

  await expect(page).toHaveURL(`${BASE_URL}/`)

  const savedProfile = await findPersonaProfile(creatorId)
  expect(savedProfile).not.toBeNull()
  expect(savedProfile?.creatorId).toBe(creatorId)

  await page.goto('/onboarding')
  await expect(page).toHaveURL(`${BASE_URL}/`)
})

test('Sign out under the wizard ends the session on a phone', async ({ page, context }) => {
  const { sessionToken, userId } = await seedSession()
  await seedCreator(userId)
  await authenticate(context, sessionToken)
  await page.setViewportSize(PHONE)
  await page.goto('/onboarding')

  await page.getByRole('button', { name: 'Sign out' }).click()

  await expect(page).toHaveURL(`${BASE_URL}/signin`)
  await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
  expect(await countSessions(userId)).toBe(0)
})

for (const theme of THEMES) {
  test(`axe: anon sign-in page has zero violations in the ${theme} theme`, async ({ page }) => {
    await preferTheme(page, theme)

    await page.goto('/signin')
    await expect(page.getByRole('button', { name: 'Continue with Twitch' })).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })

  test(`axe: authed onboarding wizard has zero violations in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    const { sessionToken, userId } = await seedSession()
    await seedCreator(userId)
    await authenticate(context, sessionToken)
    await preferTheme(page, theme)

    await page.goto('/onboarding')
    await expect(page.getByLabel('Main draw')).toBeVisible()
    await expectNoAxeViolations(page, theme)

    // Again with every field in its error state.
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page.getByText('Main draw is required')).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })

  test(`axe: onboarding on a phone after a failed sign-out has zero violations in the ${theme} theme`, async ({
    page,
    context,
  }) => {
    const { sessionToken, userId } = await seedSession()
    await seedCreator(userId)
    await authenticate(context, sessionToken)
    await preferTheme(page, theme)
    await page.setViewportSize(PHONE)
    await page.route('**/api/auth/**', (route) => route.abort())
    await page.goto('/onboarding')

    await page.getByRole('button', { name: 'Sign out' }).click()

    await expect(page.getByText(/could not sign out/i)).toBeVisible()
    await expectNoAxeViolations(page, theme)
  })
}
