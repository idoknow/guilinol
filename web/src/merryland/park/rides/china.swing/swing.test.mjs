// 疯狂秋千分座（seat.ts）与陈设布局 / 飞鞋弹道（layout.ts 纯函数）。index.ts 依赖 kit.ts 的无扩展名 import，node 下不直接挂载。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { insideObstacle, isWater } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { CHINA_SPEC, SWING_CYCLE_S, SWING_RIG, swingState } from '../../lands/china/spec.ts'
import flow from './flow.ts'
import { SWING_EYE, chairMatrix, newSwingFrame, swingFrame, swingLayout } from './kin.ts'
import { SLIPPER_TAU, SWING_C, planSwing, throwAt, throwFrom } from './layout.ts'
import { SWING_AISLE_R, swingSeat, swingSeatFor } from './seat.ts'

const DESK = swingLayout(true)
const MOB = swingLayout(false)
const ORIGIN = { x: SWING_C[0], y: 0, z: SWING_C[1] }
const bearing = (x, z) => Math.atan2(x - ORIGIN.x, z - ORIGIN.z)

test('飞鞋时刻落在满速满倾段：出手判定窗 [SLIPPER_TAU, +0.5 s) 全程 8.1 rpm、倾角到位、伞冠在顶', () => {
  for (let n = 0; n < 3; n++) {
    for (let k = 0; k <= 50; k++) {
      const t = n * SWING_CYCLE_S + SLIPPER_TAU + k / 100
      const st = swingState(t)
      assert.ok(Math.abs(st.speed - 1) < 1e-9, `t=${t.toFixed(2)} 转速 ${st.speed.toFixed(3)} 不在满速段`)
      assert.ok(Math.abs(st.tilt - SWING_RIG.tilt) < 1e-9, `t=${t.toFixed(2)} 倾角 ${st.tilt.toFixed(3)} 未到位`)
      assert.equal(st.lift, 1, `t=${t.toFixed(2)} 伞冠未在顶`)
    }
  }
})

test('座表：48 人各占一把吊椅（先外圈就近左右交替，再内圈），超出回绕；移动档同 48 把', () => {
  const desk = Array.from({ length: 48 }, (_, s) => swingSeatFor(DESK, 7, 40, s).i)
  assert.deepEqual(desk.slice(0, 3), [7, 8, 6])
  assert.equal(new Set(desk).size, 48)
  for (const i of desk.slice(0, 32)) assert.ok(i < 32)
  for (const i of desk.slice(32)) assert.ok(i >= 32 && i < 48)
  assert.equal(swingSeatFor(DESK, 7, 40, 48).i, desk[0])
  const mob = Array.from({ length: 48 }, (_, s) => swingSeatFor(MOB, 0, 0, s).i)
  assert.equal(new Set(mob).size, 48)
  for (const i of mob.slice(0, 32)) assert.ok(i < 32)
  for (const i of mob.slice(32)) assert.ok(i >= 32 && i < 48)
  assert.equal(swingSeatFor(MOB, 0, 0, 48).i, mob[0])
})

test('实座与 capacity 互锁：双档 nOut + nIn = spec 秋千 capacity', () => {
  const spec = CHINA_SPEC.attractions.find(a => a.id === 'china.swing')
  assert.ok(spec, 'CHINA_SPEC 缺少 china.swing')
  const desk = swingLayout(true)
  const mob = swingLayout(false)
  assert.equal(desk.nOut + desk.nIn, spec.capacity)
  assert.equal(mob.nOut + mob.nIn, spec.capacity)
})

test('上座走位：从上座点站姿出发走台面外环到本椅，逐帧连续；走完贴住吊椅眼位（不悬空不穿模）', () => {
  const load = flow.load
  const aGate = bearing(load[0], load[1])
  const fn = swingSeat({ origin: ORIGIN, lay: DESK, load, aGate, aIn: aGate, fr: 10.1, pr: 7.9, plat: 0.6 })
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const m = new THREE.Matrix4()
  const fr = newSwingFrame()
  const eye = new THREE.Vector3()
  // 停稳放下段（周期 0–10 s）开座
  const t0 = SWING_CYCLE_S * 2 + 1
  for (const slot of [0, 1, 9, 33]) {
    const prev = new THREE.Vector3()
    let first = true
    let maxStep = 0
    for (let k = 0; k <= 9 * 60; k++) {
      const t = t0 + k / 60
      assert.equal(fn(t, seat, fwd, { stage: k < 48 ? 'seating' : 'ride', rideT: k / 60, slot }), true)
      if (first) {
        assert.ok(Math.hypot(seat.x - load[0], seat.z - load[1]) < 1e-6, '从上座点出发')
        assert.ok(Math.abs(seat.y - 1.6) < 1e-6, '站姿眼高')
        first = false
      } else maxStep = Math.max(maxStep, seat.distanceTo(prev))
      prev.copy(seat)
      assert.ok(Math.abs(fwd.length() - 1) < 0.2, 'fwd 近单位向量')
    }
    assert.ok(maxStep < 0.2, `slot ${slot} 逐帧最大位移 ${maxStep.toFixed(3)} m`)
    // 走完：眼位 = 本椅 SWING_EYE
    const t = t0 + 9
    const i = swingSeatFor(DESK, 0, 32, slot).i
    fn(t, seat, fwd, { stage: 'ride', rideT: 9, slot })
    const d = []
    for (let j = 0; j < 48; j++) {
      chairMatrix(swingFrame(t, fr), j, DESK, m)
      eye.set(...SWING_EYE).applyMatrix4(m).add(ORIGIN)
      d.push(eye.distanceTo(seat))
    }
    assert.ok(Math.min(...d) < 1e-6, `slot ${slot} 坐进某把吊椅（i≈${i}）`)
  }
  // 不同 slot 坐不同椅
  const seats = [0, 1, 2, 3].map(slot => {
    fn(t0 + 300, seat, fwd, { stage: 'ride', rideT: 9, slot })
    return seat.clone()
  })
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) assert.ok(seats[a].distanceTo(seats[b]) > 0.5)
  assert.ok(SWING_AISLE_R > SWING_RIG.outerR && SWING_AISLE_R < 7.9)
})

/** 全园碰撞表（同 enclosure.test.mjs 拼法）。 */
async function parkObstacles() {
  const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes0 = planQueueMazes(attractions, paths, extra)
  const edgeDist = pathEdgeDist(paths)
  const { readdirSync, existsSync } = await import('node:fs')
  const dir = new URL('../', import.meta.url)
  const flows = new Map()
  for (const id of readdirSync(dir)) if (existsSync(new URL(`${id}/flow.ts`, dir))) flows.set(id, (await import(new URL(`${id}/flow.ts`, dir).href)).default)
  const enc = planEnclosures({ edgeDist, extra, mazes: mazes0, attractions, flows })
  const mazes = withEnclosureExits(mazes0, enc)
  const obs = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  return { obs, edgeDist }
}

test('陈设布局：迷宫上方凉棚（移动 ≤ 3 条）、牌坊两侧大缸、出口外取件亭都落在空地上；飞鞋落在园路', async () => {
  const { obs, edgeDist } = await parkObstacles()
  const pc = { edgeDist, blocked: (x, z, r) => insideObstacle(x, z, r, obs) !== null, water: isWater }
  const D = planSwing(obs, pc, false)
  const M = planSwing(obs, pc, true)
  assert.ok(D.maze && D.maze.lines.length >= 4, '找到秋千排队迷宫')
  assert.ok(D.shade.length >= 2 && D.shade.length <= 8)
  assert.ok(M.shade.length >= 1 && M.shade.length <= 3)
  assert.equal(D.jars.length, 2)
  assert.ok(D.kiosk, '出口外有取件 / 失物招领亭')
  assert.ok(Math.hypot(D.kiosk.x - SWING_C[0], D.kiosk.z - SWING_C[1]) >= 13)
  assert.ok(Math.hypot(D.kiosk.x - D.gate[0], D.kiosk.z - D.gate[1]) <= 10.5)
  assert.ok(!pc.blocked(D.kiosk.x, D.kiosk.z, 1.3))
  for (const j of D.jars) assert.ok(!pc.blocked(j.x, j.z, 0.75))
  // 飞鞋：满速段从 5 号椅起轮询外圈，椅前沿真速度出手，落点在园路上、离秋千 ≥ 12.5 m
  let hit = 0
  for (let n = 0; n < 6; n++) {
    for (const lay of [DESK, MOB]) {
      const th = throwFrom(n * SWING_CYCLE_S + SLIPPER_TAU, lay, 0, () => 0, pc)
      if (!th) continue
      hit++
      assert.ok(th.chair >= 0 && th.chair < lay.nOut)
      assert.ok(edgeDist(th.land[0], th.land[2]) <= -0.3, '落在园路上')
      assert.ok(Math.hypot(th.land[0] - SWING_C[0], th.land[2] - SWING_C[1]) >= 12.5)
      assert.deepEqual(throwAt(th, th.T + 1), [...th.land])
    }
  }
  assert.equal(hit, 12, `6 趟 × 两档里 ${hit} 次解得出落点`)
})
