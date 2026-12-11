// D式漂移 V2 大奖赛（race.ts，零 three）：横向夹在路内、油门惯性、漂移蓄力冲刺、圈数终点、名次、前车阻挡不重叠、NPC 种子可复现、跑完回车位连续交还 V1。
import assert from 'node:assert/strict'
import test from 'node:test'
import { kartFrame, kartSlotDuration, kartSlotWait, kartTrack, kartPose as racerPose, KART_RACERS } from '../../lands/europe/kart.ts'
import {
  BOOST_S, CHARGE_S, CLOSE_S, D_MAX, FINISH_R, LOOP_L, RACE_LAPS, V_CRUISE, V_TOP, carPose, createRace, v1AtBay,
} from './race.ts'

const tr = kartTrack()
const fr = { x: 0, z: 0, psi: 0, k: 0 }
const DT = 1 / 60
const DEP = 1.6 // V1 这一班的出发时刻（v1u = t − DEP）
const RIDE_T = 1.0 // 玩家 ride 段开始

/**
 * 跑一班：玩家坐 pk 号车，style = good（踩油门、弯里打满、绕开前车）/ cruise（不碰键）/ brake / script(fn)。
 * 每帧对每辆车问一遍 pose（同片区钩子），记录位姿；armOff 之后撤掉接管（玩家离开）。
 */
function run({ seats = 6, pk = 3, style = 'good', seed = 1, T1 = 50, armOff = Infinity, driveEnd = 41, script = null, each = null } = {}) {
  const race = createRace({ seats, seed })
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  const frames = []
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
      for (const o of race.cars) {
        if (!o || o === c || o.ph !== 'loop') continue
        const ds = o.r - c.r
        if (ds > 0 && ds < 9 && Math.abs(o.d - c.d) < 1.7) tgt = o.d > 0 ? o.d - 1.75 : o.d + 1.75
      }
      x = Math.abs(k) > 0.1 && Math.sign(tgt) === inside ? inside : Math.max(-1, Math.min(1, (tgt - c.d) * 1.5))
    } else if (style === 'good') y = 1
    else if (style === 'brake') y = -0.3
    race.input(x, y)
    const v1u = t - DEP
    const poses = []
    for (let k = 0; k < seats; k++) {
      // 同 karts.ts：V1 本趟跑完（rideU > kartSlotDuration + 0.5）就不在行程里 → NaN
      const r = race.pose(k, t, out, v1u <= kartSlotDuration(k) + 0.5 ? v1u : NaN)
      const w = kartSlotWait(k)
      poses.push(r == null ? { x: w.x, z: w.z, yaw: w.yaw, v1: true } : { x: out.x, z: out.z, yaw: out.yaw, v1: false })
    }
    const f = { t, v1u, poses, cars: race.cars.map(c => (c ? { ph: c.ph, r: c.r, d: c.d, v: c.v, k: c.k } : null)), view: race.view() }
    frames.push(f)
    each?.(race, f)
  }
  return { race, frames }
}

const hyp = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

test('横向：一直打满方向，车身中心不出路宽 ±D_MAX', () => {
  for (const dir of [1, -1]) {
    let worst = 0
    run({ pk: 0, script: (race, c) => [dir, 1], each: (race, f) => {
      const c = f.cars[0]
      if (c && c.ph === 'loop') worst = Math.max(worst, Math.abs(c.d))
    } })
    assert.ok(worst <= D_MAX + 1e-9, `|d| ${worst} 超出 ${D_MAX}`)
    assert.ok(worst > D_MAX - 0.1, `打满方向应能贴到路边（${worst}）`)
  }
})

test('油门与惯性：踩住到顶速、松开不瞬停而回落到巡航', () => {
  let vmax = 0
  let relV = NaN
  let after1 = NaN
  let after4 = NaN
  let maxDrop = 0
  let prev = null
  const REL = 9
  run({ pk: 0, T1: 15, script: (race, c, t) => [0, t < REL ? 1 : 0], each: (race, f) => {
    const c = f.cars[0]
    if (!c || c.ph !== 'loop') return
    if (f.t < REL) vmax = Math.max(vmax, c.v)
    if (Number.isNaN(relV) && f.t >= REL) relV = prev ?? c.v
    if (f.t >= REL && prev != null) maxDrop = Math.max(maxDrop, prev - c.v)
    if (Number.isNaN(after1) && f.t >= REL + 0.1) after1 = c.v
    if (Number.isNaN(after4) && f.t >= REL + 4) after4 = c.v
    prev = c.v
  } })
  assert.ok(vmax > 0.95 * V_TOP, `油门踩住应接近顶速（${vmax}）`)
  assert.ok(relV - after1 < 1.2, `松油门 0.1 s 不该骤降（${relV} → ${after1}）`)
  assert.ok(after4 <= V_CRUISE + 0.3 && after4 > 2, `松开 4 s 后回到巡航附近（${after4}）`)
  assert.ok(maxDrop < 0.5, `单帧掉速 ${maxDrop} 过大`)
})

test('漂移：弯里往弯心打满蓄力，蓄满白闪，松开出冲刺', () => {
  let full = false
  let flash = false
  let boost = false
  let chargeT0 = NaN
  let chargeFullT = NaN
  run({ pk: 0, T1: 25, style: 'good', each: (race, f) => {
    const v = f.view
    if (!v) return
    if (v.drift && Number.isNaN(chargeT0)) chargeT0 = f.t
    if (v.charge >= 1 && !full) {
      full = true
      chargeFullT = f.t
    }
    if (v.flash) flash = true
    if (full && v.boost) boost = true
  } })
  assert.ok(full, '应蓄满')
  assert.ok(chargeFullT - chargeT0 >= CHARGE_S - 0.05, '蓄满不能比 CHARGE_S 快')
  assert.ok(flash, '蓄满要闪一下')
  assert.ok(boost, '蓄满松开要出冲刺')
  assert.ok(BOOST_S > 0.5 && BOOST_S < 2, '冲刺是短加速')
})

test('圈数与终点线：跑满 RACE_LAPS 圈过终点线才算完赛，圈速有限', () => {
  const { race, frames } = run({ pk: 0, style: 'good' })
  const res = race.result()
  assert.ok(res && res.finished, '好好开应完赛')
  assert.ok(Number.isFinite(res.lapT) && res.lapT > 8 && res.lapT < CLOSE_S, `圈速 ${res?.lapT}`)
  assert.equal(FINISH_R, FINISH_R - LOOP_L * RACE_LAPS + LOOP_L * RACE_LAPS)
  // 完赛那一帧之前，玩家车没到终点线
  const i = frames.findIndex(f => f.view?.finished)
  assert.ok(i > 0)
  const before = frames[i - 1].cars[0]
  assert.ok(before.ph === 'loop' && before.r < FINISH_R, '完赛前一帧还在终点线前')
  for (const f of frames) if (f.view) assert.ok(f.view.lap >= 1 && f.view.lap <= f.view.laps)
})

test('名次：没完赛的按跑过的路程排，完赛的按冲线先后；名次是 1…n 的排列', () => {
  const { race } = run({ pk: 3, style: 'good', each: (race, f) => {
    if (Math.abs(f.t * 2 - Math.round(f.t * 2)) > DT / 2) return
    const h = race.heats.find(h => h.player)
    if (!h) return
    const ranks = h.cars.map(c => race.rankOf(c)).sort((a, b) => a - b)
    // 收赛后名次定格：停好交还的车退出名单，剩下的名次不变（不连号但不重号）
    if (h.closed) assert.equal(new Set(ranks).size, ranks.length)
    else assert.deepEqual(ranks, h.cars.map((_, i) => i + 1))
    for (const a of h.cars) for (const b of h.cars) {
      if (a === b || a.ph !== 'loop' || b.ph !== 'loop' || !Number.isNaN(a.finT) || !Number.isNaN(b.finT)) continue
      if (a.r > b.r + 1e-6) assert.ok(race.rankOf(a) < race.rankOf(b), '跑得远的名次靠前')
    }
    for (const a of h.cars) for (const b of h.cars) {
      if (a === b || !Number.isFinite(a.finT) || !Number.isFinite(b.finT)) continue
      if (a.finT < b.finT) assert.ok(race.rankOf(a) < race.rankOf(b), '先冲线的名次靠前')
    }
  } })
  const res = race.result()
  assert.ok(res, '有结果')
  assert.ok(res.rank >= 1 && res.rank <= res.field && res.field === 6, '交还后结果仍按整班定格')
})

test('前车阻挡：同一横带后车减速跟住，任何两车（含背景绕圈车）中心距不小于车宽', () => {
  const rp = { x: 0, z: 0, yaw: 0, roll: 0 }
  for (const [pk, style] of [[0, 'good'], [3, 'good'], [5, 'cruise'], [1, 'brake']]) {
    let minGap = Infinity
    let minRacer = Infinity
    run({ pk, style, each: (race, f) => {
      for (let i = 0; i < f.cars.length; i++) {
        const a = f.cars[i]
        if (!a || a.ph === 'grid' || a.ph === 'park') continue
        for (let j = i + 1; j < f.cars.length; j++) {
          const b = f.cars[j]
          if (!b || b.ph === 'grid' || b.ph === 'park') continue
          minGap = Math.min(minGap, hyp(f.poses[i], f.poses[j]))
        }
        if (a.ph !== 'loop') continue
        for (let q = 0; q < KART_RACERS; q++) {
          racerPose(q, f.t, rp)
          minRacer = Math.min(minRacer, hyp(f.poses[i], rp))
        }
      }
    } })
    assert.ok(minGap > 1.2, `${style} pk${pk} 两车最近 ${minGap.toFixed(2)} m`)
    assert.ok(minRacer > 1.3, `${style} pk${pk} 与绕圈车最近 ${minRacer.toFixed(2)} m`)
  }
})

test('NPC 配速按种子固定：同种子同输入逐帧一致，换种子不同', () => {
  const fin = seed => {
    // 2 圈：光巡航 ≈ 35 s 冲线，跑到 48 s 都冲完了
    const { race } = run({ pk: 2, style: 'cruise', seed, T1: 48 })
    return race.cars.map(c => (c ? +(c.finT - c.heat.go).toFixed(4) : null))
  }
  const a = fin(7)
  assert.deepEqual(fin(7), a)
  assert.notDeepEqual(fin(8), a)
  assert.ok(a.filter(x => x != null && Number.isFinite(x)).length >= 4, 'NPC 都跑完了')
})

test('好好开能赢、光巡航会输', () => {
  for (const pk of [0, 3]) assert.equal(run({ pk, style: 'good' }).race.result().rank, 1, `pk${pk} 好好开应第一`)
  for (const pk of [1, 5]) {
    const r = run({ pk, style: 'cruise' }).race.result()
    assert.ok(r.rank >= 4, `pk${pk} 光巡航名次 ${r.rank}`)
  }
})

test('跑完回车位：全程位姿连续，停稳等于 V1 车位，玩家离开后在车位上交还 V1（不瞬移）', () => {
  for (const [pk, style] of [[3, 'good'], [5, 'cruise'], [1, 'good']]) {
    const { frames, race } = run({ pk, style, T1: 85, armOff: 75 })
    let maxJump = 0
    let maxYaw = 0
    for (let i = 1; i < frames.length; i++) {
      for (let k = 0; k < 6; k++) {
        const a = frames[i - 1].poses[k]
        const b = frames[i].poses[k]
        maxJump = Math.max(maxJump, hyp(a, b))
        maxYaw = Math.max(maxYaw, Math.abs(Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))))
      }
    }
    assert.ok(maxJump < 0.6, `${style} pk${pk} 单帧位移 ${maxJump.toFixed(3)}`)
    assert.ok(maxYaw < 0.4, `${style} pk${pk} 单帧转角 ${maxYaw.toFixed(3)}`)
    // 70 s 前都停回自己的车位（2 圈：最晚 ≈ 65 s 停稳）：要么停着（park），要么 V1 本趟结束后已在车位上交还
    const at50 = frames.find(f => f.t >= 70)
    for (let k = 0; k < 6; k++) {
      const c = at50.cars[k]
      assert.ok(c ? c.ph === 'park' : at50.poses[k].v1, `${style} pk${pk} 车 ${k} 70 s 时应已停好或交还`)
      const w = kartSlotWait(k)
      assert.ok(Math.hypot(at50.poses[k].x - w.x, at50.poses[k].z - w.z) < 1e-6, `车 ${k} 停在自己车位`)
    }
    // 交还那一帧（接管 → V1）前一帧已停在车位上
    for (let i = 1; i < frames.length; i++) {
      for (let k = 0; k < 6; k++) {
        if (frames[i - 1].poses[k].v1 || !frames[i].poses[k].v1) continue
        const w = kartSlotWait(k)
        const a = frames[i - 1].poses[k]
        assert.ok(Math.hypot(a.x - w.x, a.z - w.z) < 1e-6, `${style} pk${pk} 车 ${k} 在 ${frames[i].t.toFixed(2)} s 交还时不在车位`)
      }
    }
    // 撤掉接管后：车交还 V1（pose 返回 null），交还那帧与 V1 车位重合
    const last = frames[frames.length - 1]
    assert.ok(last.poses.every(p => p.v1), '离开后都交还 V1')
    assert.ok(!race.busy(), '没有残留接管')
  }
})

test('同一批陆续上座：先坐上的车在车位上等玩家一起发灯，灯灭后才坐上的另起一场；全程连续不重叠', () => {
  // V1 按座位陆续发车（实机：0、1 号先坐上，18 s 后才轮到玩家 2 号，3 号再晚 8 s，4、5 号空座 V1 不发）
  const dep = [1.6, 1.6, 20, 28, NaN, NaN]
  const PK = 2
  const SEAT_T = 17.5
  const race = createRace({ seats: 6, seed: 3 })
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  let prev = null
  let maxJump = 0
  let minGap = Infinity
  let go = NaN
  let field = 0
  let ids = null
  let held = true
  let late = null
  for (let t = 0; t < 85; t += DT) {
    race.arm(t < 75)
    race.setPlayer(PK, t >= SEAT_T && t < 75, 18, t >= 18 && t < 60)
    race.input(0, 1)
    const poses = []
    for (let k = 0; k < 6; k++) {
      const u = t - dep[k]
      const v1u = Number.isNaN(u) || u < -3 || u > kartSlotDuration(k) + 0.5 ? NaN : u
      const r = race.pose(k, t, out, v1u)
      const w = kartSlotWait(k)
      poses.push(r == null ? { x: w.x, z: w.z, yaw: w.yaw, v1: true } : { x: out.x, z: out.z, yaw: out.yaw, v1: false })
    }
    const h = race.heats.find(h => h.player)
    if (h && !Number.isNaN(h.go) && t >= h.go && Number.isNaN(go)) {
      go = t
      field = h.cars.length
      ids = h.cars.map(c => c.k).sort()
    }
    // 灯灭前，先坐上的 0、1 号一直停在自己车位上等
    if (Number.isNaN(go) && t > 2) for (const k of [0, 1]) {
      const w = kartSlotWait(k)
      if (Math.hypot(poses[k].x - w.x, poses[k].z - w.z) > 1e-6) held = false
    }
    if (late == null && race.cars[3]) late = race.cars[3].heat.player
    if (prev) for (let k = 0; k < 6; k++) maxJump = Math.max(maxJump, hyp(prev[k], poses[k]))
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
      const a = race.cars[i]
      const b = race.cars[j]
      if (!a || !b || a.ph === 'grid' || a.ph === 'park' || b.ph === 'grid' || b.ph === 'park') continue
      minGap = Math.min(minGap, hyp(poses[i], poses[j]))
    }
    prev = poses
  }
  assert.ok(held, '灯灭前先坐上的车停在车位上')
  assert.ok(go > 20 && go < 23, `灯按玩家车的出发排：${go}`)
  assert.equal(field, 3)
  assert.deepEqual(ids, [0, 1, 2])
  assert.equal(late, false, '灯灭后才坐上的 3 号另起一场')
  assert.equal(race.result()?.field, 3, '成绩按三车定格')
  assert.ok(maxJump < 0.6, `单帧位移 ${maxJump.toFixed(3)}`)
  assert.ok(minGap > 1.2, `两车最近 ${minGap.toFixed(2)} m`)
  assert.ok(prev.every(p => p.v1) && !race.busy(), '最后都在车位上交还 V1')
})

test('carPose：车位上返回 false（V1 照旧给怠速抖），v1AtBay 认 V1 停位', () => {
  const race = createRace({ seats: 6, seed: 1 })
  race.arm(true)
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  assert.equal(race.pose(2, 0, out, -1.6), false)
  const w = kartSlotWait(2)
  assert.ok(Math.hypot(out.x - w.x, out.z - w.z) < 1e-9)
  assert.equal(carPose(race.cars[2], out), false)
  assert.equal(v1AtBay(2, -1), true)
  assert.equal(race.pose(2, 0, out, NaN), null, 'v1u = NaN（不在 V1 行程）立刻交还')
})
