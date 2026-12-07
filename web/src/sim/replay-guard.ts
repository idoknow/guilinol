/**
 * Replay pages stay offline and leave no trace (IDOK-936, docs/replay.md).
 *
 * Imported first by entry.ts. With `?replay` in the URL it blocks, for the whole page:
 * - every non-GET/HEAD request to same-origin `/api/*` (cloud save, `/api/economy/settle`, telemetry `/api/t`,
 *   funnel and mission events, rt tickets, …) via fetch, XMLHttpRequest and sendBeacon — answered with 503
 *   `{"error":"replay"}`, which callers already treat as "service off";
 * - every WebSocket (multiplayer `/ws`), so the player's position is never broadcast.
 * Reads (GET) still work, so world data and NPC settings load as usual.
 */

export const replayMode = typeof location !== 'undefined' && new URLSearchParams(location.search).has('replay')

/** Requests the guard refused (method and path), for `verify:replay` and the console. */
export const blockedRequests: string[] = []

function blockedApi(url: string | URL, method = 'GET'): boolean {
  if (/^(GET|HEAD)$/i.test(method)) return false
  try {
    const target = new URL(String(url), location.href)
    return target.origin === location.origin && target.pathname.startsWith('/api/')
  } catch { return false }
}

function note(method: string, url: string | URL) {
  let path = String(url)
  try { path = new URL(path, location.href).pathname } catch { /* keep raw */ }
  blockedRequests.push(`${method.toUpperCase()} ${path}`)
  if (blockedRequests.length > 200) blockedRequests.shift()
}

function install() {
  const realFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (blockedApi(url, method)) {
      note(method, url)
      return Promise.resolve(new Response('{"error":"replay"}', {status: 503, headers: {'content-type': 'application/json'}}))
    }
    return realFetch(input, init)
  }
  if (typeof navigator.sendBeacon === 'function') {
    const realBeacon = navigator.sendBeacon.bind(navigator)
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      if (blockedApi(url, 'POST')) { note('BEACON', url); return true }
      return realBeacon(url, data)
    }
  }
  const realOpen = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    // Point a blocked write at a URL that cannot reach the server; send() then fails like a network error.
    if (blockedApi(url, method)) { note(method, url); url = 'data:application/json,{"error":"replay"}' }
    return (realOpen as (...args: unknown[]) => void).call(this, method, url, ...rest)
  } as typeof XMLHttpRequest.prototype.open
  window.WebSocket = new Proxy(window.WebSocket, {
    construct(_target, args: unknown[]) {
      note('WS', String(args[0]))
      throw new DOMException('Replay mode is offline', 'SecurityError')
    },
  })
  Object.assign(window, {__glolReplayBlocked: blockedRequests})
}

if (replayMode && typeof window !== 'undefined') install()
