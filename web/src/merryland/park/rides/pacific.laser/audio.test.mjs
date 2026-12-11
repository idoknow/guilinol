import assert from 'node:assert/strict'
import test from 'node:test'
import {BEACON_NOTES, LASER_HIT_SCALE, createLaserAudio} from './audio.ts'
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
    buffers: 0,
    destination: {},
    createGain: () => Object.assign(new Node(ctx, 'gain'), {gain: new Param(1)}),
    createBiquadFilter: () =>
      Object.assign(new Node(ctx, 'filter'), {frequency: new Param(350), Q: new Param(1), type: 'lowpass'}),
    createOscillator: () => Object.assign(new Src(ctx, 'osc'), {type: 'sine'}),
    createBufferSource: () => Object.assign(new Src(ctx, 'buf'), {buffer: null, loop: false}),
    createBuffer: (_c, n) => {
      ctx.buffers++
      return {getChannelData: () => new Float32Array(n)}
    },
  }
  return ctx
}
const on = {muted: () => false, hidden: () => false, activated: () => true}
const allSounds = s => [
  () => s.fire(0, false),
  () => s.fire(4, true, 12),
  () => s.hit(0, false, true),
  () => s.hit(6, true, true),
  () => s.hit(2, true, false),
  () => s.gotHit(),
  () => s.boost(),
  () => s.overdrive(),
  () => s.pickup('core'),
  () => s.pickup('triple'),
  () => s.pickup('shield'),
  () => s.pickup('bounty'),
  () => s.shieldBreak(),
  () => s.volcanoErupt(),
  () => s.volcanoKill(),
  () => s.beacon(0),
  () => s.beacon(1),
  () => s.beacon(2),
  () => s.shopReveal('classic'),
  () => s.shopReveal('rare'),
  () => s.shopReveal('epic'),
  () => s.shopReveal('legend'),
  () => s.victory(1, false),
  () => s.victory(2, false),
  () => s.victory(3, false),
  () => s.victory(5, false),
  () => s.victory(4, true),
]

test('12 种音效全部出声：当下起声、返回正增益、源都有排停', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const s = createLaserAudio({...on, context: () => ac})
  for (const fire of allSounds(s)) {
    const n = ac.starts.length
    assert.ok(fire() > 0)
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0)
    for (const x of mine) assert.ok(x.t >= 3 && x.t < 6, `起声在当下、短：${x.t.toFixed(3)}`)
    assert.ok(Math.abs(mine[0].t - 3.005) < 1e-9, '首个源只提前 5 ms 排进时间线')
    const srcs = ac.nodes.filter(x => x instanceof Src).slice(-mine.length)
    for (const x of srcs) assert.ok(x.stopAt !== null && x.stopAt > x.startAt, '每个发声源都排了 stop')
  }
  s.dispose()
})

test('fire：combo 每层 +45 Hz 封顶 +360，负 combo 落回基础音', () => {
  const ac = fakeCtx()
  const s = createLaserAudio({...on, context: () => ac})
  const firstFreq = combo => {
    const n = ac.nodes.length
    s.fire(combo, false)
    const osc = ac.nodes.slice(n).find(x => x.kind === 'osc')
    return osc.frequency.events[0][1]
  }
  assert.equal(firstFreq(0), 1100)
  assert.equal(firstFreq(1), 1145)
  assert.equal(firstFreq(3), 1235)
  assert.equal(firstFreq(8), 1460, '8 层封顶 +360')
  assert.equal(firstFreq(99), 1460, 'combo 封顶')
  assert.equal(firstFreq(-5), 1100, '负 combo 落回基础')
  const sweep = ac.nodes.filter(x => x.kind === 'osc')[0]
  assert.ok(
    sweep.frequency.events.some(e => e[0] === 'exp' && e[1] === 240),
    '啸叫下扫到 240 Hz',
  )
  s.dispose()
})

test('fire：triple 叠双侧谐波（+15 ms 微延迟），dist 走端口距离衰减', () => {
  const ac = fakeCtx()
  ac.currentTime = 1
  const s = createLaserAudio({...on, context: () => ac})
  const count = triple => {
    const n = ac.starts.length
    s.fire(2, triple)
    return ac.starts.length - n
  }
  const single = count(false)
  assert.equal(count(true), single + 2, 'triple 恰好多两根双侧谐波')
  const delayed = ac.starts.filter(x => Math.abs(x.t - (1.005 + 0.015)) < 1e-9)
  assert.equal(delayed.length, 2, '双侧谐波 +15 ms 微延迟')
  const full = s.fire(0, false)
  assert.ok(full > 0)
  assert.equal(s.fire(0, false, 2), full, '满响半径内全响')
  assert.equal(s.fire(0, false, 20), full * oneShotGain(20), '往外按端口曲线衰减')
  const n = ac.nodes.length
  assert.equal(s.fire(0, false, 41), 0, '最远听距外不出声')
  assert.equal(ac.nodes.length, n, '一个节点都不建')
  s.dispose()
})

test('hit：mine 按五声音阶随 combo 递升封顶，crit 叠金属和弦', () => {
  const ac = fakeCtx()
  const s = createLaserAudio({...on, context: () => ac})
  const firstFreq = (combo, mine) => {
    const n = ac.nodes.length
    s.hit(combo, false, mine)
    return ac.nodes.slice(n).find(x => x.kind === 'osc').frequency.events[0][1]
  }
  const freqs = []
  for (let combo = 0; combo < LASER_HIT_SCALE.length; combo++) freqs.push(firstFreq(combo, true))
  assert.deepEqual(freqs, [...LASER_HIT_SCALE])
  assert.equal(firstFreq(99, true), LASER_HIT_SCALE[LASER_HIT_SCALE.length - 1], 'combo 封顶 E6')
  assert.equal(firstFreq(-2, true), LASER_HIT_SCALE[0], '负 combo 落 C5')
  assert.notEqual(firstFreq(3, false), LASER_HIT_SCALE[3], '非 mine 不走音阶')
  const count = crit => {
    const n = ac.starts.length
    s.hit(2, crit, true)
    return ac.starts.length - n
  }
  assert.equal(count(true), count(false) + 3, 'crit 叠三音金属和弦')
  s.dispose()
})

test('beacon：0.14 s 后铜钟回响，phase 0/1/2 对应不同音高、越界钳制', () => {
  const ac = fakeCtx()
  ac.currentTime = 2
  const s = createLaserAudio({...on, context: () => ac})
  const bellFreq = phase => {
    const n = ac.nodes.length
    s.beacon(phase)
    const oscs = ac.nodes.slice(n).filter(x => x.kind === 'osc')
    const bell = oscs.find(x => Math.abs(x.startAt - (2.005 + 0.14)) < 1e-9)
    assert.ok(bell, '0.14 s 后有共振铜钟')
    return bell.frequency.events[0][1]
  }
  assert.equal(bellFreq(0), BEACON_NOTES[0])
  assert.equal(bellFreq(1), BEACON_NOTES[1])
  assert.equal(bellFreq(2), BEACON_NOTES[2])
  assert.equal(bellFreq(9), BEACON_NOTES[2], 'phase 越界钳到最高')
  assert.equal(bellFreq(-1), BEACON_NOTES[0], '负 phase 钳到最低')
  s.dispose()
})

test('pickup / shopReveal / victory：分支结构各自正确', () => {
  const ac = fakeCtx()
  const s = createLaserAudio({...on, context: () => ac})
  const count = fire => {
    const n = ac.starts.length
    assert.ok(fire() > 0)
    return ac.starts.length - n
  }
  assert.equal(
    count(() => s.pickup('core')),
    3,
    'core 双音上行 + 泛音',
  )
  assert.equal(
    count(() => s.pickup('triple')),
    9,
    'triple 三连 ×（基音 + 泛音 + 上膛咔）',
  )
  assert.equal(
    count(() => s.pickup('shield')),
    4,
    'shield 四音展开和弦',
  )
  assert.equal(
    count(() => s.pickup('bounty')),
    10,
    'bounty 五音琶音 ×（基音 + 金属泛音）',
  )
  const classic = count(() => s.shopReveal('classic'))
  const rare = count(() => s.shopReveal('rare'))
  const epic = count(() => s.shopReveal('epic'))
  const legend = count(() => s.shopReveal('legend'))
  assert.ok(classic < rare && rare < epic && epic < legend, '稀有度越高越盛大')
  assert.ok(legend >= 13, 'legend 铜钟 + 五音鎏金琶音')
  assert.equal(
    count(() => s.victory(1, false)),
    5,
    '冠军铜管四连音 + 高八度 shimmer',
  )
  assert.equal(
    count(() => s.victory(4, true)),
    5,
    '船长同享凯旋四连音',
  )
  assert.equal(
    count(() => s.victory(2, false)),
    12,
    '2-3 名两组欢呼和弦',
  )
  assert.equal(
    count(() => s.victory(3, false)),
    12,
  )
  assert.equal(
    count(() => s.victory(7, false)),
    2,
    '其余柔和收尾双音',
  )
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
    const s = createLaserAudio({...c, context: () => ac})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    assert.equal(ac.nodes.length, 0, '一个节点都不建')
    assert.equal(ac.buffers, 0, '噪声 buffer 也不建')
    s.dispose()
  }
  const none = createLaserAudio({...on, context: () => null})
  for (const fire of allSounds(none)) assert.equal(fire(), 0)
  assert.doesNotThrow(() => none.dispose())
})

test('默认静音开关走 localStorage（glol.rideSoundMuted = 1）', () => {
  const prev = globalThis.localStorage
  const store = new Map([['glol.rideSoundMuted', '1']])
  globalThis.localStorage = {getItem: k => store.get(k) ?? null}
  try {
    const ac = fakeCtx()
    const s = createLaserAudio({context: () => ac, hidden: () => false, activated: () => true})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    assert.equal(ac.nodes.length, 0)
    store.delete('glol.rideSoundMuted')
    assert.ok(s.fire(0, false) > 0, '解除静音即恢复')
    s.dispose()
  } finally {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
})

test('噪声 buffer 每 ctx 缓存一份，dispose 清空后重建', () => {
  const ac = fakeCtx()
  const s = createLaserAudio({...on, context: () => ac})
  s.fire(0, false)
  assert.equal(ac.buffers, 1)
  s.gotHit()
  s.volcanoKill()
  s.pickup('triple')
  assert.equal(ac.buffers, 1, '同一 ctx 复用缓存噪声')
  s.dispose()
  s.fire(0, false)
  assert.equal(ac.buffers, 2, 'dispose 清缓存后重新合成')
  s.dispose()
})

test('dispose：掐断在响的源、断开总推子，重复调用与后续调用都安全', () => {
  const ac = fakeCtx()
  const s = createLaserAudio({...on, context: () => ac})
  s.overdrive()
  s.volcanoErupt()
  s.victory(1, true)
  const master = ac.nodes.find(x => x.kind === 'gain')
  const srcs = ac.nodes.filter(x => x instanceof Src)
  assert.ok(srcs.length > 0)
  assert.doesNotThrow(() => s.dispose())
  for (const x of srcs) assert.ok(x.stopped > 0, '在响的源全部被 stop')
  assert.ok(master.disconnected > 0, '总推子被 disconnect')
  assert.doesNotThrow(() => s.dispose())
  assert.ok(s.fire(1, true) > 0, 'dispose 后还能再播（惰性重建总推子）')
  assert.doesNotThrow(() => s.dispose())
  const fresh = createLaserAudio({...on, context: () => ac})
  assert.doesNotThrow(() => fresh.dispose(), '没播过直接 dispose 也安全')
})

test('边界输入不抛异常：极端 combo / phase / rank 全钳制', () => {
  const ac = fakeCtx()
  const s = createLaserAudio({...on, context: () => ac})
  assert.doesNotThrow(() => {
    for (const combo of [-1e9, 1e9, 0.5]) {
      s.fire(combo, true)
      s.hit(combo, true, true)
    }
    s.beacon(1e9)
    s.beacon(-1e9)
    s.victory(-3, false)
    s.victory(1e9, false)
  })
  s.dispose()
})
