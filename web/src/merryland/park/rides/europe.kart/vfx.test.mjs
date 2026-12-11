// D式漂移赛场氛围 + 特效引擎（scenery.ts / vfx.ts）：
// 加速箭带 / 漂移弯心数据合法且与赛道曲率对齐；陈设绘制合批有效；氛围贴片几何无 NaN 且在预算内；
// 特效全流程（漂移烟 / 火花 / 双道胎痕 / 氮气尾焰启停 / 冲线礼炮 / 幽灵车显隐 / reset / dispose）零报错、空闲 0 DC。
import { register } from 'node:module'
// kit.ts 里有不带扩展名的相对导入、terrain 链上有 .json（vite 口径）：补解析（同 board.test.mjs）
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

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

const { kartTrack, KART_HALF_W } = await import('../../lands/europe/kart.ts')
const { MOD_LABEL } = await import('./layout.ts')
const { Bucket, Kit } = await import('../../../kit.ts')
const { createToonSet } = await import('../../style/toon.ts')
const {
  BOOST_PADS, APEX_ZONES, drawClubPavilion, drawGrandPole, drawGrandLightPost,
  createTrackAtmosphere, createTrophyShowcase,
} = await import('./scenery.ts')
const { createKartVfx } = await import('./vfx.ts')

const TR = kartTrack()
const L = TR.length
const gy = () => 0.5
const toon = createToonSet('desktop')

/** 遍历 group 下全部几何属性，断言无 NaN / Infinity。 */
function assertFinite(group) {
  group.traverse(obj => {
    const g = obj.geometry
    if (!g) return
    for (const [name, attr] of Object.entries(g.attributes)) {
      const a = attr.array
      for (let i = 0; i < a.length; i++) {
        assert.ok(Number.isFinite(a[i]), `${obj.name || 'mesh'} ${name}[${i}] 非有限值：${a[i]}`)
      }
    }
  })
}

// ── 纯数据 ─────────────────────────────────────────────────────────────

test('BOOST_PADS：3 处箭带弧长在赛道内、尺寸精确、横向不越路肩', () => {
  assert.equal(BOOST_PADS.length, 3)
  BOOST_PADS.forEach((b, i) => {
    assert.equal(b.id, i)
    assert.ok(b.s >= 0 && b.s <= L, `箭带 ${i} 弧长越界：${b.s}`)
    assert.equal(b.len, 3.2)
    assert.equal(b.wid, 1.4)
    assert.ok(Math.abs(b.d) + b.wid / 2 <= KART_HALF_W, `箭带 ${i} 横向越出路肩`)
    assert.ok(b.s - b.len / 2 >= 0 && b.s + b.len / 2 <= L)
  })
  assert.equal(BOOST_PADS[2].d, 0.45)
})

test('APEX_ZONES：≥ 3 段、弧长合法、与真实发夹弯 / S 弯曲率对齐', () => {
  assert.ok(APEX_ZONES.length >= 3, `漂移弯段过少：${APEX_ZONES.length}`)
  let hairpins = 0
  APEX_ZONES.forEach((z, i) => {
    assert.equal(z.id, i)
    assert.ok(z.s0 >= 0 && z.s1 <= L && z.s0 < z.s1, `弯段 ${i} 弧长非法`)
    assert.ok(z.inside === 1 || z.inside === -1)
    const mid = Math.min(TR.n - 1, Math.floor(((z.s0 + z.s1) / 2) / TR.step))
    assert.ok(Math.abs(TR.curv[mid]) > 0.08, `弯段 ${i} 中点曲率不足：${TR.curv[mid]}`)
    if (Math.abs(TR.curv[mid]) > 0.11) hairpins++
  })
  assert.ok(hairpins >= 2, '东西两个发夹弯核心必须都在')
  // 相邻段不重叠
  for (let i = 1; i < APEX_ZONES.length; i++) assert.ok(APEX_ZONES[i].s0 >= APEX_ZONES[i - 1].s1 - 1e-6)
})

// ── 陈设绘制 ───────────────────────────────────────────────────────────

test('俱乐部 / 旗杆 / 灯柱：合批几何有效，俱乐部返回精确 box 碰撞体', () => {
  for (const mobile of [false, true]) {
    const b = new Bucket()
    const k = new Kit(b)
    const spot = { x: 12, z: -40, ry: 0.7 }
    const ob = drawClubPavilion(k, spot, 0.5, mobile)
    assert.equal(ob.kind, 'box')
    assert.equal(ob.label, MOD_LABEL)
    assert.equal(ob.x, spot.x)
    assert.equal(ob.z, spot.z)
    assert.equal(ob.rot, spot.ry)
    assert.ok(ob.hw > 0 && ob.hd > 0)
    drawGrandPole(k, { x: 14, z: -40, ry: 0 }, 0.5, mobile)
    const post = drawGrandLightPost(k, { x: 16, z: -40, ry: 1.2 }, 0.5, mobile)
    assert.equal(post.gy, 0.5)
    assert.equal(post.ry, 1.2)
    const g = b.build()
    assert.ok(g, '合批出几何')
    const P = g.attributes.position.array
    for (let i = 0; i < P.length; i++) assert.ok(Number.isFinite(P[i]))
    assert.ok(g.attributes.position.count / 3 > 100, '陈设三角数过少')
    g.dispose()
  }
})

// ── 赛道氛围贴片 ───────────────────────────────────────────────────────

test('createTrackAtmosphere：1 DC 几何有效、无 NaN、三角数在预算内、昼夜 uniforms 可写', () => {
  for (const tier of ['desktop', 'mobile']) {
    const atmo = createTrackAtmosphere(toon, tier, gy)
    assert.ok(atmo.mesh instanceof THREE.Mesh)
    assert.ok(atmo.tri > 0)
    assert.ok(atmo.tri <= (tier === 'desktop' ? 680 : 400), `${tier} 三角超预算：${atmo.tri}`)
    const P = atmo.mesh.geometry.attributes.position.array
    for (let i = 0; i < P.length; i++) assert.ok(Number.isFinite(P[i]))
    // 贴地 gy + 0.075
    for (let i = 1; i < P.length; i += 3) assert.ok(Math.abs(P[i] - 0.575) < 1e-6)
    const m = atmo.mesh.material
    assert.equal(m.transparent, true)
    assert.equal(m.depthWrite, false)
    assert.equal(m.blending, THREE.AdditiveBlending)
    assert.equal(m.polygonOffset, true)
    atmo.update(3.2, 1, 0.8)
    assert.equal(m.uniforms.uTime.value, 3.2)
    assert.equal(m.uniforms.uNight.value, 1)
    assert.equal(m.uniforms.uApexGlow.value, 0.8)
    atmo.update(0, -1, 5)
    assert.equal(m.uniforms.uNight.value, 0)
    assert.equal(m.uniforms.uApexGlow.value, 1)
    atmo.dispose()
  }
})

// ── 冠军展台 ───────────────────────────────────────────────────────────

test('createTrophyShowcase：2 DC、涂装色实时切换、自转推进、dispose 干净', () => {
  const body = new THREE.BoxGeometry(0.7, 0.25, 1.6)
  const lights = new THREE.BoxGeometry(0.5, 0.08, 0.1)
  const ts = createTrophyShowcase(toon, 'desktop', { x: 10, z: -40, ry: 0.4 }, 0.5, body, lights)
  assert.equal(ts.group.children.length, 2)
  assert.ok(ts.tri > 0 && ts.tri < 1500)
  assertFinite(ts.group)
  const car = ts.group.children[1]
  const col = car.geometry.attributes.color
  const before = col.array[0]
  ts.setLiveryColor(0x2f7fd8)
  assert.notEqual(col.array[0], before, '涂装色没写进车身顶点色')
  const r0 = car.rotation.y
  ts.update(0.5, 1, 1)
  assert.ok(car.rotation.y > r0, '展车没自转')
  ts.update(0.5, 2, 0)
  ts.dispose()
  assert.equal(ts.group.children.length, 0)
  body.dispose()
  lights.dispose()
})

// ── 特效引擎全流程 ─────────────────────────────────────────────────────

test('createKartVfx：空闲 0 DC → 漂移烟 / 火花 / 双道胎痕 → 尾焰启停 → 礼炮 → 幽灵显隐 → reset / dispose', () => {
  const v = createKartVfx('desktop', gy)
  assert.deepEqual(v.stats(), { particles: 0, skidSegs: 0, confetti: 0, activeDc: 0 })
  v.update(1 / 60, 0, null)
  assert.equal(v.stats().activeDc, 0, '空闲必须 0 DC')

  // 漂移：沿弧线走 90 帧，双后轮留胎痕、出烟出火花
  let t = 0
  for (let i = 0; i < 90; i++) {
    const a = i * 0.05
    const wx = 10 + Math.sin(a) * 6
    const wz = -40 + Math.cos(a) * 6
    v.emitDrift(wx, wz, a + Math.PI / 2, 8, 2, 1 / 60)
    t += 1 / 60
    v.update(1 / 60, t, null)
  }
  let s = v.stats()
  assert.ok(s.particles > 0, '漂移没出粒子')
  assert.ok(s.particles <= 260, '粒子超池容量')
  assert.ok(s.skidSegs > 10, `双道胎痕段数不足：${s.skidSegs}`)
  assert.ok(s.activeDc >= 2)
  assertFinite(v.group)
  // 胎痕贴地 gy + 0.068、炭黑
  const dyn = v.group.children[1]
  const P = dyn.geometry.attributes.position.array
  let skidVerts = 0
  for (let i = 0; i < 96 * 6; i++) {
    if (Math.abs(P[i * 3 + 1] - 0.568) < 1e-6) skidVerts++
  }
  assert.ok(skidVerts >= 60, '胎痕没贴在 gy + 0.068')

  // 氮气尾焰：active 时火焰区有面积有透明度，关掉即塌缩
  const bp = { wx: 12, wz: -40, yaw: 0.3, roll: 0.05, active: true }
  v.update(1 / 60, t, bp)
  const A = dyn.geometry.attributes.aAlpha.array
  const flameOff = 96 * 6
  let flameLit = 0
  for (let i = flameOff; i < flameOff + 72; i++) if (A[i] > 0.1) flameLit++
  assert.equal(flameLit, 72, '双层双排气尾焰没全亮')
  v.update(1 / 60, t, { ...bp, active: false })
  for (let i = flameOff; i < flameOff + 72; i++) assert.equal(A[i], 0, '尾焰没塌缩')

  // 起步爆发 + 尾流吸气风星
  const p0 = v.stats().particles
  v.emitLaunchBurst(12, -40, 0.3)
  v.emitSlipstream(12, -40, 0.3, 9, 0.2)
  v.update(1 / 60, t, null)
  assert.ok(v.stats().particles > p0, '爆发 / 尾流没补粒子')

  // 冲线礼炮：彩带满额爆发 → 数秒内飘散归零
  v.triggerFinishConfetti(0, -44)
  v.update(1 / 60, t, null)
  assert.equal(v.stats().confetti, 56)
  assertFinite(v.group)
  for (let i = 0; i < 60 * 7; i++) {
    t += 1 / 60
    v.update(1 / 60, t, null)
  }
  assert.equal(v.stats().confetti, 0, '彩带 7 秒内没落完')

  // 幽灵车：显 → 位姿有限 → 隐
  v.setGhostPose({ x: 1.5, z: 2.5, yaw: 0.6, roll: 0.1 }, [10, -40])
  const ghost = v.group.children[2]
  assert.equal(ghost.visible, true)
  assert.ok(v.stats().activeDc >= 1)
  assert.ok(Number.isFinite(ghost.position.x) && Number.isFinite(ghost.position.y))
  assertFinite(v.group)
  v.setGhostPose(null, [10, -40])
  assert.equal(ghost.visible, false)

  // 胎痕渐隐后回到全空闲 0 DC
  for (let i = 0; i < 60 * 6; i++) {
    t += 1 / 60
    v.update(1 / 60, t, null)
  }
  s = v.stats()
  assert.deepEqual(s, { particles: 0, skidSegs: 0, confetti: 0, activeDc: 0 }, '空闲没归零')

  // reset 后再发射仍正常，dispose 干净且不抛错
  for (let i = 0; i < 10; i++) {
    v.emitDrift(11 + i * 0.15, -41, 0.2, 7, 3, 1 / 60)
    t += 1 / 60
    v.update(1 / 60, t, null)
  }
  assert.ok(v.stats().particles > 0)
  v.reset()
  assert.deepEqual(v.stats(), { particles: 0, skidSegs: 0, confetti: 0, activeDc: 0 })
  v.update(1 / 60, t, null)
  assert.equal(v.stats().activeDc, 0)
  v.dispose()
  assert.equal(v.group.children.length, 0)
  v.update(1 / 60, t, null)
  v.reset()
  v.dispose()
})

test('createKartVfx 移动档：池容量 110 / 彩带 24，全流程稳定', () => {
  const v = createKartVfx('mobile', gy)
  let t = 0
  for (let i = 0; i < 200; i++) {
    const a = i * 0.06
    v.emitDrift(10 + Math.sin(a) * 5, -40 + Math.cos(a) * 5, a, 9, 3, 1 / 60)
    v.emitSlipstream(10, -40, a, 9, 1 / 60)
    t += 1 / 60
    v.update(1 / 60, t, i % 3 === 0 ? { wx: 10, wz: -40, yaw: a, roll: 0, active: true } : null)
  }
  const s = v.stats()
  assert.ok(s.particles > 0 && s.particles <= 110, `移动档粒子越界：${s.particles}`)
  assert.ok(s.skidSegs <= 48)
  v.triggerFinishConfetti(0, -44)
  v.update(1 / 60, t, null)
  assert.equal(v.stats().confetti, 24)
  assertFinite(v.group)
  v.setTrailStyle({ sparkA: 0x35e070, sparkB: 0x2f7fd8, smoke: 0xf0a8b8, flameCore: 0xffffff, flameOuter: 0x35e070 })
  v.emitDrift(10, -40, 0, 8, 3, 1 / 60)
  v.update(1 / 60, t, null)
  assertFinite(v.group)
  v.reset()
  v.dispose()
})

test('createKartVfx：外部幽灵几何不被 dispose 误释放', () => {
  const gg = new THREE.BoxGeometry(0.7, 0.3, 1.5)
  const v = createKartVfx('desktop', gy, gg)
  v.setGhostPose({ x: 0, z: 0, yaw: 0, roll: 0 }, [0, 0])
  assert.equal(v.group.children[2].geometry, gg)
  v.dispose()
  assert.ok(gg.attributes.position, '外部几何被误释放')
  gg.dispose()
})