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

const { MLD_SITES } = await import('../../../contract.ts')
const { DREAM_SPEC } = await import('../../lands/dream/spec.ts')
const { groundHeight } = await import('../../terrain.ts')
const { frontToRoad } = await import('../../kits/legacy.ts')
const { castleSeat, CAPACITY, DURATION, tourDistance } = await import('./seat.ts')
const { default: mod } = await import('./index.ts')
const site = MLD_SITES.dreamCastle
const yaw = frontToRoad(site.x, site.z, site.rot, site.hd)
const model = new THREE.Matrix4().makeRotationY(yaw).setPosition(site.x, groundHeight(site.x, site.z), site.z)
const seat = castleSeat(model)

test('真实城门进出、绕喷泉、左梯上右梯下，30 位连续完成参观', () => {
  const a = DREAM_SPEC.attractions.find(a => a.id === mod.id)
  assert.equal(CAPACITY, a.capacity)
  assert.equal(a.kind, 'walkthrough')
  const eye = new THREE.Vector3(), dir = new THREE.Vector3()
  const formation = []
  for (let slot = 0; slot < CAPACITY; slot++) {
    let previous = null, left = false, right = false
    for (let i = 0; i <= DURATION * 20; i++) {
      const t = i / 20
      assert.ok(seat(t, eye, dir, { slot, stage: 'ride', rideT: t }))
      assert.ok(Math.abs(dir.length() - 1) < 1e-6)
      if (Math.abs(t - DURATION / 2) < 1e-6) {
        assert.ok(formation.every(other => eye.distanceTo(other) > 0.7))
        formation.push(eye.clone())
      }
      if (previous) assert.ok(eye.distanceTo(previous) < 0.2)
      const d = tourDistance(t, slot)
      if (slot > 0 && d > 0 && tourDistance(t, slot - 1) < tourDistance(DURATION, 0)) {
        assert.ok(Math.abs(tourDistance(t, slot - 1) - d - 1.65) < 1e-8)
      }
      if (i === 0 || i === DURATION * 20) {
        const [x, z] = i === 0 ? mod.flow.load : mod.flow.unload
        assert.ok(Math.hypot(eye.x - x, eye.z - z) < 0.001)
      }
      const x = eye.x - site.x, z = eye.z - site.z
      assert.ok(Math.hypot(x, z - 2.2) > 1.7)
      if (eye.y - model.elements[13] > 5.7) {
        if (x < -5) left = true
        if (x > 5) { assert.ok(left); right = true }
      }
      previous = eye.clone()
    }
    assert.ok(left && right)
    if (slot > 0) assert.ok(Math.abs(tourDistance(20, slot - 1) - tourDistance(20, slot) - 1.65) < 1e-8)
  }
})

test('立体书四章翻页与离园复位；双档高精预算护栏与视距隐藏', async () => {
  const { CASTLE_BUDGET } = await import('./contract.ts')
  for (const tier of ['desktop', 'mobile']) {
    const player = { x: 240.79, z: -39.70 }, extra = []
    const mat = new THREE.MeshBasicMaterial()
    const item = mod.mount({ tier, player, extra, toon: { slot: () => mat }, blocked: () => false })
    const b = item.group.userData.budget
    assert.ok(b && b.drawCalls > 1, `${tier} 应上报多层级高精预算`)
    assert.ok(b.drawCalls <= CASTLE_BUDGET[tier].maxDC + 1, `${tier} DC=${b.drawCalls} 超限`)
    assert.ok(b.triangles <= CASTLE_BUDGET[tier].maxTris, `${tier} tris=${b.triangles} 超限`)
    assert.ok(b.triangles >= 1500, `${tier} 高精雕塑三角形不应退回极简积木 (${b.triangles})`)
    // 牌坊立体书连续翻页四章 + 回到序章
    for (let i = 0; i < 4; i++) {
      assert.equal(item.interact(), true)
      assert.ok(item.takeToast(), '翻页应弹出章节提示')
    }
    assert.equal(item.group.userData.castle.getState().session.bookChapter, 0)
    // 离园复位
    item.interact()
    assert.equal(item.group.userData.castle.getState().session.bookChapter, 1)
    item.reset()
    assert.equal(item.group.userData.castle.getState().session.bookChapter, 0)
    // 视距裁剪：移动 55 m 远离城堡和立体书后，桌面可见、移动隐藏；移动 95 m 后双档全隐藏
    player.x += 55
    item.step(0.016, 1, 0)
    assert.equal(item.group.visible, tier === 'desktop')
    assert.equal(item.interact(), false)
    player.x += 45
    item.step(0.016, 2, 0)
    assert.equal(item.group.visible, false)
    assert.equal(item.group.userData.exitHook.kind, 'photo')
    item.dispose()
    assert.equal(extra.length, 0)
    mat.dispose()
  }
})

test('实际迷宫和单向出口分流，两件陈设落在无障碍路肩', async () => {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { planEnclosure, enclosureObstacles } = await import('../../dress/enclosure.ts')
  const { insideObstacle } = await import('../../../collision.ts')
  const specs = []
  for (const land of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const module = await import(`../../lands/${land}/spec.ts`)
    specs.push(Object.values(module).find(value => Array.isArray(value?.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const edgeDist = pathEdgeDist(paths)
  const mazes = planQueueMazes(attractions, paths, extra)
  const maze = mazes.get(mod.id)
  const enc = planEnclosure(attractions.find(a => a.id === mod.id), maze, { extra, mazes, attractions, edgeDist }, mod.flow)
  assert.deepEqual(enc.board.at(-1), mod.flow.load)
  assert.deepEqual(enc.exitPath[0], mod.flow.unload)
  assert.ok(edgeDist(...enc.exitPath.at(-1)) < 0)
  const obstacles = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...enclosureObstacles(enc)]
  const mat = new THREE.MeshBasicMaterial()
  const posts = []
  const item = mod.mount({ extra: posts, tier: 'desktop', toon: { slot: () => mat } })
  const [book, photo] = posts
  assert.ok(Math.hypot(book.x - maze.arch.x, book.z - maze.arch.z) < 3)
  const gate = enc.gates.find(g => g.kind === 'exit')
  assert.ok(Math.hypot(photo.x - gate.x, photo.z - gate.z) < 3.5)
  for (const post of posts) assert.equal(insideObstacle(post.x, post.z, post.r + 0.12, obstacles), null)
  item.dispose()
  mat.dispose()
})

test('V2-CAMFIX 视线提前看路：底层走向后廊拐角时不正对后墙（拐前已转向下一段）', () => {
  const local = castleSeat(new THREE.Matrix4())
  const eye = new THREE.Vector3(), dir = new THREE.Vector3()
  let near = 0
  for (let i = 0; i <= DURATION * 20; i++) {
    const t = i / 20
    assert.ok(local(t, eye, dir, { slot: 0, stage: 'ride', rideT: t }))
    // 底层两侧沿 x = ±2.2 / ±4.4 纵廊走到后廊 z = -0.55 拐角前 0.6 m 内
    if (eye.y > 3 || eye.z > 0.05 || eye.z < -0.5) continue
    near++
    assert.ok(dir.z > -0.8, `t=${t} 眼位 (${eye.x.toFixed(2)}, ${eye.z.toFixed(2)}) 正对后墙：dir.z=${dir.z.toFixed(3)}`)
  }
  assert.ok(near >= 10, `拐角前采样过少：${near}`)
})
