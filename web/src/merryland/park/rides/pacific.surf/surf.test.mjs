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

const ID = 'pacific.surf'
const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

/** 静态世界：各片区障碍（去旧排队）+ 迷宫 + 本项目围合（按 ./flow.ts）。 */
let cached = null
async function world() {
  if (cached) return cached
  const { getPathQuery } = await import('../../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { planEnclosures, withEnclosureExits, enclosureObstacles } = await import('../../dress/enclosure.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const flow = (await import('./flow.ts')).default
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const base = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const edgeDist = pathEdgeDist(paths)
  const mazes0 = planQueueMazes(attractions, paths, base)
  const enc = planEnclosures({ edgeDist, extra: base, mazes: mazes0, attractions, flows: new Map([[ID, flow]]) })
  const mazes = withEnclosureExits(mazes0, enc)
  const extra = [...base, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  cached = { extra, paths, edgeDist, e: enc.get(ID), m: mazes.get(ID) }
  return cached
}

function ctxOf(w, tier, toon, at = [0, 0]) {
  const player = { x: at[0], z: at[1], walkTo() {}, stopWalk() {} }
  let busy = false
  return { toon, tier, player, agents: [], paths: w.paths, extra: [...w.extra], blocked: () => busy, setBusy: b => (busy = b) }
}

test('载客艇每班 16 个独立座位，模型与眼位同步，首尾停在码头', async () => {
  const THREE = await import('three')
  const { surfDispatch } = await import('./seat.ts')
  const { rideDuration } = await import('../../play/ride-flow.ts')
  const duration = rideDuration(50)
  const dispatch = surfDispatch((phase, boat, matrix) => {
    const a = phase * Math.PI / 30
    matrix.makeRotationY(a).setPosition(108.6 + 9 * Math.sin(a), 2, 16 + 9 * (1 - Math.cos(a)))
  })
  const eye = new THREE.Vector3(), fwd = new THREE.Vector3(), matrix = new THREE.Matrix4()
  for (const [stage, rideT] of [['seating', 0], ['ride', 0], ['ride', 10], ['landed', duration]]) {
    const t = 217 + rideT
    const positions = new Set()
    for (let slot = 0; slot < 16; slot++) {
      dispatch.seat(t, eye, fwd, { stage, rideT, slot })
      dispatch.boatPose(t, 0, matrix)
      const local = eye.clone().applyMatrix4(matrix.clone().invert())
      positions.add(local.toArray().map(n => n.toFixed(3)).join(','))
      assert.ok(Math.abs(local.x) < 0.91 && Math.abs(local.z) < 2 && Math.abs(local.y - 1.37) < 1e-6)
      assert.ok(Math.abs(fwd.length() - 1) < 1e-6)
    }
    assert.equal(positions.size, 16)
    assert.equal(Math.abs(matrix.elements[12] - 108.6) < 1e-6, rideT !== 10)
  }
})

test('实站台、排队与出口通道；浪板可点亮并复原，两档各一个合批网格', async () => {
  const w = await world()
  const flow = (await import('./flow.ts')).default
  const { createToonSet } = await import('../../style/toon.ts')
  const mod = (await import('./index.ts')).default
  const b = flow.stationBox
  for (const [x,z] of [flow.load, [108.6, 16]]) {
    assert.ok(Math.abs(x-b.x) <= b.hw && Math.abs(z-b.z) <= b.hd)
  }
  assert.ok(w.e.board.length >= 2 && w.e.exitPath.length >= 2)
  for (const tier of ['desktop', 'mobile']) {
    const ctx = ctxOf(w, tier, createToonSet(tier))
    const inst = mod.mount(ctx)
    const { x, z } = inst.group.userData.easterEgg
    ctx.player.x = x + 1.5
    ctx.player.z = z
    const [mesh] = inst.group.children
    const colors = mesh.geometry.attributes.color.array
    const before = colors.slice()
    assert.equal(inst.interact(), true)
    assert.notDeepEqual(colors, before)
    inst.step(1, 1, 0)
    assert.deepEqual(colors, before)
    const { insideObstacle, isWater } = await import('../../../collision.ts')
    assert.equal(insideObstacle(ctx.player.x, ctx.player.z, 0.25, ctx.extra), null)
    const hook = inst.group.userData.exitHook
    assert.equal(hook.kind, 'photo')
    assert.equal(isWater(hook.x, hook.z), false)
    assert.equal(insideObstacle(hook.x, hook.z, 0.36, w.extra), null)
    assert.deepEqual(w.e.board.at(-1), flow.load)
    assert.deepEqual(w.e.exitPath[0], flow.unload)
    const gate = w.e.gates.find(g => g.kind === 'exit')
    assert.ok((hook.x - gate.x) * Math.sin(gate.yaw) + (hook.z - gate.z) * Math.cos(gate.yaw) > 0)
    assert.equal(inst.group.children.length, 1)
    const triangles = mesh.geometry.attributes.position.count / 3
    assert.ok(triangles <= (tier === 'mobile' ? 1500 : 3000))
    console.log(tier, triangles, 'triangles')
    ctx.player.x = x + (tier === 'mobile' ? 41 : 71)
    inst.step(0.1, 2, 0)
    assert.equal(inst.group.visible, false)
    inst.dispose()
  }
})
