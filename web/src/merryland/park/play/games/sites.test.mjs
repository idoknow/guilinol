import assert from 'node:assert/strict'
import test from 'node:test'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../collision.ts'
import { MLD_SITES } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { homeSpot } from './xiuqiu/rules.ts'
import { gameClaims, RING_SHIFT_MAX, RING_SITE, ringAlong, ringBlocked, ringClear, ringFront, ringLane, ringPost, ringShift, XIUQIU_SITE } from './sites.ts'

/** 离各设施占地（圆 / 旋转盒）的最近距离。 */
function siteGap(x, z) {
  let best = Infinity
  for (const [k, s] of Object.entries(MLD_SITES)) {
    if (/Plaza$/.test(k)) continue
    let d
    if (s.r) d = Math.hypot(x - s.x, z - s.z) - s.r
    else if (s.hw) {
      const rot = s.rot ?? 0
      const dx = x - s.x
      const dz = z - s.z
      const lx = dx * Math.cos(rot) - dz * Math.sin(rot)
      const lz = dx * Math.sin(rot) + dz * Math.cos(rot)
      d = Math.hypot(Math.max(Math.abs(lx) - s.hw, 0), Math.max(Math.abs(lz) - s.hd, 0))
    } else continue
    best = Math.min(best, d)
  }
  return best
}

test('抢绣球：场子、候场位、彩楼都在中国城可走地面上，离设施 ≥ 2 m', () => {
  const c = XIUQIU_SITE.court
  assert.equal(zoneAt(c.at[0], c.at[1]), XIUQIU_SITE.land)
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2
    const x = c.at[0] + Math.sin(a) * c.r
    const z = c.at[1] + Math.cos(a) * c.r
    assert.ok(walkable(x, z, 0.4) && !isWater(x, z), `场边 ${x.toFixed(1)},${z.toFixed(1)}`)
    assert.ok(siteGap(x, z) >= 2)
  }
  for (let i = 0; i < 8; i++) {
    const [x, z] = homeSpot(c, i, 8)
    assert.ok(walkable(x, z, 0.4))
  }
  assert.ok(walkable(c.rack[0], c.rack[1], 1.2), '彩楼底座四周可走（不压建筑）')
})

function checkRing(s) {
  assert.equal(zoneAt(s.counter[0], s.counter[1]), s.land)
  assert.ok(Math.abs(Math.hypot(...s.n) - 1) < 1e-2)
  const [ax, az] = ringAlong(s)
  assert.ok(Math.abs(ax * s.n[0] + az * s.n[1]) < 1e-9)
  const q = getPathQuery()
  for (let i = 0; i < s.lanes; i++) {
    const l = ringLane(s, i)
    assert.ok(walkable(l.x, l.z, 0.4), `站位 ${i}`)
    const hit = q.nearest(l.x, l.z, 10)
    assert.ok(hit && hit.dist < 6, '站位离园路不远')
    for (const p of [0, 1, 2]) {
      const [x, z] = ringPost(s, i, p)
      assert.ok(walkable(x, z, 0.3) && !isWater(x, z))
      const h = q.nearest(x, z, 20)
      const e = q.graph.edges[h.edge]
      assert.ok(h.dist > (e.widthM ?? 4.8) / 2 + 0.5, `签柱 ${i}/${p} 压园路`)
    }
  }
  const back = [s.counter[0] + s.n[0] * s.depth, s.counter[1] + s.n[1] * s.depth]
  assert.ok(walkable(back[0], back[1], 0.5))
  assert.ok(siteGap(...ringFront(s)) >= 2)
  assert.ok(siteGap(...back) >= 2)
}

test('套圈：站位在园路边、柜台与签柱不压园路，后栏在可走地面上（沿路平移范围内逐米复核）', () => {
  for (let off = -RING_SHIFT_MAX; off <= RING_SHIFT_MAX; off += 0.5) checkRing(ringShift(RING_SITE, off))
})

test('套圈：占地里有灯杆就沿路挪到最近空位，挪不开留原位', () => {
  const s = RING_SITE
  assert.equal(ringClear(s, []), s)
  const lamp = { x: s.counter[0] + s.n[0] * 0.2, z: s.counter[1] + s.n[1] * 0.2, r: 0.16 }
  assert.ok(ringBlocked(s, [lamp]))
  const t = ringClear(s, [lamp])
  assert.notEqual(t, s)
  assert.ok(!ringBlocked(t, [lamp]))
  const moved = Math.hypot(t.counter[0] - s.counter[0], t.counter[1] - s.counter[1])
  assert.ok(moved > 4 && moved <= RING_SHIFT_MAX, `挪了 ${moved.toFixed(1)} m`)
  // 离摊很远的灯不挡
  assert.ok(!ringBlocked(s, [{ x: s.counter[0] - s.n[0] * 4, z: s.counter[1] - s.n[1] * 4, r: 0.16 }]))
  // 整排都挡：留原位
  const wall = []
  for (let u = -12; u <= 12; u += 1) {
    const [ax, az] = ringAlong(s)
    wall.push({ x: s.counter[0] + ax * u, z: s.counter[1] + az * u, r: 0.2 })
  }
  assert.equal(ringClear(s, wall), s)
})

test('场地占位：套圈站位 / 签柱 / 后栏、抢绣球场边都在占位里，路边带会绕开', () => {
  const claims = gameClaims()
  const s = RING_SITE
  const inClaim = (x, z) => insideObstacle(x, z, 0, claims) !== null
  for (let i = 0; i < s.lanes; i++) {
    const l = ringLane(s, i)
    assert.ok(inClaim(l.x, l.z), `站位 ${i}`)
    for (const p of [0, 1, 2]) assert.ok(inClaim(...ringPost(s, i, p)), `签柱 ${i}/${p}`)
  }
  assert.ok(inClaim(s.counter[0] + s.n[0] * s.depth, s.counter[1] + s.n[1] * s.depth), '后栏')
  // 回归：dress 求解曾把一盏糖果灯落在站位线外 0.5 m（181.3, −59.4）
  assert.ok(inClaim(181.3, -59.4))
  // 占位不外溢到园路对面
  assert.ok(!inClaim(s.counter[0] - s.n[0] * 4, s.counter[1] - s.n[1] * 4))
  const c = XIUQIU_SITE.court
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    assert.ok(inClaim(c.at[0] + Math.sin(a) * c.r, c.at[1] + Math.cos(a) * c.r), '绣球场边')
  }
})
