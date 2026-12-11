// 海盗船（pirate.ship）集成单测（12-10 重做）：真实挂载 mod.mount，假主城人物走完 锁杠 → 摆 → 停稳 → 下船；举手过顶判定、结算、抓拍、预算。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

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

const {default: mod, RIDE_ID} = await import('./index.ts')
const {createToonSet} = await import('../../style/toon.ts')
const {PIRATE_CYCLE, pirateAngle, rideHeightK} = await import('../../life/ride-phase.ts')
const {shipSeat} = await import('./seat.ts')
const {default: flow} = await import('./flow.ts')
const {bigApexTimes} = await import('./gameplay.ts')

// 片区同口径登记座位（lands/pirate/rides.ts）
{
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const pose = (t, out) => out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -PIVY, 0))
  shipSeat(pose, plat, -(PIVY - 1.0), true, flow.load ?? null)
}

/** 假主城人物：命名骨架同 Mixamo/UE 口径，脚尖朝 −z（turn = π）。 */
function fakeFigure() {
  const b = (name, x, y, z, parent) => {
    const o = new THREE.Object3D()
    o.name = name
    o.position.set(x, y, z)
    parent.add(o)
    return o
  }
  const root = new THREE.Group()
  const pelvis = b('pelvis', 0, 0.95, 0, root)
  const spine = b('spine_01', 0, 0.22, 0, pelvis)
  b('head', 0, 0.48, 0, spine)
  for (const [s, sx] of [
    ['r', -1],
    ['l', 1],
  ]) {
    const ua = b(`upperarm_${s}`, sx * 0.19, 0.3, 0, spine)
    const la = b(`lowerarm_${s}`, sx * 0.27, 0, 0, ua)
    const h = b(`hand_${s}`, sx * 0.25, 0, 0, la)
    b(`middle_01_${s}`, sx * 0.09, 0, 0, h)
    const th = b(`thigh_${s}`, sx * 0.1, -0.05, 0, pelvis)
    const ca = b(`calf_${s}`, 0, -0.44, 0, th)
    const ft = b(`foot_${s}`, 0, -0.42, 0, ca)
    b(`ball_${s}`, 0, -0.06, -0.13, ft)
  }
  return {
    root,
    sits: 0,
    sit() {
      this.sits++
    },
    step() {},
  }
}

function makeCtx(tier, rideRef) {
  const fig = fakeFigure()
  const lent = {n: 0, back: 0}
  const player = {
    x: 72,
    z: -30,
    walkTo() {},
    stopWalk() {},
    lendFigure: () => (lent.n++, fig),
    reclaimFigure: () => void lent.back++,
    pose: () => ({x: player.x, y: 1.2, z: player.z}),
    camera: new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500),
  }
  return {
    ctx: {
      toon: createToonSet(tier),
      tier,
      player,
      agents: [],
      paths: null,
      extra: [],
      blocked: () => false,
      ride: () => rideRef.cur,
    },
    fig,
    lent,
  }
}

function withWindow(fn) {
  const w = new EventTarget()
  const got = []
  w.addEventListener('mld:ticket', e => (got.push(e.detail), e.preventDefault()))
  const had = 'window' in globalThis
  globalThis.window = w
  try {
    return fn(got)
  } finally {
    if (!had) delete globalThis.window
  }
}

/** 一整趟：t0 起锁杠 → 开船 → 停稳 → 下船。hands(t) 为 true 时保持举手（按 F 切）。 */
function rideOnce(inst, rideRef, t0, hands) {
  const C = PIRATE_CYCLE.cycle
  const out = {seatedFrames: 0, firstFrames: 0, maxHands: 0}
  const stageAt = c => (c < 1.2 ? 'seating' : c < 39.5 ? 'ride' : c < 41 ? 'landed' : c < 43 ? 'unseating' : 'exit')
  for (let i = 0; i <= Math.ceil(44 / (1 / 60)); i++) {
    const c = i / 60
    const t = t0 + c
    rideRef.cur = {id: RIDE_ID, stage: stageAt(c), slot: 0}
    const want = hands(t)
    if (rideRef.cur.stage === 'ride' && inst.group.userData.pirateState().handsUp !== want)
      assert.equal(inst.interact(), true)
    inst.step(1 / 60, t, 0)
    const s = inst.group.userData.pirateState()
    if (s.seated) out.seatedFrames++
    if (s.first) out.firstFrames++
  }
  rideRef.cur = {id: null, stage: 'idle', slot: 0}
  inst.step(1 / 60, t0 + C, 0)
  return out
}

test('海盗船整趟：借身体坐上凳、举手 7/7 过顶 → 好胆 +2 券、自动抓拍 1 张、还身体；桌面 / 移动都通', () => {
  withWindow(shots => {
    for (const tier of ['desktop', 'mobile']) {
      const rideRef = {cur: {id: null, stage: 'idle', slot: 0}}
      const {ctx, fig, lent} = makeCtx(tier, rideRef)
      const inst = mod.mount(ctx)
      assert.equal(mod.id, RIDE_ID)
      assert.ok(mod.flow?.npcWalk && typeof mod.flow.camera?.orbitYaw === 'function')
      for (let i = 0; i < 30; i++) inst.step(1 / 60, 5 + i / 60, i > 15 ? 0.9 : 0)
      assert.equal(inst.busy(), false)
      assert.equal(inst.hud(), null)
      const n0 = shots.length
      const r = rideOnce(inst, rideRef, 90, () => true)
      const s = inst.group.userData.pirateState()
      assert.ok(r.seatedFrames > 60 * 30, `${tier} 坐稳帧 ${r.seatedFrames}`)
      assert.ok(fig.sits > 0, '走了主城坐姿')
      assert.equal(lent.n, 1, '整趟只借一次身体')
      assert.equal(lent.back, 1, '下船后还身体')
      assert.equal(s.lastSettle.summary.apexes, 7)
      assert.equal(s.lastSettle.summary.dared, 7)
      assert.equal(s.lastSettle.summary.grade, 'brave')
      assert.equal(s.lastSettle.tickets, 2)
      assert.deepEqual(s.ticks, Array(7).fill('dared'))
      assert.equal(s.shots, 1, '一趟只抓拍一张')
      assert.equal(shots.length - n0, 1)
      const req = shots.at(-1)
      assert.equal(req.source, 'pirate.ship')
      assert.equal(req.title, '海盗船')
      assert.ok(req.frame && Number.isFinite(req.frame.eye?.x ?? req.frame.eye?.[0]), '抓拍带机位')
      assert.match(req.line, /双手离杠/)
      assert.equal(s.handsUp, false, '停稳后手放回压杠')
      // 第二趟全程扶杠：坐稳 0 券、不抓双手离杠
      const r2 = rideOnce(inst, rideRef, 180, () => false)
      const s2 = inst.group.userData.pirateState()
      assert.ok(r2.seatedFrames > 60 * 30)
      assert.equal(s2.lastSettle.summary.dared, 0)
      assert.equal(s2.lastSettle.summary.grade, 'held')
      assert.equal(s2.lastSettle.tickets, 0)
      assert.equal(s2.profile.rides, 2)
      inst.reset()
      inst.dispose()
    }
  })
})

test('岸上围观：不占 F、不出提示、不借身体；预算 mesh ≤ 4、桌面 ≤ 6500△；鹦鹉可起飞', () => {
  for (const tier of ['desktop', 'mobile']) {
    const rideRef = {cur: {id: null, stage: 'idle', slot: 0}}
    const {ctx, lent} = makeCtx(tier, rideRef)
    ctx.player.x = 82
    ctx.player.z = -12
    const inst = mod.mount(ctx)
    for (let i = 0; i < 45 * 20; i++) inst.step(1 / 20, 300 + i / 20, 0)
    assert.equal(inst.busy(), false)
    assert.equal(inst.interact?.() ?? false, false)
    assert.equal(lent.n, 0)
    const s = inst.group.userData.pirateState()
    assert.ok(s.budget.meshes <= 4, `${tier} mesh ${s.budget.meshes}`)
    if (tier === 'desktop') assert.ok(s.budget.tris <= 6500, `桌面 ${s.budget.tris}△`)
    assert.ok(Array.isArray(inst.keys?.() ?? []))
    inst.dispose()
  }
})

test('大顶点时刻表与插件节拍对齐：满幅段 7 个，全部在锁杠后、停船前', () => {
  const ts = bigApexTimes()
  assert.equal(ts.length, 7)
  assert.ok(ts[0] > 2 && ts.at(-1) < 39)
})
