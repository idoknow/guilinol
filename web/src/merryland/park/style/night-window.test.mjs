// @frame plan
// 夜窗配色与台阶街窗格回归单测：校验线性峰值封顶、build.ts 倍率防漂移、双档同色、三角不增与桌面窗格分片。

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
const { Bucket, Kit } = await import('../../kit.ts')
const { buildStairStreet } = await import('../lands/europe/stair-street-build.ts')
const { NEON_BUCKET, STAIR_WINDOW_GLASS, WINDOW_PEAK_CAP } = await import('./night.ts')

const OLD_WIN_HEX = 0xffe2a8
const LAMP_HEX = 0xffe2a8
const PEAK_MUL = NEON_BUCKET.gain * (1 + NEON_BUCKET.chase) // 2.5 × 1.1 = 2.75
const COLOR_EPS = 1e-6

function makeFakeBuild(tier) {
  const bS = new Bucket()
  const bN = new Bucket()
  const bSg = new Bucket()
  const bC = new Bucket()
  const bCh = new Bucket()
  const build = {
    solid: { europe: new Kit(bS) },
    neon: new Kit(bN),
    sign: new Kit(bSg),
    cloth: new Kit(bC),
    chase: new Kit(bCh),
    glows: { add() {} },
    clear: [],
    extra: [],
    toon: { tier },
  }
  return { build, buckets: { solid: bS, neon: bN, sign: bSg, cloth: bC, chase: bCh } }
}

function partTris(part) {
  const g = part.geo
  return (g.index ? g.index.count : g.attributes.position.count) / 3
}

function colorEq(a, b, eps = COLOR_EPS) {
  return Math.abs(a.r - b.r) <= eps && Math.abs(a.g - b.g) <= eps && Math.abs(a.b - b.b) <= eps
}

function linearPeak(color) {
  return Math.max(color.r, color.g, color.b) * PEAK_MUL
}

// 收集 Bucket.parts 最终写入的线性顶点色集合（与 kit.ts Bucket.build 一致：无 geo.attributes.color 时即 part.color，有时逐顶点相乘）
function collectPartColors(parts) {
  const unique = []
  const pushUnique = (c) => {
    if (!unique.some((u) => colorEq(u, c))) unique.push(c)
  }
  for (const part of parts) {
    const vc = part.geo.attributes.color
    if (vc) {
      for (let i = 0; i < vc.count; i++) {
        pushUnique(
          new THREE.Color().setRGB(
            vc.getX(i) * part.color.r,
            vc.getY(i) * part.color.g,
            vc.getZ(i) * part.color.b,
            THREE.LinearSRGBColorSpace,
          ),
        )
      }
    } else {
      pushUnique(part.color.clone())
    }
  }
  return unique
}

test('峰值封顶且保持暖色，能拦截修前过曝色', () => {
  // 口径：THREE.Color(hex) 在 ColorManagement 开启下存线性值；入夜峰值 = max(r, g, b) × gain × (1 + chase)
  const c = new THREE.Color(STAIR_WINDOW_GLASS)
  const peak = linearPeak(c)
  assert.ok(peak <= WINDOW_PEAK_CAP, `入夜线性峰值过高: ${peak.toFixed(4)} > ${WINDOW_PEAK_CAP}`)
  assert.ok(peak >= 0.8, `入夜线性峰值过暗: ${peak.toFixed(4)} < 0.8`)
  assert.ok(c.r > c.g && c.g > c.b, `暖色序不成立: r=${c.r.toFixed(4)}, g=${c.g.toFixed(4)}, b=${c.b.toFixed(4)}`)

  const gr = c.g / c.r
  const br = c.b / c.r
  assert.ok(gr >= 0.5 && gr <= 0.75, `g/r=${gr.toFixed(4)} 超出 [0.5, 0.75]`)
  assert.ok(br <= 0.35, `b/r=${br.toFixed(4)} > 0.35`)

  // 修前色 0xffe2a8 同式 > 1（纯白截断），确认本口径可拦截回归
  const oldPeak = linearPeak(new THREE.Color(OLD_WIN_HEX))
  assert.ok(oldPeak > 1, `修前色 0xffe2a8 峰值应 > 1，实测 ${oldPeak.toFixed(4)}`)
})

test('NEON_BUCKET 与 park/build.ts 共享 neon 桶参数防漂移', () => {
  const src = readFileSync(new URL('../build.ts', import.meta.url), 'utf8')
  const m = src.match(
    /neonMaterial\(\s*\{\s*speed:\s*0\.22\s*,\s*chase:\s*([0-9.]+)\s*,\s*day:\s*([0-9.]+)\s*,\s*gain:\s*([0-9.]+)\s*,?\s*\}\s*\)/,
  )
  assert.ok(m, '未在 park/build.ts 中匹配到 neonMaterial({ speed: 0.22, chase, day, gain })')
  assert.equal(Number(m[1]), NEON_BUCKET.chase, 'chase 与 build.ts 漂移')
  assert.equal(Number(m[2]), NEON_BUCKET.day, 'day 与 build.ts 漂移')
  assert.equal(Number(m[3]), NEON_BUCKET.gain, 'gain 与 build.ts 漂移')
})

test('双档窗玻璃同色且非灯笼 neon 顶点色入夜峰值 ≤ 1', () => {
  const winColor = new THREE.Color(STAIR_WINDOW_GLASS)
  const lampColor = new THREE.Color(LAMP_HEX)

  const desk = makeFakeBuild('desktop')
  buildStairStreet(desk.build)
  const mob = makeFakeBuild('mobile')
  buildStairStreet(mob.build)

  const deskColors = collectPartColors(desk.buckets.neon.parts)
  const mobColors = collectPartColors(mob.buckets.neon.parts)

  // 移动档只含窗玻璃一色；桌面档除窗玻璃外仅多门边小灯笼 LAMP 一色
  assert.equal(mobColors.length, 1, `移动档 neon 桶颜色数应为 1，实测 ${mobColors.length}`)
  assert.ok(colorEq(mobColors[0], winColor), '移动档 neon 桶色不等于线性(STAIR_WINDOW_GLASS)')

  const deskGlassColors = deskColors.filter((c) => !colorEq(c, lampColor))
  assert.equal(deskGlassColors.length, 1, `桌面档除 LAMP 外应只含 1 种窗玻璃色，实测 ${deskGlassColors.length}`)
  assert.ok(colorEq(deskGlassColors[0], winColor), '桌面档窗玻璃色不等于线性(STAIR_WINDOW_GLASS)')
  assert.ok(deskColors.some((c) => colorEq(c, lampColor)), '桌面档应保留门边小灯笼 LAMP 原色')
  assert.equal(deskColors.length, 2, `桌面档 neon 桶应仅有窗玻璃 + LAMP 两色，实测 ${deskColors.length}`)
  assert.ok(colorEq(deskGlassColors[0], mobColors[0]), '桌面与移动档窗玻璃色不一致')

  // 除 LAMP 外，两档任何 neon 顶点色入夜峰值（× 2.75）均不可 > 1
  for (const [tier, colors] of [['desktop', deskColors], ['mobile', mobColors]]) {
    for (const c of colors) {
      if (tier === 'desktop' && colorEq(c, lampColor)) continue
      const peak = linearPeak(c)
      assert.ok(peak <= 1, `${tier} 存在入夜截白的非灯笼 neon 色，峰值=${peak.toFixed(4)} > 1`)
    }
  }
})

test('三角不增（口径同 stair-street.test 预算 + 路由 + 净空）', (t) => {
  // 修前实测基准：desktop total=2912 (solid=2092, neon=420, cloth×2=400)；mobile total=700 (solid=544, neon=92, cloth×2=64)
  // darklift2：移动档 19 扇窗（底层 8 + 二层 9 + 街口 2）由整片 2△ 改十字窗格（窗套底板 2△ + 4 片玻璃 8△），每扇 +8△ → 852；
  // 窗套进 europe 实体桶、玻璃进 neon 桶，都并进已有合批（0 DC），派单允许第 4 条增三角并写明增量。
  const caps = { desktop: 2912, mobile: 852 }
  for (const tier of ['desktop', 'mobile']) {
    const { build, buckets } = makeFakeBuild(tier)
    buildStairStreet(build)

    const sumTris = (parts) => parts.reduce((acc, part) => acc + partTris(part), 0)
    const solidTris = sumTris(buckets.solid.parts)
    const neonTris = sumTris(buckets.neon.parts)
    const clothTris = sumTris(buckets.cloth.parts) * 2
    const total = solidTris + neonTris + clothTris

    t.diagnostic(`${tier}: total=${total} (solid=${solidTris}, neon=${neonTris}, cloth×2=${clothTris})`)
    assert.ok(total <= caps[tier], `${tier} 总三角数超过修前基准: ${total} > ${caps[tier]}`)
  }
})

test('桌面窗格存在（窗玻璃分片数高于修前且无单块橱窗盒）', (t) => {
  // 口径：统计桌面 neon 桶中颜色匹配 STAIR_WINDOW_GLASS（排除 LAMP 小灯笼）的部件数。
  // 修前桌面窗玻璃共 62 个部件（9 门楣半圆 + 8 底层橱窗 12△ box + 2 街口橱窗 + 18 拱窗×2 + 7 背窗）；
  // 修后 8 扇底层橱窗 1→4 片（+24）、2 扇街口橱窗 1→4 片（+6）、18 扇拱窗 2→3 片（+18），共 110 个部件。
  const BEFORE_WIN_PARTS = 62
  const winColor = new THREE.Color(STAIR_WINDOW_GLASS)

  const { build, buckets } = makeFakeBuild('desktop')
  buildStairStreet(build)

  const winParts = buckets.neon.parts.filter((part) => colorEq(part.color, winColor))
  const fourTriArches = winParts.filter((part) => partTris(part) === 4)
  const maxWinPartTris = Math.max(...winParts.map(partTris))

  t.diagnostic(`desktop neon 窗玻璃部件=${winParts.length}（修前 ${BEFORE_WIN_PARTS}），4△拱顶=${fourTriArches.length}，单片最大=${maxWinPartTris}△`)
  assert.ok(winParts.length > BEFORE_WIN_PARTS, `窗玻璃部件数未高于修前: ${winParts.length} <= ${BEFORE_WIN_PARTS}`)
  assert.ok(winParts.length >= BEFORE_WIN_PARTS + 8 * 3, `底层 8 扇橱窗未拆分 2×2 窗格: ${winParts.length}`)
  assert.ok(maxWinPartTris <= 6, `仍存在旧 12△ 整块橱窗盒: maxPartTris=${maxWinPartTris}`)
  assert.ok(fourTriArches.length > 0, '缺少 paneArch 4 段半圆拱玻璃片')
})

test('移动档台阶街窗格（0 DC，19 扇窗各 4 片玻璃）', (t) => {
  // 修前移动档窗玻璃共 28 个部件（19 扇整片窗各 1 片 2△ + 9 个门楣半圆 6△）；
  // 修后 19 扇窗改 paneRect 十字窗格，各 4 片 2△ 玻璃 → 76 片 2△ + 9 个门楣半圆 = 85 个部件。
  const winColor = new THREE.Color(STAIR_WINDOW_GLASS)

  const { build, buckets } = makeFakeBuild('mobile')
  buildStairStreet(build)

  const winParts = buckets.neon.parts.filter((part) => colorEq(part.color, winColor))
  const twoTriPanes = winParts.filter((part) => partTris(part) === 2)

  t.diagnostic(`mobile neon 窗玻璃部件=${winParts.length}（修前 28），2△窗格片=${twoTriPanes.length}`)
  assert.ok(winParts.length >= 85, `移动档窗玻璃部件数不足 85: ${winParts.length}`)
  assert.ok(twoTriPanes.length >= 76, `移动档 2△ 窗玻璃片数不足 76: ${twoTriPanes.length}`)

  // 移动档 Bucket 数量不变：仅用到 makeFakeBuild 已有的 solid.europe / neon / cloth 三个桶
  assert.deepEqual(Object.keys(build.solid), ['europe'], `移动档不应新增 solid 桶: ${Object.keys(build.solid).join(', ')}`)
  assert.ok(buckets.solid.parts.length > 0, '移动档 solid.europe 桶不应为空')
  assert.ok(buckets.neon.parts.length > 0, '移动档 neon 桶不应为空')
  assert.ok(buckets.cloth.parts.length > 0, '移动档 cloth 桶不应为空')
  assert.equal(buckets.sign.parts.length, 0, `移动档不应写入 sign 桶: ${buckets.sign.parts.length}`)
  assert.equal(buckets.chase.parts.length, 0, `移动档不应写入 chase 桶: ${buckets.chase.parts.length}`)
})
