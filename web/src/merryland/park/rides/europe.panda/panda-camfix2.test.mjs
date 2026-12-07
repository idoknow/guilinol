import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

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

test('V2-CAMFIX 2A 熊猫城堡闸口候放行及前 1/3 段取消仰看钟楼：最大仰角 ≤ 0.02 rad', () => {
  const seat = pandaSeat(frame)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const duration = rideDuration(60)
  const thirdEnd = duration / 3
  const steps = Math.floor(thirdEnd / 0.25)
  let worst = -Infinity
  let worstInfo = ''

  for (let i = 0; i <= steps; i++) {
    const rideT = Math.min(thirdEnd, i * 0.25)
    for (let slot = 0; slot < CAPACITY; slot++) {
      seat(rideT, eye, fwd, { stage: 'ride', rideT, slot })
      const pitch = Math.asin(Math.max(-1, Math.min(1, fwd.y)))
      if (pitch > worst) {
        worst = pitch
        worstInfo = `slot=${slot} rideT=${rideT.toFixed(2)}`
      }
    }
  }

  assert.ok(worst <= 0.02, `前 1/3 段（含闸口候放行）最大仰角超限：${worst.toFixed(4)} rad > 0.02（${worstInfo}）`)
})

test('V2-CAMFIX 2A 熊猫城堡相机配置：第一视角、ORBIT_TRAIL，不开 viewClear / orbitDive（统筹验收退回，同第一段）', async () => {
  const { default: flow } = await import('./flow.ts')
  assert.equal(flow.camera?.mode, 'first', `flow.camera.mode 应为 'first'，实际 ${String(flow.camera?.mode)}`)
  assert.equal(flow.camera?.viewClear, undefined, `flow.camera.viewClear 应不配，实际 ${String(flow.camera?.viewClear)}`)
  assert.notEqual(flow.camera?.orbitDive, true, 'flow.camera.orbitDive 不应开启')
  assert.ok(Number.isNaN(flow.camera?.orbitYaw?.()), 'flow.camera.orbitYaw() 应返回 NaN（ORBIT_TRAIL）')
})
