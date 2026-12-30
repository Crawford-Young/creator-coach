// Preloaded into the e2e dev server (start-server.mjs, NODE_OPTIONS), so no e2e run reaches
// Twitch, Claude or Google. Everything on Twitch is derived from the signed-in channel's Twitch id, which the
// seeded access token carries (`e2e-<id>`); its first digit picks the scenario:
//   1 live   2 offline   3 live, Twitch refuses raids with 429   4 live, Claude fails
//   5 live, no Twitch schedule of your own   6 live, Twitch takes a few seconds
//   7 live, no Twitch schedule of your own, and Claude fails on your profile's hours
const OFFLINE = '2'
const RATE_LIMITED = '3'
const CLAUDE_FAILS = '4'
const NO_OWN_SCHEDULE = '5'
const HOURS_FAIL = '7'
const HOURS_FAIL_NOTE = 'e2e: hours cannot be read'
const SLOW = '6'
const SLOW_MS = 2000

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const HOUR_MS = 60 * 60 * 1000
const STREAM_ID_PREFIX = '9'
const GAME_ID = '700'
const LONG_TITLE = `Road to rank one ${'with every viewer on the squad '.repeat(6)}`.trim()

const realFetch = globalThis.fetch

function stream(ownId, index, fields) {
  return {
    id: `${STREAM_ID_PREFIX}${ownId}${index}`,
    user_id: `${ownId}${index}`,
    game_id: GAME_ID,
    game_name: 'Hades II',
    type: 'live',
    title: 'First clear or bust',
    tags: ['English'],
    viewer_count: 50,
    started_at: new Date(Date.now() - 3 * HOUR_MS).toISOString(),
    language: 'en',
    ...fields,
  }
}

const novaOf = (ownId) =>
  stream(ownId, 1, { user_login: 'nova_plays', user_name: 'Nova', title: LONG_TITLE })
const orbitOf = (ownId) =>
  stream(ownId, 2, {
    user_login: 'orbit',
    user_name: 'Orbit',
    game_id: '701',
    game_name: 'Just Chatting',
    viewer_count: 12,
    started_at: new Date(Date.now() - 7 * HOUR_MS).toISOString(),
  })
const pixelOf = (ownId) =>
  stream(ownId, 3, { user_login: 'pixel', user_name: 'Pixel', viewer_count: 30 })
const ownOf = (ownId) =>
  stream(ownId, 0, {
    user_id: ownId,
    user_login: 'e2e_twitch',
    user_name: 'E2E Twitch',
    viewer_count: 40,
  })

function streamsFor(params, ownId) {
  if (params.has('game_id')) return [novaOf(ownId), pixelOf(ownId)]
  const all = [novaOf(ownId), orbitOf(ownId), pixelOf(ownId)]
  if (!ownId.startsWith(OFFLINE)) all.push(ownOf(ownId))
  return all.filter((item) => params.getAll('user_id').includes(item.user_id))
}

function channelsFor(params, ownId) {
  const known = [ownOf(ownId), novaOf(ownId), orbitOf(ownId), pixelOf(ownId)]
  return params.getAll('broadcaster_id').map((id) => {
    const channel = known.find((item) => item.user_id === id)
    return {
      broadcaster_id: id,
      broadcaster_login: channel?.user_login,
      broadcaster_name: channel?.user_name,
      broadcaster_language: channel?.language,
      game_name: channel?.game_name,
      title: channel?.title,
      tags: channel?.tags,
      content_classification_labels: id === `${ownId}2` ? ['MatureGame'] : [],
    }
  })
}

// Two days in the coming week, at these UTC hours.
function segments(startHour, endHour) {
  return [2, 4].map((days) => {
    const at = (hour) => {
      const date = new Date(Date.now() + days * 24 * HOUR_MS)
      date.setUTCHours(hour, 0, 0, 0)
      return date.toISOString()
    }
    return { start_time: at(startHour), end_time: at(endHour), canceled_until: null }
  })
}

function schedule(params, ownId) {
  const hours = {
    ...(![NO_OWN_SCHEDULE, HOURS_FAIL].some((digit) => ownId.startsWith(digit)) && {
      [ownId]: [18, 22],
    }),
    [`${ownId}1`]: [19, 23],
    [`${ownId}3`]: [8, 10],
  }[params.get('broadcaster_id')]
  return hours
    ? Response.json({ data: { segments: segments(...hours), vacation: null }, pagination: {} })
    : Response.json({ status: 404 }, { status: 404 })
}

function followedChannels(ownId) {
  return [novaOf(ownId), orbitOf(ownId)].map((channel) => ({
    broadcaster_id: channel.user_id,
    broadcaster_login: channel.user_login,
    broadcaster_name: channel.user_name,
    followed_at: '2026-01-01T00:00:00Z',
  }))
}

async function helix(request, { pathname, searchParams }) {
  const ownId = request.headers.get('authorization').replace('Bearer e2e-', '')
  if (ownId.startsWith(SLOW)) await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
  switch (`${request.method} ${pathname}`) {
    case 'GET /helix/streams':
      return Response.json({ data: streamsFor(searchParams, ownId), pagination: {} })
    case 'GET /helix/streams/followed':
      return Response.json({ data: [novaOf(ownId), orbitOf(ownId)], pagination: {} })
    case 'GET /helix/channels':
      return Response.json({ data: channelsFor(searchParams, ownId) })
    case 'GET /helix/channels/followed':
      return Response.json({ data: followedChannels(ownId), pagination: {} })
    case 'GET /helix/schedule':
      return schedule(searchParams, ownId)
    case 'POST /helix/raids':
      return ownId.startsWith(RATE_LIMITED)
        ? Response.json({ status: 429 }, { status: 429 })
        : Response.json({ data: [{ created_at: new Date().toISOString(), is_mature: false }] })
    case 'DELETE /helix/raids':
      return new Response(null, { status: 204 })
    default:
      return undefined
  }
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

// Three questions reach Claude: your weekly hours, drafts for collabs (whose ids are
// channel ids), and why raid channels fit (whose ids are stream ids).
function answer({ weeklySchedule, channels }) {
  if (weeklySchedule) return { slots: DAYS.map((day) => ({ day, start: '19:00', end: '22:00' })) }
  if (channels.every(({ id }) => !id.startsWith(STREAM_ID_PREFIX))) {
    const drafts = channels.map(({ id, name }) => ({
      id,
      sentence: `${name} would get on with your regulars.`,
      intro: `Hey ${name}, squad night with us?`,
    }))
    return { drafts }
  }
  const sentences = channels.map(({ id, name }) => ({
    id,
    sentence: `${name} suits your regulars.`,
  }))
  return { sentences }
}

async function claude(request) {
  const body = await request.json()
  const question = JSON.parse(body.messages[0].content)
  if (
    question.weeklySchedule?.includes(HOURS_FAIL_NOTE) ||
    question.channels?.some(({ id }) => id.replace(STREAM_ID_PREFIX, '').startsWith(CLAUDE_FAILS))
  ) {
    return Response.json({ type: 'error', error: { type: 'api_error' } }, { status: 500 })
  }
  return Response.json({
    id: 'msg_e2e',
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify(answer(question)) }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  })
}

// A Google sign-in with this code grants no YouTube access; any other code grants all of it.
const GOOGLE_ACCESS_REFUSED = 'refused'
const GOOGLE_SCOPES = ['youtube.readonly', 'yt-analytics.readonly'].map(
  (scope) => `https://www.googleapis.com/auth/${scope}`,
)
const CHANNEL_AGE_DAYS = 10

async function googleToken(request) {
  const code = (await request.formData()).get('code')
  if (!code) return Response.json({ error: 'invalid_request' }, { status: 400 })
  return Response.json({
    access_token: `e2e-google-${code}`,
    refresh_token: `e2e-google-refresh-${code}`,
    expires_in: 3600,
    scope: code === GOOGLE_ACCESS_REFUSED ? 'openid' : GOOGLE_SCOPES.join(' '),
    token_type: 'Bearer',
  })
}

// The channel is ten days old, with an hour watched on each day asked for.
function youtube({ pathname, searchParams }) {
  if (pathname === '/youtube/v3/channels') {
    const publishedAt = new Date(Date.now() - CHANNEL_AGE_DAYS * 24 * HOUR_MS).toISOString()
    return Response.json({
      items: [{ id: 'e2e-channel', snippet: { title: 'E2E YouTube', publishedAt } }],
    })
  }
  if (pathname !== '/v2/reports') return undefined
  const rows = []
  const end = Date.parse(searchParams.get('endDate'))
  for (let at = Date.parse(searchParams.get('startDate')); at <= end; at += 24 * HOUR_MS) {
    rows.push([new Date(at).toISOString().slice(0, 10), 60, 120, 1])
  }
  const names = ['day', 'estimatedMinutesWatched', 'averageViewDuration', 'subscribersGained']
  return Response.json({ columnHeaders: names.map((name) => ({ name })), rows })
}

async function stubbed(request, url) {
  if (url.host === 'api.twitch.tv') return helix(request, url)
  if (url.host === 'api.anthropic.com') return claude(request)
  if (url.host === 'id.twitch.tv' && url.pathname === '/oauth2/validate') return Response.json({})
  if (url.host === 'oauth2.googleapis.com' && url.pathname === '/token') return googleToken(request)
  if (['www.googleapis.com', 'youtubeanalytics.googleapis.com'].includes(url.host)) {
    return youtube(url)
  }
  return undefined
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (LOCAL_HOSTS.has(url.hostname) || !url.protocol.startsWith('http')) {
    return realFetch(input, init)
  }
  const request = new Request(input, init)
  const response = await stubbed(request, url)
  if (response) return response
  const message = `e2e stub: no answer for ${request.method} ${url.origin}${url.pathname}`
  console.error(message)
  throw new Error(message)
}
