// 吉祥物远景 LOD（12-09 手机性能）：超距合成 1 DC、人不消失、回近恢复部件。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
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
const { createMascotRig } = await import('./mascot-rig.ts')
const { createToonSet } = await import('../style/toon.ts')

const drawn = root => {
  const out = []
  const walk = o => {
    if (!o.visible) return
    if (o.isMesh && !o.isInstancedMesh) out.push(o)
    for (const c of o.children) walk(c)
  }
  walk(root)
  return out
}

test('mascot-rig: 超距换 1 张合并网格（根照常跟随），回近恢复分部件', () => {
  const rig = createMascotRig(createToonSet('mobile'), { tier: 'mobile', name: 'mld-mascot-t' })
  const st = { mode: 'walk', modeT: 0, clock: 0, stride: 0, walkAmp: 1 }
  rig.update(0.016, 0, 0, 0, 0, { ...st, viewM: 5 })
  const near = drawn(rig.root)
  assert.ok(near.length >= 10, `近景分部件（${near.length}）`)
  const nearTris = near.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0)

  rig.update(0.016, 10, 0, 4, 1, { ...st, viewM: 80 })
  const far = drawn(rig.root)
  assert.equal(far.length, 1, '远景 1 DC')
  assert.equal(far[0].name, 'mld-mascot-t:far')
  assert.ok(Math.abs(far[0].geometry.attributes.position.count / 3 - nearTris) < 1, '合并不丢部件')
  rig.root.updateMatrixWorld(true)
  const c = far[0].geometry.boundingSphere.center.clone().applyMatrix4(far[0].matrixWorld)
  assert.ok(Math.hypot(c.x - 10, c.z - 4) < 1, '远景跟着根走')
  assert.ok(far[0].geometry.boundingSphere.radius > 0.5, '有实体（非空网格）')

  // 滞回：刚过阈值往回一点仍远景
  rig.update(0.016, 10, 0, 4, 1, { ...st, viewM: 24 })
  assert.equal(drawn(rig.root).length, 1)
  rig.update(0.016, 10, 0, 4, 1, { ...st, viewM: 6 })
  assert.equal(drawn(rig.root).length, near.length, '回近恢复分部件')
  // 不给 viewM：永远近景（老调用方零变化）
  rig.update(0.016, 10, 0, 4, 1, st)
  assert.equal(drawn(rig.root).length, near.length)
  rig.dispose()
})
