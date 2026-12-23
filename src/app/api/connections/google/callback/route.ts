import { NextResponse, type NextRequest } from 'next/server'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import {
  ChannelTakenError,
  DifferentChannelError,
  handleGoogleCallback,
  GOOGLE_STATE_COOKIE,
} from '@/lib/connections/google-link'
import { logger } from '@/lib/logger'

function linkErrorCode(error: unknown): string {
  if (error instanceof DifferentChannelError) return 'different_channel'
  if (error instanceof ChannelTakenError) return 'channel_taken'
  return '1'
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
    logger.warn(
      { creatorId, reason: error instanceof Error ? error.name : 'unknown' },
      'google callback link failed',
    )
    const response = NextResponse.redirect(
      new URL(`/?googleLinkError=${linkErrorCode(error)}`, request.url),
    )
    response.cookies.delete(GOOGLE_STATE_COOKIE)
    return response
  }

  const response = NextResponse.redirect(new URL('/', request.url))
  response.cookies.delete(GOOGLE_STATE_COOKIE)
  return response
}
