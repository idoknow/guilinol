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
import { stormCabin, stormOpenSeats, stormSeat } from './seat.ts'

const { stormPose, stormSpin } = await import('../../lands/pirate/rides.ts')
const { MLD_SITES } = await import('../../../contract.ts')
const center = { ...MLD_SITES.stormWaves, y: 1 }
const pose = stormPose(center)
const eye = new Vector3(), forward = new Vector3()

test('双档空座表与假人摆法一致，首座是 0 号舱前排左', () => {
  for (const desk of [true, false]) {
    const expected = []
    for (let arm = 0; arm < 6; arm++) {
      for (const chair of stormCabin(arm, desk)) {
        const idx = (chair.x > 0 ? 2 : 0) + Number(chair.z > 0)
        const occupied = desk ? (idx + arm) % 3 !== 2 : idx === 0
        assert.equal(chair.dummy, occupied)
        if (!occupied) expected.push([arm, idx])
      }
    }
    const open = stormOpenSeats(desk)
    assert.deepEqual(open.map(c => [c.arm, c.seatIdx]), expected)
    assert.deepEqual(expected[0], [0, 2])
    assert.equal(open.length, desk ? 8 : 18)
  }
})

test('双档 24 个顺位按空座轮转，全周期眼位贴舱、视线无翻转', () => {
  for (const desk of [true, false]) {
    const open = stormOpenSeats(desk)
    const seat = stormSeat(pose, center, stormSpin, desk)
    for (let t = 0; t <= 48; t += 0.25) {
      for (let slot = 0; slot < 24; slot++) {
        seat(t, eye, forward, { stage: 'ride', slot, rideT: t })
        const c = open[slot % open.length]
        const m = new Matrix4()
        pose(t, 7 + c.arm, m)
        assert.ok(eye.distanceTo(new Vector3(c.x + 0.05, c.y + 0.69, c.z).applyMatrix4(m)) < 1e-6)
        assert.ok(Math.abs(forward.y) < 0.09 && Math.abs(forward.length() - 1) < 1e-6)
      }
    }
  }
})

test('从东南闸沿外圈入座，走位跨 seating / ride 连续，出口沿南闸回园路', () => {
  const seat = stormSeat(pose, center, stormSpin, true)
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
