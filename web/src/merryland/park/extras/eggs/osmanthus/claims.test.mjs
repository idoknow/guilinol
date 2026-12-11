// 彩蛋防薅账本单测（node --experimental-strip-types --test web/src/merryland/park/extras/eggs/osmanthus/claims.test.mjs）
import assert from 'node:assert/strict'
import test from 'node:test'
import { EGG_CLAIM_KEY, EGG_RULES, bjDay, createEggLedger, mergeBook, waitText } from './claims.ts'
import { LUCKY_TREES } from '../../../flora/ambient-life.ts'

const mem = () => {
  const m = new Map()
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), m }
}
/** 北京时间 2026-12-10 hh:mm 的毫秒。 */
const bj = (h, min = 0, d = 10) => Date.UTC(2026, 11, d, h, min) - 8 * 3_600_000
const MIN = 60_000

test('北京时间日界：UTC 15:59 还是当天，16:00 换天', () => {
  assert.equal(bjDay(Date.UTC(2026, 11, 10, 15, 59)), '2026-12-10')
  assert.equal(bjDay(Date.UTC(2026, 11, 10, 16, 0)), '2026-12-11')
})

test('同一棵树连摇 100 次只发 1 次全额', () => {
  const L = createEggLedger(mem(), 'u1')
  let got = 0
  for (let i = 0; i < 100; i++) got += L.claim('tree.gate-outer-east', 20, bj(10) + i * 700).amount
  assert.equal(got, 20)
  const q = L.quote('tree.gate-outer-east', 20, bj(10, 5))
  assert.equal(q.reason, 'wait')
  assert.ok(q.waitMs > 24 * MIN)
})

test('同树递减：全额 → 30 分钟后半额 → 再 30 分钟 1/4 → 之后只看花', () => {
  const L = createEggLedger(mem(), 'u1')
  const t0 = bj(10)
  assert.equal(L.claim('tree.a', 20, t0).amount, 20)
  assert.equal(L.claim('tree.a', 20, t0 + 29 * MIN).amount, 0)
  const r2 = L.claim('tree.a', 20, t0 + 31 * MIN)
  assert.equal(r2.amount, 10)
  assert.equal(r2.reason, 'repeat')
  assert.equal(L.claim('tree.a', 20, t0 + 62 * MIN).amount, 5)
  const r4 = L.claim('tree.a', 20, t0 + 200 * MIN)
  assert.equal(r4.amount, 0)
  assert.equal(r4.reason, 'spent')
})

test('8 棵树一天刷满封顶 160；刷新页面（新实例）账还在', () => {
  const store = mem()
  let t = bj(10)
  let got = 0
  for (let round = 0; round < 6; round++) {
    // 每轮都重建实例（= 刷新页面）
    const L = createEggLedger(store, 'u1')
    for (const tr of LUCKY_TREES) {
      got += L.claim(`tree.${tr.id}`, tr.reward, t).amount
      t += 5_000
    }
    t += 31 * MIN
  }
  assert.equal(got, EGG_RULES.tree.dailyCap)
  assert.equal(createEggLedger(store, 'u1').today(t).tree, EGG_RULES.tree.dailyCap)
})

test('连点 / 瞬移挨棵摇：2 秒内第二次领奖不给券', () => {
  const L = createEggLedger(mem(), 'u1')
  assert.equal(L.claim('tree.a', 20, bj(10)).amount, 20)
  const r = L.claim('tree.b', 20, bj(10) + 500)
  assert.equal(r.amount, 0)
  assert.equal(r.reason, 'rate')
  assert.equal(L.claim('tree.b', 20, bj(10) + 2_500).amount, 20)
})

test('绣球：冷却 40 s，每天最多 10 次', () => {
  const L = createEggLedger(mem(), 'u1')
  let t = bj(11)
  assert.equal(L.claim('xiuqiu', 1, t).amount, 1)
  assert.equal(L.claim('xiuqiu', 1, t + 10_000).reason, 'cool')
  let got = 1
  for (let i = 0; i < 30; i++) {
    t += 41_000
    got += L.claim('xiuqiu', 1, t).amount
  }
  assert.equal(got, EGG_RULES.xiuqiu.dailyCount)
  assert.equal(L.quote('xiuqiu', 1, t + 41_000).reason, 'spent')
})

test('多人同摇一棵树：各算各的；同设备换账号互不影响', () => {
  const store = mem()
  const A = createEggLedger(store, 'alice')
  const B = createEggLedger(store, 'bob')
  assert.equal(A.claim('tree.a', 20, bj(10)).amount, 20)
  assert.equal(B.claim('tree.a', 20, bj(10) + 100).amount, 20)
  assert.equal(A.claim('tree.a', 20, bj(10) + 5_000).amount, 0)
  assert.equal(createEggLedger(store, 'bob').today(bj(10, 1)).total, 20)
})

test('第二天重新开放；改系统时钟回昨天不会再开一天', () => {
  const store = mem()
  const L = createEggLedger(store, 'u1')
  assert.equal(L.claim('tree.a', 20, bj(23, 50)).amount, 20)
  // 往回拨到前一天：按最晚时间算，仍是今天、已领
  assert.equal(createEggLedger(store, 'u1').claim('tree.a', 20, bj(9, 0, 9)).amount, 0)
  // 真到第二天：重新全额
  assert.equal(createEggLedger(store, 'u1').claim('tree.a', 20, bj(8, 0, 11)).amount, 20)
  // 再拨回前一天：照旧按最晚（第二天）算，已领
  assert.equal(createEggLedger(store, 'u1').claim('tree.a', 20, bj(23, 55)).amount, 0)
})

test('两个页签各开一个实例：先后各摇一次只发一次', () => {
  const store = mem()
  const tab1 = createEggLedger(store, 'u1')
  const tab2 = createEggLedger(store, 'u1')
  assert.equal(tab1.claim('tree.a', 20, bj(10)).amount, 20)
  assert.equal(tab2.claim('tree.a', 20, bj(10) + 3_000).amount, 0)
})

test('合并：同天取并集，跨天取新，最晚时间取大', () => {
  const a = { day: '2026-12-10', seen: 5, rows: [['tree.a', 1, 20, 0, 20]] }
  const b = { day: '2026-12-10', seen: 9, rows: [['tree.b', 2, 15, 0, 15], ['tree.a', 1, 20, 0, 20]] }
  const m = mergeBook(a, b)
  assert.equal(m.rows.length, 2)
  assert.equal(m.seen, 9)
  const c = { day: '2026-12-11', seen: 3, rows: [] }
  assert.equal(mergeBook(a, c).day, '2026-12-11')
  assert.equal(mergeBook(a, c).rows.length, 0)
  assert.equal(mergeBook(a, c).seen, 5)
})

test('坏数据兜底：存储里是垃圾也能用，且能写回', () => {
  const store = mem()
  store.setItem(EGG_CLAIM_KEY, '{"u1":{"day":"bad","seen":"x","rows":[1,2]}}')
  const L = createEggLedger(store, 'u1')
  assert.equal(L.claim('tree.a', 20, bj(10)).amount, 20)
  assert.equal(JSON.parse(store.getItem(EGG_CLAIM_KEY)).u1.rows.length, 1)
  const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
  const M = createEggLedger(broken, 'u1')
  assert.equal(M.claim('tree.a', 20, bj(10)).amount, 20)
  assert.equal(M.claim('tree.a', 20, bj(10) + 3_000).amount, 0)
})

test('每条领奖都产出可同步记录（谁 / 来源 / 时间 / 当天 / 实发）', () => {
  const L = createEggLedger(mem(), 'alice')
  L.claim('tree.a', 20, bj(10))
  L.claim('tree.a', 20, bj(10) + 3_000)
  const out = L.drain()
  assert.equal(out.length, 1)
  assert.deepEqual(out[0], { who: 'alice', src: 'tree.a', at: bj(10), day: '2026-12-10', amount: 20, base: 20, nth: 0 })
  assert.equal(L.drain().length, 0)
})

test('等待文案', () => {
  assert.equal(waitText(25 * MIN), '25 分钟')
  assert.equal(waitText(12_300), '13 秒')
})
