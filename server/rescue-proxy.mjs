/**
 * 捞人（位置复原）的机器通道：`/api/admin/rescue/*` → 联机服 `/admin/rescue/*`。
 *
 * 背景：运营群里的 `/捞人` 由 LangBot 插件发起，插件只持有**联机服令牌**（RT_ADMIN_TOKEN），
 * 没有站点的管理员 Cookie 会话。站点的 /api/admin/* 其余接口都要会话，插件根本进不来；
 * 而 rt 的 /admin/rescue/* 只在集群内监听，公网直接打是 404。
 * 所以在这里开一条只覆盖 rescue 的转发：令牌对得上才放行，其余 /admin/* 仍然不暴露。
 *
 * 安全约束：
 * - 只转发白名单里的四个动作，不做通用反代；
 * - 令牌常数时间比较，未配置 RT_ADMIN_TOKEN 一律 503（失败关闭）；
 * - 请求体限 64 KB，转发超时 8 秒，redirect: 'error'（令牌不会被重定向带走）。
 */
import {timingSafeEqual} from 'node:crypto'

const ACTIONS = new Set(['apply', 'pending', 'decide', 'request', 'trace'])
const MAX_BODY = 64 * 1024
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
  })

function tokenMatches(supplied, expected) {
  if (!expected || !supplied) return false
  const a = Buffer.from(supplied)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function rescueProxy(request, url, env = process.env) {
  const expected = env.RT_ADMIN_TOKEN || ''
  if (!expected) return json({ok: false, error: 'no_token', detail: 'RT_ADMIN_TOKEN 未配置'}, 503)

  const supplied = request.headers.get('x-admin-token')?.trim() || ''
  if (!tokenMatches(supplied, expected)) {
    return json({ok: false, error: 'forbidden', detail: '联机服令牌无效'}, 403)
  }

  const action = url.pathname.slice('/api/admin/rescue/'.length).replace(/\/+$/, '')
  if (!ACTIONS.has(action)) return json({ok: false, error: 'not_found'}, 404)

  const base = env.RT_INTERNAL_URL
  if (!base) return json({ok: false, error: 'rt_unconfigured'}, 503)

  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST') return json({ok: false, error: 'method'}, 405)

  let body
  if (method === 'POST') {
    body = await request.text()
    if (body.length > MAX_BODY) return json({ok: false, error: 'too_large'}, 413)
  }

  try {
    const upstream = await fetch(`${base}/admin/rescue/${action}${url.search}`, {
      method,
      headers: {'X-Admin-Token': expected, 'content-type': 'application/json', accept: 'application/json'},
      body: method === 'POST' ? body : undefined,
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    })
    const text = await upstream.text()
    return new Response(text, {
      status: upstream.status,
      headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
    })
  } catch (error) {
    return json({ok: false, error: 'network', detail: String(error?.message ?? error)}, 502)
  }
}
