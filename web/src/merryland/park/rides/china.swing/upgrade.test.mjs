// 《云霄青花 · 疯狂秋千》旗舰升级全模块单测：
// 覆盖 gameplay（商业化/成长/空中目标/飞鞋凌空接取/保底祈福）、kin 玩家御风隔离、seat 电影环绕角、
// audio 无 window 静默、ui 无 document 静默、atlas/sculpture/vfx 预算红线与无损升级复原。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
import { createLocalLink } from '../../play/glol-link.ts'
import { createSwingAudio } from './audio.ts'
import {
  CHARM_DRAW_COST,
  CHARM_IDS,
  FIREWORK_COST,
  FRAME_UNLOCK_COST,
  GRADE_MIN,
  SKINS,
  SLIPPER_NOTE_TAU,
  SWING_PLAY_ACTS,
  SWING_PLAY_CYCLE_S,
  createSkyRide,
  createSwingProfile,
  generateSwingChart,
  swingRideBase,
} from './gameplay.ts'
import { SWING_CYCLE_S, swingState } from '../../lands/china/spec.ts'
import { chairMatrix, newSwingFrame, resetSwingPlayerCtrl, swingFrame, swingLayout, swingPlayerCtrl } from './kin.ts'
import { SWING_C } from './layout.ts'
import { SWING_PALETTE } from './palette.ts'
import { SWING_LOAD_CLOSE, SWING_LOAD_OPEN, swingChairOfSlot, swingOrbitYaw, swingSeat } from './seat.ts'
import { createSwingUi } from './ui.ts'
import flow from './flow.ts'

// 同 night-lamp.test.mjs：补全 kit.ts 依赖链里的无扩展名相对 import 与裸 JSON import（仅测试进程内，零改共享源码）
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
  if (url.startsWith('file:') && url.endsWith('.json')) {
    return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  }
  return next(url, ctx)
}`),
)

function memStorage() {
  const map = new Map()
  return {
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, String(v))
    },
    removeItem: k => {
      map.delete(k)
    },
  }
}

test('商业化档案：迎新券发放、四档皮肤租/买/装备、画框解锁、烟花消费、祈福签筒3连保底与满集返券', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  const prof = createSwingProfile(link, st)

  // 首次进场穷玩家自动领 20 迎新体验券
  assert.equal(prof.balance(), 20)
  assert.equal(prof.getMeta().welcomed, true)
  assert.equal(prof.effectiveSkin(), 'standard')

  // 租用青花流云翼（15 券）成功，剩 5 券
  const r1 = prof.rentSkin('cloud')
  assert.equal(r1.ok, true)
  assert.equal(prof.balance(), 5)
  assert.equal(prof.effectiveSkin(), 'cloud')

  // 余额不足时拒绝购买烟花与高阶皮肤，且绝不扣成负数
  const fwFail = prof.buyFirework()
  assert.equal(fwFail.ok, false)
  assert.equal(prof.balance(), 5)
  const buyFail = prof.buySkin('phoenix')
  assert.equal(buyFail.ok, false)
  assert.equal(prof.balance(), 5)

  // 发币测试全套消费闭环
  link.grantTickets(1000, 'test.topup')
  const buyOk = prof.buySkin('phoenix')
  assert.equal(buyOk.ok, true)
  assert.ok(prof.getMeta().ownedSkins.includes('phoenix'))
  assert.equal(prof.effectiveSkin(), 'phoenix')

  // 画框解锁（重复不重复扣币）
  const beforeFrame = prof.balance()
  assert.equal(prof.unlockFrame('nightgold').ok, true)
  assert.equal(prof.balance(), beforeFrame - FRAME_UNLOCK_COST)
  assert.equal(prof.unlockFrame('nightgold').ok, true)
  assert.equal(prof.balance(), beforeFrame - FRAME_UNLOCK_COST)

  // 烟花燃放扣 50 币
  const beforeFw = prof.balance()
  assert.equal(prof.buyFirework().ok, true)
  assert.equal(prof.balance(), beforeFw - FIREWORK_COST)
  assert.equal(prof.getMeta().fireworksLaunched, 1)

  // 祈福签筒：最多 12 抽内因 3 连保底必然集齐 4 枚藏品，集齐后再抽返 12 币福气回礼
  for (let i = 0; i < 12; i++) {
    const res = prof.drawCharm()
    assert.equal(res.ok, true)
    if (res.completeSet) break
  }
  assert.equal(prof.getMeta().charms.length, CHARM_IDS.length)
  const balFull = prof.balance()
  const afterFull = prof.drawCharm()
  assert.equal(afterFull.ok, true)
  assert.equal(afterFull.refund, 12)
  assert.equal(prof.balance(), balFull - CHARM_DRAW_COST + 12)

  // 飞鞋 3 次归还触发隐藏勋章与 30 币奖励
  prof.recordSlipperReturn()
  prof.recordSlipperReturn()
  const r3 = prof.recordSlipperReturn()
  assert.equal(r3.count, 3)
  assert.ok(r3.reward >= 30)
})

test('四幕谱面：确定性、三道分布、幕表与时钟同拍', () => {
  assert.equal(SWING_PLAY_CYCLE_S, SWING_CYCLE_S, 'gameplay 周期 = spec 周期')
  assert.equal(SWING_PLAY_ACTS[0].t0, SWING_LOAD_CLOSE, '起势从上客截止开始')
  for (let i = 1; i < SWING_PLAY_ACTS.length; i++) assert.equal(SWING_PLAY_ACTS[i].t0, SWING_PLAY_ACTS[i - 1].t1, '幕首尾相接')
  assert.ok(SWING_PLAY_ACTS.at(-1).t1 <= SWING_LOAD_OPEN, '收势在开闸前结束')
  // 在座（升冠起到降冠落）≥ 90 s：lift > 0 的连续段
  let ride = 0
  for (let k = 0; k < SWING_CYCLE_S * 100; k++) if (swingState(k / 100).lift > 0) ride += 0.01
  assert.ok(ride >= 90, `在座 ${ride.toFixed(2)} s < 90 s`)
  for (const seed of [1, 20261207, 777, 99991]) {
    const chart = generateSwingChart(seed)
    assert.deepEqual(chart, generateSwingChart(seed), '同种子同谱')
    assert.ok(chart.length >= 55 && chart.length <= 72, `音符数 ${chart.length}`)
    const slip = chart.filter(n => n.kind === 'golden_slipper')
    assert.equal(slip.length, 1)
    assert.equal(slip[0].tau, SLIPPER_NOTE_TAU)
    assert.equal(slip[0].lane, 1, '金履在外道')
    for (let i = 1; i < chart.length; i++) assert.ok(chart[i].tau - chart[i - 1].tau >= 0.74, `音符间隔 ${chart[i].tau - chart[i - 1].tau}`)
    for (const n of chart) assert.ok(n.tau >= 14 && n.tau <= 96 && SWING_PLAY_ACTS.some(a => n.tau >= a.t0 && n.tau < a.t1), `tau=${n.tau} 不在幕内`)
    const mid = chart.filter(n => n.lane === 0).length / chart.length
    assert.ok(mid >= 0.2 && mid <= 0.45, `中道占比 ${mid.toFixed(2)}：太高则松手也能拿高分`)
    for (const l of [-1, 1]) assert.ok(chart.some(n => n.lane === l && n.kind !== 'golden_slipper'), `${l} 道有音符`)
  }
})

/** 跑完整一趟：policy(t, ride) → axisX；catchSlipper 为真时金履到线前 0.3 s 按 F。 */
function playRide(seed, policy, catchSlipper) {
  const startT = SWING_CYCLE_S * 3 + SWING_LOAD_CLOSE
  const ride = createSkyRide({ slot: 0, skinId: 'standard', night: true, seed, startT, groundY: 152, chairPosAt: () => [6.2, 8.2, 0] })
  const base = swingRideBase(startT)
  assert.equal(base, SWING_CYCLE_S * 3)
  const buf = []
  const acts = []
  let missEv = 0
  for (let t = startT; t <= base + 102; t += 1 / 60) {
    const st = swingState(t)
    const ax = policy(t, ride, buf)
    if (catchSlipper && !ride.session.caughtSlipper && t >= base + SLIPPER_NOTE_TAU - 0.3) ride.triggerBoost(t)
    for (const e of ride.step(1 / 60, t, ax, 0, st.speed, st.tilt, ride.chairPos(t))) {
      if (e.type === 'act') acts.push(e.act)
      if (e.type === 'miss') missEv++
    }
  }
  return { ride, acts, missEv }
}

test('四幕判定：跟谱全中 SSS、松手只有 A；接金履、冲刺、结算奖券沿用 swing.ride 上限', () => {
  const follow = (t, ride, buf) => ride.upcoming(t, 3, buf)[0]?.lane ?? 0
  const good = playRide(20261207, follow, true)
  const s = good.ride.session
  assert.deepEqual(good.acts, [1, 2, 3, 4], '起势随上座开场，其后四幕依次报幕')
  assert.equal(s.judged, s.targets.length, '全部音符都判定')
  assert.equal(s.misses, 0)
  assert.equal(s.hits, s.targets.length, '跟谱 + 按 F 全中')
  assert.ok(s.perfects >= s.targets.length * 0.8, `妙 ${s.perfects}/${s.targets.length}`)
  assert.equal(s.caughtSlipper, true)
  assert.ok(s.photoTaken, '高潮抓拍')
  const sum = good.ride.summarize()
  assert.equal(sum.grade, 'SSS', `跟谱全中 ${sum.score} 分`)
  assert.equal(sum.hits, s.targets.length)
  assert.equal(sum.notes, s.targets.length)

  const idle = playRide(20261207, () => 0, false)
  const si = idle.ride.session
  assert.ok(si.misses > si.targets.length * 0.4, `松手应漏一半上下，实漏 ${si.misses}`)
  assert.equal(idle.missEv, si.misses)
  assert.equal(si.caughtSlipper, false, '不按 F 接不到金履')
  assert.ok(idle.ride.summarize().score < GRADE_MIN.S, '松手拿不到 S')

  // 冲刺：开局无能量按 F 不触发；攒够 0.5 后触发，持续 BOOST_DUR_S
  const r = createSkyRide({ slot: 0, skinId: 'standard', night: false, seed: 5, startT: SWING_CYCLE_S + 10, groundY: 0, chairPosAt: () => [6, 8, 0] })
  assert.equal(r.triggerBoost(SWING_CYCLE_S + 11), false)
  r.session.boostCharge = 0.6
  assert.equal(r.triggerBoost(SWING_CYCLE_S + 20), true)
  assert.ok(r.step(1 / 60, SWING_CYCLE_S + 20, 0, 0, 1, 0, [6, 8, 0]).some(e => e.type === 'boost'))
  assert.equal(r.triggerBoost(SWING_CYCLE_S + 20.5), false, '冲刺中不叠加')

  const st = memStorage()
  const link = createLocalLink(st)
  const prof = createSwingProfile(link, st)
  const done = prof.finishRide(sum)
  assert.ok(done.rewardTickets >= 40 && done.rewardTickets <= 80, `SSS 奖券 ${done.rewardTickets}`)
  assert.equal(prof.getMeta().caughtSlippers, 1)
  assert.equal(prof.getMeta().nightRides, 1)
})

test('kin.ts 玩家御风态隔离：未激活时逐位不变，激活后仅影响指定吊椅且 reset 完整归零', () => {
  const lay = swingLayout(true)
  const fr = swingFrame(30, newSwingFrame())
  const mBase = chairMatrix(fr, 3, lay, new THREE.Matrix4()).clone()
  const mOtherBase = chairMatrix(fr, 4, lay, new THREE.Matrix4()).clone()

  swingPlayerCtrl.chair = 3
  swingPlayerCtrl.flareBoost = 0.2
  swingPlayerCtrl.liftBoost = 0.35
  const mBoosted = chairMatrix(fr, 3, lay, new THREE.Matrix4()).clone()
  const mOtherAfter = chairMatrix(fr, 4, lay, new THREE.Matrix4()).clone()

  assert.notDeepEqual(mBoosted.elements, mBase.elements, '被控吊椅姿态应发生真实变化')
  assert.deepEqual(mOtherAfter.elements, mOtherBase.elements, '其余 47 把吊椅绝对不受污染')

  resetSwingPlayerCtrl()
  const mRestored = chairMatrix(fr, 3, lay, new THREE.Matrix4()).clone()
  assert.deepEqual(mRestored.elements, mBase.elements, 'reset 后必须逐位还原')
})

test('seat.ts 电影环绕角与 audio/ui 无 DOM 静默降级安全', () => {
  const lay = swingLayout(true)
  const origin = { x: SWING_C[0], y: 0, z: SWING_C[1] }
  const aGate = Math.atan2(flow.load[0] - origin.x, flow.load[1] - origin.z)
  swingSeat({ origin, lay, load: flow.load, aGate, aIn: aGate, fr: 10.1, pr: 7.9, plat: 0.6 })
  const ci = swingChairOfSlot(0, 30, 'ride')
  assert.ok(ci >= 0 && ci < 48)
  const yaw = swingOrbitYaw(0, 30)
  assert.ok(yaw !== null && Number.isFinite(yaw) && yaw >= -Math.PI && yaw <= Math.PI)

  const aud = createSwingAudio()
  aud.updateWind(0.8, 0.5, 5, true)
  aud.playAscend()
  aud.playCollect('ring', 4)
  aud.playBoost()
  aud.playFirework(1)
  aud.playShutter()
  aud.playPurchase(true)
  aud.dispose()

  const ui = createSwingUi({
    onRentSkin() {},
    onBuySkin() {},
    onEquipSkin() {},
    onLaunchFirework() {},
    onDrawCharm: () => ({ ok: false }),
    onSelectFrame() {},
    onCapturePhoto() {},
  })
  assert.equal(ui.open, false)
  ui.showModal('skins')
  ui.setRideHud({ riding: true, score: 120, combo: 3, charge01: 0.5, fever01: 0.2, feverActive: false, speedDeg: 32, balance: 20 })
  ui.dispose()
})

test('3D 精雕几何预算、粒子 ≤ 2 DC 与运行时升级器无损挂载/复原', async () => {
  const { buildColumnAndDeckGeo, buildRefinedChairGeo, buildRefinedCrownGeo, createSwingRuntimeUpgrade } = await import(
    './sculpture.ts'
  )
  const { createSwingVfx } = await import('./vfx.ts')

  for (const mobile of [false, true]) {
    const crown = buildRefinedCrownGeo(mobile)
    const chair = buildRefinedChairGeo(mobile)
    const col = buildColumnAndDeckGeo(mobile)
    const ct = crown.attributes.position.count / 3
    const cht = chair.attributes.position.count / 3
    const colt = col.attributes.position.count / 3
    assert.ok(ct > 100 && ct <= (mobile ? 2100 : 5400), `crown tri=${ct} mobile=${mobile}`)
    assert.ok(cht > 10 && cht <= (mobile ? 80 : 165), `chair tri=${cht} mobile=${mobile}`)
    assert.ok(colt > 50 && colt <= (mobile ? 1100 : 2800), `col tri=${colt} mobile=${mobile}`)
    for (const g of [crown, chair, col]) {
      assert.ok(g.getAttribute('position') && g.getAttribute('normal') && g.getAttribute('uv') && g.getAttribute('color'))
      assert.ok(g.getAttribute('aPart') && g.getAttribute('aPhase'))
      g.dispose()
    }
  }

  // 模拟真实园区场景树（含与内层 Mesh 同名的外层 crownRig Group，回归防回归！）
  const root = new THREE.Group()
  const crownRig = new THREE.Group()
  crownRig.name = 'mld-china-swing-crown'
  const crownInner = new THREE.Group()
  const rig = new THREE.Group()
  rig.name = 'mld-china-swing'
  const origCrownGeo = new THREE.BoxGeometry(1, 1, 1)
  const origCrownMat = new THREE.MeshBasicMaterial()
  const crownMesh = new THREE.Mesh(origCrownGeo, origCrownMat)
  crownMesh.name = 'mld-china-swing-crown'
  crownInner.add(crownMesh)
  crownRig.add(crownInner)
  const origChairGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5)
  const origChairMat = new THREE.MeshBasicMaterial()
  const chairs = new THREE.InstancedMesh(origChairGeo, origChairMat, 48)
  chairs.name = 'mld-china-swing-chairs'
  const c = new THREE.Color()
  for (let i = 0; i < 48; i++) chairs.setColorAt(i, c.setHex(SWING_PALETTE.chairGlazes[i % 6]))
  rig.add(chairs)
  const modGroup = new THREE.Group()
  root.add(crownRig, rig, modGroup)

  const up = createSwingRuntimeUpgrade({ mobile: false, originX: 0, originY: 0, originZ: 0 })
  assert.equal(up.tryAttach(modGroup), true)
  assert.notEqual(crownMesh.geometry, origCrownGeo)
  assert.notEqual(chairs.geometry, origChairGeo)
  assert.ok(rig.getObjectByName('mld-china-swing-vase'))

  up.update(10, 0.8, true, 0, 'phoenix')
  up.dispose()
  assert.equal(crownMesh.geometry, origCrownGeo, 'dispose 应完整还原伞冠原几何')
  assert.equal(crownMesh.material, origCrownMat, 'dispose 应完整还原伞冠原材质')
  assert.equal(chairs.geometry, origChairGeo, 'dispose 应完整还原吊椅原几何')
  assert.equal(chairs.material, origChairMat, 'dispose 应完整还原吊椅原材质')
  assert.equal(rig.getObjectByName('mld-china-swing-vase'), undefined, 'dispose 应移除宝瓶覆层')
  origCrownGeo.dispose()
  origCrownMat.dispose()
  origChairGeo.dispose()
  origChairMat.dispose()

  const vfx = createSwingVfx(false)
  assert.ok(vfx.group.children.length <= 2, 'VFX 严格 ≤ 2 DC')
  vfx.launchFirework(0, 0, 0)
  vfx.burstAt(0, 8, 0, 'ring')
  vfx.update({
    dt: 0.016,
    t: 1,
    night: 0.9,
    originX: 0,
    originY: 0,
    originZ: 0,
    swingSpeed: 1,
    riding: true,
    fever: true,
    boost01: 0.5,
    chairWorldPos: new THREE.Vector3(6, 8, 0),
    chairWorldDir: new THREE.Vector3(0, 0, -1),
    chairWorldRight: new THREE.Vector3(1, 0, 0),
    skin: 'phoenix',
    nearDistM: 5,
  })
  vfx.dispose()
  assert.ok(SKINS.nezha.buyCost > SKINS.phoenix.buyCost)
})
