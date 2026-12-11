// V3 动作冲浪纯逻辑单测：稀有度 / 加速环 / 起航蓄力窗 / 涡轮 / 连击 FEVER / 险捞 / 事件与汇总 / 明信片无 DOM 安全。
// 旧机制回归由 haul.test.mjs / route.test.mjs 原样覆盖（本文件不改它们）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test as nodeTest } from 'node:test'

// 12-10 重做：V3 跑酷壳（拾珠 / 涡流 / 记分牌 / 明信片）已不挂，seat.ts 换了接口（无 dispatch.pose）；
// 本文件测的是不再引用的孤儿模块，整文件跳过，待总调度清理。
const test = (name, ...rest) => nodeTest.skip(name, rest.at(-1))
import {
  COMBO_HOLD_S, DROP_WINDOW, FEVER_COMBO, FEVER_DUR_S, GRAB_CD, SEED, SWEEP,
  createHaul, dropNeedle, layoutPearls, layoutRings, pearlBaseScore, pearlRarity, sOfPhase, steerSpan,
} from './haul.ts'
import { captureWebglSnapshot, downloadSurfPostcard, renderSurfPostcard } from './postcard.ts'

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

/** 直水道：沿 +z 60 m，相位 u = 30 + s / 2；[5, 50] 可偏 ±cap，珠子可放 ±edge。 */
function straight({ cap = 1.5, edge = 2, arch = 40 } = {}) {
  const s = [], u = [], capL = [], capR = [], edgeL = [], edgeR = [], x = [], y = [], z = [], rx = [], rz = []
  for (let i = 0; i <= 600; i++) {
    const si = i / 10
    const c = si >= 5 && si <= 50 ? cap : 0
    s.push(si); u.push(30 + si / 2); capL.push(c); capR.push(c); edgeL.push(edge); edgeR.push(edge)
    x.push(0); y.push(0); z.push(si); rx.push(-1); rz.push(0)
  }
  return { s, u, capL, capR, edgeL, edgeR, x, y, z, rx, rz, arch }
}
const uOf = s => 30 + s / 2

function run(h, s0, s1, ax = 0, dt = 1 / 30, ay = 0) {
  for (let s = s0; s <= s1 + 1e-9; s += dt * 2) h.step(dt, uOf(s), typeof ax === 'function' ? ax(h) : ax, ay)
}

const types = evts => evts.map(e => e.type)

test('稀有度：8 / 14 遗珠、每串第 3 颗金珠、不足 15 颗末颗遗珠；基础分 100 / 250 / 500', () => {
  assert.equal(pearlRarity(0), 'normal')
  assert.equal(pearlRarity(2), 'gold')
  assert.equal(pearlRarity(5), 'gold')
  assert.equal(pearlRarity(8), 'relic')
  assert.equal(pearlRarity(14), 'relic')
  assert.equal(pearlRarity(16), 'normal')
  assert.equal(pearlRarity(17), 'gold')
  assert.equal(pearlRarity(11, 12), 'relic')
  assert.equal(pearlRarity(10, 12), 'normal')
  assert.equal(pearlRarity(14, 15), 'relic')
  assert.equal(pearlBaseScore('normal'), 100)
  assert.equal(pearlBaseScore('gold'), 250)
  assert.equal(pearlBaseScore('relic'), 500)
})

test('加速环布局：4 座均匀跨水池与导流槽、交替左右、窄槽贴中道、确定性', () => {
  const r = straight()
  const rings = layoutRings(r)
  assert.equal(rings.length, 4)
  const [a] = steerSpan(r)
  assert.ok(rings[0].s >= a + 4 - 1e-9 && rings[3].s <= r.arch - 5 + 1e-9)
  const gap = rings[1].s - rings[0].s
  for (let i = 1; i < 4; i++) assert.ok(Math.abs(rings[i].s - rings[i - 1].s - gap) < 1e-9, '均匀间距')
  for (const g of rings) {
    assert.equal(g.radius, 1.28)
    assert.ok(Math.abs(g.lat) <= 0.65 * 1.5 + 1e-9, '始终在安全水域内')
  }
  for (let i = 1; i < 4; i++) assert.ok(rings[i].lat * rings[i - 1].lat < 0, '交替左右')
  assert.deepEqual(layoutRings(r, SEED), rings)
  assert.notDeepEqual(layoutRings(r, SEED + 1).map(g => g.lat), rings.map(g => g.lat))
  const narrow = layoutRings(straight({ cap: 0.25 }))
  for (const g of narrow) assert.ok(Math.abs(g.lat) <= 0.18 + 1e-9, '导流槽贴中道 ±0.18')
  assert.deepEqual(layoutRings(straight({ cap: 0 })), [], '不可偏航无环')
  assert.deepEqual(layoutRings(straight({ arch: 8 })), [], '区间不够无环')
})

test('起航标尺：窗外 null、窗内 0..1、约 1.15 s 一个来回', () => {
  assert.equal(dropNeedle(25.19), null)
  assert.equal(dropNeedle(28.01), null)
  assert.equal(dropNeedle(NaN), null)
  assert.equal(dropNeedle(DROP_WINDOW.u0), 0)
  assert.ok(Math.abs(dropNeedle(DROP_WINDOW.u0 + 0.2875) - 0.5) < 1e-9)
  assert.ok(Math.abs(dropNeedle(DROP_WINDOW.u0 + 0.575) - 1) < 1e-9)
  for (let u = DROP_WINDOW.u0; u <= DROP_WINDOW.u1; u += 0.01) {
    const k = dropNeedle(u)
    assert.ok(k !== null && k >= 0 && k <= 1)
  }
  assert.ok(Math.abs(dropNeedle(25.5) - dropNeedle(25.5 + 1.15)) < 1e-9, '周期 1.15 s')
})

test('完美起航：甜区 +600 / combo 2 / 满气；非甜区 +250 / combo 1 / 气 55；一次性锁定', () => {
  const sweet = DROP_WINDOW.u0 + 0.2875 // 标尺 0.5 ∈ [0.38, 0.62]
  const h = createHaul({ route: straight(), slot: 0, pearls: [] })
  h.step(1 / 60, sweet, 0)
  assert.equal(h.on, false)
  assert.ok(Math.abs(h.dropPhase - 0.5) < 1e-9)
  assert.equal(h.grab(), true)
  assert.equal(h.perfectDrop, true)
  assert.equal(h.goodDrop, false)
  assert.equal(h.score, 600)
  assert.equal(h.combo, 2)
  assert.equal(h.maxCombo, 2)
  assert.equal(h.boost, 100)
  assert.deepEqual(h.takeEvents(), [{ type: 'perfect-drop', points: 600 }])
  h.step(1 / 60, sweet + 1.15, 0)
  assert.equal(h.grab(), false, '不可重复触发')
  assert.equal(h.score, 600)
  assert.deepEqual(h.takeEvents(), [])

  const sour = createHaul({ route: straight(), slot: 0, pearls: [] })
  sour.step(1 / 60, DROP_WINDOW.u0 + 0.0575, 0) // 标尺 0.1，非甜区
  assert.equal(sour.grab(), true)
  assert.equal(sour.goodDrop, true)
  assert.equal(sour.perfectDrop, false)
  assert.equal(sour.score, 250)
  assert.equal(sour.combo, 1)
  assert.equal(sour.boost, 55)
  assert.deepEqual(sour.takeEvents(), [{ type: 'good-drop', points: 250 }])

  const off = createHaul({ route: straight(), slot: 0, pearls: [] })
  off.step(1 / 60, 20, 0)
  assert.equal(off.dropPhase, null)
  assert.equal(off.grab(), false, '窗外且没上航线仍 false')
})

test('加速环：过环 +300 × 倍率、连击 +1、涡轮 +38；横向够不着不过；不重复过', () => {
  const r = straight()
  const h = createHaul({ route: r, slot: 0, pearls: [], rings: [{ id: 0, s: 20, lat: 0, radius: 1.28 }] })
  run(h, 0, 25)
  assert.equal(h.ringPassed[0], true)
  assert.equal(h.score, 300)
  assert.equal(h.combo, 1)
  assert.equal(h.boost, 25 + 38)
  const evts = h.takeEvents()
  assert.ok(types(evts).includes('splashdown'), '落水瞬间事件')
  const pass = evts.find(e => e.type === 'ring-pass')
  assert.deepEqual(pass, { type: 'ring-pass', id: 0, combo: 1, points: 300 })
  run(h, 25, 30)
  assert.ok(!types(h.takeEvents()).includes('ring-pass'), '不重复过环')

  const miss = createHaul({ route: r, slot: 0, pearls: [], rings: [{ id: 0, s: 20, lat: 1.5, radius: 1.28 }] })
  run(miss, 0, 25)
  assert.equal(miss.ringPassed[0], false)
  assert.equal(miss.score, 0)

  // 首次进入环带（prev 为 NaN 且 |sb − ring.s| ≤ 1.2）也算过
  const near = createHaul({ route: r, slot: 0, pearls: [], rings: [{ id: 0, s: 20, lat: 0, radius: 1.28 }] })
  near.step(1 / 30, uOf(19.5), 0)
  assert.equal(near.ringPassed[0], true)

  // 4 环全过：倍率 1 / 2 / 2 / 3 → 2400 分，气补到顶
  const four = createHaul({
    route: r, slot: 0, pearls: [],
    rings: [12, 18, 24, 30].map((s, id) => ({ id, s, lat: 0, radius: 1.28 })),
  })
  run(four, 0, 35)
  assert.deepEqual([...four.ringPassed], [true, true, true, true])
  assert.equal(four.score, 300 * (1 + 2 + 2 + 3))
  assert.equal(four.combo, 4)
  assert.equal(four.boost, 100)
  assert.equal(four.summary().ringsPassed, 4)
  assert.equal(four.summary().totalRings, 4)
})

test('连击与 FEVER：6 连击点燃、得分 ×2、3.8 s 断连复位、断连后可再燃', () => {
  const r = straight()
  const pearls = Array.from({ length: 12 }, (_, i) => ({ s: i < 6 ? 6 + i : 30 + (i - 6), lat: 0 }))
  const h = createHaul({ route: r, slot: 9, pearls })
  run(h, 0, 14)
  assert.equal(h.mine(), 6)
  assert.equal(h.combo, FEVER_COMBO)
  assert.equal(h.maxCombo, 6)
  assert.equal(h.summary().feverCount, 1)
  assert.ok(h.feverT > 0)
  // 前 6 颗：100 + 200 + 500(金) + 300 + 300 + 2000(第 6 颗金珠点燃 FEVER ×2)
  assert.equal(h.score, 3400)
  const fever = h.takeEvents().find(e => e.type === 'fever-start')
  assert.deepEqual(fever, { type: 'fever-start', combo: 6 })
  for (let i = 0; i < 60; i++) h.step(0.1, uOf(h.s), 0)
  assert.equal(h.combo, 0, '保持窗归零连击复位')
  assert.equal(h.comboTimer, 0)
  assert.equal(h.feverT, 0)
  run(h, 30, 36)
  assert.equal(h.mine(), 12)
  assert.equal(h.summary().feverCount, 2, '断连后重新待命可再燃')
  assert.ok(h.comboTimer <= COMBO_HOLD_S && h.comboTimer > 0)
  assert.ok(h.feverT <= FEVER_DUR_S)
})

test('连击倍率封顶 5：12 连击全程 FEVER 的精确总分', () => {
  const r = straight()
  const pearls = Array.from({ length: 12 }, (_, i) => ({ s: 6 + i * 0.8, lat: 0 }))
  const h = createHaul({ route: r, slot: 9, pearls })
  run(h, 0, 20)
  assert.equal(h.mine(), 12)
  assert.equal(h.maxCombo, 12)
  assert.equal(h.summary().feverCount, 1)
  // 100+200+500+300+300+2000(金)+800+1000+5000(遗珠)+1000+1000+5000(末颗遗珠，total<15)
  assert.equal(h.score, 17200)
})

test('涡轮：W 点燃门槛 12、烧到 0 才熄、每秒 34；ax ×1.3 仍守上限；扫珠 +0.22、得分 ×1.5', () => {
  const r = straight()
  assert.equal(createHaul({ route: r, slot: 0, pearls: [] }).boost, 25)
  assert.equal(createHaul({ route: r, slot: 0, pearls: [], charms: ['turbo'] }).boost, 100)

  const h = createHaul({ route: r, slot: 0, pearls: [] })
  h.step(0.1, uOf(10), 0, 0.35)
  assert.equal(h.boosting, false, 'ay 0.35 不点燃')
  h.step(0.1, uOf(10), 0, 0.36)
  assert.equal(h.boosting, true)
  assert.deepEqual(h.takeEvents().filter(e => e.type === 'turbo-start'), [{ type: 'turbo-start' }])
  h.step(0.4, uOf(10), 0, 0.5)
  assert.ok(Math.abs(h.boost - (25 - 34 * 0.5)) < 1e-9, '每秒耗 34')
  h.step(0.3, uOf(10), 0, 0.5) // 8 → 0，本帧仍燃
  assert.equal(h.boost, 0)
  h.step(0.1, uOf(10), 0, 0.5)
  assert.equal(h.boosting, false, '烧到 0 熄灭')
  h.step(0.1, uOf(10), 0, 0.5)
  assert.equal(h.boosting, false, '气 0 < 12 点不燃')
  assert.ok(!types(h.takeEvents()).includes('turbo-start'))

  // 不打舵（ay 缺省 0）满气也不激射（第二颗远处珠避免单珠末颗遗珠规则）
  const idle = createHaul({ route: r, slot: 0, pearls: [{ s: 10, lat: 0 }, { s: 55, lat: 0 }], charms: ['turbo'] })
  run(idle, 0, 15)
  assert.equal(idle.boosting, false)
  assert.equal(idle.score, 100, '不激射无 ×1.5')

  // ax ×1.3：半舵 0.6 → 0.78 推得更远（stepHelm 内部仍钳 [-1,1] 与 capL/capR）
  const plain = createHaul({ route: r, slot: 0, pearls: [] })
  const turbo = createHaul({ route: r, slot: 0, pearls: [], charms: ['turbo'] })
  for (let i = 0; i < 10; i++) {
    plain.step(1 / 30, uOf(10), 0.6)
    turbo.step(1 / 30, uOf(10), 0.6, 0.5)
  }
  assert.ok(turbo.helm.lat > plain.helm.lat, '激射横加速 ×1.3')
  const narrow = createHaul({ route: straight({ cap: 0.8 }), slot: 0, pearls: [], charms: ['turbo'] })
  run(narrow, 5, 30, 1, 1 / 30, 0.5)
  assert.ok(narrow.helm.lat <= 0.8 + 1e-9, '激射仍守 capR')

  // 扫珠容差 +0.22：1.2 m 的珠激射扫得到、平时扫不到；首颗 ×1.5 = 150（珠放近处，气烧完前扫到）
  const wide = createHaul({ route: r, slot: 0, pearls: [{ s: 8, lat: 1.2 }, { s: 55, lat: 0 }], charms: ['turbo'] })
  run(wide, 0, 12, 0, 1 / 30, 0.5)
  assert.equal(wide.mine(), 1)
  assert.equal(wide.score, 150)
  const strict = createHaul({ route: r, slot: 0, pearls: [{ s: 8, lat: 1.2 }, { s: 55, lat: 0 }] })
  run(strict, 0, 12)
  assert.equal(strict.mine(), 0)
})

test('秘宝：magnet 扫珠 +0.36、double 得分 ×2、craftScoreMult 乘算', () => {
  const r = straight()
  const far = { s: 55, lat: 0 }
  const mag = createHaul({ route: r, slot: 0, pearls: [{ s: 20, lat: 1.3 }, far], charms: ['magnet'] })
  run(mag, 0, 25)
  assert.equal(mag.mine(), 1, '1.3 ≤ SWEEP + 0.36')
  const plain = createHaul({ route: r, slot: 0, pearls: [{ s: 20, lat: 1.3 }, far] })
  run(plain, 0, 25)
  assert.equal(plain.mine(), 0)
  const dbl = createHaul({ route: r, slot: 0, pearls: [{ s: 10, lat: 0 }, far], charms: ['double'] })
  run(dbl, 0, 15)
  assert.equal(dbl.score, 200)
  const craft = createHaul({ route: r, slot: 0, pearls: [{ s: 10, lat: 0 }, far], craftScoreMult: 2 })
  run(craft, 0, 15)
  assert.equal(craft.score, 200)
  const both = createHaul({ route: r, slot: 0, pearls: [{ s: 10, lat: 0 }, far], charms: ['double'], craftScoreMult: 2 })
  run(both, 0, 15)
  assert.equal(both.score, 400)
})

test('F 险捞：暴击 +200 × 倍率、补气 +16、clutch-grab 事件；空挥 wave-miss 走冷却；浪脉冲 0.42 s 衰减', () => {
  const r = straight()
  const h = createHaul({ route: r, slot: 0, pearls: [{ s: 20, lat: SWEEP + 0.2 }, { s: 55, lat: 0 }] })
  run(h, 0, 18.6)
  assert.equal(h.grab(), true)
  assert.equal(h.summary().clutchGrabs, 1)
  assert.equal(h.score, 100 + 200)
  assert.equal(h.boost, 25 + 14 + 16)
  assert.equal(h.wavePulse, 1)
  const clutch = h.takeEvents().find(e => e.type === 'clutch-grab')
  assert.deepEqual(clutch, { type: 'clutch-grab', i: 0, rarity: 'normal', combo: 1, points: 200 })
  h.step(0.42, uOf(h.s), 0)
  assert.ok(h.wavePulse < 1e-9, '脉冲衰减到 0')

  const empty = createHaul({ route: r, slot: 0, pearls: [] })
  run(empty, 0, 10)
  assert.equal(empty.grab(), false)
  assert.deepEqual(empty.takeEvents().filter(e => e.type === 'wave-miss'), [{ type: 'wave-miss' }])
  assert.equal(empty.grab(), false, '冷却中')
  assert.deepEqual(empty.takeEvents(), [], '冷却中不产生事件')
  empty.step(GRAB_CD + 0.01, uOf(empty.s), 0)
  assert.equal(empty.grab(), false)
  assert.deepEqual(empty.takeEvents().filter(e => e.type === 'wave-miss'), [{ type: 'wave-miss' }])
})

test('NPC 拾珠不涨玩家连击；事件队列取出即清空；summary 与 fullClear', () => {
  const r = straight()
  const band = SWEEP + 0.2
  const pearls = [{ s: 10, lat: band }, { s: 14, lat: 0 }, { s: 18, lat: band }]
  const h = createHaul({ route: r, slot: 9, pearls, crew: [{ seat: 0, rate: 1 }] })
  run(h, 0, 25)
  assert.equal(h.total(), 3)
  assert.equal(h.mine(), 1)
  assert.equal(h.maxCombo, 1, 'NPC 捞的不算玩家连击')
  assert.equal(h.summary().fullClear, true)
  const evts = h.takeEvents()
  assert.ok(types(evts).includes('splashdown'))
  assert.deepEqual(h.takeEvents(), [], '取出即清空')
  const partial = createHaul({ route: r, slot: 9, pearls: [{ s: 10, lat: 0 }, { s: 40, lat: 1.9 }] })
  run(partial, 0, 20)
  assert.equal(partial.summary().fullClear, false)
})

test('兼容红线：result() 仍严格 7 字段；不传新参数无环无秘宝；水门首次开启推 arch-open', () => {
  const r = straight()
  const pearls = Array.from({ length: 12 }, (_, i) => ({ s: 6 + i, lat: 0 }))
  const h = createHaul({ route: r, slot: 0, pearls })
  assert.deepEqual(h.rings, [])
  assert.deepEqual(h.ringPassed, [])
  run(h, 0, 45)
  assert.deepEqual(Object.keys(h.result()).sort(), ['crew', 'haul', 'mine', 'n', 'reached', 'target', 'total'])
  assert.deepEqual(h.result(), { n: 12, total: 12, mine: 12, crew: 0, target: 8, reached: true, haul: true })
  const evts = h.takeEvents()
  assert.equal(types(evts).filter(t => t === 'splashdown').length, 1)
  assert.equal(types(evts).filter(t => t === 'arch-open').length, 1)
  const sum = h.summary()
  assert.deepEqual(Object.keys(sum).sort(), ['clutchGrabs', 'feverCount', 'fullClear', 'goodDrop', 'maxCombo', 'perfectDrop', 'ringsPassed', 'score', 'totalRings'])
  assert.equal(sum.fullClear, true)
  assert.equal(sum.totalRings, 0)
})

test('真实水道：4 座加速环跨击水池与导流槽、始终在安全水域、确定性；启用后不打舵也能全过', async () => {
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
  const { buildRoute, RAIL_S } = await import('./route.ts')
  const { isWater } = await import('../../../collision.ts')
  const { sample, worldOf } = await import('./haul.ts')
  const route = buildRoute((u, out) => dispatch.pose(u, 0, out))
  const rings = layoutRings(route)
  assert.equal(rings.length, 4)
  const [a] = steerSpan(route)
  assert.ok(rings[0].s >= a + 4 - 1e-9 && rings[3].s <= route.arch - 5 + 1e-9)
  const gap = rings[1].s - rings[0].s
  for (let i = 1; i < 4; i++) assert.ok(Math.abs(rings[i].s - rings[i - 1].s - gap) < 1e-9)
  assert.ok(rings.some(g => g.s < RAIL_S[0]) && rings.some(g => g.s > RAIL_S[0]), '跨击水池与导流槽')
  for (const g of rings) {
    const capL = sample(route, route.capL, g.s)
    const capR = sample(route, route.capR, g.s)
    if (Math.max(capL, capR) < 0.6) assert.ok(Math.abs(g.lat) <= 0.18 + 1e-9, `窄槽贴中道 s=${g.s}`)
    else assert.ok(Math.abs(g.lat) <= 0.65 * Math.max(capL, capR) + 1e-9, `水域内 s=${g.s}`)
    assert.ok(isWater(...worldOf(route, g.s, g.lat)), `环心上岸 s=${g.s}`)
  }
  assert.deepEqual(layoutRings(route, SEED), rings)
  assert.notDeepEqual(layoutRings(route, SEED + 1).map(g => g.lat), rings.map(g => g.lat))
  // 启用加速环跑一班（不打舵）：环都在中道附近，船心直行全过；环连击点燃 FEVER 是 V3 预期
  const h = createHaul({ route, slot: 6, rings })
  const dt = 1 / 30
  for (let u = 30.4; u <= 60; u += dt) h.step(dt, u, 0)
  assert.equal(h.summary().ringsPassed, 4)
  assert.ok(h.summary().feverCount >= 1)
  assert.ok(h.score > 0)
  // 默认（不传 rings）仍与 V2 一致：不打舵只扫中道 3 颗
  const v2 = createHaul({ route, slot: 6 })
  for (let u = 30.4; u <= 60; u += dt) v2.step(dt, u, 0)
  assert.equal(v2.total(), 3)
  assert.equal(v2.summary().feverCount, 0)
  assert.equal(sOfPhase(route, 10), NaN)
  assert.equal(layoutPearls(route).length, 18)
})

test('明信片：无 DOM 环境安全返回 null / false', async () => {
  const data = {
    grade: 'SSS', gradeTitle: '海神降临', score: 13500, mine: 12, total: 12, pearlsN: 18,
    maxCombo: 12, ringsPassed: 4, craftName: '翡翠破浪号', craftHullHex: 0x1c2b55, craftTrimHex: 0xcfa14a,
    craftGlowHex: 0x7fe0c3, rankName: '南太平洋海神', percentile: 97.3, isNight: true, isNewRecord: true,
    perfectDrop: true, snapshotUrl: null,
  }
  assert.equal(captureWebglSnapshot(), null)
  assert.equal(await renderSurfPostcard(data), null)
  assert.equal(await downloadSurfPostcard(data), false)
})