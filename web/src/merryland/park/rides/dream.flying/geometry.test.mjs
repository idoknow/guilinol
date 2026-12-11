// 高空飞翔精雕陈设 L0 单测：桌面 / 移动两档画满 5 项资产，验顶点无 NaN、三角形预算、移动夜灯标记、气球动态区间与禁用几何。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {register} from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
register(
  `data:text/javascript,${encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`)}`,
)

import {BufferGeometry, Float32BufferAttribute} from 'three'

const {Bucket, Kit} = await import('../../../kit.ts')
const {lampKit, lampVertexCount} = await import('../../kits/night-lamp.ts')
const {drawRoyalAwning, drawRoyalFlag, drawSkyAtelier, drawTowerAstrolabeRing, drawBalloonFleet, vcount} = await import(
  './geometry.ts'
)

// 典型篷位：屋脊向 8 m × 跨度 4 m（a→b 沿屋脊）
const C = [
  [0, 0],
  [0, 8],
  [4, 8],
  [4, 0],
]

function scene(mobile) {
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)
  drawRoyalAwning(k, lit, C, 0, mobile)
  const nf = mobile ? 2 : 3
  for (let i = 0; i < nf; i++) drawRoyalFlag(k, lit, 12 + i * 3, 0, 14, 0.7, i, mobile)
  drawSkyAtelier(k, lit, 24, 0, 6, 2.2, mobile)
  drawTowerAstrolabeRing(k, lit, 60, 0, 60, mobile)
  const hv0 = vcount(sb)
  const {fleetCount} = drawBalloonFleet(k, mobile ? null : lit, mobile)
  const hv1 = vcount(sb)
  const built = sb.build()
  const lamps = mobile ? null : lb.build()
  return {built, lamps, hv0, hv1, fleetCount}
}

function assertFinite(geo, label) {
  assert.ok(geo, `${label} 几何为空`)
  for (const name of ['position', 'normal', 'color']) {
    const a = geo.attributes[name]
    assert.ok(a, `${label} 缺 ${name}`)
    for (let i = 0; i < a.array.length; i++) assert.ok(Number.isFinite(a.array[i]), `${label} ${name}[${i}] 非有限值`)
  }
}

const tris = geo => geo.attributes.position.count / 3

test('桌面档：5 项精雕全画完，静态 ≤ 9000△、夜灯 ≤ 2000△，无 NaN，舰队 3 艘', () => {
  const {built, lamps, hv0, hv1, fleetCount} = scene(false)
  assertFinite(built, '桌面静态')
  assertFinite(lamps, '桌面夜灯')
  const st = tris(built)
  const lt = tris(lamps)
  assert.ok(st > 0 && st <= 9000, `桌面静态 ${st}△ 超预算`)
  assert.ok(lt > 0 && lt <= 2000, `桌面夜灯 ${lt}△ 超预算`)
  assert.equal(fleetCount, 3)
  assert.ok(hv0 < hv1, '气球动态区间为空')
  assert.equal(hv1, built.attributes.position.count, '气球必须画在静态网格末尾')
})

test('移动档：静态 + 夜灯合一 ≤ 4200△，lampVertexCount > 0，舰队 1 艘', () => {
  const {built, hv0, hv1, fleetCount} = scene(true)
  assertFinite(built, '移动静态')
  const st = tris(built)
  assert.ok(st > 0 && st <= 4200, `移动静态 ${st}△ 超预算`)
  assert.ok(lampVertexCount(built) > 0, '移动档夜灯标记顶点为 0')
  assert.equal(fleetCount, 1)
  assert.ok(hv0 < hv1)
  assert.equal(hv1, built.attributes.position.count)
})

test('vcount 与 Bucket.build 展开口径一致（索引几何按 index.count）', () => {
  const b = new Bucket()
  const k = new Kit(b)
  k.box(0xffffff, 1, 1, 1) // 索引盒：36 索引顶点
  const tri = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3))
  k.geo(0xffffff, tri)
  assert.equal(vcount(b), 36 + 3)
  assert.equal(b.build().attributes.position.count, 39)
})

test('源码红线：geometry.ts 不含 OctahedronGeometry', () => {
  const src = readFileSync(new URL('./geometry.ts', import.meta.url), 'utf8')
  assert.ok(!/OctahedronGeometry/.test(src), '禁用 OctahedronGeometry')
})
