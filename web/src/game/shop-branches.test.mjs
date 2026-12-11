// 全城分店（shop-branches.ts）：数量、分布、朝向、提车位、铺面落点都是数据，改坐标时这里先拦住明显的错。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BACK,
  branchStorefrontPose,
  FRONT,
  STOREFRONT_BOX,
  storefrontDoorTrigger,
  storefrontLocal,
} from '../play/branch-storefronts.ts'
import {isPointInQuietZone} from './quiet-zones.ts'
import {BRANCH_SITES, alongOf, branchDoorPoint} from './shop-branches.ts'
import {findNearbyShopTrigger, listShops, shopOpensInAnyMode} from './shops.ts'
import {resolveInteraction} from '../walk/interact-arbiter.ts'

test('服饰/电驴/烟铺各 7 家分店、棋牌室 8 家，id 不重复，全部登记进商铺表', () => {
  const ids = new Set(BRANCH_SITES.map(s => s.id))
  assert.equal(ids.size, 29)
  for (const kind of ['clothing', 'ebike', 'smoke'])
    assert.equal(BRANCH_SITES.filter(s => s.kind === kind).length, 7, kind)
  assert.equal(BRANCH_SITES.filter(s => s.kind === 'cards').length, 8, 'cards')
  const shops = new Map(listShops().map(s => [s.shopId, s]))
  for (const s of BRANCH_SITES) {
    const shop = shops.get(s.id)
    assert.ok(shop, s.id)
    assert.equal(shop.kind, s.kind)
    assert.match(shop.displayName, new RegExp(`· ${s.street}店$`))
  }
  // 29 家分店 + 3 家总店 + 乐群路电摩改装店
  assert.equal(listShops().length, 33)
  assert.equal(shopOpensInAnyMode({kind: 'cards'}), true)
  assert.equal(shopOpensInAnyMode({kind: 'smoke'}), true)
  assert.equal(shopOpensInAnyMode({kind: 'clothing'}), false)
  assert.equal(shopOpensInAnyMode({kind: 'ebike'}), false)
})

test('临桂、城北四个品牌都有', () => {
  for (const district of ['临桂', '城北'])
    for (const kind of ['clothing', 'ebike', 'smoke', 'cards'])
      assert.ok(BRANCH_SITES.filter(s => s.district === district && s.kind === kind).length >= 1, `${district} ${kind}`)
})

test('棋牌室门口在游览与闯荡模式都能触发打牌提示', () => {
  const parlor = listShops().find(s => s.kind === 'cards')
  assert.ok(parlor)
  for (const soloEnabled of [false, true]) {
    const decision = resolveInteraction({
      soloEnabled,
      active: true,
      modalOrOverlayBlocked: false,
      crashed: false,
      standingUp: false,
      pickingUpKind: null,
      aboardKind: null,
      inQuietZone: false,
      nearDownedVehicle: null,
      nearShop: {
        shopId: parlor.shopId,
        brandName: parlor.brandName,
        displayName: `打牌 · ${parlor.brandName}`,
        distance: 0.6,
        anyMode: shopOpensInAnyMode(parlor),
      },
      nearServiceBay: null,
      nearVehicle: null,
      nearBoat: null,
    })
    assert.equal(decision.action, 'open_shop')
    assert.equal(decision.label, '打牌 · 桂柳棋牌室')
    assert.equal(decision.shopId, parlor.shopId)
  }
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
    const door = branchDoorPoint(s)
    assert.equal(findNearbyShopTrigger(door.x, door.z, s.y)?.shop.shopId, s.id)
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

/** 点 (x, z) 是否落在铺面碰撞盒里（局部坐标判断）。 */
function insideStorefront(p, x, z, pad = 0) {
  const dx = x - p.x,
    dz = z - p.z
  const lx = dx * p.n[1] - dz * p.n[0],
    lz = dx * p.n[0] + dz * p.n[1]
  return (
    lx > STOREFRONT_BOX.minX - pad &&
    lx < STOREFRONT_BOX.maxX + pad &&
    lz > STOREFRONT_BOX.minZ - pad &&
    lz < STOREFRONT_BOX.maxZ + pad
  )
}

test('每家分店一间贴楼面的铺面：店门正对触发点、门前留空地，不压提车位和试驾点', () => {
  const shops = new Map(listShops().map(s => [s.shopId, s]))
  for (const s of BRANCH_SITES) {
    for (const wall of [
      undefined,
      {distance: s.facade - 0.6, normal: [s.n[0], 0, s.n[1]]},
      {distance: s.facade + 0.7, normal: [s.n[0] * 0.97 - s.n[1] * 0.24, 0, s.n[1] * 0.97 + s.n[0] * 0.24]},
    ]) {
      const p = branchStorefrontPose(s, wall)
      const tag = `${s.id} ${wall ? wall.distance.toFixed(1) : 'facade'}`
      // 局部 +Z 朝马路
      assert.ok(Math.sin(p.yaw) * s.n[0] + Math.cos(p.yaw) * s.n[1] > 0.85, tag)
      // 落位后的进店触发点在店门外 1 m：站在门口（门外 0.3 m）就在触发圈里，触发点不在店身里
      const shop = shops.get(s.id)
      const t = storefrontDoorTrigger(p)
      const front = storefrontLocal(p, 0, FRONT + 0.3)
      assert.ok(Math.hypot(front.x - t.x, front.z - t.z) < shop.triggerRadius - 0.5, tag)
      assert.ok(!insideStorefront(p, t.x, t.z, 0.45), tag)
      // 没实测楼面时（按选址 facade 落位），静态触发点就在店门外 1 m
      if (!wall)
        assert.ok(Math.hypot(shop.triggerPos[0] - t.x, shop.triggerPos[2] - t.z) < 0.05 || s.facade < FRONT + 1, tag)
      if (shop.deliveryBay) assert.ok(!insideStorefront(p, shop.deliveryBay.x, shop.deliveryBay.z, 0.4), `${tag} bay`)
      if (shop.testRideSpawn)
        assert.ok(!insideStorefront(p, shop.testRideSpawn.x, shop.testRideSpawn.z, 0.4), `${tag} ride`)
      // 店身往楼里埋到楼面后至少 1 m
      assert.ok(BACK >= 1, tag)
    }
  }
})

test('楼面法向偏离站点法向超过 30° 时不跟（多半是侧墙），按站点法向落位', () => {
  const s = BRANCH_SITES[0]
  const p = branchStorefrontPose(s, {distance: 3, normal: [-s.n[1], 0, s.n[0]]})
  assert.ok(Math.abs(p.n[0] - s.n[0]) < 1e-9 && Math.abs(p.n[1] - s.n[1]) < 1e-9)
  const [ax, az] = alongOf(s)
  // 局部 +X = alongOf 的反方向（站在门口面朝马路的左手边）
  const q = storefrontLocal(p, 1, 0)
  assert.ok(Math.abs((q.x - p.x) * ax + (q.z - p.z) * az + 1) < 1e-3)
})
