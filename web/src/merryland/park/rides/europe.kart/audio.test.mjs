import assert from 'node:assert/strict'
import test from 'node:test'
import { GEAR_SHIFTS, KART_V_MAX, apexHz, countBeepHz, createKartAudio, driftHz, engineCurve } from './audio.ts'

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
    this.ctx.starts.push({ kind: this.kind, t })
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
    resumed: 0,
    destination: {},
    resume() {
      this.resumed++
      this.state = 'running'
      return Promise.resolve()
    },
    createGain: () => Object.assign(new Node(ctx, 'gain'), { gain: new Param(1) }),
    createBiquadFilter: () => Object.assign(new Node(ctx, 'filter'), { frequency: new Param(350), Q: new Param(1), type: 'lowpass' }),
    createOscillator: () => Object.assign(new Src(ctx, 'osc'), { type: 'sine' }),
    createBufferSource: () => Object.assign(new Src(ctx, 'buf'), { buffer: null, loop: false }),
    createBuffer: (_c, n) => ({ getChannelData: () => new Float32Array(n) }),
  }
  return ctx
}
const on = { muted: () => false, hidden: () => false, activated: () => true }
const drive = (over = {}) => ({ active: true, speed: 5, throttle: 0.8, driftTier: 2, boost: true, idle: false, ...over })
const allSounds = s => [
  () => s.playCountBeep(1),
  () => s.playCountBeep(5),
  () => s.playGoHorn(),
  () => s.playRocketLaunch(),
  () => s.playDriftTier(2),
  () => s.playApexHit(3),
  () => s.playBoostPad(),
  () => s.playOvertake(),
  () => s.playFinish(true),
  () => s.playFinish(false),
  () => s.playCoinSpend(),
  () => s.playUnlock(),
  () => s.playFault(),
]
const target = (p, v) => p.events.some(e => e[0] === 'target' && e[1] === v)
const mainOsc = ac => ac.nodes.find(x => x.kind === 'osc' && x.type === 'sawtooth' && x.frequency.value === 55)
const subOsc = ac => ac.nodes.find(x => x.kind === 'osc' && x.type === 'triangle')
const driftBp = ac => ac.nodes.find(x => x.kind === 'filter' && x.type === 'bandpass' && x.Q.value === 6.5)
const bedGains = ac => ac.nodes.filter(x => x.kind === 'gain')
const firstOscFreq = (ac, fire) => {
  const n = ac.nodes.length
  fire()
  return ac.nodes.slice(n).find(x => x.kind === 'osc').frequency.events[0][1]
}

test('11 种一次性音效都出声：当下起声、只提前 5 ms 排进时间线', () => {
  const ac = fakeCtx()
  ac.currentTime = 3
  const s = createKartAudio({ ...on, context: () => ac })
  const fires = [
    () => s.playCountBeep(3),
    () => s.playGoHorn(),
    () => s.playRocketLaunch(),
    () => s.playDriftTier(3),
    () => s.playApexHit(1),
    () => s.playBoostPad(),
    () => s.playOvertake(),
    () => s.playFinish(true),
    () => s.playCoinSpend(),
    () => s.playUnlock(),
    () => s.playFault(),
  ]
  assert.equal(fires.length, 11)
  for (const fire of fires) {
    const n = ac.starts.length
    fire()
    const mine = ac.starts.slice(n)
    assert.ok(mine.length > 0, '每种音效都要建发声源')
    for (const x of mine) assert.ok(x.t >= 3 && x.t < 6, `起声在当下、短：${x.t.toFixed(3)}`)
    assert.ok(Math.abs(mine[0].t - 3.005) < 1e-9, '首个源只提前 5 ms')
  }
  s.dispose()
})

test('engineCurve：3 档换挡点、档内单调爬升、换挡回落、55..220 Hz 封顶', () => {
  assert.equal(engineCurve(0).gear, 0)
  assert.equal(engineCurve(0).hz, 55, '怠速基频 55 Hz')
  assert.equal(engineCurve(GEAR_SHIFTS[0] - 0.01).gear, 0)
  assert.equal(engineCurve(GEAR_SHIFTS[0]).gear, 1)
  assert.equal(engineCurve(GEAR_SHIFTS[1] - 0.01).gear, 1)
  assert.equal(engineCurve(GEAR_SHIFTS[1]).gear, 2)
  assert.equal(engineCurve(KART_V_MAX).hz, 220)
  assert.equal(engineCurve(99).hz, 220, '超车速钳到封顶')
  assert.equal(engineCurve(-3).hz, 55)
  assert.equal(engineCurve(NaN).hz, 55)
  const ranges = [[0, GEAR_SHIFTS[0]], [GEAR_SHIFTS[0], GEAR_SHIFTS[1]], [GEAR_SHIFTS[1], KART_V_MAX]]
  for (const [lo, hi] of ranges) {
    let prev = -Infinity
    for (let i = 0; i <= 24; i++) {
      const v = i === 24 ? hi - 1e-6 : lo + ((hi - lo) * i) / 24
      const { hz } = engineCurve(v)
      assert.ok(hz >= 55 && hz <= 220, `基频在 55..220：${hz}`)
      assert.ok(hz > prev, `档内单调爬升：${v} → ${hz}`)
      prev = hz
    }
  }
  for (const shift of GEAR_SHIFTS) {
    assert.ok(engineCurve(shift - 0.01).hz > engineCurve(shift).hz, `换挡点 ${shift} 转速回落`)
  }
})

test('driftHz：0..3 阶 1250..1880 单调抬升、越界钳住', () => {
  assert.deepEqual([0, 1, 2, 3].map(driftHz), [1250, 1460, 1670, 1880])
  assert.equal(driftHz(9), 1880)
  assert.equal(driftHz(-1), 1250)
  assert.equal(driftHz(NaN), 1250)
})

test('apexHz / countBeepHz：半音递进、封顶 / 钳位', () => {
  assert.equal(apexHz(1), 880)
  for (let c = 2; c <= 8; c++) {
    assert.ok(Math.abs(apexHz(c) / apexHz(c - 1) - Math.pow(2, 1 / 12)) < 1e-9, `combo ${c} 升半音`)
  }
  assert.equal(apexHz(99), apexHz(8), '最多升 7 阶')
  assert.equal(apexHz(0), 880)
  const beeps = [1, 2, 3, 4, 5].map(countBeepHz)
  for (let i = 1; i < beeps.length; i++) assert.ok(beeps[i] > beeps[i - 1], '逐灯递进')
  assert.equal(countBeepHz(9), countBeepHz(5))
  assert.equal(countBeepHz(0), countBeepHz(1))
})

test('一次性音效音高：蓄力三阶递进、弯心随 combo、win 冲线更华丽', () => {
  const ac = fakeCtx()
  const s = createKartAudio({ ...on, context: () => ac })
  const t1 = firstOscFreq(ac, () => s.playDriftTier(1))
  const t2 = firstOscFreq(ac, () => s.playDriftTier(2))
  const t3 = firstOscFreq(ac, () => s.playDriftTier(3))
  assert.ok(t1 < t2 && t2 < t3, '三阶清鸣音高递进')
  for (const combo of [1, 4, 8]) {
    assert.equal(firstOscFreq(ac, () => s.playApexHit(combo)), apexHz(combo))
  }
  const b1 = firstOscFreq(ac, () => s.playCountBeep(1))
  const b5 = firstOscFreq(ac, () => s.playCountBeep(5))
  assert.ok(b5 > b1, '第 5 盏比第 1 盏高')
  const n = ac.starts.length
  s.playFinish(false)
  const lose = ac.starts.length - n
  const m = ac.starts.length
  s.playFinish(true)
  assert.ok(ac.starts.length - m > lose, 'win 加香槟啵声与冠军金铃')
  s.dispose()
})

test('setDriveState：惰性建声床（双振荡器 + 低通 + 胎啸 Q6.5 + 氮气），复用节点平滑调参', () => {
  const ac = fakeCtx()
  ac.currentTime = 5
  const s = createKartAudio({ ...on, context: () => ac })
  s.setDriveState(drive({ active: false }))
  assert.equal(ac.nodes.length, 0, '不 active 不建节点')
  s.setDriveState(drive())
  const osc = mainOsc(ac)
  const sub = subOsc(ac)
  const bp = driftBp(ac)
  const src = ac.nodes.find(x => x.kind === 'buf')
  const lp = ac.nodes.find(x => x.kind === 'filter' && x.type === 'lowpass')
  assert.ok(osc && sub && bp && src && lp, '引擎 / 次谐波 / 胎啸 / 低通齐全')
  assert.ok(src.loop === true && src.buffer, '胎啸是循环白噪')
  assert.ok(target(osc.frequency, engineCurve(5).hz), '引擎基频跟换挡曲线')
  assert.ok(target(sub.frequency, engineCurve(5).hz / 2), '次谐波减半')
  assert.ok(target(bp.frequency, 1670), '2 阶胎啸 1670 Hz')
  const gains = bedGains(ac)
  assert.ok(gains.some(g => target(g.gain, 0.5)), '声床总推子抬起')
  assert.ok(gains.some(g => target(g.gain, 0.05 + 0.045 * 2)), '2 阶胎啸推子')
  assert.ok(gains.some(g => target(g.gain, 0.11)), '氮气嗡鸣推子')
  const nodesBefore = ac.nodes.length
  s.setDriveState(drive({ speed: 9, driftTier: 3, boost: false, idle: true }))
  assert.equal(ac.nodes.length, nodesBefore, '复用同一套节点')
  assert.ok(target(osc.frequency, engineCurve(9).hz), '升档后基频跟到 3 档')
  assert.ok(target(bp.frequency, 1880), '3 阶胎啸 1880 Hz')
  assert.ok(gains.some(g => target(g.gain, 0)), '关氮气 / 胎啸平滑压 0')
  const lfoGain = ac.nodes.filter(x => x.kind === 'gain').find(g => g.gain.events.some(e => e[0] === 'target' && e[1] === 0.03))
  assert.ok(lfoGain, '怠速突突 LFO 深度抬起')
  s.dispose()
})

test('setDriveState：active=false / 中途静音 / 中途后台 → 增益平滑压 0 并停源', () => {
  for (const kill of ['inactive', 'muted', 'hidden']) {
    let muted = false
    let hidden = false
    const ac = fakeCtx()
    ac.currentTime = 2
    const s = createKartAudio({ muted: () => muted, hidden: () => hidden, activated: () => true, context: () => ac })
    s.setDriveState(drive())
    const master = bedGains(ac).find(g => target(g.gain, 0.5))
    const srcsBefore = ac.nodes.filter(x => x.kind === 'osc' || x.kind === 'buf')
    if (kill === 'inactive') s.setDriveState(drive({ active: false }))
    if (kill === 'muted') {
      muted = true
      s.setDriveState(drive())
    }
    if (kill === 'hidden') {
      hidden = true
      s.setDriveState(drive())
    }
    assert.ok(target(master.gain, 0), `${kill}：总推子平滑降到 0`)
    for (const x of srcsBefore) {
      assert.ok(x.stopped > 0, `${kill}：源被 stop`)
      assert.ok(x.stopAt > ac.currentTime, `${kill}：淡出后才 stop`)
    }
    const n = ac.nodes.length
    s.setDriveState(drive())
    if (kill === 'inactive') {
      assert.ok(ac.nodes.length > n, '恢复 active 惰性重建')
    } else {
      assert.equal(ac.nodes.length, n, '门禁没过不重建')
    }
    s.dispose()
  }
})

test('静音 / 后台 / 未激活 / ctx 非 running / 无 ctx：全部静默且不建节点', () => {
  const cases = [
    { muted: () => true, hidden: () => false, activated: () => true, state: 'running' },
    { muted: () => false, hidden: () => true, activated: () => true, state: 'running' },
    { muted: () => false, hidden: () => false, activated: () => false, state: 'running' },
    { muted: () => false, hidden: () => false, activated: () => true, state: 'suspended' },
  ]
  for (const c of cases) {
    const ac = fakeCtx(c.state)
    const s = createKartAudio({ ...c, context: () => ac })
    for (const fire of allSounds(s)) fire()
    s.setDriveState(drive())
    assert.equal(ac.nodes.length, 0, '一个节点都不建')
    assert.equal(ac.starts.length, 0, '零出声')
    s.dispose()
  }
  const none = createKartAudio({ ...on, context: () => null })
  for (const fire of allSounds(none)) fire()
  assert.doesNotThrow(() => none.setDriveState(drive()))
  assert.doesNotThrow(() => none.wake())
  none.dispose()
})

test('默认静音开关走 localStorage（glol.rideSoundMuted = 1）', () => {
  const prev = globalThis.localStorage
  const store = new Map([['glol.rideSoundMuted', '1']])
  globalThis.localStorage = { getItem: k => store.get(k) ?? null }
  try {
    const ac = fakeCtx()
    const s = createKartAudio({ context: () => ac, hidden: () => false, activated: () => true })
    for (const fire of allSounds(s)) fire()
    s.setDriveState(drive())
    assert.equal(ac.nodes.length, 0)
    store.delete('glol.rideSoundMuted')
    const n = ac.starts.length
    s.playGoHorn()
    assert.ok(ac.starts.length > n, '解除静音即恢复')
    s.dispose()
  } finally {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
})

test('wake：挂起的共享 ctx 尝试 resume，running / 无 ctx 不动', async () => {
  const suspended = fakeCtx('suspended')
  const s1 = createKartAudio({ ...on, context: () => suspended })
  s1.wake()
  assert.equal(suspended.resumed, 1)
  await Promise.resolve()
  s1.dispose()
  const running = fakeCtx()
  const s2 = createKartAudio({ ...on, context: () => running })
  s2.wake()
  assert.equal(running.resumed, 0)
  s2.dispose()
})

test('dispose：停掉全部活跃源、断开声床节点，重复调用与后续调用都安全', () => {
  const ac = fakeCtx()
  const s = createKartAudio({ ...on, context: () => ac })
  s.setDriveState(drive())
  s.playRocketLaunch()
  s.playFinish(true)
  s.playFault()
  const bedNodes = ac.nodes.slice(1, 15)
  assert.doesNotThrow(() => s.dispose())
  for (const x of ac.nodes.filter(x => x.kind === 'osc' || x.kind === 'buf')) {
    assert.ok(x.stopped > 0, '所有源被 stop')
  }
  for (const n of bedNodes) assert.ok(n.disconnected > 0, '声床节点被 disconnect')
  assert.doesNotThrow(() => s.dispose())
  assert.doesNotThrow(() => s.setDriveState(drive({ active: false })))
  assert.doesNotThrow(() => s.setDriveState(drive()))
  assert.doesNotThrow(() => s.playGoHorn())
  assert.doesNotThrow(() => s.dispose())
})