import assert from 'node:assert/strict'
import test from 'node:test'
import { isWater, walkable, zoneAt } from '../../../collision.ts'
import { MLD_SITES } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { homeSpot } from './xiuqiu/rules.ts'
import { RING_SITE, ringAlong, ringFront, ringLane, ringPost, XIUQIU_SITE } from './sites.ts'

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

test('套圈：站位在园路边、柜台与签柱不压园路，后栏在可走地面上', () => {
  const s = RING_SITE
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
})
