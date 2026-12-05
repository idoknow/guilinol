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

import { MeshBasicMaterial, Vector3 } from 'three'
import flow from './flow.ts'
import { castleSeat, chair, columns, facadeYaw, hall, rows, stageZ } from './seat.ts'
import { MLD_SITES } from '../../../contract.ts'
import { WEST_SPEC } from '../../lands/west/spec.ts'
const { default: mod } = await import('./index.ts')
const { faceRoad } = await import('../../kits/legacy.ts')

test('压缩后的城堡、闸后站点与八排观众席对齐', () => {
  const site = MLD_SITES.magicCastle
  const a = WEST_SPEC.attractions.find(a => a.id === mod.id)
  assert.equal(rows * columns, a.capacity)
  assert.equal(facadeYaw, faceRoad(site.x, site.z, site.r + 4))
  assert.ok(Math.hypot(site.x - flow.stationBox.x, site.z - flow.stationBox.z) < 3.3)
  assert.ok(Math.hypot(site.x - flow.load[0], site.z - flow.load[1]) < site.r)
  assert.ok(Math.hypot(flow.unload[0] - flow.load[0], flow.unload[1] - flow.load[1]) > 4)
  assert.ok(flow.exit[1] > flow.unload[1])
  const seen = new Set()
  const stage = new Vector3(hall.x + Math.sin(hall.yaw) * stageZ, 2.05, hall.z + Math.cos(hall.yaw) * stageZ)
  for (let slot = 0; slot < a.capacity; slot++) {
    const eye = new Vector3(), forward = new Vector3()
    assert.ok(mod.flow.seat(0, eye, forward, { stage: 'ride', slot, rideT: 15 }))
    const c = chair(Math.floor(slot / columns), slot % columns)
    assert.ok(Math.abs(eye.y - c.y - 0.82) < 1e-6)
    assert.ok(Math.hypot(eye.x - site.x, eye.z - site.z) < site.r)
    assert.ok(forward.dot(stage.clone().sub(eye).normalize()) > 0.99999)
    seen.add(eye.toArray().join(','))
  }
  assert.equal(seen.size, 40)
  assert.equal(mod.flow.seat, castleSeat)
})

test('两档礼帽、舞台悬球、取件点、距离裁剪及释放', () => {
  for (const tier of ['mobile', 'desktop']) {
    const mat = new MeshBasicMaterial(), player = { x: 195.5, z: 96 }, extra = []
    let blocked = true
    const m = mod.mount({ tier, player, extra, blocked: () => blocked, toon: { slot: () => mat } })
    assert.equal(m.group.children.length, 1)
    const pos = m.group.children[0].geometry.attributes.position
    assert.ok(pos.count / 3 <= 1500)
    assert.equal(m.group.userData.exitHook.kind, 'photo')
    const rest = pos.array.slice()
    assert.equal(m.interact(), false)
    blocked = false
    assert.ok(m.hud() && m.interact())
    m.step(1.5, 1.5)
    assert.ok(pos.getY(pos.count - 1) - rest.at(-2) > 0.54)
    m.reset()
    assert.deepEqual(pos.array, rest)
    player.z += 50
    m.step(0, 0)
    assert.equal(m.group.visible, tier === 'desktop')
    player.z += 21
    m.step(0, 0)
    assert.equal(m.group.visible, false)
    m.dispose()
    assert.equal(extra.length, 0)
    mat.dispose()
  }
})

test('各排经洞口进场，散场回到洞口后才交给下客通道', () => {
  for (let slot = 0; slot < rows * columns; slot++) {
    const eye = new Vector3(), forward = new Vector3(), previous = new Vector3()
    castleSeat(0, previous, forward, { stage: 'seating', slot, rideT: 0 })
    const mouth = previous.clone()
    for (let i = 0; i <= 400; i++) {
      castleSeat(i / 10, eye, forward, { stage: 'ride', slot, rideT: i / 10 })
      assert.ok(eye.distanceTo(previous) < 0.29)
      previous.copy(eye)
    }
    assert.ok(eye.distanceTo(mouth) < 1e-6)
    castleSeat(41, eye, forward, { stage: 'landed', slot, rideT: 40 })
    assert.ok(eye.distanceTo(previous) < 1e-6)
  }
})

test('实地图上道具让开入队互动范围，照片架位于出口闸外', async () => {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { planQueueMazes, mazeObstacles, pathEdgeDist } = await import('../../dress/queue-maze.ts')
  const { planEnclosures, enclosureObstacles } = await import('../../dress/enclosure.ts')
  const { walkable } = await import('../../../collision.ts')
  const lands = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = await Promise.all(lands.map(async land =>
    Object.values(await import(`../../lands/${land}/spec.ts`)).find(s => s?.attractions)))
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery(), edgeDist = pathEdgeDist(paths)
  const mazes = planQueueMazes(attractions, paths, extra)
  const e = planEnclosures({ attractions, extra, mazes, edgeDist, flows: new Map([[mod.id, flow]]) }).get(mod.id)
  assert.deepEqual(e.load, flow.load)
  assert.deepEqual(e.unload, flow.unload)
  const obstacles = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...enclosureObstacles(e)]
  const own = [], mat = new MeshBasicMaterial()
  const m = mod.mount({ tier: 'mobile', extra: own, toon: { slot: () => mat } })
  for (const o of own) assert.ok(walkable(o.x, o.z, o.r, obstacles))
  const [egg, photo] = own
  assert.ok(Math.hypot(egg.x - e.arch[0], egg.z - e.arch[1]) > 3.5 + 1.65)
  const gate = e.gates.find(g => g.kind === 'exit')
  assert.ok((photo.x - gate.x) * Math.sin(gate.yaw) + (photo.z - gate.z) * Math.cos(gate.yaw) > 1)
  for (const [x, z] of e.exitPath) assert.ok(Math.hypot(photo.x - x, photo.z - z) > 1)
  m.dispose()
  mat.dispose()
})
