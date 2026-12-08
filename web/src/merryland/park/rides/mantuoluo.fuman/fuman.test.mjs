import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
import { MLD_SITES, localToWorld } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { enclosureObstacles, planEnclosures } from '../../dress/enclosure.ts'
import flow from './flow.ts'
import { CAPACITY, HALL_YAW, floorY, tourSeat } from './seat.ts'
import { groundHeight } from '../../terrain.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { MANTUOLUO_SPEC } from '../../lands/mantuoluo/spec.ts'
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

const sight = MANTUOLUO_SPEC.attractions.find(a => a.id === 'mantuoluo.fuman')
const site = MLD_SITES.fumanyuntian
const duration = rideDuration(sight.cycleS)
function pose(slot, rideT, stage = 'ride') {
  const p = new THREE.Vector3(), f = new THREE.Vector3()
  assert.ok(tourSeat(0, p, f, { slot, rideT, stage }))
  assert.ok(f.length() > 0.1)
  return p
}
test('压缩站台与门洞同源，整团经过首层、两架楼梯和平座', () => {
  assert.equal(CAPACITY, sight.capacity)
  assert.equal(flow.stationBox.x, site.x)
  assert.ok(Math.abs(flow.stationBox.z - site.z) < 0.001)
  for (const [lx, door] of [[0, flow.load], [-2.84, flow.unload]]) {
    const p = localToWorld(site.x, site.z, HALL_YAW, lx, 4.32)
    assert.ok(Math.hypot(p.x - door[0], p.z - door[1]) < 0.001)
  }
  let prev
  const high = Array(CAPACITY).fill(-Infinity)
  for (let t = 0; t <= duration; t += 0.1) {
    const batch = Array.from({ length: CAPACITY }, (_, slot) => pose(slot, t))
    batch.forEach((p, i) => {
      high[i] = Math.max(high[i], p.y)
      if (prev) assert.ok(p.distanceTo(prev[i]) < 0.25, '步速不连续')
      for (let j = 0; j < i; j++) assert.ok(p.distanceTo(batch[j]) > 0.75, '同批位姿重叠')
    })
    prev = batch
  }
  for (let i = 0; i < CAPACITY; i++) {
    assert.ok(high[i] - pose(i, 0).y > 4.8)
    assert.ok(pose(i, 0, 'seating').equals(pose(i, 0)))
    assert.ok(pose(i, 0, 'landed').equals(pose(i, duration)))
    for (const t of [0, duration]) {
      const p = pose(i, t)
      const local = localToWorld(0, 0, -HALL_YAW, p.x - site.x, p.z - site.z)
      const foot = groundHeight(site.x, site.z) + floorY(local.x, local.z) * rideHeightK(sight.site)
      assert.ok(Math.abs(p.y - foot - 1.6) < 0.001)
    }
  }
})

test('实际围合旁的窗屏、出口印案、朱印复位与双档网格预算', async t => {
  const { default: mod } = await import('./index.ts')
  assert.equal(mod.flow.seat, tourSeat)
  const lands = await Promise.all('gate china west dream pirate pacific europe mantuoluo'.split(' ').map(async land =>
    Object.values(await import('../../lands/' + land + '/spec.ts')).find(v => v?.attractions)))
  const attractions = lands.flatMap(l => l.attractions)
  const paths = getPathQuery()
  const extra = lands.flatMap(l => l.obstacles).filter(o => !legacyQueueId(o.label))
  const mazes = planQueueMazes(attractions, paths, extra)
  const enclosure = planEnclosures({ attractions, extra, mazes, edgeDist: pathEdgeDist(paths), flows: new Map([[mod.id, flow]]) }).get(mod.id)
  assert.ok(enclosure)
  const asLocal = ([x, z]) => localToWorld(0, 0, -HALL_YAW, x - site.x, z - site.z)
  const [board, exit] = [enclosure.board, enclosure.exitPath].map(line => line.map(asLocal))
  assert.ok(board[0].z > 6.2 && Math.abs(board.at(-1).x) < 0.01)
  assert.ok(exit[0].x < -2 && exit.at(-1).x < exit[0].x)
  for (const [lx, point] of [[0, flow.load], [-2.84, flow.unload]]) {
    const surface = groundHeight(site.x, site.z) + floorY(lx, 4.32) * rideHeightK(sight.site)
    assert.ok(Math.abs(surface - groundHeight(...point)) < 0.05)
  }
  extra.push(...[...mazes.values()].flatMap(mazeObstacles), ...enclosureObstacles(enclosure))
  const n = extra.length
  const mat = new THREE.MeshBasicMaterial()
  for (const tier of ['desktop', 'mobile']) {
    const player = { x: 0, z: 0 }
    const inst = mod.mount({ paths, extra, tier, player, blocked: () => false, toon: { slot: () => mat } })
    assert.equal(extra.length, n + 2, '排队口与出口各有一件陈设')
    const hook = inst.group.userData.exitHook
    assert.equal(hook.kind, 'photo')
    Object.assign(player, { x: hook.x + Math.sin(hook.yaw), z: hook.z + Math.cos(hook.yaw) })
    assert.ok(inst.hud())
    assert.equal(inst.group.children.length, 1)
    const geo = inst.group.children[0].geometry
    const { Bucket, Kit } = await import('../../../kit.ts')
    const { buildEnclosures } = await import('../../dress/queue-dress.ts')
    const bucket = new Bucket(), k = new Kit(bucket)
    buildEnclosures({ solid: { mantuoluo: k }, neon: k, sign: k, cloth: k, chase: k, clear: [], extra: [] },
      new Map([[mod.id, enclosure]]), mazes, tier)
    const rails = bucket.build()
    const fenceTri = rails.attributes.position.count / 3
    const dressTri = geo.attributes.position.count / 3
    t.diagnostic(tier + ' 围栏 ' + fenceTri + ' △，窗屏与印案 ' + dressTri + ' △')
    assert.ok(dressTri + fenceTri <= (tier === 'desktop' ? 3000 : 1500))
    rails.dispose()
    const colors = geo.attributes.color.array.slice()
    assert.ok(inst.interact())
    assert.notDeepEqual(geo.attributes.color.array, colors)
    inst.step(6, 6, 0)
    assert.deepEqual(geo.attributes.color.array, colors)
    player.x += 100
    inst.step(0.1, 6.1, 0)
    assert.equal(inst.group.visible, false)
    inst.dispose()
    assert.equal(extra.length, n)
  }
  mat.dispose()
})
