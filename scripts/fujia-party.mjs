// 富甲天下本机开黑：不用正式服、体验服，一条命令在本机起一桌，朋友用浏览器连进来就能约人打。
// 构建带 VITE_FUJIA_PARTY=1 的前端（不扣茶位、直接进大厅）→ 进程内 PGlite 跑原样的房间服务（server/fujia-rooms.mjs）
// → 进门先起个名字（游客身份记在 cookie，服务一停就作废）。用法见 docs/fujia-board.md「本机开黑」。
//   npm run fujia:party                 构建后开服（默认端口 5180）
//   npm run fujia:party -- --no-build   用现成的 dist/
//   npm run fujia:party -- --tunnel     另起 cloudflared 临时公网地址（要先装 cloudflared）
//   FUJIA_PARTY_DIST=<目录>            构建输出 / 发布目录换地方（默认 dist/，常驻服务用独立目录，免得被 npm run build 覆盖）
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {networkInterfaces} from 'node:os'
import {resolve} from 'node:path'
import {PGlite} from '@electric-sql/pglite'
import {preview} from 'vite'
import {fujiaRoomsStore} from '../server/fujia-rooms.mjs'

const args = process.argv.slice(2)
const port = Number(process.env.PORT || 5180)
const dist = resolve(process.env.FUJIA_PARTY_DIST || 'dist')
const COOKIE = 'fj_party'
const MAX_BODY = 16_384

if (!args.includes('--no-build')) {
  console.log('[fujia-party] 构建前端（约 15 s）…')
  const code = await new Promise(done =>
    spawn(
      process.execPath,
      [
        'node_modules/vite/bin/vite.js',
        'build',
        'web',
        '--config',
        'web/vite.config.ts',
        '--outDir',
        dist,
        '--emptyOutDir',
      ],
      {
        env: {...process.env, VITE_FUJIA_PARTY: '1'},
        stdio: ['ignore', 'ignore', 'inherit'],
      },
    ).on('exit', done),
  )
  if (code !== 0) process.exit(code || 1)
} else if (!existsSync(resolve(dist, 'fujia.html'))) {
  console.error(`[fujia-party] ${dist} 里没有 fujia.html，去掉 --no-build 再跑`)
  process.exit(1)
}

// ───────── 房间库：PGlite 单连接，事务排队用 ─────────
const db = new PGlite()
await db.exec('CREATE TABLE users (id text PRIMARY KEY)')
await db.exec(readFileSync(resolve('deploy/postgres/043-fujia-rooms.sql'), 'utf8'))
let held = false
const queue = []
const acquire = () =>
  new Promise(go => {
    if (held) queue.push(go)
    else {
      held = true
      go()
    }
  })
const releaseLock = () => {
  const next = queue.shift()
  if (next) next()
  else held = false
}
const pool = {
  async connect() {
    await acquire()
    let done = false
    return {
      query: (sql, params) => db.query(sql, params),
      release() {
        if (done) return
        done = true
        releaseLock()
      },
    }
  },
  async query(sql, params) {
    await acquire()
    try {
      return await db.query(sql, params)
    } finally {
      releaseLock()
    }
  },
}
const rooms = fujiaRoomsStore(pool)

// ───────── 游客：起个名字就进 ─────────
const guests = new Map()
let nextUid = 1
const cookieOf = req =>
  Object.fromEntries(
    (req.headers.cookie || '').split(/;\s*/).flatMap(kv => {
      const i = kv.indexOf('=')
      return i > 0 ? [[kv.slice(0, i), decodeURIComponent(kv.slice(i + 1))]] : []
    }),
  )[COOKIE]
const guestOf = req => guests.get(cookieOf(req) || '') ?? null
async function signUp(name) {
  const uid = nextUid++
  const account = {id: `party-${uid}`, uid, nickname: name}
  await pool.query('INSERT INTO users(id) VALUES($1)', [account.id])
  const token = randomBytes(18).toString('base64url')
  guests.set(token, account)
  return token
}

const readBody = req =>
  new Promise((done, fail) => {
    let size = 0
    const parts = []
    req.on('data', c => {
      size += c.length
      if (size > MAX_BODY) {
        fail(new Error('too large'))
        req.destroy()
      } else parts.push(c)
    })
    req.on('end', () => done(Buffer.concat(parts).toString('utf8')))
    req.on('error', fail)
  })
const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.statusCode = status
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', 'no-store')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}
const redirect = (res, to) => {
  res.statusCode = 303
  res.setHeader('Location', to)
  res.end()
}
/** POST 只认同源：Origin 的主机要和本次请求的主机（或隧道转发来的主机）对上 */
const sameOrigin = req => {
  try {
    const host = new URL(req.headers.origin || '').host
    return host === req.headers.host || host === req.headers['x-forwarded-host']
  } catch {
    return false
  }
}

const namePage = note => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="only dark">
<title>甲天下桌游馆</title><style>
html,body{margin:0;height:100%;background:#07080c;color:#f4f1ea;font:16px/1.5 system-ui,-apple-system,"PingFang SC",sans-serif}
body{display:grid;place-items:center}
form{display:grid;gap:14px;width:min(320px,86vw);padding:28px 24px;border-radius:18px;background:rgba(28,30,36,.92)}
h1{margin:0 0 4px;font-size:22px;font-weight:600;letter-spacing:.08em}
input,button{height:48px;border-radius:12px;border:0;font:inherit;font-size:17px}
input{padding:0 14px;background:#121318;color:inherit;outline:1px solid #2c2f38}
input:focus{outline-color:#c9a24a}
button{background:#e0483d;color:#fff;font-weight:600;cursor:pointer}
p{margin:0;min-height:1.5em;color:#e8907f;font-size:14px}
</style></head><body><form method="post" action="/party/name">
<h1>甲天下桌游馆</h1>
<input name="name" maxlength="12" placeholder="你的名字" autocomplete="nickname" required autofocus>
<button>进馆</button><p>${note}</p></form></body></html>`

async function handle(req, res, next) {
  const url = new URL(req.url || '/', 'http://party')
  const path = url.pathname
  try {
    if (path === '/' || path === '/index.html') {
      if (guestOf(req)) return redirect(res, '/fujia.html')
      return send(res, 200, namePage(''), 'text/html; charset=utf-8')
    }
    if (path === '/party/name' && req.method === 'POST') {
      const name = [...(new URLSearchParams(await readBody(req)).get('name') || '').trim()].slice(0, 12).join('')
      if (!name) return send(res, 200, namePage('先写个名字'), 'text/html; charset=utf-8')
      const token = await signUp(name)
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`)
      return redirect(res, '/fujia.html')
    }
    if (path === '/fujia.html' && !guestOf(req)) return redirect(res, '/')
    if (path.startsWith('/api/')) {
      const m = /^\/api\/fujia\/rooms(?:\/(\d{6}))?$/.exec(path)
      if (!m) return send(res, 404, {code: 'NOT_FOUND'})
      const account = guestOf(req)
      if (!account) return send(res, 401, {code: 'UNAUTHORIZED'})
      if (req.method === 'GET' && !m[1]) return send(res, 200, await rooms.list(account.id))
      if (req.method === 'GET') {
        const int = (k, d) => {
          const n = Number.parseInt(url.searchParams.get(k) ?? '', 10)
          return Number.isFinite(n) ? n : d
        }
        return send(
          res,
          200,
          await rooms.poll(account.id, m[1], int('after', -1), int('v', 0), int('wait', -1), int('idle', Number.NaN)),
        )
      }
      if (req.method !== 'POST' || m[1]) return send(res, 405, {code: 'METHOD'})
      if (!sameOrigin(req)) return send(res, 403, {code: 'ORIGIN'})
      let body = null
      try {
        body = JSON.parse(await readBody(req))
      } catch {}
      return send(res, 200, await rooms.act(account, body))
    }
  } catch (error) {
    console.error('[fujia-party]', error)
    return send(res, 500, {code: 'ERROR'})
  }
  next()
}

const server = await preview({
  configFile: false,
  logLevel: 'warn',
  build: {outDir: dist},
  preview: {host: '0.0.0.0', port, strictPort: true, allowedHosts: true},
  plugins: [{name: 'fujia-party', configurePreviewServer: s => void s.middlewares.use(handle)}],
})

const lan = Object.values(networkInterfaces())
  .flat()
  // 198.18.0.0/15 是代理软件虚拟网卡（TUN）常用段，朋友连不上，不列
  .filter(a => a && a.family === 'IPv4' && !a.internal && !/^198\.1[89]\./.test(a.address))
  .map(a => `http://${a.address}:${port}/`)
console.log(`[fujia-party] 开好了\n  本机    http://127.0.0.1:${port}/\n${lan.map(u => `  局域网  ${u}`).join('\n')}`)

/**
 * 临时公网地址：trycloudflare 会限流（429）或断线，没开成、断了就说原因，隔 30 s 重开，最多 6 次。
 * 走 http2（TCP）：QUIC 走 UDP，开着代理软件虚拟网卡时常连不上边缘，地址拿到了却一直 530。等第一条连接登记上才打印地址。
 */
let tunnel = null
let closing = false
const TRIES = 6
function openTunnel(attempt) {
  const child = spawn(
    'cloudflared',
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  )
  tunnel = child
  let url = '',
    up = false,
    last = '',
    missing = false
  child.on('error', () => {
    missing = true
    console.error('[fujia-party] 没找到 cloudflared：brew install cloudflared 装好再加 --tunnel')
  })
  child.stderr.on('data', chunk => {
    for (const line of String(chunk).split('\n')) {
      const hit = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(line)
      if (hit && !url) {
        url = hit[0]
        // 地址拿到 45 s 还没连上边缘，就关掉重开
        setTimeout(() => {
          if (up || closing) return
          last ||= '45 s 没连上 Cloudflare'
          child.kill('SIGTERM')
        }, 45_000)
      } else if (/Registered tunnel connection/.test(line) && url && !up) {
        up = true
        console.log(`  公网    ${url}/   （发给朋友；关掉本进程地址就失效）`)
      } else if (/ERR|failed|error/i.test(line)) last = line.replace(/^\S+Z\s+/, '').trim()
    }
  })
  child.on('exit', () => {
    if (closing || missing) return
    const why = up ? '公网地址断了' : `公网地址没开成：${last || 'cloudflared 退出'}`
    if (attempt >= TRIES) return console.error(`[fujia-party] ${why}，不再重试；同一 Wi-Fi 的朋友用局域网地址`)
    console.error(`[fujia-party] ${why}，30 s 后重开（${attempt}/${TRIES}）`)
    setTimeout(() => closing || openTunnel(attempt + 1), 30_000)
  })
}
if (args.includes('--tunnel')) openTunnel(1)

function shutdown() {
  if (closing) return
  closing = true
  tunnel?.kill('SIGTERM')
  server.httpServer.close()
  setTimeout(() => process.exit(0), 1000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
