// Preloaded into the e2e dev server (start-server.mjs, NODE_OPTIONS), so no e2e run reaches
// Twitch or Claude. Everything is derived from the signed-in channel's Twitch id, which the
// seeded access token carries (`e2e-<id>`); its first digit picks the scenario:
//   1 live   2 offline   3 live, Twitch refuses raids with 429   4 live, Claude fails
const OFFLINE = '2'
const RATE_LIMITED = '3'
const CLAUDE_FAILS = '4'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const HOUR_MS = 60 * 60 * 1000
const GAME_ID = '700'
const LONG_TITLE = `Road to rank one ${'with every viewer on the squad '.repeat(6)}`.trim()

const realFetch = globalThis.fetch

function stream(ownId, index, fields) {
  return {
    id: `9${ownId}${index}`,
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

function labelsFor(params, ownId) {
  return params.getAll('broadcaster_id').map((id) => ({
    broadcaster_id: id,
    content_classification_labels: id === `${ownId}2` ? ['MatureGame'] : [],
  }))
}

function helix(request, { pathname, searchParams }) {
  const ownId = request.headers.get('authorization').replace('Bearer e2e-', '')
  switch (`${request.method} ${pathname}`) {
    case 'GET /helix/streams':
      return Response.json({ data: streamsFor(searchParams, ownId), pagination: {} })
    case 'GET /helix/streams/followed':
      return Response.json({ data: [novaOf(ownId), orbitOf(ownId)], pagination: {} })
    case 'GET /helix/channels':
      return Response.json({ data: labelsFor(searchParams, ownId) })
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

async function claude(request) {
  const body = await request.json()
  const { channels } = JSON.parse(body.messages[0].content)
  if (channels.some(({ id }) => id.startsWith(`9${CLAUDE_FAILS}`))) {
    return Response.json({ type: 'error', error: { type: 'api_error' } }, { status: 500 })
  }
  const sentences = channels.map(({ id, name }) => ({
    id,
    sentence: `${name} suits your regulars.`,
  }))
  return Response.json({
    id: 'msg_e2e',
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify({ sentences }) }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  })
}

async function stubbed(request, url) {
  if (url.host === 'api.twitch.tv') return helix(request, url)
  if (url.host === 'api.anthropic.com') return claude(request)
  if (url.host === 'id.twitch.tv' && url.pathname === '/oauth2/validate') return Response.json({})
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
