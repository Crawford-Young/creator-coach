import { NextResponse, type NextRequest } from 'next/server'
import { requireCreator, UnauthorizedError } from '@/lib/tenant'
import {
  buildGoogleAuthUrl,
  generateState,
  GOOGLE_STATE_COOKIE,
  GOOGLE_STATE_COOKIE_MAX_AGE_SECONDS,
  LINK_FAILED_PATH,
  LINK_OUR_SIDE,
} from '@/lib/connections/google-link'
import { reportError } from '@/lib/report-error'
import { env } from '@/env'

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requireCreator()
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      // The dashboard asks for a sign-in; an error body here would be a dead end.
      return NextResponse.redirect(new URL('/', request.url))
    }
    reportError(error)
    return NextResponse.redirect(new URL(`${LINK_FAILED_PATH}${LINK_OUR_SIDE}`, request.url))
  }

  const state = generateState()
  const response = NextResponse.redirect(buildGoogleAuthUrl(state))
  response.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    maxAge: GOOGLE_STATE_COOKIE_MAX_AGE_SECONDS,
    path: '/api/connections/google',
  })
  return response
}
