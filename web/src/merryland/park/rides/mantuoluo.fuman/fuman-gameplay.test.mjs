/**
 * 福满云天 · 完整玩法、商业化钱包/保底/连签、音画演出与顶点区间隔离单测。
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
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
const { createLocalLink } = await import('../../play/glol-link.ts')
const { createFumanAudio, FUMAN_SCALE } = await import('./audio.ts')
const { createFumanPanel } = await import('./panel.ts')
const { downloadBlessingPoster } = await import('./poster.ts')
const {
  FESTIVAL_COST,
  FUMAN_BEAT_TIMES,
  FUMAN_SEALS,
  LANTERN_OFFERINGS,
  PITY_EPIC,
  PITY_LEGEND,
  RESEAL_COST,
  armLanternOffering,
  buyFestival,
  buyReseal,
  createFumanRound,
  createFumanStore,
  defaultFumanProfile,
  drawSeal,
  mulberry32,
  touchDailyStreak,
  unlockedMilestones,
} = await import('./rules.ts')
const { createFumanScene } = await import('./scene.ts')
const { FUMAN_DURATION, fumanPhaseAt } = await import('./seat.ts')
const { default: mod } = await import('./index.ts')

function memStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

test('rules：12 瑞兽百福图鉴、硬保底、夜场加成与每日连签券抵扣', () => {
  assert.equal(FUMAN_SEALS.length, 12)
  assert.equal(FUMAN_SEALS.filter(s => s.rarity === 3).length, 1)

  // 每日连签：第 1 / 3 / 7 天赠鎏金瑞灯券，断签归 1
  let p = defaultFumanProfile()
  const d1 = touchDailyStreak(p, '2026-12-01')
  assert.equal(d1.profile.streakDays, 1)
  assert.equal(d1.streakReward, 1)
  const d1Again = touchDailyStreak(d1.profile, '2026-12-01')
  assert.equal(d1Again.isNewDay, false)
  const d2 = touchDailyStreak(d1.profile, '2026-12-02')
  assert.equal(d2.profile.streakDays, 2)
  const d3 = touchDailyStreak(d2.profile, '2026-12-03')
  assert.equal(d3.profile.streakDays, 3)
  assert.equal(d3.streakReward, 1)
  const gap = touchDailyStreak(d3.profile, '2026-12-10')
  assert.equal(gap.profile.streakDays, 1)

  // 保底验证：九霄金龙御灯（pityStep = 4）5 抽必出传说（PITY_LEGEND = 20）
  let p2 = defaultFumanProfile()
  let gotLegendAt = -1
  for (let i = 1; i <= 5; i++) {
    const res = drawSeal(p2, { tier: 'dragon', night: false, comboBonus: 0, rng: () => 0.999 })
    p2 = res.profile
    assert.ok(res.seal.rarity >= 2, '御灯每抽必出绝品及以上')
    if (res.seal.rarity === 3) gotLegendAt = i
  }
  assert.equal(gotLegendAt, 5, '九霄金龙御灯第 5 抽必触传说硬保底')
  assert.equal(PITY_EPIC, 8)
  assert.equal(PITY_LEGEND, 20)
})

test('rules：共用奖券钱包消费防扣负、鎏金券优先抵扣、续签与万福盛典', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  const store = createFumanStore(st)

  // 余额为 0 且无赠券时：买鎏金灯、续签、盛典全部拒绝且不扣负
  assert.equal(armLanternOffering(store, link, 'gilded').ok, false)
  assert.equal(buyReseal(store, link, { night: false, rng: mulberry32(7) }).ok, false)
  assert.equal(buyFestival(store, link).ok, false)
  assert.equal(link.balance(), 0)

  // 给连签 1 张免费鎏金券 → 供奉鎏金灯优先抵扣券、0 扣奖券
  store.save({ ...store.get(), freeGildedVouchers: 1 })
  const vRes = armLanternOffering(store, link, 'gilded')
  assert.equal(vRes.ok, true)
  assert.equal(vRes.usedVoucher, true)
  assert.equal(vRes.cost, 0)
  assert.equal(store.get().armedTier, 'gilded')
  assert.equal(store.get().freeGildedVouchers, 0)

  // 发 40 券后：买御灯(10) + 同档不重复扣 + 禁止降档白亏 + 续签(2) + 盛典(25) 全部精确扣账
  link.grantTickets(40, 'test')
  const dRes = armLanternOffering(store, link, 'dragon')
  assert.equal(dRes.ok, true)
  assert.equal(dRes.cost, LANTERN_OFFERINGS.dragon.cost)
  assert.equal(link.balance(), 30)

  const dupRes = armLanternOffering(store, link, 'dragon')
  assert.equal(dupRes.ok, false)
  assert.equal(dupRes.reason, 'already-armed')
  assert.equal(link.balance(), 30)

  const downRes = armLanternOffering(store, link, 'plain')
  assert.equal(downRes.ok, false)
  assert.equal(downRes.reason, 'already-higher')
  assert.equal(store.get().armedTier, 'dragon')
  assert.equal(link.balance(), 30)

  const rRes = buyReseal(store, link, { night: true, rng: mulberry32(42) })
  assert.equal(rRes.ok, true)
  assert.equal(rRes.cost, RESEAL_COST)
  assert.ok(rRes.result && rRes.result.seal)

  const balBeforeFest = link.balance()
  const fRes = buyFestival(store, link)
  assert.equal(fRes.ok, true)
  assert.equal(fRes.cost, FESTIVAL_COST)
  assert.equal(link.balance(), balBeforeFest - FESTIVAL_COST)
  assert.equal(store.get().festivalCount, 1)
})

test('rules：乘坐内三幕「采福共振 · 击云钟 · 放天灯」与全阁共鸣返券', () => {
  const ms = unlockedMilestones(defaultFumanProfile())
  const round = createFumanRound({ tier: 'gilded', npcCount: 14, seed: 1234, milestones: ms })
  let t = 0
  let beatIdx = 0
  let bellPressed = false
  let sawGolden = false
  for (let step = 0; step < 370; step++) {
    t = step * 0.1
    const ev = round.step(t, 0.1, Math.sin(t) * 0.8)
    if (ev.goldenAuraTriggered) sawGolden = true
    if (beatIdx < FUMAN_BEAT_TIMES.length && Math.abs(t - FUMAN_BEAT_TIMES[beatIdx]) < 0.08) {
      const p = round.press(t)
      assert.equal(p.kind, 'perfect')
      beatIdx++
    }
    if (!bellPressed && t >= 21.0) {
      const p = round.press(t)
      assert.equal(p.kind, 'bell-launch')
      bellPressed = true
    }
  }
  const snap = round.snapshot(FUMAN_DURATION)
  assert.equal(snap.hits, FUMAN_BEAT_TIMES.length)
  assert.equal(snap.bellStruck, true)
  assert.equal(snap.launched, true)
  assert.ok(snap.score > 500)
  assert.ok(sawGolden || snap.goldenAura)
  assert.ok(round.settleTickets() >= 1)

  // 自动替放：不按 F 到 26.8s 依然优雅自动放飞天灯，不冷场
  const idleRound = createFumanRound({ tier: 'plain', npcCount: 4, seed: 99, milestones: ms })
  let autoFired = false
  for (let step = 0; step < 300; step++) {
    const ev = idleRound.step(step * 0.1, 0.1, 0)
    if (ev.autoLaunch) autoFired = true
  }
  assert.equal(autoFired, true)
})

test('scene：顶点区间动画严格隔离（钟摆/浑天环转绝不扭曲签案与其他建筑件）', () => {
  const mat = new THREE.MeshBasicMaterial()
  const extra = []
  const desk = { x: -131.5, z: -103.5, yaw: 0.4 }
  const screen = { x: -120.5, z: -108.5, yaw: 1.2 }
  const sc = createFumanScene(
    { tier: 'desktop', extra, player: { x: -139.6, z: -104.9 }, agents: [], paths: null, blocked: () => false, toon: { slot: () => mat, make: () => mat } },
    { desk, screen },
  )
  const arch = sc.group.getObjectByName('fuman-arch')
  assert.ok(arch && arch.geometry)
  const pos = arch.geometry.getAttribute('position')
  // 记录最前 100 个建筑墙裙顶点与最末 60 个半窗亭顶点，转动浑天仪 + 撞钟后必须纹丝不动！
  const headBefore = pos.array.slice(0, 300)
  const tailStart = (pos.count - 60) * 3
  const tailBefore = pos.array.slice(tailStart)

  sc.pulseBeat(5)
  sc.strikeBell('dragon', 0.6)
  sc.triggerFestivalBurst()
  for (let i = 0; i < 20; i++) {
    sc.step(0.05, i * 0.05, { night: 0.8, resonance: 0.9, festival: 1, windBias: 0.5, sealGlow: 0, visible: true })
  }

  assert.deepEqual(pos.array.slice(0, 300), headBefore, '静态墙裙顶点被钟摆/环转误改')
  assert.deepEqual(pos.array.slice(tailStart), tailBefore, '半窗亭顶点被浑天仪误改')

  sc.reset()
  sc.dispose()
  assert.equal(extra.length, 0)
  mat.dispose()
})

test('audio / panel / poster / index：Node 无 DOM 安全运行与全流程乘坐接入', () => {
  assert.equal(FUMAN_SCALE.length, 8)
  const audio = createFumanAudio({ context: () => null })
  assert.equal(audio.chime(2, 3), 0)
  assert.equal(audio.cloudBell(5), 0)
  assert.equal(audio.lanternLaunch(2, 4), 0)
  assert.equal(audio.sealStamp(3, 1), 0)
  assert.equal(audio.coinUpgrade(1), 0)
  assert.equal(audio.miss(1), 0)
  audio.dispose()

  const panel = createFumanPanel({
    onClose() {}, onTab() {}, onDownloadPoster() {}, onReseal() {}, onSelectTier() {}, onFestival() {},
  })
  panel.setRideHud({
    active: true, chapterLabel: '一幕 · 圣殿采福', score: 300, combo: 3, houseQi: 0.5,
    goldenAura: false, beatGlow: 0.8, inBeatWindow: true, inBellWindow: false, bellStruck: false, tierLabel: '素雅朱灯',
  })
  panel.setModal(null)
  assert.equal(panel.isModalOpen(), false)
  panel.dispose()
  assert.equal(downloadBlessingPoster({
    sealName: '九霄金龙御印', rarity: 3, rarityLabel: '传说', sealChar: '龙', motif: 'dragon',
    poem: ['一', '二', '三', '四'], serial: 1001, score: 999, combo: 6, totalLanterns: 18,
    night: true, streakDays: 7, albumCount: 12, albumTotal: 12,
  }), false)

  // fumanPhaseAt 覆盖全五段
  const chs = new Set()
  for (let t = 0; t <= FUMAN_DURATION; t += 1) chs.add(fumanPhaseAt(0, t, 'ride').chapter)
  assert.ok(chs.has('atrium') && chs.has('ascend') && chs.has('terrace') && chs.has('descend'))

  // index.ts 全流程乘坐 busy / steer / keys / interact / toast 闭环
  const mat = new THREE.MeshBasicMaterial()
  const rideState = { id: 'mantuoluo.fuman', stage: 'ride', slot: 0 }
  const inst = mod.mount({
    tier: 'desktop',
    extra: [],
    player: { x: -139.6, z: -104.9 },
    agents: [],
    paths: null,
    blocked: () => true,
    ride: () => rideState,
    toon: { slot: () => mat, make: () => mat },
  })
  assert.equal(inst.busy(), true)
  assert.equal(inst.steer(), '驭风引灯')
  assert.ok(inst.keys() && inst.keys().length >= 3)
  inst.step(0.05, 0.05, 0.6)
  inst.axis(0.5, 0)
  inst.step(2.55, 2.6, 0.6)
  assert.equal(inst.interact(), true)
  assert.ok(inst.hud())
  // 到 landed 自动让出 busy 与 steer
  rideState.stage = 'landed'
  inst.step(0.05, 36.1, 0.6)
  assert.equal(inst.busy(), false)
  assert.equal(inst.steer(), null)
  assert.ok(inst.takeToast(), '结单应产出共鸣与出口领签提示')
  inst.dispose()
  mat.dispose()
})
