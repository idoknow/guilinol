// 全城分店（shop-branches.ts）：数量、分布、朝向、提车位、灯箱落点都是数据，改坐标时这里先拦住明显的错。
import assert from 'node:assert/strict'
import test from 'node:test'
import {branchSignPose} from '../play/branch-signs.ts'
import {isPointInQuietZone} from './quiet-zones.ts'
import {BRANCH_SITES, alongOf} from './shop-branches.ts'
import {findNearbyShopTrigger, listShops} from './shops.ts'

test('三个品牌各 7 家分店，id 不重复，全部登记进商铺表', () => {
  const ids = new Set(BRANCH_SITES.map(s => s.id))
  assert.equal(ids.size, 21)
  for (const kind of ['clothing', 'ebike', 'smoke'])
    assert.equal(BRANCH_SITES.filter(s => s.kind === kind).length, 7, kind)
  const shops = new Map(listShops().map(s => [s.shopId, s]))
  for (const s of BRANCH_SITES) {
    const shop = shops.get(s.id)
    assert.ok(shop, s.id)
    assert.equal(shop.kind, s.kind)
    assert.match(shop.displayName, new RegExp(`· ${s.street}店$`))
  }
  assert.equal(listShops().length, 24)
})

test('临桂、城北三个品牌都有', () => {
  for (const district of ['临桂', '城北'])
    for (const kind of ['clothing', 'ebike', 'smoke'])
      assert.ok(BRANCH_SITES.filter(s => s.district === district && s.kind === kind).length >= 1, `${district} ${kind}`)
})

test('均匀分布：同类店相距 ≥ 2 km，离十字街总店 ≥ 600 m，不在学校安静区', () => {
  for (const a of BRANCH_SITES) {
    assert.ok(!isPointInQuietZone(a.x, a.z), a.id)
    assert.ok(Math.hypot(a.x + 880, a.z + 170) >= 600, a.id)
    for (const b of BRANCH_SITES)
      if (a !== b && a.kind === b.kind) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 2000, `${a.id} ↔ ${b.id}`)
  }
})

test('店门朝马路、单位法向；站在圈里能进店，提车位在圈外 ≥ 2.8 m', () => {
  const shops = new Map(listShops().map(s => [s.shopId, s]))
  for (const s of BRANCH_SITES) {
    assert.ok(Math.abs(Math.hypot(...s.n) - 1) < 1e-3, s.id)
    const shop = shops.get(s.id)
    // facingYaw 让 -Z 朝 n
    assert.ok(
      Math.abs(-Math.sin(shop.facingYaw) - s.n[0]) < 1e-3 && Math.abs(-Math.cos(shop.facingYaw) - s.n[1]) < 1e-3,
      s.id,
    )
    assert.equal(findNearbyShopTrigger(s.x, s.z, s.y)?.shop.shopId, s.id)
    if (s.kind === 'ebike') {
      assert.ok(shop.deliveryBay && shop.testRideSpawn, s.id)
      const bay = Math.hypot(shop.deliveryBay.x - s.x, shop.deliveryBay.z - s.z)
      assert.ok(bay >= 2.8 && bay > shop.triggerRadius + 0.5, `${s.id} bay ${bay}`)
      // 试驾点在马路一侧
      const t = shop.testRideSpawn
      assert.ok((t.x - s.x) * s.n[0] + (t.z - s.z) * s.n[1] > 3, `${s.id} ride`)
    } else assert.equal(shop.deliveryBay, undefined)
  }
})

test('灯箱立在店门和楼面之间、店门左手边，不挡触发圈和提车位', () => {
  for (const s of BRANCH_SITES) {
    const p = branchSignPose(s)
    const back = -((p.x - s.x) * s.n[0] + (p.z - s.z) * s.n[1])
    assert.ok(back >= 1 && back <= Math.max(1, s.facade - 0.5), `${s.id} back ${back}`)
    const [ax, az] = alongOf(s)
    assert.ok((p.x - s.x) * ax + (p.z - s.z) * az < -1.5, s.id)
    assert.ok(Math.hypot(p.x - s.x, p.z - s.z) > 2.2, s.id)
  }
})
