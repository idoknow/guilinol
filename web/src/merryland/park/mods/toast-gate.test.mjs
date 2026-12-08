import test from 'node:test'
import assert from 'node:assert/strict'
import { createToastGate, toastPrio, toastText } from './host.ts'

test('a. 同刻先推 npc 后推 self：先出 self，显示期间屏蔽 npc，到期后出 npc', () => {
  const g = createToastGate()
  const t0 = 1000
  g.push({ text: '游客 抓到小熊', prio: 'npc' }, t0)
  g.push('奖券不足 · 一局 2 券，余 0', t0)

  assert.deepEqual(g.pull(t0), { text: '奖券不足 · 一局 2 券，余 0', ms: 2600 })
  assert.equal(g.pull(t0 + 1000), null)
  assert.equal(g.pull(t0 + 2599), null)
  assert.deepEqual(g.pull(t0 + 2600), { text: '游客 抓到小熊', ms: 2200 })
  assert.equal(g.pull(t0 + 4000), null)
})

test('b. self 显示期间陆续推 4 条 npc：只留最新 2 条，按序出且间隔 >= npcHold', () => {
  const g = createToastGate()
  const t0 = 5000
  g.push('抓娃娃机 · 首抓免费', t0)
  assert.deepEqual(g.pull(t0), { text: '抓娃娃机 · 首抓免费', ms: 2600 })

  g.push({ text: 'npc-1', prio: 'npc' }, t0 + 200)
  g.push({ text: 'npc-2', prio: 'npc' }, t0 + 400)
  g.push({ text: 'npc-3', prio: 'npc' }, t0 + 600)
  g.push({ text: 'npc-4', prio: 'npc' }, t0 + 800)

  assert.equal(g.pull(t0 + 2000), null)
  assert.deepEqual(g.pull(t0 + 2600), { text: 'npc-3', ms: 2200 })
  assert.equal(g.pull(t0 + 2600 + 1199), null)
  assert.deepEqual(g.pull(t0 + 2600 + 1200), { text: 'npc-4', ms: 2200 })
  assert.equal(g.pull(t0 + 2600 + 2400), null)
})

test('c. npc 显示期间推 self：立即出 self 顶掉 npc', () => {
  const g = createToastGate()
  g.push({ text: '钟楼报时 · 12 点', prio: 'npc' }, 1000)
  assert.deepEqual(g.pull(1000), { text: '钟楼报时 · 12 点', ms: 2200 })

  g.push('奖券不足 · 一局 2 券，余 1', 1200)
  assert.deepEqual(g.pull(1200), { text: '奖券不足 · 一局 2 券，余 1', ms: 2600 })
})

test('d. npc 入队后 5 s 才轮到：超时被丢弃', () => {
  const g = createToastGate()
  g.push('玩家提示 1', 0)
  assert.deepEqual(g.pull(0), { text: '玩家提示 1', ms: 2600 })
  g.push({ text: '过期播报', prio: 'npc' }, 0)

  // 2.5 s 再来一条玩家提示，把 npc 挡到 5.1 s 后才轮到
  g.push('玩家提示 2', 2500)
  assert.deepEqual(g.pull(2500), { text: '玩家提示 2', ms: 2600 })
  assert.equal(g.pull(5100), null)

  // 直接间隔 5 s 后 pull 同样丢弃
  const g2 = createToastGate()
  g2.push({ text: '陈旧播报', prio: 'npc' }, 1000)
  assert.equal(g2.pull(6000), null)
})

test('e. 不填 prio 的字符串与对象视为 self，连续两条每次 pull 各出一条', () => {
  const g = createToastGate()
  g.push('第一条反馈', 100)
  g.push({ text: '第二条反馈' }, 100)

  assert.deepEqual(g.pull(100), { text: '第一条反馈', ms: 2600 })
  assert.deepEqual(g.pull(116), { text: '第二条反馈', ms: 2600 })
  assert.equal(g.pull(132), null)
})

test('f. toastText / toastPrio 对字符串与对象的返回', () => {
  assert.equal(toastText('纯文本'), '纯文本')
  assert.equal(toastPrio('纯文本'), 'self')

  assert.equal(toastText({ text: '省略优先级' }), '省略优先级')
  assert.equal(toastPrio({ text: '省略优先级' }), 'self')

  assert.equal(toastText({ text: '显式玩家', prio: 'self' }), '显式玩家')
  assert.equal(toastPrio({ text: '显式玩家', prio: 'self' }), 'self')

  assert.equal(toastText({ text: 'NPC 播报', prio: 'npc' }), 'NPC 播报')
  assert.equal(toastPrio({ text: 'NPC 播报', prio: 'npc' }), 'npc')
})

test('g. reset 清空排队提示与冷却状态', () => {
  const g = createToastGate()
  g.push('玩家提示', 1000)
  g.push({ text: '排队播报', prio: 'npc' }, 1000)
  assert.deepEqual(g.pull(1000), { text: '玩家提示', ms: 2600 })

  g.reset()
  assert.equal(g.pull(1100), null)
  g.push({ text: '复位后新播报', prio: 'npc' }, 1100)
  assert.deepEqual(g.pull(1100), { text: '复位后新播报', ms: 2200 })
})
