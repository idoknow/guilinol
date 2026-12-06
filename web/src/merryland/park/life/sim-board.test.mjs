// IDOK-644 V2 上下车时序（V1-RIDE-FLOW.md「V2 上下车时序（12-05）」）：
// 小设施挂 rideMovingHook 的（卡丁车）NPC 等车停稳才下；没挂钩子的照 rideS 下；放行只放离队首 ≤ REACH_M 的 NPC；
// 同班坐好的一起开 → 共用发车计时的载具（画舫）任何乘客进 ride 那帧都不会被放到已离岸的船上。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf } from '../dress/enclosure.ts'
import { rideDuration, rideMovingHook } from '../play/ride-flow.ts'
import { kartNpcMoving, kartOfSlot } from '../rides/europe.kart/npc.ts'
import { kartRidePoseSlot, kartSlotDuration, kartSlotWait } from '../lands/europe/kart.ts'
import { boatMatrix, cruiseSession } from '../rides/mantuoluo.cruise/seat.ts'
import { createCrowdSim } from './sim.ts'

const DT = 0.1
const REACH_M = 10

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
  }
})

test('卡丁车：挂了钩子，NPC 等车回位停稳才下（车在跑时 0 人下车），停着的车不上座途中被开走，一座一帧最多问一次', async () => {
  const { a, geo, paths, dests, rideS } = await ride('europe.kart')
  // 假车队：一座位一辆，第一次被问起开一趟：倒数 2 s（停着）→ 跑 TRIP_S（在开）→ 回位停 0.5 s（停着）→ 之后 null（行程结束）
  const TRIP_S = 52
  const dep = new Map()
  const state = (slot, t) => {
    const t0 = dep.get(slot)
    if (t0 === undefined) return 'none'
    const u = t - t0
    return u < 2 ? 'wait' : u < 2 + TRIP_S ? 'run' : u < 2.5 + TRIP_S ? 'park' : 'none'
  }
  // 一座一帧最多问一次：同一时刻同一座位被问第二次就记一笔
  let frameT = NaN
  const asked = new Set()
  let dup = 0
  const hook = (slot, t) => {
    if (t !== frameT) {
      frameT = t
      asked.clear()
    }
    if (asked.has(slot)) dup++
    asked.add(slot)
    let s = state(slot, t)
    if (s === 'none' && !(t - (dep.get(slot) ?? -Infinity) < 2.5 + TRIP_S + 1)) {
      dep.set(slot, t)
      s = 'wait'
    }
    return s === 'run' ? true : s === 'wait' || s === 'park' ? false : null
  }
  rideMovingHook.set(a.id, hook)
  try {
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 2644 })
    const rideAt = new Map()
    const durs = []
    const bad = []
    run(sim, [geo.arch.x, geo.arch.z], 600, (k, t, i, prev, st) => {
      const seat = sim.flowSeat(i)
      if (st === 'ride') rideAt.set(i, t)
      if (prev === 'ride' && st === 'landed') {
        const s = state(seat.slot, t)
        if (s === 'run') bad.push(`${i} 座 ${seat.slot} 车还在跑就下车（t=${t.toFixed(1)}）`)
        durs.push(t - rideAt.get(i))
      }
      if (st === 'seating' && state(seat.slot, t) === 'run') bad.push(`${i} 座 ${seat.slot} 车在跑时上座`)
    })
    assert.deepEqual(bad.slice(0, 5), [])
    assert.equal(dup, 0, `同一帧同一座位重复问钩子 ${dup} 次`)
    assert.ok(durs.length >= a.capacity, `下车 ${durs.length} 人`)
    // 车跑 52 s > rideS 40 s：都坐满整趟（不再到 40 s 就下）
    for (const d of durs) assert.ok(d >= TRIP_S - 1 && d > rideS + 5, `乘坐 ${d.toFixed(1)} s`)
  } finally {
    rideMovingHook.delete(a.id)
  }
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

test('画舫不瞬移：任一乘客进 ride 那帧离座位 ≤ 0.5 m（船没离岸、登船走位不跳格）', async () => {
  const { geo, paths, dests } = await ride('mantuoluo.cruise')
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 644 })
  const run1 = cruiseSession()
  const n = sim.agents.length
  const seat = new Vector3()
  const fwd = new Vector3()
  const m = new Matrix4()
  const dock = new Vector3().setFromMatrixPosition(boatMatrix(0, new Matrix4()))
  const prevStage = new Array(n).fill(null)
  const drawn = Array.from({ length: n }, () => new Vector3())
  const jumps = []
  let t = 0
  let entries = 0
  for (let k = 0; k < 1500 / DT; k++) {
    sim.step(DT, [geo.arch.x, geo.arch.z], 0)
    t += DT
    // 同 crowd.ts：每帧逐个读座（座位回调同一份船班时钟，首位 ride 读者校准）
    for (let i = 0; i < n; i++) {
      const info = sim.flowSeat(i)
      const st = info?.stage ?? null
      if (st === 'seating' || st === 'ride' || st === 'landed') {
        run1.seat(t, seat, fwd, { stage: st, rideT: info.rideT, slot: info.slot })
        if (st === 'ride' && prevStage[i] === 'seating') {
          entries++
          const d = Math.hypot(seat.x - drawn[i].x, seat.z - drawn[i].z)
          const boat = new Vector3().setFromMatrixPosition(boatMatrix(run1.elapsed(t), m)).distanceTo(dock)
          if (d > 0.5 || boat > 0.5) jumps.push(`${i} 座 ${info.slot} 跳 ${d.toFixed(2)} m · 船离岸 ${boat.toFixed(2)} m`)
        }
        drawn[i].copy(seat)
      }
      prevStage[i] = st
    }
  }
  assert.ok(entries >= 24, `上船 ${entries} 人`)
  assert.deepEqual(jumps.slice(0, 5), [], `${jumps.length}/${entries} 人进 ride 时瞬移`)
})
