// 旋转木马 V1 插件：陈设落点（从真迷宫规划反推）、不挡动线、双档预算、八音盒彩蛋全流程。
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

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

/** 同 queue-maze.test：各片区静态障碍（去旧排队）+ 迷宫栏 / 牌坊。 */
async function world() {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const plans = planQueueMazes(attractions, paths, extra)
  for (const p of plans.values()) extra.push(...mazeObstacles(p))
  return { extra, paths, edgeDist: pathEdgeDist(paths), plan: plans.get('china.carousel') }
}

function ctxOf(w, tier, toon, at = [0, 0]) {
  const player = { x: at[0], z: at[1], walkTo() {}, stopWalk() {} }
  return { toon, tier, player, agents: [], paths: w.paths, extra: [...w.extra], blocked: () => false }
}

test('旋转木马：陈设落点贴真迷宫、不压路 / 站台 / 迷宫', async () => {
  const w = await world()
  const { planCarousel } = await import('./index.ts')
  const { mazeDist } = await import('./layout.ts')
  const L = planCarousel(w.extra, w.edgeDist)
  assert.ok(w.plan, '迷宫规划缺本项目')
  // 反推的迷宫长轴与规划同向，规划框落在反推框里（±1 m）
  const pu = w.plan.frame?.u ?? w.plan.u
  if (pu) assert.ok(Math.abs(pu[0] * L.maze.u[0] + pu[1] * L.maze.u[1]) > 0.99, `长轴不平行 ${pu} ${L.maze.u}`)
  assert.ok(L.maze.depth > 10 && L.maze.width > 4, `迷宫盒太小 ${L.maze.depth}×${L.maze.width}`)
  assert.ok(L.musicBox, '八音盒没落点')
  assert.ok(L.photo, '照片亭没落点')
  for (const [name, s, rMin] of [['八音盒', L.musicBox, 0.55], ['照片亭', L.photo, 0.9]]) {
    assert.ok(w.edgeDist(s.x, s.z) >= rMin, `${name} 压路`)
    assert.ok(mazeDist(L.maze, s.x, s.z) >= 0.55, `${name} 压迷宫`)
    assert.ok(Math.hypot(s.x - L.ride.c[0], s.z - L.ride.c[1]) > L.ride.r + 2, `${name} 压站台`)
  }
  assert.ok(Math.hypot(L.photo.x - L.ride.exit[0], L.photo.z - L.ride.exit[1]) <= 9.5, '照片亭离出口太远')
  assert.ok(L.lamps.length >= 2, '灯柱太少')
  assert.ok(L.hedge.length >= 1, '没有绿篱段')
})

test('旋转木马：新碰撞体不挡队首 → 上客口、出口闸 → 园路', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { insideObstacle } = await import('../../../collision.ts')
  const mod = (await import('./index.ts')).default
  const ctx = ctxOf(w, 'desktop', createToonSet('desktop'))
  const n0 = ctx.extra.length
  const inst = mod.mount(ctx)
  const own = ctx.extra.slice(n0)
  assert.ok(own.length > 10 && own.every(o => o.label === 'mod:china.carousel'))
  const { planCarousel } = await import('./index.ts')
  const L = planCarousel(w.extra, w.edgeDist)
  const walk = (a, b, r = 0.3) => {
    for (let i = 0; i <= 40; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / 40
      const z = a[1] + ((b[1] - a[1]) * i) / 40
      const hit = insideObstacle(x, z, r, own)
      // insideObstacle 也查静态表：只认本插件的碰撞体
      if (hit === 'mod:china.carousel') return [x, z]
    }
    return null
  }
  const ang = p => Math.atan2(p[0] - L.ride.c[0], p[1] - L.ride.c[1])
  const rim = (a, r) => [L.ride.c[0] + Math.sin(a) * r, L.ride.c[1] + Math.cos(a) * r]
  assert.equal(walk(L.ride.head, rim(ang(L.ride.head), L.ride.r - 0.3)), null, '队首 → 上客口被挡')
  assert.equal(walk(rim(ang(L.ride.exit), L.ride.r - 0.3), L.ride.exit), null, '下客 → 出口闸被挡')
  // 迷宫盒里没有本插件的碰撞体（柱 / 灯柱都在栏外）
  const { mazeDist } = await import('./layout.ts')
  for (const o of own) if (o.kind === 'circle') assert.ok(mazeDist(L.maze, o.x, o.z) > 0.1, `碰撞体压进迷宫 ${o.x},${o.z}`)
  inst.dispose()
  assert.equal(ctx.extra.length, n0, 'dispose 没清碰撞体')
})

test('旋转木马：双档 draw call 与三角形预算', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { triangleCount } = await import('../../../kit.ts')
  const mod = (await import('./index.ts')).default
  for (const [tier, dc, tri] of [['desktop', 2, 5000], ['mobile', 1, 2500]]) {
    const inst = mod.mount(ctxOf(w, tier, createToonSet(tier)))
    const meshes = []
    inst.group.traverse(o => o.isMesh && meshes.push(o))
    const t = triangleCount(inst.group)
    console.log(`# ${tier} dc=${meshes.length} tri=${t}`)
    assert.ok(meshes.length <= dc, `${tier} DC ${meshes.length} > ${dc}`)
    assert.ok(t <= tri, `${tier} △ ${t} > ${tri}`)
    assert.ok(t > tri * 0.25, `${tier} △ ${t} 太少，陈设没画出来`)
    inst.dispose()
  }
})

test('旋转木马：八音盒彩蛋（远处无提示、近处摇、转完三回出金马、隐藏距离）', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { planCarousel } = await import('./index.ts')
  const { MUSICBOX_SPIN_S, JASMINE_BEATS } = await import('./musicbox.ts')
  assert.equal(JASMINE_BEATS, 32)
  assert.ok(MUSICBOX_SPIN_S > 15 && MUSICBOX_SPIN_S < 30)
  const L = planCarousel(w.extra, w.edgeDist)
  const mod = (await import('./index.ts')).default
  const ctx = ctxOf(w, 'desktop', createToonSet('desktop'), [L.musicBox.x + 20, L.musicBox.z])
  const inst = mod.mount(ctx)
  assert.equal(inst.hud(), null, '远处不该有提示')
  assert.equal(inst.interact(), false)
  ctx.player.x = L.musicBox.x + Math.sin(L.musicBox.ry) * 1.3
  ctx.player.z = L.musicBox.z + Math.cos(L.musicBox.ry) * 1.3
  assert.deepEqual(inst.hud(), { prompt: '摇一摇 · 八音盒', act: '摇' })
  const pos = inst.group.children[0].geometry.attributes.position
  const before = pos.array.slice()
  let golden = null
  for (let round = 0; round < 3; round++) {
    assert.equal(inst.interact(), true)
    assert.match(inst.takeToast(), /八音盒/)
    assert.equal(inst.hud(), null, '转着时不再提示')
    for (let t = 0; t < MUSICBOX_SPIN_S + 0.5; t += 1 / 30) {
      inst.step(1 / 30, 0, 0)
      const m = inst.takeToast()
      if (m) golden = m
    }
  }
  assert.match(golden ?? '', /金马/)
  let moved = 0
  for (let i = 0; i < before.length; i++) if (Math.abs(before[i] - pos.array[i]) > 1e-4) moved++
  assert.ok(moved > 50, '转子没转')
  // 隐藏距离
  ctx.player.x += 200
  inst.step(1 / 30, 0, 0)
  assert.equal(inst.group.visible, false)
  ctx.blocked = () => true
  inst.dispose()
})
