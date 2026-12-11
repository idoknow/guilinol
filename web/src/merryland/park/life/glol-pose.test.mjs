// 烘焙人形 CPU 摆姿底稿、摆肢、末端求位与模板共享出口单测。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import { armOnSide, figureGeometry, figureRest, posedTip, swingLimbs } from './glol-bake.ts'
import { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE } from './guest-codes.ts'

const EPS = 1e-5
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) <= EPS, `${label}: ${a} !== ${b}`)
const LEG_N = [3 / 13, 4 / 13, 12 / 13]

/** 构造最小非索引三角汤：躯干(0) + 右腿(1) + 左腿(2) + 右臂(3) + 可选左臂(4)。 */
function makeDummyFigure({ includeLeftArm = true } = {}) {
  const pos = []
  const nor = []
  const col = []
  const aLimb = []
  const pushTri = (pts, n, c, pv, code) => {
    for (const p of pts) {
      pos.push(p[0], p[1], p[2])
      nor.push(n[0], n[1], n[2])
      col.push(c[0], c[1], c[2])
      aLimb.push(pv[0], pv[1], pv[2], code * 10)
    }
  }
  // 0..2 躯干（头顶 y = 1.72）
  pushTri([[0, 1.72, 0], [-0.15, 1.0, 0.05], [0.15, 1.0, 0.05]], [0, 0, 1], [0.8, 0.2, 0.2], [0, 0, 0], LIMB_NONE)
  // 3..5 右腿大腿（v3 y = 0.6，pivot.y - y = 0.26 <= knee 0.43）
  pushTri([[-0.1, 0.6, 0], [-0.15, 0.8, 0], [-0.05, 0.8, 0]], LEG_N, [0.2, 0.3, 0.8], [-0.1, 0.86, 0], LIMB_LEG_R)
  // 6..8 右腿小腿（v6 y = 0.2，pivot.y - y = 0.66 > knee 0.43，最远末端）
  pushTri([[-0.1, 0.2, 0], [-0.14, 0.35, 0], [-0.06, 0.35, 0]], LEG_N, [0.2, 0.3, 0.8], [-0.1, 0.86, 0], LIMB_LEG_R)
  // 9..11 左腿（v9 大腿 y = 0.6，v10 小腿 y = 0.2 最远末端）
  pushTri([[0.1, 0.6, 0], [0.1, 0.2, 0], [0.14, 0.4, 0]], LEG_N, [0.2, 0.3, 0.8], [0.1, 0.86, 0], LIMB_LEG_L)
  // 12..14 右臂（v12 垂到 y = 0.8，离关节点 (-0.2, 1.4, 0) 最远 0.6 m）
  pushTri([[-0.2, 0.8, 0], [-0.23, 1.35, 0], [-0.17, 1.35, 0]], [0, 0, 1], [0.9, 0.7, 0.5], [-0.2, 1.4, 0], LIMB_ARM_R)
  // 15..17 左臂（v15 垂到 y = 0.8）
  if (includeLeftArm) {
    pushTri([[0.2, 0.8, 0], [0.17, 1.35, 0], [0.23, 1.35, 0]], [0, 0, 1], [0.9, 0.7, 0.5], [0.2, 1.4, 0], LIMB_ARM_L)
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3))
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3))
  g.setAttribute('aLimb', new THREE.BufferAttribute(new Float32Array(aLimb), 4))
  return g
}

test('figureRest：不坐原样、坐姿折腿与法线、缩放翻倍', () => {
  const g = makeDummyFigure()
  const rest = figureRest(g)
  assert.equal(rest.n, 18)
  assert.deepEqual(rest.pos, g.attributes.position.array)
  assert.deepEqual(
    Array.from(rest.limb),
    [0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4],
  )
  near(rest.top, 1.72, 'top')
  near(rest.hipY, 0.86, 'hipY')
  near(rest.pivots[LIMB_LEG_R * 3], -0.1, 'legR.px')
  near(rest.pivots[LIMB_LEG_R * 3 + 1], 0.86, 'legR.py')
  near(rest.pivots[LIMB_LEG_L * 3], 0.1, 'legL.px')
  near(rest.pivots[LIMB_ARM_R * 3], -0.2, 'armR.px')
  near(rest.pivots[LIMB_ARM_R * 3 + 1], 1.4, 'armR.py')
  near(rest.pivots[LIMB_ARM_L * 3], 0.2, 'armL.px')
  near(rest.tips[LIMB_LEG_R * 3 + 1], 0.2, 'legR.tipY')
  near(rest.tips[LIMB_LEG_L * 3 + 1], 0.2, 'legL.tipY')
  near(rest.tips[LIMB_ARM_R * 3 + 1], 0.8, 'armR.tipY')
  near(rest.tips[LIMB_ARM_L * 3 + 1], 0.8, 'armL.tipY')

  // 坐姿折腿：大腿 (x, 0.6, 0) → (x, 0.86, 0.26)，小腿 (x, 0.2, 0) → (x, 0.63, 0.43)
  const sat = figureRest(g, { sit: true })
  near(sat.pos[3 * 3], -0.1, 'thigh.x')
  near(sat.pos[3 * 3 + 1], 0.86, 'thigh.y')
  near(sat.pos[3 * 3 + 2], 0.26, 'thigh.z')
  near(sat.nor[3 * 3], LEG_N[0], 'thigh.nx')
  near(sat.nor[3 * 3 + 1], LEG_N[2], 'thigh.ny')
  near(sat.nor[3 * 3 + 2], -LEG_N[1], 'thigh.nz')

  near(sat.pos[6 * 3], -0.1, 'calf.x')
  near(sat.pos[6 * 3 + 1], 0.63, 'calf.y')
  near(sat.pos[6 * 3 + 2], 0.43, 'calf.z')
  near(sat.nor[6 * 3], LEG_N[0], 'calf.nx')
  near(sat.nor[6 * 3 + 1], LEG_N[1], 'calf.ny')
  near(sat.nor[6 * 3 + 2], LEG_N[2], 'calf.nz')
  near(sat.tips[LIMB_LEG_R * 3 + 1], 0.63, 'sat.legR.tipY')
  near(sat.tips[LIMB_LEG_R * 3 + 2], 0.43, 'sat.legR.tipZ')

  // 缩放 2 倍：top / hipY / pivots 翻倍，坐姿先折腿再缩放
  const big = figureRest(g, { scale: 2 })
  near(big.top, rest.top * 2, 'scale.top')
  near(big.hipY, rest.hipY * 2, 'scale.hipY')
  for (const c of [LIMB_LEG_R, LIMB_LEG_L, LIMB_ARM_R, LIMB_ARM_L]) {
    for (let k = 0; k < 3; k++) near(big.pivots[c * 3 + k], rest.pivots[c * 3 + k] * 2, `scale.pv.${c}.${k}`)
  }
  const bigSat = figureRest(g, { sit: true, scale: 2 })
  near(bigSat.pos[3 * 3 + 1], 0.86 * 2, 'bigSat.thigh.y')
  near(bigSat.pos[3 * 3 + 2], 0.26 * 2, 'bigSat.thigh.z')
  near(bigSat.pos[6 * 3 + 1], 0.63 * 2, 'bigSat.calf.y')
  near(bigSat.pos[6 * 3 + 2], 0.43 * 2, 'bigSat.calf.z')

  // 缺 color / aLimb 时的缺省处理
  const bare = new THREE.BufferGeometry()
  bare.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3))
  const bareRest = figureRest(bare)
  assert.deepEqual(Array.from(bareRest.col), [1, 1, 1, 1, 1, 1, 1, 1, 1])
  assert.deepEqual(Array.from(bareRest.limb), [0, 0, 0])
  assert.equal(bareRest.hipY, 0)
  assert.ok(Number.isNaN(bareRest.pivots[LIMB_ARM_R * 3]))
  bare.dispose()
  g.dispose()
})

test('swingLimbs：右臂前抬、零角原样与 offset 写入隔离', () => {
  const g = makeDummyFigure()
  const rest = figureRest(g)
  const outPos = new Float32Array(rest.n * 3)
  const outNor = new Float32Array(rest.n * 3)

  // 角全 0：输出 = rest
  swingLimbs(rest, [0, 0, 0, 0, 0], outPos, outNor)
  assert.deepEqual(outPos, rest.pos)
  assert.deepEqual(outNor, rest.nor)

  // 右臂 rotX(-π/2)：末端 (-0.2, 0.8, 0) → (-0.2, 1.4, +0.6)，法线 (0, 0, 1) → (0, 1, 0)
  const angles = [0, 0, 0, -Math.PI / 2, 0]
  swingLimbs(rest, angles, outPos, outNor)
  near(outPos[12 * 3], -0.2, 'armR.x')
  near(outPos[12 * 3 + 1], 1.4, 'armR.y')
  near(outPos[12 * 3 + 2], 0.6, 'armR.z')
  near(outNor[12 * 3], 0, 'armR.nx')
  near(outNor[12 * 3 + 1], 1, 'armR.ny')
  near(outNor[12 * 3 + 2], 0, 'armR.nz')
  // 躯干与未摆的腿保持原样
  near(outPos[0], rest.pos[0], 'torso.x')
  near(outPos[1], rest.pos[1], 'torso.y')

  // offset 写入不碰前面段
  const pad = 9
  const padPos = new Float32Array(pad + rest.n * 3).fill(7)
  const padNor = new Float32Array(pad + rest.n * 3).fill(9)
  swingLimbs(rest, angles, padPos, padNor, pad)
  for (let i = 0; i < pad; i++) {
    assert.equal(padPos[i], 7)
    assert.equal(padNor[i], 9)
  }
  assert.deepEqual(padPos.subarray(pad), outPos)
  assert.deepEqual(padNor.subarray(pad), outNor)
  g.dispose()
})

test('posedTip 与 swingLimbs 一致、缺肢返回 false、armOnSide 判左右', () => {
  const g = makeDummyFigure()
  const rest = figureRest(g)
  const outPos = new Float32Array(rest.n * 3)
  const outNor = new Float32Array(rest.n * 3)
  const angLeg = 0.65
  const angArm = -1.1
  swingLimbs(rest, [0, angLeg, 0, angArm, 0], outPos, outNor)

  const tip = { x: 0, y: 0, z: 0 }
  assert.equal(posedTip(rest, LIMB_ARM_R, angArm, tip), true)
  near(tip.x, outPos[12 * 3], 'tip.armR.x')
  near(tip.y, outPos[12 * 3 + 1], 'tip.armR.y')
  near(tip.z, outPos[12 * 3 + 2], 'tip.armR.z')

  assert.equal(posedTip(rest, LIMB_LEG_R, angLeg, tip), true)
  near(tip.x, outPos[6 * 3], 'tip.legR.x')
  near(tip.y, outPos[6 * 3 + 1], 'tip.legR.y')
  near(tip.z, outPos[6 * 3 + 2], 'tip.legR.z')

  assert.equal(armOnSide(rest, -1), LIMB_ARM_R)
  assert.equal(armOnSide(rest, 1), LIMB_ARM_L)

  // 缺左臂 / LIMB_NONE 时返回 false 且不动 out
  const gNoL = makeDummyFigure({ includeLeftArm: false })
  const restNoL = figureRest(gNoL)
  const untouched = { x: 11, y: 22, z: 33 }
  assert.equal(posedTip(restNoL, LIMB_ARM_L, -0.5, untouched), false)
  assert.deepEqual(untouched, { x: 11, y: 22, z: 33 })
  assert.equal(posedTip(rest, LIMB_NONE, 0.5, untouched), false)
  assert.deepEqual(untouched, { x: 11, y: 22, z: 33 })
  assert.equal(armOnSide(restNoL, -1), LIMB_ARM_R)
  assert.equal(armOnSide(restNoL, 1), LIMB_NONE)
  gNoL.dispose()
  g.dispose()
})

test('figureGeometry：三属性长度正确且为独立拷贝', () => {
  const g = makeDummyFigure()
  const rest = figureRest(g)
  const geo = figureGeometry(rest)
  assert.equal(geo.index, null)
  assert.equal(geo.attributes.position.array.length, rest.n * 3)
  assert.equal(geo.attributes.normal.array.length, rest.n * 3)
  assert.equal(geo.attributes.color.array.length, rest.n * 3)
  assert.ok(geo.boundingSphere !== null)

  const x0 = geo.attributes.position.array[0]
  rest.pos[0] += 99
  assert.equal(geo.attributes.position.array[0], x0)

  const customPos = new Float32Array(rest.n * 3).fill(1.5)
  const customNor = new Float32Array(rest.n * 3).fill(0.5)
  const geo2 = figureGeometry(rest, customPos, customNor)
  customPos[0] = -42
  assert.equal(geo2.attributes.position.array[0], 1.5)
  geo2.dispose()
  geo.dispose()
  g.dispose()
})

// glol-people.ts 经 kit.ts 依赖链 Node 解析不了（同 glol-people.test.mjs 注释），共享出口只做源码核对。
test('glolCrowdTemplates：全部模板烘完才公布、池 dispose 换回 pending 期约', () => {
  const src = readFileSync(new URL('./glol-people.ts', import.meta.url), 'utf8')
  assert.match(src, /export function glolCrowdTemplates\(\): Promise<readonly GlolBakedTemplate\[\]>/)
  const push = src.indexOf('baked.push(...done)')
  const resolve = src.indexOf('.resolve(baked)', push)
  assert.ok(push > 0 && resolve > push, 'resolve 必须在 baked.push(...done) 之后')
  const dispose = src.lastIndexOf('dispose() {')
  assert.ok(dispose > 0 && /owner/.test(src.slice(dispose, dispose + 600)), 'dispose 里要按 owner 换回新期约')
})
