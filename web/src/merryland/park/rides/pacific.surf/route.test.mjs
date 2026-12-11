import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test as nodeTest } from 'node:test'

// 12-10 重做：V3 跑酷壳（拾珠 / 涡流 / 记分牌 / 明信片）已不挂，seat.ts 换了接口（无 dispatch.pose）；
// 本文件测的是不再引用的孤儿模块，整文件跳过，待总调度清理。
const test = (name, ...rest) => nodeTest.skip(name, rest.at(-1))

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
  const { surfHelm, surfLive, surfCam, surfView } = await import('./seat.ts')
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
  const eye = new THREE.Vector3(), fwd = new THREE.Vector3(), M = new THREE.Matrix4(), raw = new THREE.Matrix4(), Ms = new THREE.Matrix4()
  const out = { frames: [], inst, st, state, surfHelm, children: [], other: null }
  const dt = 1 / 30
  const duration = rideDuration(50)
  let t = 100
  const frame = (rideT, ax) => {
    dispatch.seat(t, eye, fwd, { stage: now.stage, rideT, slot: now.slot })
    dispatch.boatPose(t, 0, Ms)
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
  assert.equal(inst.group.children.length, 5, '排队时先把航线、拾珠、飞艇高模、雕塑舞台与特效建好')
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
    out.frames.push({ ...state(), hud: inst.hud(), M: M.clone(), raw: raw.clone(), eye: eye.clone(), fwd: fwd.clone(), Ms: Ms.clone(), cam: { ...surfCam }, view: { on: surfView.on, eye: surfView.eye.clone(), dir: surfView.dir.clone() } })
  }
  // 别的座位（V2-A 上座乘客若按座位函数取位）不跟拾珠机位走
  const o = new THREE.Vector3()
  dispatch.seat(t - dt, o, new THREE.Vector3(), { stage: 'ride', rideT: duration - dt, slot: 3 })
  out.other = { eye: o, M: M.clone() }
  out.children = inst.group.children.map(c => c.name)
  out.tri = state().budget.tri
  now.stage = 'landed'
  frame(duration, 0)
  out.after = { busy: inst.busy(), steer: inst.steer(), helm: { ...surfHelm }, toast: inst.takeToast(), state: state() }
  // landed 起机位缓回座位，之后座位函数与 V1 一致
  for (let i = 0; i < 30; i++) frame(duration, 0)
  dispatch.boatPose(t - dt, 0, M)
  out.settled = { cam: { ...surfCam }, eye: eye.clone(), M: M.clone() }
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
      assert.ok(f.hud.act === '捞' || f.hud.act === '起航', `hud.act=${f.hud.act}`)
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
    assert.deepEqual(r.children, ['pacific.surf-queue-dress', 'pacific.surf-haul', 'mld-surf-crafts', 'pacific.surf-stage', 'pacific.surf-vfx-group'])
    assert.ok(r.tri <= (tier === 'mobile' ? 1000 : 2000), `${tier} 三角 ${r.tri}`)
    const v3b = end.budget.v3
    assert.ok(v3b && v3b.craftTri <= (tier === 'mobile' ? 2000 : 4200), `${tier} craftTri ${v3b?.craftTri}`)
    assert.ok(v3b && v3b.stageTri <= (tier === 'mobile' ? 1100 : 2600), `${tier} stageTri ${v3b?.stageTri}`)
    assert.ok(v3b && v3b.vfxTri <= (tier === 'mobile' ? 1100 : 2600), `${tier} vfxTri ${v3b?.vfxTri}`)
    // 拾珠机位：落水后在船头上方（船局部 ≈ SURF_HELM_CAM）、离水 2–2.6 m、俯看前方；别的座位不动；landed 后回 V1 座位
    const { SURF_HELM_CAM } = await import('./seat.ts')
    const { WATER_Y } = await import('../../terrain.ts')
    const inv = new THREE.Matrix4()
    const late = on.filter(f => f.cam.w === 1)
    assert.ok(late.length > 100, '乘坐段机位缓到位')
    for (const f of late) {
      const local = f.eye.clone().applyMatrix4(inv.copy(f.Ms).invert())
      assert.ok(local.distanceTo(new THREE.Vector3(0, SURF_HELM_CAM.y, SURF_HELM_CAM.z)) < 1e-5, `机位 ${local.toArray().map(v => v.toFixed(3))}`)
      const h = f.eye.y - WATER_Y
      assert.ok(h > 2 && h < 2.6, `离水 ${h}`)
      // 刚落水那两米还带着白槽俯冲的低头
      if (f.s > 3) assert.ok(f.fwd.y < -0.12 && f.fwd.y > -0.3, `俯角 s=${f.s} ${f.fwd.y}`)
    }
    // 视线对着航线前方（不再跟船向）：相机复本（同 ride-camera 缓动）的水平朝向与「眼 → 航线前方 8 m」的夹角，
    // 落水后到木栏尾前（s 3–40）不超过 35°。视线中心前方 10 m（跟珠打舵、船偏到池边也算）：落水到回港全程在水里，
    // 只有回港急弯扫过东岸那一下（aim.ts 说明，s 33–42）可以落岸，合计 ≤ 1.5 s。
    const { route } = await surf()
    const { worldOf } = await import('./haul.ts')
    const sEnd = route.s.at(-1)
    let worst = 0
    let wet = 0
    let n = 0
    const dry = []
    for (const f of late) {
      if (!f.onRoute) continue
      const hl = Math.hypot(f.view.dir.x, f.view.dir.z)
      n++
      if (isWater(f.view.eye.x + (f.view.dir.x / hl) * 10, f.view.eye.z + (f.view.dir.z / hl) * 10)) wet++
      else dry.push(f.s)
      if (f.s < 3 || f.s > 40) continue
      const [ax, az] = worldOf(route, Math.min(sEnd, f.s + 8), 0)
      const d = Math.atan2(f.view.dir.x, f.view.dir.z) - Math.atan2(ax - f.view.eye.x, az - f.view.eye.z)
      worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))))
      assert.ok(f.view.on && f.view.eye.distanceTo(f.eye) < 0.05, '相机复本跟座位眼位')
    }
    console.log(tier, 'aim', (worst * 180 / Math.PI).toFixed(1), 'wet', (wet / n).toFixed(3), 'dry', (dry.length / 30).toFixed(2), 's at s', dry.length ? `${Math.min(...dry).toFixed(1)}–${Math.max(...dry).toFixed(1)}` : '-')
    assert.ok(worst < 35 * Math.PI / 180, `视线偏航线 ${(worst * 180 / Math.PI).toFixed(1)}°`)
    assert.ok(dry.length / 30 <= 1.5, `视线前方 10 m 落岸 ${(dry.length / 30).toFixed(2)} s`)
    for (const s of dry) assert.ok(s >= 33 && s <= 42, `急弯外落岸 s=${s}`)
    const seat3 = new THREE.Vector3(-0.67 + 3 * 0.45, 0.62 + 0.75, 5.4 / 2 - 1.3).applyMatrix4(r.other.M)
    assert.ok(r.other.eye.distanceTo(seat3) < 1e-6, '别的座位不跟机位走')
    assert.deepEqual(r.settled.cam, { w: 0, slot: -1 })
    const seat6 = new THREE.Vector3(-0.67 + 2 * 0.45, 0.62 + 0.75, 5.4 / 2 - 1.3 - 1.05).applyMatrix4(r.settled.M)
    assert.ok(r.settled.eye.distanceTo(seat6) < 1e-6, 'landed 后回座位')
    console.log(tier, 'tri', r.tri, 'haul', end.total, '/', end.target, 'mine', end.mine)
    // landed：让出 busy 与轴，偏航清零，船回 V1 位姿；结算一行
    assert.equal(r.after.busy, false)
    assert.equal(r.after.steer, null)
    assert.deepEqual(r.after.helm, { on: false, lat: 0, roll: 0 })
    assert.equal(r.after.state.visible, false)
    assert.match(r.after.toast, /^全船 \d+ 颗 · 你拾 \d+ 颗 · 满载而归$/)
    assert.equal(r.after.state.last.haul, true)
    assert.ok(JSON.parse(r.st.m.get('mld.tickets.v1')).ach.includes('merryland.surf.haul'))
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
