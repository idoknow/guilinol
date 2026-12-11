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

/** world() + 框架围合（只开本项目 flow，同 enclosure.test 口径）：迷宫出口闸换成围合出口闸，围栏 / 闸并进碰撞表。 */
async function worldWithFlow() {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { planEnclosures, withEnclosureExits, enclosureObstacles } = await import('../../dress/enclosure.ts')
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const edgeDist = pathEdgeDist(paths)
  const mazes0 = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosures({ edgeDist, extra: [...extra], mazes: mazes0, attractions, flows: new Map([['china.carousel', {}]]) })
  for (const p of withEnclosureExits(mazes0, enc).values()) extra.push(...mazeObstacles(p))
  const e = enc.get('china.carousel')
  extra.push(...enclosureObstacles(e))
  return { extra, paths, edgeDist, enc: e }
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
  for (const [tier, maxMeshes, maxVisMeshes, tri] of [['desktop', 4, 3, 7200], ['mobile', 1, 1, 2500]]) {
    const inst = mod.mount(ctxOf(w, tier, createToonSet(tier)))
    const meshes = []
    const pts = []
    inst.group.traverse(o => {
      if (o.isMesh) meshes.push(o)
      if (o.isPoints) pts.push(o)
    })
    const visMeshes = meshes.filter(m => m.visible)
    const t = triangleCount(inst.group)
    console.log(`# ${tier} meshes=${meshes.length}(vis=${visMeshes.length}) pts=${pts.length} tri=${t}`)
    assert.ok(meshes.length <= maxMeshes, `${tier} meshes ${meshes.length} > ${maxMeshes}`)
    assert.ok(visMeshes.length <= maxVisMeshes, `${tier} visible meshes ${visMeshes.length} > ${maxVisMeshes}`)
    assert.equal(pts.length, 1, `${tier} 应有 1 组 0△ GPU 粒子剧场`)
    assert.ok(t <= tri, `${tier} △ ${t} > ${tri}`)
    assert.ok(t > 1200, `${tier} △ ${t} 太少，陈设没画出来`)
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

test('旋转木马：开框架围合后照片亭贴出口闸、陈设不压上客路 / 出口通道 / 围栏', async () => {
  const w = await worldWithFlow()
  const e = w.enc
  assert.ok(e, '围合没建')
  const { planCarousel } = await import('./index.ts')
  const L = planCarousel(w.extra, w.edgeDist)
  const exitGate = e.gates.find(g => g.kind === 'exit')
  const loadGate = e.gates.find(g => g.kind === 'load')
  assert.ok(L.gates.exit && L.gates.load, '没从碰撞表读到围合的闸')
  assert.ok(Math.hypot(L.gates.exit[0] - exitGate.x, L.gates.exit[1] - exitGate.z) < 0.05, '出口闸位置读错')
  assert.ok(Math.hypot(L.gates.load[0] - loadGate.x, L.gates.load[1] - loadGate.z) < 0.05, '上客闸位置读错')
  // 照片亭（V2 出口钩子）贴真实出口闸：出闸就看见
  const dPhoto = Math.hypot(L.photo.x - exitGate.x, L.photo.z - exitGate.z)
  assert.ok(dPhoto >= 3 && dPhoto <= 7, `照片亭离出口闸 ${dPhoto.toFixed(2)} m`)

  const { createToonSet } = await import('../../style/toon.ts')
  const { insideObstacle } = await import('../../../collision.ts')
  const mod = (await import('./index.ts')).default
  const ctx = ctxOf(w, 'desktop', createToonSet('desktop'))
  const n0 = ctx.extra.length
  const inst = mod.mount(ctx)
  const own = ctx.extra.slice(n0)
  assert.equal(inst.group.userData.exitHook?.kind, 'photo')
  // 上客路（队首闸 → 上客闸 → 上座点）、出口通道（下客点 → 出口闸 → 园路）0.45 m 半宽内没有本插件碰撞体
  for (const [name, pts] of [['上客路', e.board], ['出口通道', e.exitPath]]) {
    for (let i = 1; i < pts.length; i++) {
      for (let k = 0; k <= 40; k++) {
        const x = pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / 40
        const z = pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / 40
        assert.notEqual(insideObstacle(x, z, 0.45, own), 'mod:china.carousel', `${name}被挡 ${x.toFixed(2)},${z.toFixed(2)}`)
      }
    }
  }
  // 陈设不和围栏 / 闸打架（离 flow 栏 ≥ 0.1–0.15 m；insideObstacle 先查静态表，只认 flow 标签）
  const FLOW = 'flow:china.carousel'
  const fence = w.extra.filter(o => o.label === FLOW)
  assert.ok(fence.length > 10, '围栏碰撞太少')
  for (const o of own) {
    if (o.kind === 'circle') {
      assert.notEqual(insideObstacle(o.x, o.z, o.r + 0.15, fence), FLOW, `陈设压围栏 ${o.x.toFixed(2)},${o.z.toFixed(2)}`)
      continue
    }
    // 盒（绿篱段 / 照片亭）：沿长轴取点（rot 口径同 wallBox：u = (cos, −sin)）
    for (let k = -4; k <= 4; k++) {
      const x = o.x + Math.cos(o.rot) * o.hw * (k / 4)
      const z = o.z - Math.sin(o.rot) * o.hw * (k / 4)
      assert.notEqual(insideObstacle(x, z, o.hd + 0.1, fence), FLOW, `陈设压围栏 ${x.toFixed(2)},${z.toFixed(2)}`)
    }
  }
  inst.dispose()
})

test('旋转木马：座位表按 capacity 分座（先马、外圈优先），同班不叠人、站位不压马、都在盘面上', async () => {
  const { carouselSeatSpots } = await import('../../lands/china/rides.ts')
  const spec = await import('../../lands/china/spec.ts')
  const land = Object.values(spec).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
  const cap = land.attractions.find(a => a.id === 'china.carousel').capacity
  // 与 lands/china/rides.ts carousel() 的 rings 同值
  for (const [tier, rings] of [['desktop', [[3.3, 6], [4.75, 8], [6.15, 10]]], ['mobile', [[5.6, 10]]]]) {
    const s = carouselSeatSpots(rings, tier === 'desktop')
    assert.ok(s.length >= cap, `${tier} 只有 ${s.length} 个位 < capacity ${cap}`)
    const nH = rings.reduce((a, [, n]) => a + n, 0)
    assert.ok(s.slice(0, nH).every(x => x.horse) && s.slice(nH).every(x => !x.horse), `${tier} 前 ${nH} 位应全是马`)
    assert.equal(new Set(s.slice(0, nH).map(x => x.i)).size, nH, `${tier} 马位有重复`)
    assert.equal(s[0].r, Math.max(...rings.map(r => r[0])), `${tier} 首座不在外圈`)
    const horses = s.slice(0, nH)
    // 眼位（转盘局部 xz）：马上 = 半径 +0.15、鞍心后 0.28（同 registerSeat）；站位 = 原地
    const eye = x => {
      const r = x.r + (x.horse ? 0.15 : 0)
      const b = x.horse ? 0.28 : 0
      return [Math.sin(x.a) * r - b * Math.cos(x.a), Math.cos(x.a) * r + b * Math.sin(x.a)]
    }
    const pts = s.slice(0, cap).map(eye)
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1])
        assert.ok(d >= 0.55, `${tier} 位 ${i} / ${j} 叠人 ${d.toFixed(2)} m`)
      }
    }
    for (const x of s.slice(nH, cap)) {
      const [px, pz] = eye(x)
      const rr = Math.hypot(px, pz)
      assert.ok(rr >= 2.4 && rr <= 7.0 - 0.4, `${tier} 站位出盘面 r ${rr.toFixed(2)}`)
      // 马身 = 马心沿前进方向 −0.75…+0.95 m 线段、半宽 0.2；站位离马身 ≥ 0.3 m
      for (const h of horses) {
        const cx = Math.sin(h.a) * h.r
        const cz = Math.cos(h.a) * h.r
        const fx = Math.cos(h.a)
        const fz = -Math.sin(h.a)
        const u = Math.max(-0.75, Math.min(0.95, (px - cx) * fx + (pz - cz) * fz))
        const d = Math.hypot(px - cx - fx * u, pz - cz - fz * u) - 0.2
        assert.ok(d >= 0.3, `${tier} 站位压马 ${d.toFixed(2)} m`)
      }
    }
  }
})

test('旋转木马 V2：上座点在汉白玉圆台面上（loadY = 台面 0.45、在台上围栏环内），站台上等马不「飞」上台', async () => {
  const { MLD_SITES } = await import('../../../contract.ts')
  const { default: flow } = await import('./flow.ts')
  const s = MLD_SITES.carousel
  assert.ok(flow.load, 'flow.load 未配置（缺省推导在台下 r 12.5）')
  assert.equal(flow.loadY, 0.45, 'loadY 应等于 lands/china/rides.ts carousel DECK 0.45')
  const r = Math.hypot(flow.load[0] - s.x, flow.load[1] - s.z)
  // 台沿 RIM = r − 0.05，台上围栏环 RIM − 0.2；上座点要在环内（闸口内）、又不压马（马在 r ≤ 7.6）
  assert.ok(r <= s.r - 0.25 && r >= 8.6, `上座点离圆心 ${r.toFixed(2)} m，应在台面围栏环内 [8.6, ${(s.r - 0.25).toFixed(2)}]`)
})

test('旋转木马 100×：马背接管 busy/keys（F 换姿势 / P 拍票根）、不再占 W/S，landed 立即归还离座，留影画坊可 F 交互', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { planCarousel } = await import('./index.ts')
  const mod = (await import('./index.ts')).default
  const L = planCarousel(w.extra, w.edgeDist)
  let stage = 'idle'
  const ctx = {
    ...ctxOf(w, 'desktop', createToonSet('desktop'), [L.photo.x, L.photo.z]),
    ride: () => ({ id: stage === 'idle' ? null : 'china.carousel', stage, slot: 0 }),
  }
  const inst = mod.mount(ctx)
  // 留影画坊 F 提示与交互
  assert.match(inst.hud()?.prompt ?? '', /御马典藏阁/)
  assert.equal(inst.interact(), true)
  // 进入乘坐 ride 段：接管 busy / keys，F 轮换姿势；摘星 / W/S 策马已下线（不占输入轴、不叠提示带）
  stage = 'ride'
  inst.step(1 / 30, 40, 0.8)
  assert.equal(inst.busy(), true, 'ride 段应接管 busy')
  assert.equal(inst.steer, undefined, '马背不再占 W/S 输入轴')
  const keys = (inst.keys() ?? []).map(k => `${k.k} ${k.label}`)
  assert.ok(keys.includes('F 换姿势') && keys.includes('P 拍票根'), `ride 段底栏应写 F 换姿势 / P 拍票根：${keys.join(' / ')}`)
  assert.equal(inst.hud(), null, '马背只留姿势签条 + 底栏键位，不叠提示带')
  inst.step(1 / 30, 40.5, 0.8)
  assert.equal(inst.interact(), true, 'ride 段 F 应被换姿势接住')
  // 切到 landed：立即释放 busy / keys，确保不挡玩家按 F 离座
  stage = 'landed'
  inst.step(1 / 30, 88, 0.8)
  assert.equal(inst.busy(), false, 'landed 必须释放 busy 以便 F 离座')
  assert.equal(inst.keys(), null, 'landed 必须恢复底栏键提示')
  let settleToast = ''
  for (let i = 0; i < 6; i++) {
    const t = inst.takeToast()
    if (typeof t === 'string' && t.includes('奖券')) settleToast = t
  }
  assert.match(settleToast, /奖券/, '离座结算应发放奖券并提示')
  inst.dispose()
})
