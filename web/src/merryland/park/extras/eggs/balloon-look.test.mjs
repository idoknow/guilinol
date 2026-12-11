// 气球造型与店卡剪影：每款都建得出来、无 NaN、按档缩放；贵档细节（三角数）碾压便宜档；店里每款一张独立剪影。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { BALLOON_CATALOG, TIER_INFO } from './balloon-catalog.ts'
import { createBalloonShapeKit } from './balloon-shapes.ts'
import { balloonSvg } from './balloon-shop-ui.ts'

const tris = obj => {
  let n = 0
  obj.traverse(o => {
    if (!o.isMesh) return
    const g = o.geometry
    n += (g.index ? g.index.count : g.attributes.position.count) / 3
  })
  return n
}
const draws = obj => {
  let n = 0
  obj.traverse(o => {
    if (o.isMesh || o.isSprite) n++
  })
  return n
}

for (const lo of [false, true]) {
  test(`气球造型（${lo ? '手机' : '桌面'}）：14 款都建得出、动作跑得动、无 NaN，体量按档缩放，贵档三角数碾压街口`, () => {
    const kit = createBalloonShapeKit(lo)
    const byTier = { 1: [], 2: [], 3: [], 4: [] }
    for (const item of BALLOON_CATALOG) {
      if (item.bundle) continue
      const v = kit.build(item)
      assert.ok(v.group instanceof THREE.Group)
      assert.equal(v.scale, TIER_INFO[item.tier].scale)
      assert.ok(Math.abs(v.group.scale.x - v.scale) < 1e-6, `${item.id} 根组应按档缩放`)
      assert.ok(v.radius > 0.1 && v.radius < 1.6, `${item.id} 半径 ${v.radius}`)
      assert.ok(Number.isFinite(v.tieY))
      for (let i = 0; i < 30; i++) v.animate(i * 0.1, 0.1, 7)
      v.group.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(v.group)
      assert.ok([box.min.x, box.min.y, box.max.x, box.max.y].every(Number.isFinite), `${item.id} 包围盒有 NaN`)
      const n = tris(v.group)
      assert.ok(n > 0 && n <= (lo ? 2600 : 4200), `${item.id} 三角 ${n}`)
      byTier[item.tier].push(n)
      // 合批：不动的零件按材质并块，手里一颗最多 24 个绘制调用；远端放飞的静态版最多 11 个，三角一个不丢
      assert.ok(draws(v.group) <= 24, `${item.id} 手持 ${draws(v.group)} DC`)
      const still = kit.build(item, true)
      assert.ok(draws(still.group) <= 11, `${item.id} 静态 ${draws(still.group)} DC`)
      assert.equal(tris(still.group), n, `${item.id} 静态版三角数应与手持版一致`)
      const a = new THREE.Box3().setFromObject(kit.build(item).group)
      const b = new THREE.Box3().setFromObject(still.group)
      assert.ok(a.min.distanceTo(b.min) < 0.02 && a.max.distanceTo(b.max) < 0.02, `${item.id} 静态版外形走样`)
    }
    kit.tick(1, 1)
    const avg = t => byTier[t].reduce((s, n) => s + n, 0) / byTier[t].length
    assert.ok(avg(4) > avg(3) && avg(3) > avg(1), `平均三角 ${[1, 2, 3, 4].map(avg).map(Math.round)}`)
    assert.ok(Math.min(...byTier[4]) > Math.max(...byTier[1]), '传世最简单的一款也比街口最复杂的细')
    kit.dispose()
  })
}

test('店卡剪影：每款一张独立 SVG（不回落成圆球），不含 emoji', () => {
  const fallback = balloonSvg({ shape: 'nope', color: 0xff0000, accent: 0 })
  const seen = new Set()
  for (const b of BALLOON_CATALOG) {
    const svg = balloonSvg(b)
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'))
    assert.notEqual(svg, balloonSvg({ ...b, shape: 'nope' }), `${b.id} 回落成默认圆球`)
    assert.ok(!/\p{Extended_Pictographic}/u.test(svg), `${b.id} 不许 emoji`)
    seen.add(svg)
  }
  assert.equal(seen.size, BALLOON_CATALOG.length)
  assert.ok(fallback.includes('<circle'))
})
