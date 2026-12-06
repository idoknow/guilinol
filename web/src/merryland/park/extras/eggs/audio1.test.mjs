// 第一批彩蛋补声：钟声敲数 / 钟锤同帧、烟花先见光后闻声（延迟 = 距离 / 343）、印章落纸同帧、静音 / 手势前 / 后台不出声
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHIME, FIREWORK, SEAL_PRESS, SOUND_MPS,
  bellHammer, bellState, chimeCount, ringBell, sealHit, shellEar, shellEvents, soundDelay, startChime, stepBell, volley,
} from './logic.ts'
import { EGG_HEAR, createEggSound } from './audio.ts'
import { oneShotGain } from '../../audio/oneshot.ts'

// ── 假 AudioContext：只记「建了哪些节点、发声源何时起」（同 audio.test.mjs） ──
class Param {
  constructor(v = 0) {
    this.value = v
  }
  setValueAtTime() {}
  exponentialRampToValueAtTime(v) {
    assert.ok(v > 0, '指数包络目标必须 > 0')
  }
  linearRampToValueAtTime() {}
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
  }
  start(t) {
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
    createBufferSource: () => Object.assign(new Src(ctx, 'buf'), { buffer: null, loop: false }),
    createBuffer: (_c, n) => ({ getChannelData: () => new Float32Array(n) }),
  }
  return ctx
}
const on = { muted: () => false, hidden: () => false, activated: () => true }
const LEAD = 0.005

let seed = 7
const jitter = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return 1 / 75 + (seed / 2147483648) * (1 / 24 - 1 / 75)
}
const RATES = {
  '30fps': () => 1 / 30,
  '60fps': () => 1 / 60,
  '144fps': () => 1 / 144,
  jitter,
}

test('钟楼整点：敲数 = 整点数（12 小时制），每下钟声都在锤砸上钟身那一帧', () => {
  for (const [name, dtOf] of Object.entries(RATES)) {
    for (let h = 0; h < 24; h++) {
      const ac = fakeCtx()
      const sound = createEggSound({ ...on, context: () => ac, trace: true })
      const b = bellState()
      startChime(b.chime, chimeCount(h))
      let hits = 0
      let clock = 0
      for (let f = 0; f < 4000 && (b.chime.t >= 0 || b.strikeT < CHIME.hitS + CHIME.backS); f++) {
        const dt = dtOf()
        clock += dt
        ac.currentTime = 5 + clock
        const before = b.strikeT
        const n = stepBell(b, dt)
        if (!n) continue
        hits++
        // 上一帧锤还在往钟上砸（或刚起锤），这一帧已砸上：锤贴钟（≥ 0.85）
        const prev = before >= CHIME.hitS ? 0 : bellHammer(before)
        assert.ok(prev < 1, `${name} ${h} 点第 ${hits} 下：上一帧锤还没到钟`)
        assert.ok(bellHammer(b.strikeT) >= 0.85, `${name} ${h} 点第 ${hits} 下：锤贴钟 ${bellHammer(b.strikeT).toFixed(2)}`)
        const k0 = ac.starts.length
        assert.ok(sound.bell(6) > 0)
        const mine = ac.starts.slice(k0)
        assert.ok(mine.length >= 8, '钟的主分音 + 泛音 + 锤响')
        for (const s of mine) assert.ok(Math.abs(s.t - (ac.currentTime + LEAD)) < 1e-9, '同帧起声（只提前 5 ms 排进时间线）')
      }
      const want = h % 12 === 0 ? 12 : h % 12
      assert.equal(hits, want, `${name} ${h} 点敲 ${want} 下`)
      assert.equal(sound.log.filter(e => e.voice === 'bell').length, want)
      sound.dispose()
    }
  }
})

test('钟楼：楼脚 F 自敲一下 = 一声；整点报时没敲完、锤在半空、冷却中都不接', () => {
  const b = bellState()
  assert.equal(ringBell(b), true)
  let hits = 0
  for (let f = 0; f < 40; f++) hits += stepBell(b, 1 / 60)
  assert.equal(ringBell(b), false, '冷却中')
  for (let f = 0; f < 80; f++) hits += stepBell(b, 1 / 60)
  assert.equal(hits, 1, '手动一下只响一声')
  for (let f = 0; f < 60; f++) stepBell(b, 1 / 60)
  startChime(b.chime, 3)
  for (let f = 0; f < 30; f++) stepBell(b, 1 / 60)
  assert.equal(ringBell(b), false, '报时没敲完不接，3 点就敲 3 下')
  let n = 0
  for (let f = 0; f < 600; f++) {
    n += stepBell(b, 1 / 60)
    ringBell(b) // 玩家狂按 F
  }
  // 报时 3 下，敲完后的手动不算在报时里；锤在半空时按 F 不吞掉报时那一下
  assert.ok(n >= 3, `报时 3 下都在（另有手动 ${n - 3} 下）`)
  const c = bellState()
  startChime(c.chime, 1)
  let k = 0
  for (let f = 0; f < 200; f++) {
    const was = c.chime.left
    k += stepBell(c, 1 / 60)
    if (was === 1 && c.chime.left === 0) assert.equal(ringBell(c), false, '最后一下锤在半空：不接')
  }
  assert.equal(k, 1)
})

test('夜场烟花：出水 / 炸开各一声，都在画面那一帧排（左开右闭、多帧率）', () => {
  const F = FIREWORK
  for (const tier of ['desktop', 'mobile']) {
    for (const [name, dtOf] of Object.entries(RATES)) {
      const shells = volley(3, tier, 136, 152.5)
      const seen = new Map()
      let t = -1
      let first = true
      for (let f = 0; f < 2000; f++) {
        const t0 = t
        t = first ? 0 : t + dtOf()
        first = false
        for (const ev of shellEvents(shells, t0, t)) {
          const sh = shells[ev.i]
          const key = `${ev.i}:${ev.kind}`
          assert.ok(!seen.has(key), `${name} ${key} 只一次`)
          seen.set(key, t)
          // 与 fireworks.ts write() 的分支同口径：出水 = lt 首次 ≥ 0，炸开 = lt 首次 ≥ riseS
          const lt = t - sh.at
          const lt0 = t0 - sh.at
          if (ev.kind === 'launch') assert.ok(lt >= 0 && lt0 < 0, `${name} 出水帧`)
          else assert.ok(lt >= F.riseS && lt0 < F.riseS, `${name} 炸开帧`)
        }
        if (t > shells[shells.length - 1].at + F.riseS + F.burstS) break
      }
      assert.equal(seen.size, shells.length * 2, `${tier} ${name}：每发一哨一响`)
    }
  }
})

test('夜场烟花：炸响 / 哨音按距离晚到，延迟 = 距离 / 343 m/s（远处先见光后闻声）', () => {
  assert.equal(SOUND_MPS, 343)
  const ac = fakeCtx()
  ac.currentTime = 20
  const sound = createEggSound({ ...on, context: () => ac, trace: true })
  for (const d of [36, 80, 150, 240]) {
    for (const kind of ['boom', 'whistle']) {
      const k0 = ac.starts.length
      const g = sound[kind](d)
      if (kind === 'whistle' && d > EGG_HEAR.whistle.radiusM) {
        assert.equal(g, 0)
        continue
      }
      assert.ok(g > 0, `${kind} ${d} m 听得到`)
      const mine = ac.starts.slice(k0)
      assert.ok(mine.length > 0)
      const t0 = Math.min(...mine.map(s => s.t))
      assert.ok(Math.abs(t0 - (20 + LEAD + d / 343)) < 1e-9, `${kind} ${d} m：晚 ${(t0 - 20 - LEAD).toFixed(4)} s，应 ${(d / 343).toFixed(4)}`)
      assert.ok(Math.abs(soundDelay(d) - d / 343) < 1e-12)
      assert.equal(sound.log[sound.log.length - 1].delay, soundDelay(d))
    }
  }
  // 炸点离听者的直线距离：水平 + 炸点高度
  const sh = volley(5, 'desktop', 0, 0)[0]
  assert.ok(Math.abs(shellEar(sh, 'burst', sh.x + 30, sh.z + 40) - Math.hypot(50, sh.h)) < 1e-9)
  // 听距大：桌面可见最远处（260 m 外 + 最高炸点）还能听到，越远越轻
  const far = Math.hypot(FIREWORK.viewM.desktop, FIREWORK.heightMax)
  assert.ok(oneShotGain(far, EGG_HEAR.boom.refM, EGG_HEAR.boom.radiusM) > 0, '可见范围内都听得到')
  assert.ok(EGG_HEAR.boom.radiusM > EGG_HEAR.gong.radiusM, '烟花是全园最远的声音')
  assert.ok(sound.boom(60) > sound.boom(200))
  sound.dispose()
})

test('印章：印面贴纸那一帧「咚」，每次盖印只一声（多帧率）', () => {
  for (const [name, dtOf] of Object.entries(RATES)) {
    let t = 0
    let n = 0
    while (t <= SEAL_PRESS.endS) {
      const t0 = t
      t += dtOf()
      if (sealHit(t0, t)) {
        n++
        assert.ok(t0 < SEAL_PRESS.hitS && t >= SEAL_PRESS.hitS, name)
      }
    }
    assert.equal(n, 1, `${name}：一次盖印一声`)
    assert.equal(sealHit(-1, -1), false, '没在盖不响')
  }
})

test('第一批其余声音：都在当下起声、短、比锣轻、听距比锣近', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const sound = createEggSound({ ...on, context: () => ac, trace: true })
  for (const [k, fire] of [
    ['clap', () => sound.clap(1.5)],
    ['shutter', () => sound.shutter()],
    ['plop', () => sound.plop(4)],
    ['splash', () => sound.splash(6)],
    ['stamp', () => sound.stamp(1.2)],
  ]) {
    const n = ac.starts.length
    assert.ok(fire() > 0, k)
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0)
    for (const s of mine) assert.ok(s.t >= 3 + LEAD - 1e-9 && s.t < 3.5, `${k} 起声在当下、短：${s.t.toFixed(3)}`)
    assert.ok(EGG_HEAR[k].radiusM < EGG_HEAR.gong.radiusM)
  }
  assert.deepEqual(sound.log.map(e => e.voice), ['clap', 'shutter', 'plop', 'splash', 'stamp'])
  sound.dispose()
})

const ALL = s => [() => s.bell(3), () => s.whistle(60), () => s.boom(60), () => s.clap(1), () => s.shutter(), () => s.plop(2), () => s.splash(2), () => s.stamp(1)]

test('第一批：静音（glol.rideSoundMuted = 1）时一个都不响、一个节点都不建', () => {
  const prev = globalThis.localStorage
  const store = new Map([['glol.rideSoundMuted', '1']])
  globalThis.localStorage = { getItem: k => store.get(k) ?? null }
  try {
    const ac = fakeCtx()
    const sound = createEggSound({ context: () => ac, hidden: () => false, activated: () => true })
    for (const f of ALL(sound)) assert.equal(f(), 0)
    assert.equal(ac.nodes.length, 0)
    store.delete('glol.rideSoundMuted')
    for (const f of ALL(sound)) assert.ok(f() > 0, '解除静音即恢复')
  } finally {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
})

test('第一批：用户手势前（userActivation 未激活 / AudioContext 未 running）不响', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const ua = { hasBeenActive: false }
  Object.defineProperty(globalThis, 'navigator', { value: { userActivation: ua }, configurable: true, writable: true })
  try {
    const ac = fakeCtx()
    const sound = createEggSound({ context: () => ac, muted: () => false, hidden: () => false })
    for (const f of ALL(sound)) assert.equal(f(), 0)
    assert.equal(ac.nodes.length, 0)
    ua.hasBeenActive = true
    for (const f of ALL(sound)) assert.ok(f() > 0, '有过手势后正常出声')
    globalThis.navigator = {}
    const sus = fakeCtx('suspended')
    const s2 = createEggSound({ context: () => sus, muted: () => false, hidden: () => false })
    for (const f of ALL(s2)) assert.equal(f(), 0)
    assert.equal(sus.nodes.length, 0)
  } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc)
    else delete globalThis.navigator
  }
})

test('第一批：后台标签页（document.hidden）不响；没有共享 AudioContext 不报错', () => {
  const ac = fakeCtx()
  const hidden = createEggSound({ context: () => ac, muted: () => false, hidden: () => true, activated: () => true })
  for (const f of ALL(hidden)) assert.equal(f(), 0)
  assert.equal(ac.nodes.length, 0)
  const none = createEggSound({ context: () => null, muted: () => false, hidden: () => false, activated: () => true })
  for (const f of ALL(none)) assert.equal(f(), 0)
})
