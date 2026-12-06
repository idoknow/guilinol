// IDOK-644 V2 暗部提亮（style/DARKLIFT-PLAN.md）：
// - 移动档太阳由 core/park.ts placeSun → style/sun.ts aimSun 摆（同 mldSunDir 兜底与仰角下限），解决城台临水矮墙等竖直面在移动档落全影档；根治后着色器兜底宏 MLD_SUN_ATMO 多余已删，测试 2 同步改为验证双档均不含该宏；
// - 疯狂秋千青花凉棚底（双档同区）朝下面取消檐底压暗并提升天光；
// - 梦幻旅程馆内（仅移动档）太阳置遮挡（sh = 0，等同桌面阴影贴图结果）并补天光；
// - 桌面档非凉棚区片元数学与参数快照逐项不变。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// toon.ts → kit.ts 及 rides/west.journey/layout.ts 依赖链里含 Vite 无扩展名导入与裸 JSON 导入：
// 同 toon-night.test.mjs，注册解析钩子补 .ts / /index.ts 并把 JSON 包成 ES 模块。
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

const {
  MLD_INDOOR_MOBILE,
  MLD_SHADE,
  MLD_TOON,
  MLD_TOON_RAMP,
  MLD_UNDER_LIFT,
} = await import('./palette.ts')
const { createToonSet, inZone, linearRgb, mldSunDir } = await import('./toon.ts')
const { HALL, inHall } = await import('../rides/west.journey/layout.ts')

/** 跑一遍 onBeforeCompile，拿到注入后的 uniforms / 片元着色器。 */
function compile(mat) {
  const lib = THREE.ShaderLib.lambert
  const shader = {
    uniforms: THREE.UniformsUtils.clone(lib.uniforms),
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
  }
  mat.onBeforeCompile(shader, {})
  return shader
}

/** 按源码顶层 #define 裁掉未启用的 #ifdef MLD_* 块，还原 GLSL 预处理后的有效片元源码。 */
function activeMldGlsl(src) {
  const defs = new Set()
  const out = []
  const stack = []
  for (const line of src.split('\n')) {
    const t = line.trim()
    const isActive = stack.every(s => s !== false)
    const ifdef = /^#ifdef\s+(MLD_\w+)/.exec(t)
    if (ifdef) {
      stack.push(defs.has(ifdef[1]))
      continue
    }
    if (/^#if\b|^#ifdef\b|^#ifndef\b/.test(t)) {
      stack.push(null)
    } else if (/^#else\b/.test(t)) {
      if (stack.length > 0 && stack[stack.length - 1] !== null) {
        stack[stack.length - 1] = !stack[stack.length - 1]
        continue
      }
    } else if (/^#endif\b/.test(t)) {
      const top = stack.pop()
      if (top !== null && top !== undefined) continue
    }
    if (!isActive) continue
    const def = /^#define\s+(MLD_\w+)/.exec(t)
    if (def) defs.add(def[1])
    out.push(line)
  }
  return out.join('\n')
}

/** 参考实现：按 core/park.ts placeSun 原式抄，用于核对 mldSunDir 口径。 */
function placeSunRef(src) {
  const SUN_MIN_Y = 0.16
  const sunDir = new THREE.Vector3(src.x, src.y, src.z)
  if (!(sunDir.lengthSq() > 1e-8)) sunDir.set(0.3, 1, 0.2)
  sunDir.normalize()
  if (sunDir.y < SUN_MIN_Y) {
    const h = Math.hypot(sunDir.x, sunDir.z) || 1
    const k = Math.sqrt(1 - SUN_MIN_Y * SUN_MIN_Y) / h
    sunDir.set(sunDir.x * k, SUN_MIN_Y, sunDir.z * k)
  }
  return sunDir
}

function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x))
}

function mix(a, b, t) {
  return a + (b - a) * t
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

/** 复刻 GLSL mldRamp（3 阶）：同 MLD_TOON_RAMP 与 bandSoft。 */
function mldRampJs(l, bandSoft) {
  const R = MLD_TOON_RAMP
  let b = mix(R.shadow, R.mid, smoothstep(R.t1 - bandSoft, R.t1 + bandSoft, l))
  b = mix(b, R.lit, smoothstep(R.t2 - bandSoft, R.t2 + bandSoft, l))
  return mix(b, l, R.keep)
}

test('1. 桌面快照不变：MLD_TOON / MLD_SHADE / MLD_TOON_RAMP 与原值逐字段一致', () => {
  assert.deepEqual(MLD_SHADE, {
    shadowTint: 0x5b5f9a,
    shadowTintMix: 0.35,
    hemiSky: 0xbfe3ff,
    hemiGround: 0xc9a27a,
    hemiTintMix: 0.4,
    ink: 0x2a1e1a,
    albedoMax: 0.85,
    soffitDarken: 0.22,
  })
  assert.deepEqual(MLD_TOON_RAMP, {
    t1: 0.1,
    t2: 0.45,
    shadow: 0,
    mid: 0.5,
    lit: 0.92,
    keep: 0.3,
  })
  assert.deepEqual(MLD_TOON.desktop, {
    bands: 3,
    bandSoft: 0.08,
    shadowTint: 0x5b5f9a,
    hemiSky: 0xbfe3ff,
    hemiGround: 0xc9a27a,
    rimInk: 0.35,
    inkColor: 0x2a1e1a,
    aoStrength: 0.6,
    baseDarken: 0.15,
    saturation: 1.12,
    patternFadeM: 60,
    hullOutline: true,
  })
  assert.deepEqual(MLD_TOON.mobile, {
    bands: 3,
    bandSoft: 0.08,
    shadowTint: 0x5b5f9a,
    hemiSky: 0xbfe3ff,
    hemiGround: 0xc9a27a,
    rimInk: 0.25,
    inkColor: 0x2a1e1a,
    aoStrength: 0.6,
    baseDarken: 0.15,
    saturation: 1.12,
    patternFadeM: 30,
    hullOutline: false,
  })
})

test('2. 着色器宏分档：两档均不含 MLD_SUN_ATMO / uSun，仅移动档含 MLD_INDOOR；两档同含凉棚区与不同缓存键', () => {
  const dSet = createToonSet('desktop')
  const mSet = createToonSet('mobile')
  const dMat = dSet.slot('toon')
  const mMat = mSet.slot('toon')
  const dFrag = compile(dMat).fragmentShader
  const mFrag = compile(mMat).fragmentShader
  const dActive = activeMldGlsl(dFrag)
  const mActive = activeMldGlsl(mFrag)

  for (const [label, frag, active] of [['desktop', dFrag, dActive], ['mobile', mFrag, mActive]]) {
    assert.doesNotMatch(frag, /#define MLD_SUN_ATMO\b/, `${label} 不应含 #define MLD_SUN_ATMO`)
    assert.doesNotMatch(active, /\bMLD_SUN_ATMO\b/, `${label} 活动代码不应含 MLD_SUN_ATMO`)
    assert.doesNotMatch(frag, /uniform\s+vec3\s+uSun\b/, `${label} 不应含 uniform vec3 uSun`)
    assert.doesNotMatch(active, /uniform\s+vec3\s+uSun\b/, `${label} 活动代码不应含 uniform vec3 uSun`)
    assert.match(frag, /#define MLD_UNDER_K\b/, `${label} 应含 MLD_UNDER_K`)
    assert.match(frag, /mldInZone\(/, `${label} 应含 mldInZone(`)
  }

  assert.doesNotMatch(dFrag, /#define MLD_INDOOR\b/)
  assert.doesNotMatch(dActive, /\bMLD_INDOOR\b/)
  assert.match(mFrag, /#define MLD_INDOOR\b/)
  assert.match(mActive, /\bMLD_INDOOR\b/)

  assert.notEqual(dMat.customProgramCacheKey(), mMat.customProgramCacheKey())
})

test('3. 太阳口径：mldSunDir 与 park.ts placeSun 逐分量一致（≤ 1e-9），单位长且 y ≥ 0.16', () => {
  const cases = [
    { name: '10:00 典型太阳', dir: { x: 0.45, y: 0.75, z: 0.5 } },
    { name: '低仰角贴地（0 < y < 0.16）', dir: { x: 0.9, y: 0.05, z: 0.4 } },
    { name: '地平线下（y < 0）', dir: { x: -0.8, y: -0.3, z: 0.5 } },
    { name: '零向量兜底', dir: { x: 0, y: 0, z: 0 } },
    { name: '极小向量兜底', dir: { x: 1e-6, y: 0, z: 0 } },
    { name: '夜间月亮方向', dir: { x: 0.35, y: 0.62, z: -0.45 } },
  ]
  const out = new THREE.Vector3()
  for (const c of cases) {
    const ret = mldSunDir(c.dir, out)
    assert.equal(ret, out, `${c.name}：应复用 out`)
    const ref = placeSunRef(c.dir)
    assert.ok(Math.abs(out.x - ref.x) <= 1e-9, `${c.name} x 偏差`)
    assert.ok(Math.abs(out.y - ref.y) <= 1e-9, `${c.name} y 偏差`)
    assert.ok(Math.abs(out.z - ref.z) <= 1e-9, `${c.name} z 偏差`)
    assert.ok(Math.abs(out.length() - 1) <= 1e-9, `${c.name} 应为单位向量`)
    assert.ok(out.y >= 0.16 - 1e-12, `${c.name} 仰角应 ≥ 0.16`)
  }
})

test('4. 双档同色 · 城台临水矮墙：竖直面直射 ramp 差 ≤ 0.02；修前移动档（太阳正顶）回归差 > 0.2', () => {
  // 口径：矮墙无遮挡（sh = 1）、两档同顶点色同材质；桌面取 placeSun 方向，移动修后取 mldSunDir(同一 env)。
  const env10 = { x: 0.45, y: 0.75, z: 0.5 }
  const sunD = placeSunRef(env10)
  const sunM = mldSunDir(env10, new THREE.Vector3())
  const sunMobileBefore = new THREE.Vector3(0, 1, 0)
  const normals = [
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(1, 0, 0),
  ]

  for (const n of normals) {
    const sh = 1
    const bandD = mldRampJs(clamp(n.dot(sunD), 0, 1) * sh, MLD_TOON.desktop.bandSoft)
    const bandM = mldRampJs(clamp(n.dot(sunM), 0, 1) * sh, MLD_TOON.mobile.bandSoft)
    assert.ok(Math.abs(bandD - bandM) <= 0.02, `法线 (${n.x},${n.y},${n.z}) 双档 band 差应 ≤ 0.02，实得 ${Math.abs(bandD - bandM)}`)
  }

  // 回归哨兵：修前移动档太阳固定 (0, 1, 0)，朝南竖直面 n = (0, 0, 1) dotNL = 0 全落影档。
  const south = normals[0]
  const bandD = mldRampJs(clamp(south.dot(sunD), 0, 1), MLD_TOON.desktop.bandSoft)
  const bandBefore = mldRampJs(clamp(south.dot(sunMobileBefore), 0, 1), MLD_TOON.mobile.bandSoft)
  assert.ok(bandD - bandBefore > 0.2, `修前移动档在 10:00 应显著偏暗（差 > 0.2），实得 ${bandD - bandBefore}`)
})

test('5. 双档同色 · 秋千凉棚底：两档 MLD_UNDER_* 字面量一致，凉棚底相对影里竖直墙天光 ≥ 0.75（修前 < 0.4）', () => {
  const dFrag = compile(createToonSet('desktop').slot('toon')).fragmentShader
  const mFrag = compile(createToonSet('mobile').slot('toon')).fragmentShader
  const underDefs = (frag) => frag.match(/^#define MLD_UNDER_\w+\b.+$/gm) ?? []
  const dUnder = underDefs(dFrag)
  const mUnder = underDefs(mFrag)
  assert.equal(dUnder.length, 5, '应包含 C / U / H / Y / K 五个 MLD_UNDER_* 宏')
  assert.deepEqual(dUnder, mUnder, '双档 MLD_UNDER_* 字面量必须完全相同')

  // 半球光颜色取 look/config.ts：hemiSky 0xc9dcea、hemiGround 0x6f6a5e（线性亮度）；
  // MLD_SHADE 的 hemiSky / hemiGround 色偏在 tintMultiplier 里已按亮度归一，对明度比值影响可忽略。
  const luma = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
  const skyLin = luma(linearRgb(0xc9dcea))
  const gndLin = luma(linearRgb(0x6f6a5e))
  const hemi = (ny) => mix(gndLin, skyLin, 0.5 * ny + 0.5)

  const wallHemi = hemi(0)
  const ny = -0.976
  const down = smoothstep(0.25, 0.9, -ny)
  const inside = inZone(MLD_UNDER_LIFT.zone, 151.489, 152 + 3.0, 128.623)
  assert.equal(inside, 1)
  const under = down * inside

  const afterRatio = (hemi(ny) * mix(1, MLD_UNDER_LIFT.k, under) * (1 - MLD_SHADE.soffitDarken * down * (1 - under))) / wallHemi
  const beforeRatio = (hemi(ny) * (1 - MLD_SHADE.soffitDarken * down)) / wallHemi
  assert.ok(afterRatio >= 0.75, `修后凉棚底相对影里竖直墙天光应 ≥ 0.75，实得 ${afterRatio.toFixed(3)}`)
  assert.ok(beforeRatio < 0.4, `修前凉棚底相对影里竖直墙天光应 < 0.4，实得 ${beforeRatio.toFixed(3)}`)
})

test('6. 区域不漏：凉棚区与馆内区边界准确，且馆内区与 layout.inHall 网格采样一致', () => {
  const uz = MLD_UNDER_LIFT.zone
  assert.equal(inZone(uz, 151.489, 152 + 3.0, 128.623), 1)
  assert.equal(inZone(uz, 151.489 + 6, 152 + 3.0, 128.623), 0)
  assert.equal(inZone(uz, 151.489 - 6, 152 + 3.0, 128.623), 0)
  assert.equal(inZone(uz, 151.489, 152 + 3.0, 128.623 + 6), 0)
  assert.equal(inZone(uz, 151.489, 152 + 3.0, 128.623 - 6), 0)
  assert.equal(inZone(uz, 151.489, 152.2, 128.623), 0)
  assert.equal(inZone(uz, 151.489, 158, 128.623), 0)

  const iz = MLD_INDOOR_MOBILE.zone
  assert.equal(inZone(iz, 233.6, 155, -15.3), 1)
  assert.equal(inZone(iz, 238.2 + 0.5, 155, -15.3), 0)
  assert.equal(inZone(iz, 229.0 - 0.5, 155, -15.3), 0)
  assert.equal(inZone(iz, 233.6, 155, -3.0 + 0.5), 0)
  assert.equal(inZone(iz, 233.6, 155, -27.6 - 0.5), 0)
  assert.equal(inZone(iz, 238.2 + 0.3, 155, -15.3), 0)
  assert.equal(inZone(iz, 229.0 - 0.3, 155, -15.3), 0)
  assert.equal(inZone(iz, 233.6, 155, -3.0 + 0.3), 0)
  assert.equal(inZone(iz, 233.6, 155, -27.6 - 0.3), 0)
  assert.equal(inZone(iz, 233.6, 159.5, -15.3), 0)
  // 暗色内壳墙面（局部 |lx+0.3| = 12.3、|lz+1| = 4.6）稳在区内；外壳外墙面（12.5 / 4.8）在区外。
  assert.equal(inZone(iz, 238.2, 155, -15.3), 1)
  assert.equal(inZone(iz, 229.0, 155, -15.3), 1)
  assert.equal(inZone(iz, 233.6, 155, -3.0), 1)
  assert.equal(inZone(iz, 233.6, 155, -27.6), 1)
  assert.equal(inZone(iz, 238.4, 155, -15.3), 0)
  assert.equal(inZone(iz, 228.8, 155, -15.3), 0)
  assert.equal(inZone(iz, 233.6, 155, -2.8), 0)
  assert.equal(inZone(iz, 233.6, 155, -27.8), 0)

  // 跨馆框内外网格采样（12 × 20 = 240 点，跳过边界 0.15 m 内点（区比 inHall 外扩 0.1 m）后保证 ≥ 200 点），核对 inHall(x, z) ⇔ inZone(iz, x, 155, z) === 1。
  const nx = 12
  const nz = 20
  let checked = 0
  let insideCount = 0
  let outsideCount = 0
  for (let i = 0; i < nx; i++) {
    const x = HALL[0] - 7.5 + (i / (nx - 1)) * 13.0
    for (let j = 0; j < nz; j++) {
      const z = HALL[1] - 15.0 + (j / (nz - 1)) * 30.6
      const lx = -(z - HALL[1])
      const lz = x - HALL[0]
      if (Math.abs(Math.abs(lx + 0.3) - 12.3) <= 0.15 || Math.abs(Math.abs(lz + 1) - 4.6) <= 0.15) continue
      const h = inHall(x, z)
      const zHit = inZone(iz, x, 155, z)
      assert.equal(zHit, h ? 1 : 0, `点 (${x.toFixed(2)}, ${z.toFixed(2)}) 馆内判定不一致：inHall=${h}, inZone=${zHit}`)
      checked++
      if (h) insideCount++
      else outsideCount++
    }
  }
  assert.ok(checked >= 200, `有效网格采样点应 ≥ 200，实得 ${checked}`)
  assert.ok(insideCount > 0 && outsideCount > 0, '采样应同时覆盖馆内与馆外')
})

// 定值护栏（DARKLIFT-PLAN「定值」）：馆内 k 在实测候选 1.2–1.9 内且不过上限 2.5（再高内壳发灰、失去暗乘气氛）；凉棚 k 只提亮不压暗。
test('7. 定值护栏：馆内 k ∈ [1.2, 2.5]，凉棚 k ∈ (1, 4]', () => {
  assert.ok(MLD_INDOOR_MOBILE.k >= 1.2 && MLD_INDOOR_MOBILE.k <= 2.5, `MLD_INDOOR_MOBILE.k = ${MLD_INDOOR_MOBILE.k}`)
  assert.ok(MLD_UNDER_LIFT.k > 1 && MLD_UNDER_LIFT.k <= 4, `MLD_UNDER_LIFT.k = ${MLD_UNDER_LIFT.k}`)
})
