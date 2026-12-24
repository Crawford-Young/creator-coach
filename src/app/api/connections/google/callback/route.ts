import { NextResponse, type NextRequest } from 'next/server'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import {
  ChannelLookupError,
  ChannelTakenError,
  ConsentCancelledError,
  DifferentChannelError,
  handleGoogleCallback,
  GOOGLE_STATE_COOKIE,
  ScopeDeniedError,
  StateMismatchError,
} from '@/lib/connections/google-link'
import { logger } from '@/lib/logger'
import { reportError } from '@/lib/report-error'

/** The failures that trying again with Google can fix. */
const PERSON_CAN_FIX = [
  ChannelLookupError,
  ConsentCancelledError,
  ScopeDeniedError,
  StateMismatchError,
] as const

const OUR_SIDE = 'our_side'

function linkErrorCode(error: unknown): string {
  if (error instanceof DifferentChannelError) return 'different_channel'
  if (error instanceof ChannelTakenError) return 'channel_taken'
  return PERSON_CAN_FIX.some((known) => error instanceof known) ? '1' : OUR_SIDE
}

// The path `start` sets the cookie on; a delete without it leaves the cookie in place.
const STATE_COOKIE_PATH = '/api/connections/google'
const LINKED_PATH = '/settings'
// One of the fixed values above follows: nothing Google sends back is repeated in the URL.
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
      // The dashboard asks for a sign-in; an error body here would be a dead end.
      return NextResponse.redirect(new URL('/', request.url))
    }
    throw error
  }

  const code = request.nextUrl.searchParams.get('code') ?? ''
  const state = request.nextUrl.searchParams.get('state') ?? ''
  const stateCookie = request.cookies.get(GOOGLE_STATE_COOKIE)?.value ?? ''

  try {
    await handleGoogleCallback({ code, state, stateCookie, creatorId })
  } catch (error) {
    const errorCode = linkErrorCode(error)
    if (errorCode === OUR_SIDE) reportError(error)
    logger.warn(
      { creatorId, reason: error instanceof Error ? error.name : 'unknown' },
      'google callback link failed',
    )
    return finish(request, `${FAILED_PATH}${errorCode}`)
  }
  return finish(request, LINKED_PATH)
}
