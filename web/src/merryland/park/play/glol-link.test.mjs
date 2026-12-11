// glol-link 本地钱包：spendTickets 扣券契约、跨实例合并（granted / spent 各自取大）、旧格式迁移、存储异常兜底。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_TICKET_STORAGE_KEY as KEY, createLocalLink } from './glol-link.ts'

function memStorage() {
  const m = new Map()
  return { map: m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }
}
const disk = st => JSON.parse(st.map.get(KEY))

test('扣券：余额够扣后余额正确、balance 一致；不够返回 null、余额与存储都不变', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  link.grantTickets(5, 'shooting')
  assert.equal(link.spendTickets(2, 'claw'), 3)
  assert.equal(link.balance(), 3)
  assert.deepEqual([disk(st).granted, disk(st).spent, disk(st).tickets], [5, 2, 3])
  const before = st.map.get(KEY)
  assert.equal(link.spendTickets(4, 'claw'), null)
  assert.equal(link.balance(), 3)
  assert.equal(st.map.get(KEY), before)
  assert.equal(link.spendTickets(3, 'claw'), 0, '正好扣光')
  assert.equal(link.spendTickets(1, 'claw'), null)
  assert.equal(createLocalLink(st).balance(), 0, '新实例读到扣后余额')
})

test('扣券：n ≤ 0、非整数、非数一律拒绝，什么都不改', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  link.grantTickets(10, 'x')
  const before = st.map.get(KEY)
  for (const n of [0, -1, -0, 1.5, 0.2, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 2, '2', null, undefined]) {
    assert.equal(link.spendTickets(n, 'x'), null, `n = ${String(n)}`)
  }
  assert.equal(st.map.get(KEY), before)
  assert.equal(link.balance(), 10)
  // 发券非数不再把余额变成 NaN
  assert.equal(link.grantTickets(NaN, 'x'), 10)
  assert.equal(link.grantTickets(Infinity, 'x'), 10)
  assert.equal(link.grantTickets(-3, 'x'), 10)
  assert.equal(link.grantTickets(2.7, 'x'), 12)
})

test('两个实例共用存储：A 发、B 扣，交叉读写后余额 = 发 − 扣，扣减不被「取大」吃掉', () => {
  const st = memStorage()
  const a = createLocalLink(st)
  const b = createLocalLink(st)
  assert.equal(a.grantTickets(5, 'shooting'), 5)
  assert.equal(b.spendTickets(2, 'claw'), 3)
  // A 内存里还是「发 5、花 0」：旧格式取大会把余额顶回 5
  assert.equal(a.balance(), 3)
  assert.equal(a.grantTickets(1, 'ring'), 4)
  assert.equal(b.balance(), 4)
  assert.equal(b.spendTickets(4, 'claw'), 0)
  assert.equal(a.grantTickets(3, 'ring'), 3)
  assert.deepEqual([disk(st).granted, disk(st).spent], [9, 6])
  assert.equal(createLocalLink(st).balance(), 3)
})

test('两个实例先后扣到不足：第二次返回 null，不透支', () => {
  const st = memStorage()
  const a = createLocalLink(st)
  const b = createLocalLink(st)
  a.grantTickets(3, 'x')
  assert.equal(b.balance(), 3) // B 内存也是 3
  assert.equal(a.spendTickets(2, 'claw'), 1)
  assert.equal(b.spendTickets(2, 'claw'), null)
  assert.equal(b.balance(), 1)
  assert.equal(disk(st).spent, 2)
})

test('另一页签写盘落后（存储被旧值覆盖）：内存取大补回，不多不少', () => {
  const st = memStorage()
  const a = createLocalLink(st)
  a.grantTickets(8, 'x')
  a.spendTickets(2, 'claw')
  // 别的页签用更早的快照覆盖了存储
  st.setItem(KEY, JSON.stringify({ granted: 5, spent: 0, ach: ['far'] }))
  assert.equal(a.balance(), 6)
  a.grantTickets(1, 'x')
  assert.deepEqual([disk(st).granted, disk(st).spent, disk(st).ach], [9, 2, ['far']])
})

test('旧格式 { tickets, ach } 无损迁移：tickets 当 granted、spent 0；坏数据兜底 0', () => {
  const st = memStorage()
  st.setItem(KEY, JSON.stringify({ tickets: 12, ach: ['merryland.parade.win'] }))
  const link = createLocalLink(st)
  assert.equal(link.balance(), 12)
  assert.equal(link.achievement('merryland.parade.win'), false)
  assert.equal(link.spendTickets(2, 'claw'), 10)
  const d = disk(st)
  assert.deepEqual([d.granted, d.spent, d.tickets, d.ach], [12, 2, 10, ['merryland.parade.win']])
  for (const bad of ['{bad', 'null', '"7"', '[]', JSON.stringify({ tickets: -3 }), JSON.stringify({ tickets: 'x' })]) {
    st.setItem(KEY, bad)
    assert.equal(createLocalLink(st).balance(), 0, bad)
  }
  // 新格式里花了多少坏了：两个数一起归零，不留 granted 白给余额
  // 缺 granted 但带 spent 的新格式不能退回旧格式拿 tickets 当已发；超安全整数也算坏
  const huge = 2 ** 54
  for (const bad of [{ granted: 9, spent: -1 }, { granted: 9 }, { granted: 9, spent: 'x' }, { granted: null, spent: 0 }, { spent: -1, tickets: 9 }, { spent: 4, tickets: 9 }, { granted: huge + 4, spent: huge }, { granted: 1e20, spent: 0 }]) {
    st.setItem(KEY, JSON.stringify({ ...bad, ach: ['a'] }))
    const fresh = createLocalLink(st)
    assert.equal(fresh.balance(), 0, JSON.stringify(bad))
    assert.equal(fresh.achievement('a'), false, '成就照读')
  }
  // 小数各自向下取整（7 − 1，不是 floor(7.2 − 1.9) = 5）
  st.setItem(KEY, JSON.stringify({ granted: 7.2, spent: 1.9, ach: [] }))
  assert.equal(createLocalLink(st).balance(), 6)
  st.setItem(KEY, JSON.stringify({ tickets: 2 ** 54 }))
  assert.equal(createLocalLink(st).balance(), 0, '旧格式超安全整数也算坏')
})

test('存储读写抛错 / 没有存储：只记内存，扣券契约照旧', () => {
  const bad = { getItem() { throw new Error('x') }, setItem() { throw new Error('y') } }
  for (const st of [bad, null]) {
    const link = createLocalLink(st)
    assert.equal(link.grantTickets(3, 'x'), 3)
    assert.equal(link.spendTickets(2, 'claw'), 1)
    assert.equal(link.spendTickets(2, 'claw'), null)
    assert.equal(link.balance(), 1)
  }
  // 只有写盘失败（配额满）：本实例内存照扣，不透支
  const st = memStorage()
  createLocalLink(st).grantTickets(4, 'x')
  const full = { getItem: k => st.getItem(k), setItem() { throw new Error('quota') } }
  const link = createLocalLink(full)
  assert.equal(link.spendTickets(3, 'claw'), 1)
  assert.equal(link.spendTickets(3, 'claw'), null)
  assert.equal(link.balance(), 1)
})

test('累计数封顶 MAX_SAFE_INTEGER：大额发券后扣券仍精确', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  assert.equal(link.grantTickets(1e20, 'x'), Number.MAX_SAFE_INTEGER)
  assert.equal(link.grantTickets(5, 'x'), Number.MAX_SAFE_INTEGER, '到顶不再加')
  assert.equal(link.spendTickets(2, 'claw'), Number.MAX_SAFE_INTEGER - 2)
  assert.equal(link.spendTickets(2, 'claw'), Number.MAX_SAFE_INTEGER - 4)
  assert.equal(createLocalLink(st).balance(), Number.MAX_SAFE_INTEGER - 4)
})
