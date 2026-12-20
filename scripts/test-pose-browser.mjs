// node scripts/test-pose-browser.mjs (Playwright Chromium + sibling RT test checkout).
// RT_TEST_DIR may point to another local fixture directory, never a remote endpoint.
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {createHmac, randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {access} from 'node:fs/promises'
import {createServer} from 'node:http'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {chromium} from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
const fixture = resolve(
  process.env.RT_TEST_DIR || resolve(root, '../guilinol-ops-rt-rebuild/private/rt'),
  'pose-load-fixture.mjs',
)
await access(fixture)
const points = [0, 1, 2].map(i => ({uid: 980001 + i, x: i * 3, y: 153, z: 0}))
const secret = randomBytes(32).toString('base64url')
function ticket(uid) {
  const claims = {uid, name: `test${uid}`, exp: Math.floor(Date.now() / 1000) + 45}
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}

// Serve only the two public browser bundles; no dev server, disk output or API proxy.
const {outputFiles} = await build({
  absWorkingDir: root,
  entryPoints: ['web/src/pose-channel.ts', 'web/src/pose.worker.ts'],
  bundle: true,
  format: 'esm',
  outdir: 'out',
  write: false,
})
const files = new Map(outputFiles.map(file => [`/${file.path.split('/').pop()}`, file.contents]))
const http = createServer((req, res) => {
  if (req.url === '/')
    return res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><title>pose</title>')
  if (!files.has(req.url)) return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type': 'text/javascript'}).end(files.get(req.url))
})

async function exercise({url, clients}) {
  const {poseChannel} = await import('/pose-channel.js')
  const errors = []
  const peers = clients.map(({point, ticket}) => {
    const worker = new Worker('/pose.worker.js', {type: 'module'})
    const peer = {point, rows: [], frames: 0, step: 0, closes: []}
    const channel = poseChannel(
      worker,
      (id, {k, x, z}, at) => {
        if (!(at > 0 && at <= performance.now() && Number.isFinite(k))) errors.push('bad receive time or tick')
        peer.rows.push({id, k, x, z})
      },
      () => errors.push(`worker failure ${point.uid}`),
    )
    peer.connect = () => {
      peer.me = null
      const ws = new WebSocket(url)
      peer.ws = ws
      ws.binaryType = 'arraybuffer'
      ws.onopen = () =>
        ws.send(
          JSON.stringify({t: 'join', ticket, caps: ['roster3', 'vstate1', 'pose1'], vmode: 'foot', arrival: 'restore'}),
        )
      ws.onclose = e => {
        channel.invalidate()
        peer.closes.push(e.code)
      }
      ws.onerror = () => errors.push(`socket error ${point.uid}`)
      ws.onmessage = ({data}) => {
        if (data instanceof ArrayBuffer) {
          peer.frames++
          channel.push(data, performance.now())
          return
        }
        const msg = JSON.parse(data)
        if (msg.t === 'welcome') peer.me = msg.me
        if (['error', 'pos', 'banned'].includes(msg.t)) errors.push(`${point.uid}: unexpected ${msg.t}`)
      }
    }
    peer.dispose = () => {
      channel.close()
      peer.ws?.close(1000)
    }
    return peer
  })
  async function until(label, ready) {
    const end = performance.now() + 5000
    for (;;) {
      if (errors.length) throw Error(errors.join(', '))
      if (ready()) return
      if (performance.now() > end)
        throw Error(`${label}: ${JSON.stringify(peers.map(p => [p.me?.id, p.frames, p.closes, p.rows.slice(-2)]))}`)
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
  async function phase(label) {
    const start = peers.map(p => p.step)
    for (const p of peers) {
      p.rows = []
      p.frames = 0
    }
    // Distinct lanes and non-overlapping offsets exclude old snapshots after resume.
    const timer = setInterval(() => {
      for (const p of peers)
        if (p.ws.readyState === WebSocket.OPEN) {
          p.ws.send(
            JSON.stringify({
              t: 'pos',
              x: p.point.x,
              y: p.point.y,
              z: ++p.step / 10,
              yaw: 0,
              v: 2,
              gr: 1,
              mv: 1,
              foot: true,
              bike: '',
              bx: 0,
              bz: 0,
              byaw: 0,
            }),
          )
        }
    }, 50)
    function matrix() {
      return peers.map(observer =>
        peers.map((sender, i) => {
          if (sender === observer) return null
          const rows = observer.rows.filter(
            row =>
              row.id === sender.me.id &&
              row.x === sender.point.x &&
              row.z > start[i] / 10 &&
              row.z <= sender.step / 10 + 0.001,
          )
          return Math.min(new Set(rows.map(r => r.k)).size, new Set(rows.map(r => r.z)).size)
        }),
      )
    }
    try {
      await until(
        label,
        () =>
          peers.every(p => p.frames >= 5) &&
          matrix()
            .flat()
            .every(n => n === null || n >= 5),
      )
      return {frames: peers.map(p => p.frames), distinctUpdates: matrix()}
    } finally {
      clearInterval(timer)
    }
  }
  try {
    for (const p of peers) p.connect()
    await until('join', () => peers.every(p => p.me))
    const ids = peers.map(p => p.me.id)
    if (new Set(ids).size !== peers.length || peers.some(p => !p.me.id || p.me.uid !== p.point.uid || p.me.resumed))
      throw Error('bad initial identity')
    const before = await phase('before')
    const target = peers[1]
    target.ws.close() // No status code: resumable close; keep the same channel and Worker.
    await until('disconnect', () => target.closes.length === 1)
    target.connect()
    await until('rejoin', () => target.me)
    if (!target.me.resumed || target.me.id !== ids[1] || target.me.uid !== target.point.uid)
      throw Error('session not resumed')
    const after = await phase('after')
    if (peers.some(p => p.ws.readyState !== WebSocket.OPEN || p.closes.length !== Number(p === target)))
      throw Error('unexpected disconnect')
    return {before, closeCode: target.closes[0], resumed: target.me.resumed, after}
  } finally {
    for (const p of peers) p.dispose()
  }
}

const browser = await chromium.launch({channel: 'chromium', args: ['--disable-background-networking']})
let child
try {
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(`http://127.0.0.1:${http.address().port}/`)
  child = fork(fixture, [], {cwd: resolve(fixture, '..'), env: {NODE_ENV: 'test'}, execArgv: [], silent: true})
  child.stderr.pipe(process.stderr, {end: false})
  const listening = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => reject(Error(`RT fixture exited: ${code}`)))
    const lines = createInterface({input: child.stdout})
    lines.on('line', line => {
      if (process.env.DEBUG_POSE) console.error(line)
      const match = /联机服务已启动\s+ws:\/\/127\.0\.0\.1:(\d+)\/ws$/.exec(line)
      if (match && Number(match[1]) > 0) resolve(Number(match[1]))
    })
    AbortSignal.timeout(35000).onabort = () => reject(Error('RT fixture startup timeout'))
  })
  child.send({points, secret})
  const port = await listening
  const result = await page.evaluate(exercise, {
    url: `ws://127.0.0.1:${port}/ws`,
    clients: points.map(point => ({point, ticket: ticket(point.uid)})),
  })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({chromium: browser.version(), ...result}))
} finally {
  child?.kill()
  http.close()
  await browser.close()
}
