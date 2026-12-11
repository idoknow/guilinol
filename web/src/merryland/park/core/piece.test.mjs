// 12-09 不悬空 / 不缺件：大号常驻装饰的托件补进中 / 远子集（含落地支撑链），小灯头不补
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { adoptDecoCarriers, measurePart } from './piece.ts'

const box = new THREE.BoxGeometry(1, 1, 1)
const part = (x, y, z, sx, sy, sz) => ({
  geo: box,
  m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz)),
  color: new THREE.Color(0x888888), phase: 0, owned: false, pat: 0,
})
const group = (key, cell, parts) => ({ key, cx: 0, cz: 0, radius: 10, cell, fringe: null, parts, mid: [], far: [], nearTris: 0, midTris: 0, farTris: 0 })

test('adoptDecoCarriers：大招牌字面补托板 + 立柱进中 / 远子集，小灯头不补', () => {
  const post = measurePart(part(0, 1.5, 0, 0.2, 3, 0.2), false)
  const board = measurePart(part(0, 3.5, 0, 2.4, 1, 0.1), false)
  const pole = measurePart(part(5, 1.5, 0, 0.1, 3, 0.1), false)
  const slab = measurePart(part(-10, 0.5, 0, 6, 1, 6), false)
  const sign = group('pacific/hall', false, [post, board, pole, slab])
  sign.mid = [slab]
  sign.far = [slab]
  const cellSlab = measurePart(part(30, 0.5, 0, 6, 1, 6), false)
  const cell = group('dress/cell:0:0', true, [measurePart(part(20, 1.5, 0, 0.2, 3, 0.2), false), measurePart(part(20, 3.5, 0, 2.4, 1, 0.1), false), cellSlab])
  cell.far = [cellSlab]
  const bare = group('pacific/bare', false, [measurePart(part(40, 1.5, 0, 0.2, 3, 0.2), false), measurePart(part(40, 3.5, 0, 2.4, 1, 0.1), false)])
  const deco = [
    part(0, 3.5, 0.08, 2, 0.6, 0.02), // 招牌字面：贴托板，最长边 2 m
    part(5, 3.2, 0, 0.4, 0.4, 0.4), // 小灯头：0.4 m，不补
    part(20, 3.5, 0.08, 2, 0.6, 0.02), // 网格簇的招牌：只补远子集
    part(40, 3.5, 0.08, 2, 0.6, 0.02), // 本来没有中 / 远圈的簇：不凭空加圈
  ]
  const r = adoptDecoCarriers([sign, cell, bare], deco, () => 0)
  for (const ring of ['mid', 'far']) {
    assert.ok(sign[ring].includes(board), `${ring} 有托板`)
    assert.ok(sign[ring].includes(post), `${ring} 有立柱（托板落地）`)
    assert.ok(!sign[ring].includes(pole), `${ring} 小灯头的杆不补`)
  }
  assert.equal(cell.mid.length, 0, '网格簇没有中圈')
  assert.equal(cell.far.length, 3, '网格簇远子集补托板 + 立柱')
  assert.deepEqual([bare.mid.length, bare.far.length], [0, 0], '没有的圈不加')
  assert.ok(sign.farTris > 0 && sign.midTris > 0 && cell.farTris > 0)
  assert.deepEqual([r.mid, r.far], [2, 4])
  // 再跑一次不重复补
  const again = adoptDecoCarriers([sign, cell, bare], deco, () => 0)
  assert.deepEqual([again.mid, again.far, again.tris], [0, 0, 0])
})
