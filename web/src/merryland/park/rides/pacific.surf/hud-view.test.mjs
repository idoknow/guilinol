// Wave 3 单测：view.ts 双档预算 / 光柱 / 三阶珍珠飞入 + hud.ts 无 DOM 安全兜底。
// 真实 surfRide 轨道（同 route.test.mjs 的假 ParkBuild 做法），桌面 / 移动两档各建一份 HaulView。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test as nodeTest } from 'node:test'

// 12-10 重做：V3 跑酷壳（拾珠 / 涡流 / 记分牌 / 明信片）已不挂，seat.ts 换了接口（无 dispatch.pose）；
// 本文件测的是不再引用的孤儿模块，整文件跳过，待总调度清理。
const test = (name, ...rest) => nodeTest.skip(name, rest.at(-1))

// 同 route.test.mjs：补无扩展名导入与裸 JSON（只影响本测试进程）。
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

const finite = (arr, label) => {
  for (let i = 0; i < arr.length; i++) assert.ok(Number.isFinite(arr[i]), `${label} 第 ${i} 个分量非有限值`)
}

test('view：真实轨道双档 1 DC、名字与面数硬闸（桌面 ≤ 2000 / 移动 ≤ 1000）', async () => {
  const THREE = await import('three')
  const { route } = await surf()
  const { layoutPearls, targetOf } = await import('./haul.ts')
  const { createToonSet } = await import('../../style/toon.ts')
  const { createHaulView } = await import('./view.ts')
  const pearls = layoutPearls(route)
  assert.equal(pearls.length, 18)
  for (const tier of ['desktop', 'mobile']) {
    const ctx = { toon: createToonSet(tier), tier }
    const view = createHaulView(ctx, route, pearls, targetOf(pearls.length))
    assert.ok(view.mesh instanceof THREE.Mesh, `${tier} 有网格`)
    assert.equal(view.mesh.name, 'pacific.surf-haul')
    assert.equal(view.mesh.visible, false, '建好先隐藏（0 DC）')
    const budget = tier === 'mobile' ? 1000 : 2000
    assert.ok(view.tri <= budget, `${tier} 三角 ${view.tri} ≤ ${budget}`)
    assert.ok(view.tri > 500, `${tier} 三角过少（${view.tri}），场景件没建全？`)
    console.log(tier, 'tri', view.tri)
    view.dispose()
  }
})

test('view：真实一班逐帧 update（扫珠 / FEVER / 水门）无报错无 NaN', async () => {
  const THREE = await import('three')
  const { route } = await surf()
  const { createHaul, layoutPearls, layoutRings, targetOf, worldOf } = await import('./haul.ts')
  const { U_SPLASH, U_END } = await import('./route.ts')
  const { WATER_Y } = await import('../../terrain.ts')
  const { createToonSet } = await import('../../style/toon.ts')
  const { createHaulView, plaqueMatrix } = await import('./view.ts')
  const pearls = layoutPearls(route)
  const tier = 'desktop'
  const view = createHaulView({ toon: createToonSet(tier), tier }, route, pearls, targetOf(pearls.length))
  const h = createHaul({ route, pearls, slot: 6, rings: layoutRings(route) })
  const PM = new THREE.Matrix4()
  const eye = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const dt = 1 / 30
  let t = 100
  let sprayed = false
  let fevered = false
  for (let u = U_SPLASH - 1; u <= U_END; u += dt * 1.02) {
    const next = pearls.find((p, i) => h.owner[i] < 0 && p.s > h.s - 2.7)
    const ax = next ? Math.max(-1, Math.min(1, (next.lat - h.helm.lat) * 3)) : 0
    h.step(dt, u, ax)
    if (h.feverT > 0) fevered = true
    if (h.spray() !== null) sprayed = true
    const s = Number.isFinite(h.s) ? h.s : route.s[0]
    const [ex, ez] = worldOf(route, s, 0)
    const [fx, fz] = worldOf(route, Math.min(route.s.at(-1), s + 8), 0)
    eye.set(ex, WATER_Y + 2.3, ez)
    dir.set(fx - ex, -0.4, fz - ez).normalize()
    plaqueMatrix(eye, dir, PM)
    view.update(h, PM, t)
    t += dt
  }
  assert.ok(h.total() > 0, '真实一班拾到了珠')
  assert.ok(sprayed, '够数开了水门')
  assert.ok(fevered, '跟珠走点燃了 FEVER')
  finite(view.mesh.geometry.attributes.position.array, 'position')
  finite(view.mesh.geometry.attributes.normal.array, 'normal')
  finite(view.mesh.geometry.attributes.color.array, 'color')
  view.hide()
  assert.equal(view.mesh.visible, false)
  view.dispose()
})

test('view：普通 / 金 / 秘宝珠飞入、FEVER 框闪金、达标恒亮、水门收放（受控 haul 桩）', async () => {
  const THREE = await import('three')
  const { route } = await surf()
  const { layoutPearls, targetOf, pearlRarity } = await import('./haul.ts')
  const { createToonSet } = await import('../../style/toon.ts')
  const { createHaulView, plaqueMatrix } = await import('./view.ts')
  const pearls = layoutPearls(route)
  const target = targetOf(pearls.length)
  assert.equal(pearlRarity(0, 18), 'normal')
  assert.equal(pearlRarity(2, 18), 'gold')
  assert.equal(pearlRarity(8, 18), 'relic')
  const tier = 'desktop'
  const view = createHaulView({ toon: createToonSet(tier), tier }, route, pearls, target)
  const g = view.mesh.geometry
  const G0 = g.attributes.position.array.length
  const PM = new THREE.Matrix4()
  plaqueMatrix(new THREE.Vector3(120, 8, 14), new THREE.Vector3(0, -0.2, 1).normalize(), PM)
  // 受控桩：view.update 只读 log / T / reached() / spray() / feverT
  const log = []
  let T = 10
  let feverT = 0
  let sprayK = null
  const stub = {
    log,
    get T() {
      return T
    },
    get feverT() {
      return feverT
    },
    reached: () => log.length >= target,
    spray: () => sprayK,
  }
  const snap = () => Float32Array.from(g.attributes.color.array)
  const differs = (a, b) => {
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6) return true
    return false
  }
  // 三阶珠同时在飞（k ≈ 0.44）：位置全部有限、且离开原珠位
  log.push({ i: 0, seat: 6, me: true, T: 9.8 }, { i: 2, seat: 6, me: true, T: 9.8 }, { i: 8, seat: 5, me: false, T: 9.8 })
  view.update(stub, PM, 10)
  finite(g.attributes.position.array, '飞入中 position')
  // FEVER：未达标时匾框随 t 闪炽金（两相位颜色不同），熄了回到黄铜
  feverT = 3
  view.update(stub, PM, 20) // floor(20*6)%2 = 0
  const brass = snap()
  view.update(stub, PM, 20.25) // floor(20.25*6)%2 = 1
  const hot = snap()
  assert.ok(differs(brass, hot), 'FEVER 匾框闪烁变金')
  feverT = 0
  view.update(stub, PM, 20.5)
  assert.ok(!differs(brass, snap()), 'FEVER 熄灭回黄铜')
  // 达标：整框恒亮暖金（不随 t 闪）
  for (let i = 0; i < target; i++) if (!log.some(p => p.i === i)) log.push({ i, seat: 6, me: true, T: 5 })
  view.update(stub, PM, 30)
  const litA = snap()
  view.update(stub, PM, 30.25)
  assert.ok(!differs(litA, snap()), '达标恒亮不闪')
  assert.ok(differs(brass, litA), '达标框色与黄铜不同')
  finite(g.attributes.position.array, '达标 position')
  // 水门：喷时 drawRange 放全量、停时收回；水珠位置有限
  const full = g.index ? g.index.count : g.attributes.position.count
  sprayK = 0.5
  view.update(stub, PM, 40)
  assert.equal(g.drawRange.count, full, '喷水放全量')
  finite(g.attributes.position.array, '喷水 position')
  sprayK = null
  view.update(stub, PM, 41)
  assert.ok(g.drawRange.count < full, '停喷收回 drawRange')
  assert.ok(g.drawRange.count > 0)
  assert.ok(G0 > 0)
  view.dispose()
})

test('hud：无 DOM 的 Node 环境全部方法安全静默不抛错', async () => {
  assert.equal(typeof document, 'undefined', '本测试跑在无 DOM 环境')
  const { createSurfHud } = await import('./hud.ts')
  const calls = []
  const cb = {
    onClaimDaily: () => calls.push('daily'),
    onSelectCraft: id => calls.push(`select:${id}`),
    onRentCraft: id => calls.push(`rent:${id}`),
    onBuyCraft: id => calls.push(`buy:${id}`),
    onToggleCharm: id => calls.push(`charm:${id}`),
    onDrawGacha: () => ({ ok: true, title: '珊瑚霞尾流', detail: 'SR · 已装配', isSSR: false }),
    onEquipRelic: (id, kind) => calls.push(`relic:${id}:${kind}`),
    onDownloadPostcard: () => calls.push('postcard'),
    onCloseShop: () => calls.push('closeShop'),
    onCloseResult: () => calls.push('closeResult'),
  }
  const hud = createSurfHud(cb)
  const state = {
    balance: 12,
    equippedCraft: 'reef',
    ownedCrafts: ['reef'],
    rentedCraft: null,
    activeCraft: { id: 'reef', name: '赤礁破浪号', tier: 'free', tag: '经典标配', rentCost: 0, buyCost: 0, scoreMult: 1, hullHex: 0xc83e26, deckHex: 0x7c4b2a, trimHex: 0xd4a24a, glowHex: 0xffa63a, wakeHex: 0xd8f5fa, firework: 'none' },
    armedCharms: ['magnet'],
    ownedRelics: ['trail-coral'],
    equippedTrail: 'trail-coral',
    equippedCrest: null,
    pityCount: 3,
    bestScore: 3800,
    bestCombo: 9,
    careerScore: 9000,
    ridesCount: 4,
    streak: 2,
    sStreak: 3,
    dailyClaimed: false,
  }
  const settlement = {
    grade: 'S',
    gradeTitle: '破浪宗师',
    score: 3800,
    prevBest: 3200,
    isNewRecord: true,
    percentile: 84.2,
    ticketsEarned: 5,
    achEarned: 4,
    newAchievements: ['merryland.surf.haul'],
    rank: '破浪船长',
    nextRank: '火山驯潮者',
    rankPct: 50,
    rankGap: 5000,
    streak: 3,
    streakPct: 0.5,
    balance: 17,
  }
  const ride = { riding: true, score: 1200, combo: 4, fever: true, boost: 66, boosting: false, dropPhase: 0.5, dropResult: null, flashText: '穿环加速', flashSeq: 3 }
  assert.doesNotThrow(() => {
    hud.updateRide(ride)
    hud.updateRide({ ...ride, riding: false, dropPhase: null, dropResult: 'perfect', flashText: null })
    hud.openShop(state)
    hud.openShop(state, 'gacha')
    hud.refreshShop(state)
    hud.closeShop()
    hud.showResult(settlement, { craftName: '赤礁破浪号', mine: 9, total: 14, pearlsN: 14, maxCombo: 9, ringsPassed: 3 })
    hud.closeResult()
    hud.setDockBadge(true, 12, '赤礁破浪号')
    hud.setDockBadge(false, 12, '赤礁破浪号')
    hud.dispose()
    hud.dispose()
  })
  assert.equal(hud.shopOpen, false)
  assert.equal(hud.resultOpen, false)
  assert.equal(calls.length, 0, '无 DOM 兜底不触发任何回调')
})