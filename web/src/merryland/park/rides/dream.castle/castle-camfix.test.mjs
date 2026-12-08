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

const { default: flow } = await import('./flow.ts')
const { castleSeat, tourDistance, CAPACITY } = await import('./seat.ts')
const { Matrix4, Vector3 } = await import('three')

test('V2-CAMFIX 2A 梦幻城堡相机配置：开启 6m viewClear、环绕俯拍让位、第一视角及 ORBIT_TRAIL', () => {
  assert.ok(flow.camera, `flow.camera 不应为空，实际为 ${String(flow.camera)}`)
  assert.equal(flow.camera.viewClear, 6, `flow.camera.viewClear 应为 6，实际为 ${String(flow.camera.viewClear)}`)
  assert.equal(flow.camera.orbitDive, true, `flow.camera.orbitDive 应为 true，实际为 ${String(flow.camera.orbitDive)}`)
  assert.equal(flow.camera.mode, 'first', `flow.camera.mode 应为 'first'，实际为 ${String(flow.camera.mode)}`)
  assert.equal(typeof flow.camera.orbitYaw, 'function', `flow.camera.orbitYaw 应为函数，实际为 ${typeof flow.camera.orbitYaw}`)
  const yaw = flow.camera.orbitYaw()
  assert.ok(Number.isNaN(yaw), `flow.camera.orbitYaw() 应返回 NaN（ORBIT_TRAIL），实际返回 ${String(yaw)}`)
})

test('V2-CAMFIX 2A 梦幻城堡门口候走：视线回望庭院，起步 1.5 m 内连续转回前方', () => {
  const seat = castleSeat(new Matrix4())
  const eye = new Vector3()
  const fwd = new Vector3()
  const mps = tourDistance(1, 0)
  const slot = CAPACITY - 1
  assert.ok(seat(0, eye, fwd, { slot, rideT: 0 }), '末位 rideT=0 应有座位')
  assert.ok(fwd.z > 0.6, `候走时视线应回望庭院（局部 +z），实际 fwd=(${fwd.x.toFixed(3)}, ${fwd.y.toFixed(3)}, ${fwd.z.toFixed(3)})`)
  assert.ok(fwd.x * eye.x < 0, `候走时视线应偏向中轴，实际 eye.x=${eye.x.toFixed(3)} fwd.x=${fwd.x.toFixed(3)}`)
  let prev = Number.NaN
  for (let d = 0; d <= 2; d += 0.02) {
    seat(0, eye, fwd, { slot: 0, rideT: d / mps })
    const a = Math.atan2(fwd.x, fwd.z)
    if (!Number.isNaN(prev)) {
      const step = Math.abs(Math.atan2(Math.sin(a - prev), Math.cos(a - prev)))
      assert.ok(step < 0.12, `d=${d.toFixed(2)} m 处朝向单步跳 ${step.toFixed(3)} rad`)
    }
    prev = a
  }
  seat(0, eye, fwd, { slot: 0, rideT: 1.6 / mps })
  assert.ok(fwd.z < 0, `走出 1.5 m 后应回到前方（局部 −z），实际 fwd.z=${fwd.z.toFixed(3)}`)
})
