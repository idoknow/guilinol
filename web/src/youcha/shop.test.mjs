import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createShop} from './shop.ts'
import {POUND_CHARGE} from './rules.ts'

const lcg = seed => () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
const DT = 1 / 60

function run(shop, seconds, each) {
  for (let t = 0; t < seconds; t += DT) {
    each?.()
    shop.step(DT)
  }
}

function until(shop, pred, max = 60, each) {
  for (let t = 0; t < max; t += DT) {
    if (pred()) return true
    each?.()
    shop.step(DT)
  }
  return pred()
}

/** 按规矩打完灶台上这一单：炒到香区松手、跟拍捶、倒水到线守火、滤到线、按单配料 */
function playTicket(shop, {burn = false} = {}) {
  const st = shop.station
  const order = () => st.ticket.order
  // 炒
  assert.ok(until(shop, () => st.step === 'roast' && !st.next))
  shop.setStir(0.7)
  shop.press()
  assert.ok(until(shop, () => st.roast.done >= (burn ? 1.2 : 0.83) || st.step !== 'roast'))
  shop.release()
  // 捶
  assert.ok(until(shop, () => st.step === 'pound' && !st.next))
  const p = () => st.pound
  for (const b of p().beats) {
    if (b.heavy) {
      assert.ok(until(shop, () => p().t >= b.at - POUND_CHARGE - 0.08))
      shop.press()
      assert.ok(until(shop, () => p().t >= b.at - 0.01))
      shop.release()
    } else {
      assert.ok(until(shop, () => p().t >= b.at - 0.01))
      shop.press()
      shop.release()
    }
  }
  // 煮
  assert.ok(until(shop, () => st.step === 'boil' && !st.next, 20))
  shop.press()
  assert.ok(until(shop, () => st.boil.water >= st.target))
  shop.release()
  assert.ok(st.boil.waterDone)
  assert.ok(
    until(
      shop,
      () => st.step !== 'boil',
      30,
      () => {
        if (st.boil && st.boil.temp < 0.8 && st.boil.fuel < 0.75) shop.fuel()
      },
    ),
  )
  // 滤
  assert.ok(until(shop, () => st.step === 'strain' && !st.next, 5))
  shop.setTilt(0.6)
  while (st.step === 'strain' && !st.next && !st.strain.over) {
    const i = st.strain.current
    shop.press()
    assert.ok(until(shop, () => st.strain.fills[i] >= 0.92 || st.strain.over))
    shop.release()
    shop.step(DT)
  }
  // 配
  assert.ok(until(shop, () => st.step === 'top' && !st.next, 5))
  for (const w of order().want) assert.equal(shop.topping(w), 'ok')
  if (order().baba) assert.equal(shop.topping('baba'), 'ok')
  assert.ok(until(shop, () => st.step === 'serve' && !st.next, 5))
}

test('一桌从进门到给钱：按规矩打的是好茶', () => {
  const shop = createShop({rng: lcg(7), hour: 19, tide: 1, heat: 1, firstArrival: 0.1})
  const seen = []
  const each = () => seen.push(...shop.drain().map(e => e.type))
  assert.ok(until(shop, () => shop.parties.some(p => p.phase === 'order'), 30, each))
  const party = shop.parties.find(p => p.phase === 'order')
  assert.ok(shop.accept(party.id))
  playTicket(shop)
  assert.ok(shop.serve(party.id))
  assert.equal(party.phase, 'drink')
  assert.ok(['great', 'good'].includes(party.mood), `mood ${party.mood} ${JSON.stringify(shop.station.scores)}`)
  assert.ok(until(shop, () => party.reacted, 5, each))
  assert.ok(party.paid >= party.order.bowls * 8, `paid ${party.paid}`)
  assert.equal(shop.earned, party.paid)
  each()
  for (const t of ['arrive', 'order', 'accept', 'roastDone', 'boilDone', 'ready', 'serve', 'react'])
    assert.ok(seen.includes(t), t)
})

test('炒糊了照样能端，但客人说糊了、钱打折', () => {
  const shop = createShop({rng: lcg(11), hour: 19, tide: 1, heat: 1, firstArrival: 0.1})
  assert.ok(until(shop, () => shop.parties.some(p => p.phase === 'order'), 30))
  const party = shop.parties.find(p => p.phase === 'order')
  shop.accept(party.id)
  playTicket(shop, {burn: true})
  assert.ok(shop.station.scores.roast <= 0.16)
  shop.serve()
  assert.equal(party.remark, '糊了')
})

test('没人接单的客人等到头就走，桌子空出来', () => {
  const shop = createShop({rng: lcg(3), hour: 19, tide: 1, heat: 1, firstArrival: 0.1})
  assert.ok(until(shop, () => shop.parties.some(p => p.phase === 'order'), 30))
  const party = shop.parties.find(p => p.phase === 'order')
  run(shop, 31)
  assert.ok(party.phase === 'leave' || !shop.parties.includes(party))
  assert.ok(party.angry)
  assert.ok(until(shop, () => !shop.parties.includes(party), 30))
})

test('续碗：锅里剩的茶直接滤，跳过炒捶煮', () => {
  // 找一个第一轮就想续的种子
  for (let seed = 1; seed < 60; seed++) {
    const shop = createShop({rng: lcg(seed), hour: 19, tide: 0.3, heat: 0.6, firstArrival: 0.1})
    if (!until(shop, () => shop.parties.some(p => p.phase === 'order'), 30)) continue
    const party = shop.parties.find(p => p.phase === 'order')
    shop.accept(party.id)
    playTicket(shop)
    shop.serve()
    if (!until(shop, () => party.phase === 'ask' || party.phase === 'leave', 6)) continue
    if (party.phase !== 'ask') continue
    const potBefore = shop.station.pot
    assert.ok(potBefore > 0)
    shop.accept(party.id)
    assert.ok(until(shop, () => shop.station.step !== 'idle', 2))
    assert.equal(shop.station.step, 'strain')
    return
  }
  assert.fail('60 个种子里没有想续碗的客人')
})

test('客人等上茶走了：灶台上这一单作废', () => {
  const shop = createShop({rng: lcg(5), hour: 19, tide: 1, heat: 1, firstArrival: 0.1})
  assert.ok(until(shop, () => shop.parties.some(p => p.phase === 'order'), 30))
  const party = shop.parties.find(p => p.phase === 'order')
  shop.accept(party.id)
  assert.ok(until(shop, () => shop.station.step === 'roast', 2))
  shop.drain()
  run(shop, 96)
  const evs = shop.drain().map(e => e.type)
  assert.ok(evs.includes('abort'))
  assert.equal(shop.station.ticket, null)
})
