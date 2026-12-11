import assert from 'node:assert/strict'
import test from 'node:test'
import { createLocalLink, MLD_TICKET_STORAGE_KEY } from './glol-link.ts'
import { createScoreBoard, mulberry32, npcName, pickSkill, rankScores, rewardFor } from './minigame.ts'

function memStorage() {
  const m = new Map()
  return { map: m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }
}

test('mulberry32 同种子同序列、落在 [0,1)', () => {
  const a = mulberry32(42)
  const b = mulberry32(42)
  const c = mulberry32(43)
  const sa = Array.from({ length: 200 }, a)
  assert.deepEqual(sa, Array.from({ length: 200 }, b))
  assert.notDeepEqual(sa.slice(0, 5), Array.from({ length: 5 }, c))
  assert.ok(sa.every(v => v >= 0 && v < 1))
})

test('rankScores：高分在前，同分同名次，同分按入座顺序', () => {
  const rows = rankScores(new Map([['a', 2], ['b', 5], ['c', 2], ['d', 0]]), ['c', 'a', 'b', 'd'])
  assert.deepEqual(rows, [
    { id: 'b', score: 5, rank: 1 },
    { id: 'c', score: 2, rank: 2 },
    { id: 'a', score: 2, rank: 2 },
    { id: 'd', score: 0, rank: 4 },
  ])
})

test('ScoreBoard 累加并出名次', () => {
  const sb = createScoreBoard(['me', 'n1'])
  sb.add('n1', 2)
  assert.equal(sb.add('me', 3), 3)
  assert.equal(sb.get('n1'), 2)
  assert.equal(sb.rows()[0].id, 'me')
})

test('pickSkill 在合理范围；rewardFor 名次奖券；npcName 稳定', () => {
  const rng = mulberry32(7)
  for (let i = 0; i < 300; i++) {
    const s = pickSkill(rng)
    assert.ok(s.react >= 0.25 && s.react <= 0.7)
    assert.ok(s.aim >= 0.25 && s.aim <= 0.92)
  }
  assert.deepEqual([1, 2, 3, 4, 8].map(r => rewardFor(r, 6)), [5, 3, 2, 1, 1])
  assert.equal(rewardFor(1, 1), 1)
  assert.equal(npcName(3), npcName(3 + 12))
  assert.equal(typeof npcName(-5), 'string')
  // 同局避重：id 撞名就顺延
  const used = new Set()
  for (const id of [3, 15, 27, 3]) used.add(npcName(id, used))
  assert.equal(used.size, 4)
  assert.equal(npcName(3, new Set()), npcName(3))
})

test('本地奖券钱包：持久化、合并别的标签页、坏数据归零', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  assert.equal(link.balance(), 0)
  assert.equal(link.grantTickets(5, 'xiuqiu'), 5)
  assert.equal(JSON.parse(st.map.get(MLD_TICKET_STORAGE_KEY)).tickets, 5)
  // 别的标签页写到 9
  st.setItem(MLD_TICKET_STORAGE_KEY, JSON.stringify({ tickets: 9, ach: ['x'] }))
  assert.equal(link.grantTickets(1, 'ring'), 10)
  assert.equal(link.achievement('first-win'), true)
  assert.equal(link.achievement('first-win'), false)
  assert.deepEqual(createLocalLink(st).balance(), 10)
  st.setItem(MLD_TICKET_STORAGE_KEY, '{bad')
  assert.equal(createLocalLink(st).balance(), 0)
  st.setItem(MLD_TICKET_STORAGE_KEY, JSON.stringify({ tickets: -3 }))
  assert.equal(createLocalLink(st).balance(), 0)
  assert.equal(createLocalLink(null).grantTickets(2, 'x'), 2)
  assert.deepEqual(link.friends(), [])
})

test('同页多个钱包实例共用存储：交替结算不丢奖券、不丢成就、余额读最新', () => {
  const st = memStorage()
  const host = createLocalLink(st)
  const shoot = createLocalLink(st)
  const seals = createLocalLink(st)
  assert.equal(host.grantTickets(4, 'parade'), 4)
  assert.equal(shoot.grantTickets(5, 'shooting'), 9)
  // 印章只解锁成就（不发券）：旧写法会把自己内存里的 0 张写回存储
  assert.equal(seals.achievement('eggs.seals'), true)
  assert.equal(JSON.parse(st.map.get(MLD_TICKET_STORAGE_KEY)).tickets, 9)
  assert.equal(host.balance(), 9)
  assert.equal(host.achievement('merryland.parade.win'), true)
  assert.equal(shoot.grantTickets(2, 'shooting'), 11)
  assert.equal(seals.grantTickets(3, 'eggs.seals'), 14)
  const disk = JSON.parse(st.map.get(MLD_TICKET_STORAGE_KEY))
  assert.equal(disk.tickets, 14)
  assert.deepEqual([...disk.ach].sort(), ['eggs.seals', 'merryland.parade.win'])
  // 别的实例解锁过的成就不再算首次
  assert.equal(shoot.achievement('eggs.seals'), false)
  assert.equal(createLocalLink(st).balance(), 14)
})

test('存储抛错时只记内存', () => {
  const bad = { getItem() { throw new Error('x') }, setItem() { throw new Error('y') } }
  const link = createLocalLink(bad)
  assert.equal(link.grantTickets(3, 'x'), 3)
  assert.equal(link.balance(), 3)
})
