// V2-BLOCKFIX R2：节庆层清掉积木人小贩，未拿到 GLOL 烘焙模板时不画人，模板就绪后经 mergeVendorFigures 并入各簇静态网格。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// festive.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：注册解析钩子补 .ts、把 JSON 包成 ES 模块。
register('data:text/javascript,' + encodeURIComponent(`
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
}`))

globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) }

const fest = await import('./festive.ts')
const { createToonSet } = await import('../style/toon.ts')
const { Bucket, Kit } = await import('../../kit.ts')

test('Node 无烘焙：节庆层静态网格里没有积木人小贩', () => {
  const skin = new THREE.Color(0xf0c8a0)
  for (const tier of ['desktop', 'mobile']) {
    const layer = fest.buildFestive(createToonSet(tier), [], tier)
    let meshCount = 0
    let skinVerts = 0
    layer.group.traverse(obj => {
      if (!(obj instanceof THREE.Mesh) || !obj.name.endsWith('-static')) return
      meshCount++
      const col = obj.geometry.attributes.color
      assert.ok(col, `${obj.name} 缺少 color 属性`)
      for (let i = 0; i < col.count; i++) {
        if (
          Math.abs(col.getX(i) - skin.r) < 1e-4 &&
          Math.abs(col.getY(i) - skin.g) < 1e-4 &&
          Math.abs(col.getZ(i) - skin.b) < 1e-4
        ) {
          skinVerts++
        }
      }
    })
    assert.ok(meshCount > 0, `${tier} 档应存在节庆静态网格`)
    assert.equal(skinVerts, 0, `${tier} 档节庆静态网格里不应含旧小贩肤色顶点`)
  }
})

test('mergeVendorFigures 合并正确', () => {
  assert.equal(typeof fest.mergeVendorFigures, 'function')

  const bk = new Bucket()
  const k = new Kit(bk)
  k.phase = 0.25
  k.block(0xe8442e, 1, 2, 1, 0, 0, 0)
  k.phase = 0.75
  k.block(0x2a8ad8, 0.5, 1, 0.5, 2, 0, 1)
  const base = bk.build()
  assert.ok(base)

  const figPos = new Float32Array([
    0.2, 0.0, 0.5,
    0.2, 1.5, 0.5,
    -0.2, 1.5, 0.5,
    0.0, 0.0, -0.3,
    0.4, 1.0, 0.0,
    -0.4, 1.0, 0.0,
  ])
  const figNor = new Float32Array([
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
    1, 0, 0,
    1, 0, 0,
    1, 0, 0,
  ])
  const figCol = new Float32Array([
    0.1, 0.2, 0.3,
    0.1, 0.2, 0.3,
    0.1, 0.2, 0.3,
    0.4, 0.5, 0.6,
    0.4, 0.5, 0.6,
    0.4, 0.5, 0.6,
  ])
  const fig = new THREE.BufferGeometry()
  fig.setAttribute('position', new THREE.BufferAttribute(figPos, 3))
  fig.setAttribute('normal', new THREE.BufferAttribute(figNor, 3))
  fig.setAttribute('color', new THREE.BufferAttribute(figCol, 3))

  // 先绕 y 转 90° 再平移 (5, 0, -3)：(x, y, z) -> (5 + z, y, -3 - x)
  const m = new THREE.Matrix4().makeTranslation(5, 0, -3).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))

  const baseKeys = Object.keys(base.attributes).sort()
  const baseSnap = Object.fromEntries(baseKeys.map(name => [name, Float32Array.from(base.attributes[name].array)]))
  const figPosSnap = Float32Array.from(figPos)
  const figNorSnap = Float32Array.from(figNor)
  const figColSnap = Float32Array.from(figCol)

  const merged = fest.mergeVendorFigures(base, [{ geo: fig, m }])

  const baseCount = base.attributes.position.count
  assert.equal(merged.attributes.position.count, baseCount + 6)
  assert.deepEqual(Object.keys(merged.attributes).sort(), baseKeys)
  for (const name of baseKeys) {
    assert.equal(merged.attributes[name].itemSize, base.attributes[name].itemSize)
    assert.equal(merged.attributes[name].count, baseCount + 6)
    const got = merged.attributes[name].array
    const exp = baseSnap[name]
    for (let i = 0; i < baseCount * base.attributes[name].itemSize; i++) {
      assert.equal(got[i], exp[i], `base 属性 ${name}[${i}] 应逐值不变`)
    }
  }

  // 抽查人形顶点变换：(0.2, 0.0, 0.5) -> (5.5, 0.0, -3.2)，(0.2, 1.5, 0.5) -> (5.5, 1.5, -3.2)
  const mPos = merged.attributes.position
  assert.ok(Math.abs(mPos.getX(baseCount) - 5.5) < 1e-5)
  assert.ok(Math.abs(mPos.getY(baseCount) - 0.0) < 1e-5)
  assert.ok(Math.abs(mPos.getZ(baseCount) - -3.2) < 1e-5)
  assert.ok(Math.abs(mPos.getX(baseCount + 1) - 5.5) < 1e-5)
  assert.ok(Math.abs(mPos.getY(baseCount + 1) - 1.5) < 1e-5)
  assert.ok(Math.abs(mPos.getZ(baseCount + 1) - -3.2) < 1e-5)

  // 法线变换：(0, 0, 1) -> (1, 0, 0)，(1, 0, 0) -> (0, 0, -1)
  const mNor = merged.attributes.normal
  assert.ok(Math.abs(mNor.getX(baseCount) - 1) < 1e-5)
  assert.ok(Math.abs(mNor.getY(baseCount)) < 1e-5)
  assert.ok(Math.abs(mNor.getZ(baseCount)) < 1e-5)
  assert.ok(Math.abs(mNor.getX(baseCount + 3)) < 1e-5)
  assert.ok(Math.abs(mNor.getY(baseCount + 3)) < 1e-5)
  assert.ok(Math.abs(mNor.getZ(baseCount + 3) - -1) < 1e-5)

  // 人形段 aPhase 全 0、color 直接取人形线性色
  const mPhase = merged.attributes.aPhase
  assert.ok(mPhase)
  const mCol = merged.attributes.color
  for (let i = 0; i < 6; i++) {
    assert.equal(mPhase.getX(baseCount + i), 0)
    assert.ok(Math.abs(mCol.getX(baseCount + i) - figCol[i * 3]) < 1e-6)
    assert.ok(Math.abs(mCol.getY(baseCount + i) - figCol[i * 3 + 1]) < 1e-6)
    assert.ok(Math.abs(mCol.getZ(baseCount + i) - figCol[i * 3 + 2]) < 1e-6)
  }

  assert.ok(merged.boundingSphere && merged.boundingSphere.radius > 0)
  assert.ok(merged.boundingBox && !merged.boundingBox.isEmpty())

  // 入参几何属性数组未被修改
  for (const name of baseKeys) {
    assert.deepEqual(Float32Array.from(base.attributes[name].array), baseSnap[name])
  }
  assert.deepEqual(Float32Array.from(fig.attributes.position.array), figPosSnap)
  assert.deepEqual(Float32Array.from(fig.attributes.normal.array), figNorSnap)
  assert.deepEqual(Float32Array.from(fig.attributes.color.array), figColSnap)

  base.dispose()
  fig.dispose()
  merged.dispose()
})
