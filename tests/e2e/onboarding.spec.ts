import { test, expect, type BrowserContext, type Page } from '@playwright/test'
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
const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }
const LONG_WORD = 'x'.repeat(65)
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

async function fillIdentity(page: Page): Promise<void> {
  await page.getByLabel('Main draw').fill('community heart')
  await page.getByLabel('Archetype').fill('community-heart')
  await page.getByLabel('Audience description').fill('the campfire')
  await page.getByLabel('Who it serves').fill('regulars')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
}

/** The required answers of the second chapter; the rest are lists that may stay empty. */
async function fillVoice(page: Page): Promise<void> {
  await page.getByLabel('Anchor name').fill('CS2')
  await page.getByLabel('Anchor mode').fill('ranked + squad nights')
  await page.getByLabel('Philosophy statement').fill('people first')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
}

/** The required answers of the last chapter, without saving. */
async function fillRhythm(page: Page): Promise<void> {
  await page.getByLabel('Weekly schedule').fill('eves')
  await page.getByLabel('Collab availability').fill('weekends')
  await page.getByLabel('Energy patterns').fill('morning low')
  await page.getByLabel('Rest needs').fill('1 day/wk')
  await page.getByLabel('Primary platform').fill('twitch')
  await page.getByLabel('Handle').fill('x')
}

test('takes no answers before the page can keep them', async ({ page, context }) => {
  const { sessionToken, userId } = await seedSession()
  await seedCreator(userId)
  await authenticate(context, sessionToken)
  let release = (): void => undefined
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await released
    await route.continue()
  })

  await page.goto('/onboarding', { waitUntil: 'commit' })
  await expect(page.getByLabel('Main draw')).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled()
  release()
  await fillIdentity(page)

  await expect(page.getByRole('heading', { name: 'Voice and pillars' })).toBeInViewport()
  await expect(page).toHaveURL(`${BASE_URL}/onboarding`)
})

test('full wizard walk persists a persona profile and re-gates onboarding', async ({
  page,
  context,
}) => {
  test.setTimeout(WIZARD_TIMEOUT_MS)
  const { sessionToken, userId } = await seedSession()
  const creatorId = await seedCreator(userId)
  await authenticate(context, sessionToken)

  // A page to go back to, so Back after the save has somewhere to land.
  await page.goto('/privacy')
  await page.goto('/onboarding')

  // Chapter 1: Identity and draw
  await fillIdentity(page)

  // Chapter 2: Voice and pillars
  await expect(page.getByRole('heading', { name: 'Voice and pillars' })).toBeInViewport()
  await page.getByLabel('Rotation').fill('Valorant')
  await page.getByLabel('Tone words').fill('calm')
  await page.getByLabel('Sample lines').fill('gg, well played')
  await page.getByLabel('Dos').fill('uplift')
  await page.getByLabel("Don'ts").fill('rage')
  await page.getByLabel('Wildcard dial').fill('6')
  await page.getByLabel('Values').fill('care')
  await fillVoice(page)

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

  // The finished wizard has left history: Back skips over it.
  await page.goBack()
  await expect(page).toHaveURL(`${BASE_URL}/privacy`)

  await page.goto('/onboarding')
  await expect(page).toHaveURL(`${BASE_URL}/`)
})

test('a tab left open by one account never saves into the next one', async ({ page, context }) => {
  test.setTimeout(WIZARD_TIMEOUT_MS)
  const first = await seedSession()
  await seedCreator(first.userId)
  const second = await seedSession()
  const secondCreatorId = await seedCreator(second.userId)
  await authenticate(context, first.sessionToken)
  await page.goto('/onboarding')
  await fillIdentity(page)
  await fillVoice(page)
  await fillRhythm(page)

  await authenticate(context, second.sessionToken)
  await page.getByRole('button', { name: 'Save profile' }).click()

  await expect(
    page.getByText("You're signed in to a different account now. Reload the page."),
  ).toBeVisible()
  await expect(page.getByLabel('Handle')).toHaveValue('x')
  expect(await findPersonaProfile(secondCreatorId)).toBeNull()

  await page.reload()
  // Enabled only after hydration, which is when a draft would come back.
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled()
  await expect(page.getByLabel('Main draw')).toHaveValue('')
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

test('a reload keeps the answers and the chapter', async ({ page, context }) => {
  const { sessionToken, userId } = await seedSession()
  await seedCreator(userId)
  await authenticate(context, sessionToken)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/onboarding')
  await fillIdentity(page)
  await page.getByLabel('Anchor name').fill('CS2')

  await page.reload()

  await expect(page.getByLabel('Anchor name')).toHaveValue('CS2')
  await expect(page.getByRole('heading', { name: 'Voice and pillars' })).not.toBeFocused()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByLabel('Main draw')).toHaveValue('community heart')
  // A hydration mismatch would surface here.
  expect(errors).toEqual([])
})

test('one long unbroken answer never makes the wizard scroll sideways', async ({
  page,
  context,
}) => {
  const { sessionToken, userId } = await seedSession()
  await seedCreator(userId)
  await authenticate(context, sessionToken)
  await page.setViewportSize(PHONE)
  await page.goto('/onboarding')
  await fillIdentity(page)
  await page.getByLabel('Tone words').fill(`${LONG_WORD}, ${'warm and direct '.repeat(5)}`)
  await page.getByLabel('Sample lines').fill(LONG_WORD)

  const preview = page.getByRole('region', { name: 'Persona preview' })
  await expect(preview.getByRole('listitem')).toHaveCount(2)
  const widths = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    screen: document.documentElement.clientWidth,
  }))
  expect(widths.content).toBe(widths.screen)

  // Side by side, the preview keeps its share instead of squeezing the form.
  await page.setViewportSize(DESKTOP)
  const form = await page.locator('form').boundingBox()
  const card = await preview.boundingBox()
  expect(form!.width).toBeGreaterThan(card!.width)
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

    await fillIdentity(page)
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page.getByText('Anchor name is required')).toBeVisible()
    await page.getByLabel('Tone words').fill('calm, dry')
    await expectNoAxeViolations(page, theme)

    await fillVoice(page)
    await page.getByRole('button', { name: 'Save profile' }).click()
    await expect(page.getByText('Weekly schedule is required')).toBeVisible()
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
