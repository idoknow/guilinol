import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// 与同目录其他项目测试一致：补 Vite 式无扩展名导入（只影响本测试进程）。
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}`))

const L = await import('./layout.ts')
const { veniceSeat, noteApproach, resetSeat } = await import('./seat.ts')
const { default: flow } = await import('./flow.ts')

// 与 MLD_SITES.pinkHouse 同口径；rot 取 0（临街 = +z）与 π 两种都验。
const FRAMES = [0, Math.PI].map(ry => ({ x: -9.5, z: -137, ry, hw: 4.5, hd: 3.5 }))
const flat = () => 0
const vec = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this } })
const inBox = (b, x, z, m = 0) => Math.abs(x - b[0]) < b[2] + m && Math.abs(z - b[1]) < b[3] + m

test('flow 为商店占位：{}（stall 框架不接管）', () => {
  assert.deepEqual(flow, {})
})

test('12 席站位互异且不重叠', () => {
  assert.equal(L.CAPACITY, 12)
  assert.equal(L.SLOT_OFFSETS.length, 12)
  assert.deepEqual(L.SLOT_OFFSETS[0], [0, 0])
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) {
    const d = Math.hypot(L.SLOT_OFFSETS[i][0] - L.SLOT_OFFSETS[j][0], L.SLOT_OFFSETS[i][1] - L.SLOT_OFFSETS[j][1])
    assert.ok(d >= 0.5, `slot ${i}/${j} 太近 ${d}`)
  }
})

test('路线：每席每帧都在内壳里、不穿柜台货架展台，过门时零偏移', () => {
  const f = FRAMES[0]
  for (let slot = 0; slot < 12; slot++) {
    for (let u = 0; u <= L.TOUR_S + 1e-9; u += 0.1) {
      const p = L.tourPose(u, slot, null)
      if (p.lz < f.hd - 0.2) {
        assert.ok(Math.abs(p.lx) < L.innerHW(f) - 0.3, `slot ${slot} u ${u.toFixed(1)} 出左右墙 ${p.lx}`)
        assert.ok(p.lz > -L.innerHD(f) + 0.3, `slot ${slot} u ${u.toFixed(1)} 出后墙`)
        for (const b of L.OBSTACLES) assert.ok(!inBox(b, p.lx, p.lz, 0.3), `slot ${slot} u ${u.toFixed(1)} 撞陈设 ${b}`)
      }
      // 过门（门洞 ±1.5 m）：lz 在门墙附近时必须在门洞内
      if (Math.abs(p.lz - f.hd) < 0.3) assert.ok(Math.abs(p.lx) < L.DOOR_HW - 0.2, `slot ${slot} u ${u.toFixed(1)} 不在门洞 ${p.lx}`)
    }
  }
})

test('路线连续无瞬移：相邻 0.05 s 步长 ≤ 0.25 m；终点 = 门前 5 m（spec.exit）', () => {
  let prev = L.tourPose(0, 0, [-1.5, 8])
  assert.deepEqual([prev.lx, prev.lz], [-1.5, 8], '起点 = 玩家按 F 位置')
  for (let u = 0.05; u <= L.TOUR_S + 1e-9; u += 0.05) {
    const p = L.tourPose(u, 0, [-1.5, 8])
    assert.ok(Math.hypot(p.lx - prev.lx, p.lz - prev.lz) < 0.25, `u ${u.toFixed(2)} 跳变`)
    prev = p
  }
  const end = L.tourPose(L.TOUR_S, 0, null)
  assert.ok(Math.hypot(end.lx - 0, end.lz - 5) < 1e-6)
})

test('远处按 F（>14 m）退回门前起步；路线覆盖橱窗 → 货架 → 柜台', () => {
  const p0 = L.tourPose(0, 0, [60, 60])
  assert.deepEqual([p0.lx, p0.lz], [0, 5.2])
  const near = (u, b) => { const p = L.tourPose(u, 0, null); return Math.hypot(p.look[0] - b[0], p.look[1] - b[1]) < 1.3 }
  assert.ok(near(8, L.SHOW_L), '看橱窗')
  assert.ok(near(14, L.SHELF_L), '看货架')
  assert.ok(near(20, L.COUNTER), '看柜台')
})

test('座位函数：世界系位姿、起步接玩家位置、终点回门前、多槽位互异', () => {
  for (const f of FRAMES) {
    resetSeat()
    const seat = veniceSeat(f, flat)
    const eye = vec()
    const fwd = vec()
    const [fx, fz] = L.toWorld(f, 2, 9)
    noteApproach(fx, fz, 0)
    assert.equal(seat(1, eye, fwd), true)
    assert.ok(Math.hypot(eye.x - fx, eye.z - fz) < 1e-6, '起点接 F 位置')
    assert.ok(Math.abs(eye.y - L.EYE) < 1e-9)
    // 走完整程（每 1/30 s 一帧）
    let t = 1
    for (; t < 1 + L.TOUR_S; t += 1 / 30) seat(t, eye, fwd)
    const [ex, ez] = L.toWorld(f, 0, 5)
    assert.ok(Math.hypot(eye.x - ex, eye.z - ez) < 0.05, '终点 = 门前 5 m')
    assert.ok(Math.hypot(fwd.x, fwd.z) > 1, '朝向有水平分量')
    // 多槽位：站位阶段（开始后 8 s，橱窗前）12 席眼位两两不同
    const es = []
    for (let slot = 0; slot < 12; slot++) {
      const e = vec()
      const g = veniceSeat(f, flat)
      g(0, vec(), vec(), { stage: 'ride', rideT: 0, slot })
      for (let tt = 1 / 30; tt <= 8; tt += 1 / 30) g(tt, e, vec(), { stage: 'ride', rideT: tt, slot })
      es.push(e)
    }
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) assert.ok(Math.hypot(es[i].x - es[j].x, es[i].z - es[j].z) > 0.4, `slot ${i}/${j} 重叠`)
  }
})

test('逛店中不被 noteApproach 覆盖起点；停 0.5 s 后新一趟用新位置', () => {
  const f = FRAMES[0]
  resetSeat()
  const seat = veniceSeat(f, flat)
  const eye = vec()
  const a = L.toWorld(f, -3, 8)
  noteApproach(a[0], a[1], 0)
  seat(1, eye, vec())
  const b = L.toWorld(f, 3, 9)
  noteApproach(b[0], b[1], 1.2) // 逛店进行中（距上次调用 0.2 s）：忽略
  seat(1.2, eye, vec())
  noteApproach(b[0], b[1], 3) // 间断 > 0.5 s：记下
  seat(3, eye, vec())
  assert.ok(Math.hypot(eye.x - b[0], eye.z - b[1]) < 1e-6, '新一趟起点 = 新按 F 位置')
})

test('展架候选：避开被占点，全占时回退', () => {
  const f = FRAMES[0]
  const first = L.chooseStand(f, () => false)
  assert.deepEqual([first.lx, first.lz], L.STAND_SPOTS[0])
  const second = L.chooseStand(f, (x, z) => Math.hypot(x - L.toWorld(f, ...L.STAND_SPOTS[0])[0], z - L.toWorld(f, ...L.STAND_SPOTS[0])[1]) < 1)
  assert.deepEqual([second.lx, second.lz], L.STAND_SPOTS[1])
  const last = L.chooseStand(f, () => true)
  assert.deepEqual([last.lx, last.lz], L.STAND_SPOTS[2])
})

test('面具彩蛋：4 色 4 句提示，第 4 次是金', () => {
  assert.equal(L.MASK_COLORS.length, 4)
  assert.equal(L.MASK_TOASTS.length, 4)
  assert.equal(L.MASK_COLORS[L.MASK_GOLD_AT - 1], 0xf0c030)
  assert.match(L.MASK_TOASTS[3], /金面具/)
})

test('内壳判定 nearShop：门廊 / 店内 true，侧面 / 远处 false', () => {
  for (const f of FRAMES) {
    for (const [lx, lz, want] of [[0, 0, true], [0, 4.5, true], [0, 6, false], [8, 0, false], [0, -5, false]]) {
      const [x, z] = L.toWorld(f, lx, lz)
      assert.equal(L.nearShop(f, x, z), want, `${lx},${lz}`)
    }
  }
})

// ── 100× 秘殿升级扩充：收藏经济 / 雕塑预算 / 场景装配 / 座位生命周期 / 音频降级 / 全园红线 ──

const E = await import('./economy.ts')
const { createLocalLink } = await import('../../play/glol-link.ts')
const SC = await import('./sculpt.ts')
const { createVeniceScene } = await import('./dress.ts')
const { createVeniceAudio } = await import('./audio.ts')
const { isVeniceTourActive, getVeniceTourElapsed } = await import('./seat.ts')
const { readFileSync, readdirSync } = await import('node:fs')

const memStorage = () => {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
  }
}

/** 内存钱包 + 可注入日期的经济实例；seed 固定即全序列可复现。 */
const mkEcon = ({ seed = 7, tickets = 0, storage = memStorage(), day = '2026-12-08', onRecharge } = {}) => {
  const link = createLocalLink(storage)
  if (tickets > 0) link.grantTickets(tickets, 'test:seed')
  let d = day
  const e = E.createVeniceEconomy({ link, storage, seed, nowDay: () => d, onRecharge })
  return { e, link, storage, setDay: v => { d = v } }
}

const isSsrPlus = p => p.artifact.rarity === 'SSR' || p.artifact.rarity === 'UR'

test('藏品目录：12 款 × 4 系列完整，稀有度分值 100/260/680/1800，UR 全部夜场款', () => {
  assert.equal(E.VENICE_CATALOG.length, 12)
  assert.equal(new Set(E.VENICE_CATALOG.map(a => a.id)).size, 12)
  assert.deepEqual([...new Set(E.VENICE_CATALOG.map(a => a.series))].sort(), ['collab', 'gondola', 'mask', 'murano'])
  for (const r of E.RARITY_ORDER) assert.equal(E.VENICE_CATALOG.filter(a => a.rarity === r).length, 3, r)
  assert.deepEqual({ ...E.RARITY_SCORE }, { R: 100, SR: 260, SSR: 680, UR: 1800 })
  for (const a of E.VENICE_CATALOG) {
    assert.equal(a.score, E.RARITY_SCORE[a.rarity], a.id)
    assert.ok(a.name && a.ital && a.lore, a.id)
    assert.equal(a.nightOnly === true, a.rarity === 'UR', a.id)
    for (const hex of [a.baseHex, a.accentHex, a.glowHex]) assert.ok(Number.isInteger(hex) && hex >= 0 && hex <= 0xffffff, a.id)
  }
  assert.equal(E.CHECKIN_DAY7_ITEM, 'collab-li-venice')
})

test('四档窑配置：0/2/6/25 券、五连 5 抽、概率归一、首窑 / 保底 / 大师加成标记齐全', () => {
  assert.deepEqual(E.VENICE_KILNS.map(k => k.cost), [0, 2, 6, 25])
  assert.deepEqual(E.VENICE_KILNS.map(k => k.pulls), [1, 1, 1, 5])
  for (const k of E.VENICE_KILNS) {
    const sum = E.RARITY_ORDER.reduce((s, r) => s + k.rates[r], 0)
    assert.ok(Math.abs(sum - 1) < 1e-9, `${k.id} 概率和 ${sum}`)
  }
  assert.equal(E.VENICE_KILNS.find(k => k.id === 'free').dailyFree, true)
  assert.equal(E.VENICE_KILNS.find(k => k.id === 'doge5').ssrFloor, true)
  assert.equal(E.VENICE_KILNS.find(k => k.id === 'gilded').masteryBonus, 1)
  assert.equal(E.PITY_SSR, 10)
  assert.equal(E.PITY_UR, 20)
})

test('每日首窑：免费、同日防重（跨实例）、次日自动刷新', () => {
  const { e, link, storage, setDay } = mkEcon({ tickets: 4 })
  assert.equal(e.canFreeToday(), true)
  const r1 = e.forge('free', 0.5)
  assert.ok(r1.ok)
  assert.equal(r1.cost, 0)
  assert.equal(link.balance(), 4, '首窑不扣券')
  assert.deepEqual(e.forge('free', 0.5), { ok: false, reason: 'free-used' })
  assert.equal(e.canFreeToday(), false)
  const e2 = E.createVeniceEconomy({ link, storage, seed: 7, nowDay: () => '2026-12-08' })
  assert.equal(e2.canFreeToday(), false, '同日跨实例防重')
  setDay('2026-12-09')
  assert.equal(e.canFreeToday(), true)
  assert.ok(e.forge('free', 0.5).ok)
})

test('四档窑扣券走 GlolPlayLink；余额不足零扣减、未知窑拒绝', () => {
  const { e, link } = mkEcon({ tickets: 100 })
  const s = e.forge('standard', 0)
  assert.ok(s.ok)
  assert.equal(s.cost, 2)
  assert.equal(link.balance(), 98)
  const g = e.forge('gilded', 0)
  assert.ok(g.ok)
  assert.equal(link.balance(), 92)
  const d = e.forge('doge5', 0)
  assert.ok(d.ok)
  assert.equal(d.pulls.length, 5)
  assert.equal(link.balance(), 67)
  assert.equal(e.snapshot().totalSpent, 33)
  assert.deepEqual(e.forge('nope', 0), { ok: false, reason: 'unknown-kiln' })
  const poor = mkEcon({ tickets: 1 })
  assert.deepEqual(poor.e.forge('standard', 0), { ok: false, reason: 'balance' })
  assert.equal(poor.link.balance(), 1, '不足不扣')
  assert.equal(poor.e.snapshot().owned.length, 0)
  assert.equal(poor.e.snapshot().totalSpent, 0)
  const p2 = mkEcon({ tickets: 24 })
  assert.deepEqual(p2.e.forge('doge5', 0), { ok: false, reason: 'balance' })
  assert.equal(p2.link.balance(), 24)
})

test('火候 QTE：[0.66,0.82] 大师 +0.35，温润 0.12，其余初火；非法输入回落；暴击跃升统计', () => {
  for (const h of [0.66, 0.74, 0.82]) {
    const q = E.evaluateHeatQte(h)
    assert.equal(q.grade, 'perfect', String(h))
    assert.equal(q.bonusRate, 0.35)
  }
  for (const h of [0.42, 0.65, 0.83, 0.92]) {
    const q = E.evaluateHeatQte(h)
    assert.equal(q.grade, 'good', String(h))
    assert.equal(q.bonusRate, 0.12)
  }
  for (const h of [0, 0.41, 0.93, 1, NaN, -1, 2]) assert.equal(E.evaluateHeatQte(h).grade, 'normal', String(h))
  const { e } = mkEcon({ seed: 77, tickets: 10000 })
  let up = 0
  for (let i = 0; i < 300; i++) up += e.forge('standard', 0.74).pulls.filter(p => p.upgraded).length
  assert.ok(up > 40 && up < 150, `大师火候跃升 ${up}/300 应接近 0.35×非UR 占比`)
})

test('SSR 10 窑保底：任意种子 10 抽内必出 SSR+，出货即清零', () => {
  let pityHits = 0
  for (let seed = 1; seed <= 20; seed++) {
    const { e } = mkEcon({ seed, tickets: 1000 })
    let got = false
    for (let i = 1; i <= 10; i++) {
      const r = e.forge('standard', 0)
      const p = r.pulls[0]
      if (p.pity === 'ssr') pityHits++
      if (isSsrPlus(p)) {
        got = true
        assert.equal(r.pitySsr, 0, 'SSR+ 清零')
        break
      }
      assert.equal(r.pitySsr, i, `seed ${seed} 第 ${i} 抽计数`)
    }
    assert.ok(got, `seed ${seed} 10 窑内无 SSR+`)
  }
  assert.ok(pityHits >= 1, '应至少触发一次显式保底')
})

test('UR 20 窑星穹保底：任意种子 20 抽内必出 UR，出货双清零', () => {
  let pityHits = 0
  for (let seed = 1; seed <= 10; seed++) {
    const { e } = mkEcon({ seed, tickets: 1000 })
    let got = false
    for (let i = 1; i <= 20; i++) {
      const r = e.forge('standard', 0)
      const p = r.pulls[0]
      if (p.pity === 'ur') pityHits++
      if (p.artifact.rarity === 'UR') {
        got = true
        assert.equal(r.pityUr, 0)
        assert.equal(r.pitySsr, 0)
        break
      }
      assert.equal(r.pityUr, i, `seed ${seed} 第 ${i} 抽计数`)
    }
    assert.ok(got, `seed ${seed} 20 窑内无 UR`)
  }
  assert.ok(pityHits >= 1)
})

test('总督五连（25 券）：5 抽必出 ≥1 件 SSR+，兜底记 doge 标记', () => {
  let dogeHits = 0
  for (let seed = 1; seed <= 40; seed++) {
    const { e, link } = mkEcon({ seed, tickets: 25 })
    const r = e.forge('doge5', 0)
    assert.ok(r.ok, `seed ${seed}`)
    assert.equal(r.pulls.length, 5)
    assert.equal(link.balance(), 0)
    assert.ok(r.pulls.some(isSsrPlus), `seed ${seed} 五连无 SSR+`)
    if (r.pulls.some(p => p.pity === 'doge')) dogeHits++
  }
  assert.ok(dogeHits >= 1, '应至少触发一次显式五连兜底')
})

test('夜场 UR 权重 ×2：大样本种子统计显著高于日场；night < 0.45 与日场逐抽一致', () => {
  const countUr = night => {
    const { e } = mkEcon({ seed: 42, tickets: 100000 })
    let ur = 0
    for (let i = 0; i < 400; i++) ur += e.forge('gilded', 0, night).pulls.filter(p => p.artifact.rarity === 'UR').length
    return ur
  }
  const day = countUr(0)
  const night = countUr(0.8)
  assert.ok(day > 0)
  assert.ok(night >= day * 1.3, `夜场 UR ${night} 应显著高于日场 ${day}`)
  const a = mkEcon({ seed: 7, tickets: 1000 })
  const b = mkEcon({ seed: 7, tickets: 1000 })
  for (let i = 0; i < 30; i++) {
    assert.equal(
      a.e.forge('standard', 0, 0).pulls[0].artifact.id,
      b.e.forge('standard', 0, E.NIGHT_THRESHOLD - 0.01).pulls[0].artifact.id,
      `第 ${i + 1} 抽`,
    )
  }
})

test('大师火候保底：鎏金窑 ×3 攒满，第三窑初火也自动大师火候并清零', () => {
  const { e } = mkEcon({ seed: 5, tickets: 100 })
  const r1 = e.forge('gilded', 0)
  assert.equal(r1.grade.grade, 'normal')
  assert.equal(r1.mastery, 1)
  const r2 = e.forge('gilded', 0)
  assert.equal(r2.mastery, 2)
  const r3 = e.forge('gilded', 0)
  assert.equal(r3.grade.grade, 'perfect')
  assert.equal(r3.grade.bonusRate, 0.35)
  assert.equal(r3.mastery, 0)
})

test('3 合 1 熔炼：不足 4 件拒绝；4 件耗 3 升一阶；未拥有 / UR 拒绝', () => {
  const { e } = mkEcon({ seed: 11, tickets: 1000 })
  e.forge('standard', 0)
  const first = e.snapshot().owned[0]
  assert.deepEqual(e.transmuteDuplicates(first.catalogId), { ok: false, reason: 'need-duplicates' })
  let target = null
  for (let i = 0; i < 80 && !target; i++) {
    e.forge('standard', 0)
    target = e.snapshot().owned.find(o => o.count >= 4)?.catalogId ?? null
  }
  assert.ok(target, '80 窑内应攒出 4 件重复')
  const before = e.snapshot().owned.find(o => o.catalogId === target)
  const src = E.VENICE_CATALOG.find(a => a.id === target)
  const r = e.transmuteDuplicates(target)
  assert.ok(r.ok)
  assert.equal(r.consumed, E.TRANSMUTE_COST)
  assert.equal(r.artifact.rarity, E.RARITY_ORDER[E.RARITY_ORDER.indexOf(src.rarity) + 1])
  assert.equal(e.snapshot().owned.find(o => o.catalogId === target).count, before.count - 3)
  assert.ok(e.snapshot().owned.some(o => o.catalogId === r.artifact.id))
  const missing = E.VENICE_CATALOG.find(a => !e.snapshot().owned.some(o => o.catalogId === a.id))
  assert.deepEqual(e.transmuteDuplicates(missing.id), { ok: false, reason: 'not-owned' })
  const c = mkEcon({ seed: 3 })
  for (let d = 1; d <= 7; d++) c.e.claimDailyCheckIn(`2026-12-0${d}`)
  assert.deepEqual(c.e.transmuteDuplicates('collab-li-venice'), { ok: false, reason: 'max-rarity' })
})

test('6 种古董镀层：付费各扣 2 券、原窑免费；未知 / 未拥有 / 余额不足零扣减', () => {
  assert.equal(E.VENICE_FINISHES.length, 6)
  assert.equal(E.VENICE_FINISHES.find(f => f.id === 'default').cost, 0)
  const { e, link } = mkEcon({ seed: 7, tickets: 10 })
  e.forge('free', 0)
  const id = e.snapshot().owned[0].catalogId
  const missing = E.VENICE_CATALOG.find(a => !e.snapshot().owned.some(o => o.catalogId === a.id)).id
  assert.deepEqual(e.customizeFinish(missing, 'gold-crackle'), { ok: false, reason: 'not-owned' })
  assert.deepEqual(e.customizeFinish(id, 'nope'), { ok: false, reason: 'unknown-finish' })
  let bal = 10
  for (const f of E.VENICE_FINISHES.filter(f => f.cost > 0)) {
    const r = e.customizeFinish(id, f.id)
    assert.ok(r.ok, f.id)
    assert.equal(r.item.finish, f.id)
    bal -= f.cost
    assert.equal(link.balance(), bal)
  }
  const free = e.customizeFinish(id, 'default')
  assert.ok(free.ok)
  assert.equal(link.balance(), bal, '原窑本色不扣券')
  const poor = mkEcon({ seed: 7 })
  poor.e.forge('free', 0)
  const pid = poor.e.snapshot().owned[0].catalogId
  assert.deepEqual(poor.e.customizeFinish(pid, 'velvet-crimson'), { ok: false, reason: 'balance' })
  assert.equal(poor.link.balance(), 0)
  assert.equal(poor.e.snapshot().owned[0].finish, 'default')
})

test('4 种羽冠 + 4 字落款：各扣 3 券；非 4 字拒绝（按码点计）；无羽冠清空落款', () => {
  assert.equal(E.VENICE_CRESTS.length, 4)
  const { e, link } = mkEcon({ seed: 7, tickets: 9 })
  e.forge('free', 0)
  const id = e.snapshot().owned[0].catalogId
  assert.deepEqual(e.customizeCrest(id, 'peacock', '三星'), { ok: false, reason: 'bad-inscription' })
  assert.deepEqual(e.customizeCrest(id, 'peacock', '五个字落款'), { ok: false, reason: 'bad-inscription' })
  assert.deepEqual(e.customizeCrest(id, 'nope', '星夜总督'), { ok: false, reason: 'unknown-crest' })
  const r = e.customizeCrest(id, 'peacock', '星夜总督')
  assert.ok(r.ok)
  assert.equal(r.item.crest, 'peacock')
  assert.equal(r.item.inscription, '星夜总督')
  assert.equal(link.balance(), 6)
  const astro = e.customizeCrest(id, 'sunburst', '𝒜𝒷𝒸𝒹')
  assert.ok(astro.ok, '4 个星文字符 = 4 码点，应放行')
  assert.equal(link.balance(), 3)
  assert.ok(e.customizeCrest(id, 'laurel', '漓江星辉').ok)
  assert.equal(link.balance(), 0)
  const none = e.customizeCrest(id, 'none', '')
  assert.ok(none.ok)
  assert.equal(none.item.crest, 'none')
  assert.equal(none.item.inscription, '')
  assert.deepEqual(e.customizeCrest(id, 'peacock', '星夜总督'), { ok: false, reason: 'balance' })
  assert.equal(link.balance(), 0)
})

test('7 日签到：递增 2/2/5/2/3/3/8，第 7 日赠联名 UR；同日防重、断签重置、满 7 循环；VIP 每日 +1', () => {
  const { e, link } = mkEcon({ seed: 3 })
  assert.deepEqual([...E.CHECKIN_REWARDS], [2, 2, 5, 2, 3, 3, 8])
  for (let i = 0; i < 7; i++) {
    const r = e.claimDailyCheckIn(`2026-12-0${i + 1}`)
    assert.ok(r.ok, `day ${i + 1}`)
    assert.equal(r.day, i + 1)
    assert.equal(r.tickets, E.CHECKIN_REWARDS[i])
    if (i === 6) assert.equal(r.bonusItem.id, 'collab-li-venice')
    else assert.equal(r.bonusItem, null)
  }
  assert.equal(link.balance(), 25)
  assert.ok(e.snapshot().owned.some(o => o.catalogId === 'collab-li-venice'))
  assert.deepEqual(e.claimDailyCheckIn('2026-12-07'), { ok: false, reason: 'claimed' })
  assert.deepEqual(e.claimDailyCheckIn('bad-day'), { ok: false, reason: 'bad-day' })
  assert.equal(e.claimDailyCheckIn('2026-12-08').day, 1, '满 7 循环回第 1 天')
  const gap = mkEcon({ seed: 3 })
  gap.e.claimDailyCheckIn('2026-12-01')
  assert.equal(gap.e.claimDailyCheckIn('2026-12-03').day, 1, '断签重置')
  const vip = mkEcon({ seed: 5, tickets: 25 })
  vip.e.forge('doge5', 0)
  assert.ok(vip.e.snapshot().vipTier >= 1)
  assert.equal(vip.e.claimDailyCheckIn('2026-12-08').tickets, E.CHECKIN_REWARDS[0] + 1)
})

test('4 级 VIP 徽阶：消费或收藏分任一达标即晋阶（10/30/80 券 · 600/1800/4200 分）', () => {
  const cases = [[0, 0, 0], [9, 599, 0], [10, 0, 1], [0, 600, 1], [29, 1799, 1], [30, 0, 2], [0, 1800, 2], [79, 4199, 2], [80, 0, 3], [0, 4200, 3]]
  for (const [spent, score, tier] of cases) assert.equal(E.vipTierOf(spent, score), tier, `${spent}/${score}`)
  assert.equal(E.VIP_NAMES.length, 4)
})

test('佩戴出游 equip：未拥有拒绝；装备 / 卸载跨实例持久化', () => {
  const storage = memStorage()
  const { e, link } = mkEcon({ seed: 9, storage })
  assert.deepEqual(e.equip('mask-bauta'), { ok: false, reason: 'not-owned' })
  e.forge('free', 0.7)
  const id = e.snapshot().owned[0].catalogId
  assert.deepEqual(e.equip(id), { ok: true, equippedId: id })
  const e2 = E.createVeniceEconomy({ link, storage, seed: 9, nowDay: () => '2026-12-08' })
  assert.equal(e2.snapshot().equippedId, id)
  assert.deepEqual(e2.equip(null), { ok: true, equippedId: null })
  const e3 = E.createVeniceEconomy({ link, storage, seed: 9, nowDay: () => '2026-12-08' })
  assert.equal(e3.snapshot().equippedId, null)
})

test('损坏 JSON 存储安全兜底：不抛错、坏条目过滤、计数钳制、幽灵装备清除', () => {
  for (const raw of ['{oops', 'null', '42', '"str"', '[]']) {
    const storage = memStorage()
    storage.setItem(E.VENICE_STORAGE_KEY, raw)
    const { e } = mkEcon({ storage })
    assert.equal(e.snapshot().owned.length, 0, raw)
  }
  const storage = memStorage()
  storage.setItem(E.VENICE_STORAGE_KEY, JSON.stringify({
    owned: [null, { catalogId: 'nope', count: 3 }, { catalogId: 'mask-bauta', count: 0 },
      { catalogId: 'mask-bauta', count: 2, finish: 'bogus', crest: 'bogus', inscription: 123 }],
    pitySsr: 999, pityUr: -5, mastery: 99, checkInStreak: 99,
    equippedId: 'mask-volto', freeDay: 'garbage', checkInDay: '2026-12-08',
  }))
  const s = mkEcon({ storage }).e.snapshot()
  assert.equal(s.owned.length, 1)
  assert.equal(s.owned[0].count, 2)
  assert.equal(s.owned[0].finish, 'default')
  assert.equal(s.owned[0].crest, 'none')
  assert.equal(s.owned[0].inscription, '')
  assert.equal(s.pitySsr, E.PITY_SSR)
  assert.equal(s.pityUr, 0)
  assert.equal(s.mastery, E.MASTERY_MAX)
  assert.equal(s.checkInStreak, 7)
  assert.equal(s.equippedId, null, '未拥有的装备 id 清除')
  assert.equal(s.freeAvailable, true)
  assert.equal(s.checkInDay, '2026-12-08')
  const hostile = { getItem() { throw new Error('no') }, setItem() { throw new Error('no') } }
  const { e: eh } = mkEcon({ storage: hostile })
  assert.ok(eh.forge('free', 0).ok, '存储读写抛错只记内存')
})

test('充值对接：银庄体验兑换记账；主站钩子 true 才发券，false / 抛错一律取消零发', async () => {
  const { e, link } = mkEcon({ seed: 7 })
  const r = e.rechargeDemo('pack-30')
  assert.ok(r.ok)
  assert.equal(r.demo, true)
  assert.equal(r.tickets, 35)
  assert.equal(link.balance(), 35)
  assert.equal(e.snapshot().demoLedger.length, 1)
  assert.equal(e.rechargeDemo('nope').ok, false)
  const d = await e.exchangeCoins('pack-10')
  assert.ok(d.ok)
  assert.equal(d.demo, true, '未接钩子走体验兑换')
  assert.equal(d.tickets, 10)
  const calls = []
  const paid = mkEcon({ seed: 7, onRecharge: id => { calls.push(id); return true } })
  const pr = await paid.e.exchangeCoins('pack-80')
  assert.ok(pr.ok)
  assert.equal(pr.demo, false)
  assert.equal(pr.tickets, 100)
  assert.deepEqual(calls, ['pack-80'])
  const no = mkEcon({ seed: 7, onRecharge: () => false })
  const nr = await no.e.exchangeCoins('pack-30')
  assert.equal(nr.ok, false)
  assert.equal(nr.reason, 'cancelled')
  assert.equal(no.link.balance(), 0)
  const boom = mkEcon({ seed: 7, onRecharge: () => { throw new Error('x') } })
  const br = await boom.e.exchangeCoins('pack-30')
  assert.equal(br.ok, false)
  assert.equal(br.reason, 'cancelled')
  assert.equal(boom.link.balance(), 0)
  assert.equal((await e.exchangeCoins('nope')).reason, 'unknown-pack')
})

test('resetSession：清空收藏 / 账单 / 存储键，钱包余额不动', () => {
  const storage = memStorage()
  const { e, link } = mkEcon({ seed: 7, tickets: 5, storage })
  e.forge('free', 0)
  e.rechargeDemo('pack-10')
  const bal = link.balance()
  const s = e.resetSession()
  assert.equal(s.owned.length, 0)
  assert.equal(s.demoLedger.length, 0)
  assert.equal(s.totalSpent, 0)
  assert.equal(link.balance(), bal)
  assert.equal(storage.getItem(E.VENICE_STORAGE_KEY), null)
})

// ── 雕塑与场景：双档面数 / Mesh 预算（rig.stats() 实测口径） ──────────────────

const triOf = parts => {
  const g = SC.mergeSculptParts(parts)
  assert.equal(g.index, null, '合批为非索引几何')
  for (const a of ['position', 'normal', 'uv', 'color', 'aMatId']) assert.ok(g.attributes[a], a)
  assert.equal(g.attributes.position.count % 3, 0)
  return g.attributes.position.count / 3
}

test('sculpt 双档部件面数预算：面具 / 琉璃 / 贡多拉 / 神龛 / 吊灯 / 拱桥，移动档全面减半', () => {
  const mo = { baseHex: 0xb3273a, accentHex: 0xf5efe2, glowHex: 0xff6b7a, crest: 'peacock', scale: 1 }
  for (const shape of ['bauta', 'volto', 'colombina', 'solare']) {
    const d = triOf(SC.buildVeniceMaskParts(shape, { ...mo, mobile: false }))
    const m = triOf(SC.buildVeniceMaskParts(shape, { ...mo, mobile: true }))
    assert.ok(d <= 1400 && m <= 650 && m < d, `面具 ${shape} ${d}/${m}`)
  }
  const vo = { baseHex: 0xc97e2d, accentHex: 0xf3d9a4, glowHex: 0xffb35c, scale: 1 }
  for (const shape of ['chalice', 'vase', 'orb']) {
    const d = triOf(SC.buildMuranoVesselParts(shape, { ...vo, mobile: false }))
    const m = triOf(SC.buildMuranoVesselParts(shape, { ...vo, mobile: true }))
    assert.ok(d <= 1100 && m <= 520 && m < d, `琉璃 ${shape} ${d}/${m}`)
  }
  const go = { hullHex: 0x2a2320, seatHex: 0x8e1f3c, accentHex: 0xc8b89a }
  const gd = triOf(SC.buildGondolaParts({ ...go, mobile: false }))
  const gm = triOf(SC.buildGondolaParts({ ...go, mobile: true }))
  assert.ok(gd <= 950 && gm <= 460 && gm < gd, `贡多拉 ${gd}/${gm}`)
  const shrine = m => { const p = SC.buildShrineStandParts(m); return triOf([...p.base, ...p.mask, ...p.aura]) }
  assert.ok(shrine(false) <= 2200 && shrine(true) <= 1000)
  const ch = m => { const p = SC.buildChandelierParts(m); return triOf([...p.frame, ...p.glass]) }
  assert.ok(ch(false) <= 2900 && ch(true) <= 1200)
  assert.ok(triOf(SC.buildRialtoBridgeParts(2.4, 0.7, false)) <= 800)
  assert.ok(triOf(SC.buildRialtoBridgeParts(2.4, 0.7, true)) <= 400)
})

const SCENE_FRAME = { x: -9.5, z: -137, ry: 0, hw: 4.5, hd: 3.5 }
const STAND = { x: -13, z: -132, lx: -3.5, lz: 5.0 }
const PLAYER = { x: -9.5, y: 0, z: -130, yaw: 0 }

test('createVeniceScene 桌面：室外 ≤3k△ / 室内 ≤20k△ 且 ≤10 meshes；出显示半径 0 DC；dispose 干净', () => {
  const rig = createVeniceScene({ frame: SCENE_FRAME, gy: 0, standPos: STAND, mobile: false })
  rig.setVisibility({ inRange: true, inside: false, workshopOpen: false })
  const out = rig.stats()
  assert.ok(out.exteriorTris <= 3000, `室外 ${out.exteriorTris}△`)
  assert.equal(out.visibleMeshes, 2, '室外常驻 2 DC')
  rig.setVisibility({ inRange: true, inside: true, workshopOpen: false })
  const inn = rig.stats()
  assert.ok(inn.interiorTris <= 20000, `室内 ${inn.interiorTris}△`)
  assert.ok(inn.visibleMeshes <= 10, `进店 ${inn.visibleMeshes} meshes`)
  rig.setFurnaceState({ blowing: true, heat01: 0.74, perfectFlash: 1 })
  rig.triggerReveal('UR')
  for (let i = 1; i <= 30; i++) rig.step(1 / 60, i / 60, 0.8, PLAYER)
  rig.setVisibility({ inRange: false, inside: false, workshopOpen: false })
  assert.equal(rig.stats().visibleMeshes, 0)
  rig.dispose()
  assert.equal(rig.group.children.length, 0)
})

test('createVeniceScene 移动：室外 ≤1.5k△ / 室内 ≤10k△ 且 ≤6 meshes；进店藏神龛；揭幕光柱限时', () => {
  const rig = createVeniceScene({ frame: SCENE_FRAME, gy: 0, standPos: STAND, mobile: true })
  rig.setVisibility({ inRange: true, inside: false, workshopOpen: false })
  const out = rig.stats()
  assert.ok(out.exteriorTris <= 1500, `室外 ${out.exteriorTris}△`)
  rig.setVisibility({ inRange: true, inside: true, workshopOpen: false })
  const inn = rig.stats()
  assert.ok(inn.interiorTris <= 10000, `室内 ${inn.interiorTris}△`)
  assert.ok(inn.visibleMeshes <= 6, `进店 ${inn.visibleMeshes} meshes`)
  assert.equal(rig.group.getObjectByName('mld-venice-exterior').visible, false, '移动进店藏室外')
  assert.equal(rig.group.getObjectByName('mld-venice-godray').visible, false, '移动平时不画光束')
  rig.triggerReveal('UR')
  assert.equal(rig.group.getObjectByName('mld-venice-godray').visible, true, '揭幕显现')
  for (let i = 1; i <= 100; i++) rig.step(0.05, i * 0.05, 0.8, PLAYER)
  assert.equal(rig.group.getObjectByName('mld-venice-godray').visible, false, '揭幕结束收回')
  rig.dispose()
  assert.equal(rig.group.children.length, 0)
})

test('英雄圣坛与出游伴灵：挂载 / 卸载 / 带雕塑 dispose 不抛错、Mesh 计数随挂卸增减', () => {
  const rig = createVeniceScene({ frame: SCENE_FRAME, gy: 0, standPos: STAND, mobile: false })
  rig.setVisibility({ inRange: true, inside: true, workshopOpen: false })
  const base = rig.stats().visibleMeshes
  const spec = { shape: 'solare', baseHex: 0xd9a521, accentHex: 0x2b2350, glowHex: 0xffd76a, finishId: 'gold-crackle', crestId: 'sunburst' }
  rig.showHero(spec)
  assert.equal(rig.stats().visibleMeshes, base + 1)
  rig.setHeroAngles(0.5, 0.3)
  rig.setCompanion({ ...spec, shape: 'orb', finishId: 'default', crestId: 'none' })
  assert.equal(rig.stats().visibleMeshes, base + 2)
  rig.step(1 / 60, 1, 0.8, PLAYER)
  rig.showHero(null)
  rig.setCompanion(null)
  assert.equal(rig.stats().visibleMeshes, base)
  rig.showHero(spec)
  rig.setCompanion(spec)
  rig.dispose()
  assert.equal(rig.group.children.length, 0)
})

test('seat 生命周期：isVeniceTourActive / getVeniceTourElapsed 随调用间断启停', () => {
  resetSeat()
  assert.equal(isVeniceTourActive(100), false)
  assert.equal(getVeniceTourElapsed(100), -1)
  const seat = veniceSeat(FRAMES[0], flat)
  seat(100, vec(), vec())
  assert.equal(isVeniceTourActive(100.2), true)
  assert.ok(Math.abs(getVeniceTourElapsed(100.2) - 0.2) < 1e-9)
  assert.equal(isVeniceTourActive(100.6), false, '间断 > 0.5 s 视为离店')
  assert.equal(getVeniceTourElapsed(100.6), -1)
  seat(101, vec(), vec())
  assert.equal(isVeniceTourActive(101), true)
  assert.equal(getVeniceTourElapsed(101), 0, '新一趟从 0 计')
  resetSeat()
})

test('audio Node 无浏览器环境：全接口安全降级不抛错，静音开关仍可用', () => {
  const a = createVeniceAudio()
  a.wake()
  a.setAmbience(true, 0.8)
  a.playMaskChime(3, true)
  a.setBlowHeat(true, 0.74)
  a.setBlowHeat(false, 0)
  a.playStrike('perfect')
  for (const r of ['R', 'SR', 'SSR', 'UR']) a.playReveal(r)
  a.playCoin()
  a.playCraft()
  a.setMuted(true)
  assert.equal(a.isMuted(), true)
  a.setMuted(false)
  assert.equal(a.isMuted(), false)
  a.setAmbience(false, 0)
  a.dispose()
  a.dispose()
})

// ── 全园红线静态自检（与 life/no-blocky、kits/night-lamp 守卫同口径） ─────────

const tsSources = readdirSync(new URL('./', import.meta.url))
  .filter(n => n.endsWith('.ts'))
  .map(n => [n, readFileSync(new URL(n, import.meta.url), 'utf8')])

test('全园红线：不用 mld-toon:night / +lamp 夜灯槽，不用 backdrop-filter 玻璃拟态', () => {
  assert.ok(tsSources.length >= 10)
  for (const [name, src] of tsSources) {
    assert.ok(!src.includes('mld-toon:night'), `${name} 撞 night-lamp 夜灯槽`)
    assert.ok(!src.includes('+lamp'), `${name} 撞 night-lamp 夜灯变体`)
    assert.ok(!src.includes('backdrop-filter'), `${name} 违反笑满天反玻璃拟态铁律`)
  }
})

test('全园红线：无 OctahedronGeometry（no-blocky.test.mjs 判据）', () => {
  const hits = []
  for (const [name, src] of tsSources) {
    src.split('\n').forEach((line, i) => {
      if (/\bOctahedronGeometry\b/.test(line)) hits.push(`${name}:${i + 1} ${line.trim()}`)
    })
  }
  assert.equal(hits.length, 0, `OctahedronGeometry 命中（sculpt.ts 需 IDOK-644 主窗统一改，本测试无权改该文件）：\n${hits.join('\n')}`)
})
