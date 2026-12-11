import assert from 'node:assert/strict'
import test from 'node:test'
import {FIREWORK_HEAR, RING_SCALE, createFlyingAudio} from './audio.ts'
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
    destination: {},
    createGain: () => Object.assign(new Node(ctx, 'gain'), {gain: new Param(1)}),
    createBiquadFilter: () =>
      Object.assign(new Node(ctx, 'filter'), {frequency: new Param(350), Q: new Param(1), type: 'lowpass'}),
    createOscillator: () => Object.assign(new Src(ctx, 'osc'), {type: 'sine'}),
    createBufferSource: () => Object.assign(new Src(ctx, 'buf'), {buffer: null, loop: false}),
    createBuffer: (_c, n) => ({getChannelData: () => new Float32Array(n)}),
  }
  return ctx
}
const on = {muted: () => false, hidden: () => false, activated: () => true}
const allSounds = s => [
  () => s.ringHit(0, 'gold'),
  () => s.ringHit(3, 'boost'),
  () => s.ringHit(5, 'wish'),
  () => s.boostFlare(),
  () => s.fireworkBurst(2),
  () => s.shutter(),
  () => s.coinSpend(),
  () => s.bell(),
  () => s.chains(),
  () => s.coinReward(),
]

test('六个音效都出声：当下起声、返回正增益', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const s = createFlyingAudio({...on, context: () => ac})
  for (const fire of allSounds(s)) {
    const n = ac.starts.length
    assert.ok(fire() > 0)
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0)
    for (const x of mine) assert.ok(x.t >= 3 && x.t < 5, `起声在当下、短：${x.t.toFixed(3)}`)
    assert.ok(Math.abs(mine[0].t - 3.005) < 1e-9, '首个源只提前 5 ms 排进时间线')
  }
  s.dispose()
})

test('ringHit：五声音阶随 combo 递升、封顶，wish 叠三连琶音', () => {
  const ac = fakeCtx()
  const s = createFlyingAudio({...on, context: () => ac})
  const firstFreq = () => {
    const n = ac.nodes.length
    s.ringHit(combo, 'gold')
    const osc = ac.nodes.slice(n).find(x => x.kind === 'osc')
    return osc.frequency.events[0][1]
  }
  let combo = 0
  const freqs = []
  for (combo = 0; combo < RING_SCALE.length; combo++) freqs.push(firstFreq())
  assert.deepEqual(freqs, [...RING_SCALE])
  combo = 99
  assert.equal(firstFreq(), RING_SCALE[RING_SCALE.length - 1], 'combo 封顶在 E6')
  combo = -3
  assert.equal(firstFreq(), RING_SCALE[0], '负 combo 落在 C5')
  const count = kind => {
    const n = ac.starts.length
    s.ringHit(2, kind)
    return ac.starts.length - n
  }
  const gold = count('gold')
  assert.equal(count('wish'), gold + 3, 'wish 比 gold 多三连星辰琶音')
  assert.ok(count('boost') > gold, 'boost 叠暖音')
  s.dispose()
})

test('fireworkBurst：档位越响、距离衰减 refM=28 / radiusM=240', () => {
  assert.equal(FIREWORK_HEAR.refM, 28)
  assert.equal(FIREWORK_HEAR.radiusM, 240)
  const ac = fakeCtx()
  const s = createFlyingAudio({...on, context: () => ac})
  const g1 = s.fireworkBurst(1)
  const g2 = s.fireworkBurst(2)
  const g3 = s.fireworkBurst(3)
  assert.ok(g1 > 0 && g1 < g2 && g2 < g3 && g3 <= 1)
  assert.equal(s.fireworkBurst(3, 10), g3, '满响半径内全响')
  const mid = s.fireworkBurst(3, 120)
  assert.ok(mid > 0 && mid < g3)
  assert.equal(mid, oneShotGain(120, 28, 240))
  const n = ac.nodes.length
  assert.equal(s.fireworkBurst(3, 241), 0, '最远听距外不出声')
  assert.equal(ac.nodes.length, n, '一个节点都不建')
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
    const s = createFlyingAudio({...c, context: () => ac})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    s.setWind(1, true)
    assert.equal(ac.nodes.length, 0)
    s.dispose()
  }
  const none = createFlyingAudio({...on, context: () => null})
  for (const fire of allSounds(none)) assert.equal(fire(), 0)
  assert.doesNotThrow(() => none.setWind(1, true))
  none.dispose()
})

test('默认静音开关走 localStorage（glol.rideSoundMuted = 1）', () => {
  const prev = globalThis.localStorage
  const store = new Map([['glol.rideSoundMuted', '1']])
  globalThis.localStorage = {getItem: k => store.get(k) ?? null}
  try {
    const ac = fakeCtx()
    const s = createFlyingAudio({context: () => ac, hidden: () => false, activated: () => true})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    s.setWind(1, true)
    assert.equal(ac.nodes.length, 0)
    store.delete('glol.rideSoundMuted')
    assert.ok(s.ringHit(0, 'gold') > 0, '解除静音即恢复')
    s.dispose()
  } finally {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
})

test('setWind：惰性建立、随 intensity 平滑调节、关闭淡出', () => {
  const ac = fakeCtx()
  ac.currentTime = 5
  const s = createFlyingAudio({...on, context: () => ac})
  s.setWind(0.5, false)
  s.setWind(0.01, true)
  s.setWind(0, true)
  assert.equal(ac.nodes.length, 0, '不 active / intensity ≤ 0.02 不建节点')
  s.setWind(0.5, true)
  const src = ac.nodes.find(x => x.kind === 'buf')
  const bp = ac.nodes.find(x => x.kind === 'filter')
  const gain = ac.nodes.filter(x => x.kind === 'gain').at(-1)
  assert.ok(src && src.loop === true && src.buffer, '循环噪声源')
  assert.equal(bp.type, 'bandpass')
  const target = (p, v) => p.events.filter(e => e[0] === 'target' && e[1] === v).length
  assert.ok(target(bp.frequency, 240 + 860 * 0.5) > 0, '频率随 intensity 落在 240..1100')
  assert.ok(target(gain.gain, 0.11 * 0.5) > 0, '增益随 intensity 落在 0..0.11')
  const nodesBefore = ac.nodes.length
  s.setWind(1, true)
  assert.equal(ac.nodes.length, nodesBefore, '复用同一套节点')
  assert.ok(target(bp.frequency, 1100) > 0 && target(gain.gain, 0.11) > 0)
  s.setWind(1, false)
  assert.ok(target(gain.gain, 0) > 0, '关闭平滑降到 0')
  assert.ok(src.stopAt > ac.currentTime, '淡出后才 stop')
  s.setWind(0.9, true)
  const srcs = ac.nodes.filter(x => x.kind === 'buf')
  assert.equal(srcs.length, 2, '重新开启惰性重建')
  s.dispose()
})

test('setWind：中途静音 / 后台时已建立的风声平滑淡出', () => {
  let muted = false
  const ac = fakeCtx()
  const s = createFlyingAudio({muted: () => muted, hidden: () => false, activated: () => true, context: () => ac})
  s.setWind(0.8, true)
  const gain = ac.nodes.filter(x => x.kind === 'gain').at(-1)
  const src = ac.nodes.find(x => x.kind === 'buf')
  muted = true
  s.setWind(0.8, true)
  assert.ok(
    gain.gain.events.some(e => e[0] === 'target' && e[1] === 0),
    '静音时降到 0',
  )
  assert.ok(src.stopped > 0)
  assert.equal(ac.nodes.filter(x => x.kind === 'buf').length, 1, '不再新建')
  s.dispose()
})

test('dispose：stop + disconnect 干净收尾，重复调用与后续调用都安全', () => {
  const ac = fakeCtx()
  const s = createFlyingAudio({...on, context: () => ac})
  s.ringHit(4, 'wish')
  s.fireworkBurst(3, 30)
  s.setWind(0.7, true)
  const windNodes = ac.nodes.filter(x => ['buf', 'filter', 'gain'].includes(x.kind)).slice(-3)
  assert.doesNotThrow(() => s.dispose())
  const windSrc = windNodes.find(x => x.kind === 'buf')
  assert.ok(windSrc.stopped > 0, '风声源被 stop')
  for (const n of windNodes) assert.ok(n.disconnected > 0, '风声节点被 disconnect')
  assert.doesNotThrow(() => s.dispose())
  assert.doesNotThrow(() => s.setWind(0.5, false))
  assert.doesNotThrow(() => s.setWind(0.5, true))
  assert.doesNotThrow(() => s.dispose())
})

test('setWind 第三参 hum：电机嗡声独立惰性建立、频率随转速爬升、关闭淡出', () => {
  const ac = fakeCtx()
  const s = createFlyingAudio({...on, context: () => ac})
  s.setWind(0, true, 0.01)
  assert.equal(ac.nodes.length, 0, 'hum ≤ 0.02 不建电机')
  s.setWind(0, true, 0.5)
  const osc = ac.nodes.find(x => x.kind === 'osc')
  assert.ok(osc && osc.type === 'sawtooth', '锯齿波电机')
  assert.equal(ac.nodes.filter(x => x.kind === 'buf').length, 0, '风声没要就不建')
  assert.ok(osc.frequency.events.some(e => e[0] === 'target' && e[1] === 38 + 46 * 0.5))
  const n = ac.nodes.length
  s.setWind(0.6, true, 1)
  assert.equal(ac.nodes.filter(x => x.kind === 'osc').length, 1, '电机复用')
  assert.ok(ac.nodes.length > n, '风声另建')
  s.setWind(0.6, false, 1)
  assert.ok(osc.stopAt > ac.currentTime, '关闭淡出后才 stop')
  s.dispose()
})

test('bell / chains：开转铃一声长铃、吊链一串碰撞', () => {
  const ac = fakeCtx()
  const s = createFlyingAudio({...on, context: () => ac})
  const n0 = ac.starts.length
  assert.ok(s.bell() > 0)
  const bellStarts = ac.starts.length - n0
  assert.equal(bellStarts, 3, '铃：调幅 + 基音 + 泛音')
  const n1 = ac.starts.length
  assert.ok(s.chains() > 0)
  assert.ok(ac.starts.length - n1 >= 9, '吊链至少 9 下')
  s.dispose()
})
