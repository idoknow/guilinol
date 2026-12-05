import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { waterSeat, blueSlide, RIDE_SECONDS, WATER_CAPACITY } from './seat.ts'
import flow from './flow.ts'
import { tsImport } from 'tsx/esm/api'

// 与应用一致地解析共享 kit 的无扩展名 TS 和 JSON 依赖。
const { default: mod } = await tsImport('./index.ts', import.meta.url)

const site = MLD_SITES.waterWorld
test('压缩站台与上下客点对齐，首尾都从西栏开口这一侧进出', () => {
  assert.ok(Math.hypot(site.x - flow.stationBox.x, site.z - flow.stationBox.z) < 0.01)
  for (const [x, z] of [flow.load, flow.unload]) {
    assert.ok(x > site.x - 10.5 && x < site.x - 7.5)
    assert.ok(Math.abs(z - site.z) < 1.8)
  }
  assert.ok(flow.exit[0] < site.x - 10.5)
})

test('旧入口分别从地面出发，跨帧暂停后重新上座', () => {
  const seat = waterSeat(new THREE.Matrix4(), false)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), dir = new THREE.Vector3()
  seat(537, a, dir)
  const start = a.clone()
  seat(537.5, a, dir)
  assert.ok(a.distanceTo(start) > 0.2)
  seat(537.5, b, dir)
  assert.ok(b.equals(start))
  seat(543, a, dir)
  assert.ok(a.equals(start))
})

for (const mobile of [false, true]) {
  const tier = mobile ? 'mobile' : 'desktop'
  test(tier + '：20 位乘客，独立计时，全程连续，同档槽线对齐，落站后停稳', () => {
    const fn = waterSeat(new THREE.Matrix4().makeTranslation(site.x, 0, site.z), mobile)
    const pos = new THREE.Vector3(), dir = new THREE.Vector3()
    const slide = blueSlide(mobile).map(([x,y,z]) => new THREE.Vector3(x + site.x, y + 0.95, z + site.z))
    const seats = new Set()
    for (let slot = 0; slot < WATER_CAPACITY; slot++) {
      const read = (rideT, stage = 'ride') => fn(12345 + slot, pos, dir, { stage, slot, rideT })
      read(0, 'seating')
      assert.equal(pos.y, 1.6)
      seats.add(pos.toArray().join(','))
      const prev = pos.clone()
      let peak = 0, immersed = false
      for (let frame = 0; frame <= RIDE_SECONDS * 30; frame++) {
        read(frame / 30)
        assert.ok(prev.distanceTo(pos) < 0.3)
        assert.ok(Math.abs(dir.length() - 1) < 1e-6)
        prev.copy(pos)
        peak = Math.max(peak, pos.y)
        immersed ||= pos.y < 1
        const routeTime = frame / 30 + 6 * slot / 19
        if (routeTime > 23.5 && routeTime < 31.5) {
          assert.ok(slide.slice(1).some((end, i) =>
            new THREE.Line3(slide[i], end).closestPointToPoint(pos, true, new THREE.Vector3()).distanceTo(pos) < 1e-6))
        }
      }
      read(0, 'landed')
      assert.ok(pos.distanceTo(prev) < 1e-6)
      assert.ok(peak > 10.5 && immersed)
    }
    assert.equal(seats.size, 20)
  })
  test(tier + '：湿身踏板、出口照片台、距离裁剪与合批预算', t => {
    const player = { x: site.x, z: -40 }
    const m = mod.mount({ tier, player, blocked: () => false, toon: { slot: () => new THREE.MeshBasicMaterial() } })
    const mesh = m.group.children[0]
    const triangles = mesh.geometry.attributes.position.count / 3
    t.diagnostic(tier + ' 1 DC / ' + triangles + ' triangles')
    assert.equal(m.group.children.length, 1)
    assert.ok(triangles < (mobile ? 1500 : 3000))
    assert.equal(m.group.userData.exitHook.kind, 'photo')
    m.step(0, 23, 0)
    assert.ok(m.interact())
    assert.match(m.hud().prompt, /1 秒/)
    m.step(0, 25.2, 0)
    assert.match(m.takeToast(), /浇了个透/)
    m.step(0, 25.4, 0)
    assert.equal(m.takeToast(), null)
    player.x += mobile ? 41 : 71
    m.step(0, 26, 0)
    assert.equal(m.group.visible, false)
    assert.equal(m.interact(), false)
    m.dispose()
    mesh.material.dispose()
  })
}
