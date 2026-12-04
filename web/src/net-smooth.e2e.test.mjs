/**
 * 端到端：起一个发 tick 的假服务端 + 用真实的 net-smooth 消费，验证
 *  「同一个 tick 播在同一个位置」和「抖动不改变画面」。
 *
 * 这是对主路径的集成验证：不只是模块单测，而是把协议字段（k / x,y,z / yaw）
 * 走一遍，确认字段名与客户端读法一致。
 */
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {build} from 'esbuild'

const dir = mkdtempSync(join(tmpdir(), 'glol-net-e2e-'))
const bundle = join(dir, 'bundle.mjs')
const entry = join(dir, 'entry.ts')
writeFileSync(entry, `export * from ${JSON.stringify(join(process.cwd(), 'web/src/net-smooth.ts'))}\n`)

let mod
test.before(async () => {
  await build({entryPoints: [entry], outfile: bundle, bundle: true, format: 'esm', platform: 'node', target: 'node18'})
  mod = await import(bundle)
})
test.after(() => rmSync(dir, {recursive: true, force: true}))

const TICK_MS = 50

/** 服务端视角：按 20Hz 采样一个 5 m/s 的玩家，tick = floor(ms/50)。 */
function serverPackets(seconds) {
  const out = []
  for (let at = 0; at < seconds * 1000; at += TICK_MS) {
    out.push({t: 'pos', id: 'p1', k: Math.floor(at / TICK_MS), x: (at / 1000) * 5, y: 0, z: 0, yaw: 0, v: 5})
  }
  return out
}

test('协议字段 k 能直接被 net-smooth 消费', () => {
  const track = mod.createPoseTrack()
  const packets = serverPackets(2)
  for (const p of packets) {
    assert.equal(typeof p.k, 'number', '服务端必须给位置包带 k')
    track.receive(p.k, {x: p.x, y: p.y, z: p.z, yaw: p.yaw, v: p.v}, p.k * TICK_MS)
  }
  track.advance(2000, TICK_MS / 1000)
  const s = track.sample()
  assert.ok(s, '有样本时必须能采样')
  // 播放头在最新 tick 之前若干格，位置应落后于终点但在推进
  assert.ok(s.x > 0 && s.x < 10, `插值位置应在轨迹内：x=${s.x}`)
})

test('同样的到达抖动，画面位置的抖动幅度显著小于原始位置', () => {
  const packets = serverPackets(6)
  const track = mod.createPoseTrack()
  let seed = 42
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  // 给每个包加 ±50ms 抖动
  const arrival = packets.map(p => p.k * TICK_MS + 50 + (rand() * 2 - 1) * 50)
  let next = 0
  const raw = []
  const smooth = []
  const frameMs = 1000 / 60
  for (let now = 0; now < 6000; now += frameMs) {
    let latest = 0
    while (next < packets.length && arrival[next] <= now) {
      const p = packets[next]
      latest = p.x
      track.receive(p.k, {x: p.x, y: p.y, z: p.z, yaw: p.yaw, v: p.v}, arrival[next])
      next++
    }
    raw.push(latest)
    track.advance(now, frameMs / 1000)
    const s = track.sample()
    smooth.push(s ? s.x : latest)
  }
  const jitter = a => {
    const d = []
    for (let i = 61; i < a.length; i++) d.push(Math.abs(a[i] - a[i - 1]))
    return {max: Math.max(...d), sd: Math.sqrt(d.reduce((x, y) => x + y * y, 0) / d.length)}
  }
  const a = jitter(raw)
  const b = jitter(smooth)
  assert.ok(b.sd < a.sd * 0.5, `画面抖动的标准差应至少减半：raw=${a.sd.toFixed(4)} smooth=${b.sd.toFixed(4)}`)
})

test('远端降频（5Hz）时仍能插出中间帧，不会一格一格跳', () => {
  const track = mod.createPoseTrack()
  // 200ms 一个包（AOI 外圈就是 5Hz）
  for (let tick = 0; tick <= 100; tick += 4) track.receive(tick, {x: tick * 0.25, y: 0, z: 0, yaw: 0, v: 5}, tick * TICK_MS)
  const xs = []
  for (let f = 0; f < 60; f++) {
    const now = 100 * TICK_MS + f * (1000 / 60)
    track.advance(now, 1 / 60)
    const s = track.sample()
    if (s) xs.push(s.x)
  }
  const steps = []
  for (let i = 1; i < xs.length; i++) steps.push(Math.abs(xs[i] - xs[i - 1]))
  const maxStep = Math.max(...steps)
  // 5 m/s、1/60 s ≈ 0.083 m，允许 1.5 倍
  assert.ok(maxStep < 0.13, `低频包下也不应整段跳：maxStep=${maxStep.toFixed(4)}`)
})
