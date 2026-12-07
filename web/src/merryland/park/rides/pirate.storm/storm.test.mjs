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

import { Matrix4, Vector3, MeshBasicMaterial } from 'three'
import flow from './flow.ts'
import { stormChair, stormOrbitYaw, stormSeat } from './seat.ts'

const { stormPose, stormSpin } = await import('../../lands/pirate/rides.ts')
const { MLD_SITES } = await import('../../../contract.ts')
const center = { ...MLD_SITES.stormWaves, y: 1 }
const pose = stormPose(center)
const seat = stormSeat(pose, center, stormSpin)
const eye = new Vector3(), forward = new Vector3()

test('全周期 24 个不同眼位与座舱矩阵一致；视线随座舱前后翻从舱口朝外（V2-CAMFIX：不扎舱底），无翻转', () => {
  for (let t = 0; t <= 48; t += 0.25) {
    const seen = new Set()
    for (let slot = 0; slot < 24; slot++) {
      seat(t, eye, forward, { stage: 'ride', slot, rideT: t })
      const c = stormChair[slot % 4]
      const m = new Matrix4()
      pose(t, 7 + Math.floor(slot / 4), m)
      assert.ok(eye.distanceTo(new Vector3(c.x + 0.05, c.y + 0.69, c.z).applyMatrix4(m)) < 1e-6)
      const want = new Vector3(1, -0.08, 0).transformDirection(m)
      assert.ok(forward.distanceTo(want) < 1e-6, `slot ${slot} t=${t} 视线没随座舱翻：${forward.toArray()} vs ${want.toArray()}`)
      const yaw = stormSpin(t) + Math.floor(slot / 4) * Math.PI / 3
      assert.ok(forward.x * Math.cos(yaw) - forward.z * Math.sin(yaw) > 0.35 && Math.abs(forward.length() - 1) < 1e-6)
      seen.add(eye.toArray().map(n => n.toFixed(3)).join(','))
    }
    assert.equal(seen.size, 24)
  }
})

test('V2-CAMFIX 环绕首选角：吊臂在本舱舱口正前方（水平朝外），不吊进舱背 / 吊臂 / 中心铰柱', () => {
  const orbitYaw = stormOrbitYaw(stormSpin)
  for (let t = 0; t <= 48; t += 0.5) {
    for (let slot = 0; slot < 24; slot++) {
      const m = new Matrix4()
      pose(t, 7 + Math.floor(slot / 4), m)
      const yaw = orbitYaw(slot, t)
      const boom = new Vector3(Math.sin(yaw), 0, Math.cos(yaw))
      const out = new Vector3(1, 0, 0).transformDirection(m).setY(0).normalize()
      assert.ok(boom.dot(out) > 0.99, `slot ${slot} t=${t} 吊臂不在舱口前方：${boom.dot(out)}`)
      const cabin = new Vector3().setFromMatrixPosition(m)
      const radial = new Vector3(cabin.x - center.x, 0, cabin.z - center.z).normalize()
      assert.ok(boom.dot(radial) > 0.99, `slot ${slot} t=${t} 吊臂朝中心铰柱：${boom.dot(radial)}`)
    }
  }
})

test('从东南闸沿外圈入座，走位跨 seating / ride 连续，出口沿南闸回园路', () => {
  assert.ok(Math.abs(Math.atan2(flow.load[0] - center.x, flow.load[1] - center.z) * 180 / Math.PI - 34) < 0.1)
  assert.ok(Math.abs(flow.unload[0] - center.x) < 0.01 && flow.exit[1] > center.z + center.r)
  for (let slot = 0; slot < 24; slot++) {
    let prev = null
    for (let i = 0; i <= 250; i++) {
      const t = 15 + i / 60
      seat(t, eye, forward, { stage: i < 48 ? 'seating' : 'ride', slot, rideT: i / 60 })
      if (!prev) assert.ok(Math.hypot(eye.x - flow.load[0], eye.z - flow.load[1]) < 1e-6)
      else assert.ok(eye.distanceTo(prev) < 0.28)
      assert.ok(Math.hypot(eye.x - center.x, eye.z - center.z) > 2.5)
      prev = eye.clone()
    }
  }
})

test('两档浪箱可摇动和复位、陈设和照片点合批、离园清理', async () => {
  const { default: mod } = await import('./index.ts')
  for (const tier of ['desktop', 'mobile']) {
    const mat = new MeshBasicMaterial()
    const player = { x: 44.5, z: -19 }
    const extra = []
    let busy = false
    const m = mod.mount({ player, tier, extra, blocked: () => busy, toon: { slot: () => mat } })
    assert.equal(m.group.children.length, 1)
    const pos = m.group.children[0].geometry.attributes.position
    assert.equal(pos.count / 3, 204)
    const rest = pos.array.slice()
    assert.equal(m.group.userData.exitHook.kind, 'photo')
    busy = true
    assert.equal(m.interact(), false)
    busy = false
    assert.ok(m.hud() && m.interact())
    m.step(0.14, 0.14, 0)
    assert.notDeepEqual(pos.array, rest)
    m.step(3, 3.14, 0)
    assert.deepEqual(pos.array, rest)
    player.x += 51
    m.step(0.1, 4, 0)
    assert.equal(m.group.visible, tier === 'desktop')
    assert.equal(m.hud(), null)
    m.dispose()
    assert.equal(extra.length, 0)
    mat.dispose()
  }
})

test('V2-CAMFIX 后排第一视角越过前排头顶：eyeY 抬高后视线中心在前排头顶之上，不满屏后脑勺', () => {
  const eyeY = flow.camera?.eyeY ?? 0
  const back = stormChair.find(c => c.x < 0), front = stormChair.find(c => c.x > 0 && c.z === back.z)
  const eyeOf = c => -0.2 + c.y + 0.14 + 0.75
  const gap = front.x - back.x
  // 舱平放时：视线 (1, -0.08) 走到前排头位，镜头只抬不抬人；前排头顶 ≈ 眼高 + 0.1 m
  const lineY = eyeOf(back) + eyeY - 0.08 * gap
  assert.ok(lineY >= eyeOf(front) + 0.1, `后排视线在前排头位高 ${lineY.toFixed(3)} m，低于前排头顶 ${(eyeOf(front) + 0.1).toFixed(3)} m`)
  assert.ok(eyeY <= 0.45, `eyeY ${eyeY} 抬过头，镜头会顶进舱顶`)
})
