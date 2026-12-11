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

import { DoubleSide, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { MLD_SITES } from '../../../contract.ts'
import flow from './flow.ts'
import { CAPACITY, pandaSeat, rampPoint, SEGMENTS } from './seat.ts'

const { default: mod } = await import('./index.ts')
const { frontToRoad } = await import('../../kits/legacy.ts')
const { groundHeight } = await import('../../terrain.ts')
const { rideHeightK } = await import('../../life/ride-phase.ts')
const site = MLD_SITES.blueCastle
const frame = { ...site, y: groundHeight(site.x, site.z), ky: rideHeightK('marcoPlaza'),
  ry: frontToRoad(site.x, site.z, site.rot, site.hd) }
const seat = pandaSeat(frame)
const eye = new Vector3(), fwd = new Vector3()
const read = (slot, rideT, stage = 'ride') => {
  seat(rideT, eye, fwd, { slot, rideT, stage })
  return eye.clone()
}

test('真实站台、左右闸口、整班从进门到离场连续，始末位置与流程一致', () => {
  assert.ok(Math.abs(Math.cos(frame.ry) - 1) < 1e-8, '城堡正面应朝 +z')
  assert.ok(Math.hypot(site.x - flow.stationBox.x, site.z - flow.stationBox.z) < 1e-4)
  for (let slot = 0; slot < CAPACITY; slot++) {
    let prev = read(slot, 0, 'seating')
    assert.ok(Math.hypot(prev.x - flow.load[0], prev.z - flow.load[1]) < 1e-6)
    for (let i = 1; i <= 36 * 30; i++) {
      const pos = read(slot, i / 30)
      assert.ok(pos.distanceTo(prev) < 0.14)
      assert.ok(fwd.length() > 0.99)
      prev = pos
    }
    assert.ok(prev.distanceTo(read(slot, 36, 'landed')) < 1e-6)
    assert.ok(Math.hypot(prev.x - flow.unload[0], prev.z - flow.unload[1]) < 1e-6)
  }
})

test('巡游中段十六个 slot 沿同一环线跟行，跨层时有净空', () => {
  assert.equal(CAPACITY, 16)
  let min = Infinity
  for (let t = 12; t <= 24; t += 0.1) {
    const visitors = Array.from({ length: CAPACITY }, (_, slot) => read(slot, t))
    for (let i = 0; i < CAPACITY; i++) {
      for (let j = 0; j < i; j++) min = Math.min(min, visitors[i].distanceTo(visitors[j]))
      assert.ok(visitors[i].distanceTo(visitors[(i + 1) % CAPACITY]) < 2)
    }
  }
  assert.ok(min > 0.75, '拐角和交错坡层的身体不可相交：' + min)
  for (let i = 0; i <= SEGMENTS / 2; i++) {
    const a = rampPoint(1, i), b = rampPoint(-1, i + SEGMENTS / 2)
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-8)
    assert.ok((b.y - a.y - 0.075) * frame.ky > 1.9)
  }
})

test('同批游客错时进门，登廊后仍按同一时钟保持各自的 slot', () => {
  const solo = pandaSeat(frame), group = pandaSeat(frame)
  for (let slot = 0; slot < CAPACITY; slot++) {
    const admitted = slot * 0.3
    group(admitted, eye, fwd, { stage: 'ride', rideT: 0, slot })
    solo(0, eye, fwd, { stage: 'ride', rideT: 0, slot })
    group(21, eye, fwd, { stage: 'ride', rideT: 21 - admitted, slot })
    const actual = eye.clone()
    solo(21, eye, fwd, { stage: 'ride', rideT: 21, slot })
    assert.ok(eye.distanceTo(actual) < 1e-6)
  }
})

test('两档单批次陈设、竹筒探头及出口照片钩子', t => {
  for (const tier of ['desktop', 'mobile']) {
    const mat = new MeshBasicMaterial()
    const player = { x: 0, z: 0 }
    let blocked = false
    const extra = []
    const inst = mod.mount({ player, tier, extra, blocked: () => blocked, toon: { slot: () => mat } })
    const group = inst.group
    const egg = group.userData.easterEgg
    Object.assign(player, egg)
    assert.equal(group.children.length, 2)
    assert.equal(group.userData.exitHook.kind, 'photo')
    assert.equal(group.children[0].userData.mldCamOcc, true)
    const p = group.children[0].geometry.attributes.position
    const rest = p.getY(p.count - 1)
    assert.ok(inst.hud())
    assert.ok(inst.interact())
    inst.step(0.5)
    assert.ok(p.getY(p.count - 1) > rest + 0.49)
    inst.step(2)
    assert.equal(p.getY(p.count - 1), rest)
    blocked = true
    assert.equal(inst.interact(), false)
    player.x = site.x + (tier === 'desktop' ? 71 : 41)
    player.z = site.z
    inst.step(0)
    assert.equal(group.visible, false)
    inst.reset()
    t.diagnostic(tier + ' 雕塑三角形 ' + p.count / 3 + ' / 预算 ' + JSON.stringify(group.userData.budget))
    inst.dispose()
    assert.equal(extra.length, 0)
    mat.dispose()
  }
})

test('出口与上客引道分离，照片位在闸外；围栏计入两档增量', async t => {
  const { planEnclosure } = await import('../../dress/enclosure.ts')
  const { buildEnclosures } = await import('../../dress/queue-dress.ts')
  const { planQueueMazes, pathEdgeDist } = await import('../../dress/queue-maze.ts')
  const { getPathQuery } = await import('../../core/paths.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { Bucket, Kit } = await import('../../../kit.ts')
  const specs = []
  for (const land of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const module = await import('../../lands/' + land + '/spec.ts')
    specs.push(Object.values(module).find(s => s?.attractions))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const attraction = attractions.find(a => a.id === mod.id)
  assert.equal(attraction.capacity, CAPACITY)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery(), edgeDist = pathEdgeDist(paths)
  const mazes = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosure(attraction, mazes.get(mod.id), { mazes, attractions, extra, edgeDist }, flow)
  assert.deepEqual(enc.board.at(-1), flow.load)
  assert.deepEqual(enc.exitPath[0], flow.unload)
  assert.ok(edgeDist(...enc.exitPath.at(-1)) < 0)
  const [start, finish] = [enc.board[0], enc.board.at(-1)]
  const dx = finish[0] - start[0], dz = finish[1] - start[1]
  for (const [x, z] of enc.exitPath) {
    assert.ok(((x - start[0]) * dz - (z - start[1]) * dx) / Math.hypot(dx, dz) > 0.8)
    assert.ok(x > MLD_SITES.pinkHouse.x + MLD_SITES.pinkHouse.hw + 1)
  }
  for (const tier of ['desktop', 'mobile']) {
    const bucket = new Bucket(), k = new Kit(bucket)
    const stub = { solid: { europe: k }, neon: k, sign: k, cloth: k, chase: k, extra: [], clear: [] }
    buildEnclosures(stub, new Map([[mod.id, enc]]), mazes, tier)
    const mat = new MeshBasicMaterial()
    const inst = mod.mount({ tier, extra: [], player: { x: 0, z: 0 }, blocked: () => false, toon: { slot: () => mat } })
    const gate = enc.gates.find(g => g.kind === 'exit')
    const hook = inst.group.userData.exitHook
    assert.ok((hook.x - gate.x) * Math.sin(gate.yaw) + (hook.z - gate.z) * Math.cos(gate.yaw) > 0.5)
    const rails = bucket.build()
    const total = (rails.attributes.position.count + inst.group.children[0].geometry.attributes.position.count) / 3
    t.diagnostic(tier + ' 含围栏雕塑合计 ' + total + '△')
    assert.ok(total <= (tier === 'desktop' ? 7600 : 4000))
    rails.dispose()
    inst.dispose()
    mat.dispose()
  }
})

test('走位与实绘坡面一致，游客头部有净空', () => {
  // 从人体中心轴向上下投射；模型用同一批次，包含两座坡、横桥与栏杆。
  const mat = new MeshBasicMaterial({ side: DoubleSide })
  const inst = mod.mount({ tier: 'desktop', extra: [], player: {x: site.x, z: site.z},
    blocked: () => false, toon: { slot: () => mat } })
  const mesh = inst.group.children[0]
  const ray = new Raycaster()
  const up = new Vector3(0, 1, 0)
  const down = new Vector3(0, -1, 0)
  const origin = new Vector3()
  for (let t = 0; t <= 36; t += 0.08) {
    const pos = read(0, t)
    const foot = pos.y - 1.6
    origin.set(pos.x, foot + 0.09, pos.z)
    if (foot > frame.y + 0.45 * frame.ky + 0.10) {
      ray.set(origin, down)
      ray.far = 0.13
      assert.ok(ray.intersectObject(mesh).length, '脚下无坡面 t=' + t)
    }
    ray.set(origin, up)
    ray.far = 1.66
    assert.equal(ray.intersectObject(mesh).length, 0, '头顶净空不足 t=' + t)
    for (const [dx, dz] of [[0.20, 0], [-0.20, 0], [0, 0.20], [0, -0.20]]) {
      origin.set(pos.x + dx, foot + 0.35, pos.z + dz)
      ray.set(origin, up)
      ray.far = 1.4
      assert.equal(ray.intersectObject(mesh).length, 0, '身体擦碰坡道或护栏 t=' + t)
    }
  }
  inst.dispose()
  mat.dispose()
})
