// 大设施骨骼网格（mld-ride-rig）体块分块、停站位姿门控与跟拍镜头臂探测。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import {
  RIG_OCC_CELL_M,
  RIG_OCC_MAX_TRIS,
  TriGrid,
  TriSet,
  armReach,
  newArmHit,
  rigOccParts,
} from './cam-clear.ts'
import { mergeRideGeos } from './life/ride-merge.ts'

const STATIC = 15

/** 转非索引、平移并补齐 color 属性，匹配 mergeRideGeos 输入格式。 */
function prepGeo(raw, tx = 0, ty = 0, tz = 0) {
  const g = raw.index ? raw.toNonIndexed() : raw
  if (raw.index) raw.dispose()
  if (tx || ty || tz) g.translate(tx, ty, tz)
  const n = g.attributes.position.count
  if (!g.hasAttribute('normal')) g.computeVertexNormals()
  if (!g.hasAttribute('color')) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3))
  return g
}

/** 构造标准骨骼测试网格：骨 0 船体盒、骨 3 盒、骨 15 圆柱 (50,0,0) + 远处盒 (200,0,0)。 */
function buildFixture() {
  const hull = prepGeo(new THREE.BoxGeometry(4, 3, 2))
  const bone3 = prepGeo(new THREE.BoxGeometry(2, 2, 2))
  const cyl = prepGeo(new THREE.CylinderGeometry(3.95, 3.95, 3.4, 20), 50, 0, 0)
  const farBox = prepGeo(new THREE.BoxGeometry(4, 4, 4), 200, 0, 0)
  const hullTris = hull.attributes.position.count / 3
  const cylTris = cyl.attributes.position.count / 3
  const farBoxTris = farBox.attributes.position.count / 3
  const geo = mergeRideGeos(
    [
      { g: hull, bone: 0 },
      { g: bone3, bone: 3 },
      { g: cyl, bone: STATIC },
      { g: farBox, bone: STATIC },
    ],
    STATIC,
  )
  return { geo, hullTris, cylTris, farBoxTris }
}

/** 模拟 player.ts 门控与近圈建格口径（cellM = 4, minEdge = 1.2），只收 live 为 null 或 live() 为 true 的块。 */
function toTriSet(parts) {
  const set = new TriSet()
  for (const p of parts) {
    if (p.live !== null && !p.live()) continue
    const g = new TriGrid(p.total, 4)
    g.add(p.pos, 0, p.total, null, 1.2)
    set.grids.push(g)
  }
  return set
}

test('源码互锁：life/rides.ts 与 player.ts 对齐 mld-ride-rig、RIDE_MAX_BONES 及 rigOccParts', () => {
  const ridesSrc = readFileSync(new URL('./life/rides.ts', import.meta.url), 'utf8')
  assert.ok(ridesSrc.includes("mesh.name = 'mld-ride-rig'"))
  assert.ok(ridesSrc.includes('RIDE_MAX_BONES = 16'))

  const playerSrc = readFileSync(new URL('./player.ts', import.meta.url), 'utf8')
  assert.ok(playerSrc.includes("'mld-ride-rig'"))
  assert.ok(playerSrc.includes('rigOccParts('))
  // 先判近圈再问 live（近圈保活）、按下标遍历平铺副本、剔除越界或静态骨号
  assert.ok(playerSrc.includes('this.occUse(e, near, near && (e.live === null || e.live())'))
  assert.ok(playerSrc.includes('const rigs = this.occRigList'))
  assert.ok(playerSrc.includes('bone < 0 || bone >= RIDE_MAX_BONES - 1'))
})

test('rigOccParts：静态骨分块、包围盒约束、超 maxTris 拆块与异常三角跳过', () => {
  const { geo, cylTris, farBoxTris } = buildFixture()
  const pos = geo.attributes.position.array
  const bone = geo.attributes.aBone.array

  const parts = rigOccParts(pos, bone, STATIC, null)
  assert.ok(parts.length >= 2)
  assert.equal(parts.reduce((s, p) => s + p.total, 0), cylTris + farBoxTris)

  let nearTris = 0
  let farTris = 0
  for (const p of parts) {
    assert.equal(p.bone, STATIC)
    assert.equal(p.live, null)
    assert.ok(p.total > 0 && p.total <= RIG_OCC_MAX_TRIS)
    assert.equal(p.pos.length, p.total * 9)
    // 每块 min/max 严格包住块内全部顶点
    for (let i = 0; i < p.pos.length; i += 3) {
      assert.ok(p.pos[i] >= p.min[0] && p.pos[i] <= p.max[0])
      assert.ok(p.pos[i + 1] >= p.min[1] && p.pos[i + 1] <= p.max[1])
      assert.ok(p.pos[i + 2] >= p.min[2] && p.pos[i + 2] <= p.max[2])
    }
    // 圆柱 (x≈50) 与远处盒 (x≈200) 相距 > cellM，必落不同块
    const isNear = p.max[0] < 100
    const isFar = p.min[0] > 100
    assert.ok(isNear !== isFar)
    if (isNear) nearTris += p.total
    else farTris += p.total
  }
  assert.equal(nearTris, cylTris)
  assert.equal(farTris, farBoxTris)
  geo.dispose()

  // 单格内同一物体按 maxTris = 10 拆块：块数 = ceil(n / 10)
  const singleCyl = prepGeo(new THREE.CylinderGeometry(3.95, 3.95, 3.4, 20), 12, 0, 12)
  const singleTris = singleCyl.attributes.position.count / 3
  const singleGeo = mergeRideGeos([{ g: singleCyl, bone: STATIC }], STATIC)
  const split = rigOccParts(
    singleGeo.attributes.position.array,
    singleGeo.attributes.aBone.array,
    STATIC,
    null,
    RIG_OCC_CELL_M,
    10,
  )
  assert.equal(split.length, Math.ceil(singleTris / 10))
  assert.equal(split.reduce((s, p) => s + p.total, 0), singleTris)
  for (const p of split) assert.ok(p.total <= 10)
  singleGeo.dispose()

  // 跨骨三角与非有限坐标三角跳过
  const badPos = new Float32Array([
    0, 0, 0, 2, 0, 0, 0, 2, 0, // 正常骨 15
    0, 0, 0, 2, 0, 0, 0, 2, 0, // 三顶点骨号不一致
    0, NaN, 0, 2, 0, 0, 0, 2, 0, // 含 NaN
  ])
  const badBone = new Float32Array([STATIC, STATIC, STATIC, STATIC, 0, STATIC, STATIC, STATIC, STATIC])
  const clean = rigOccParts(badPos, badBone, STATIC, null)
  assert.equal(clean.length, 1)
  assert.equal(clean[0].total, 1)
})

test('rigOccParts：停站骨按矩阵变换登记，未列骨不收，忽略重复与静态骨 tag', () => {
  const { geo, hullTris, cylTris, farBoxTris } = buildFixture()
  const pos = geo.attributes.position.array
  const bone = geo.attributes.aBone.array
  const m30 = new THREE.Matrix4().makeTranslation(0, 0, 30).elements
  const m90 = new THREE.Matrix4().makeTranslation(0, 0, 90).elements
  const live = () => true

  const parts = rigOccParts(pos, bone, STATIC, [
    { bone: 0, m: m30, live },
    { bone: 0, m: m90, live: () => false }, // 重复骨：以先出现者为准
    { bone: STATIC, m: m90, live: () => false }, // 静态骨 tag：忽略
  ])

  const bone0Parts = parts.filter(p => p.bone === 0)
  const bone3Parts = parts.filter(p => p.bone === 3)
  const staticParts = parts.filter(p => p.bone === STATIC)

  assert.equal(bone0Parts.reduce((s, p) => s + p.total, 0), hullTris)
  assert.equal(bone3Parts.length, 0)
  assert.equal(staticParts.reduce((s, p) => s + p.total, 0), cylTris + farBoxTris)

  // 骨 0 盒子（z 半边 1）已平移 +30 且挂上先出现的 live
  for (const p of bone0Parts) {
    assert.equal(p.live, live)
    assert.ok(p.min[2] >= 30 - 1 - 1e-6)
    assert.ok(p.max[2] <= 30 + 1 + 1e-6)
  }
  // 静态骨不受 tag 影响，保持原位与 live = null
  for (const p of staticParts) {
    assert.equal(p.live, null)
    assert.ok(p.max[2] < 10)
  }
  geo.dispose()
})

test('镜头臂探测：静态圆柱挡臂、未 tag 船体不挡、停站 tag 按 live 门控启停', () => {
  const boom = 12
  // 上座点 L = (44, 1.6, 0)，臂沿 +x 指向 (50, 0, 0) 处的圆柱
  const q = {
    lx: 50 - 6, ly: 1.6, lz: 0,
    bx: 1, by: 0, bz: 0,
    boom, feetY: 0.15,
    rx: 0, ry: 0, rz: -1,
    ux: 0, uy: 1, uz: 0,
  }

  // 1) 静态骨圆柱挡住镜头臂
  const { geo } = buildFixture()
  const staticParts = rigOccParts(geo.attributes.position.array, geo.attributes.aBone.array, STATIC, null)
  const hitCyl = armReach(q, null, toTriSet(staticParts), newArmHit())
  assert.ok(hitCyl.reach < boom - 1e-3)
  assert.equal(hitCyl.by, 2)
  geo.dispose()

  // 2) 只放骨 0 船体且未 tag：不登记、同一臂不挡
  const hullGeo = mergeRideGeos([{ g: prepGeo(new THREE.BoxGeometry(4, 3, 2)), bone: 0 }], STATIC)
  const hullPos = hullGeo.attributes.position.array
  const hullBone = hullGeo.attributes.aBone.array
  const untagged = rigOccParts(hullPos, hullBone, STATIC, null)
  assert.equal(untagged.length, 0)
  const hitUntagged = armReach(q, null, toTriSet(untagged), newArmHit())
  assert.equal(hitUntagged.reach, boom)
  assert.equal(hitUntagged.by, 0)

  // 3) tag 骨 0 到臂中段 (49, 1.6, 0)：live() = true 挡臂，live() = false 门控跳过不挡
  let docked = true
  const mDock = new THREE.Matrix4().makeTranslation(49, 1.6, 0).elements
  const dockedParts = rigOccParts(hullPos, hullBone, STATIC, [{ bone: 0, m: mDock, live: () => docked }])
  assert.ok(dockedParts.length > 0)

  const hitLive = armReach(q, null, toTriSet(dockedParts), newArmHit())
  assert.ok(hitLive.reach < boom - 1e-3)
  assert.equal(hitLive.by, 2)

  docked = false
  const hitOff = armReach(q, null, toTriSet(dockedParts), newArmHit())
  assert.equal(hitOff.reach, boom)
  assert.equal(hitOff.by, 0)
  hullGeo.dispose()
})
