import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
register(
  'data:text/javascript,' +
    encodeURIComponent(`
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
}`),
)

const ID = 'pacific.surf'
/** 吞掉片区画布调用的假 ParkBuild（只要水道几何，不建网格）。 */
const sink = () => {
  const p = new Proxy(() => {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : p),
    apply: () => p,
  })
  return p
}
const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

/** 静态世界：各片区障碍（去旧排队）+ 迷宫 + 本项目围合（按 ./flow.ts）。 */
let cached = null
async function world() {
  if (cached) return cached
  const {getPathQuery} = await import('../../core/paths.ts')
  const {planQueueMazes, pathEdgeDist, mazeObstacles} = await import('../../dress/queue-maze.ts')
  const {planEnclosures, withEnclosureExits, enclosureObstacles} = await import('../../dress/enclosure.ts')
  const {legacyQueueId} = await import('../../dress/queue-signs.ts')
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
  const enc = planEnclosures({edgeDist, extra: base, mazes: mazes0, attractions, flows: new Map([[ID, flow]])})
  const mazes = withEnclosureExits(mazes0, enc)
  const extra = [
    ...base,
    ...[...mazes.values()].flatMap(mazeObstacles),
    ...[...enc.values()].flatMap(enclosureObstacles),
  ]
  cached = {extra, paths, edgeDist, e: enc.get(ID), m: mazes.get(ID)}
  return cached
}

function ctxOf(w, tier, toon, at = [0, 0]) {
  const player = {x: at[0], z: at[1], walkTo() {}, stopWalk() {}}
  let busy = false
  return {
    toon,
    tier,
    player,
    agents: [],
    paths: w.paths,
    extra: [...w.extra],
    blocked: () => busy,
    setBusy: b => (busy = b),
  }
}

test('时间轴：60 s 一圈、码头停 11 s、链条坡匀速、坡沿慢、俯冲 10 m/s 以上，首尾接回码头', async () => {
  const {surfRide} = await import('../../lands/pacific/boats.ts')
  const {SURF_T, SURF_CYCLE, SURF_DWELL, SURF_RIDE_S, surfPhase} = await import('./timing.ts')
  const sf = surfRide(sink(), true)
  const tl = sf.tl
  const len = sf.tr.len
  assert.equal(SURF_RIDE_S, SURF_CYCLE - SURF_DWELL)
  assert.ok(SURF_RIDE_S >= 45, `乘坐 ${SURF_RIDE_S} s 太短`)
  let prev = -Infinity
  let lastV = 0
  let maxV = 0
  for (let u = 0; u < SURF_CYCLE; u += 0.01) {
    const s = tl.s(u)
    const v = tl.v(u)
    assert.ok(s >= prev - 1e-6, `u=${u.toFixed(2)} 倒退`)
    assert.ok(v >= -1e-6, `u=${u.toFixed(2)} 速度为负`)
    if (u > 0) assert.ok(Math.abs(v - lastV) < 0.12, `u=${u.toFixed(2)} 速度跳变 ${(v - lastV).toFixed(3)}`)
    prev = s
    lastV = v
    maxV = Math.max(maxV, v)
  }
  // 码头停稳：首尾同一点、速度 0
  assert.ok(Math.abs(tl.s(0) - tl.s(SURF_T.out - 0.01)) < 1e-6)
  assert.ok(Math.abs(tl.s(SURF_CYCLE - 1e-4) - (tl.s(0) + len)) < 0.02)
  assert.ok(tl.v(5) < 1e-6)
  // 链条坡匀速、坡沿慢、俯冲快
  const vl = tl.v((SURF_T.lift + SURF_T.top) / 2)
  assert.ok(vl > 0.6 && vl < 2, `链条坡 ${vl.toFixed(2)} m/s`)
  assert.ok(Math.abs(tl.v(SURF_T.lift + 2) - vl) < 1e-6)
  // 坡顶不再加速（只减不增），坡沿慢到 0.6 m/s 以下
  for (let u = SURF_T.top; u <= SURF_T.brink; u += 0.05)
    assert.ok(tl.v(u) <= vl + 1e-3, `坡顶 u=${u.toFixed(2)} ${tl.v(u).toFixed(2)} m/s`)
  assert.ok(tl.v(SURF_T.brink) < 0.6)
  assert.ok(SURF_T.tip - SURF_T.top >= 6, '坡顶到俯冲至少 6 s')
  assert.ok(tl.splashV > 10 && maxV < 14, `落水 ${tl.splashV.toFixed(2)} m/s，最高 ${maxV.toFixed(2)}`)
  assert.equal(surfPhase(1), 'dock')
  assert.equal(surfPhase((SURF_T.brink + SURF_T.tip) / 2), 'brink')
  assert.equal(surfPhase(SURF_T.splash + 0.5), 'splash')
})

test('调度：16 座各自眼位，玩家 / NPC 只在码头停稳时上下，离港 49 s 后回港', async () => {
  const THREE = await import('three')
  const {surfDispatch, surfPlayerMoving, surfLive} = await import('./seat.ts')
  const {SURF_SEATS} = await import('./boat.ts')
  const {SURF_GAP, SURF_DWELL, SURF_RIDE_S, surfU} = await import('./timing.ts')
  const d = surfDispatch((t, boat, m) => {
    const u = surfU(t, boat)
    m.makeRotationY(0.3).setPosition(100 + u, 2, 10 + boat * 30)
  })
  assert.equal(surfLive.api, d)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const m = new THREE.Matrix4()
  const inv = new THREE.Matrix4()
  for (const [stage, t] of [
    ['seating', 3],
    ['ride', 30],
    ['landed', 61],
  ]) {
    const pos = new Set()
    surfLive.boat = 0
    for (let slot = 0; slot < SURF_SEATS; slot++) {
      assert.equal(d.seat(t, eye, fwd, {stage, rideT: 0, slot}), true)
      d.boatPose(t, 0, m)
      const local = eye.clone().applyMatrix4(inv.copy(m).invert())
      pos.add(
        local
          .toArray()
          .map(n => n.toFixed(3))
          .join(','),
      )
      assert.ok(
        Math.abs(local.x) < 0.8 && Math.abs(local.z) < 2 && local.y > 1 && local.y < 1.6,
        `座位 ${slot} ${local.toArray()}`,
      )
      assert.ok(Math.abs(fwd.length() - 1) < 1e-6 && fwd.z * Math.cos(0.3) + fwd.x * Math.sin(0.3) > 0.9)
    }
    assert.equal(pos.size, SURF_SEATS)
  }
  // 玩家：上座窗里能坐、窗外等；坐好后船开 = moving，回港 = 停稳
  surfLive.boat = -1
  surfLive.t = 2
  assert.equal(surfPlayerMoving('load'), false)
  assert.equal(surfLive.boat, 0)
  surfLive.t = 9.5
  surfLive.boat = -1
  assert.equal(surfPlayerMoving('load'), true)
  surfLive.boat = 0
  surfLive.t = 6
  assert.equal(surfPlayerMoving('seating'), false)
  surfLive.t = SURF_DWELL + 0.5
  assert.equal(surfPlayerMoving('ride'), true)
  surfLive.t = SURF_DWELL + SURF_RIDE_S + 0.5
  assert.equal(surfPlayerMoving('ride'), false)
  assert.equal(surfPlayerMoving('exit'), null)
  assert.equal(surfLive.boat, -1)
  // NPC：没船可上 = moving（在上座点等）；有船记住船号，离港前停着、离港后在开
  assert.equal(d.npcMoving(3, 9.6), true)
  assert.equal(d.npcMoving(4, SURF_GAP + 1), false)
  assert.equal(d.npcMoving(4, SURF_GAP + 5), false)
  assert.equal(d.npcMoving(4, SURF_GAP + SURF_DWELL + 1), true)
  assert.equal(d.npcMoving(4, SURF_GAP + SURF_DWELL + 3), true)
  assert.equal(d.departedAt(SURF_DWELL + 5, 0), SURF_DWELL)
})

test('实站台、排队与出口通道；插件两档挂水花、钩子，击水时 2 DC、平时 0', async () => {
  const w = await world()
  const flow = (await import('./flow.ts')).default
  const {createToonSet} = await import('../../style/toon.ts')
  const {rideMovingHook} = await import('../../play/ride-flow.ts')
  const {surfDispatch, surfLive} = await import('./seat.ts')
  const {surfRide, surfPose} = await import('../../lands/pacific/boats.ts')
  const {SURF_T, SURF_RIDE_S} = await import('./timing.ts')
  const mod = (await import('./index.ts')).default
  const b = flow.stationBox
  for (const [x, z] of [flow.load, [108.6, 16]]) {
    assert.ok(Math.abs(x - b.x) <= b.hw && Math.abs(z - b.z) <= b.hd)
  }
  assert.ok(w.e.board.length >= 2 && w.e.exitPath.length >= 2)
  assert.deepEqual(w.e.board.at(-1), flow.load)
  assert.deepEqual(w.e.exitPath[0], flow.unload)
  assert.equal(mod.flow.rideS, SURF_RIDE_S)
  assert.ok(mod.flow.autoUnseatS !== undefined && mod.flow.autoUnseatS <= 2)
  assert.equal(typeof mod.flow.playerMoving, 'function')
  const sf = surfRide(sink(), true)
  const d = surfDispatch((t, boat, out) => surfPose(sf, t, boat, out))
  const {MLD_SITES} = await import('../../../contract.ts')
  const pool = MLD_SITES.surfPool
  for (const tier of ['desktop', 'mobile']) {
    const ctx = ctxOf(w, tier, createToonSet(tier), [pool.x + 5, pool.z])
    const inst = mod.mount(ctx)
    inst.step(0.016, 3, 0)
    assert.equal(rideMovingHook.get('pacific.surf'), d.npcMoving)
    const splash = inst.group.getObjectByName('mld-surf-splash-root')
    assert.equal(splash.visible, false)
    inst.step(0.016, SURF_T.splash + 0.3, 0)
    assert.equal(splash.visible, true)
    const tris = splash.children.reduce(
      (n, c) =>
        n +
        ((c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3) *
          (c.isInstancedMesh ? c.count : 1),
      0,
    )
    assert.equal(splash.children.length, 2)
    assert.ok(tris <= (tier === 'mobile' ? 800 : 1500), `${tier} 水花 ${tris}△`)
    for (const c of splash.children) {
      const p = c.geometry.attributes.position.array
      for (let i = 0; i < p.length; i++) assert.ok(Number.isFinite(p[i]))
    }
    console.log(tier, 'splash', tris, 'triangles')
    inst.step(0.016, SURF_T.splash + 2.5, 0)
    assert.equal(splash.visible, false)
    ctx.player.x = pool.x + 200
    inst.step(0.016, SURF_T.splash + 20.3, 0)
    assert.equal(splash.visible, false)
    inst.dispose()
    assert.equal(rideMovingHook.has('pacific.surf'), false)
    assert.equal(surfLive.api, d)
  }
})
