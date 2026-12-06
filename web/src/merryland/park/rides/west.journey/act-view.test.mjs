// @frame plan
// 验证梦幻旅程幕灯网格：单 DC、移动档光斑落点同桌面、三角预算受控、桌面档几何不变。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

const THREE = await import('three')
const { CH_CHEST, createActView } = await import('./act-view.ts')

const NCH = CH_CHEST + 1

const isLit = (arr, o) => arr[o] > 1e-6 || arr[o + 1] > 1e-6 || arr[o + 2] > 1e-6
const keyV3 = (arr, o) => {
  const f = (v) => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4)
  return `${f(arr[o])},${f(arr[o + 1])},${f(arr[o + 2])}`
}

/** 按通道收集光斑中心集合（同一首顶点 A ≥ 4 三角、A 非零且该组所有三角 B/C 均为零）。 */
function collectSpotCenters(av) {
  av.place(new THREE.Matrix4())
  const pos = av.mesh.geometry.getAttribute('position').array
  const col = av.mesh.geometry.getAttribute('color').array
  const triCount = Math.round(pos.length / 9)
  const perChannel = []

  for (let ch = 0; ch < NCH; ch++) {
    const levels = new Float32Array(CH_CHEST)
    let chest = 0
    if (ch < CH_CHEST) levels[ch] = 1
    else chest = 1
    av.setLevels(levels, chest)
    av.flush()

    const groups = new Map()
    for (let t = 0; t < triCount; t++) {
      const oA = t * 9
      const oB = oA + 3
      const oC = oA + 6
      if (!isLit(col, oA)) continue
      const k = keyV3(pos, oA)
      let g = groups.get(k)
      if (!g) {
        g = { count: 0, rimAllZero: true }
        groups.set(k, g)
      }
      g.count++
      if (isLit(col, oB) || isLit(col, oC)) g.rimAllZero = false
    }

    const centers = new Set()
    for (const [k, g] of groups) {
      if (g.count >= 4 && g.rimAllZero) centers.add(k)
    }
    perChannel.push(centers)
  }
  return perChannel
}

/**
 * 桌面档原代码三角数精确推算（固定常量 724 + 东墙散星 2K）：
 * - ① 矿洞 MINE：7 簇 × 3 晶 × 4 = 84；5 地面光池 × 10 = 50；5 北墙晕光 × 8 = 40；2 岩墙晕光 × 8 = 16；1 车道青池 × 14 = 14；3 矿灯暖池 × 8 = 24 → 228
 * - ② 峡谷 CANYON：3 石笋 × (12 晕光 + 10 光池) = 66；1 晚霞 × 16 = 16；1 车道橙池 × 12 = 12 → 94
 * - ③ 星河 STARS：银心双扇 16 + 12 = 28；30 旋臂星 × 2 = 60；26 顶棚星 × 2 = 52；2 紫光池 × 10 = 20；东墙 10 次采样中落出银心椭圆的 K 颗 × 2 → 160 + 2K
 * - ④ 火车 TRAIN：灯面 10 + 大灯晕光 14 + 光柱 2×2 + 炉膛 8 + 西墙暖光 14 + 车道池 12 → 62
 * - ⑤ 黄金 GOLD：3 金堆 × (12 晕光 + 10 光池 + 14 南墙 + 2×2 闪星 × 2) = 132；1 车道金池 × 14 = 14 → 146
 * - ⑥ 宝箱 CH_CHEST：箱口 8 + 交叉光柱 2×2 + 晕光 12 + 光池 10 → 34
 * 静态确定部分 = 228 + 94 + 160 + 62 + 146 + 34 = 724；东墙散星 K 由原代码 rand(644) 前序序列唯一确定。
 */
const DESKTOP_STATIC_TRI = 724
const DESKTOP_EAST_WALL_STARS = (() => {
  let a = 644 >>> 0
  const R = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  // ① 矿洞：7 簇 × 3 晶 × 6 次 R() = 126
  for (let i = 0; i < 7 * 3 * 6; i++) R()
  // ③ 星河旋臂：30 颗（th, r, s, c 条件分支 1~2 次）
  for (let i = 0; i < 30; i++) {
    R(); R(); R()
    if (R() >= 0.35) R()
  }
  // ③ 星河顶棚散星：26 颗（x, z, c 条件分支 1~2 次, s）
  for (let i = 0; i < 26; i++) {
    R(); R()
    if (R() >= 0.3) R()
    R()
  }
  // ③ 东墙散星：10 次采样，落出银心椭圆（GAL z=-0.6, y=3.0）计 1 颗并消耗 1 次尺寸 R()
  let kept = 0
  for (let i = 0; i < 10; i++) {
    const z = -5.2 + R() * 8.6
    const y = 0.9 + R() * 4.4
    if (Math.hypot((z - -0.6) / 2.7, (y - 3.0) / 1.9) < 1.05) continue
    R()
    kept++
  }
  return kept
})()
const EXPECTED_DESKTOP_TRI = DESKTOP_STATIC_TRI + DESKTOP_EAST_WALL_STARS * 2
// 晚霞扇 / 星河紫扇移动档 10 → 14 段（V2-POLISH3，边缘不再棱）：各 +4△，共 +8△
const EXPECTED_MOBILE_TRI = 466

/**
 * 修前移动档每通道光斑中心数（按原 act-view.ts 逐幕数出）：
 * - ch 0 矿洞 MINE：3（仅 1 北墙根池 + 1 岩墙顶晕光 + 1 车道长池；缺 4 地面池、5 北墙晕光、1 岩墙晕光、3 矿灯暖池）
 * - ch 1 峡谷 CANYON：4（仅 1 石笋晕光 + 1 石笋池 + 1 晚霞 + 1 车道池；缺另 2 处石笋晕光与光池）
 * - ch 2 星河 STARS：3（2 银心扇 + 1 合并紫光池 [5.0,0]；未对齐桌面 [3.0,0] 与 [6.5,0]）
 * - ch 3 火车 TRAIN：3（大灯晕光 + 炉膛 + 车道池；缺西墙暖光；大灯灯面 rim 非黑不计光斑）
 * - ch 4 黄金 GOLD：3（仅 1 金堆晕光 + 1 金堆池 + 1 车道池；缺另 2 金堆及 3 处南墙暖光）
 * - ch 5 宝箱 CH_CHEST：3（箱口扇 + 晕光 + 光池）
 */
const PRE_MOBILE_CENTER_COUNTS = [3, 4, 3, 3, 3, 3]
const EXPECTED_CENTER_COUNTS = [16, 8, 4, 4, 10, 3]

test('act-view 移动档光斑落点对齐桌面且保持单 DC 与三角预算', (t) => {
  assert.equal(CH_CHEST, 5)
  const desktop = createActView(false)
  const mobile = createActView(true)
  try {
    // ① 两档 av.mesh 都存在且仅为一个 Mesh（1 DC）
    assert.ok(desktop.mesh instanceof THREE.Mesh)
    assert.ok(mobile.mesh instanceof THREE.Mesh)
    assert.equal(desktop.mesh.children.length, 0)
    assert.equal(mobile.mesh.children.length, 0)

    const deskCenters = collectSpotCenters(desktop)
    const mobCenters = collectSpotCenters(mobile)

    // ② 每个通道移动档光斑中心集合 === 桌面档集合
    for (let ch = 0; ch < NCH; ch++) {
      assert.deepStrictEqual(
        [...mobCenters[ch]].sort(),
        [...deskCenters[ch]].sort(),
        `channel ${ch} mobile spot centers must exactly match desktop`,
      )
      assert.equal(mobCenters[ch].size, EXPECTED_CENTER_COUNTS[ch], `channel ${ch} expected spot count`)
    }

    // ③ 移动档总三角 < 桌面档总三角，且移动档 ≤ 800
    t.diagnostic(`triangles: desktop=${desktop.tri} (eastWallStars=${DESKTOP_EAST_WALL_STARS}), mobile=${mobile.tri}`)
    assert.ok(mobile.tri < desktop.tri, `mobile.tri (${mobile.tri}) should be < desktop.tri (${desktop.tri})`)
    assert.ok(mobile.tri <= 800, `mobile.tri (${mobile.tri}) should be <= 800`)
    assert.equal(mobile.tri, EXPECTED_MOBILE_TRI)

    // ④ 回归哨兵：修后移动档每通道光斑中心数显著多于修前（重点矿洞 0 / 峡谷 1 / 黄金归途 4，含星河 2 / 火车 3）
    for (const ch of [0, 1, 2, 3, 4]) {
      assert.ok(
        mobCenters[ch].size > PRE_MOBILE_CENTER_COUNTS[ch],
        `channel ${ch} mobile spots (${mobCenters[ch].size}) should exceed pre-fix (${PRE_MOBILE_CENTER_COUNTS[ch]})`,
      )
    }
    assert.equal(mobCenters[5].size, PRE_MOBILE_CENTER_COUNTS[5])

    // ⑤ 桌面档几何快照守门：总三角数及顶点数严格等于修前原代码推算值
    assert.equal(desktop.tri, EXPECTED_DESKTOP_TRI)
    assert.equal(desktop.mesh.geometry.getAttribute('position').count, EXPECTED_DESKTOP_TRI * 3)
  } finally {
    desktop.dispose()
    mobile.dispose()
  }
})
