/**
 * 共享时钟 + 每人缓冲的行为验证。
 *
 * 判据不是「代码看起来对」，而是：
 *  - 同样抖动下，相邻帧位移的最大跳变与标准差显著变小（不瞬移、不频闪）
 *  - 稳定网络下不引入额外抖动（不能为了平滑牺牲实时感）
 *  - 所有人用同一个播放头（不同步的根因）
 *  - 载具与人取同一个 tick（车不能和人错开）
 */
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {build} from 'esbuild'
import {encodeRow,packFrames,decodeFrame,FrameQueue} from './pose-wire.mjs'

test('binary positions preserve all fields and share a fractional snapshot tick',()=>{
  const pose={t:'pos',id:'player-1',k:35820384000.5,x:123.456,y:4.125,z:-78.25,yaw:1.25,v:3.75,foot:true,bike:'',bx:123.456,bz:-78.25,byaw:1.25,hb:0,hx:0,hz:0,hyaw:0,mv:1,cr:0,gr:1,dn:0,pn:0,wl:0,hp:100,sc:0,sb:0,sp:0,br:0,ss:1,sd:0,sr:20,bu:'车.s'}
  const row=encodeRow(pose), [single]=packFrames(pose.k,[row]);assert.deepEqual(decodeFrame(single.buffer).players,[pose])
  const json=Buffer.byteLength(JSON.stringify(pose));console.log(`pose bytes JSON=${json} binary=${single.length}`);assert.ok(single.length<json)
  const frames=packFrames(pose.k,Array(200).fill(row));assert.ok(frames.length>1)
  assert.equal(frames.flatMap(frame=>decodeFrame(frame.buffer).players).length,200)
  assert.ok(frames.every(frame=>frame.length<=8192))
})
test('backpressure drops oldest by count and bytes; rejects oversized frame',()=>{
  const queue=new FrameQueue();for(let index=0;index<129;index++)queue.put(index,1)
  assert.equal(queue.shift(),1);assert.equal(queue.put('oversize',8193),false)
  for(let index=0;index<9;index++)queue.put(index,8192)
  assert.equal(queue.bytes,65536);assert.equal(queue.shift(),1)
})
test('recovery is monotone, frame-rate independent, with a speed-dependent hard limit',()=>{
  for(const hz of [30,60,144]){
    const correction=mod.createCorrection();correction.reset(8,0,0,Math.PI*2+.25,20)
    let previous=9
    for(let elapsed=0;elapsed<.25-1e-10;){
      const dt=Math.min(1/hz,.25-elapsed), target={x:0,y:0,z:0,yaw:0};correction.step(dt,target)
      assert.ok(target.x>0 && target.x<previous && target.yaw<.25);previous=target.x;elapsed+=dt
    }
    assert.ok(Math.abs(previous-8*Math.exp(-3))<1e-10);assert.ok(previous/8<.05)
  }
  for(const [error,expected] of [[4.999,4.999],[5,5],[5.001,0],[14.75,0]]){
    const correction=mod.createCorrection();correction.reset(error,0,0,0,0)
    const target={x:0,y:0,z:0,yaw:0};correction.step(0,target);assert.equal(target.x,expected)
  }
})

test('hard position alignment preserves independent shortest-arc yaw decay',()=>{
  const correction=mod.createCorrection()
  correction.reset(14.75,0,0,2*Math.PI-.25,0)
  const target={x:0,y:0,z:0,yaw:0}
  correction.step(.25,target)
  assert.equal(target.x,0)
  assert.ok(Math.abs(target.yaw+.25*Math.exp(-3))<1e-12)
})

const dir = mkdtempSync(join(tmpdir(), 'glol-net-smooth-'))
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
/** 匀速直线：5 m/s。 */
const pathAt = t => ({x: t * 5, y: 0, z: 0, yaw: 0, v: 5})

function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * 模拟：服务端每 50ms 一个包，网络叠加抖动，可选丢包。
 * useClock=false 走旧的「收到即设目标 + 指数平滑」路径。
 */
function run(useClock, jitterMs, dropRate, seconds, seed = 7) {
  const rand = rng(seed)
  const frames = []
  const frameMs = 1000 / 60
  const packets = []
  for (let tick = 1; tick * TICK_MS < seconds * 1000; tick++) {
    if (rand() < dropRate) continue
    const sendAt = tick * TICK_MS
    const arrival = sendAt + Math.max(4, 50 + (rand() * 2 - 1) * jitterMs)
    packets.push({tick, arrival, sample: pathAt(sendAt / 1000)})
  }
  packets.sort((a, b) => a.arrival - b.arrival)

  const clock = useClock ? mod.createSyncClock() : null
  const buffer = useClock ? mod.createPoseBuffer() : null
  let target = 0
  let oldX = 0
  const alpha = 1 - Math.exp((-20 * frameMs) / 1000)
  let next = 0

  for (let now = 0; now < seconds * 1000; now += frameMs) {
    while (next < packets.length && packets[next].arrival <= now) {
      const p = packets[next++]
      target = p.sample.x
      if (useClock) {
        clock.receive(p.tick, now)
        buffer.receive(p.tick, p.sample)
      }
    }
    if (useClock) {
      const tick = clock.advance(now)
      const s = tick === undefined ? null : buffer.at(tick)
      frames.push(s ? s.x : oldX)
    } else {
      oldX += (target - oldX) * alpha
      frames.push(oldX)
    }
  }
  return frames
}

/** 相邻帧位移统计。 */
function jumps(frames) {
  const d = []
  for (let i = 1; i < frames.length; i++) d.push(Math.abs(frames[i] - frames[i - 1]))
  const mean = d.reduce((a, b) => a + b, 0) / d.length
  const variance = d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length
  return {max: Math.max(...d), sd: Math.sqrt(variance)}
}

/** 丢掉启动阶段（缓冲还没填满、播放头还在对齐）。 */
const steady = f => f.slice(60)
const report = (label, a, b) =>
  `${label}: old(max=${a.max.toFixed(4)} sd=${a.sd.toFixed(4)}) new(max=${b.max.toFixed(4)} sd=${b.sd.toFixed(4)})`

test('稳定网络：不放大抖动', () => {
  const a = jumps(steady(run(false, 8, 0, 6)))
  const b = jumps(steady(run(true, 8, 0, 6)))
  assert.ok(b.max <= a.max * 1.3 + 0.002, report('稳定网络', a, b))
  assert.ok(b.sd <= a.sd * 1.3 + 0.002, report('稳定网络标准差', a, b))
})

test('抖动 45ms：不瞬移（最大跳变换小）', () => {
  const a = jumps(steady(run(false, 45, 0, 8)))
  const b = jumps(steady(run(true, 45, 0, 8)))
  assert.ok(b.max < a.max, report('抖动 45ms', a, b))
})

test('抖动 45ms：不频闪（相邻帧位移标准差变小）', () => {
  const a = jumps(steady(run(false, 45, 0, 8)))
  const b = jumps(steady(run(true, 45, 0, 8)))
  assert.ok(b.sd < a.sd, report('抖动 45ms 标准差', a, b))
})

test('丢包 8%：缺口不变成追赶式猛冲', () => {
  const a = jumps(steady(run(false, 30, 0.08, 8)))
  const b = jumps(steady(run(true, 30, 0.08, 8)))
  assert.ok(b.max <= a.max, report('丢包 8%', a, b))
})

test('全场共用一个播放头：两人在同一 tick 上都取到各自的正确插值', () => {
  const clock = mod.createSyncClock()
  const good = mod.createPoseBuffer()
  const poor = mod.createPoseBuffer()
  const rand = rng(5)
  let last = 0
  for (let tick = 1; tick <= 120; tick++) {
    const now = tick * TICK_MS + (rand() * 2 - 1) * 30
    clock.receive(tick, now)
    good.receive(tick, {x: tick * 5, y: 0, z: 0, yaw: 0, v: 5})
    // 另一个人掉了三分之二的包，位置斜率也不同
    if (tick % 3) poor.receive(tick, {x: tick * 2, y: 0, z: 7, yaw: 0, v: 2})
    last = now
  }
  const tick = clock.advance(last + 16)
  assert.ok(Number.isFinite(tick), '播放头必须可用')
  const a = good.at(tick)
  const b = poor.at(tick)
  assert.ok(a && b)

  // 关键断言：两人都必须是「各自相邻样本在这个同一 tick 处的线性插值」。
  // 只断言 a.x !== b.x 是不够的——每人各有一套播放头也能通过。
  const expect = (slope, xoff) => slope * tick + xoff
  assert.ok(Math.abs(a.x - expect(5, 0)) < 1e-6, `好网络的人取错时刻：${a.x} vs ${expect(5, 0)}`)
  // poor 的样本在 tick%3===0 处缺失，插值仍应落在两点连线上
  assert.ok(Math.abs(b.x - expect(2, 0)) < 2, `差网络的人取错时刻：${b.x} vs ${expect(2, 0)}`)
  assert.equal(a.z, 0)
  assert.equal(b.z, 7)
})

test('一个迟到包不会让全场播放头后退', () => {
  const clock = mod.createSyncClock()
  for (let tick = 1000; tick <= 1020; tick++) clock.receive(tick, tick * TICK_MS)
  clock.advance(1021 * TICK_MS)
  const head = clock.position()
  // 某人迟到 450ms 的包：tick 倒退 9 格
  clock.receive(1012, 1021 * TICK_MS + 5)
  assert.equal(clock.position(), head, '迟到包不应重置共享时钟')
  assert.equal(clock.stats().latest, 1020, 'latest 不应被旧包拉回')
})

test('载具和人取同一 tick：两者差值恒定，不会错开', () => {
  const clock = mod.createSyncClock()
  const buf = mod.createPoseBuffer()
  for (let tick = 1; tick <= 40; tick++) {
    const t = tick * TICK_MS
    clock.receive(tick, t)
    buf.receive(tick, {x: tick, y: 0, z: 0, yaw: 0, v: 5, bx: tick + 0.5, bz: 0, byaw: 0, riding: true})
  }
  const tick = clock.advance(40 * TICK_MS + TICK_MS)
  const s = buf.at(tick)
  assert.ok(s, '应能取值')
  assert.equal(s.riding, true)
  assert.ok(Math.abs(s.bx - s.x - 0.5) < 1e-9, `人与车应同源：x=${s.x} bx=${s.bx}`)
})

test('传送后立刻采用新位置，不滑过去', () => {
  const clock = mod.createSyncClock()
  const buf = mod.createPoseBuffer()
  for (let tick = 1; tick <= 20; tick++) {
    clock.receive(tick, tick * TICK_MS)
    buf.receive(tick, pathAt(tick * TICK_MS / 1000))
  }
  // 对应 move() 里位移超过 25m 的处理：清缓冲，让新包成为起点
  buf.clear()
  const jump = 21
  clock.receive(jump, jump * TICK_MS)
  buf.receive(jump, {x: 999, y: 0, z: 999, yaw: 0, v: 0})
  const tick = clock.advance(jump * TICK_MS + TICK_MS)
  const s = buf.at(tick)
  assert.ok(s)
  assert.equal(s.x, 999, '传送后不应还画在旧位置')
})

test('tick 倒退的包被丢弃，不会把全场拉回过去', () => {
  const clock = mod.createSyncClock()
  for (let tick = 1000; tick < 1020; tick++) clock.receive(tick, tick * TICK_MS)
  clock.advance(1020 * TICK_MS)
  // 服务端 tick 是绝对时间，正常不会倒退；倒退只可能是迟到包。
  clock.receive(5, 1021 * TICK_MS)
  const tick = clock.advance(1022 * TICK_MS)
  assert.ok(Number.isFinite(tick), '播放头必须仍然可用')
  assert.equal(clock.stats().latest, 1019, `不应采纳倒退的 tick：${clock.stats().latest}`)
})

test('迟到包不会把播放头拉回去', () => {
  const clock = mod.createSyncClock()
  for (let tick = 1; tick <= 10; tick++) clock.receive(tick, tick * TICK_MS)
  clock.advance(11 * TICK_MS)
  const head = clock.position()
  clock.receive(8, 11 * TICK_MS + 5)
  assert.equal(clock.position(), head, '播放头不应因迟到包后退')
})

test('断流时播放头不来回跳（这是频闪的直接来源）', () => {
  const clock = mod.createSyncClock()
  for (let tick = 1; tick <= 100; tick++) clock.receive(tick, tick * TICK_MS)
  // 之后彻底断流，逐帧推进 3 秒
  const heads = []
  for (let f = 1; f <= 180; f++) heads.push(clock.advance(100 * TICK_MS + f * (1000 / 60)))
  let maxFwd = 0
  let maxBack = 0
  for (let i = 1; i < heads.length; i++) {
    const d = heads[i] - heads[i - 1]
    if (d > maxFwd) maxFwd = d
    if (d < maxBack) maxBack = d
  }
  // 只允许单向前进，不允许倒退；单帧前进也不该跨过外推窗口
  assert.ok(maxBack === 0, `播放头在断流时后退了 ${maxBack.toFixed(2)} tick`)
  assert.ok(maxFwd <= 120 / TICK_MS + 1e-9, `断流时单帧前进过大：${maxFwd.toFixed(2)} tick`)
})

test('抖动越大延迟越深（自适应）', () => {
  const calm = mod.createSyncClock()
  const noisy = mod.createSyncClock()
  const rand = rng(3)
  for (let tick = 1; tick <= 120; tick++) {
    const base = tick * TICK_MS
    calm.receive(tick, base + (rand() * 2 - 1) * 3)
    noisy.receive(tick, base + (rand() * 2 - 1) * 60)
  }
  assert.ok(noisy.stats().jitter > calm.stats().jitter, `抖动估计应更大：${calm.stats().jitter} vs ${noisy.stats().jitter}`)
  assert.ok(noisy.stats().delay >= calm.stats().delay, `延迟应不小于：${calm.stats().delay} vs ${noisy.stats().delay}`)
})

test('同一小数 tick 后到覆盖，过期包不清缓冲', () => {
  const buf = mod.createPoseBuffer()
  buf.receive(15.5, {x: 1, y: 0, z: 0, yaw: 0, v: 0})
  buf.receive(15.5, {x: 2, y: 0, z: 0, yaw: 0, v: 0})
  buf.receive(4, {x: 999, y: 0, z: 0, yaw: 0, v: 0})
  assert.equal(buf.latest(), 15.5)
  assert.equal(buf.at(15.5).x, 2)
})

test('前进 12 tick 不重置，换会话才重置播放头', () => {
  const clock = mod.createSyncClock()
  clock.receive(100, 0)
  const head = clock.advance(0)
  clock.receive(112, 600)
  assert.equal(clock.position(), head)
  clock.reset()
  assert.equal(clock.position(), undefined)
  clock.receive(1, 610)
  assert.equal(clock.stats().latest, 1)
})

test('外推有上限：断流时不会滑出很远', () => {
  const buf = mod.createPoseBuffer()
  for (let tick = 1; tick <= 10; tick++) buf.receive(tick, pathAt(tick * TICK_MS / 1000))
  // 求 2 秒之后的位置（远超 120ms 外推窗口）
  const s = buf.at(10 + 40)
  const last = pathAt((10 * TICK_MS) / 1000).x
  assert.ok(s.x - last < 1, `外推必须封顶：last=${last} got=${s.x}`)
})
