// V2-CAMFIX 熊猫城堡：闸口依次放行间距、上坡视线不抬头与螺旋坡道自报挡镜。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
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

import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { CAPACITY, pandaSeat } from './seat.ts'

const { default: mod } = await import('./index.ts')
const { frontToRoad } = await import('../../kits/legacy.ts')
const { groundHeight } = await import('../../terrain.ts')
const { rideHeightK } = await import('../../life/ride-phase.ts')
const { rideDuration } = await import('../../play/ride-flow.ts')

const site = MLD_SITES.blueCastle
const frame = {
  ...site,
  y: groundHeight(site.x, site.z),
  ky: rideHeightK('marcoPlaza'),
  ry: frontToRoad(site.x, site.z, site.rot, site.hd),
}

test('V2-CAMFIX 熊猫城堡闸口依次放行：已出发游客两两三维间距 ≥ 0.9 m', () => {
  const seat = pandaSeat(frame)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const gate = Array.from({ length: CAPACITY }, () => new THREE.Vector3())
  let checkedPairs = 0

  for (const T0 of [100, 137.3, 211.9]) {
    for (let slot = 0; slot < CAPACITY; slot++) {
      seat(T0, eye, fwd, { stage: 'ride', rideT: 0, slot })
      gate[slot].copy(eye)
    }
    for (const rideT of [1, 2, 3.1, 4, 5, 6, 8, 10]) {
      const active = []
      for (let slot = 0; slot < CAPACITY; slot++) {
        seat(T0 + rideT, eye, fwd, { stage: 'ride', rideT, slot })
        if (eye.distanceTo(gate[slot]) >= 1e-3) active.push({ slot, pos: eye.clone() })
      }
      for (let i = 0; i < active.length; i++) {
        for (let j = 0; j < i; j++) {
          checkedPairs++
          const dist = active[i].pos.distanceTo(active[j].pos)
          assert.ok(
            dist >= 0.9,
            `T0=${T0} rideT=${rideT} slot ${active[j].slot}/${active[i].slot} 间距过近：${dist.toFixed(3)} m`,
          )
        }
      }
    }
  }
  assert.ok(checkedPairs > 0, '未检出已出发游客配对')
})

test('V2-CAMFIX 熊猫城堡上坡段视线不抬头：中段坡上样本 fwd.y ≤ 0.001', () => {
  const seat = pandaSeat(frame)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const rampMinY = frame.y + 0.45 + 1.6 + 0.3
  let checked = 0

  for (let rideT = 12; rideT <= 24 + 1e-9; rideT += 0.5) {
    for (let slot = 0; slot < CAPACITY; slot++) {
      seat(rideT, eye, fwd, { stage: 'ride', rideT, slot })
      if (eye.y > rampMinY) {
        checked++
        assert.ok(fwd.y <= 0.001, `slot=${slot} rideT=${rideT} 坡上视线抬头：fwd.y=${fwd.y}`)
      }
    }
  }
  assert.ok(checked > 0, '中段未采样到坡上样本')
})

test('V2-CAMFIX 熊猫城堡双档挂载后自报挡镜网格且几何为无 index 三角汤', () => {
  for (const tier of ['desktop', 'mobile']) {
    const mat = new THREE.MeshBasicMaterial()
    const extra = []
    const inst = mod.mount({
      player: { x: 0, z: 0 },
      tier,
      extra,
      blocked: () => false,
      toon: { slot: () => mat },
    })
    try {
      const occ = []
      inst.group.traverse(o => {
        if (o instanceof THREE.Mesh && o.userData.mldCamOcc === true) occ.push(o)
      })
      assert.ok(occ.length >= 1, `${tier} 缺少 userData.mldCamOcc === true 的挡镜网格`)
      for (const mesh of occ) {
        assert.equal(mesh.geometry.index, null, `${tier} 挡镜网格必须为无 index 三角汤`)
      }
    } finally {
      inst.dispose()
      mat.dispose()
    }
  }
})

test('V2-CAMFIX 熊猫城堡闸口候放行 / 门前仰看钟楼不超过 0.25 rad：螺旋坡底不压满上半屏', () => {
  const seat = pandaSeat(frame)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const DURATION = rideDuration(60) // 同 seat.ts（未导出）
  let worst = -1
  for (let rideT = 0; rideT <= DURATION / 3 + 1e-9; rideT += 0.25) {
    for (let slot = 0; slot < CAPACITY; slot++) {
      seat(rideT, eye, fwd, { stage: 'ride', rideT, slot })
      worst = Math.max(worst, Math.asin(Math.min(1, fwd.y)))
    }
  }
  assert.ok(worst <= 0.25, `前 1/3 段最大仰角 ${worst.toFixed(3)} rad > 0.25`)
})
