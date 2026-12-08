import assert from 'node:assert/strict'
import test from 'node:test'
import { JACKPOT, gongPose, gongStrikeAt, gongStrikes } from './logic.ts'
import { EGG_HEAR, createEggSound } from './audio.ts'
import { oneShotGain } from '../../audio/oneshot.ts'

// ── 假 AudioContext：只记「建了哪些节点、发声源何时起」 ──
class Param {
  constructor(v = 0) {
    this.value = v
    this.events = []
  }
  setValueAtTime(v, t) {
    this.events.push(['set', v, t])
  }
  exponentialRampToValueAtTime(v, t) {
    assert.ok(v > 0, '指数包络目标必须 > 0')
    this.events.push(['exp', v, t])
  }
  linearRampToValueAtTime(v, t) {
    this.events.push(['lin', v, t])
  }
}
class Node {
  constructor(ctx, kind) {
    this.ctx = ctx
    this.kind = kind
    ctx.nodes.push(this)
  }
  connect(d) {
    return d
  }
  disconnect() {}
  addEventListener() {}
}
class Src extends Node {
  constructor(ctx, kind) {
    super(ctx, kind)
    this.frequency = new Param(440)
    this.startAt = null
  }
  start(t) {
    this.startAt = t
    this.ctx.starts.push({ kind: this.kind, t })
  }
  stop() {}
}
function fakeCtx(state = 'running') {
  const ctx = {
    state,
    currentTime: 0,
    sampleRate: 8000,
    nodes: [],
    starts: [],
    destination: {},
    createGain: () => Object.assign(new Node(ctx, 'gain'), { gain: new Param(1) }),
    createBiquadFilter: () => Object.assign(new Node(ctx, 'filter'), { frequency: new Param(350), Q: new Param(1), type: 'lowpass' }),
    createOscillator: () => Object.assign(new Src(ctx, 'osc'), { type: 'sine' }),
    createBufferSource: () => Object.assign(new Src(ctx, 'buf'), { buffer: null }),
    createBuffer: (_c, n) => ({ getChannelData: () => new Float32Array(n) }),
  }
  return ctx
}
const on = { muted: () => false, hidden: () => false, activated: () => true }

/** 按 jackpot.step 的写法逐帧推进：t0 = t; t += dt；返回每次砸锣的帧号 / 序列时刻。 */
function runFrames(dts) {
  const hits = []
  let t = 0
  let f = 0
  for (const dt of dts) {
    const t0 = t
    t += dt
    for (const i of gongStrikes(t0, t)) hits.push({ i, f, t0, t })
    f++
  }
  return hits
}

test('锣三下：砸锣帧 = 小锤砸上锣面那一帧（多种帧率 + 抖动帧）', () => {
  assert.deepEqual([0, 1, 2].map(gongStrikeAt).map(x => +x.toFixed(6)), [0.2, 0.6, 1])
  let seed = 7
  const jitter = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return 1 / 75 + (seed / 2147483648) * (1 / 24 - 1 / 75)
  }
  const cases = {
    '30fps': Array(60).fill(1 / 30),
    '60fps': Array(120).fill(1 / 60),
    '144fps': Array(300).fill(1 / 144),
    jitter: Array.from({ length: 120 }, jitter),
  }
  for (const [name, dts] of Object.entries(cases)) {
    const hits = runFrames(dts)
    assert.deepEqual(hits.map(h => h.i), [0, 1, 2], `${name}：正好三下、按顺序`)
    for (const { i, t0, t } of hits) {
      const at = JACKPOT.gongS[i]
      // 上一帧锤还在往锣面砸（没到前摆顶点），这一帧已砸上：锣面起闪、锤在顶点附近回弹
      assert.ok(t0 - at < JACKPOT.strikeS && t - at >= JACKPOT.strikeS, `${name} 第 ${i + 1} 下`)
      const now = gongPose(t)
      const before = gongPose(t0)
      assert.ok(now.ham > 0.8, `${name} 第 ${i + 1} 下：锤在锣面（ham ${now.ham.toFixed(2)}）`)
      assert.ok(now.flash > 0.7, `${name} 第 ${i + 1} 下：锣面同帧起闪（flash ${now.flash.toFixed(2)}）`)
      if (i === 0) assert.equal(before.flash, 0, '第一下之前锣面不闪')
      else assert.ok(now.flash > before.flash, `${name} 第 ${i + 1} 下：闪光重新拉满`)
    }
  }
})

test('锣三下：每下在砸锣那一帧的 AudioContext 时刻起声，力度略递减', () => {
  const ac = fakeCtx()
  const sound = createEggSound({ ...on, context: () => ac, trace: true })
  const dt = 1 / 60
  let t = 0
  const frameAt = []
  for (let f = 0; f < 90; f++) {
    const t0 = t
    t += dt
    ac.currentTime = 10 + t
    for (const i of gongStrikes(t0, t)) {
      const before = ac.starts.length
      assert.ok(sound.gong(i, 3) > 0)
      const mine = ac.starts.slice(before)
      assert.ok(mine.length >= 8, '基音 + 不谐和泛音 + 锤响')
      for (const s of mine) assert.ok(Math.abs(s.t - (ac.currentTime + 0.005)) < 1e-9, '同帧起声（只提前 5 ms 排进时间线）')
      frameAt.push({ i, t })
    }
  }
  assert.equal(frameAt.length, 3)
  const g = sound.log.map(e => e.gain)
  assert.equal(sound.log.length, 3)
  assert.ok(g[0] > g[1] && g[1] > g[2], `力度递减 ${g.map(x => x.toFixed(2))}`)
  assert.ok(JACKPOT.gongVel.every((v, i) => i === 0 || v < JACKPOT.gongVel[i - 1]))
  sound.dispose()
})

test('锣声按玩家距离衰减：满响半径内全响、越远越轻、最远听距外不出声', () => {
  const { refM, radiusM } = EGG_HEAR.gong
  assert.equal(oneShotGain(refM * 0.5, refM, radiusM), 1)
  const mid = oneShotGain(20, refM, radiusM)
  const far = oneShotGain(40, refM, radiusM)
  assert.ok(mid < 1 && far < mid && far > 0)
  const ac = fakeCtx()
  const sound = createEggSound({ ...on, context: () => ac })
  assert.equal(sound.gong(0, radiusM + 1), 0)
  assert.equal(ac.starts.length, 0)
  assert.ok(sound.gong(0, 2) > sound.gong(0, 25))
})

test('静音（glol.rideSoundMuted = 1）时不发声', () => {
  const prev = globalThis.localStorage
  const store = new Map([['glol.rideSoundMuted', '1']])
  globalThis.localStorage = { getItem: k => store.get(k) ?? null }
  try {
    const ac = fakeCtx()
    // 静音走默认读法（不注入 muted）
    const sound = createEggSound({ context: () => ac, hidden: () => false, activated: () => true })
    assert.equal(sound.gong(0, 1), 0)
    assert.equal(sound.pigeons(1), 0)
    assert.equal(sound.lamp(1), 0)
    assert.equal(sound.balloon(), 0)
    assert.equal(sound.xiuqiu(1), 0)
    assert.equal(ac.nodes.length, 0, '一个节点都不建')
    store.delete('glol.rideSoundMuted')
    assert.ok(sound.gong(0, 1) > 0, '解除静音即恢复')
  } finally {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
})

test('用户手势前不发声：userActivation 未激活 / AudioContext 未 running 都静默', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const ua = { hasBeenActive: false }
  Object.defineProperty(globalThis, 'navigator', { value: { userActivation: ua }, configurable: true, writable: true })
  try {
    const ac = fakeCtx()
    // 手势判定走默认读法（不注入 activated）
    const sound = createEggSound({ context: () => ac, muted: () => false, hidden: () => false })
    assert.equal(sound.gong(0, 1), 0)
    assert.equal(sound.balloon(), 0)
    assert.equal(ac.nodes.length, 0)
    ua.hasBeenActive = true
    assert.ok(sound.gong(0, 1) > 0, '有过手势后正常出声')
    // 老内核没有 userActivation：交给 ctx.state（自动播放策略下手势前是 suspended）
    globalThis.navigator = {}
    const sus = fakeCtx('suspended')
    const s2 = createEggSound({ context: () => sus, muted: () => false, hidden: () => false })
    assert.equal(s2.gong(0, 1), 0)
    assert.equal(sus.nodes.length, 0)
    sus.state = 'running'
    assert.ok(s2.gong(0, 1) > 0)
  } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc)
    else delete globalThis.navigator
  }
})

test('后台标签页（document.hidden）不发声；没有共享 AudioContext 不报错', () => {
  const ac = fakeCtx()
  const hidden = createEggSound({ context: () => ac, muted: () => false, hidden: () => true, activated: () => true })
  assert.equal(hidden.gong(0, 1), 0)
  assert.equal(ac.nodes.length, 0)
  const none = createEggSound({ context: () => null, muted: () => false, hidden: () => false, activated: () => true })
  assert.equal(none.pigeons(1), 0)
})

test('其余四个彩蛋各一声：都在当下起声、短、不吵', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const sound = createEggSound({ ...on, context: () => ac, trace: true })
  for (const fire of [() => sound.pigeons(2), () => sound.lamp(2), () => sound.balloon(), () => sound.xiuqiu(2)]) {
    const n = ac.starts.length
    assert.ok(fire() > 0)
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0)
    for (const s of mine) assert.ok(s.t >= 3 && s.t < 3.9, `起声在当下、短（扑翅一串 < 0.9 s）：${s.t.toFixed(3)}`)
  }
  assert.deepEqual(sound.log.map(e => e.voice), ['flutter', 'chime', 'squeak', 'thud'])
  // 只有锣是「大声」：其余四个的最远听距都比锣近
  for (const k of ['flutter', 'chime', 'squeak', 'thud']) assert.ok(EGG_HEAR[k].radiusM < EGG_HEAR.gong.radiusM)
})
