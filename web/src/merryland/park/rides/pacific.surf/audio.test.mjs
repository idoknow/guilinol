import assert from 'node:assert/strict'
import test from 'node:test'
import {PEARL_SCALE, SPLASH_HEAR, createSurfAudio} from './audio.ts'
import {oneShotGain} from '../../audio/oneshot.ts'

// ── 假 AudioContext：只记「建了哪些节点、发声源何时起停、参数排了哪些事件」 ──
class Param {
  constructor(v = 0) {
    this.value = v
    this.events = []
  }
  setValueAtTime(v, t) {
    this.events.push(['set', v, t])
    return this
  }
  exponentialRampToValueAtTime(v, t) {
    assert.ok(v > 0, '指数包络目标必须 > 0')
    this.events.push(['exp', v, t])
    return this
  }
  linearRampToValueAtTime(v, t) {
    this.events.push(['lin', v, t])
    return this
  }
  setTargetAtTime(v, t, c) {
    assert.ok(c > 0, 'setTargetAtTime 时间常数必须 > 0')
    this.events.push(['target', v, t, c])
    return this
  }
}
class Node {
  constructor(ctx, kind) {
    this.ctx = ctx
    this.kind = kind
    this.disconnected = 0
    ctx.nodes.push(this)
  }
  connect(d) {
    return d
  }
  disconnect() {
    this.disconnected++
  }
  addEventListener() {}
}
class Src extends Node {
  constructor(ctx, kind) {
    super(ctx, kind)
    this.frequency = new Param(440)
    this.startAt = null
    this.stopAt = null
    this.stopped = 0
  }
  start(t = 0) {
    this.startAt = t
    this.ctx.starts.push({kind: this.kind, t})
  }
  stop(t) {
    this.stopAt = t ?? null
    this.stopped++
  }
}
function fakeCtx(state = 'running') {
  const ctx = {
    state,
    currentTime: 0,
    sampleRate: 8000,
    nodes: [],
    starts: [],
    bufferCreates: 0,
    destination: {},
    createGain: () => Object.assign(new Node(ctx, 'gain'), {gain: new Param(1)}),
    createBiquadFilter: () =>
      Object.assign(new Node(ctx, 'filter'), {frequency: new Param(350), Q: new Param(1), type: 'lowpass'}),
    createOscillator: () => Object.assign(new Src(ctx, 'osc'), {type: 'sine'}),
    createBufferSource: () => Object.assign(new Src(ctx, 'buf'), {buffer: null, loop: false}),
    createBuffer: (_c, n) => {
      ctx.bufferCreates++
      return {getChannelData: () => new Float32Array(n)}
    },
  }
  return ctx
}
const on = {muted: () => false, hidden: () => false, activated: () => true}
const allSounds = s => [
  () => s.chainTick(0.5),
  () => s.volcanoRumble(0.7),
  () => s.perfectDrop(),
  () => s.splashdown(1),
  () => s.pearlPickup(2, 'normal'),
  () => s.pearlPickup(2, 'gold'),
  () => s.pearlPickup(2, 'relic'),
  () => s.ringBoost(3),
  () => s.turboIgnite(),
  () => s.waveGrab(false),
  () => s.waveGrab(true),
  () => s.feverStart(),
  () => s.archFinale(false),
  () => s.archFinale(true),
  () => s.stampSeal('B'),
  () => s.stampSeal('SSS'),
  () => s.coinSpend(),
  () => s.gachaReveal(false),
  () => s.gachaReveal(true),
  () => s.boardTouch(),
]

test('14 个音效全部出声：当下起声、返回正增益、首源只提前 5 ms', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const s = createSurfAudio({...on, context: () => ac})
  for (const fire of allSounds(s)) {
    const n = ac.starts.length
    assert.ok(fire() > 0)
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0)
    for (const x of mine) assert.ok(x.t >= 3 && x.t < 6, `起声在当下、短：${x.t.toFixed(3)}`)
    assert.ok(Math.abs(mine[0].t - 3.005) < 1e-9, '首个源只提前 5 ms 排进时间线')
  }
  s.dispose()
})

test('静音 / 后台 / 未激活 / ctx 非 running / 无 ctx：全部静默且不建节点', () => {
  const cases = [
    {muted: () => true, hidden: () => false, activated: () => true, state: 'running'},
    {muted: () => false, hidden: () => true, activated: () => true, state: 'running'},
    {muted: () => false, hidden: () => false, activated: () => false, state: 'running'},
    {muted: () => false, hidden: () => false, activated: () => true, state: 'suspended'},
  ]
  for (const c of cases) {
    const ac = fakeCtx(c.state)
    const s = createSurfAudio({...c, context: () => ac})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    assert.equal(ac.nodes.length, 0)
    s.dispose()
  }
  const none = createSurfAudio({...on, context: () => null})
  for (const fire of allSounds(none)) assert.equal(fire(), 0)
  none.dispose()
})

test('chainTick / volcanoRumble：progress 与 intensity 越满越响', () => {
  const ac = fakeCtx()
  const s = createSurfAudio({...on, context: () => ac})
  const t0 = s.chainTick(0)
  const t1 = s.chainTick(1)
  assert.ok(t0 > 0 && t1 > t0, '爬坡越深越紧迫')
  const v0 = s.volcanoRumble(0)
  const v1 = s.volcanoRumble(1)
  assert.ok(v0 > 0 && v1 > v0)
  assert.ok(s.volcanoRumble(5) <= 1, 'intensity 封顶')
  s.dispose()
})

test('splashdown：power 档位、dist 岸边远听衰减（refM=10 / radiusM=90）', () => {
  assert.equal(SPLASH_HEAR.refM, 10)
  assert.equal(SPLASH_HEAR.radiusM, 90)
  const ac = fakeCtx()
  const s = createSurfAudio({...on, context: () => ac})
  const g1 = s.splashdown(1)
  assert.ok(s.splashdown(0.4) < g1, '力度小更轻')
  assert.equal(s.splashdown(1, 10), g1, '满响半径内全响')
  const mid = s.splashdown(1, 45)
  assert.ok(mid > 0 && mid < g1)
  assert.equal(mid, oneShotGain(45, 10, 90))
  const n = ac.nodes.length
  assert.equal(s.splashdown(1, 91), 0, '最远听距外不出声')
  assert.equal(ac.nodes.length, n, '一个节点都不建')
  s.dispose()
})

test('pearlPickup：五声音阶随 combo 递升封顶，gold 叠泛音、relic 叠三连琶音', () => {
  const ac = fakeCtx()
  const s = createSurfAudio({...on, context: () => ac})
  const firstFreq = combo => {
    const n = ac.nodes.length
    s.pearlPickup(combo, 'normal')
    return ac.nodes.slice(n).find(x => x.kind === 'osc').frequency.events[0][1]
  }
  const freqs = []
  for (let combo = 0; combo < PEARL_SCALE.length; combo++) freqs.push(firstFreq(combo))
  assert.deepEqual(freqs, [...PEARL_SCALE])
  assert.equal(firstFreq(99), PEARL_SCALE[PEARL_SCALE.length - 1], 'combo 封顶 G6')
  assert.equal(firstFreq(-3), PEARL_SCALE[0], '负 combo 落在 C5')
  const count = rarity => {
    const n = ac.starts.length
    s.pearlPickup(2, rarity)
    return ac.starts.length - n
  }
  const normal = count('normal')
  assert.equal(count('gold'), normal + 2, 'gold 叠双倍高频泛音')
  assert.equal(count('relic'), normal + 3, 'relic 叠三连璀璨琶音')
  s.dispose()
})

test('stampSeal / archFinale / gachaReveal / waveGrab：高档位叠更多声部', () => {
  const ac = fakeCtx()
  const s = createSurfAudio({...on, context: () => ac})
  const count = fire => {
    const n = ac.starts.length
    fire()
    return ac.starts.length - n
  }
  const b = count(() => s.stampSeal('B'))
  const cS = count(() => s.stampSeal('S'))
  const cSS = count(() => s.stampSeal('SS'))
  const cSSS = count(() => s.stampSeal('SSS'))
  assert.ok(cS > b && cSS > cS && cSSS > cSS, 'S 起叠凯旋音阶、越高越长')
  assert.ok(count(() => s.archFinale(true)) > count(() => s.archFinale(false)), 'royal 更绚丽')
  assert.ok(count(() => s.gachaReveal(true)) > count(() => s.gachaReveal(false)), 'SSR 更辉煌')
  assert.ok(count(() => s.waveGrab(true)) > count(() => s.waveGrab(false)), '命中叠亮金叮')
  s.dispose()
})

test('白噪缓冲按 ctx 缓存：多音效共用零重复分配', () => {
  const ac = fakeCtx()
  const s = createSurfAudio({...on, context: () => ac})
  s.splashdown(1)
  s.volcanoRumble(1)
  s.waveGrab(true)
  s.turboIgnite()
  s.archFinale(true)
  s.splashdown(0.6, 30)
  assert.equal(ac.bufferCreates, 1, '整个 ctx 只分配一次白噪')
  const ac2 = fakeCtx()
  const s2 = createSurfAudio({...on, context: () => ac2})
  s2.splashdown(1)
  assert.equal(ac2.bufferCreates, 1, '另一个 ctx 各自一份')
  s.dispose()
  s2.dispose()
})

test('默认静音开关走 localStorage（glol.rideSoundMuted = 1）', () => {
  const prev = globalThis.localStorage
  const store = new Map([['glol.rideSoundMuted', '1']])
  globalThis.localStorage = {getItem: k => store.get(k) ?? null}
  try {
    const ac = fakeCtx()
    const s = createSurfAudio({context: () => ac, hidden: () => false, activated: () => true})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    assert.equal(ac.nodes.length, 0)
    store.delete('glol.rideSoundMuted')
    assert.ok(s.pearlPickup(0, 'gold') > 0, '解除静音即恢复')
    s.dispose()
  } finally {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
})

test('dispose：干净收尾，重复调用与后续调用都安全', () => {
  const ac = fakeCtx()
  const s = createSurfAudio({...on, context: () => ac})
  s.splashdown(1)
  s.archFinale(true)
  s.feverStart()
  assert.doesNotThrow(() => s.dispose())
  assert.doesNotThrow(() => s.dispose())
  for (const fire of allSounds(s)) assert.doesNotThrow(() => fire())
  assert.doesNotThrow(() => s.dispose())
})
