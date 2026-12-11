// 月老阁灵签祈缘 L0 单测：签库 / 档位 / 保底与连签 / 钱包红线 / 刻锁放灯 / 缘契码 / 巡礼状态机。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { createLocalLink } from '../../play/glol-link.ts'
import { CAPACITY, tourPhase, tourSeat } from './seat.ts'
import {
  BOND_ALPHABET, FORTUNES, MAX_LOCKS, OFFERINGS, RITUAL_COSTS, TIER_LABELS, YUELAO_PROFILE_KEY,
  bondNameHash, cleanText, createTourRitual, createYuelaoService, dayKey, encodeBondCode,
  fortuneById, pairFortune, parseBondCode, parseProfile,
} from './oracle.ts'

const memStorage = () => {
  const m = new Map()
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), _m: m }
}
const BASE = new Date(2026, 11, 7, 12).getTime()
const at = dayOffset => new Date(2026, 11, 7 + dayOffset, 12).getTime()
const setup = ({ storage = memStorage(), rng = () => 0, now = () => BASE, tickets = 0, seed = null } = {}) => {
  if (seed) storage.setItem(YUELAO_PROFILE_KEY, JSON.stringify(seed))
  const link = createLocalLink(storage)
  if (tickets > 0) link.grantTickets(tickets, 'test')
  const svc = createYuelaoService(link, storage, { now, rng })
  return { storage, link, svc }
}

test('签库：36 支、品级配额、签号中文、诗体与文案约束、返券与天象映射', () => {
  assert.equal(FORTUNES.length, 36)
  const counts = { minor: 0, good: 0, great: 0, supreme: 0, mythic: 0 }
  const titles = new Set()
  const elements = new Set(['水月', '青鸾', '红豆', '松风', '金桂', '紫微'])
  const reward = { minor: 0, good: 0, great: 1, supreme: 3, mythic: 8 }
  const sky = { minor: 0, good: 0, great: 1, supreme: 2, mythic: 3 }
  FORTUNES.forEach((f, i) => {
    assert.equal(f.id, i + 1)
    counts[f.tier]++
    assert.equal(f.tierLabel, TIER_LABELS[f.tier])
    assert.equal(Array.from(f.title).length, 4, `title ${f.title}`)
    assert.ok(!titles.has(f.title)); titles.add(f.title)
    assert.match(f.poem, /^.{7}，.{7}。$/u, `poem ${f.id}`)
    const noteLen = Array.from(f.modernNote).length
    assert.ok(noteLen >= 18 && noteLen <= 28, `note ${f.id} 长度 ${noteLen}`)
    assert.ok(f.luckyTrait.length > 0)
    assert.ok(elements.has(f.bondElement))
    assert.equal(f.rewardTickets, reward[f.tier])
    assert.equal(f.skyLevel, sky[f.tier])
    assert.equal(fortuneById(f.id), f)
  })
  assert.deepEqual(counts, { minor: 10, good: 10, great: 6, supreme: 4, mythic: 6 })
  assert.equal(FORTUNES[0].numCn, '第壹签')
  assert.equal(FORTUNES[9].numCn, '第拾签')
  assert.equal(FORTUNES[10].numCn, '第拾壹签')
  assert.equal(FORTUNES[19].numCn, '第贰拾签')
  assert.equal(FORTUNES[30].numCn, '第叁拾壹签')
  assert.equal(FORTUNES[35].numCn, '第叁拾陆签')
  assert.equal(fortuneById(0), null)
  assert.equal(fortuneById(37), null)
  assert.equal(fortuneById(1.5), null)
})

test('档位与价格常量：概率归一、费用、天象增量、免费日限', () => {
  const costs = { free: 0, bamboo: 2, gilt: 8, grand: 25 }
  const boosts = { free: 0, bamboo: 0, gilt: 1, grand: 3 }
  for (const id of Object.keys(OFFERINGS)) {
    const o = OFFERINGS[id]
    assert.equal(o.id, id)
    assert.equal(o.cost, costs[id])
    assert.equal(o.skyBoost, boosts[id])
    const sum = Object.values(o.rates).reduce((a, b) => a + b, 0)
    assert.ok(Math.abs(sum - 1) < 1e-9, `${id} 概率和 ${sum}`)
  }
  assert.equal(OFFERINGS.free.dailyLimit, 1)
  assert.equal(OFFERINGS.gilt.rates.minor, 0)
  assert.equal(OFFERINGS.grand.rates.minor, 0)
  assert.equal(OFFERINGS.grand.rates.good, 0)
  assert.deepEqual(RITUAL_COSTS, { woodPlaque: 5, jadeLock: 15, lotusLantern: 3, skyLantern: 12 })
})

test('seat.ts 只追加：CAPACITY / tourSeat 行为不变，tourPhase 三幕边界正确', () => {
  assert.equal(CAPACITY, 12)
  const eye = new Vector3(), fwd = new Vector3()
  assert.equal(tourSeat(0, eye, fwd, { slot: 0, rideT: 5, stage: 'ride' }), true)
  assert.ok(Math.abs(fwd.length() - 1) < 1e-6)
  assert.equal(tourSeat(0, eye, fwd, { slot: 12 }), false)
  const cases = [[-5, 'incense'], [0, 'incense'], [8.999, 'incense'], [9, 'oracle'], [16.999, 'oracle'], [17, 'lantern'], [26.999, 'lantern'], [27, 'lantern'], [45, 'lantern'], [NaN, 'incense']]
  for (const [t, want] of cases) assert.equal(tourPhase(t), want, `t=${t}`)
})

test('免费签：每日一次、usedFree 标记、跨日恢复、resetDailyForTest', () => {
  let t = BASE
  const { svc, link } = setup({ now: () => t })
  const a = svc.draw('free')
  assert.ok(a.ok)
  assert.equal(a.usedFree, true)
  assert.equal(a.cost, 0)
  assert.equal(a.isNew, true)
  assert.equal(a.achievementUnlocked, 'yuelao.first')
  const b = svc.draw('free')
  assert.deepEqual(b, { ok: false, reason: 'daily_used', need: 0, balance: link.balance() })
  assert.equal(svc.profile().totalDraws, 1)
  svc.resetDailyForTest()
  assert.ok(svc.draw('free').ok)
  t = at(1)
  const c = svc.draw('free')
  assert.ok(c.ok)
  assert.equal(svc.profile().streakDays, 2)
})

test('余额不足：不扣不改；成功后扣费与返券入账', () => {
  const poor = setup({ tickets: 0 })
  assert.deepEqual(poor.svc.draw('bamboo'), { ok: false, reason: 'insufficient_tickets', need: 2, balance: 0 })
  assert.equal(poor.svc.profile().totalDraws, 0)
  const { svc, link } = setup({ tickets: 25, rng: () => 0 })
  const r = svc.draw('grand')
  assert.ok(r.ok)
  assert.equal(r.cost, 25)
  assert.equal(r.fortune.tier, 'great')
  assert.equal(r.reward, 1)
  assert.equal(r.balance, 1)
  assert.equal(link.balance(), 1)
  assert.equal(r.skyLevel, 3)
  assert.equal(svc.profile().grandCount, 1)
  const s = svc.draw('grand')
  assert.deepEqual(s, { ok: false, reason: 'insufficient_tickets', need: 25, balance: 1 })
})

test('天象合成：签面 + 档位增量封顶 3；supreme 返 3 券', () => {
  const hi = setup({ tickets: 100, rng: () => 0.999999 })
  const m = hi.svc.draw('free')
  assert.ok(m.ok)
  assert.equal(m.fortune.tier, 'mythic')
  assert.equal(m.skyLevel, 3)
  assert.equal(m.reward, 8)
  const g = setup({ tickets: 100, rng: () => 0.3 })
  const gilt = g.svc.draw('gilt')
  assert.ok(gilt.ok)
  assert.equal(gilt.fortune.tier, 'great')
  assert.equal(gilt.skyLevel, 2)
  const minor = g.svc.draw('free')
  assert.ok(minor.ok)
  assert.equal(minor.fortune.tier, 'minor')
  assert.equal(minor.skyLevel, 0)
  const sup = setup({ tickets: 100, rng: () => 0.999999, seed: { pityGreat: 9 } })
  const s = sup.svc.draw('bamboo')
  assert.ok(s.ok)
  assert.equal(s.fortune.tier, 'mythic')
  assert.equal(s.reward, 8)
  assert.equal(s.balance, 100 - 2 + 8)
  const sup3 = setup({ tickets: 100, rng: () => 0, seed: { pityGreat: 9 } })
  const s3 = sup3.svc.draw('bamboo')
  assert.ok(s3.ok)
  assert.equal(s3.fortune.tier, 'supreme')
  assert.equal(s3.reward, 3)
  assert.equal(s3.skyLevel, 2)
  assert.equal(s3.balance, 100 - 2 + 3)
})

test('保底：10 抽必出天赐及以上（自然累计），30 抽必出红鸾（种子）', () => {
  const { svc } = setup({ tickets: 100, rng: () => 0 })
  for (let i = 0; i < 9; i++) {
    const r = svc.draw('bamboo')
    assert.ok(r.ok)
    assert.equal(r.fortune.tier, 'minor', `第 ${i + 1} 抽`)
    assert.equal(svc.profile().pityGreat, i + 1)
  }
  const tenth = svc.draw('bamboo')
  assert.ok(tenth.ok)
  assert.equal(tenth.fortune.tier, 'supreme')
  assert.equal(svc.profile().pityGreat, 0)
  assert.equal(svc.profile().pityMythic, 10)
  const seeded = setup({ tickets: 100, rng: () => 0, seed: { pityMythic: 29 } })
  const r = seeded.svc.draw('bamboo')
  assert.ok(r.ok)
  assert.equal(r.fortune.tier, 'mythic')
  assert.equal(seeded.svc.profile().pityMythic, 0)
  assert.equal(seeded.svc.profile().pityGreat, 0)
})

test('连签：跨日 +1、断签重置、7 日首签保底佳偶、3 日红鸾权重 ×1.5', () => {
  const inc = setup({ seed: { streakDays: 2, lastDayKey: dayKey(at(-1)) } })
  assert.ok(inc.svc.draw('free').ok)
  assert.equal(inc.svc.profile().streakDays, 3)
  const brk = setup({ seed: { streakDays: 5, lastDayKey: dayKey(at(-3)) } })
  assert.ok(brk.svc.draw('free').ok)
  assert.equal(brk.svc.profile().streakDays, 1)
  const floor = setup({ rng: () => 0, seed: { streakDays: 6, lastDayKey: dayKey(at(-1)) } })
  floor.link.achievement('yuelao.first')
  const f = floor.svc.draw('free')
  assert.ok(f.ok)
  assert.equal(f.fortune.tier, 'great')
  assert.equal(floor.svc.profile().streakDays, 7)
  assert.equal(f.achievementUnlocked, 'yuelao.streak7')
  // rng=0.98：无加成落在 supreme 段（累积 .985 前），×1.5 后归一化落入 mythic 段。
  const boosted = setup({ rng: () => 0.98, seed: { streakDays: 3, lastDayKey: dayKey(BASE) } })
  const bm = boosted.svc.draw('free')
  assert.ok(bm.ok)
  assert.equal(bm.fortune.tier, 'mythic')
  const plain = setup({ rng: () => 0.98, seed: { streakDays: 1, lastDayKey: dayKey(BASE) } })
  const pm = plain.svc.draw('free')
  assert.ok(pm.ok)
  assert.equal(pm.fortune.tier, 'supreme')
})

test('成就与集签：isNew 去重、集满 36 解锁 all36', () => {
  const { svc } = setup({ tickets: 100, rng: () => 0 })
  const a = svc.draw('bamboo')
  assert.ok(a.ok && a.isNew)
  const b = svc.draw('bamboo')
  assert.ok(b.ok)
  assert.equal(b.isNew, false)
  assert.equal(b.achievementUnlocked, null)
  assert.deepEqual(svc.profile().collectedIds, [1])
  const ids = Array.from({ length: 35 }, (_, i) => i + 1)
  const full = setup({ tickets: 100, rng: () => 0.999999, seed: { collectedIds: ids } })
  full.link.achievement('yuelao.first')
  full.link.achievement('yuelao.mythic')
  full.link.achievement('yuelao.grand')
  const last = full.svc.draw('grand')
  assert.ok(last.ok)
  assert.equal(last.fortune.id, 36)
  assert.equal(last.achievementUnlocked, 'yuelao.all36')
  assert.equal(full.svc.profile().collectedIds.length, 36)
})

test('持久化：跨实例续档、坏 JSON / 脏字段兜底、null 存储只记内存', () => {
  const storage = memStorage()
  const first = setup({ storage, tickets: 10 })
  assert.ok(first.svc.draw('bamboo').ok)
  const second = createYuelaoService(createLocalLink(storage), storage, { now: () => BASE, rng: () => 0 })
  assert.equal(second.profile().totalDraws, 1)
  assert.deepEqual(second.profile().collectedIds, [1])
  assert.equal(second.profile().lastFortuneId, 1)
  storage.setItem(YUELAO_PROFILE_KEY, '{oops')
  const bad = createYuelaoService(createLocalLink(storage), storage)
  assert.equal(bad.profile().totalDraws, 0)
  const mem = setup({ storage: null, tickets: 10 })
  assert.ok(mem.svc.draw('bamboo').ok)
  assert.equal(mem.svc.profile().totalDraws, 1)
  const dirty = parseProfile(JSON.stringify({
    totalDraws: -3, pityGreat: 99, pityMythic: 'x', collectedIds: [1, 1, 0, 37, 'a', 2.5, 36],
    streakDays: -1, lastDayKey: '2026/12/07', freeUsedDayKey: 42, grandCount: 1.9,
    locks: [
      { id: 'a', kind: 'wood', nameA: '甲', nameB: '乙', wish: '愿', emblem: 'moon', createdAt: 1, slotIndex: 0 },
      { id: 'b', kind: 'wood', nameA: '丙', nameB: '丁', wish: '愿', emblem: 'x', createdAt: 2, slotIndex: 0 },
      { id: 'c', kind: 'gold', nameA: 'x', nameB: 'y', wish: 'z', createdAt: 3, slotIndex: 1 },
      { id: 'd', kind: 'jade', nameA: '戊', nameB: '己', wish: '愿', emblem: 'star', createdAt: 4, slotIndex: 16 },
    ],
    lanternsReleased: -2, lastFortuneId: 99,
  }))
  assert.equal(dirty.totalDraws, 0)
  assert.equal(dirty.pityGreat, 9)
  assert.equal(dirty.pityMythic, 0)
  assert.deepEqual(dirty.collectedIds, [1, 36])
  assert.equal(dirty.lastDayKey, '')
  assert.equal(dirty.grandCount, 1)
  assert.equal(dirty.locks.length, 1)
  assert.equal(dirty.locks[0].id, 'a')
  assert.equal(dirty.lanternsReleased, 0)
  assert.equal(dirty.lastFortuneId, null)
  assert.equal(parseProfile(null).totalDraws, 0)
})

test('刻锁：清洗截断防 XSS、空愿拒单不扣、价格、16 枚上限淘汰最旧', () => {
  const { svc, link } = setup({ tickets: 1000 })
  const r = svc.addLock({ kind: 'wood', nameA: '  阿漓<script>  ', nameB: '小桂', wish: '  愿岁岁常相见，年年有今日呀哈哈哈  ', emblem: 'moon' })
  assert.ok(r.ok)
  assert.equal(r.cost, 5)
  assert.equal(r.balance, 995)
  assert.equal(r.lock.nameA, '阿漓script')
  assert.equal(r.lock.wish, '愿岁岁常相见，年年有今日呀哈哈哈')
  assert.equal(Array.from(r.lock.wish).length, 16)
  assert.equal(r.lock.emblem, 'moon')
  assert.equal(r.lock.slotIndex, 0)
  assert.ok(!r.lock.nameA.includes('<'))
  const empty = svc.addLock({ kind: 'jade', nameA: '甲', nameB: '乙', wish: ' < > ', emblem: 'knot' })
  assert.deepEqual(empty, { ok: false, reason: 'empty_wish', balance: 995 })
  const jade = svc.addLock({ kind: 'jade', nameA: '', nameB: '', wish: '平安', emblem: 'star' })
  assert.ok(jade.ok)
  assert.equal(jade.cost, 15)
  assert.equal(jade.lock.nameA, '有缘人')
  assert.equal(jade.lock.slotIndex, 1)
  const firstId = r.lock.id
  for (let i = 0; i < 15; i++) {
    const more = svc.addLock({ kind: 'wood', nameA: `甲${i}`, nameB: `乙${i}`, wish: '长相守', emblem: 'knot' })
    assert.ok(more.ok)
  }
  const p = svc.profile()
  assert.equal(p.locks.length, MAX_LOCKS)
  assert.ok(!p.locks.some(l => l.id === firstId))
  const slots = p.locks.map(l => l.slotIndex)
  assert.equal(new Set(slots).size, MAX_LOCKS)
  for (const s of slots) assert.ok(s >= 0 && s < MAX_LOCKS)
  const poor = setup({ tickets: 4 })
  assert.deepEqual(poor.svc.addLock({ kind: 'wood', nameA: 'a', nameB: 'b', wish: '愿', emblem: 'knot' }), { ok: false, reason: 'insufficient_tickets', need: 5, balance: 4 })
  assert.equal(poor.link.balance(), 4)
  assert.equal(cleanText('a<b>c', 8), 'abc')
})

test('放灯：莲灯 3 券天灯 12 券、愿文清洗与默认、计数持久化、不足不扣', () => {
  const storage = memStorage()
  const { svc, link } = setup({ storage, tickets: 20 })
  const lotus = svc.releaseLantern('lotus', '  愿君安  ')
  assert.deepEqual(lotus, { ok: true, kind: 'lotus', cost: 3, balance: 17, wish: '愿君安' })
  const sky = svc.releaseLantern('sky')
  assert.ok(sky.ok)
  assert.equal(sky.cost, 12)
  assert.equal(sky.balance, 5)
  assert.equal(sky.wish, '愿得一心人')
  assert.equal(svc.profile().lanternsReleased, 2)
  assert.deepEqual(svc.releaseLantern('sky'), { ok: false, reason: 'insufficient_tickets', need: 12, balance: 5 })
  assert.equal(link.balance(), 5)
  const again = createYuelaoService(createLocalLink(storage), storage)
  assert.equal(again.profile().lanternsReleased, 2)
})

test('缘契码：36 签全量往返、校验位拒篡改、大小写宽容、非法签号拒编', () => {
  for (const name of ['阿漓', '小桂', '潘潘', 'Luna', '   spaced  ']) {
    for (let id = 1; id <= 36; id++) {
      const code = encodeBondCode(name, id)
      assert.match(code, /^YL[2-9A-HJ-NP-Z]{4}$/)
      assert.equal(code.length, 6)
      const parsed = parseBondCode(code)
      assert.equal(parsed.valid, true, `${name} ${id} ${code}`)
      assert.equal(parsed.fortuneId, id)
      assert.equal(parsed.hash, bondNameHash(name))
      assert.deepEqual(parseBondCode(code.toLowerCase()), parsed)
    }
  }
  const code = encodeBondCode('阿漓', 12)
  const last = code[5]
  const swapped = code.slice(0, 5) + BOND_ALPHABET[(BOND_ALPHABET.indexOf(last) + 1) % 32]
  assert.equal(parseBondCode(swapped).valid, false)
  assert.equal(parseBondCode(code.slice(0, 5)).valid, false)
  assert.equal(parseBondCode('YL4K90').valid, false)
  assert.equal(parseBondCode('XX4K9M').valid, false)
  assert.equal(parseBondCode('').valid, false)
  assert.throws(() => encodeBondCode('甲', 0), RangeError)
  assert.throws(() => encodeBondCode('甲', 37), RangeError)
  // 手工构造签号位 = 40（>36）的合法校验码：parse 必须拒绝。
  const payload = 40
  let body = 'YL'
  for (let i = 2; i >= 0; i--) body += BOND_ALPHABET[(payload >> (5 * i)) & 31]
  let sum = 0
  for (let i = 0; i < 5; i++) sum += BOND_ALPHABET.indexOf(body[i]) * (i + 1)
  assert.equal(parseBondCode(body + BOND_ALPHABET[sum % 32]).valid, false)
})

test('缘契互测：双向对称稳定、分数 86.0..99.9、无效码与签号给理由', () => {
  const pairs = [['阿漓', 3, '小桂', 27], ['潘潘', 31, 'Luna', 12], ['甲', 1, '乙', 36], ['同名', 8, '同名', 8]]
  for (const [na, fa, nb, fb] of pairs) {
    const ab = pairFortune(na, fa, encodeBondCode(nb, fb))
    const ba = pairFortune(nb, fb, encodeBondCode(na, fa))
    assert.ok(ab.valid && ba.valid)
    assert.equal(ab.score, ba.score)
    assert.equal(ab.title, ba.title)
    assert.equal(ab.tag, ba.tag)
    assert.equal(ab.verse, ba.verse)
    assert.ok(ab.score >= 86.0 && ab.score <= 99.9, `score ${ab.score}`)
    assert.equal(ab.partnerFortune.id, fb)
    assert.equal(ba.partnerFortune.id, fa)
    assert.deepEqual(pairFortune(na, fa, encodeBondCode(nb, fb)), ab)
  }
  let min = 100, max = 0
  for (let i = 0; i < 200; i++) {
    const r = pairFortune(`旅人${i}`, (i % 36) + 1, encodeBondCode(`归人${i * 7}`, ((i * 13) % 36) + 1))
    assert.ok(r.valid)
    min = Math.min(min, r.score)
    max = Math.max(max, r.score)
  }
  assert.ok(min >= 86 && max <= 99.9)
  assert.ok(max > 95, '分数带应覆盖高分段')
  const bad = pairFortune('甲', 3, 'BADCOD')
  assert.equal(bad.valid, false)
  assert.ok(bad.reason.length > 0)
  const badId = pairFortune('甲', 0, encodeBondCode('乙', 5))
  assert.equal(badId.valid, false)
})

test('巡礼状态机：三幕推进、敬香封顶 3、问卜只摇一次、放灯一次、27s 礼成、reset', () => {
  const ritual = createTourRitual()
  assert.deepEqual(ritual.snapshot(), { phase: 'incense', incenseCount: 0, qi: 0, oracleDrawn: false, lanternReleased: false, done: false })
  for (let i = 0; i < 4; i++) ritual.press(2 + i)
  assert.equal(ritual.snapshot().incenseCount, 3)
  assert.equal(ritual.snapshot().qi, 1)
  let draws = 0
  ritual.press(10, () => draws++)
  ritual.press(12, () => draws++)
  assert.equal(draws, 1)
  assert.equal(ritual.snapshot().oracleDrawn, true)
  assert.equal(ritual.snapshot().phase, 'oracle')
  ritual.press(20)
  assert.equal(ritual.snapshot().lanternReleased, true)
  assert.equal(ritual.step(27).done, true)
  ritual.press(10, () => draws++)
  assert.equal(draws, 1)
  for (const t of [-1, 0, 8.999, 9, 16.999, 17, 26.999, 27, 45]) {
    assert.equal(ritual.step(t).phase, tourPhase(t), `t=${t}`)
  }
  ritual.reset()
  assert.deepEqual(ritual.snapshot(), { phase: 'incense', incenseCount: 0, qi: 0, oracleDrawn: false, lanternReleased: false, done: false })
  let called = 0
  ritual.press(11, () => called++)
  assert.equal(called, 1)
})

test('profile() 返回副本：外部改动不污染内部状态', () => {
  const { svc } = setup({ tickets: 100 })
  assert.ok(svc.draw('bamboo').ok)
  svc.addLock({ kind: 'wood', nameA: '甲', nameB: '乙', wish: '愿', emblem: 'knot' })
  const copy = svc.profile()
  copy.collectedIds.push(99)
  copy.locks[0].wish = '改'
  copy.totalDraws = 999
  const fresh = svc.profile()
  assert.deepEqual(fresh.collectedIds, [1])
  assert.equal(fresh.locks[0].wish, '愿')
  assert.equal(fresh.totalDraws, 1)
})