// 轰天雷 V4 扬尘（fx.ts）+ 陈设动态段（props.ts）+ 引爆器把手曲线（index.ts plungerPress）单测：
// - 全部源码零 Math.random()；
// - 扬尘双档 0 Mesh（单 Points），night-lamp.test 的移动档 mm.length === 1 不受影响；burst / step / reset 无 NaN；
// - 引爆器 T 把手只动自己那段顶点，压到底下移 0.42 m，复位还原；
// - 把手在气炮「轰」那一下压到底、几秒后弹回。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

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

const { createHtlDust } = await import('./fx.ts')
const { buildHtlProps } = await import('./props.ts')
const { Bucket } = await import('../../../kit.ts')
const { plungerPress } = await import('./index.ts')
const { HTL_CYCLE, HTL_POP_AFTER_DROP, htlDropAt } = await import('./timing.ts')

function meshesOf(g) {
  const out = []
  g.traverse(o => o.isMesh && out.push(o))
  return out
}

test('west.htl 全部源码零 Math.random()', () => {
  const dir = new URL('./', import.meta.url)
  const files = readdirSync(dir).filter(f => f.endsWith('.ts'))
  assert.ok(files.length >= 10)
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${f} 不许调用 Math.random()`)
  }
})

test('扬尘：双档 0 Mesh、单 Points；喷三下步进无 NaN，寿命到了全灭；reset / dispose 安全', () => {
  for (const mobile of [false, true]) {
    const dust = createHtlDust(mobile)
    assert.equal(meshesOf(dust.group).length, 0)
    let pts = 0
    dust.group.traverse(o => o.isPoints && pts++)
    assert.equal(pts, 1)
    const st0 = dust.stats()
    assert.equal(st0.meshes, 0)
    assert.equal(st0.live, 0)
    for (const p of [1, 0.45, 0.2]) dust.burst(208.3, 1.2, -27.9, p)
    assert.ok(dust.stats().live > 0)
    assert.ok(dust.stats().live <= st0.points)
    for (let i = 0; i < 30; i++) dust.step(1 / 30, i % 2)
    dust.group.traverse(o => {
      if (!o.isPoints) return
      const a = o.geometry.attributes.position.array
      for (let k = 0; k < a.length; k++) assert.ok(Number.isFinite(a[k]), `坐标 NaN @${k}`)
    })
    for (let i = 0; i < 120; i++) dust.step(1 / 30, 0)
    assert.equal(dust.stats().live, 0, '寿命到了应全灭')
    dust.burst(NaN, 1, 0, 1)
    dust.step(NaN, NaN)
    dust.reset()
    assert.equal(dust.stats().live, 0)
    dust.dispose()
  }
})

test('陈设：引爆器把手只动自己那段，压到底下移 0.42 m，复位还原；没有把手时 update 不炸', () => {
  for (const mobile of [false, true]) {
    const sb = new Bucket()
    const lb = mobile ? sb : new Bucket()
    const maze = { o: [196, -36], u: [1, 0], v: [0, 1], depth: 8, width: 4 }
    const built = buildHtlProps({
      sb,
      lb,
      mobile,
      maze,
      posts: [[196, -36.4], null, [204, -31.6]],
      props: [
        { at: [195, -38], kind: 'plunger', ry: 0.3 },
        { at: [205, -38], kind: 'crates', ry: 1 },
        { at: [200, -38], kind: 'lamp', ry: 0 },
      ],
      towerC: [208.3, -27.9],
    })
    assert.ok(built.handle.v1 > built.handle.v0, '应有把手顶点段')
    const geo = sb.build()
    assert.ok(geo)
    const pos = geo.getAttribute('position')
    const before = Float32Array.from(pos.array)
    const dyn = built.bindDynamic(geo)
    dyn.update(1)
    const a = pos.array
    for (let i = 0; i < a.length / 3; i++) {
      const dy = a[i * 3 + 1] - before[i * 3 + 1]
      if (i >= built.handle.v0 && i < built.handle.v1) assert.ok(Math.abs(dy + 0.42) < 1e-5, `把手顶点 ${i} dy=${dy}`)
      else assert.equal(dy, 0, `非把手顶点 ${i} 不该动`)
    }
    dyn.update(NaN)
    dyn.reset()
    for (let i = 0; i < a.length; i++) assert.equal(a[i], before[i])
    const none = buildHtlProps({ sb: new Bucket(), lb: new Bucket(), mobile, maze: null, posts: [], props: [], towerC: [208.3, -27.9] })
    const d2 = none.bindDynamic(null)
    d2.update(1)
    d2.reset()
  }
})

test('引爆器把手：「轰」前压下、轰时到底、几秒后弹回；全程 0..1', () => {
  for (let k = 0; k < 4; k++) {
    const boom = k * HTL_CYCLE + htlDropAt(k) + HTL_POP_AFTER_DROP
    assert.equal(plungerPress(boom - 1), 0)
    assert.ok(plungerPress(boom - 0.1) > 0.3)
    assert.equal(plungerPress(boom + 0.5), 1)
    assert.ok(plungerPress(boom + 3) > 0 && plungerPress(boom + 3) < 1)
    assert.equal(plungerPress(boom + 5), 0)
  }
  for (let t = 0; t < HTL_CYCLE * 3; t += 0.07) {
    const p = plungerPress(t)
    assert.ok(p >= 0 && p <= 1, `t=${t} press=${p}`)
  }
  assert.equal(plungerPress(NaN), 0)
})
