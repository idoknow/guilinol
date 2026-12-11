// V2 同班分组：分座（不拆组、整组等下一班、单人补空、容量边界）+ 队位收拢 + 成组比例 + 本班名单。
import assert from 'node:assert/strict'
import test from 'node:test'
import { carMates, GROUP_MIX, planBoarding, playerBatch, publishBatch, queueSlots, rideBatch, rollGroupSize, seatLayout, setRideParty, rideParty } from './ride-groups.ts'

const J = seatLayout('west.journey', 24)
/** 组人数列表 → 队列（组 id 从 0 起；单人 group -1）。 */
const Q = sizes => {
  const q = []
  let id = 0
  sizes.forEach((n, g) => {
    for (let k = 0; k < n; k++) q.push({ id: id++, group: n > 1 ? g : -1 })
  })
  return q
}
const carOf = (s, l = J) => Math.floor(s / l.car)
const rowOf = (s, l = J) => Math.floor((s % l.car) / l.row)
const groupsOf = (q, plan) => {
  const m = new Map()
  for (const p of plan.picks) if (p.group >= 0) m.set(p.group, [...(m.get(p.group) ?? []), ...p.seats])
  return m
}

test('布局：梦幻旅程 6 节 × 2 排 × 2 座；没登记的项目整班一节一排', () => {
  assert.deepEqual(J, { capacity: 24, car: 4, row: 2 })
  assert.deepEqual(seatLayout('china.carousel', 32), { capacity: 32, car: 32, row: 32 })
})

test('不拆组：同组同一节车厢，两人组同一排相邻座', () => {
  const q = Q([1, 2, 3, 2, 4, 1, 2, 3, 2, 1])
  const plan = planBoarding(q, J)
  const seats = plan.picks.flatMap(p => p.seats)
  assert.equal(new Set(seats).size, seats.length, '座号不重复')
  for (const [g, ss] of groupsOf(q, plan)) {
    assert.equal(new Set(ss.map(s => carOf(s))).size, 1, `组 ${g} 同一节`)
    if (ss.length === 2) {
      assert.equal(rowOf(ss[0]), rowOf(ss[1]), `组 ${g} 同一排`)
      assert.equal(Math.abs(ss[0] - ss[1]), 1, `组 ${g} 相邻`)
    }
  }
  // 4 人组占满一节
  const four = [...groupsOf(q, plan).values()].find(ss => ss.length === 4)
  assert.ok(four)
})

test('整组等下一班：放不下的组整组留队，后面的多人组不插队', () => {
  // 21 个单人先占满前 5 节 + 第 6 节 1 座 → 剩 3 座（同一节）；4 人组放不下，后面 2 人组也不能越过它
  const q = Q([...Array(21).fill(1), 4, 2])
  const plan = planBoarding(q, J)
  const fam = q.filter(e => e.group === 21).map(e => e.id)
  const pair = q.filter(e => e.group === 22).map(e => e.id)
  const on = new Set(plan.picks.map(p => p.id))
  assert.ok(fam.every(id => !on.has(id)), '4 人组整组没上')
  assert.ok(pair.every(id => !on.has(id)), '2 人组不越过前面等着的组')
  assert.deepEqual(plan.rest.map(i => q[i].id), [...fam, ...pair], '留队按原队序')
  // 下一班：4 人组排头，整组上
  const next = planBoarding(plan.rest.map(i => q[i]), J)
  assert.deepEqual(next.picks.slice(0, 4).map(p => p.id), fam)
  assert.equal(new Set(next.picks.slice(0, 4).map(p => carOf(p.seats[0]))).size, 1)
})

test('单人补空：大组等下一班时，后面的单人补进空座（只看队首附近）', () => {
  const q = Q([...Array(21).fill(1), 4, 1, 1, 1])
  const plan = planBoarding(q, J)
  assert.equal(plan.picks.length, 24, '单人补满 24 座')
  const fam = new Set(q.filter(e => e.group === 21).map(e => e.id))
  assert.ok(plan.picks.every(p => !fam.has(p.id)))
  // 太靠后的单人不补（队首 capacity + 8 人以外）
  const far = Q([...Array(21).fill(1), ...Array(6).fill(0).map(() => 4), 1])
  const p2 = planBoarding(far, J)
  assert.equal(p2.picks.length, 21, `队尾单人不越过一长串组：${p2.picks.length}`)
})

test('单人补空优先补最满的车厢；两人组找能同排的那节', () => {
  // 单人 → 0 号座；3 人组 → 第 1 节（第 0 节只剩 3 座但不能同排装 3 人时也行，先看最前能装下的）
  const q = Q([1, 2, 1])
  const plan = planBoarding(q, J)
  const s = plan.picks.map(p => p.seats[0])
  assert.equal(s[0], 0)
  assert.deepEqual(plan.picks.filter(p => p.group === 1).map(p => p.seats[0]), [2, 3], '两人组坐第 0 节后排')
  assert.equal(s[3], 1, '单人补第 0 节前排空座')
})

test('容量边界：正好坐满 / 多一人留队 / 空队 / 组比整班还大', () => {
  const full = planBoarding(Q([4, 4, 4, 4, 4, 4]), J)
  assert.equal(full.picks.length, 24)
  assert.equal(full.rest.length, 0)
  const over = planBoarding(Q([4, 4, 4, 4, 4, 4, 1]), J)
  assert.equal(over.picks.length, 24)
  assert.equal(over.rest.length, 1)
  assert.deepEqual(planBoarding([], J), { picks: [], rest: [] })
  // 没登记布局（整班一节）：capacity 6，5 人组 + 2 人组 → 2 人组等下一班，单人补空
  const L = seatLayout('x', 6)
  const p = planBoarding(Q([5, 2, 1]), L)
  assert.deepEqual(p.picks.map(x => x.id), [0, 1, 2, 3, 4, 7])
  assert.deepEqual(p.picks.map(x => x.seats[0]), [0, 1, 2, 3, 4, 5])
  // 组比整班还大：永远放不下也不拆（等着，后面单人照补）
  const big = planBoarding(Q([7, 1]), L)
  assert.deepEqual(big.picks.map(x => x.id), [7])
})

test('玩家带真人同伴（size > 1）占连座、同一节', () => {
  const q = [{ id: 0, group: -1 }, { id: -1, group: 1 << 30, size: 3 }, { id: 1, group: -1 }]
  const plan = planBoarding(q, J)
  const me = plan.picks.find(p => p.id === -1)
  assert.equal(me.seats.length, 3)
  assert.equal(new Set(me.seats.map(s => carOf(s))).size, 1)
})

test('队位：同组往组心收拢，组心与单人仍在整数队位', () => {
  const q = Q([1, 3, 1, 2])
  const s = queueSlots(q)
  assert.equal(s[0], 0)
  assert.equal(s[2], 2, '3 人组组心')
  assert.ok(s[2] - s[1] < 1 && s[3] - s[2] < 1)
  assert.equal(s[4], 4, '单人（玩家）队位不变')
  assert.ok(s[5] > s[4] && s[6] > s[5])
  for (let i = 1; i < s.length; i++) assert.ok(s[i] > s[i - 1], '不交叉')
})

test('成组比例：单人约 1/3，平均 2 人上下', () => {
  assert.ok(Math.abs(GROUP_MIX.reduce((a, [, p]) => a + p, 0) - 1) < 1e-9)
  const n = 1000
  let solo = 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const g = rollGroupSize((i + 0.5) / n)
    if (g === 1) solo++
    sum += g
    assert.ok(g >= 1 && g <= 4)
  }
  assert.ok(Math.abs(solo / n - 0.35) < 0.01)
  assert.ok(sum / n > 1.8 && sum / n < 2.4)
})

test('本班名单：按座找同车厢；玩家组同伴可注入', () => {
  const b = publishBatch('t.ride', J, [
    { seat: 0, kind: 'npc', id: 5, group: 3 },
    { seat: 1, kind: 'npc', id: 6, group: 3 },
    { seat: 2, kind: 'player', id: -1, group: 1 << 30 },
    { seat: 4, kind: 'npc', id: 7, group: -1 },
  ])
  assert.equal(rideBatch('t.ride'), b)
  assert.deepEqual(carMates(b, 2).map(s => s.seat), [0, 1, 2])
  assert.equal(publishBatch('t.ride', J, []).serial, b.serial + 1)
  assert.equal(playerBatch('t.ride'), b, '玩家坐着时后面又放一班，玩家那班名单不变')
  assert.equal(playerBatch('none'), null)
  assert.deepEqual(rideParty(), [])
  setRideParty(() => ['friend-1'])
  assert.deepEqual(rideParty(), ['friend-1'])
  setRideParty(null)
  assert.deepEqual(rideParty(), [])
})
