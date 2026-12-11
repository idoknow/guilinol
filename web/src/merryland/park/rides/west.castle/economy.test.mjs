import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CASTLE_ACHIEVEMENT, CASTLE_PROFILE_KEY, DAILY_CAP, GRANT_REASON, createCastleEconomy, parseProfile,
} from './economy.ts'
import { TOTAL_ITEMS } from './program.ts'
import { HIT_TICKETS, PERFECT_BONUS } from './stage.ts'

/** 简易奖券 link：行为契约与 createLocalLink 一致。 */
function makeLink(start = 0) {
  let bal = start
  const ach = new Set()
  const grants = []
  return {
    grants,
    ach,
    grantTickets(n, reason) {
      grants.push([n, reason])
      bal += n
      return bal
    },
    spendTickets() {
      return null
    },
    balance: () => bal,
    achievement(id) {
      if (ach.has(id)) return false
      ach.add(id)
      return true
    },
    friends: () => [],
  }
}

function memStorage() {
  const m = new Map()
  return { map: m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) }
}

test('成一关发 1 券入钱包，理由统一；档案按天持久化', () => {
  const link = makeLink(10), store = memStorage()
  const now = () => new Date(2026, 11, 10, 15)
  const eco = createCastleEconomy(link, store, now)
  const g = eco.hit()
  assert.deepEqual(g, { tickets: HIT_TICKETS, capped: false, balance: 10 + HIT_TICKETS })
  assert.deepEqual(link.grants, [[HIT_TICKETS, GRANT_REASON]])
  assert.equal(eco.left(), DAILY_CAP - HIT_TICKETS)
  const saved = JSON.parse(store.getItem(CASTLE_PROFILE_KEY))
  assert.equal(saved.day, '2026-12-10')
  assert.equal(saved.earned, HIT_TICKETS)
  // 同一天重开：从存档接着算
  assert.equal(createCastleEconomy(makeLink(), store, now).left(), DAILY_CAP - HIT_TICKETS)
})

test('日上限防刷：当天发满 24 券后不再发，跨天清零', () => {
  const link = makeLink(), store = memStorage()
  let day = 10
  const eco = createCastleEconomy(link, store, () => new Date(2026, 11, day, 12))
  let total = 0
  for (let i = 0; i < 40; i++) total += eco.hit().tickets
  assert.equal(total, DAILY_CAP)
  const capped = eco.hit()
  assert.equal(capped.tickets, 0)
  assert.equal(capped.capped, true)
  assert.equal(capped.balance, DAILY_CAP)
  assert.equal(eco.finish(TOTAL_ITEMS).grant.tickets, 0, '全中奖励也受日上限')
  assert.equal(link.grants.reduce((s, [n]) => s + n, 0), DAILY_CAP)
  day = 11
  assert.equal(eco.left(), DAILY_CAP)
  assert.equal(eco.hit().tickets, HIT_TICKETS)
})

test('终场：记场次与最好成绩；五关全成 +3 且首次解锁成就', () => {
  const link = makeLink(), store = memStorage()
  const eco = createCastleEconomy(link, store, () => new Date(2026, 11, 10))
  const a = eco.finish(1)
  assert.deepEqual({ ...a }, { hits: 1, best: true, firstPerfect: false, grant: null })
  const b = eco.finish(1)
  assert.equal(b.best, false)
  const c = eco.finish(TOTAL_ITEMS)
  assert.equal(c.best, true)
  assert.equal(c.firstPerfect, true)
  assert.equal(c.grant.tickets, PERFECT_BONUS)
  assert.ok(link.ach.has(CASTLE_ACHIEVEMENT))
  const d = eco.finish(TOTAL_ITEMS)
  assert.equal(d.firstPerfect, false, '成就只点一次')
  assert.equal(d.grant.tickets, PERFECT_BONUS)
  const p = eco.profile()
  assert.equal(p.shows, 4)
  assert.equal(p.best, TOTAL_ITEMS)
  assert.equal(p.perfects, 2)
  assert.equal(eco.finish(99).hits, TOTAL_ITEMS, '越界成绩钳住')
})

test('坏档案兜底：非 JSON / 负数 / 超上限 / 旧日期都不崩', () => {
  const today = '2026-12-10'
  assert.deepEqual(parseProfile('{bad', today), { day: today, earned: 0, shows: 0, best: 0, perfects: 0 })
  assert.deepEqual(parseProfile(null, today), { day: today, earned: 0, shows: 0, best: 0, perfects: 0 })
  const p = parseProfile(JSON.stringify({ day: today, earned: 999, shows: -3, best: 7, perfects: 'x' }), today)
  assert.deepEqual(p, { day: today, earned: DAILY_CAP, shows: 0, best: TOTAL_ITEMS, perfects: 0 })
  assert.equal(parseProfile(JSON.stringify({ day: '2026-12-09', earned: 20, shows: 5 }), today).earned, 0)
  assert.equal(parseProfile(JSON.stringify({ day: '2026-12-09', earned: 20, shows: 5 }), today).shows, 5)
  // 存储抛错也只记内存
  const eco = createCastleEconomy(makeLink(), { getItem() { throw new Error('x') }, setItem() { throw new Error('y') } })
  assert.equal(eco.hit().tickets, HIT_TICKETS)
  assert.equal(createCastleEconomy(makeLink(), null).left(), DAILY_CAP)
})
