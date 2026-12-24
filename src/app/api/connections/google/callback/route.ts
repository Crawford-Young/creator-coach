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
    const response = NextResponse.redirect(new URL(`/?googleLinkError=${errorCode}`, request.url))
    response.cookies.delete(GOOGLE_STATE_COOKIE)
    return response
  }

  const response = NextResponse.redirect(new URL('/', request.url))
  response.cookies.delete(GOOGLE_STATE_COOKIE)
  return response
}
