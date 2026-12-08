// 规划系压缩变换纯模块单测（零 THREE / DOM）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SURVEY,
  SURVEY_BRIDGES,
  SURVEY_POIS,
  bridgeAxis,
  distToRing,
  distToSegment,
  insideRing,
  polylineLength,
  ringArea,
  ringBounds,
} from '../survey.ts'
import { MLD_PARK, MLD_SITES, yawFacing } from '../../contract.ts'
import { createPlan, diagnosePlan } from '../plan.ts'
import {
  PLAN_ANCHORS,
  PLAN_ANCHORS_V0,
  PLAN_BOUNDARY_SCALE,
  PLAN_BRIDGE_LENGTHS,
  PLAN_ENTRY_ROUTE,
  PLAN_PINS,
  PLAN_PIVOT,
  PLAN_TERRAIN_SURVEY,
  PLAN_VISTAS,
  PLAN_ZONE_SEEDS,
} from './anchors.ts'
import { DEFAULT_FIELD_FRAME, solveField } from './field.ts'

/** 确定性伪随机数生成器（Mulberry32）。 */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function wrapAngle(rad) {
  let a = (rad + Math.PI) % (2 * Math.PI)
  if (a < 0) a += 2 * Math.PI
  return a - Math.PI
}

/**
 * 方位角（deg）：0° = 北 (−z)，顺时针，方向向量 (sin θ, −cos θ)。
 * 与 contract.yawFacing(dx, dz) = atan2(−dx, −dz) 互为相反角。
 */
function bearingDegFromYaw(dx, dz) {
  const deg = ((-yawFacing(dx, dz) * 180) / Math.PI) % 360
  return deg < 0 ? deg + 360 : deg
}

/** 2D 线段与轴对齐盒 [-hw, hw] × [-hd, hd] 相交检测（Liang-Barsky）。 */
function segmentIntersectsBox(ax, az, bx, bz, hw, hd) {
  let t0 = 0
  let t1 = 1
  const dx = bx - ax
  const dz = bz - az
  for (const [p0, d, lim] of [[ax, dx, hw], [az, dz, hd]]) {
    if (Math.abs(d) < 1e-12) {
      if (Math.abs(p0) > lim) return false
    } else {
      let lo = (-lim - p0) / d
      let hi = (lim - p0) / d
      if (lo > hi) [lo, hi] = [hi, lo]
      t0 = Math.max(t0, lo)
      t1 = Math.min(t1, hi)
      if (t0 > t1) return false
    }
  }
  return t1 >= 0 && t0 <= 1
}

/** MldSite 2D 足迹（圆 r 或旋转盒 hw/hd，rotation.y = rot）与线段相交检查。 */
function siteIntersectsSegment(site, ax, az, bx, bz) {
  if (site.r !== undefined) {
    return distToSegment(site.x, site.z, ax, az, bx, bz) < site.r
  }
  if (site.hw !== undefined && site.hd !== undefined) {
    const rot = site.rot ?? 0
    const c = Math.cos(rot)
    const s = Math.sin(rot)
    const lax = (ax - site.x) * c - (az - site.z) * s
    const laz = (ax - site.x) * s + (az - site.z) * c
    const lbx = (bx - site.x) * c - (bz - site.z) * s
    const lbz = (bx - site.x) * s + (bz - site.z) * c
    return segmentIntersectsBox(lax, laz, lbx, lbz, site.hw, site.hd)
  }
  return false
}

/** O(n²) 闭合环自交检查（跨立实验 + 共线重叠检测）。 */
function segmentsProperlyIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const eps = 1e-9
  const cross = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px)
  const d1 = cross(ax, az, bx, bz, cx, cz)
  const d2 = cross(ax, az, bx, bz, dx, dz)
  const d3 = cross(cx, cz, dx, dz, ax, az)
  const d4 = cross(cx, cz, dx, dz, bx, bz)

  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) {
    return true
  }
  const onSeg = (px, pz, qx, qz, rx, rz) =>
    rx >= Math.min(px, qx) - eps &&
    rx <= Math.max(px, qx) + eps &&
    rz >= Math.min(pz, qz) - eps &&
    rz <= Math.max(pz, qz) + eps

  if (Math.abs(d1) <= eps && onSeg(ax, az, bx, bz, cx, cz)) return true
  if (Math.abs(d2) <= eps && onSeg(ax, az, bx, bz, dx, dz)) return true
  if (Math.abs(d3) <= eps && onSeg(cx, cz, dx, dz, ax, az)) return true
  if (Math.abs(d4) <= eps && onSeg(cx, cz, dx, dz, bx, bz)) return true
  return false
}

function ringHasSelfIntersection(ring) {
  const closed =
    ring.length >= 2 &&
    Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 1e-6
  const pts = closed ? ring.slice(0, -1) : ring
  const n = pts.length
  if (n < 4) return false
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const c = pts[j]
      const d = pts[(j + 1) % n]
      if (segmentsProperlyIntersect(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1])) return true
    }
  }
  return false
}

function unionBounds(rings) {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const r of rings) {
    const b = ringBounds(r)
    if (b.minX < minX) minX = b.minX
    if (b.maxX > maxX) maxX = b.maxX
    if (b.minZ < minZ) minZ = b.minZ
    if (b.maxZ > maxZ) maxZ = b.maxZ
  }
  return { minX, maxX, minZ, maxZ, width: maxX - minX, height: maxZ - minZ }
}

const PARK_LAND_RINGS = [SURVEY.eastMainland, SURVEY.westIsland, SURVEY.parkingLot, SURVEY.mantuoluoWalk]

function withinParkOutlineBuffer(x, z, bufferM) {
  for (const ring of PARK_LAND_RINGS) {
    if (insideRing(ring, x, z) || distToRing(ring, x, z, bufferM + 1) <= bufferM) return true
  }
  return false
}

test('恒等实例（createPlan enabled=false）：500 随机点误差 < 1e-9、环/线原样、桥长等于测绘真值、zoneOfPlan 返回 null', () => {
  const idPlan = createPlan({ enabled: false })
  assert.equal(PLAN_BOUNDARY_SCALE, undefined)
  const rng = seeded(20261130)
  for (let i = 0; i < 500; i++) {
    const x = -300 + rng() * 780
    const z = -450 + rng() * 860
    const [px, pz] = idPlan.P(x, z)
    assert.ok(Math.hypot(px - x, pz - z) < 1e-9)
  }

  assert.deepEqual(idPlan.Pring(SURVEY.eastMainland), SURVEY.eastMainland)
  assert.deepEqual(idPlan.Pring(SURVEY.hongtianlei), SURVEY.hongtianlei)
  assert.deepEqual(idPlan.Pline(SURVEY.internalRoads[0]), SURVEY.internalRoads[0])
  assert.equal(idPlan.PLAN, SURVEY)
  assert.equal(idPlan.PLAN_POIS, SURVEY_POIS)
  assert.equal(idPlan.PLAN_TERRAIN, PLAN_TERRAIN_SURVEY)
  assert.equal(idPlan.PLAN_TERRAIN.hill.h, PLAN_TERRAIN_SURVEY.hill.h)

  assert.equal(idPlan.PLAN_BRIDGES.length, SURVEY_BRIDGES.length)
  for (let i = 0; i < SURVEY_BRIDGES.length; i++) {
    const sb = SURVEY_BRIDGES[i]
    const pb = idPlan.PLAN_BRIDGES[i]
    const ax = bridgeAxis(sb.id)
    assert.equal(pb.id, sb.id)
    assert.equal(pb.lengthM, sb.lengthM)
    assert.deepEqual(pb.a, ax[0])
    assert.deepEqual(pb.b, ax[ax.length - 1])
  }

  for (const seed of Object.values(PLAN_ZONE_SEEDS)) {
    assert.equal(idPlan.zoneOfPlan(seed[0], seed[1]), null)
  }
  assert.deepEqual(idPlan.jacobianAt(120, -40), { det: 1, rot: 0 })
  assert.equal(idPlan.Pyaw(120, -40, 1.23), 1.23)
})

test('新总图实例：求解 ≤ 60 iters、零折叠、锚点误差 < 0.05m、核内 J≈I、pin 零位移、陆地环无自交、桥头落位与分区', () => {
  const plan = createPlan({ enabled: true, anchors: PLAN_ANCHORS })

  const t0 = performance.now()
  plan.P(0, 0)
  const lazyMs = performance.now() - t0
  const field = solveField({ anchors: PLAN_ANCHORS, pins: PLAN_PINS, pivot: PLAN_PIVOT }, DEFAULT_FIELD_FRAME)
  console.log(`[plan.test] V0 solve: lazy=${lazyMs.toFixed(2)} ms, hot=${field.ms.toFixed(2)} ms (${field.iterations} iters)`)
  // 墙钟耗时在 node --test 并行全量里受调度 / GC 抖动，改断言确定性工作量：固定输入下网格规模与迭代步数恒定（现 157×193、40 iters），
  // 迭代上限 60 留 +50% 余量、能拦多重网格退化回 SOR 的百步级回归；真实耗时只在 MLD_PERF=1 时守 50 ms。
  const gridCells = field.frame.nx * field.frame.nz
  assert.ok(gridCells <= 32_000, `求解网格规模膨胀: ${field.frame.nx}×${field.frame.nz}=${gridCells} > 32000`)
  assert.ok(field.iterations > 0 && field.iterations <= 60, `求解迭代步数超上限 60: ${field.iterations} iters`)
  if (process.env.MLD_PERF === '1') {
    assert.ok(field.ms < 50, `求解耗时超 50 ms: ${field.ms.toFixed(2)} ms`)
  }

  // 1) 每个锚点 P(from) 与 to 误差 < 0.05 m
  for (const a of PLAN_ANCHORS) {
    const [px, pz] = plan.P(a.from[0], a.from[1])
    const err = Math.hypot(px - a.to[0], pz - a.to[1])
    assert.ok(err < 0.05, `锚点 ${a.id} 误差 ${err.toFixed(4)} m >= 0.05 m`)
  }

  // 2) 每个核内随机 20 点 |J − I| < 0.01（rot ≈ 0、det ≈ 1）
  const rng = seeded(64401)
  for (const a of PLAN_ANCHORS) {
    const sampleR = Math.min(0.14, 0.25 * a.core)
    for (let k = 0; k < 20; k++) {
      const ang = rng() * 2 * Math.PI
      const rr = Math.sqrt(rng()) * sampleR
      const sx = a.from[0] + rr * Math.cos(ang)
      const sz = a.from[1] + rr * Math.sin(ang)
      const h = 0.5
      const pxp = plan.P(sx + h, sz)
      const pxm = plan.P(sx - h, sz)
      const pzp = plan.P(sx, sz + h)
      const pzm = plan.P(sx, sz - h)
      const jxx = pxp[0] - pxm[0]
      const jzx = pxp[1] - pxm[1]
      const jxz = pzp[0] - pzm[0]
      const jzz = pzp[1] - pzm[1]
      const normDiff = Math.hypot(jxx - 1, jxz, jzx, jzz - 1)
      const { det, rot } = plan.jacobianAt(sx, sz)
      assert.ok(normDiff < 0.01, `核 ${a.id} 内 |J-I| = ${normDiff.toFixed(5)}`)
      assert.ok(Math.abs(det - 1) < 0.01 && Math.abs(rot) < 0.01, `核 ${a.id} det=${det}, rot=${rot}`)
    }
  }

  // 3) 全网格 det J > 0（不折叠）；园区外廓外扩 40 m 内无近奇异挤压（§0 空隙线压 ×0.4 对应二维面积比 ≈ 0.16）
  const { x0, z0, step, nx, nz } = DEFAULT_FIELD_FRAME
  const xMax = x0 + (nx - 1) * step
  const zMax = z0 + (nz - 1) * step
  let gridMinDet = Infinity
  let gridMinAt = [0, 0]
  let parkMinDet = Infinity
  let parkMinAt = [0, 0]
  for (let z = z0; z <= zMax; z += 8) {
    for (let x = x0; x <= xMax; x += 8) {
      const { det } = plan.jacobianAt(x, z)
      if (det < gridMinDet) {
        gridMinDet = det
        gridMinAt = [x, z]
      }
      if (withinParkOutlineBuffer(x, z, 40) && det < parkMinDet) {
        parkMinDet = det
        parkMinAt = [x, z]
      }
    }
  }
  console.log(
    `[plan.test] grid min det(J) = ${gridMinDet.toFixed(4)} @ (${gridMinAt[0]}, ${gridMinAt[1]}); ` +
      `park+40m min det(J) = ${parkMinDet.toFixed(4)} @ (${parkMinAt[0]}, ${parkMinAt[1]})`,
  )
  assert.ok(gridMinDet > 0, `全网格出现折叠: det J = ${gridMinDet.toFixed(4)} @ (${gridMinAt[0]}, ${gridMinAt[1]})`)
  assert.ok(parkMinDet >= 0.1, `园区外廓+40m det J 过小: ${parkMinDet.toFixed(4)} @ (${parkMinAt[0]}, ${parkMinAt[1]})`)

  // 4) pin 内随机点位移 < 1e-3 m（南带 + 停车场内部扣除 4 m 网格离散阶梯）
  for (let i = 0; i < 60; i++) {
    const sx = -220 + rng() * 616
    const sz = 224 + rng() * 132
    assert.ok(insideRing(PLAN_PINS[0], sx, sz))
    const [px, pz] = plan.P(sx, sz)
    assert.ok(Math.hypot(px - sx, pz - sz) < 1e-3, `南带 pin 点位移过大 @ (${sx}, ${sz})`)
  }
  let lotChecked = 0
  const lotB = ringBounds(SURVEY.parkingLot)
  while (lotChecked < 40) {
    const sx = lotB.minX + 4 + rng() * (lotB.maxX - lotB.minX - 8)
    const sz = lotB.minZ + 4 + rng() * (lotB.maxZ - lotB.minZ - 8)
    const gx = x0 + Math.floor((sx - x0) / step) * step
    const gz = z0 + Math.floor((sz - z0) / step) * step
    const allIn =
      insideRing(SURVEY.parkingLot, gx, gz) &&
      insideRing(SURVEY.parkingLot, gx + step, gz) &&
      insideRing(SURVEY.parkingLot, gx, gz + step) &&
      insideRing(SURVEY.parkingLot, gx + step, gz + step)
    if (!allIn) continue
    const [px, pz] = plan.P(sx, sz)
    assert.ok(Math.hypot(px - sx, pz - sz) < 1e-3, `parkingLot pin 点位移过大 @ (${sx}, ${sz})`)
    lotChecked++
  }

  // 5) PLAN 各陆地环 Pring 后不自交，且保持首尾闭合约定与绕向
  const ringPairs = [
    ['eastMainland', SURVEY.eastMainland, plan.PLAN.eastMainland],
    ['westIsland', SURVEY.westIsland, plan.PLAN.westIsland],
    ['parkingLot', SURVEY.parkingLot, plan.PLAN.parkingLot],
    ['mantuoluoWalk', SURVEY.mantuoluoWalk, plan.PLAN.mantuoluoWalk],
    ['hongtianlei', SURVEY.hongtianlei, plan.PLAN.hongtianlei],
  ]
  for (const [name, oldRing, newRing] of ringPairs) {
    const oldClosed =
      Math.hypot(oldRing[0][0] - oldRing[oldRing.length - 1][0], oldRing[0][1] - oldRing[oldRing.length - 1][1]) < 1e-6
    const newClosed =
      Math.hypot(newRing[0][0] - newRing[newRing.length - 1][0], newRing[0][1] - newRing[newRing.length - 1][1]) < 1e-6
    assert.equal(newClosed, oldClosed, `${name} 首尾闭合约定改变`)
    assert.equal(ringHasSelfIntersection(newRing), false, `${name} Pring 后出现自交`)
    assert.equal(Math.sign(ringArea(newRing)), Math.sign(ringArea(oldRing)), `${name} 绕向翻转`)
  }

  // 6) 桥头落位与跨水校验（4 座跨湖桥端点对齐 P(bridgeAxis) 且桥中点跨水）
  const planLandRings = [
    plan.PLAN.eastMainland,
    plan.PLAN.westIsland,
    plan.PLAN.parkingLot,
    plan.PLAN.mantuoluoWalk,
  ]
  const distToAnyPlanLand = (x, z) => Math.min(...planLandRings.map(r => (insideRing(r, x, z) ? 0 : distToRing(r, x, z))))
  const expectedLengths = {
    windRainDong: PLAN_BRIDGE_LENGTHS.windRainDong,
    nineArch: PLAN_BRIDGE_LENGTHS.nineArch,
    rainbow: PLAN_BRIDGE_LENGTHS.rainbow,
    emeraldBay: PLAN_BRIDGE_LENGTHS.emeraldBay,
  }
  for (const [id, targetLen] of Object.entries(expectedLengths)) {
    const b = plan.PLAN_BRIDGES.find(v => v.id === id)
    assert.ok(b, `缺少桥 ${id}`)
    const ax = bridgeAxis(id)
    const pa = plan.P(ax[0][0], ax[0][1])
    const pb = plan.P(ax[ax.length - 1][0], ax[ax.length - 1][1])
    assert.ok(Math.hypot(pa[0] - b.a[0], pa[1] - b.a[1]) < 0.05, `${id} 桥头 a 未落位`)
    assert.ok(Math.hypot(pb[0] - b.b[0], pb[1] - b.b[1]) < 0.05, `${id} 桥头 b 未落位`)
    assert.ok(distToAnyPlanLand(b.a[0], b.a[1]) < 12, `${id} 桥头 a 脱岸过远`)
    assert.ok(distToAnyPlanLand(b.b[0], b.b[1]) < 12, `${id} 桥头 b 脱岸过远`)
    const mx = 0.5 * (b.a[0] + b.b[0])
    const mz = 0.5 * (b.a[1] + b.b[1])
    assert.equal(plan.zoneOfPlan(mx, mz), null, `${id} 桥中点未跨水面`)
    assert.ok(Math.abs(b.lengthM - targetLen) <= 1, `${id} 长度 ${b.lengthM.toFixed(2)} m 偏离 ${targetLen} m 超 ±1 m`)
  }

  // 7) zoneOfPlan(PLAN_ZONE_SEEDS[z]) === z，且深水/园外点返回 null
  for (const [zoneId, seed] of Object.entries(PLAN_ZONE_SEEDS)) {
    assert.equal(plan.zoneOfPlan(seed[0], seed[1]), zoneId, `种子 ${zoneId} 分区错误`)
  }
  assert.equal(plan.zoneOfPlan(-210, 0), null)

  const oldBox = unionBounds([SURVEY.eastMainland, SURVEY.westIsland])
  const newBox = unionBounds([plan.PLAN.eastMainland, plan.PLAN.westIsland])
  console.log(
    `[plan.test] bounds old=${oldBox.width.toFixed(1)}×${oldBox.height.toFixed(1)} m -> ` +
      `new=${newBox.width.toFixed(1)}×${newBox.height.toFixed(1)} m`,
  )
})

test('Pyaw：纯旋转线性场被双线性采样精确复现（det ≈ 1），旋转角符号与 yawFacing(−sin, −cos) 严格一致', () => {
  // 在远离南带 pin 的子域 [-40, 40]^2 内用 core=0 点锚点（r=16，距外圈留足 24m ≥ 20m 余量）构造精确线性旋转场
  const frame = { x0: -40, z0: -40, step: 4, nx: 21, nz: 21 }
  for (const alpha of [0.42, -0.58, 1.15]) {
    const c = Math.cos(alpha)
    const s = Math.sin(alpha)
    const rotAnchors = []
    const n = 12
    const rad = 16
    for (let i = 0; i < n; i++) {
      const ang = (2 * Math.PI * i) / n
      const fx = rad * Math.cos(ang)
      const fz = rad * Math.sin(ang)
      const tx = fx * c + fz * s
      const tz = -fx * s + fz * c
      rotAnchors.push({ id: `rot_${i}`, from: [fx, fz], to: [tx, tz], core: 0, kind: 'landmark' })
    }
    const rotPlan = createPlan({ enabled: true, anchors: rotAnchors, frame })
    for (const [qx, qz] of [[0, 0], [7.3, -5.1], [-11.2, 8.4]]) {
      const j = rotPlan.jacobianAt(qx, qz)
      assert.ok(Math.abs(j.det - 1) < 1e-4, `纯旋转场 det=${j.det} 偏离 1`)
      assert.ok(Math.abs(wrapAngle(j.rot - alpha)) < 1e-4, `rot=${j.rot} 与期望 alpha=${alpha} 不符`)
    }

    for (const yaw0 of [0, Math.PI / 3, -Math.PI / 2, 2.1]) {
      const dirX = -Math.sin(yaw0) * 0.5
      const dirZ = -Math.cos(yaw0) * 0.5
      const p0 = rotPlan.P(2, -3)
      const p1 = rotPlan.P(2 + dirX, -3 + dirZ)
      const geomYaw = yawFacing(p1[0] - p0[0], p1[1] - p0[1])
      const predYaw = rotPlan.Pyaw(2, -3, yaw0)
      assert.ok(
        Math.abs(wrapAngle(predYaw - geomYaw)) < 1e-4,
        `alpha=${alpha}, yaw0=${yaw0}: Pyaw=${predYaw.toFixed(6)} vs geom=${geomYaw.toFixed(6)}`,
      )
    }
  }
})

test('diagnosePlan：V0 全健康通过，且能准确检出固定外圈/逆序锚点导致的折叠与出界锚点', () => {
  const v0Field = solveField({ anchors: PLAN_ANCHORS, pins: PLAN_PINS, pivot: PLAN_PIVOT })
  const okDiag = diagnosePlan(v0Field, PLAN_ANCHORS)
  assert.ok(okDiag.minDetJ > 0.1, `V0 minDetJ=${okDiag.minDetJ}`)
  assert.equal(okDiag.folds.length, 0)
  assert.ok(okDiag.anchorErr < 0.05)
  assert.deepEqual(okDiag.outside, [])

  // 回归检验：若强行使用旧版固定 boundaryScale=0.55，fumanyuntian 出西界且西北侧发生折叠
  const legacyField = solveField({
    anchors: PLAN_ANCHORS_V0,
    pins: PLAN_PINS,
    pivot: PLAN_PIVOT,
    boundaryScale: 0.55,
  })
  const badDiag = diagnosePlan(legacyField, PLAN_ANCHORS_V0)
  assert.ok(badDiag.outside.includes('fumanyuntian'), `应检出 fumanyuntian 出界, 实际=${badDiag.outside}`)
  assert.ok(badDiag.minDetJ < 0 && badDiag.folds.length > 0, `应检出折叠点, minDetJ=${badDiag.minDetJ}`)

  // 回归检验：手造外圈自交折叠场（西边交叉翻出负绕数耳片，偶奇射线法会误判在环内，有向绕数须稳健检出）
  const fFrame = { x0: -20, z0: -20, step: 10, nx: 5, nz: 5 }
  const fu = new Float32Array(25)
  const fv = new Float32Array(25)
  // 西边 iz=3(z=10)->(-20,-12), iz=2(z=0)->(-40,12), iz=1(z=-10)->(-4,-12)，使 (-26, 0) 右侧穿 3 条边但绕数为 -1
  fu[3 * 5] = 0
  fv[3 * 5] = -22
  fu[2 * 5] = -20
  fv[2 * 5] = 12
  fu[1 * 5] = 16
  fv[1 * 5] = -2
  const foldedField = { frame: fFrame, u: fu, v: fv, iterations: 0, ms: 0 }
  const foldDiag = diagnosePlan(foldedField, [
    { id: 'foldEar', from: [-10, 0], to: [-26, 0], core: 0 },
    { id: 'okInner', from: [0, 0], to: [0, 0], core: 0 },
  ])
  assert.deepEqual(foldDiag.outside, ['foldEar'])
})

test('PLAN_ENTRY_ROUTE：入园 30 s 动线总长 125–140 m，起点为 MLD_PARK 落客点且经正门达城门', () => {
  assert.ok(PLAN_ENTRY_ROUTE.length >= 3, '动线折点数过少')
  const len = polylineLength(PLAN_ENTRY_ROUTE)
  assert.ok(len >= 125 && len <= 140, `PLAN_ENTRY_ROUTE 总长 ${len.toFixed(1)} m 不在 125–140 m`)

  const start = PLAN_ENTRY_ROUTE[0]
  assert.ok(
    Math.hypot(start[0] - MLD_PARK.arrival.x, start[1] - MLD_PARK.arrival.z) < 0.05,
    `动线起点 (${start[0]}, ${start[1]}) 未对齐 MLD_PARK.arrival (${MLD_PARK.arrival.x}, ${MLD_PARK.arrival.z})`,
  )

  let gateDist = Infinity
  for (let i = 1; i < PLAN_ENTRY_ROUTE.length; i++) {
    const a = PLAN_ENTRY_ROUTE[i - 1]
    const b = PLAN_ENTRY_ROUTE[i]
    gateDist = Math.min(gateDist, distToSegment(MLD_PARK.gate.x, MLD_PARK.gate.z, a[0], a[1], b[0], b[1]))
  }
  assert.ok(gateDist < 0.5, `动线未经过正门 A 票口（最近距离 ${gateDist.toFixed(2)} m）`)

  const end = PLAN_ENTRY_ROUTE[PLAN_ENTRY_ROUTE.length - 1]
  assert.ok(
    Math.hypot(end[0] - MLD_PARK.chinaGate.x, end[1] - MLD_PARK.chinaGate.z) < 0.5,
    `动线终点 (${end[0]}, ${end[1]}) 未对齐中国城城门 (${MLD_PARK.chinaGate.x.toFixed(1)}, ${MLD_PARK.chinaGate.z.toFixed(1)})`,
  )
})

/** 地面级占地（广场 / 水池 / 码头 / 卡丁车道）：2D 足迹不代表高度，不挡人眼视线。岩体里的魔法城堡等高物不在此列。 */
const GROUND_LEVEL_SITES = new Set(['folkPlaza', 'marcoPlaza', 'surfPool', 'laserPool', 'cruisePier', 'kart'])

test('PLAN_VISTAS：6 条视廊方位角、仰角与前 90% 线段 2D 遮挡检查', () => {
  assert.equal(PLAN_VISTAS.length, 6)
  const anchorById = new Map(PLAN_ANCHORS.map(a => [a.id, a]))
  const blocked = []

  for (const v of PLAN_VISTAS) {
    const anchor = anchorById.get(v.target)
    assert.ok(anchor, `视廊 ${v.id} 缺少目标锚点 ${v.target}`)
    const targetPt = v.at ?? anchor.to
    const dx = targetPt[0] - v.from[0]
    const dz = targetPt[1] - v.from[1]
    const dist = Math.hypot(dx, dz)
    assert.ok(dist > 1, `视廊 ${v.id} 视距过短: ${dist.toFixed(2)} m`)

    // 方位角：0°=北(−z) 顺时针，由 -yawFacing(dx, dz) 换算
    const bearing = bearingDegFromYaw(dx, dz)
    const bearingDiff = Math.abs(wrapAngle(((bearing - v.bearingDeg) * Math.PI) / 180)) * (180 / Math.PI)
    assert.ok(
      bearingDiff <= v.bearingTolDeg,
      `视廊 ${v.id} 方位角 ${bearing.toFixed(2)}° 与目标 ${v.bearingDeg}° 偏差 ${bearingDiff.toFixed(2)}° > ${v.bearingTolDeg}°`,
    )

    // 仰角：atan2(targetY − eyeY, 距离) ≥ minElevDeg
    const elevDeg = (Math.atan2(v.targetY - v.eyeY, dist) * 180) / Math.PI
    assert.ok(
      elevDeg >= v.minElevDeg,
      `视廊 ${v.id} 仰角 ${elevDeg.toFixed(2)}° < 要求 ${v.minElevDeg}°`,
    )

    // 2D 遮挡：除 occluders 白名单与目标自身外，MLD_SITES 足迹不得与前 90% 线段相交
    const endX = v.from[0] + dx * 0.9
    const endZ = v.from[1] + dz * 0.9
    const allowed = new Set([...v.occluders, v.target])
    for (const [siteId, site] of Object.entries(MLD_SITES)) {
      if (allowed.has(siteId) || GROUND_LEVEL_SITES.has(siteId)) continue
      if (siteIntersectsSegment(site, v.from[0], v.from[1], endX, endZ)) {
        blocked.push(`${v.id} 被 MLD_SITES.${siteId} 遮挡`)
      }
    }
  }

  assert.deepEqual(blocked, [], `视廊前 90% 存在未在白名单内的 2D 遮挡: ${blocked.join('; ')}`)
})
