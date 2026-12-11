// IDOK-644 R1b-6c · 渲染门控：水面倒影只在画面里看得见水时才画（park/water-gate.ts）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MIRROR_FADE_S, MIRROR_MIN_HITS, MIRROR_NEAR_M, rayHitsWater, stepMirrorWeight } from '../water-gate.ts'
import { GRID, HILL, WATER_Y, terrainCache, terrainHeight } from '../terrain.ts'

const { surf } = terrainCache()
const { x0, z0, step, nx, nz } = GRID
const at = (i, j) => surf[j * nx + i]

/** 找一段沿 +x 连续 ≥ 8 格（32 m）的水面：返回起点格。 */
function waterRun() {
  for (let j = 2; j < nz - 2; j++) {
    for (let i = 2; i < nx - 12; i++) {
      let ok = true
      for (let d = 0; d < 9 && ok; d++) ok = at(i + d, j) === 0 && at(i + d, j - 1) === 0 && at(i + d, j + 1) === 0
      if (ok) return { x: x0 + i * step, z: z0 + j * step }
    }
  }
  return null
}

test('倒影门控：水面上方俯视 / 斜看水面 = 看得见水；平视、仰视 = 看不见', () => {
  const w = waterRun()
  assert.ok(w, '园区里应有一段连续 32 m 的水面')
  const y = WATER_Y + 4
  assert.equal(rayHitsWater(w.x, y, w.z, 0, -1, 0, 400), true)
  const L = Math.hypot(28, 4)
  assert.equal(rayHitsWater(w.x, y, w.z, 28 / L, -4 / L, 0, 400), true, '沿水面斜看 28 m 外仍是水')
  assert.equal(rayHitsWater(w.x, y, w.z, 1, 0, 0, 400), false)
  assert.equal(rayHitsWater(w.x, y, w.z, 0, 1, 0, 400), false)
  assert.equal(rayHitsWater(w.x, y, w.z, 0, -1, 0, 2), false, '水面在最远距离之外')
})

test('倒影门控：被地形挡住的视线看不见水（林丘顶俯视、山腰朝山体）', () => {
  const top = terrainHeight(HILL.x, HILL.z)
  assert.ok(top > 8, `林丘顶应明显高出水面（实际 ${top.toFixed(1)} m）`)
  assert.equal(rayHitsWater(HILL.x, top + 1.7, HILL.z, 0, -1, 0, 400), false)
  const fx = HILL.x - HILL.r * 0.6
  const fy = terrainHeight(fx, HILL.z) + 1.7
  const d = Math.hypot(1, 0.05)
  assert.equal(rayHitsWater(fx, fy, HILL.z, 1 / d, -0.05 / d, 0, 400), false, '朝山体平视略俯：先撞到山坡')
})

test('倒影门槛 + 渐变：≥ 3 条采样落水才开；权重按 0.35 s 淡入淡出、夹在 [0, 1]', () => {
  assert.equal(MIRROR_MIN_HITS, 3)
  let w = 0
  for (let i = 0; i < 3; i++) w = stepMirrorWeight(w, true, 0.05)
  assert.ok(w > 0.3 && w < 0.6, `淡入 0.15 s 应过半前：${w}`)
  for (let i = 0; i < 20; i++) w = stepMirrorWeight(w, true, 0.05)
  assert.equal(w, 1)
  w = stepMirrorWeight(w, false, MIRROR_FADE_S / 2)
  assert.ok(Math.abs(w - 0.5) < 1e-9, `淡出一半：${w}`)
  w = stepMirrorWeight(w, false, 10)
  assert.equal(w, 0)
  assert.equal(stepMirrorWeight(0.4, true, -1), 0.4, '负 dt 不动')
})

test('倒影只数近处落水点：远处湖面一条细缝不开倒影', () => {
  assert.ok(MIRROR_NEAR_M >= 90 && MIRROR_NEAR_M <= 180, `近水距离 ${MIRROR_NEAR_M} m 须盖住以水为主体的机位（≤ 90 m）、排除楼缝远湖（≥ 180 m）`)
  const w = waterRun()
  const y = WATER_Y + 4
  const far = Math.hypot(200, 4)
  assert.equal(rayHitsWater(w.x, y, w.z, 0, -4 / far, 200 / far, MIRROR_NEAR_M), false, '200 m 外才落水的掠射视线不算')
  const near = Math.hypot(28, 4)
  assert.equal(rayHitsWater(w.x, y, w.z, 28 / near, -4 / near, 0, MIRROR_NEAR_M), true, '28 m 内的水照算')
})
