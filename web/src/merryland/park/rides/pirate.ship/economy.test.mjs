// 海盗船 · 奖励结算（economy.ts）+ 音景（audio.ts）单测（12-10 重做）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {DAILY_CAP, PIRATE_PROFILE_KEY, ROUTES, createPirateEconomy, parsePirateProfile} from './economy.ts'
import {createPirateAudio, PIRATE_HEAR} from './audio.ts'
import {oneShotGain} from '../../audio/oneshot.ts'

function memStore(init = {}) {
  const m = new Map(Object.entries(init))
  return {getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), m}
}
function fakeLink() {
  const log = []
  let bal = 0
  const ach = new Set()
  return {
    log,
    ach,
    grantTickets(n, reason) {
      log.push([n, reason])
      bal += n
      return bal
    },
    spendTickets: () => null,
    balance: () => bal,
    achievement(id) {
      const first = !ach.has(id)
      ach.add(id)
      return first
    },
    friends: () => [],
  }
}
const sum = (dared, apexes = 7, grade = dared >= apexes ? 'brave' : dared * 2 >= apexes ? 'half' : 'held') => ({
  apexes,
  dared,
  best: dared,
  peakDeg: 70,
  grade,
})

test('坐船免费：只剩一条 0 券航次（导览列价用）', () => {
  assert.equal(ROUTES.length, 1)
  assert.equal(ROUTES[0].cost, 0)
})

test('结算：全数松手 2 券 / 过半 1 券 / 其余 0 券，原因 pirate.ship.reward；成就只在对应档发', () => {
  const link = fakeLink()
  const st = memStore()
  const eco = createPirateEconomy(link, st)
  assert.equal(eco.settle(sum(7), '2026-12-10').tickets, 2)
  assert.equal(eco.settle(sum(4), '2026-12-10').tickets, 1)
  const r = eco.settle(sum(1), '2026-12-10')
  assert.equal(r.tickets, 0)
  assert.equal(r.balance, 3, '0 券也回报当前余额')
  assert.deepEqual(link.log, [
    [2, 'pirate.ship.reward'],
    [1, 'pirate.ship.reward'],
  ])
  assert.ok(link.ach.has('merryland.pirate.brave') && link.ach.has('merryland.pirate.hands-up'))
  const p = eco.profile()
  assert.equal(p.rides, 3)
  assert.equal(p.bestDared, 7)
  assert.equal(p.braveRides, 1)
  const saved = JSON.parse(st.m.get(PIRATE_PROFILE_KEY))
  assert.equal(saved.rides, 3, '档案落盘')
})

test('每日上限：同日累计不超过 DAILY_CAP，跨日清零', () => {
  const link = fakeLink()
  const eco = createPirateEconomy(link, null)
  let got = 0
  for (let i = 0; i < 10; i++) got += eco.settle(sum(7), '2026-12-10').tickets
  assert.equal(got, DAILY_CAP)
  assert.equal(eco.settle(sum(7), '2026-12-11').tickets, 2)
})

test('一个大顶点都没扶着也不松手（0/7）不发券不发成就；新纪录标记', () => {
  const link = fakeLink()
  const eco = createPirateEconomy(link, null)
  const a = eco.settle(sum(0), '2026-12-10')
  assert.equal(a.tickets, 0)
  assert.equal(a.newBest, false)
  assert.equal(link.ach.size, 0)
  assert.equal(eco.settle(sum(3), '2026-12-10').newBest, true)
  assert.equal(eco.settle(sum(2), '2026-12-10').newBest, false)
})

test('坏档案兜底：坏 JSON / 负数 / 非数字字段都归零，不抛', () => {
  assert.deepEqual(parsePirateProfile('{oops'), {rides: 0, bestDared: 0, braveRides: 0, day: '', dayTickets: 0})
  const p = parsePirateProfile(
    JSON.stringify({rides: -3, bestDared: 'x', braveRides: 2.7, day: 42, dayTickets: Infinity}),
  )
  assert.deepEqual(p, {rides: 0, bestDared: 0, braveRides: 2, day: '', dayTickets: 0})
  const eco = createPirateEconomy(fakeLink(), memStore({[PIRATE_PROFILE_KEY]: 'null'}))
  assert.equal(eco.profile().rides, 0)
})

// ── 音景引擎：假 AudioContext 只记节点与起停 ──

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
  () => s.playWoodCreak(0.6),
  () => s.playBell(2),
  () => s.playBell(1),
  () => s.playWhoosh(1),
  () => s.playSeal(0),
  () => s.playSeal(2),
]

test('audio：只剩真船声（吱呀 / 铜铃 / 风啸 / 盖印），没有炮声怪吼金币雨', () => {
  const s = createPirateAudio()
  for (const k of ['playCannon', 'playHit', 'playKrakenRoar', 'playGoldRain', 'playFanfare', 'playResonance'])
    assert.equal(s[k], undefined, k)
  s.dispose()
})

test('audio：全部音效当下起声、返回正增益、源都有排定 stop', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const s = createPirateAudio({...on, context: () => ac})
  for (const fire of allSounds(s)) {
    const n = ac.starts.length
    assert.ok(fire() > 0)
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0)
    for (const x of mine) assert.ok(x.t >= 3 && x.t < 8, '起声在当下、短')
  }
  for (const x of ac.nodes.filter(x => x instanceof Src))
    assert.ok(x.stopAt !== null && x.stopAt > x.startAt, '每个源都排了 stop')
  s.dispose()
})

test('audio：岸上按距离衰减 refM=8 / radiusM=70；铜铃两记比一记多源；盖印档越高越多', () => {
  assert.equal(PIRATE_HEAR.refM, 8)
  assert.equal(PIRATE_HEAR.radiusM, 70)
  const ac = fakeCtx()
  const s = createPirateAudio({...on, context: () => ac})
  const near = s.playWoodCreak(1, 0)
  const mid = s.playWoodCreak(1, 35)
  assert.ok(mid > 0 && mid < near)
  assert.equal(s.playBell(2, 71), 0, '最远听距外不出声')
  const count = fn => {
    const before = ac.starts.length
    fn()
    return ac.starts.length - before
  }
  assert.ok(count(() => s.playBell(2)) > count(() => s.playBell(1)))
  assert.ok(count(() => s.playSeal(2)) > count(() => s.playSeal(0)))
  assert.ok(oneShotGain(35, 8, 70) > 0)
  s.dispose()
})

test('audio：静音 / 后台 / 未激活 / 非 running / 无 ctx / Node 默认环境全部静默零节点', () => {
  const cases = [
    {muted: () => true, hidden: () => false, activated: () => true, state: 'running'},
    {muted: () => false, hidden: () => true, activated: () => true, state: 'running'},
    {muted: () => false, hidden: () => false, activated: () => false, state: 'running'},
    {muted: () => false, hidden: () => false, activated: () => true, state: 'suspended'},
  ]
  for (const c of cases) {
    const ac = fakeCtx(c.state)
    const s = createPirateAudio({...c, context: () => ac})
    for (const fire of allSounds(s)) assert.equal(fire(), 0)
    assert.equal(ac.nodes.length, 0)
    s.dispose()
  }
  const plain = createPirateAudio()
  for (const fire of allSounds(plain)) assert.equal(fire(), 0)
  assert.doesNotThrow(() => plain.dispose())
})

test('audio：dispose 掐断在响的源，重复调用安全', () => {
  const ac = fakeCtx()
  const s = createPirateAudio({...on, context: () => ac})
  s.playBell(2)
  s.playWhoosh(1)
  assert.doesNotThrow(() => s.dispose())
  assert.ok(ac.nodes.filter(x => x instanceof Src).every(x => x.stopped > 0))
  assert.doesNotThrow(() => s.dispose())
})
