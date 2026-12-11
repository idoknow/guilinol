// 旋转木马 100× 3D 奇观 Shader 与 0△ GPU 粒子剧场单测：双档 DC/三角预算、移动 0 Mesh 护栏、昼夜/骑乘/Fever/盛典/dispose。
import assert from 'node:assert/strict'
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

const { createCarouselFx } = await import('./fx.ts')
const { STEEDS } = await import('./stables.ts')

const DESK_RINGS = [[3.3, 6], [4.75, 8], [6.15, 10]]
const MOB_RINGS = [[5.6, 10]]
const UR_DEER = STEEDS.find(s => s.id === 'nine-color-deer')
const UR_DRAGON = STEEDS.find(s => s.id === 'guilin-dragon')

test('fx：桌面档 2 Mesh（rideFx 初始隐藏）+ 1 Points，总三角 ≤ 1250；移动档 0 Mesh（守 night-lamp）+ 1 Points 0△', () => {
  const desk = createCarouselFx({ cx: 182.5, cz: 99.5, gy: 0, mobile: false, rings: DESK_RINGS })
  const ds = desk.stats()
  assert.equal(ds.meshCount, 2)
  assert.equal(ds.pointsCount, 1)
  assert.ok(ds.triangles > 300 && ds.triangles <= 1250, `桌面 fx 三角越界 ${ds.triangles}`)
  const dMeshes = []
  desk.group.traverse(o => o.isMesh && dMeshes.push(o))
  assert.equal(dMeshes.length, 2)
  const rideFx = dMeshes.find(m => m.name === 'china.carousel-ridefx')
  assert.ok(rideFx && rideFx.visible === false, '平时 rideFx 应隐藏 0 DC')
  desk.dispose()

  const mob = createCarouselFx({ cx: 182.5, cz: 99.5, gy: 0, mobile: true, rings: MOB_RINGS })
  const ms = mob.stats()
  assert.equal(ms.meshCount, 0, '移动档不得增加 Mesh，避免触发 night-lamp.test mm.length===1')
  assert.equal(ms.pointsCount, 1)
  assert.equal(ms.triangles, 0)
  const mMeshes = []
  mob.group.traverse(o => o.isMesh && mMeshes.push(o))
  assert.equal(mMeshes.length, 0)
  mob.dispose()
})

test('fx：update 全状态无 NaN，摘星环/神驹光羽/盛典孔明灯/礼花与远距隐藏正常', () => {
  const fx = createCarouselFx({ cx: 182.5, cz: 99.5, gy: 0, mobile: false, rings: DESK_RINGS })
  const sampleRings = [
    { id: 1, theta: 0.4, lane: 1, kind: 'feast', state: 'active', hitT: 42, x: 184.8, y: 2.07, z: 105.1, resolvedT: -1 },
    { id: 2, theta: 1.0, lane: 0, kind: 'jade', state: 'perfect', hitT: 40, x: 187.6, y: 1.52, z: 102.8, resolvedT: 40.05 },
  ]
  fx.emitBurst(184.8, 2.07, 105.1, 0xffd25a, 24, true)
  fx.emitWishCelebration('UR', UR_DRAGON.accentHex)
  fx.emitGalaWave(true)
  fx.update({
    dt: 1 / 60, t: 40.1, night: 0.9, dist: 12, riding: true, riderSlot: 0, riderLane: 0.6,
    steed: UR_DEER, gilded: true, fever: true, feverIntensity: 0.9, gala: 'royal', rings: sampleRings, demoSpotlightS: 2.0,
  })
  assert.equal(fx.group.visible, true)
  const rideFx = fx.group.getObjectByName('china.carousel-ridefx')
  assert.equal(rideFx.visible, true)
  const pts = fx.group.getObjectByName('china.carousel-particles')
  const sizes = pts.geometry.attributes.aSize.array
  let litCount = 0
  for (let i = 0; i < sizes.length; i++) {
    assert.ok(Number.isFinite(sizes[i]), '粒子尺寸出现 NaN')
    if (sizes[i] > 0.1) litCount++
  }
  assert.ok(litCount > 250, `盛典+骑乘激活粒子太少 ${litCount}`)
  const rPos = rideFx.geometry.attributes.position.array
  for (let i = 0; i < rPos.length; i++) assert.ok(Number.isFinite(rPos[i]), 'rideFx 顶点出现 NaN')

  // 远距隐藏
  fx.update({
    dt: 1 / 60, t: 40.2, night: 0, dist: 80, riding: false, riderSlot: 0, riderLane: 0,
    steed: UR_DRAGON, gilded: false, fever: false, feverIntensity: 0, gala: 'none', rings: [], demoSpotlightS: 0,
  })
  assert.equal(fx.group.visible, false)
  fx.dispose()
})

test('fx：移动档骑乘摘星粒子圈正常激活且不增 Mesh', () => {
  const mob = createCarouselFx({ cx: 182.5, cz: 99.5, gy: 0, mobile: true, rings: MOB_RINGS })
  const sampleRings = [{ id: 1, theta: 0.4, lane: 0, kind: 'star', state: 'active', hitT: 42, x: 184.5, y: 1.52, z: 104.5, resolvedT: -1 }]
  mob.update({
    dt: 1 / 60, t: 40.1, night: 0.8, dist: 10, riding: true, riderSlot: 0, riderLane: 0,
    steed: UR_DRAGON, gilded: false, fever: false, feverIntensity: 0, gala: 'lantern', rings: sampleRings, demoSpotlightS: 0,
  })
  assert.equal(mob.group.visible, true)
  const pts = mob.group.getObjectByName('china.carousel-particles')
  const sizes = pts.geometry.attributes.aSize.array
  let active = 0
  for (let i = 0; i < sizes.length; i++) if (sizes[i] > 0.1) active++
  assert.ok(active > 100, `移动档激活粒子应 > 100，实际 ${active}`)
  mob.dispose()
})
