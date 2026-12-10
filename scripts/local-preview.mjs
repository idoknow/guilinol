// 本地完整预览入口：Vite preview 托管 dist/ + 反代 /api 到 Node API（PostgreSQL）+ 反代 /ws 到联机服务（rt/）。
// --hmr：前端改用 Vite 开发服务器（默认端口 5173），改源码热更新、不用构建；用法见 README「本地开发」。
import {execFileSync, spawn} from 'node:child_process'
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs'
import {extname, join, normalize, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createServer, preview} from 'vite'

const hmr = process.argv.includes('--hmr')
// 热更新单独用一个端口：构建版在 localhost 上注册了 service worker，同源时旧 SW 会接管页面、拿旧资源
const webPort = Number(process.env.PORT || (hmr ? 5173 : 8788))
const apiPort = Number(process.env.API_PORT || 3000)
const rtPort = Number(process.env.RT_PORT || 8790)
const databaseUrl = process.env.DATABASE_URL || 'postgres://glol:glol@127.0.0.1:5432/glol'
const origin = process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${webPort}`
const rtSecret = process.env.RT_JOIN_SECRET || 'local-dev-rt-secret'
const hasRt = existsSync(resolve('rt/server-realtime.mjs'))

let rt = null
if (hasRt) {
  rt = spawn(process.execPath, ['rt/server-realtime.mjs'], {
    env: {
      ...process.env,
      PORT: String(rtPort),
      RT_JOIN_SECRET: rtSecret,
      DATABASE_URL: databaseUrl,
    },
    stdio: 'inherit',
  })
  rt.on('exit', code => {
    if (code !== null && code !== 0 && !closing) {
      console.error(`[local-preview] RT exited with code ${code}`)
    }
  })
  for (let i = 0; i < 40; i++) {
    const ok = await fetch(`http://127.0.0.1:${rtPort}/health`)
      .then(r => r.ok)
      .catch(() => false)
    if (ok) break
    if (rt.exitCode !== null) break
    await delay(150)
  }
}

const api = spawn(process.execPath, ['--import', 'tsx', 'server/index.mjs'], {
  env: {
    ...process.env,
    DATABASE_URL: databaseUrl,
    PORT: String(apiPort),
    PUBLIC_ORIGIN: origin,
    EMAIL_DEV_LOG: process.env.EMAIL_DEV_LOG ?? '1',
    ...(hasRt ? {RT_JOIN_SECRET: rtSecret, RT_URL: `http://127.0.0.1:${rtPort}`} : {}),
  },
  stdio: 'inherit',
})

api.on('exit', code => {
  if (code !== null && code !== 0 && !closing) {
    console.error(`[local-preview] API exited with code ${code}`)
    process.exit(code)
  }
})

for (let i = 0; i < 60; i++) {
  const ok = await fetch(`http://127.0.0.1:${apiPort}/api/health`)
    .then(r => r.ok)
    .catch(() => false)
  if (ok) break
  if (api.exitCode !== null) process.exit(api.exitCode || 1)
  await delay(200)
}

const proxy = {
  '/api': `http://127.0.0.1:${apiPort}`,
  ...(hasRt ? {'/ws': {target: `http://127.0.0.1:${rtPort}`, ws: true}} : {}),
}

const server = hmr
  ? await devServer()
  : await preview({
      configFile: false,
      build: {outDir: resolve('dist')},
      preview: {
        host: '127.0.0.1',
        port: webPort,
        strictPort: true,
        proxy,
      },
    })

console.log(
  `[local-preview] Ready on ${origin}${hmr ? ' (HMR)' : ''} (API -> http://127.0.0.1:${apiPort}${hasRt ? `, RT -> ws://127.0.0.1:${rtPort}` : ''}, PG -> ${databaseUrl.replace(/:[^:@]+@/, ':***@')})`,
)

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  if (hmr) void server.close()
  else server.httpServer.close()
  api.kill('SIGTERM')
  rt?.kill('SIGTERM')
  setTimeout(() => process.exit(0), 3000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

/**
 * 热更新模式的前端。/world 优先读 dist/world：构建后处理（bake-dams / split-manifest / hash-world）只作用于 dist，
 * public/world 是未处理的原始数据；没有构建过就退回 public/world 并提示。
 */
async function devServer() {
  const distWorld = resolve('dist/world')
  if (!existsSync(join(distWorld, 'manifest.json')))
    console.warn(
      '[local-preview] 还没有 dist/world，/world 暂时退回 public/world（水坝、manifest 拆分等构建后处理不生效）；另开终端跑一次 npm run build:fast，构建完刷新页面即可，不用重启',
    )
  let sha = ''
  try {
    sha = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()
  } catch {}
  const server = await createServer({
    configFile: resolve('web/vite.config.ts'),
    root: resolve('web'),
    clearScreen: false,
    server: {host: '127.0.0.1', port: webPort, strictPort: true, proxy},
    plugins: [
      {
        name: 'local-preview-hmr',
        configureServer(dev) {
          // 兼容旧链接 /id.html 与无斜杠 /id，统一规范到干净路径 /id/
          dev.middlewares.use((req, res, next) => {
            const raw = req.url || '/'
            const [pathname, query = ''] = raw.split('?')
            if (pathname === '/id' || pathname === '/id.html') {
              res.statusCode = 302
              res.setHeader('Location', `/id/${query ? `?${query}` : ''}`)
              res.end()
              return
            }
            next()
          })
          // 排在 Vite 自己的 public 目录中间件前面；dist 里没有的文件交给 Vite 从 public/world 出
          dev.middlewares.use('/world', serveFiles(distWorld))
          if (sha)
            dev.middlewares.use(`/polyfills/${sha}.js`, (_req, res) => {
              res.setHeader('Content-Type', 'text/javascript')
              res.end(readFileSync(resolve('web/polyfills.js'), 'utf8'))
            })
        },
      },
    ],
  })
  await server.listen()
  return server
}

/** 每次请求都查磁盘，不缓存文件清单：重新构建 dist 后不用重启。 */
function serveFiles(dir) {
  const types = {'.json': 'application/json', '.js': 'text/javascript'}
  return (req, res, next) => {
    const file = normalize(join(dir, decodeURIComponent((req.url || '/').split('?')[0])))
    if (!file.startsWith(dir)) return next()
    let stat
    try {
      stat = statSync(file)
    } catch {
      return next()
    }
    if (!stat.isFile()) return next()
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    res.setHeader('Content-Length', stat.size)
    res.setHeader('Cache-Control', 'no-cache')
    // 构建清空 dist 时文件可能在 stat 之后被删：只结束这个响应，不让进程崩
    const stream = createReadStream(file)
    stream.on('error', () => {
      if (res.headersSent) return res.destroy()
      for (const h of ['Content-Type', 'Content-Length', 'Cache-Control']) res.removeHeader(h)
      next()
    })
    stream.pipe(res)
  }
}
