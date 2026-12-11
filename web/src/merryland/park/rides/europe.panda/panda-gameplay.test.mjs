import assert from 'node:assert/strict'
import test from 'node:test'
import { oneShotGain } from '../../audio/oneshot.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { createPandaAudio, PENTATONIC } from './audio.ts'
import {
  createPandaShow, createPandaVault, formatShareCopy,
  PANDA_ACT_TITLES, PANDA_ECONOMY, PANDA_FORTUNES, PANDA_FRAMES, PANDA_RELICS, PANDA_VAULT_KEY,
} from './gameplay.ts'

// ── 工具 ───────────────────────────────────────────────────────────────────

function mockStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: k => void map.delete(k),
    dump: () => map,
  }
}

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

const summaryB = {
  score: 120, maxCombo: 2, hits: 2, perfects: 1, goods: 1, misses: 13,
  totalNodes: 15, accuracy: 2 / 15, feverTriggered: false, grade: 'B',
}

/** 扫描 seed：找前 n 抽满足谓词的确定性序列（每抽 seed = base + i）。 */
function findSeed(n, pred, vip = false) {
  for (let base = 1; base < 2000; base++) {
    const v = createPandaVault(null)
    const rarities = []
    for (let i = 0; i < n; i++) rarities.push(v.drawRelic(vip, base + i).relic.rarity)
    if (pred(rarities)) return base
  }
  throw new Error('未找到满足条件的 seed')
}

/** 逐帧跑完 36 秒；hit 策略：'perfect' 全完美 / 'none' 全程不按。aimMode: 'track' 追焦 / 'away' 远离。 */
function runShow(opts, { hit = 'perfect', aimMode = 'track' } = {}) {
  const show = createPandaShow(opts)
  const dt = 1 / 60
  const events = []
  const hitResults = []
  const done = new Set()
  for (let f = 0; f <= Math.round(show.duration * 60); f++) {
    const t = f / 60
    if (aimMode === 'track') {
      const next = show.nodes.find(n => n.state === 'pending' || n.state === 'active')
      if (next) {
        const err = next.targetAim - show.aimX
        show.setAim(Math.sign(err) * Math.min(1, Math.abs(err) * 10), 0, dt)
      }
    } else {
      show.setAim(1, 0, dt)
    }
    events.push(...show.step(t, dt))
    if (hit === 'perfect') {
      for (const n of show.nodes) {
        if (n.state === 'active' && !done.has(n.id) && Math.abs(t - n.hitT) < 1e-9) {
          done.add(n.id)
          hitResults.push(show.trigger(t))
        }
      }
    }
  }
  return { show, events, hitResults, summary: show.summary() }
}

// ── 1. 消费扣券与余额不足拦截 ──────────────────────────────────────────────

test('消费：余额够扣成功、不够 ok:false 且一分不扣（联测 createLocalLink）', () => {
  const storage = mockStorage()
  const link = createLocalLink(storage)
  const vault = createPandaVault(storage, () => '2026-12-01')

  assert.equal(link.balance(), 0)
  for (const [buy, need] of [[v => v.buyVipPass(link), 5], [v => v.buyBlessing(link), 3], [v => v.unlockFrame('guilin-jade', link), 2]]) {
    const r = buy(vault)
    assert.equal(r.ok, false)
    assert.equal(r.need, need)
    assert.equal(r.balance, 0)
    assert.equal(link.balance(), 0, '不足时一分不扣')
  }

  link.grantTickets(10, 'test')
  const vip = vault.buyVipPass(link)
  assert.equal(vip.ok, true)
  assert.equal(vip.balance, 5)
  assert.equal(vault.snapshot().vipShows, 1)
  assert.ok(vault.snapshot().unlockedFrames.includes('royal-gold'), '开启 VIP 免费赠帝王鎏金框')

  const blessing = vault.buyBlessing(link)
  assert.equal(blessing.ok, true)
  assert.equal(blessing.balance, 2)

  const frame = vault.unlockFrame('guilin-jade', link)
  assert.equal(frame.ok, true)
  assert.equal(frame.balance, 0)
  assert.equal(vault.snapshot().selectedFrame, 'guilin-jade')

  const poor = vault.unlockFrame('aurora-crown', link)
  assert.equal(poor.ok, false)
  assert.equal(poor.need, 2)
  assert.equal(link.balance(), 0)

  const again = vault.unlockFrame('guilin-jade', link)
  assert.equal(again.ok, true)
  assert.equal(again.already, true)
  assert.equal(link.balance(), 0, '已解锁直接选中，不再扣券')

  const royal = vault.unlockFrame('royal-gold', link)
  assert.equal(royal.ok, true)
  assert.equal(royal.already, true)

  assert.equal(vault.unlockFrame('不存在的框', link).ok, false)
  assert.equal(link.balance(), 0)
  assert.equal(vault.selectFrame('aurora-crown'), false, '未解锁不能选中')
  assert.equal(vault.selectFrame('classic'), true)

  // 持久化：同存储新实例读到同样档案。
  const reloaded = createPandaVault(storage, () => '2026-12-01')
  assert.equal(reloaded.snapshot().vipShows, 1)
  assert.ok(reloaded.snapshot().unlockedFrames.includes('guilin-jade'))
  assert.ok(storage.dump().has(PANDA_VAULT_KEY))
})

test('档案：存储读写抛错静默回落内存，坏数据兜底', () => {
  const broken = { getItem() { throw new Error('boom') }, setItem() { throw new Error('boom') } }
  const vault = createPandaVault(broken, () => '2026-12-01')
  const link = createLocalLink(null)
  link.grantTickets(9, 'test')
  assert.equal(vault.buyVipPass(link).ok, true)
  assert.equal(vault.drawRelic(false, 1).serial, 'PD-001025')

  const bad = mockStorage()
  bad.setItem(PANDA_VAULT_KEY, '{corrupt')
  const v2 = createPandaVault(bad)
  assert.equal(v2.snapshot().rides, 0)
  assert.deepEqual(v2.snapshot().unlockedFrames, ['classic'])
  const v3 = createPandaVault(null)
  assert.equal(v3.snapshot().collectionTotal, 8)
})

// ── 2. 每日叩门 + 连签阶梯 ─────────────────────────────────────────────────

test('叩门：首领 3 券、同日不重复、跨日连签 D1→D3→D7 阶梯奖随首局结算发放', () => {
  let day = '2026-12-01'
  const storage = mockStorage()
  const link = createLocalLink(storage)
  const vault = createPandaVault(storage, () => day)

  assert.equal(vault.canDailyKnock(), true)
  const k1 = vault.recordKnock(link, 7)
  assert.equal(k1.firstToday, true)
  assert.equal(k1.granted, PANDA_ECONOMY.KNOCK_DAILY_REWARD)
  assert.equal(k1.streakDays, 1)
  assert.equal(k1.streakBonus, PANDA_ECONOMY.STREAK_BONUS.d1)
  assert.ok(PANDA_FORTUNES.includes(k1.fortune))
  assert.equal(link.balance(), 3)
  assert.equal(vault.canDailyKnock(), false)

  const k2 = vault.recordKnock(link, 8)
  assert.equal(k2.firstToday, false)
  assert.equal(k2.granted, 0)
  assert.equal(k2.streakDays, 1)
  assert.equal(link.balance(), 3, '同日二次叩门不重复发券')

  day = '2026-12-02'
  assert.equal(vault.recordKnock(link, 9).streakDays, 2)
  day = '2026-12-03'
  const k3 = vault.recordKnock(link, 10)
  assert.equal(k3.streakDays, 3)
  assert.equal(k3.streakBonus, PANDA_ECONOMY.STREAK_BONUS.d3)
  assert.equal(link.balance(), 9)

  // 连签阶梯奖在当日首局结算发放，同日第二局不再发。
  const r1 = vault.settleRun(summaryB, { vip: false, blessed: false, seed: 1 }, link)
  assert.equal(r1.streakBonus, 4)
  assert.equal(r1.tickets, PANDA_ECONOMY.REWARD_BY_GRADE.B + 4)
  const r2 = vault.settleRun(summaryB, { vip: false, blessed: false, seed: 2 }, link)
  assert.equal(r2.streakBonus, 0)
  assert.equal(r2.tickets, PANDA_ECONOMY.REWARD_BY_GRADE.B)

  for (const d of ['2026-12-04', '2026-12-05', '2026-12-06']) {
    day = d
    vault.recordKnock(link, 11)
  }
  day = '2026-12-07'
  const k7 = vault.recordKnock(link, 12)
  assert.equal(k7.streakDays, 7)
  assert.equal(k7.streakBonus, PANDA_ECONOMY.STREAK_BONUS.d7)

  day = '2026-12-09' // 跳过 12-08，连签重置
  const kReset = vault.recordKnock(link, 13)
  assert.equal(kReset.streakDays, 1)
})

// ── 3. 抽卡保底严格性 ──────────────────────────────────────────────────────

test('保底：连续 4 次非 SSR 后第 5 次必出 SSR/UR，出货清零', () => {
  const base = findSeed(4, rs => rs.every(r => r === 'R' || r === 'SR'))
  const vault = createPandaVault(null)
  for (let i = 0; i < 4; i++) {
    const d = vault.drawRelic(false, base + i)
    assert.ok(d.relic.rarity === 'R' || d.relic.rarity === 'SR')
  }
  assert.equal(vault.snapshot().nextSsrIn, 1)
  const fifth = vault.drawRelic(false, base + 4)
  assert.ok(fifth.relic.rarity === 'SSR' || fifth.relic.rarity === 'UR', `第 5 抽实际 ${fifth.relic.rarity}`)
  assert.equal(vault.snapshot().nextSsrIn, PANDA_ECONOMY.PITY_SSR, '出货后保底清零')
})

test('保底：连续 14 次非 UR 后第 15 次必出 UR，双保底清零', () => {
  const base = findSeed(14, rs => rs.every(r => r !== 'UR'))
  const vault = createPandaVault(null)
  for (let i = 0; i < 14; i++) assert.notEqual(vault.drawRelic(false, base + i).relic.rarity, 'UR')
  assert.equal(vault.snapshot().nextUrIn, 1)
  const fifteenth = vault.drawRelic(false, base + 14)
  assert.equal(fifteenth.relic.rarity, 'UR')
  assert.equal(fifteenth.relic.id, 'astral-sovereign')
  const s = vault.snapshot()
  assert.equal(s.nextUrIn, PANDA_ECONOMY.PITY_UR)
  assert.equal(s.nextSsrIn, PANDA_ECONOMY.PITY_SSR)
})

test('保底：200 抽长窗不变量（SSR 间隔 ≤5、UR 间隔 ≤15）+ 确定性 + 编号自增', () => {
  const vault = createPandaVault(null)
  let gapSsr = 0, gapUr = 0, maxGapSsr = 0, maxGapUr = 0
  for (let i = 0; i < 200; i++) {
    const { relic } = vault.drawRelic(i % 3 === 0, 1000 + i)
    gapSsr += 1
    gapUr += 1
    if (relic.rarity === 'SSR' || relic.rarity === 'UR') {
      maxGapSsr = Math.max(maxGapSsr, gapSsr)
      gapSsr = 0
    }
    if (relic.rarity === 'UR') {
      maxGapUr = Math.max(maxGapUr, gapUr)
      gapUr = 0
    }
    const s = vault.snapshot()
    assert.ok(s.pitySsr >= 0 && s.pitySsr <= 4)
    assert.ok(s.pityUr >= 0 && s.pityUr <= 14)
  }
  assert.ok(maxGapSsr <= 5, `SSR 最大间隔 ${maxGapSsr}`)
  assert.ok(maxGapUr <= 15, `UR 最大间隔 ${maxGapUr}`)

  const a = createPandaVault(null), b = createPandaVault(null)
  for (let i = 0; i < 10; i++) {
    const da = a.drawRelic(false, 77 + i), db = b.drawRelic(false, 77 + i)
    assert.equal(da.relic.id, db.relic.id)
    assert.equal(da.serial, db.serial)
  }
  assert.equal(a.drawRelic(false, 1).serial, 'PD-001035')
  const first = createPandaVault(null).drawRelic(false, 1)
  assert.equal(first.serial, 'PD-001025')
  assert.equal(first.isNew, true)
  assert.equal(first.count, 1)
})

test('藏品与相框与灵签目录完整', () => {
  assert.equal(PANDA_RELICS.length, 8)
  const byRarity = { R: 0, SR: 0, SSR: 0, UR: 0 }
  for (const r of PANDA_RELICS) {
    byRarity[r.rarity] += 1
    assert.ok([...r.title].length <= 18, `${r.id} 小传超 18 字`)
    assert.equal(r.palette.length, 2)
    assert.ok(r.palette.every(c => /^#[0-9a-f]{6}$/i.test(c)))
  }
  assert.deepEqual(byRarity, { R: 3, SR: 2, SSR: 2, UR: 1 })
  assert.equal(PANDA_FRAMES.length, 4)
  assert.equal(PANDA_FRAMES[0].id, 'classic')
  assert.equal(PANDA_FRAMES[0].cost, 0)
  assert.equal(PANDA_FORTUNES.length, 12)
  for (const f of PANDA_FORTUNES) {
    assert.ok(['上上签', '大吉签', '福禄签'].includes(f.tier))
    assert.ok([...f.verse].length >= 12 && [...f.verse].length <= 16, `诗句字数 ${f.verse}`)
    assert.ok([...f.tip].length >= 12 && [...f.tip].length <= 18, `小解字数 ${f.tip}`)
  }
})

// ── 4. 36 秒三幕剧全流程 ───────────────────────────────────────────────────

test('三幕剧：节点表 15 枚、三幕时间划分、坐标净空', () => {
  const show = createPandaShow({ vip: false, blessed: false, seed: 42 })
  assert.equal(show.duration, 36)
  assert.equal(show.nodes.length, 15)
  const orbs = show.nodes.filter(n => n.kind === 'orb')
  const mirrors = show.nodes.filter(n => n.kind === 'mirror')
  assert.equal(orbs.length, 12)
  assert.equal(mirrors.length, 3)
  assert.deepEqual(mirrors.map(m => m.hitT), [15.5, 18.5, 21.5])
  assert.deepEqual(mirrors.map(m => m.mirrorIndex), [0, 1, 2])
  assert.equal(orbs.filter(n => n.hitT < 12).length, 4)
  assert.equal(orbs.filter(n => n.hitT >= 12 && n.hitT < 24).length, 5)
  assert.equal(orbs.filter(n => n.hitT >= 24).length, 3)
  for (const n of show.nodes) {
    assert.ok(Math.abs(n.targetAim) <= 0.65)
    if (n.kind === 'orb') {
      // 塔心半径 ≤0.95 m，离螺旋坡（半径 1.64 m）净空 ≥0.69 m，绝不撞身体。
      assert.ok(Math.hypot(n.pos[0], n.pos[2] + 0.12) <= 0.95)
    } else {
      assert.equal(n.pos[2], -3.05, '魔镜挂在镜墙前')
    }
    assert.equal(n.state, 'pending')
    assert.equal(n.hitAt, null)
  }
})

test('普通模式全完美：spawn/act/fever/photo 事件、聚焦加成、SSS 结算', () => {
  const { show, events, hitResults, summary } = runShow({ vip: false, blessed: false, seed: 42 })
  assert.equal(events.filter(e => e.type === 'spawn').length, 15)
  assert.equal(events.filter(e => e.type === 'miss').length, 0)
  const acts = events.filter(e => e.type === 'act')
  assert.deepEqual(acts.map(a => a.act), [0, 1, 2])
  assert.deepEqual(acts.map(a => a.title), [...PANDA_ACT_TITLES])
  assert.equal(events.filter(e => e.type === 'fever').length, 1)
  const photos = events.filter(e => e.type === 'photo-moment')
  assert.equal(photos.length, 1, 'photo-moment 全程仅 1 次')

  assert.equal(hitResults.length, 15)
  assert.ok(hitResults.every(r => r.hit && r.grade === 'perfect'))
  assert.ok(hitResults.some(r => r.focused), '追焦应产生聚焦命中')
  assert.ok(hitResults.some(r => r.feverTriggered), 'FEVER 由命中引爆')
  // 逐击核对计分公式：基础分 × 连击倍率 × 聚焦 1.5。
  for (const r of hitResults) {
    const mult = r.combo >= 12 ? 4 : r.combo >= 8 ? 3 : r.combo >= 5 ? 2 : r.combo >= 3 ? 1.5 : 1
    const base = r.node.kind === 'mirror' ? 180 : 100
    assert.equal(r.points, Math.round(base * mult * (r.focused ? 1.5 : 1)))
  }
  assert.equal(summary.hits, 15)
  assert.equal(summary.perfects, 15)
  assert.equal(summary.misses, 0)
  assert.equal(summary.maxCombo, 15)
  assert.equal(summary.accuracy, 1)
  assert.equal(summary.grade, 'SSS')
  assert.equal(summary.feverTriggered, true)
  assert.ok(show.feverActive)
  assert.ok(show.auroraIntensity > 0.9, '极光强度平滑冲向 1')
})

test('聚焦加成：追焦 run 得分严格高于远离 run（同 seed）', () => {
  const track = runShow({ vip: false, blessed: false, seed: 42 }, { aimMode: 'track' })
  const away = runShow({ vip: false, blessed: false, seed: 42 }, { aimMode: 'away' })
  assert.ok(track.summary.score > away.summary.score)
  assert.ok(away.hitResults.every(r => r.hit && !r.focused), '不按 WASD 也能全部命中，不惩罚休闲玩家')
  assert.equal(away.summary.hits, 15)
})

test('VIP 模式：12 秒自动 FEVER、零输入全 miss、双倍积分', () => {
  const { show, events, summary } = runShow({ vip: true, blessed: false, seed: 42 }, { hit: 'none' })
  assert.equal(summary.misses, 15)
  assert.equal(summary.hits, 0)
  assert.equal(summary.grade, 'B')
  assert.equal(events.filter(e => e.type === 'fever').length, 1)
  assert.equal(events.filter(e => e.type === 'photo-moment').length, 1)
  assert.ok(show.feverActive, 'VIP 无命中也自动引爆')

  const vip = runShow({ vip: true, blessed: false, seed: 42 })
  const normal = runShow({ vip: false, blessed: false, seed: 42 })
  assert.ok(vip.summary.score >= normal.summary.score * 1.9, 'VIP 2× 系数')
})

test('时间窗：perfect ±0.22 / good ±0.55 / 超窗 miss 断连击、空按涟漪与 0.18s 冷却', () => {
  const show = createPandaShow({ vip: false, blessed: false, seed: 5 })
  const first = show.nodes[0]
  const dt = 1 / 60
  for (let f = 0; f <= 60; f++) show.step(f / 60, dt) // 推进到 1s（首节点 3.2s 尚未激活）
  const early = show.trigger(1.0)
  assert.equal(early.hit, false)
  assert.equal(early.ripple, true)
  assert.equal(show.trigger(1.05).ripple, false, '0.18s 防连点冷却')
  assert.equal(show.trigger(1.2).ripple, true)

  // good 窗：hitT + 0.4。
  for (let f = 61; f <= Math.round((first.hitT + 0.4) * 60); f++) show.step(f / 60, dt)
  const good = show.trigger(first.hitT + 0.4)
  assert.equal(good.hit, true)
  assert.equal(good.grade, 'good')
  assert.ok(Math.abs(good.delta - 0.4) < 1e-9)
  assert.equal(show.fever, 0.08)
  assert.equal(show.combo, 1)

  // 空按不断连击。
  const ripple = show.trigger(first.hitT + 0.7)
  assert.equal(ripple.hit, false)
  assert.equal(ripple.ripple, true)
  assert.equal(show.combo, 1, '涟漪不断现有连击')

  // 第二节点完美命中后放任第三节点超窗 → miss 断连击。
  const second = show.nodes[1], third = show.nodes[2]
  for (let f = Math.round((first.hitT + 0.4) * 60) + 1; f <= Math.round(second.hitT * 60); f++) show.step(f / 60, dt)
  const perfect = show.trigger(second.hitT)
  assert.equal(perfect.grade, 'perfect')
  assert.equal(show.combo, 2)
  let missEvents = 0
  for (let f = Math.round(second.hitT * 60) + 1; f <= Math.round((third.hitT + 0.6) * 60); f++) {
    missEvents += show.step(f / 60, dt).filter(e => e.type === 'miss').length
  }
  assert.equal(missEvents, 1)
  assert.equal(third.state, 'missed')
  assert.equal(show.combo, 0, 'miss 断连击')
})

test('结算：PandaRunReceipt 完整、加护双抽、VIP 加奖、4 项成就、royal-gold 自动赠', () => {
  const storage = mockStorage()
  const link = createLocalLink(storage)
  const vault = createPandaVault(storage, () => '2026-12-01')
  link.grantTickets(20, 'test')
  assert.equal(vault.buyVipPass(link).ok, true)

  const { summary } = runShow({ vip: true, blessed: true, seed: 42 })
  assert.equal(summary.grade, 'SSS')
  const receipt = vault.settleRun(summary, { vip: true, blessed: true, seed: 9 }, link)
  assert.equal(receipt.baseTickets, 10)
  assert.equal(receipt.vipBonus, 2)
  assert.equal(receipt.streakBonus, 1, '当日首局连签 D1 奖')
  assert.equal(receipt.tickets, 13)
  assert.equal(receipt.draws.length, 2, '加护签多抽 1 枚')
  assert.ok(receipt.achievements.includes('merryland.panda.first'))
  assert.ok(receipt.achievements.includes('merryland.panda.sss'))
  assert.ok(receipt.achievements.includes('merryland.panda.vip'))
  assert.ok(receipt.topSerial.startsWith('PD-'))
  assert.equal(receipt.frameId, 'classic')
  const s = vault.snapshot()
  assert.equal(s.rides, 1)
  assert.equal(s.bestScore, summary.score)
  assert.equal(s.bestCombo, summary.maxCombo)
  assert.ok(s.unlockedFrames.includes('royal-gold'))
  assert.equal(receipt.balance, link.balance())

  // 成就只解锁一次；同日第二局无连签奖。
  const again = vault.settleRun(summaryB, { vip: false, blessed: false, seed: 3 }, link)
  assert.ok(!again.achievements.includes('merryland.panda.first'))
  assert.equal(again.streakBonus, 0)
  assert.equal(again.draws.length, 1)
})

test('结算：UR 成就由保底 UR 触发', () => {
  const base = findSeed(14, rs => rs.every(r => r !== 'UR'))
  const link = createLocalLink(null)
  const vault = createPandaVault(null, () => '2026-12-01')
  for (let i = 0; i < 14; i++) vault.drawRelic(false, base + i)
  const receipt = vault.settleRun(summaryB, { vip: false, blessed: false, seed: 1 }, link)
  assert.equal(receipt.draws[0].relic.rarity, 'UR')
  assert.ok(receipt.achievements.includes('merryland.panda.ur'))
  assert.ok(receipt.achievements.includes('merryland.panda.first'))
})

// ── 5. 三套分享文案 ────────────────────────────────────────────────────────

test('分享文案：xhs / douyin / moments 均含编号、藏品名、战绩且互不相同', () => {
  const link = createLocalLink(null)
  const vault = createPandaVault(null, () => '2026-12-01')
  const { summary } = runShow({ vip: true, blessed: false, seed: 42 })
  const receipt = vault.settleRun(summary, { vip: true, blessed: false, seed: 9 }, link)
  const copies = ['xhs', 'douyin', 'moments'].map(s => formatShareCopy(receipt, s))
  for (const copy of copies) {
    assert.ok(copy.includes(receipt.topSerial), '含典藏编号')
    assert.ok(copy.includes(receipt.topRelic.name), '含藏品名')
    assert.ok(copy.includes(String(receipt.score)), '含分数')
    assert.ok(copy.includes(receipt.grade), '含评级')
    assert.ok(copy.includes(String(receipt.maxCombo)), '含连击')
    assert.ok(copy.includes('笑满天'), '含桂林兴安笑满天情怀')
  }
  assert.equal(new Set(copies).size, 3)
})

// ── 6. audio.ts：mock 端口 + 假 AudioContext 全接口 ────────────────────────

function fakeParam(value = 0) {
  return {
    value,
    setValueAtTime() { return this },
    linearRampToValueAtTime() { return this },
    exponentialRampToValueAtTime() { return this },
  }
}

function fakeAudioContext() {
  const linkable = () => ({ connect() { return this }, disconnect() {} })
  return {
    currentTime: 0.5,
    sampleRate: 8000,
    state: 'running',
    destination: {},
    createOscillator: () => ({ ...linkable(), type: 'sine', frequency: fakeParam(440), onended: null, start() {}, stop() {}, addEventListener() {} }),
    createGain: () => ({ ...linkable(), gain: fakeParam(1) }),
    createBiquadFilter: () => ({ ...linkable(), type: 'lowpass', Q: fakeParam(1), frequency: fakeParam(350) }),
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => ({ ...linkable(), buffer: null, onended: null, start() {}, stop() {}, addEventListener() {} }),
  }
}

test('audio：mock OneShotPort 下全接口不抛错、距离衰减正确、dispose 释放端口', () => {
  assert.deepEqual([...PENTATONIC], [72, 74, 76, 79, 81, 84, 86, 88, 91, 93])
  const ac = fakeAudioContext()
  const calls = []
  let disposed = 0
  const port = {
    ready: () => true,
    now: () => ac.currentTime,
    play(voice, o = {}) {
      const vel = Math.max(0, Math.min(1, o.vel ?? 1))
      const k = vel * oneShotGain(o.dist, o.refM, o.radiusM)
      calls.push({ o, k })
      if (k <= 0.01) return 0
      voice(ac, { connect() {}, disconnect() {} }, ac.currentTime + 0.005, k)
      return k
    },
    dispose() { disposed += 1 },
  }
  const audio = createPandaAudio({ port })

  audio.knock()
  audio.knock(3)
  audio.knock(30)
  audio.knock(100)
  assert.equal(calls.length, 4)
  assert.equal(calls[0].k, 0.9, '耳边满响（vel 0.9）')
  assert.equal(calls[1].k, 0.9, 'refM 4m 内满响')
  assert.ok(calls[2].k > 0 && calls[2].k < 0.9, '30m 处衰减')
  assert.equal(calls[3].k, 0, '40m 外归零')
  assert.equal(calls[2].o.dist, 30)
  assert.equal(calls[2].o.refM, 4)
  assert.equal(calls[2].o.radiusM, 40)

  const before = calls.length
  audio.resonate(1, 'good', false)
  audio.resonate(10, 'perfect', true)
  audio.resonate(99, 'perfect', true)
  audio.mirrorChime(0)
  audio.mirrorChime(1)
  audio.mirrorChime(2)
  audio.feverBloom()
  audio.vipActivate()
  for (const rarity of ['R', 'SR', 'SSR', 'UR']) audio.relicReveal(rarity)
  audio.ripple()
  assert.equal(calls.length - before, 13, '每次调用恰好排一次音色')
  assert.ok(calls.slice(before).every(c => c.k > 0))

  audio.dispose()
  assert.equal(disposed, 1)
})

test('audio：Node 无浏览器环境下默认端口全接口静默不抛错', () => {
  const audio = createPandaAudio()
  audio.knock()
  audio.knock(12)
  audio.resonate(3, 'perfect', true)
  audio.mirrorChime(2)
  audio.feverBloom()
  audio.vipActivate()
  audio.relicReveal('UR')
  audio.ripple()
  audio.dispose()
})