import { register } from 'node:module'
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

const { MLD_SITES, deckById, localToWorld } = await import('../../../contract.ts')
const { laserPose, drawLaserBoat } = await import('../../lands/pacific/boats.ts')
const { LASER_CAPACITY, LASER_RUN, laserSeat } = await import('./seat.ts')
const { default: mod } = await import('./index.ts')
const { Bucket, Kit } = await import('../../../kit.ts')
const pool = MLD_SITES.laserPool

test('西岸木台衔接上下客，八个驾驶位随船出站并回到各自泊位', () => {
  const { stationBox: box, load, unload } = mod.flow
  const dock = deckById('laser-dock')
  assert.equal(dock.kind, 'rect')
  const north = localToWorld(dock.x, dock.z, dock.rot, 0, box.hd - dock.hd)
  assert.ok(Math.hypot(box.x - north.x, box.z - north.z) < 0.002)
  assert.equal(box.hw, dock.hw)
  assert.equal(box.rot, dock.rot)
  for (const [x, z] of [load, unload]) {
    const p = localToWorld(0, 0, -box.rot, x - box.x, z - box.z)
    assert.ok(Math.abs(p.x) < box.hw && Math.abs(p.z) < box.hd)
  }
  assert.ok(Math.hypot(load[0] - unload[0], load[1] - unload[1]) > 2)
  const fleet = { ...pool, boats: 10, departedAt: -Infinity }
  const pose = (t, slot, matrix) => laserPose(fleet, t, slot, matrix)
  const read = laserSeat(pose, fleet)
  const eye = new THREE.Vector3(), forward = new THREE.Vector3(), matrix = new THREE.Matrix4()
  const berths = []
  for (let slot = 0; slot < LASER_CAPACITY; slot++) {
    assert.ok(read(0, eye, forward, { slot, stage: 'seating', rideT: 0 }))
    for (const other of berths) assert.ok(eye.distanceTo(other) > 2.1)
    berths.push(eye.clone())
  }
  assert.equal(berths.length, 8)
  for (let elapsed = 0; elapsed <= LASER_RUN; elapsed += 0.5) {
    for (let slot = 0; slot < LASER_CAPACITY; slot++) {
      const t = 10 + elapsed
      read(t, eye, forward, { slot, stage: 'ride', rideT: elapsed })
      pose(t, slot, matrix)
      assert.ok(eye.distanceTo(new THREE.Vector3(0, 1.3, -0.3).applyMatrix4(matrix)) < 1e-8)
      assert.ok(Math.abs(forward.length() - 1) < 1e-8)
      if (elapsed === LASER_RUN / 2) assert.ok(eye.distanceTo(berths[slot]) > 18)
      if (elapsed === LASER_RUN) assert.ok(eye.distanceTo(berths[slot]) < 1e-8)
    }
  }
})

for (const tier of ['desktop', 'mobile']) {
  test(tier + '：靶灯回信、出口照片夹、远距隐藏和几何预算', t => {
    const player = { x: 0, z: 0 }
    let blocked = false
    const inst = mod.mount({ tier, player, blocked: () => blocked, toon: { slot: () => new THREE.MeshBasicMaterial() } })
    const group = inst.group
    const { easterEgg: egg, exitHook } = group.userData
    assert.equal(group.children.length, 3)
    assert.equal(exitHook.kind, 'photo')
    assert.equal(group.visible, false)
    Object.assign(player, { x: egg.x, z: egg.z })
    inst.step()
    assert.ok(group.visible)
    const color = group.children[0].geometry.getAttribute('color')
    const lamp = () => color.getY(color.count - 1)
    const green = lamp()
    blocked = true
    assert.equal(inst.interact(), false)
    blocked = false
    assert.ok(inst.hud())
    assert.equal(inst.interact(), true)
    assert.notEqual(lamp(), green)
    assert.ok(inst.takeToast())
    inst.reset()
    assert.equal(lamp(), green)
    const b = new Bucket(), k = new Kit(b)
    // V3 视觉升级预算校验：常驻场景层（雕塑+泻湖水盘+12/10艘覆壳舰队+发光奇观）+ 对战特效层严控在整园余量内，远距整组隐藏 0 DC。
    if (tier === 'mobile') for (let i = 6; i < 10; i++) drawLaserBoat(k, i, false)
    const boats = b.build()
    const bud = group.userData.budget
    const totalTri = bud.tri + bud.battle.tri + (boats?.attributes.position.count ?? 0) / 3
    t.diagnostic(
      `V3 场景 ${bud.dc} DC / ${bud.tri} △（静 ${bud.staticTri} + 水 ${bud.waterTri} + 舰 ${bud.fleetTri} + 光 ${bud.auraTri}），对战 ${bud.battle.tri} △，含新增艇上界 ${totalTri} △`,
    )
    assert.ok(bud.dc <= 5, `dc=${bud.dc}`)
    assert.ok(bud.tri <= (tier === 'mobile' ? 7500 : 14500), String(bud.tri))
    assert.ok(bud.battle.tri <= (tier === 'mobile' ? 800 : 1500), String(bud.battle.tri))
    assert.ok(totalTri <= (tier === 'mobile' ? 9000 : 16000), String(totalTri))
    const limit = tier === 'mobile' ? 65 : 105
    Object.assign(player, { x: mod.flow.stationBox.x + limit + 0.1, z: mod.flow.stationBox.z })
    inst.step()
    assert.equal(group.visible, false)
    boats?.dispose()
    inst.dispose()
  })
}

test('V3 舰队几何校验：严格左右对称、泊位 8 船零互插、100% 包覆原版低模与绿水枪', async () => {
  const { buildHullGeometry, buildGlowGeometry } = await import('./fleet-mesh.ts')
  const { berthAngle, LASER_RADIUS } = await import('./seat.ts')
  for (const mobile of [false, true]) {
    const hull = buildHullGeometry(mobile)
    const glow = buildGlowGeometry(mobile)
    hull.computeBoundingBox()
    glow.computeBoundingBox()
    const hbb = hull.boundingBox
    const gbb = glow.boundingBox

    // 1. 船艏 <= 1.07、尾焰 >= -1.15，且左右严格对称（|maxX + minX| < 1e-3）
    assert.ok(hbb.max.z <= 1.075, `hull max.z=${hbb.max.z}`)
    assert.ok(gbb.max.z <= 1.055, `glow max.z=${gbb.max.z}`)
    assert.ok(hbb.min.z >= -1.10, `hull min.z=${hbb.min.z}`)
    assert.ok(gbb.min.z >= -1.15, `glow min.z=${gbb.min.z}`)
    assert.ok(Math.abs(hbb.max.x + hbb.min.x) < 1e-3, `hull asym: [${hbb.min.x}, ${hbb.max.x}]`)
    assert.ok(Math.abs(gbb.max.x + gbb.min.x) < 1e-3, `glow asym: [${gbb.min.x}, ${gbb.max.x}]`)

    // 2. 泊位采样：相邻船（0 与 1）所有顶点转换到世界系后，后船顶点在相邻前船局部系下零互插
    const a0 = berthAngle(0), a1 = berthAngle(1)
    const m0 = new THREE.Matrix4().makeRotationY(a0 + Math.PI / 2).setPosition(Math.sin(a0) * LASER_RADIUS, 0, Math.cos(a0) * LASER_RADIUS)
    const m1 = new THREE.Matrix4().makeRotationY(a1 + Math.PI / 2).setPosition(Math.sin(a1) * LASER_RADIUS, 0, Math.cos(a1) * LASER_RADIUS)
    const inv0 = m0.clone().invert()
    const v = new THREE.Vector3()
    let maxInto0 = -Infinity
    for (const geo of [hull, glow]) {
      const p = geo.attributes.position
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m1).applyMatrix4(inv0)
        // 检查船 1 尾部落入船 0 x 宽度内的最近 z 是否侵入船 0 前端
        if (Math.abs(v.x) < 1.07) maxInto0 = Math.max(maxInto0, -v.z)
      }
    }
    // 船 1 所有顶点在船 0 局部系中应严格位于船 0 前端(hbb.max.z)之外（v.z > hbb.max.z，即 -v.z < -hbb.max.z）
    let minZOfBoat1InBoat0 = Infinity
    for (const geo of [hull, glow]) {
      const p = geo.attributes.position
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m1).applyMatrix4(inv0)
        if (Math.abs(v.x) < 1.07) minZOfBoat1InBoat0 = Math.min(minZOfBoat1InBoat0, v.z)
      }
    }
    assert.ok(minZOfBoat1InBoat0 > Math.max(hbb.max.z, gbb.max.z) + 0.04, `berth overlap! boat0 maxZ=${Math.max(hbb.max.z, gbb.max.z)}, boat1 minZIn0=${minZOfBoat1InBoat0}`)

    // 3. 100% 包覆原版低模包络（含桌面绿水枪 x∈[0.19,0.31], y∈[0.93,1.09], z∈[0.53,1.04] 与黄船体 y=0.80）
    const oldB = new Bucket()
    drawLaserBoat(new Kit(oldB), 0, !mobile)
    const oldGeo = oldB.build()
    oldGeo.computeBoundingBox()
    const obb = oldGeo.boundingBox
    assert.ok(hbb.min.x <= obb.min.x - 0.005 && hbb.max.x >= obb.max.x + 0.005, `x cover fail`)
    assert.ok(hbb.min.y <= obb.min.y - 0.005 && hbb.max.y >= obb.max.y + 0.005, `y cover fail`)
    assert.ok(hbb.min.z <= obb.min.z - 0.005 && hbb.max.z >= obb.max.z + 0.005, `z cover fail`)
    oldGeo.dispose()
    hull.dispose()
    glow.dispose()
  }
})

test('实际园区规划：队首放行、F 上下船，走过单向出口交还园路', async () => {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { pathEdgeDist, planQueueMazes, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { enclosureObstacles, planEnclosures, riderGeoOf, withEnclosureExits } = await import('../../dress/enclosure.ts')
  const { createRider } = await import('../../play/ride-flow.ts')
  const { floorAt, walkable } = await import('../../../collision.ts')
  const lands = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = await Promise.all(lands.map(async land => {
    const module = await import('../../lands/' + land + '/spec.ts')
    return Object.values(module).find(value => Array.isArray(value?.attractions))
  }))
  const attractions = specs.flatMap(spec => spec.attractions)
  const ride = attractions.find(a => a.id === mod.id)
  assert.equal(ride.capacity, LASER_CAPACITY)
  const extra = specs.flatMap(spec => spec.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery(), edgeDist = pathEdgeDist(paths)
  const mazes = planQueueMazes(attractions, paths, extra)
  const enclosures = planEnclosures({ attractions, extra, edgeDist, mazes, flows: new Map([[mod.id, mod.flow]]) })
  const maze = withEnclosureExits(mazes, enclosures).get(mod.id)
  assert.ok(maze.activeLanes >= 3)
  const enclosure = enclosures.get(mod.id)
  const geo = riderGeoOf(enclosure, maze)
  const obs = [...extra, ...mazeObstacles(maze), ...enclosureObstacles(enclosure)]
  const inst = mod.mount({ tier: 'mobile', player: { x: 0, z: 0 }, blocked: () => false, toon: { slot: () => new THREE.MeshBasicMaterial() } })
  for (const p of [inst.group.userData.exitHook, inst.group.userData.easterEgg]) assert.ok(walkable(p.x, p.z, 0.35, obs))
  inst.dispose()

  let t = 0
  const fleet = { ...pool, boats: 10, departedAt: -Infinity }
  const seat = laserSeat((now, slot, m) => laserPose(fleet, now, slot, m), fleet)
  const eye = new THREE.Vector3(), forward = new THREE.Vector3()
  const env = {
    moving: null, ground: (x, z) => floorAt(x, z) + 1.6,
    seat(pose, ctx) {
      if (!seat(t, eye, forward, ctx)) return false
      Object.assign(pose, { x: eye.x, y: eye.y, z: eye.z, yaw: Math.atan2(-forward.x, -forward.z) })
      return true
    },
  }
  const events = []
  const rider = createRider(geo, { rideS: LASER_RUN, onEvent: ev => events.push(ev) })
  rider.join({ ...geo.arch, y: env.ground(geo.arch.x, geo.arch.z) }, 0)
  for (const dt = 1 / 30; t < 180 && rider.stage !== 'idle'; t += dt) {
    if (rider.stage === 'queue' && rider.gap < 0.001) rider.admit(7)
    if (rider.stage === 'load') assert.ok(rider.seat(env))
    if (rider.stage === 'landed') assert.ok(rider.unseat(env))
    const before = { ...rider.pose }
    rider.step(dt, env)
    const after = rider.pose
    assert.ok(Math.hypot(after.x - before.x, after.z - before.z, after.y - before.y) < 0.5)
  }
  assert.deepEqual(events, ['enter-queue', 'gate-open', 'reach-load', 'seat', 'ride-start', 'ride-end', 'unseat', 'platform', 'exit-gate', 'released'])
  assert.ok(edgeDist(rider.pose.x, rider.pose.z) <= 0)
})
