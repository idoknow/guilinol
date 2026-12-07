// 本地完整预览入口：Vite preview 托管 dist/ + 反代 /api 到 Node API（PostgreSQL）+ 反代 /ws 到联机服务（rt/）。
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {preview} from 'vite'

const webPort = Number(process.env.PORT || 8788)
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

const server = await preview({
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
  `[local-preview] Ready on ${origin} (API -> http://127.0.0.1:${apiPort}${hasRt ? `, RT -> ws://127.0.0.1:${rtPort}` : ''}, PG -> ${databaseUrl.replace(/:[^:@]+@/, ':***@')})`,
)

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  server.httpServer.close()
  api.kill('SIGTERM')
  rt?.kill('SIGTERM')
  setTimeout(() => process.exit(0), 3000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
