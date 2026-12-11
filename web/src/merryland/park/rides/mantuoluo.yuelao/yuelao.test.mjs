import assert from 'node:assert/strict'
import test from 'node:test'
import { MeshBasicMaterial, Vector3 } from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { isWaterAt } from '../../terrain.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { tsImport } from 'tsx/esm/api'
import { CAPACITY } from './seat.ts'
import { YUELAO_BUDGET } from './palette.ts'
import { MANTUOLUO_SPEC } from '../../lands/mantuoluo/spec.ts'

const { default: mod } = await tsImport('./index.ts', import.meta.url)
const tourSeat = mod.flow.seat
const attraction = MANTUOLUO_SPEC.attractions.find(a => a.id === mod.id)

const site = MLD_SITES.yuelao
const run = rideDuration(attraction.cycleS)
function pose(slot, rideT, stage = 'ride') {
  const eye = new Vector3(), look = new Vector3()
  assert.ok(tourSeat(0, eye, look, { slot, rideT, stage }))
  assert.ok(Math.abs(look.length() - 1) < 1e-6)
  return eye
}

test('十二人参观队按里程错开，逐人过南门、西门，始终在岛上', () => {
  assert.equal(CAPACITY, 12)
  assert.equal(CAPACITY, attraction.capacity)
  assert.equal(mod.flow.stationBox.x, site.x)
  assert.ok(Math.abs(mod.flow.stationBox.z - site.z) < .001)
  for (const s of [-1, .5, 12]) assert.equal(tourSeat(0, new Vector3(), new Vector3(), { slot: s }), false)
  for (let slot = 0; slot < CAPACITY; slot++) {
    let prev = pose(slot, 0, 'seating')
    let entered = false, exited = false
    const [lx, lz] = mod.flow.load
    assert.ok(Math.abs(prev.x - lx) < .45 && prev.z >= lz - .001 && prev.z <= lz + 4.3)
    for (let i = 1; i <= run * 30; i++) {
      const p = pose(slot, i / 30)
      assert.ok(!isWaterAt(p.x, p.z))
      assert.ok(p.distanceTo(prev) < .15)
      const x = p.x - site.x, z = p.z - site.z
      if (Math.abs(x) < .55 && z < 2.85 && z > 1.4) entered = true
      if (entered && x < -3 && Math.abs(z) < .5) exited = true
      prev = p
    }
    assert.ok(exited)
    const end = pose(slot, 0, 'landed')
    assert.ok(end.distanceTo(prev) < .001)
    const [ux, uz] = mod.flow.unload
    assert.ok(Math.hypot(end.x - ux, end.z - uz) < 4.4)
  }
  for (let t = 0; t <= run; t += .05) {
    const seats = Array.from({ length: CAPACITY }, (_, slot) => pose(slot, t))
    for (let i = 0; i < seats.length; i++) {
      for (const p of seats.slice(i + 1)) {
        const gap = Math.hypot(p.x - seats[i].x, p.z - seats[i].z)
        assert.ok(gap > (t >= 10 && t <= 15 ? 1.5 : .69), `t=${t} slot=${i} gap=${gap}`)
      }
    }
  }
})

test('双档 ≤ 3 DC 与三角面守卫；F 系解同心红绳、离园复位、距离剔除', () => {
  for (const tier of ['desktop', 'mobile']) {
    const player = { x: -71.6, z: -131.8 }
    const mat = new MeshBasicMaterial()
    const m = mod.mount({ tier, player, blocked: () => false, toon: { slot: () => mat } })
    const group = m.group
    // 3 DC：cutout + radiance + particles
    assert.equal(group.children.length, 3)
    assert.equal(group.userData.exitHook.kind, 'photo')
    assert.ok(group.userData.stats.dc <= YUELAO_BUDGET.maxDc[tier], `dc 超限: ${group.userData.stats.dc}`)
    assert.ok(group.userData.stats.tri <= YUELAO_BUDGET.maxTri[tier], `tri 超限: ${group.userData.stats.tri}`)

    const pos = group.userData.primaryMesh.geometry.attributes.position
    const original = pos.array.slice()
    assert.equal(m.hud().act, '系结')
    assert.ok(m.interact())
    m.step(1, 1, 0)
    assert.notDeepEqual(pos.array, original)
    assert.equal(m.hud().act, '解开')
    assert.ok(m.interact())
    m.step(1, 2, 0)
    assert.deepEqual(pos.array, original)
    m.reset()

    // 超距剔除（离阁心和岸上月洞亭均超限）
    player.x = site.x + (tier === 'desktop' ? 75 : 45)
    player.z = site.z - 20
    m.step(.1, 3, 0)
    assert.equal(group.visible, false)
    assert.equal(m.interact(), false)
    m.dispose()
    mat.dispose()
  }
})

test('27 秒殿内巡礼三幕 F 互动：敬香 -> 摇签 -> 放灯，离座让出 busy', () => {
  const player = { x: site.x, z: site.z }
  const mat = new MeshBasicMaterial()
  let stage = 'ride'
  const m = mod.mount({
    tier: 'desktop',
    player,
    blocked: () => true,
    toon: { slot: () => mat },
    ride: () => ({ id: 'mantuoluo.yuelao', stage, slot: 0 }),
  })
  assert.equal(m.busy(), true)
  m.step(0.5, 0.5, 0.8)
  assert.equal(m.hud().act, '敬香')
  assert.ok(m.interact())
  // 推进到第 10 秒：问卜幕
  m.step(10, 10.5, 0.8)
  assert.equal(m.hud().act, '摇签')
  assert.ok(m.interact())
  assert.ok(m.takeToast(), '摇签后应弹出签文提示')
  // 推进到第 19 秒：放灯幕
  m.step(9, 19.5, 0.8)
  assert.equal(m.hud().act, '放灯')
  assert.ok(m.interact())
  // 切到 landed 立即让出 busy
  stage = 'landed'
  m.step(0.1, 19.6, 0.8)
  assert.equal(m.busy(), false)
  m.dispose()
  mat.dispose()
})
