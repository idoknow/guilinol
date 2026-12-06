// D式漂移 V2 车头蓄力条（board.ts）：不漂移时车旁零面片（12-05「悬空棕木条」防回退），漂移按蓄力逐格亮、只画亮格、贴车头局部位。
import { register } from 'node:module'
// kit.ts 里有不带扩展名的相对导入、terrain 链上有 .json（vite 口径）：补解析（同 dream.castle/castle.test.mjs）
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

const { groundHeight } = await import('../../terrain.ts')
const { POD_N, createBoard } = await import('./board.ts')
const { KART_C } = await import('./layout.ts')

const POD_Y = 0.62
const POD_Z = 0.95
/** 维修道上一辆朝东（+x）的车：离控制塔计时牌 > 15 m，车旁 2.5 m 内只可能是蓄力条。 */
const pose = { x: 3, z: -8.95, yaw: Math.PI / 2, roll: 0 }
const idle = { lit: 0, green: false, lap: 1, laps: 2, rank: 1, charge: 0, drift: false, flash: false, boost: false }

function make() {
  const board = createBoard({ toon: { slot: () => new THREE.MeshBasicMaterial() } })
  assert.ok(board.mesh, '计时牌网格建出来')
  return board
}

/** 车旁（水平 2.5 m 内）面积非零的三角：质心 + 顶点色。 */
function nearKart(board) {
  const g = board.mesh.geometry
  assert.equal(g.index, null, 'Bucket 产出非索引几何')
  const P = g.attributes.position.array
  const C = g.attributes.color.array
  const bx = KART_C[0] + pose.x
  const bz = KART_C[1] + pose.z
  const out = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let v = 0; v < P.length / 3; v += 3) {
    a.fromArray(P, v * 3)
    b.fromArray(P, v * 3 + 3)
    c.fromArray(P, v * 3 + 6)
    const area = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2
    if (area < 1e-7) continue
    const m = a.clone().add(b).add(c).divideScalar(3)
    if (Math.hypot(m.x - bx, m.z - bz) > 2.5) continue
    out.push({ m, area, rgb: [C[v * 3], C[v * 3 + 1], C[v * 3 + 2]] })
  }
  return out
}

test('不漂移：车旁零面片（没有底板 / 暗格悬在车头前）', () => {
  const board = make()
  board.update(idle, pose, 1)
  assert.deepEqual(nearKart(board), [])
  // 漂过再停：亮格全部收起
  board.update({ ...idle, drift: true, charge: 1 }, pose, 2)
  assert.ok(nearKart(board).length > 0)
  board.update(idle, pose, 3)
  assert.deepEqual(nearKart(board), [])
  // 没玩家车位姿（不在本项目乘坐）
  board.update({ ...idle, drift: true, charge: 1 }, null, 4)
  assert.deepEqual(nearKart(board), [])
})

test('漂移：按蓄力逐格亮、只画亮格，都是亮色、贴车头仪表位', () => {
  const board = make()
  for (const [charge, cells] of [[0, 0], [0.2, 1], [0.5, 3], [0.99, 5], [1, 6]]) {
    board.update({ ...idle, drift: true, charge }, pose, 5)
    const tris = nearKart(board)
    assert.equal(tris.length, cells * 2, `charge ${charge} → ${cells} 格`)
    const gy = groundHeight(KART_C[0] + pose.x, KART_C[1] + pose.z) + 0.045
    for (const t of tris) {
      assert.ok(Math.max(...t.rgb) > 0.5, `亮格不暗：${t.rgb}`)
      assert.ok(t.area < 0.032 * 0.03, '单格大小（没有整条底板）')
      // yaw = π/2：车头 = 世界 +x
      assert.ok(Math.abs(t.m.x - (KART_C[0] + pose.x) - POD_Z) < 1e-3, `前后 ${t.m.x}`)
      assert.ok(Math.abs(t.m.y - gy - POD_Y) < 0.02, `高度 ${t.m.y - gy}`)
      assert.ok(Math.abs(t.m.z - (KART_C[1] + pose.z)) < 0.13, `横向 ${t.m.z}`)
    }
  }
})

test('蓄满白闪 / 冲刺：6 格全亮；网格三角数不增', () => {
  const board = make()
  board.update({ ...idle, flash: true, charge: 1 }, pose, 6)
  assert.equal(nearKart(board).length, POD_N * 2)
  board.update({ ...idle, boost: true }, pose, 7)
  assert.equal(nearKart(board).length, POD_N * 2)
  // P06 版 = 牌 + 底板 1 片 + 6 格；修后去掉底板（−2 三角）
  assert.equal(board.tri, board.mesh.geometry.attributes.position.count / 3)
  assert.equal(board.mesh.geometry.attributes.position.count % 6, 0)
})
