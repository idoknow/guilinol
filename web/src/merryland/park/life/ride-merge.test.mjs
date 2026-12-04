/**
 * IDOK-644 大设施骨骼网格合并：静态件桶的程序纹样 aPat 合并后保留（修复前被丢弃，常驻层瓦垄 / 木纹 / 鱼鳞不显示）。
 * 运行：node --test web/src/merryland/park/life/ride-merge.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { mergeRideGeos } from './ride-merge.ts'

const STATIC = 15

function tri(x, pat) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0]), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3))
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(0.5), 3))
  if (pat !== undefined) g.setAttribute('aPat', new THREE.BufferAttribute(new Float32Array([pat, pat, pat]), 1))
  return g
}

test('IDOK-644 乘坐合并：静态件骨的 aPat 合并后还在、逐顶点值不变', () => {
  const geo = mergeRideGeos([{ g: tri(0), bone: 0 }, { g: tri(5, 4), bone: 1 }, { g: tri(10, 3), bone: STATIC }], STATIC)
  assert.ok(geo.hasAttribute('aPat'), '合并后丢了 aPat')
  const pat = [...geo.attributes.aPat.array]
  assert.deepEqual(pat, [0, 0, 0, 0, 0, 0, 3, 3, 3])
  assert.deepEqual([...geo.attributes.aBone.array], [0, 0, 0, 1, 1, 1, STATIC, STATIC, STATIC])
  assert.equal(geo.attributes.position.count, 9)
  assert.equal(geo.attributes.position.getX(6), 10)
  assert.equal(geo.attributes.normal.count, 9)
  assert.equal(geo.attributes.color.count, 9)
})

test('IDOK-644 乘坐合并：运动骨不出纹样（世界坐标纹样会在动的部件上滑动）', () => {
  const geo = mergeRideGeos([{ g: tri(0, 5), bone: 2 }, { g: tri(5), bone: STATIC }], STATIC)
  assert.ok(!geo.hasAttribute('aPat'), '只有运动骨带 aPat 时不该出 aPat 通道')
})

test('IDOK-644 乘坐合并：都没有纹样时不出 aPat（走无纹样材质变体，零额外开销）', () => {
  const geo = mergeRideGeos([{ g: tri(0), bone: 0 }, { g: tri(5), bone: STATIC }], STATIC)
  assert.ok(!geo.hasAttribute('aPat'))
  assert.equal(geo.attributes.position.count, 6)
})
