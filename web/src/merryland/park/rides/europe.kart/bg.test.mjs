// D式漂移 V2 P06b：背景绕圈车经 helm 钩子接管——独跑有对手（名次 + 冲线）、比赛中给比赛车让道、全程不瞬移、跑完交还 V1。
import assert from 'node:assert/strict'
import test from 'node:test'
import { kartFrame, kartPose, kartSlotDuration, kartSlotWait, kartTrack, KART_RACERS } from '../../lands/europe/kart.ts'
import { createRace } from './race.ts'

const tr = kartTrack()
const fr = { x: 0, z: 0, psi: 0, k: 0 }
const DT = 1 / 60
const RIDE_T = 1.0
const hyp = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const angd = (a, b) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))

/**
 * 跑一班并每帧同 karts.ts 一样先问乘坐车、再问绕圈车钩子。
 * dep[k] = 第 k 号车的 V1 出发时刻（NaN = 空座）；玩家坐 pk。style：good / cruise。
 */
export function runBg({ seats = 6, pk = 0, dep = null, style = 'good', seed = 1, T1 = 95, armOff = 60, driveEnd = 45, each = null } = {}) {
  dep ??= Array.from({ length: seats }, (_, k) => (k === pk ? 1.6 : NaN))
  const race = createRace({ seats, seed })
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  const frames = []
  for (let t = 0; t < T1; t += DT) {
    race.arm(t < armOff)
    race.setPlayer(pk, t < armOff, RIDE_T, t >= RIDE_T && t < driveEnd)
    const c = race.cars[pk]
    let x = 0
    let y = 0
    if (style === 'good' && c && c.ph === 'loop') {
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
    race.input(x, y)
    const poses = []
    for (let k = 0; k < seats; k++) {
      const u = t - dep[k]
      const v1u = Number.isNaN(u) || u < 0 || u > kartSlotDuration(k) + 0.5 ? NaN : u
      const r = race.pose(k, t, out, v1u)
      const w = kartSlotWait(k)
      poses.push(r == null ? { x: w.x, z: w.z, yaw: w.yaw } : { x: out.x, z: out.z, yaw: out.yaw })
    }
    const bg = []
    for (let i = 0; i < KART_RACERS; i++) {
      const r = race.racer(i, t, out)
      if (r == null) kartPose(i, t, out)
      bg.push({ x: out.x, z: out.z, yaw: out.yaw, v1: r == null, role: race.bgs[i]?.role ?? null, opp: !!race.bgs[i]?.heat.player })
    }
    const f = { t, poses, bg, cars: race.cars.map(c => (c ? { ph: c.ph } : null)) }
    frames.push(f)
    each?.(race, f)
  }
  return { race, frames }
}

/** 每帧：非参赛绕圈车 ↔ 在赛道上的乘坐车（出站 / 主赛道 / 进站）最近中心距；陪跑对手 ↔ 乘坐车另记。 */
function gaps(frames) {
  let yieldMin = Infinity
  let oppMin = Infinity
  for (const f of frames) {
    for (let k = 0; k < f.cars.length; k++) {
      const c = f.cars[k]
      if (!c || c.ph === 'grid' || c.ph === 'park') continue
      for (const b of f.bg) {
        const d = hyp(b, f.poses[k])
        if (b.opp) oppMin = Math.min(oppMin, d)
        else yieldMin = Math.min(yieldMin, d)
      }
    }
  }
  return { yieldMin, oppMin }
}

function jumps(frames) {
  let move = 0
  let turn = 0
  for (let i = 1; i < frames.length; i++) {
    for (let q = 0; q < KART_RACERS; q++) {
      move = Math.max(move, hyp(frames[i - 1].bg[q], frames[i].bg[q]))
      turn = Math.max(turn, angd(frames[i - 1].bg[q].yaw, frames[i].bg[q].yaw))
    }
  }
  return { move, turn }
}

test('独跑：玩家同场没有别的游客车 → 绕圈车下场陪跑，有名次、有冲线；好好开第一、光巡航不是第一', () => {
  for (const seats of [6, 4]) {
    for (let pk = 0; pk < seats; pk += seats === 6 ? 2 : 3) {
      for (const style of ['good', 'cruise']) {
        let opp = 0
        let oppFin = 0
        const { race } = runBg({ seats, pk, style, each: (race, f) => {
          const h = race.heats.find(h => h.player)
          if (h) opp = Math.max(opp, h.cars.filter(c => c.bg >= 0).length)
          oppFin = Math.max(oppFin, race.bgs.filter(c => c && Number.isFinite(c.finT) && c.heat.player).length)
        } })
        const res = race.result()
        assert.ok(opp >= 1, `${seats} 座 pk${pk} ${style}：陪跑对手 ${opp}`)
        assert.ok(res && res.field === opp + 1, `${seats} 座 pk${pk} ${style}：成绩按 ${opp + 1} 车定格（${JSON.stringify(res)}）`)
        assert.ok(res.finished, `${seats} 座 pk${pk} ${style}：玩家冲线`)
        assert.ok(oppFin >= 1, `${seats} 座 pk${pk} ${style}：对手也冲线`)
        if (style === 'good') assert.equal(res.rank, 1, `${seats} 座 pk${pk} 好好开应第一`)
        else assert.ok(res.rank >= 2, `${seats} 座 pk${pk} 光巡航名次 ${res.rank}`)
      }
    }
  }
})

test('让道：比赛中非参赛绕圈车与比赛车中心距 ≥ 1.4 m（并排横距 = 车宽 CAR_WID 1.6，比赛车甩尾偏摆扣一点；V1 不让道时的旧标准 1.3），陪跑对手 ≥ 1.2 m（同比赛车之间）', () => {
  const cases = [
    { pk: 3, style: 'good', dep: [1.6, 1.6, 1.6, 1.6, 1.6, 1.6] },
    { pk: 5, style: 'cruise', dep: [1.6, 1.6, 1.6, 1.6, 1.6, 1.6] },
    { pk: 0, style: 'good', dep: [1.6, 1.6, NaN, 1.6, NaN, NaN] },
    { pk: 1, style: 'cruise', dep: [1.6, 1.6, 1.6, NaN, NaN, NaN] },
    { pk: 2, style: 'good' },
    { pk: 0, style: 'cruise' },
  ]
  for (const [n, cs] of cases.entries()) {
    for (const seed of [1, 5, 9]) {
      const { frames } = runBg({ ...cs, seed })
      const g = gaps(frames)
      assert.ok(g.yieldMin >= 1.4, `例 ${n} seed ${seed}：绕圈车与比赛车最近 ${g.yieldMin.toFixed(2)} m`)
      if (Number.isFinite(g.oppMin)) assert.ok(g.oppMin >= 1.2, `例 ${n} seed ${seed}：陪跑对手与比赛车最近 ${g.oppMin.toFixed(2)} m`)
    }
  }
})

test('不瞬移：绕圈车接管 / 陪跑 / 交还全程相邻帧位移 < 0.35 m、转角 < 0.12 rad；跑完全部交还 V1', () => {
  for (const cs of [{ pk: 0, style: 'good' }, { pk: 4, style: 'cruise' }, { pk: 3, style: 'good', dep: [1.6, 1.6, 1.6, 1.6, 1.6, 1.6] }]) {
    for (const seed of [1, 2]) {
      const { frames, race } = runBg({ ...cs, seed, T1: 140 })
      const j = jumps(frames)
      assert.ok(j.move < 0.35, `${JSON.stringify(cs)} seed ${seed}：单帧位移 ${j.move.toFixed(3)}`)
      assert.ok(j.turn < 0.12, `${JSON.stringify(cs)} seed ${seed}：单帧转角 ${j.turn.toFixed(3)}`)
      assert.ok(frames.some(f => f.bg.some(b => !b.v1)), '确有接管')
      const last = frames[frames.length - 1]
      assert.ok(last.bg.every(b => b.v1), `${JSON.stringify(cs)} seed ${seed}：最后都交还 V1（${last.bg.map(b => b.role)}）`)
      assert.ok(!race.busy(), '没有残留接管')
    }
  }
})
