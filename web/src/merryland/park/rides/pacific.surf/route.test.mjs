import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// 同 surf.test.mjs：补无扩展名导入与裸 JSON（只影响本测试进程）。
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

/** 真实水道：surfRide 只要轨道，不建模型——给它一个什么都吞的假 ParkBuild。 */
let real = null
async function surf() {
  if (real) return real
  const { surfRide, surfPose } = await import('../../lands/pacific/boats.ts')
  const sink = () => {
    const p = new Proxy(function () {}, {
      get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : p),
      apply: () => p,
    })
    return p
  }
  const sf = surfRide(sink(), true)
  const { surfDispatch } = await import('./seat.ts')
  const dispatch = surfDispatch((phase, boat, out) => surfPose(sf, phase, boat, out))
  const { buildRoute } = await import('./route.ts')
  real = { sf, dispatch, route: buildRoute((u, out) => dispatch.pose(u, 0, out)) }
  return real
}

test('航线：木栏段与片区导流槽对齐；满舵船舷、所有珠子都在水里', async () => {
  const { sf, route } = await surf()
  const { RAIL_S, RAIL_IN, TROUGH_S } = await import('./route.ts')
  const { HULL_HW, layoutPearls, steerSpan, targetOf, worldOf } = await import('./haul.ts')
  const { isWater } = await import('../../../collision.ts')
  const K = sf.tr.knots
  assert.ok(Math.abs(RAIL_S[0] - (K[12] - K[9])) < 0.1, `K12 ${K[12] - K[9]}`)
  assert.ok(Math.abs(RAIL_S[1] - (K[17] + 2 - K[9])) < 0.1, `K17+2 ${K[17] + 2 - K[9]}`)
  const [a, b] = steerSpan(route)
  assert.ok(a >= TROUGH_S && b < RAIL_S[1])
  let pool = 0
  for (let i = 0; i < route.s.length; i++) {
    const si = route.s[i]
    if (si >= RAIL_S[0] - 1) assert.ok(Math.max(route.capL[i], route.capR[i]) + HULL_HW < RAIL_IN, `木栏段 s=${si}`)
    else pool = Math.max(pool, route.capL[i], route.capR[i])
    for (const lat of [-(route.capL[i] + HULL_HW), route.capR[i] + HULL_HW]) {
      const [x, z] = worldOf(route, si, lat)
      assert.ok(isWater(x, z), `船舷出水 s=${si.toFixed(2)} lat=${lat.toFixed(2)}`)
    }
  }
  assert.ok(pool > 1, `击水池里能大幅偏航：${pool}`)
  const pearls = layoutPearls(route)
  assert.equal(pearls.length, 18)
  assert.equal(targetOf(pearls.length), 11)
  for (const p of pearls) assert.ok(isWater(...worldOf(route, p.s, p.lat)), `珠子上岸 s=${p.s}`)
  assert.ok(pearls.some(p => p.lat < -1.2) && pearls.some(p => p.lat > 1), '池里有要打舵才扫得到的')
})

function storage() {
  const m = new Map()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }
}

/** 照 runtime 的顺序跑一班：座位函数 → 轴（插件要了才给）→ 插件 step。返回探针轨迹。 */
async function ride(tier, pilot) {
  const THREE = await import('three')
  const { dispatch } = await surf()
  const { surfHelm, surfLive } = await import('./seat.ts')
  surfLive.current = dispatch
  const { createToonSet } = await import('../../style/toon.ts')
  const { rideDuration } = await import('../../play/ride-flow.ts')
  const mod = (await import('./index.ts')).default
  const st = storage()
  globalThis.localStorage = st
  const now = { id: null, stage: 'idle', slot: 0 }
  const ctx = { toon: createToonSet(tier), tier, player: { x: 0, z: 0, walkTo() {}, stopWalk() {} }, agents: [], extra: [], blocked: () => false, setBusy() {}, ride: () => now }
  ctx.paths = (await import('../../core/paths.ts')).getPathQuery()
  const inst = mod.mount(ctx)
  delete globalThis.localStorage
  const state = inst.group.userData.haulState
  const eye = new THREE.Vector3(), fwd = new THREE.Vector3(), M = new THREE.Matrix4(), raw = new THREE.Matrix4()
  const out = { frames: [], inst, st, state, surfHelm, children: [] }
  const dt = 1 / 30
  const duration = rideDuration(50)
  let t = 100
  const frame = (rideT, ax) => {
    dispatch.seat(t, eye, fwd, { stage: now.stage, rideT, slot: now.slot })
    if (inst.steer()) inst.axis(ax, 0)
    inst.step(dt, t, false)
    t += dt
  }
  frame(0, 0)
  assert.equal(inst.group.children.length, 1, '没排过队不建拾珠件')
  Object.assign(now, { id: 'pacific.surf', stage: 'queue', slot: 6 })
  frame(0, 0)
  assert.equal(inst.busy(), false)
  assert.equal(inst.steer(), null)
  assert.equal(inst.group.children.length, 2, '排队时先把航线与拾珠件建好')
  assert.equal(state().visible, false, '乘坐段前隐藏')
  now.stage = 'seating'
  frame(0, 0)
  assert.equal(state().visible, false)
  now.stage = 'ride'
  for (let rideT = 0; rideT < duration; rideT += dt) {
    const s = state()
    const ax = pilot(s)
    frame(rideT, ax)
    dispatch.boatPose(t - dt, 0, M)
    dispatch.pose(dispatch.phaseAt(t - dt), 0, raw)
    out.frames.push({ ...state(), hud: inst.hud(), M: M.clone(), raw: raw.clone() })
  }
  out.children = inst.group.children.map(c => c.name)
  out.tri = state().budget.tri
  now.stage = 'landed'
  frame(duration, 0)
  out.after = { busy: inst.busy(), steer: inst.steer(), helm: { ...surfHelm }, toast: inst.takeToast(), state: state() }
  inst.dispose()
  return out
}

const toward = s => {
  const p = s.next.find(q => q.s > s.s - 2.7)
  return p ? Math.max(-1, Math.min(1, (p.lat - s.lat) * 3)) : 0
}

test('乘坐段：要轴、偏航带着船走、扫珠计数；landed 让出轴并结算', async () => {
  const { HULL_HW } = await import('./haul.ts')
  const { isWater } = await import('../../../collision.ts')
  for (const tier of ['desktop', 'mobile']) {
    const r = await ride(tier, toward)
    const on = r.frames.filter(f => f.onRoute)
    assert.ok(on.length > 100)
    for (const f of r.frames) {
      assert.equal(f.hud.act, '捞')
      assert.equal(f.helm.on, true)
    }
    assert.ok(r.inst.hud() === null || r.inst.hud().act !== '捞', 'landed 后不再给捞')
    // 偏航真把船体（与座位）挪开；船舷始终在水里
    const moved = on.filter(f => Math.abs(f.lat) > 0.3)
    assert.ok(moved.length > 20, '池里打了舵')
    for (const f of moved) {
      const d = Math.hypot(f.M.elements[12] - f.raw.elements[12], f.M.elements[14] - f.raw.elements[14])
      assert.ok(Math.abs(d - Math.abs(f.lat)) < 0.02)
    }
    const THREE = await import('three')
    for (const f of on) for (const x of [-HULL_HW, HULL_HW]) {
      const p = new THREE.Vector3(x, 0, 0).applyMatrix4(f.M)
      assert.ok(isWater(p.x, p.z), `${tier} 船舷出水 s=${f.s} lat=${f.lat}`)
    }
    const end = r.frames.at(-1)
    assert.equal(end.n, 18)
    assert.ok(end.total >= end.target, `${tier} 跟珠走能够数：${end.total}/${end.target}`)
    assert.ok(end.mine >= end.mineGoal, `${tier} 自己能拾够：${end.mine}`)
    assert.ok(r.frames.some(f => f.spray !== null), '够数开水门')
    assert.deepEqual(r.children, ['pacific.surf-queue-dress', 'pacific.surf-haul'])
    assert.ok(r.tri <= (tier === 'mobile' ? 1000 : 2000), `${tier} 三角 ${r.tri}`)
    console.log(tier, 'tri', r.tri, 'haul', end.total, '/', end.target, 'mine', end.mine)
    // landed：让出 busy 与轴，偏航清零，船回 V1 位姿；结算一行
    assert.equal(r.after.busy, false)
    assert.equal(r.after.steer, null)
    assert.deepEqual(r.after.helm, { on: false, lat: 0, roll: 0 })
    assert.equal(r.after.state.visible, false)
    assert.match(r.after.toast, /^全船 \d+ 颗 · 你拾 \d+ 颗 · 满载而归$/)
    assert.equal(r.after.state.last.haul, true)
    assert.deepEqual(JSON.parse(r.st.m.get('mld.tickets.v1')).ach, ['merryland.surf.haul'])
  }
})

test('不打舵：只扫中道几颗，不够数，不给成就', async () => {
  const r = await ride('mobile', () => 0)
  const end = r.frames.at(-1)
  assert.ok(end.total < end.target, `${end.total}`)
  assert.ok(r.frames.every(f => Math.abs(f.lat) < 1e-9))
  assert.match(r.after.toast, /^全船 \d+ 颗 · 你拾 \d+ 颗 · 差 \d+ 颗开水门$/)
  assert.equal(r.st.m.get('mld.tickets.v1') ?? null, null)
})
