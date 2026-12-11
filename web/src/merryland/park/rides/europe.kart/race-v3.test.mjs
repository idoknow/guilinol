// V3 极速深度玩法（race.ts setConfig({ arcadeV3: true })）：默认零偏差、5灯事件、火箭起步、三阶漂移、
// 弯心 Apex、加速箭带、尾流 / 超车、改装 / 精英 AI、幽灵轨迹、冲线事件；全程不重叠、不瞬移、停稳交还 V1。
import assert from 'node:assert/strict'
import test from 'node:test'
import { kartFrame, kartPose, kartSlotDuration, kartSlotWait, kartTrack, KART_RACERS } from '../../lands/europe/kart.ts'
import { BOOST_S, CHARGE_S, D_MAX, FINISH_R, FINISH_S, LOOP_L, RACE_LAPS, V_TOP, carPose, createRace } from './race.ts'

const tr = kartTrack()
const fr = { x: 0, z: 0, psi: 0, k: 0 }
const DT = 1 / 60
const DEP = 1.6
const RIDE_T = 1.0
const hyp = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

/** 玩家车交还 V1 后 telemetry 回全 0 快照；取还在场时最后一帧的遥测。 */
const liveTel = frames => {
  for (let i = frames.length - 1; i >= 0; i--) if (frames[i].cars[0]) return frames[i].tel
  return frames[frames.length - 1].tel
}

const CFG_ON = { arcadeV3: true }

/** 跑一班（同 race.test.mjs 的钩子时序），可带 V3 配置；每帧收事件与遥测。 */
function runV3({ seats = 6, pk = 3, style = 'good', seed = 1, T1 = 50, armOff = Infinity, driveEnd = 41, cfg = null, script = null, each = null, dep = null, bgHooks = false } = {}) {
  const race = createRace({ seats, seed })
  if (cfg) race.setConfig(cfg)
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  const frames = []
  const events = []
  for (let t = 0; t < T1; t += DT) {
    race.arm(t < armOff)
    race.setPlayer(pk, t < armOff, RIDE_T, t >= RIDE_T && t < driveEnd)
    const c = race.cars[pk]
    let x = 0
    let y = 0
    if (script) [x, y] = script(race, c, t)
    else if (c && c.ph === 'loop' && style === 'good') {
      const k = kartFrame(tr, c.r + 1.5, fr).k
      const inside = k < -1e-3 ? 1 : k > 1e-3 ? -1 : 0
      y = 1
      let tgt = Math.abs(k) > 0.1 ? inside * 1.7 : 0
      for (const o of [...race.cars, ...race.bgs]) {
        if (!o || o === c || o.ph !== 'loop') continue
        const ds = o.r - c.r
        if (ds > 0 && ds < 9 && Math.abs(o.d - c.d) < 1.7) tgt = o.d > 0 ? o.d - 1.75 : o.d + 1.75
      }
      x = Math.abs(k) > 0.1 && Math.sign(tgt) === inside ? inside : Math.max(-1, Math.min(1, (tgt - c.d) * 1.5))
    } else if (style === 'good') y = 1
    else if (style === 'cruise') y = 0
    race.input(x, y)
    const v1u = t - DEP
    const poses = []
    for (let k = 0; k < seats; k++) {
      const u = dep ? t - dep[k] : v1u
      const uu = dep ? (Number.isNaN(u) || u < 0 || u > kartSlotDuration(k) + 0.5 ? NaN : u) : (v1u <= kartSlotDuration(k) + 0.5 ? v1u : NaN)
      const r = race.pose(k, t, out, uu)
      const w = kartSlotWait(k)
      poses.push(r == null ? { x: w.x, z: w.z, yaw: w.yaw, v1: true } : { x: out.x, z: out.z, yaw: out.yaw, v1: false })
    }
    const bg = []
    if (bgHooks) {
      for (let i = 0; i < KART_RACERS; i++) {
        const r = race.racer(i, t, out)
        if (r == null) kartPose(i, t, out)
        bg.push({ x: out.x, z: out.z, yaw: out.yaw, v1: r == null, opp: !!race.bgs[i]?.heat.player })
      }
    }
    for (const ev of race.consumeEvents()) events.push({ ...ev, t })
    const f = { t, poses, bg, cars: race.cars.map(c => (c ? { ph: c.ph, r: c.r, d: c.d, v: c.v, k: c.k, charge: c.charge, boostT: c.boostT, drift: c.drift, finT: c.finT } : null)), view: race.view(), tel: race.telemetry() }
    frames.push(f)
    each?.(race, f)
  }
  return { race, frames, events }
}

/** 两个发夹弯的弯心区（整圈顺时针，两弯 k<0 → 弯心都在 d>0 一侧）。 */
function hairpinZones() {
  let iE = 0
  let iW = 0
  for (let i = 0; i < tr.n; i++) {
    if (tr.x[i] > tr.x[iE]) iE = i
    if (tr.x[i] < tr.x[iW]) iW = i
  }
  const sE = iE * tr.step
  const sW = iW * tr.step
  assert.ok(kartFrame(tr, sE, fr).k < 0 && kartFrame(tr, sW, fr).k < 0, '发夹弯曲率方向')
  return [
    { id: 1, s0: sE - 7, s1: sE + 7, inside: 1 },
    { id: 2, s0: sW - 7, s1: sW + 7, inside: 1 },
  ]
}

test('默认零偏差：不调 setConfig 与 setConfig({ arcadeV3: false, ... }) 逐帧物理完全一致', () => {
  const snap = cfg => runV3({ pk: 2, style: 'good', seed: 5, cfg, T1: 45 }).frames.map(f => f.cars.map(c => (c ? [c.ph, c.r, c.d, c.v, c.finT] : null)))
  const base = snap(null)
  const off = snap({ arcadeV3: false, speedMul: 1.5, gripMul: 1.8, chargeMul: 3, eliteAi: true, boostAddS: 1 })
  assert.deepEqual(off, base)
})

test('不在玩家场：telemetry 全 0 静态快照，consumeEvents 为空且取后清空', () => {
  const race = createRace({ seats: 6, seed: 1 })
  race.setConfig(CFG_ON)
  const t0 = race.telemetry()
  assert.equal(t0.speedMps, 0)
  assert.equal(t0.speedKmh, 0)
  assert.equal(t0.driftTier, 0)
  assert.equal(t0.combo, 0)
  assert.equal(t0.driftScore, 0)
  assert.equal(t0.rocketLaunch, false)
  assert.deepEqual(t0.ghostLog, [])
  assert.deepEqual(race.consumeEvents(), [])
  race.advance(1)
  assert.deepEqual(race.consumeEvents(), [])
})

test('F1 五灯：count_beep 1→5 逐盏推事件，灯灭瞬间推 go；默认模式不推事件', () => {
  const { events, race } = runV3({ pk: 0, cfg: CFG_ON, T1: 8 })
  const beeps = events.filter(e => e.kind === 'count_beep')
  assert.deepEqual(beeps.map(e => e.step), [1, 2, 3, 4, 5])
  const go = events.find(e => e.kind === 'go')
  assert.ok(go, '要有 go 事件')
  assert.ok(beeps.every(e => e.t < go.t), '蜂鸣都在灯灭前')
  const h = race.heats.find(h => h.player)
  assert.ok(Math.abs(go.t - h.go) < 0.05, 'go 事件在灯灭那一帧')
  const plain = runV3({ pk: 0, T1: 8 })
  assert.deepEqual(plain.events, [])
})

test('火箭弹射：灯灭前踩住油门 → rocket 事件 + 0.95s 起步冲刺 + 150 分；灯灭后才踩不触发', () => {
  const held = runV3({ pk: 0, cfg: CFG_ON, script: () => [0, 1], T1: 12 })
  const rocket = held.events.find(e => e.kind === 'rocket')
  assert.ok(rocket, '踩住油门应有火箭起步')
  const tel = held.frames.find(f => f.t > rocket.t + 0.05)?.tel
  assert.ok(tel.rocketLaunch, 'rocketLaunch 置位')
  assert.ok(tel.driftScore >= 150, '火箭加 150 漂移分')
  const launchBoost = held.frames.find(f => f.t >= rocket.t && f.cars[0]?.ph === 'out')
  assert.ok(launchBoost && launchBoost.cars[0].boostT > 0.8, '起步即有 ~0.95s 冲刺')
  // 灯灭前 0.7s 外就松油：不触发
  const late = runV3({ pk: 0, cfg: CFG_ON, script: (race, c, t) => [0, t > 3.2 ? 1 : 0], T1: 12 })
  assert.ok(!late.events.some(e => e.kind === 'rocket'), '灯灭后才踩油门不该有火箭')
  assert.equal(late.frames[late.frames.length - 1].tel.rocketLaunch, false)
})

/** 漂移档位释放测试：chargeMul=2 快速蓄力，到目标档位松舵，量冲刺时长。 */
function tierRun(target, { fire = false, boostAddS = 0 } = {}) {
  let released = false
  let releaseBoost = NaN
  let releaseCharge = NaN
  let prevDrift = false
  let fireSaidNo = false
  const tiers = []
  const { events } = runV3({
    pk: 0, cfg: { arcadeV3: true, chargeMul: 2, boostAddS }, T1: 25,
    script: (race, c) => {
      if (!c || c.ph !== 'loop' || released) return [0, 1]
      const k = kartFrame(tr, c.r + 1.5, fr).k
      const inside = k < -1e-3 ? 1 : k > 1e-3 ? -1 : 0
      if (Math.abs(k) > 0.12 && c.v > 3.6) {
        if (fire && c.charge >= 0.2 && c.charge < 0.7) fireSaidNo = race.fire() === false
        if (c.charge >= target) {
          if (fire) { race.fire(); released = true; return [inside, 1] }
          released = true
          return [0, 1]
        }
        return [inside, 1]
      }
      return [0, 1]
    },
    each: (race, f) => {
      const c = f.cars[0]
      if (!c) return
      if (prevDrift && !c.drift && Number.isNaN(releaseBoost) && c.boostT > 0) {
        releaseBoost = c.boostT
        releaseCharge = c.charge
      }
      prevDrift = c.drift
    },
  })
  for (const e of events) if (e.kind === 'drift_tier') tiers.push(e.tier)
  return { releaseBoost, releaseCharge, tiers, fireSaidNo }
}

test('三阶漂移：1/2/3 档松开分别放 0.55s / 0.90s / BOOST_S+boostAddS 冲刺，跨档推 drift_tier 事件', () => {
  const t1 = tierRun(0.45)
  assert.ok(Math.abs(t1.releaseBoost + DT - 0.55) < 0.05, `1 档冲刺 ${t1.releaseBoost}`)
  assert.deepEqual(t1.tiers, [1])
  const t2 = tierRun(0.75)
  assert.ok(Math.abs(t2.releaseBoost + DT - 0.9) < 0.05, `2 档冲刺 ${t2.releaseBoost}`)
  assert.deepEqual(t2.tiers, [1, 2])
  const t3 = tierRun(1.0, { boostAddS: 0.5 })
  assert.ok(Math.abs(t3.releaseBoost + DT - (BOOST_S + 0.5)) < 0.05, `3 档冲刺 ${t3.releaseBoost}`)
  assert.deepEqual(t3.tiers, [1, 2, 3])
})

test('F 键提前释放：tier>=2 即可 fire（2 档 0.90s），不足 0.7 蓄力 fire 返回 false', () => {
  const r = tierRun(0.75, { fire: true })
  assert.ok(r.fireSaidNo, '蓄力不足 0.7 时 fire 应拒绝')
  assert.ok(Math.abs(r.releaseBoost + DT - 0.9) < 0.05, `F 键 2 档冲刺 ${r.releaseBoost}`)
})

test('弯心 Apex：贴弯心漂移触发加分 + 连击，每弯每圈最多一次；driftMult 缩放奖金', () => {
  const zones = hairpinZones()
  const mult = 1.5
  const { events, frames } = runV3({ pk: 0, cfg: { arcadeV3: true, apexZones: zones, driftMult: mult }, style: 'good', T1: 45 })
  const apex = events.filter(e => e.kind === 'apex')
  assert.ok(apex.length >= 1, '好好开应切到弯心')
  assert.ok(apex.length <= zones.length * RACE_LAPS, '每弯每圈最多一次')
  let combo = 0
  for (const e of apex) {
    combo = Math.min(6, combo + 1)
    assert.equal(e.combo, combo)
    assert.equal(e.bonus, Math.round(120 * combo * mult))
  }
  const last = liveTel(frames)
  assert.equal(last.apexHits, apex.length)
  assert.ok(last.maxCombo >= combo)
  assert.ok(last.driftScore >= apex.reduce((s, e) => s + e.bonus, 0), 'Apex 奖金计入漂移分')
})

test('加速箭带：压过即冲刺 + 80 分 + boost_pad 事件；长箭带 2.5s 冷却防连发', () => {
  const pad = { id: 7, s: FINISH_S + 12, d: -1.5, len: 4, wid: 2 }
  const { events, frames } = runV3({ pk: 0, cfg: { arcadeV3: true, boostPads: [pad] }, script: () => [0, 1], T1: 20 })
  const hits = events.filter(e => e.kind === 'boost_pad')
  assert.ok(hits.length >= 1, '压带应触发')
  assert.ok(hits.every(e => e.padId === 7))
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i].t - hits[i - 1].t >= 2.5 - 1e-9, '冷却防重')
  const after = frames.find(f => f.t >= hits[0].t)
  assert.ok(after.cars[0].boostT >= 0.8, '压带即有冲刺')
  assert.ok(after.tel.driftScore >= 80, '加 80 分')
  // 长箭带：冷却期内不重发
  const long = { id: 9, s: FINISH_S + 17, d: -1.5, len: 34, wid: 2.5 }
  const lr = runV3({ pk: 0, cfg: { arcadeV3: true, boostPads: [long] }, script: () => [0, 1], T1: 20 })
  const lh = lr.events.filter(e => e.kind === 'boost_pad')
  assert.ok(lh.length >= 2, '长箭带应触发多次')
  for (let i = 1; i < lh.length; i++) assert.ok(lh[i].t - lh[i - 1].t >= 2.5 - 1e-9, `冷却间隔 ${lh[i].t - lh[i - 1].t}`)
})

test('尾流吸气与超车：跟住同横带前车攒满 0.45s 进入 drafting，名次实打实上升推 overtake + 连击', () => {
  const dep = [1.6, 1.6, 1.6, 1.6, 1.6, 1.6]
  let sawDraft = false
  const { events, frames } = runV3({
    pk: 5, dep, cfg: { arcadeV3: true, speedMul: 1.15 }, T1: 45,
    script: (race, c) => (c && c.ph === 'loop' ? [Math.max(-1, Math.min(1, -c.d * 1.5)), 1] : [0, 1]),
    each: (race, f) => { if (f.tel.drafting) sawDraft = true },
  })
  assert.ok(sawDraft, '跟车应进入尾流')
  const overs = events.filter(e => e.kind === 'overtake')
  assert.ok(overs.length >= 1, '应有超车事件')
  for (const e of overs) {
    assert.ok(e.newRank >= 1)
    assert.equal(e.bonus, 100)
  }
  const last = frames[frames.length - 1].tel
  assert.ok(last.maxCombo >= 1)
  assert.ok(last.driftScore >= overs.length * 100, '超车奖金计入漂移分')
})

test('改装属性：speedMul 抬极速、gripMul 抬过弯限速、chargeMul 加快蓄力；总车速硬上限 15.5 m/s', () => {
  let vmax = 0
  let chargeFast = NaN
  const zones = hairpinZones()
  const pads = [{ id: 1, s: FINISH_S + 12, d: 0, len: 30, wid: 5 }]
  const { frames } = runV3({
    pk: 0, style: 'good', T1: 45,
    cfg: { arcadeV3: true, speedMul: 1.55, gripMul: 1.6, chargeMul: 3, boostAddS: 2, draftMul: 3, launchMul: 2, driftMult: 2, eliteAi: true, boostPads: pads, apexZones: zones },
    each: (race, f) => {
      const c = f.cars[0]
      if (!c) return
      vmax = Math.max(vmax, c.v)
      if (Number.isNaN(chargeFast) && c.drift && c.charge >= 1) chargeFast = f.t
    },
  })
  assert.ok(vmax > V_TOP, `改装后极速应超 V_TOP（${vmax}）`)
  assert.ok(vmax <= 15.5 + 1e-9, `硬上限 15.5（${vmax}）`)
  for (const f of frames) for (const c of f.cars) if (c) assert.ok(c.v <= 15.5 + 1e-9)
  const last = liveTel(frames)
  assert.ok(Math.abs(last.topSpeedKmh - vmax * 8.2) < 1e-6, 'topSpeedKmh = vmax × 8.2')
  assert.ok(last.speedKmh >= 0)
  // chargeMul=3：0.3s 内蓄满（对比 CHARGE_S=0.9）
  const driftStart = frames.find(f => f.cars[0]?.drift)?.t
  assert.ok(Number.isFinite(chargeFast) && chargeFast - driftStart < CHARGE_S / 2, 'chargeMul 加快蓄力')
})

test('精英 AI：非玩家配速 +0.05 封顶 0.96，玩家好好开依然能赢', () => {
  const paces = elite => {
    const { race } = runV3({ pk: 3, dep: [1.6, 1.6, 1.6, 1.6, 1.6, 1.6], cfg: { arcadeV3: true, eliteAi: elite }, T1: 8 })
    const h = race.heats.find(h => h.player)
    return h.cars.filter(c => c.k !== 3).map(c => c.pace)
  }
  const base = paces(false)
  const elite = paces(true)
  assert.equal(base.length, elite.length)
  for (let i = 0; i < base.length; i++) {
    assert.ok(elite[i] <= 0.96 + 1e-9, '封顶 0.96')
    assert.ok(elite[i] >= Math.min(0.96, base[i] + 0.05) - 1e-9, '抬升 +0.05')
  }
  const win = runV3({ pk: 3, dep: [1.6, 1.6, 1.6, 1.6, 1.6, 1.6], cfg: { arcadeV3: true, eliteAi: true, speedMul: 1.1 }, style: 'good' })
  assert.equal(win.race.result().rank, 1, '精英对手下好好开仍第一')
})

test('幽灵轨迹：灯灭起每 0.1s 一帧、冲线后完整定格、上限 300 帧', () => {
  const { frames } = runV3({ pk: 0, cfg: CFG_ON, style: 'good', T1: 45 })
  const goT = frames.find(f => f.view?.go)?.t
  const finF = frames.find(f => f.cars[0] && Number.isFinite(f.cars[0].finT))
  assert.ok(goT != null && finF, '应灯灭并冲线')
  const log = finF.tel.ghostLog
  assert.ok(log.length > 50, `一圈应有上百帧（${log.length}）`)
  assert.ok(log.length <= 300)
  assert.ok(log[0].t >= goT - 0.05, '灯灭后才开始录')
  assert.ok(log[log.length - 1].t <= finF.cars[0].finT + DT, '冲线后停录')
  for (let i = 1; i < log.length; i++) assert.ok(Math.abs(log[i].t - log[i - 1].t - 0.1) < 0.02, `采样间隔 ${log[i].t - log[i - 1].t}`)
  for (const g of log) {
    assert.ok(Number.isFinite(g.x) && Number.isFinite(g.z) && Number.isFinite(g.yaw) && Number.isFinite(g.roll))
    assert.ok(Math.abs(g.x) < 30 && Math.abs(g.z) < 12, '轨迹在场内')
  }
  // 冲线后继续跑，日志不再增长
  for (const f of frames) {
    if (f.cars[0] && Number.isFinite(f.cars[0].finT)) assert.equal(f.tel.ghostLog.length, log.length)
  }
})

test('冲线事件：finish 的 rank / win 与结算一致；遥测 speedKmh = v × 8.2', () => {
  const { race, events, frames } = runV3({ pk: 0, cfg: CFG_ON, style: 'good' })
  const fin = events.filter(e => e.kind === 'finish')
  assert.equal(fin.length, 1, '只推一次冲线')
  const res = race.result()
  assert.equal(fin[0].rank, res.rank)
  assert.equal(fin[0].win, res.rank === 1)
  for (const f of frames) {
    const c = f.cars[0]
    if (c) assert.ok(Math.abs(f.tel.speedKmh - c.v * 8.2) < 1e-9)
  }
})

test('V3 全开不变量：不重叠、不瞬移、限速内、停稳交还 V1（含背景绕圈车让道）', () => {
  const zones = hairpinZones()
  const pads = [
    { id: 1, s: FINISH_S + 12, d: 0, len: 6, wid: 4 },
    { id: 2, s: FINISH_S + LOOP_L * 0.55, d: 0, len: 6, wid: 4 },
  ]
  const cfg = { arcadeV3: true, speedMul: 1.4, gripMul: 1.4, chargeMul: 2, boostAddS: 0.6, draftMul: 1.5, launchMul: 1.5, driftMult: 1.5, eliteAi: true, boostPads: pads, apexZones: zones }
  for (const [pk, style] of [[0, 'good'], [3, 'good'], [5, 'cruise']]) {
    let minGap = Infinity
    let maxJump = 0
    let maxYaw = 0
    let bgYield = Infinity
    let bgOpp = Infinity
    let bgMove = 0
    const { frames, race } = runV3({ pk, style, cfg, T1: 140, armOff: 75, bgHooks: true, dep: [1.6, 1.6, 1.6, 1.6, 1.6, 1.6] })
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]
      for (let a = 0; a < 6; a++) {
        const ca = f.cars[a]
        if (!ca || ca.ph === 'grid' || ca.ph === 'park') continue
        for (let b = a + 1; b < 6; b++) {
          const cb = f.cars[b]
          if (!cb || cb.ph === 'grid' || cb.ph === 'park') continue
          minGap = Math.min(minGap, hyp(f.poses[a], f.poses[b]))
        }
        for (const g of f.bg) {
          const d = hyp(g, f.poses[a])
          if (g.opp) bgOpp = Math.min(bgOpp, d)
          else bgYield = Math.min(bgYield, d)
        }
        assert.ok(ca.v <= 15.5 + 1e-9)
      }
      if (i > 0) {
        for (let k = 0; k < 6; k++) {
          maxJump = Math.max(maxJump, hyp(frames[i - 1].poses[k], f.poses[k]))
          const dy = frames[i - 1].poses[k].yaw
          maxYaw = Math.max(maxYaw, Math.abs(Math.atan2(Math.sin(f.poses[k].yaw - dy), Math.cos(f.poses[k].yaw - dy))))
        }
        for (let q = 0; q < KART_RACERS; q++) bgMove = Math.max(bgMove, hyp(frames[i - 1].bg[q], f.bg[q]))
      }
    }
    assert.ok(minGap > 1.2, `${style} pk${pk} 两车最近 ${minGap.toFixed(2)} m`)
    assert.ok(maxJump < 0.6, `${style} pk${pk} 单帧位移 ${maxJump.toFixed(3)}`)
    assert.ok(maxYaw < 0.4, `${style} pk${pk} 单帧转角 ${maxYaw.toFixed(3)}`)
    // V3 极速 + 冲刺下甩尾偏摆余量略小于 V2 的 1.4（仍高于不重叠下限 1.2；V2 标准由 bg.test.mjs 原样锁死）
    assert.ok(bgYield >= 1.3, `${style} pk${pk} 绕圈车让道最近 ${bgYield.toFixed(2)}`)
    if (Number.isFinite(bgOpp)) assert.ok(bgOpp >= 1.2, `${style} pk${pk} 陪跑最近 ${bgOpp.toFixed(2)}`)
    // V3 极速追近时 resolve 纠偏上限 SHIFT_MAX=0.45/步 + 自身移动 ≤0.2（V2 的 0.35 标准由 bg.test.mjs 原样锁死）
    assert.ok(bgMove < 0.65, `${style} pk${pk} 绕圈车单帧位移 ${bgMove.toFixed(3)}`)
    // 2 圈：最晚 ≈ 65 s 停稳
    const at50 = frames.find(f => f.t >= 70)
    for (let k = 0; k < 6; k++) {
      const c = at50.cars[k]
      assert.ok(c ? c.ph === 'park' : at50.poses[k].v1, `${style} pk${pk} 车 ${k} 70s 应停好或交还`)
      const w = kartSlotWait(k)
      assert.ok(Math.hypot(at50.poses[k].x - w.x, at50.poses[k].z - w.z) < 1e-6, `车 ${k} 停在自己车位`)
    }
    const last = frames[frames.length - 1]
    assert.ok(last.poses.every(p => p.v1), '离开后都交还 V1')
    assert.ok(last.bg.every(b => b.v1), '绕圈车都交还 V1')
    assert.ok(!race.busy(), '没有残留接管')
  }
})

test('V3 独跑陪跑：绕圈车对手照样下场、冲线、交还；玩家好好开第一', () => {
  const { race, events } = runV3({ pk: 2, dep: [NaN, NaN, 1.6, NaN, NaN, NaN], cfg: { arcadeV3: true, eliteAi: true }, style: 'good', T1: 95, armOff: 60, driveEnd: 45, bgHooks: true })
  const res = race.result()
  assert.ok(res && res.finished && res.rank === 1, `独跑好好开第一（${JSON.stringify(res)}）`)
  assert.ok(res.field >= 2, '有陪跑对手')
  assert.ok(events.some(e => e.kind === 'finish' && e.win), '冲线事件 win')
})