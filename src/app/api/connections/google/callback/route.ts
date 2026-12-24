import { NextResponse, type NextRequest } from 'next/server'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import {
  DifferentChannelError,
  handleGoogleCallback,
  GOOGLE_STATE_COOKIE,
} from '@/lib/connections/google-link'
import { logger } from '@/lib/logger'

// The path `start` sets the cookie on; a delete without it leaves the cookie in place.
const STATE_COOKIE_PATH = '/api/connections/google'
const LINKED_PATH = '/settings'
// One of two fixed values follows: nothing Google sends back is repeated in the URL.
const FAILED_PATH = '/settings?googleLinkError='

/** Back to the page that shows the link, with the one-use state cookie gone. */
function finish(request: NextRequest, path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, request.url))
  response.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: STATE_COOKIE_PATH })
  return response
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  let creatorId: string
  try {
    creatorId = (await requireCreator()).id
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 401 })
    }
    throw error
  }

  const code = request.nextUrl.searchParams.get('code') ?? ''
  const state = request.nextUrl.searchParams.get('state') ?? ''
  const stateCookie = request.cookies.get(GOOGLE_STATE_COOKIE)?.value ?? ''

  try {
    await handleGoogleCallback({ code, state, stateCookie, creatorId })
  } catch (error) {
    logger.warn(
      { creatorId, reason: error instanceof Error ? error.name : 'unknown' },
      'google callback link failed',
    )
    const linkError = error instanceof DifferentChannelError ? 'different_channel' : '1'
    return finish(request, `${FAILED_PATH}${linkError}`)
  }
  return finish(request, LINKED_PATH)
}
