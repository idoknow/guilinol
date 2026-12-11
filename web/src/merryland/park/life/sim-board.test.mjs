// IDOK-644 V2 上下车时序（V1-RIDE-FLOW.md「V2 上下车时序（12-05）」）：
// 小设施挂 rideMovingHook 的（卡丁车）NPC 等车停稳才下；没挂钩子的照 rideS 下；放行只放离队首 ≤ REACH_M 的 NPC；
// 同班坐好的（NPC 与同班玩家）一起开、同帧进 ride；上一班没回站下一班不开 → 共用发车计时的载具（画舫）
// 任何乘客进 ride 那帧都不会被放到已离岸的船上（含 45 s 超时掉队、上一班推迟开船）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf } from '../dress/enclosure.ts'
import { createRider, rideDuration, rideMovingHook } from '../play/ride-flow.ts'
import { createKartNpcHook, kartNpcMoving, kartOfSlot } from '../rides/europe.kart/npc.ts'
import { KART_RIDE_COUNTDOWN_S, kartRidePoseSlot, kartRideWait, kartSlotDuration, kartSlotWait } from '../lands/europe/kart.ts'
import { boatMatrix, cruiseSession } from '../rides/mantuoluo.cruise/seat.ts'
import { createCrowdSim } from './sim.ts'

const DT = 0.1
const REACH_M = 10
/** ride-flow NPC_PAUSE_S：NPC 到站停稳后停这么久才离座。 */
const NPC_PAUSE_S = 0.6
/** sim HOLD_MAX_S / BACK_GAP_S。 */
const HOLD_MAX_S = 45
const BACK_GAP_S = 1
/** NPC 落座过渡帧数（SEAT_SETTLE_S 0.8 s）。 */
const SETTLE_F = Math.round(0.8 / DT)
const src = f => readFileSync(new URL(f, import.meta.url), 'utf8')

/**
 * 仿 flow-session 的玩家：上座那一刻取 rider.seatS（ride-flow 本次落座过渡时长），seating 段 stageT 满 seatS = 坐稳（settled）。
 * seat(o, ctx) 写座位（眼位）；返回 { rider, settled() }。
 */
function playerRider(geo, rideS, seat) {
  let seatS = 0.8
  const env = {
    seat(o, ctx) {
      seat(o, ctx)
      return true
    },
    moving: null,
    ground: () => 1.6,
  }
  const rider = createRider(geo, {
    rideS,
    onEvent: ev => {
      if (ev === 'seat') seatS = rider.seatS
    },
  })
  return { rider, env, settled: () => rider.stage === 'seating' && rider.stageT >= seatS - 1e-6 }
}

/** 真园区里某个流程项目的围合 / 迷宫 / 上客路（同 sim-flow.test.mjs），flow 配置用项目自己的 flow.ts。 */
async function ride(id) {
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  let cfg = {}
  try {
    cfg = (await import(`../rides/${id}/flow.ts`)).default ?? {}
  } catch {}
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows: new Map([[id, cfg]]) })
  const a = attractions.find(x => x.id === id)
  const geo = riderGeoOf(enc.get(id), mazes.get(id))
  const dests = [
    { id, at: a.entrance, weight: 30, kind: 'attraction', queue: geo.queue, capacity: a.capacity, rounds: 2, cycleS: a.cycleS, land: a.land, flow: { geo, rideS: rideDuration(a.cycleS) } },
    { id: 'linger', at: [a.entrance[0] + 30, a.entrance[1]], weight: 1, kind: 'linger', land: a.land },
  ]
  return { a, geo, paths, dests, rideS: rideDuration(a.cycleS) }
}

/** 跑 sim，逐帧回调 (k, t, i, 旧阶段, 新阶段)；pre(k, t) 在每帧 step 前调。 */
function run(sim, focus, seconds, onStage, pre) {
  const n = sim.agents.length
  const last = new Array(n).fill(null)
  let t = 0
  for (let k = 0; k < seconds / DT; k++) {
    pre?.(k, t)
    sim.step(DT, focus, 0)
    t += DT
    for (let i = 0; i < n; i++) {
      const st = sim.flowStage(i)
      if (st !== last[i]) {
        onStage(k, t, i, last[i], st)
        last[i] = st
      }
    }
  }
}

test('卡丁车判定：V1 本趟倒数 / 进位停好 = 停着，离开车位 = 在开，没这一趟 / 记录过期 = null；大奖赛返回照抄', () => {
  for (const seats of [6, 4]) {
    for (let slot = 0; slot < 6; slot++) {
      const k = kartOfSlot(slot, seats)
      assert.equal(k, slot % seats)
      const pose = { x: 0, z: 0, yaw: 0, roll: 0 }
      const w = kartSlotWait(k)
      const dur = kartSlotDuration(k)
      for (let u = -1.6; u <= dur + 0.5; u += 0.05) {
        kartRidePoseSlot(u, k, pose)
        const away = Math.hypot(pose.x - w.x, pose.z - w.z) > 1e-3
        assert.equal(kartNpcMoving(k, 100, 100, u, -1), u < dur && away, `车 ${k} u=${u.toFixed(2)}`)
      }
      assert.equal(kartNpcMoving(k, 100, 100, -0.5, -1), false, '倒数中 = 停着')
      assert.equal(kartNpcMoving(k, 100, 100, dur + 0.2, -1), false, '回位后 = 停着')
      assert.equal(kartNpcMoving(k, 100, 100, NaN, -1), null, '没这一趟')
      assert.equal(kartNpcMoving(k, 100, 99, 10, -1), null, '记录过期')
      assert.equal(kartNpcMoving(k, 100, 100, NaN, 1), true, '大奖赛在跑')
      assert.equal(kartNpcMoving(k, 100, 100, 10, 0), false, '大奖赛停在车位')
    }
    // index.ts 挂的钩子对象：log 记 karts.ts 位姿问询（大奖赛返回 true / false / null），moving 按座位号查对应那辆车
    const h = createKartNpcHook(seats)
    for (let slot = 0; slot < 6; slot++) {
      const k = kartOfSlot(slot, seats)
      assert.equal(h.moving(slot, 50), null, '没记过')
      h.log(k, 50, NaN, true)
      assert.equal(h.moving(slot, 50.2), true, '大奖赛在跑')
      h.log(k, 50, 10, false)
      assert.equal(h.moving(slot, 50.2), false, '大奖赛停在车位')
      for (const u of [-0.5, 10, kartSlotDuration(k) + 0.2, NaN]) {
        h.log(k, 50, u, null)
        assert.equal(h.moving(slot, 50.2), kartNpcMoving(k, 50.2, 50, u, -1), `V1 u=${u}`)
      }
      assert.equal(h.moving(slot, 50.6), null, '记录过期')
      h.log(k, 0, NaN, null)
    }
    h.log(seats, 50, 10, true)
    h.log(-1, 50, 10, true)
  }
})

/** NPC 在座位上的阶段（seated.ts seatedStage：这几段每帧读座位）。 */
const SEATED = new Set(['seating', 'ride', 'landed', 'unseating'])

/** 包一层钩子：同一时刻同一座位被问第二次就记一笔（一座一帧最多问一次）。 */
function onceGuard(fn) {
  let frameT = NaN
  const asked = new Set()
  const g = (slot, t) => {
    if (t !== frameT) {
      frameT = t
      asked.clear()
    }
    if (asked.has(slot)) g.dup++
    asked.add(slot)
    return fn(slot, t)
  }
  g.dup = 0
  return g
}

/**
 * 仿 lands/europe/karts.ts 乘坐车：读座位（seated.ts 每帧读 seating / ride / landed / unseating 段的座）时
 * 隔 SEAT_GAP_S 没读过 = 新一趟（BATCH_S 内陆续坐进来的共用出发时刻与 kartRideWait）；animator 每帧问每辆车位姿，
 * 都经 kartHelm.pose 把 (t, v1u, 大奖赛返回) 记进 index.ts 的 createKartNpcHook。开趟常数与 u 的算法由源码断言钉住。
 */
function kartFleet(seats, hook) {
  const SEAT_GAP_S = 0.75
  const BATCH_S = 5
  const seatT = new Array(seats).fill(-Infinity)
  const rideT0 = new Array(seats).fill(-Infinity)
  const rideW = new Array(seats).fill(0)
  let batchT0 = -Infinity
  let batchW = 0
  const rideU = (k, t) => t - rideT0[k] - KART_RIDE_COUNTDOWN_S - rideW[k]
  const riding = (k, t) => t >= rideT0[k] && rideU(k, t) <= kartSlotDuration(k) + 0.5
  const pose = (k, t) => hook.log(k, t, riding(k, t) ? rideU(k, t) : NaN, null)
  return {
    seat(t, slot) {
      const k = kartOfSlot(slot, seats)
      if (!(t >= seatT[k] && t - seatT[k] < SEAT_GAP_S)) {
        if (!(t >= batchT0 && t - batchT0 < BATCH_S)) {
          batchT0 = t
          batchW = kartRideWait(t)
        }
        rideT0[k] = batchT0
        rideW[k] = batchW
      }
      seatT[k] = t
      pose(k, t)
    },
    update(t) {
      for (let k = 0; k < seats; k++) pose(k, t)
    },
    /** 第 k 辆本趟 V1 u = 0 的时刻（倒数 + 错车等待结束）。 */
    dep: k => rideT0[k] + KART_RIDE_COUNTDOWN_S + rideW[k],
    u: (k, t) => (riding(k, t) ? rideU(k, t) : NaN),
  }
}

test('卡丁车真钩子（index.ts 挂的 createKartNpcHook + karts.ts 开趟规则）：车开出才进 ride、跑完回位停稳才下，下车时刻 ≥ 发车 + 实跑 + 0.6 s', async () => {
  const idx = src('../rides/europe.kart/index.ts')
  assert.match(idx, /const npc = createKartNpcHook\(seats\)/)
  assert.match(idx, /const res = live \? race\.pose\(k, t, out, v1u\) : null\n\s+npc\.log\(k, t, v1u, res\)/)
  assert.match(idx, /kartHelm\.pose = helmPose\n\s+rideMovingHook\.set\(RIDE_ID, npc\.moving\)/)
  assert.match(idx, /if \(rideMovingHook\.get\(RIDE_ID\) === npc\.moving\) rideMovingHook\.delete\(RIDE_ID\)/)
  const karts = src('../lands/europe/karts.ts')
  assert.match(karts, /const SEAT_GAP_S = 0\.75\n/)
  assert.match(karts, /const BATCH_S = 5\n/)
  assert.match(karts, /const rideU = \(k: number, t: number\) => t - rideT0\[k\] - KART_RIDE_COUNTDOWN_S - rideW\[k\]\n/)
  assert.match(karts, /const riding = \(k: number, t: number\) => t >= rideT0\[k\] && rideU\(k, t\) <= kartSlotDuration\(k\) \+ 0\.5\n/)
  assert.match(karts, /kartHelm\.pose\?\.\(k, t, out, riding\(k, t\) \? rideU\(k, t\) : NaN\)/)

  const { a, geo, paths, dests, rideS } = await ride('europe.kart')
  for (const [tier, seats] of [['desktop', 6], ['mobile', 4]]) {
    const npc = createKartNpcHook(seats)
    const fleet = kartFleet(seats, npc)
    const hook = onceGuard(npc.moving)
    rideMovingHook.set(a.id, hook)
    try {
      const sim = createCrowdSim({ paths, destinations: dests, tier, seed: 2644 })
      const n = sim.agents.length
      const last = new Array(n).fill(null)
      const rideAt = new Float64Array(n)
      const landAt = new Float64Array(n)
      const kOf = new Int32Array(n)
      /** 这一趟坐着时车开过（钩子这一帧读到的上一帧记录 = 在开）。 */
      const ran = new Uint8Array(n)
      const bad = []
      let trips = 0
      let still = 0
      let t = 0
      for (let f = 0; f < 600 / DT; f++) {
        sim.step(DT, [geo.arch.x, geo.arch.z], 0)
        t += DT
        for (let i = 0; i < n; i++) {
          const info = sim.flowSeat(i)
          const st = info?.stage ?? null
          if (info && (st === 'ride' || st === 'landed')) {
            const k = kartOfSlot(info.slot, seats)
            // 钩子这一帧（step 里）读到的是上一帧的记录
            const on = kartNpcMoving(k, t, t - DT, fleet.u(k, t - DT), -1) === true
            if (st === 'ride' && on) ran[i] = 1
            if (st === 'landed' && last[i] === 'ride' && on) bad.push(`${tier} ${i} 车 ${k} 还在跑就到站`)
          }
          if (st !== last[i] && info) {
            const k = kartOfSlot(info.slot, seats)
            if (st === 'ride') {
              rideAt[i] = t
              kOf[i] = k
              ran[i] = kartNpcMoving(k, t, t - DT, fleet.u(k, t - DT), -1) === true ? 1 : 0
            }
            if (last[i] === 'ride' && st === 'landed') {
              landAt[i] = t
              if (ran[i]) {
                trips++
                // 停稳 = 上一帧已跑满全程（回到车位）
                const run1 = t - DT - fleet.dep(k)
                if (!(run1 >= kartSlotDuration(k) - 1e-6)) bad.push(`${tier} ${i} 车 ${k} 跑了 ${run1.toFixed(2)} s / ${kartSlotDuration(k).toFixed(2)} s 就到站`)
              } else {
                // 车没开过（移动档 4 辆车 6 个座位：两人共一车，后坐的读座不间断就不开新一趟，V1 原样）：照 rideS 下
                still++
                if (Math.abs(t - rideAt[i] - rideS) > DT + 1e-6) bad.push(`${tier} ${i} 车没开、乘坐 ${(t - rideAt[i]).toFixed(2)} s ≠ rideS`)
              }
            }
            if (last[i] === 'landed' && st === 'unseating') {
              const k2 = kOf[i]
              if (!(t - landAt[i] >= NPC_PAUSE_S - 1e-6)) bad.push(`${tier} ${i} 停稳 ${(t - landAt[i]).toFixed(2)} s 就离座`)
              if (ran[i] && !(t - fleet.dep(k2) >= kartSlotDuration(k2) + NPC_PAUSE_S - 1e-6)) bad.push(`${tier} ${i} 发车后 ${(t - fleet.dep(k2)).toFixed(2)} s 就离座`)
            }
          }
          last[i] = st
          if (info && SEATED.has(st)) fleet.seat(t, info.slot)
        }
        fleet.update(t)
      }
      assert.deepEqual(bad.slice(0, 5), [], `${tier} ${bad.length} 处`)
      assert.equal(hook.dup, 0, `同一帧同一座位重复问钩子 ${hook.dup} 次`)
      assert.ok(trips >= a.capacity, `${tier} 跟车跑完整趟 ${trips} 人`)
      if (seats >= a.capacity) assert.equal(still, 0, `${tier} 一座一车还有 ${still} 人坐了没开的车`)
      assert.ok(kartSlotDuration(0) > rideS, '实跑比 rideS 长：钩子把乘坐拉长到整趟')
    } finally {
      rideMovingHook.delete(a.id)
    }
  }
})

/**
 * 假车队（每座一辆）：开趟时刻由用例在 NPC 进 seating / 进 ride 那帧记下（dep），之后：倒数 2 s（停着）→ 跑 TRIP_S（在开）
 * → 进位停 PARK_S（停着）→ 之后 null（这一趟结束）；runS 有限 = 跑了 runS 就一直 null（中途车不在画、记录过期）。
 */
function fakeKart(TRIP_S, PARK_S = 1.2, runS = Infinity) {
  const dep = new Map()
  const state = (slot, t) => {
    const t0 = dep.get(slot)
    if (t0 === undefined) return 'none'
    const u = t - t0
    if (u >= 2 + runS) return 'none'
    return u < 2 ? 'wait' : u < 2 + TRIP_S ? 'run' : u < 2 + TRIP_S + PARK_S ? 'park' : 'none'
  }
  const fn = (slot, t) => {
    const s = state(slot, t)
    return s === 'run' ? true : s === 'wait' || s === 'park' ? false : null
  }
  return { dep, state, fn }
}

test('卡丁车假钩子：发车前倒数 / 等灯（停着）不误下车，实跑长于 / 短于 rideS 都等回位停稳 0.6 s 再下，中途钩子不管了退回 rideS', async () => {
  const { a, geo, paths, dests, rideS } = await ride('europe.kart')
  const cases = [
    // seating 段钩子 null（车还没开趟）→ 进 ride 后才倒数（Carbon 复审场景：null → ride → false 不能当到站）
    { name: '进 ride 才开趟 · 实跑 52 s', TRIP: 52, at: 'ride' },
    { name: '进 ride 才开趟 · 实跑 20 s', TRIP: 20, at: 'ride' },
    { name: '一落座就开趟 · 实跑 52 s', TRIP: 52, at: 'seating' },
    { name: '跑了 10 s 钩子变 null', TRIP: 52, at: 'ride', runS: 10 },
  ]
  for (const c of cases) {
    const kart = fakeKart(c.TRIP, 1.2, c.runS)
    const hook = onceGuard(kart.fn)
    rideMovingHook.set(a.id, hook)
    try {
      const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 2644 })
      const rideAt = new Map()
      const depOf = new Map()
      const landAt = new Map()
      const bad = []
      let rides = 0
      run(sim, [geo.arch.x, geo.arch.z], 500, (k, t, i, prev, st) => {
        const seat = sim.flowSeat(i)
        if (st === c.at) kart.dep.set(seat.slot, t)
        if (st === 'ride') {
          rideAt.set(i, t)
          depOf.set(i, kart.dep.get(seat.slot))
        }
        if (st === 'seating' && kart.state(seat.slot, t - DT) === 'run') bad.push(`${i} 车在跑时上座`)
        if (prev === 'ride' && st === 'landed') {
          rides++
          landAt.set(i, t)
          const dep = depOf.get(i)
          const ride1 = t - rideAt.get(i)
          if (c.runS !== undefined) {
            // 中途不管了：照 rideS 计时（不早不晚）
            if (Math.abs(ride1 - rideS) > DT + 1e-6) bad.push(`${i} 乘坐 ${ride1.toFixed(2)} s ≠ rideS`)
          } else {
            const run1 = t - dep
            // 停稳那帧才下：不早于发车 + 实跑，也不拖（实跑 < rideS 也照车下，不等满 rideS）
            if (!(run1 >= 2 + c.TRIP - 1e-6)) bad.push(`${i} 发车后 ${run1.toFixed(2)} s 就到站（倒数 2 + 实跑 ${c.TRIP}）`)
            if (!(run1 <= 2 + c.TRIP + DT + 1e-6)) bad.push(`${i} 车停稳 ${(run1 - 2 - c.TRIP).toFixed(2)} s 才到站`)
          }
        }
        if (prev === 'landed' && st === 'unseating') {
          if (!(t - landAt.get(i) >= NPC_PAUSE_S - 1e-6)) bad.push(`${i} 停稳 ${(t - landAt.get(i)).toFixed(2)} s 就离座`)
          if (c.runS === undefined && !(t - depOf.get(i) >= 2 + c.TRIP + NPC_PAUSE_S - 1e-6)) bad.push(`${i} 发车后 ${(t - depOf.get(i)).toFixed(2)} s 就离座`)
        }
      })
      assert.deepEqual(bad.slice(0, 5), [], `${c.name}：${bad.length} 处`)
      assert.equal(hook.dup, 0, `${c.name}：同一帧同一座位重复问钩子 ${hook.dup} 次`)
      assert.ok(rides >= a.capacity, `${c.name}：下车 ${rides} 人`)
    } finally {
      rideMovingHook.delete(a.id)
    }
  }
})

test('卡丁车玩家（挂钩子）：玩家与 NPC 同帧问同一座位只问一次（钩子缓存按乘坐时钟）；玩家坐稳后车开了就跟车进 ride，不被同班锁在座位过渡里；车停稳才下', async () => {
  const { a, geo, paths, dests } = await ride('europe.kart')
  const TRIP = 52
  // 发车间隔 40 s（< 一趟 54 s）：下一班同座位号的 NPC 在玩家车上时就到上座点等车 / 上一班同座位的还在车上，玩家与 NPC 同帧问同一座位
  const ds = dests.map(d => ({ ...d }))
  ds[0].cycleS = 40
  ds[0].flow = { ...ds[0].flow, rideS: rideDuration(40) }
  // lead：玩家上座时这辆车已倒数了多久（1.5 = 坐下 0.5 s 车就开出，落座过渡还没走完；同班 NPC 多半还没坐稳）
  for (const { mode, lead } of [{ mode: 'eager', lead: 0 }, { mode: 'eager', lead: 1.5 }, { mode: 'auto', lead: 0 }, { mode: 'auto', lead: 1.5 }]) {
    const kart = fakeKart(TRIP)
    const hook = onceGuard(kart.fn)
    rideMovingHook.set(a.id, hook)
    try {
      let t = 0
      // 同 park.ts：乘坐时钟（atmo.uTime）本帧先给 flow-session 玩家、再给 crowd.step 里的 NPC，同一个值
      const sim = createCrowdSim({ paths, destinations: ds, tier: 'desktop', seed: 2644, rideClock: () => t })
      const n = sim.agents.length
      const last = new Array(n).fill(null)
      const [bx, bz] = geo.board[geo.board.length - 1]
      const pr = playerRider(geo, ds[0].flow.rideS, o => {
        o.x = bx + 1
        o.y = 1
        o.z = bz
        o.yaw = 0
      })
      const P = { admitF: -1, rideF: -1, landF: -1, idleF: -1, moved: false, dep: NaN }
      const bad = []
      let settled = false
      let joined = false
      // ② 去插队后玩家排队尾（迷宫满队 ~63 人），按 6 人 / 40 s 放行要 ~520 s 才轮到、再跑完一趟，窗口放宽到 760 s
      for (let k = 0; k < 760 / DT; k++) {
        t += DT
        const rider = pr.rider
        if (!joined && t >= 60) {
          joined = true
          const slot = sim.joinQueue(a.id)
          assert.ok(slot >= 0)
          rider.join({ x: geo.arch.x, y: 1.6, z: geo.arch.z, yaw: 0 }, slot)
        }
        if (joined && P.idleF < 0) {
          if (rider.stage === 'queue') {
            const q = sim.playerQueue(rider.qArc)
            if (q && q.id === a.id && q.boarded) {
              rider.admit(q.seat ?? 0)
              P.admitF = k
            } else if (q && q.id === a.id) {
              rider.setSlot(q.ahead)
              rider.setCap(q.capLeft ?? -Infinity)
            } else assert.fail('玩家被挤出队')
          }
          const before = rider.stage
          if (mode === 'eager' && rider.stage === 'load') rider.seat(pr.env)
          pr.env.moving = sim.flowPlayerMoving(a.id, rider, settled, t)
          // 到站停稳就按 F 离座（假车队一座一车：在车上干坐 20 s 会让下一班同座位号的 NPC 坐进同一辆车把人再带一圈）
          if (rider.stage === 'landed') rider.unseat(pr.env)
          rider.step(DT, pr.env)
          const st = rider.stage
          if (st === 'seating' && before !== 'seating') kart.dep.set(rider.slot, t - lead)
          if (st === 'ride' && before === 'seating') {
            P.rideF = k
            P.dep = kart.dep.get(rider.slot)
          }
          if (st === 'ride' && kart.state(rider.slot, t) === 'run') P.moved = true
          if (st === 'landed' && before === 'ride') {
            P.landF = k
            if (P.moved && !(t - P.dep >= 2 + TRIP - 1e-6)) bad.push(`玩家 发车后 ${(t - P.dep).toFixed(2)} s 车没停稳就到站`)
          }
          settled = pr.settled()
          // 坐稳了、车已开出：这一步就该跟车进 ride（玩家的车在跑，人还在座位过渡里 = 车开走了人没跟上）
          if (settled && kart.state(rider.slot, t) === 'run') bad.push(`玩家 t ${t.toFixed(1)} s 坐稳了车在跑还在 seating`)
          if (st === 'idle') P.idleF = k
        }
        sim.step(DT, [geo.arch.x, geo.arch.z], 0)
        for (let i = 0; i < n; i++) {
          const info = sim.flowSeat(i)
          const st = info?.stage ?? null
          if (st === 'seating' && last[i] !== 'seating') kart.dep.set(info.slot, t)
          last[i] = st
        }
      }
      const tag = `${mode} / 车已倒数 ${lead} s`
      assert.ok(P.admitF > 0 && P.rideF > 0 && P.landF > 0 && P.idleF > 0, `${tag}：玩家放行 ${P.admitF} / 进 ride ${P.rideF} / 到站 ${P.landF} / 走完 ${P.idleF}`)
      assert.ok(P.moved, `${tag}：玩家这一趟车没开过（场景没测到）`)
      assert.deepEqual(bad.slice(0, 5), [], `${tag}：${bad.length} 处`)
      assert.equal(hook.dup, 0, `${tag}：同一帧同一座位重复问钩子 ${hook.dup} 次`)
    } finally {
      rideMovingHook.delete(a.id)
    }
  }
})

test('落座过渡时长：flow-session 判坐稳用 Rider 报的 seatS（= ride-flow blendTime / 台面落座时长，按时长判，不按离座位多近）', () => {
  const rf = src('../play/ride-flow.ts')
  assert.match(rf, /\nconst BLEND_MIN_S = 0\.8\n/)
  assert.match(rf, /\nconst BLEND_MAX_S = 5\n/)
  assert.match(rf, /const blendTime = \(to: Readonly<Pose>\) => clamp\(Math\.hypot\(to\.x - pose\.x, to\.y - pose\.y, to\.z - pose\.z\) \/ FLOW_BLEND_MPS, BLEND_MIN_S, BLEND_MAX_S\)/)
  // V2 上下客框架：落座时长由 Rider 自己报（seatS = 本次 seating 的 blendS），flow-session 直接拿，不再另算一遍
  assert.match(rf, /seatS = blendS/)
  assert.match(rf, /get seatS\(\)/)
  const fs = src('../flow-session.ts')
  assert.match(fs, /seatS = r\.seatS/)
  assert.match(fs, /settled = st === 'seating' && rider\.stageT >= seatS - 1e-6\n/)
  assert.match(fs, /flowPlayerMoving\?\.\(cur\.spec\.id, rider, settled, clock\)/)
})

test('没挂钩子的小设施：下车时刻不变（进 ride 后正好 rideS 下）', async () => {
  for (const id of ['china.carousel', 'europe.kart']) {
    const { geo, paths, dests, rideS } = await ride(id)
    assert.equal(rideMovingHook.has(id), false)
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 644 })
    const rideAt = new Map()
    const durs = []
    run(sim, [geo.arch.x, geo.arch.z], 400, (k, t, i, prev, st) => {
      if (st === 'ride') rideAt.set(i, t)
      if (prev === 'ride' && st === 'landed') durs.push(t - rideAt.get(i))
    })
    assert.ok(durs.length >= 4, `${id} 下车 ${durs.length} 人`)
    for (const d of durs) assert.ok(Math.abs(d - rideS) <= DT + 1e-6, `${id} 乘坐 ${d.toFixed(2)} s ≠ rideS ${rideS}`)
  }
})

test('放行只放离队首 ≤ REACH_M 的 NPC：更远的不进本班，下一班补上', async () => {
  const { geo, paths, dests } = await ride('mantuoluo.cruise')
  // 换个没登记需求档的 id：每班按满座放（batchCap = capacity），截人只来自 REACH_M；
  // 14 座：一班排紧 14 × 0.7 = 9.8 m < REACH_M，截线就是 REACH_M
  dests[0].id = 'test.reach'
  dests[0].capacity = 14
  const a = { capacity: 14 }
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 644 })
  const n = sim.agents.length
  const left = new Float64Array(n)
  const queued = new Uint8Array(n)
  /** 每次放行：帧号 / 放进的人 / 当时在排队但没放的（离队首米数）。 */
  const admits = []
  let cur = null
  run(
    sim,
    [geo.arch.x, geo.arch.z],
    1500,
    (k, t, i, prev, st) => {
      if (prev === 'queue' && st === 'gate') {
        if (!cur || cur.k !== k) {
          cur = { k, in: new Map(), out: new Map() }
          admits.push(cur)
          for (let j = 0; j < n; j++) if (queued[j]) cur.out.set(j, left[j])
        }
        cur.in.set(i, left[i])
        cur.out.delete(i)
      }
    },
    () => {
      for (let i = 0; i < n; i++) {
        queued[i] = sim.flowStage(i) === 'queue' ? 1 : 0
        left[i] = sim.flowLeft(i)
      }
    },
  )
  assert.ok(admits.length >= 4, `放行 ${admits.length} 班`)
  // 放进本班的：放行前一帧离队首 ≤ REACH_M（这一帧最多再走 0.165 m）
  for (const b of admits) for (const [i, l] of b.in) assert.ok(l <= REACH_M + 0.2, `${i} 离队首 ${l.toFixed(1)} m 也放了`)
  // 截下的（离队首 > REACH_M、本班还有空座）：下一班补上
  let cut = 0
  let next = 0
  for (let j = 0; j + 1 < admits.length; j++) {
    const b = admits[j]
    if (b.in.size >= a.capacity) continue
    for (const [i, l] of b.out) {
      // 队首放走后它们就排到最前（下一班放行时已走到队首附近）
      if (!(l > REACH_M) || l > REACH_M + 5) continue
      cut++
      if (admits[j + 1].in.has(i)) next++
    }
  }
  assert.ok(cut >= 3, `截下 ${cut} 人`)
  assert.ok(next / cut >= 0.8, `下一班补上 ${next}/${cut}`)
})

/**
 * 画舫一趟仿真（同 park.ts 帧序：flow-session 玩家 update → crowd.step（sim.step + 逐个读座））。
 * 座位回调同一份 cruiseSession 船班时钟（首位 ride 读者校准）；记每次进 ride：帧号、离上一帧画的位置多远、船离岸多远。
 * player：joinAt 秒入队；mode = auto（不按键，10 s 自动上座）/ eager（一到上座点就上座）/ slow（被放行后 15 s 不动，同班最后坐好）
 * / stall（被放行后 50 s 不动，慢客超时）。dtAt(k)：第 k 帧步长（默认 DT；大帧仿切后台 / 卡顿）。
 * overlap：有人进 ride 时船上已有更早一帧进 ride 的人（一条船两趟叠在一起 = 后上的跳上没回岸的船）。
 */
function cruiseRun(sim, geo, seconds, player, dtAt) {
  const run1 = cruiseSession()
  const n = sim.agents.length
  const seat = new Vector3()
  const fwd = new Vector3()
  const m = new Matrix4()
  const dock = new Vector3().setFromMatrixPosition(boatMatrix(0, new Matrix4()))
  const prevStage = new Array(n).fill(null)
  const drawn = Array.from({ length: n }, () => new Vector3())
  const out = {
    jumps: [],
    overlap: [],
    entries: 0,
    /** 每位 NPC：放行帧 / 进 seating 帧 / 进 ride 帧。 */
    gateF: new Int32Array(n).fill(-1),
    seatF: new Int32Array(n).fill(-1),
    rideF: new Int32Array(n).fill(-1),
    /** 每帧进 ride 的 NPC（帧号 → 人）。 */
    rideFrames: new Map(),
    p: null,
  }
  const boatOff = t => new Vector3().setFromMatrixPosition(boatMatrix(run1.elapsed(t), m)).distanceTo(dock)
  // 玩家（仿 flow-session：queue 段问 playerQueue、admit；env.moving = flowPlayerMoving；落座过渡走完 = settled）
  let pr = null
  let settled = false
  let frozenUntil = -1
  const pv = new Vector3()
  const pf = new Vector3()
  let t = 0
  const P = player && { admitF: -1, settledF: -1, seatF: -1, rideF: -1, idleF: -1 }
  out.p = P
  for (let k = 0; dtAt ? t < seconds : k < seconds / DT; k++) {
    const dt = dtAt?.(k) ?? DT
    t += dt
    if (player && !pr && P.idleF < 0 && t >= player.joinAt) {
      const slot = sim.joinQueue(player.id)
      assert.ok(slot >= 0)
      pr = playerRider(geo, player.rideS, (o, ctx) => {
        run1.seat(t, pv, pf, ctx)
        o.x = pv.x
        o.y = pv.y
        o.z = pv.z
        o.yaw = 0
      })
      pr.rider.join({ x: geo.arch.x, y: 1.6, z: geo.arch.z, yaw: 0 }, slot)
    }
    const rider = pr?.rider
    if (rider && k >= frozenUntil) {
      if (rider.stage === 'queue') {
        const q = sim.playerQueue(rider.qArc)
        if (q && q.id === player.id && q.boarded) {
          rider.admit(q.seat ?? 0)
          P.admitF = k
          if (player.mode === 'stall') frozenUntil = k + Math.round(50 / DT)
          if (player.mode === 'slow') frozenUntil = k + Math.round(15 / DT)
        } else if (q && q.id === player.id) {
          rider.setSlot(q.ahead)
          rider.setCap(q.capLeft ?? -Infinity)
        } else assert.fail('玩家被挤出队')
      }
      if (k >= frozenUntil) {
        if (player.mode === 'eager' && rider.stage === 'load') rider.seat(pr.env)
        pr.env.moving = sim.flowPlayerMoving(player.id, rider, settled, t)
        const before = rider.stage
        const bx = rider.pose.x
        const bz = rider.pose.z
        rider.step(dt, pr.env)
        const st = rider.stage
        if (st === 'seating' && before !== 'seating') P.seatF = k
        if (st === 'ride' && before === 'seating') {
          P.rideF = k
          out.entries++
          const d = Math.hypot(rider.pose.x - bx, rider.pose.z - bz)
          const boat = boatOff(t)
          if (d > 0.5 || boat > 0.5) out.jumps.push(`玩家 座 ${rider.slot} 跳 ${d.toFixed(2)} m · 船离岸 ${boat.toFixed(2)} m`)
        }
        settled = pr.settled()
        if (settled && P.settledF < 0) P.settledF = k
        if (st === 'idle') {
          P.idleF = k
          pr = null
          settled = false
        }
      }
    }
    sim.step(dt, [geo.arch.x, geo.arch.z], 0)
    // 同 crowd.ts：每帧逐个读座（座位回调同一份船班时钟，首位 ride 读者校准）
    let entered = false
    for (let i = 0; i < n; i++) {
      const info = sim.flowSeat(i)
      const st = info?.stage ?? null
      if (st === 'gate' && prevStage[i] === 'queue') out.gateF[i] = k
      if (st === 'seating' || st === 'ride' || st === 'landed') {
        run1.seat(t, seat, fwd, { stage: st, rideT: info.rideT, slot: info.slot })
        if (st === 'seating' && prevStage[i] !== 'seating') out.seatF[i] = k
        if (st === 'ride' && prevStage[i] === 'seating') {
          entered = true
          out.entries++
          out.rideF[i] = k
          if (!out.rideFrames.has(k)) out.rideFrames.set(k, [])
          out.rideFrames.get(k).push(i)
          const d = Math.hypot(seat.x - drawn[i].x, seat.z - drawn[i].z)
          const boat = boatOff(t)
          if (d > 0.5 || boat > 0.5) out.jumps.push(`${i} 座 ${info.slot} 跳 ${d.toFixed(2)} m · 船离岸 ${boat.toFixed(2)} m`)
        }
        drawn[i].copy(seat)
      }
      prevStage[i] = st
    }
    // 本帧有人上船：船上（ride 段）所有人（含玩家）都得是同一帧上的
    if (entered || (P && P.rideF === k)) {
      const fs = new Set()
      for (let i = 0; i < n; i++) if (prevStage[i] === 'ride') fs.add(out.rideF[i])
      if (pr?.rider.stage === 'ride') fs.add(P.rideF)
      if (fs.size > 1) out.overlap.push(`t ${t.toFixed(1)} s 船上 ${fs.size} 趟（进 ride 帧 ${[...fs].join(' / ')}）`)
    }
  }
  return out
}

/** 同一帧放行的 NPC（一班）各自进 ride 的帧号。 */
function byAdmit(r) {
  const groups = new Map()
  for (let i = 0; i < r.gateF.length; i++) {
    if (r.gateF[i] < 0) continue
    if (!groups.has(r.gateF[i])) groups.set(r.gateF[i], [])
    groups.get(r.gateF[i]).push(i)
  }
  return groups
}

test('画舫不瞬移：任一乘客进 ride 那帧离座位 ≤ 0.5 m（船没离岸、登船走位不跳格）；同班坐好的同一帧进 ride', async () => {
  const { geo, paths, dests } = await ride('mantuoluo.cruise')
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 644 })
  const r = cruiseRun(sim, geo, 1500)
  assert.ok(r.entries >= 24, `上船 ${r.entries} 人`)
  assert.deepEqual(r.jumps.slice(0, 5), [], `${r.jumps.length}/${r.entries} 人进 ride 时瞬移`)
  assert.deepEqual(r.overlap.slice(0, 5), [], `${r.overlap.length} 次跳上没回岸的船`)
  // 同一帧放行的一班：进 ride 帧号一致（最后落座的不独自抢先 / 落后一帧）；放行满 45 s 才可能拆成两趟
  let multi = 0
  for (const [gf, ids] of byAdmit(r)) {
    const rode = ids.filter(i => r.rideF[i] >= gf)
    const frames = new Set(rode.map(i => r.rideF[i]))
    if (rode.length >= 2) multi++
    if (frames.size > 1) assert.ok(Math.min(...frames) - gf >= HOLD_MAX_S / DT - 1, `放行帧 ${gf} 一班分 ${frames.size} 帧进 ride：${[...frames]}`)
  }
  assert.ok(multi >= 3, `多人同班 ${multi} 班`)
})

test('画舫大帧：放行后下一帧卡顿 / 切后台（上一班晚进 ride、晚回岸），下一班等船上的人都下了再隔 1 s 才开，不跳上没回岸的船', async () => {
  const base = await ride('mantuoluo.cruise')
  // 发车间隔 15 s（rideS 18）：下一班在船回岸前就坐稳，船一回岸就放（最容易撞上上一班晚进 ride、晚回岸）
  const CYCLE = 15
  const ds = base.dests.map(d => ({ ...d }))
  ds[0].cycleS = CYCLE
  ds[0].flow = { ...ds[0].flow, rideS: rideDuration(CYCLE) }
  const rideS = ds[0].flow.rideS
  for (const big of [1.5, 3]) {
    // 固定种子：约三成帧是大帧
    let seed = 644
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
    const sim = createCrowdSim({ paths: base.paths, destinations: ds, tier: 'desktop', seed: 644 })
    const r = cruiseRun(sim, base.geo, 1500, null, () => (rnd() < 0.3 ? big : DT))
    const tag = `大帧 ${big} s`
    assert.ok(r.entries >= 24, `${tag}：上船 ${r.entries} 人`)
    assert.ok(r.rideFrames.size >= 10, `${tag}：${r.rideFrames.size} 趟`)
    assert.deepEqual(r.overlap.slice(0, 5), [], `${tag}：${r.overlap.length} 次跳上没回岸的船`)
    assert.deepEqual(r.jumps.slice(0, 5), [], `${tag}：${r.jumps.length}/${r.entries} 人进 ride 时瞬移`)
  }
  assert.ok(rideS > CYCLE, '船一趟比发车间隔长：下一班总在码头等船')
})

test('画舫玩家同班：玩家与同班 NPC 同帧进 ride、谁都不瞬移；玩家先坐好也不先开；玩家掉队超 45 s 先开走的不等、玩家等船回岸再上；上一班推迟开船下一班不跳上没回岸的船', async () => {
  const base = await ride('mantuoluo.cruise')
  const cases = [
    { mode: 'auto', cycleS: base.a.cycleS },
    { mode: 'eager', cycleS: base.a.cycleS },
    { mode: 'slow', cycleS: base.a.cycleS },
    { mode: 'stall', cycleS: base.a.cycleS },
    // 发车间隔 70 s（rideS 40）：上一班因慢客推迟 45 s 开，下一班 70 s 放行、坐好时船还在湖上
    { mode: 'stall', cycleS: 70 },
    // 发车间隔 50 s（rideS 30）：下一班在船回岸前全坐稳，回岸时跟掉队玩家并成一趟
    { mode: 'stall', cycleS: 50, merge: true },
  ]
  for (const c of cases) {
    const { geo, paths, dests, a } = base
    const ds = dests.map(d => ({ ...d }))
    ds[0].cycleS = c.cycleS
    ds[0].flow = { ...ds[0].flow, rideS: rideDuration(c.cycleS) }
    const rideS = ds[0].flow.rideS
    const sim = createCrowdSim({ paths, destinations: ds, tier: 'desktop', seed: 644 })
    const r = cruiseRun(sim, geo, 900, { id: a.id, joinAt: 120, mode: c.mode, rideS })
    const P = r.p
    const tag = `${c.mode} / 发车间隔 ${c.cycleS} s`
    assert.ok(P.admitF > 0 && P.rideF > 0 && P.idleF > 0, `${tag}：玩家放行 ${P.admitF} / 进 ride ${P.rideF} / 走完 ${P.idleF}`)
    assert.deepEqual(r.jumps.slice(0, 5), [], `${tag}：${r.jumps.length}/${r.entries} 人进 ride 时瞬移`)
    assert.deepEqual(r.overlap.slice(0, 5), [], `${tag}：${r.overlap.length} 次跳上没回岸的船`)
    // 玩家那一班：sim 放行（上一帧 step）同帧过闸的 NPC
    const mates = byAdmit(r).get(P.admitF - 1) ?? []
    assert.ok(mates.length >= 2, `${tag}：同班 NPC ${mates.length} 人`)
    const mateF = new Set(mates.map(i => r.rideF[i]))
    if (c.mode !== 'stall') {
      // 同帧进 ride（玩家先坐好也等同班 NPC，NPC 先坐好也等玩家）
      assert.deepEqual([...mateF], [P.rideF], `${tag}：玩家 ${P.rideF} 帧进 ride，同班 NPC ${[...mateF]}`)
      for (const i of mates) assert.ok(r.seatF[i] >= 0 && r.seatF[i] < P.rideF)
      const lastSeat = Math.max(...mates.map(i => r.seatF[i]))
      if (c.mode === 'eager') {
        // 玩家先坐好：不先开，等最后一位 NPC 坐好的下一帧一起开
        assert.ok(P.settledF < lastSeat + SETTLE_F, `${tag}：玩家 ${P.settledF} 帧坐好，同班最后落座完 ${lastSeat + SETTLE_F}（没先坐好，场景没测到）`)
        assert.equal(P.rideF, lastSeat + SETTLE_F + 1, `${tag}：最后一位 NPC 坐好的下一帧一起开`)
      }
      if (c.mode === 'slow') {
        // 玩家最后坐好：坐好的 NPC 等玩家；flow-session 下一帧把「坐好了」报给 sim，当帧放开，再下一帧一起进 ride
        assert.ok(P.settledF > lastSeat + SETTLE_F, `${tag}：玩家 ${P.settledF} 帧坐好，同班最后落座完 ${lastSeat + SETTLE_F}（玩家没最后坐好，场景没测到）`)
        assert.equal(P.rideF, P.settledF + 2, `${tag}：玩家坐好后第 2 帧一起开`)
      }
    } else {
      // 慢客：同班 NPC 放行满 45 s 一起先开（同一帧），玩家等这一趟回岸（≥ rideS + BACK_GAP_S）再上
      assert.equal(mateF.size, 1, `${tag}：同班 NPC 分 ${mateF.size} 帧进 ride`)
      const F = [...mateF][0]
      assert.ok(F - (P.admitF - 1) >= HOLD_MAX_S / DT - 1, `${tag}：放行 ${((F - P.admitF + 1) * DT).toFixed(1)} s 就开`)
      assert.ok(P.settledF < 0 || P.settledF > F, `${tag}`)
      assert.ok(P.rideF - F >= (rideS + BACK_GAP_S) / DT - 1, `${tag}：玩家在上一趟开走 ${((P.rideF - F) * DT).toFixed(1)} s 后就进 ride`)
      if (c.cycleS < base.a.cycleS) {
        // 下一班（cycleS 后放行）有人坐好时船还在湖上：等船回岸才开
        const next = [...byAdmit(r)].filter(([gf]) => gf > P.admitF && gf < F + rideS / DT).flatMap(([, ids]) => ids)
        const early = next.filter(i => r.seatF[i] >= 0 && r.seatF[i] + SETTLE_F < F + rideS / DT)
        assert.ok(early.length >= 1, `${tag}：下一班没在船回岸前坐好（场景没测到）`)
        if (c.merge) {
          // 船回岸时码头上坐稳的几班（掉队玩家 + 下一班）并成一趟
          assert.ok(early.some(i => r.rideF[i] === P.rideF), `${tag}：回岸时都坐稳的下一班与掉队玩家没并成一趟`)
        }
      }
    }
    // 一船一趟：相邻两趟（进 ride 的不同帧）至少隔 rideS + BACK_GAP_S（上一趟没回岸，下一趟不开）
    const trips = [...new Set([...r.rideFrames.keys(), P.rideF])].sort((x, y) => x - y)
    assert.ok(trips.length >= 3, `${tag}：${trips.length} 趟`)
    for (let j = 1; j < trips.length; j++) assert.ok(trips[j] - trips[j - 1] >= (rideS + BACK_GAP_S) / DT - 1, `${tag}：第 ${j} 趟离上一趟 ${((trips[j] - trips[j - 1]) * DT).toFixed(1)} s`)
  }
})
