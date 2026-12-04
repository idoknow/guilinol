/**
 * net-smooth 的行为验证：把「旧的直接指数平滑」和「新的时间轴插值」放在
 * 同一串带抖动的输入上跑，比较逐帧位置误差。
 *
 * 判据不是「代码看起来对」，而是：在同样抖动下，
 *  - 相邻帧位移的最大跳变显著变小（不瞬移）
 *  - 相邻帧位移的标准差显著变小（不频闪）
 *  - 稳定网络下不引入明显的额外抖动（不能为了平滑牺牲实时感）
 */
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {build} from 'esbuild'

const dir = mkdtempSync(join(tmpdir(), 'glol-net-smooth-'))
const bundle = join(dir, 'bundle.mjs')
const entry = join(dir, 'entry.ts')
writeFileSync(entry, `export * from ${JSON.stringify(join(process.cwd(), 'web/src/net-smooth.ts'))}\n`)

let mod

test.before(async () => {
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node18',
  })
  mod = await import(bundle)
})

test.after(() => rmSync(dir, {recursive: true, force: true}))

const TICK_MS = 50

/** 真实轨迹：匀速直线，服务端按 TICK_MS 采样。 */
const pathAt = t => ({x: t * 5, y: 0, z: 0, yaw: 0, v: 5})

/** 伪随机，固定种子，保证结果可复现。 */
function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * 模拟：服务端每 50ms 发一个包，网络给每个包叠加抖动，可选丢包。
 * 返回 60fps 下每帧渲染出的 x 坐标。
 */
function run(track, jitterMs, dropRate, seconds, seed = 7) {
  const rand = rng(seed)
  const frames = []
  const frameMs = 1000 / 60
  const packets = []
  for (let tick = 1; tick * TICK_MS < seconds * 1000; tick++) {
    if (rand() < dropRate) continue
    const sendAt = tick * TICK_MS
    const jitter = (rand() * 2 - 1) * jitterMs
    packets.push({tick, arriveAt: sendAt + Math.max(4, 50 + jitter), sample: pathAt(sendAt / 1000)})
  }
  packets.sort((a, b) => a.arriveAt - b.arriveAt)

  // 旧的实现：收到即设目标，每帧朝目标做 alpha = 1-exp(-20dt) 的指数平滑
  let targetX = 0
  let oldX = 0
  const alpha = 1 - Math.exp((-20 * frameMs) / 1000)

  let next = 0
  for (let now = 0; now < seconds * 1000; now += frameMs) {
    while (next < packets.length && packets[next].arriveAt <= now) {
      const p = packets[next++]
      targetX = p.sample.x
      if (track) track.receive(p.tick, p.sample, now)
    }
    if (track) {
      track.advance(now, frameMs / 1000)
      const s = track.sample()
      frames.push(s ? s.x : oldX)
    } else {
      oldX += (targetX - oldX) * alpha
      frames.push(oldX)
    }
  }
  return frames
}

/** 相邻帧位移的统计：最大跳变与标准差。 */
function jumps(frames) {
  const d = []
  for (let i = 1; i < frames.length; i++) d.push(Math.abs(frames[i] - frames[i - 1]))
  const mean = d.reduce((a, b) => a + b, 0) / d.length
  const variance = d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length
  return {max: Math.max(...d), sd: Math.sqrt(variance), mean}
}

/** 丢掉启动阶段（缓冲还没填满、播放头还在对齐）。 */
const steady = f => f.slice(60)

/** 记录一次对比，失败时把两个数字都打出来。 */
const report = (label, a, b) => `${label}: old(max=${a.max.toFixed(4)} sd=${a.sd.toFixed(4)}) new(max=${b.max.toFixed(4)} sd=${b.sd.toFixed(4)})`

test('稳定网络：新实现不放大抖动', () => {
  const a = jumps(steady(run(null, 8, 0, 6)))
  const b = jumps(steady(run(mod.createPoseTrack(), 8, 0, 6)))
  assert.ok(b.max <= a.max * 1.3 + 0.002, report('稳定网络', a, b))
  assert.ok(b.sd <= a.sd * 1.3 + 0.002, report('稳定网络标准差', a, b))
})

test('抖动 45ms：不瞬移（最大跳变换小）', () => {
  const a = jumps(steady(run(null, 45, 0, 8)))
  const b = jumps(steady(run(mod.createPoseTrack(), 45, 0, 8)))
  assert.ok(b.max < a.max, report('抖动 45ms', a, b))
})

test('抖动 45ms：不频闪（相邻帧位移标准差变小）', () => {
  const a = jumps(steady(run(null, 45, 0, 8)))
  const b = jumps(steady(run(mod.createPoseTrack(), 45, 0, 8)))
  assert.ok(b.sd < a.sd, report('抖动 45ms 标准差', a, b))
})

test('丢包 8%：缺口不会变成一段追赶式猛冲', () => {
  const a = jumps(steady(run(null, 30, 0.08, 8)))
  const b = jumps(steady(run(mod.createPoseTrack(), 30, 0.08, 8)))
  assert.ok(b.max <= a.max, report('丢包 8%', a, b))
})

test('单帧前进量有上限，不会瞬移', () => {
  const track = mod.createPoseTrack()
  const rand = rng(11)
  let prev = 0
  let maxDelta = 0
  for (let tick = 1; tick <= 200; tick++) {
    const now = tick * TICK_MS + (rand() * 2 - 1) * 40
    track.receive(tick, pathAt(now / 1000), now)
    track.advance(now, TICK_MS / 1000)
    const s = track.sample()
    if (!s) continue
    if (prev) maxDelta = Math.max(maxDelta, Math.abs(s.x - prev))
    prev = s.x
  }
  // 5 m/s、1.1 tick ≈ 0.55 m，留插值余量
  assert.ok(maxDelta < 0.8, `单步前进过大：maxDelta=${maxDelta.toFixed(3)}`)
})

test('tick 倒退（重连）重建时间轴而不是滑到旧位置', () => {
  const track = mod.createPoseTrack()
  for (let tick = 100; tick <= 120; tick++) track.receive(tick, pathAt((tick * TICK_MS) / 1000), tick * TICK_MS)
  track.advance(121 * TICK_MS, TICK_MS / 1000)
  // sample() 返回内部复用缓冲，必须立刻取值
  const beforeX = track.sample().x
  // 服务端重启后 tick 从 5 重新开始
  track.receive(5, {x: 99, y: 0, z: 99, yaw: 0, v: 0}, 130 * TICK_MS)
  track.advance(131 * TICK_MS, TICK_MS / 1000)
  const afterX = track.sample().x
  assert.equal(afterX, 99, '重连后应立刻采用新位置')
  assert.notEqual(beforeX, afterX)
  assert.ok(track.stats().depth <= 2, `重建后缓冲应清空：depth=${track.stats().depth}`)
})

test('迟到包不会把播放头拉回去', () => {
  const track = mod.createPoseTrack()
  for (let tick = 1; tick <= 10; tick++) track.receive(tick, pathAt((tick * TICK_MS) / 1000), tick * TICK_MS)
  track.advance(11 * TICK_MS, TICK_MS / 1000)
  const head = track.stats().playhead
  track.receive(8, pathAt((8 * TICK_MS) / 1000), 10 * TICK_MS + 5)
  assert.equal(track.stats().playhead, head, '播放头不应因迟到包后退')
})

test('长时间没有新包就标记 starving', () => {
  const track = mod.createPoseTrack()
  track.receive(1, pathAt(0), 0)
  assert.equal(track.starving(100), false)
  assert.equal(track.starving(5000), true)
})

test('抖动越大缓冲越深（自适应延迟）', () => {
  const calm = mod.createPoseTrack()
  const noisy = mod.createPoseTrack()
  const rand = rng(3)
  for (let tick = 1; tick <= 120; tick++) {
    const base = tick * TICK_MS
    calm.receive(tick, pathAt(base / 1000), base + (rand() * 2 - 1) * 3)
    noisy.receive(tick, pathAt(base / 1000), base + (rand() * 2 - 1) * 60)
  }
  assert.ok(noisy.stats().jitter > calm.stats().jitter, `抖动估计应更大：calm=${calm.stats().jitter} noisy=${noisy.stats().jitter}`)
  assert.ok(noisy.stats().delayTicks >= calm.stats().delayTicks, `抖动大时延迟应不小于平稳时：calm=${calm.stats().delayTicks} noisy=${noisy.stats().delayTicks}`)
})
