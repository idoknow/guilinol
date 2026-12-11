// 园区游客外观表（life/looks.ts）：肤色 8 档加权、搭配库套数与和谐约束、季节轮廓、与台词说话人哈希一致。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

// kit.ts → look/time 等 Vite 式无扩展名导入 + 裸 JSON 导入：补 .ts / index.ts、把 JSON 包成 ES 模块。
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

const {FITS, SKIN_WEIGHTS, AGES, KIND_SHORTS, KIND_SKIRT, ACC_HAT, buildLooks, parkSeason} = await import('./looks.ts')
const {SKIN_TONES, HAIR_TONES, TONE_STRIDE} = await import('./mesh.ts')
const {LOOK_AGE, LOOK_FEMALE, LOOK_SCALE} = await import('../extras/talk/pick.ts')

const lum = hex => {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map(v => v / 255)
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

test('肤色 8 档：白皙到黝黑拉开、权重合计 100、档数不超 TONE_STRIDE', () => {
  assert.equal(SKIN_TONES.length, 8)
  assert.ok(SKIN_TONES.length <= TONE_STRIDE && HAIR_TONES.length <= TONE_STRIDE)
  assert.deepEqual(SKIN_WEIGHTS.map(([i]) => i).sort(), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.equal(
    SKIN_WEIGHTS.reduce((s, [, w]) => s + w, 0),
    100,
  )
  const order = [5, 0, 1, 2, 3, 4, 6, 7].map(i => lum(SKIN_TONES[i]))
  for (let i = 1; i < order.length; i++) assert.ok(order[i] < order[i - 1], `肤色深浅顺序第 ${i} 档`)
  assert.ok(order[0] / order[7] > 3, '最白与最黑亮度比 > 3（sRGB 亮度）')
})

test('搭配库 ≥ 60 套：每个 性别 × 年龄 × 季节 至少 4 套可选；上下装有深浅对比', () => {
  assert.ok(FITS.length >= 60, `套数 ${FITS.length}`)
  for (const season of [1, 2, 4]) {
    for (let ai = 0; ai < AGES.length; ai++) {
      for (const sex of [0, 1]) {
        const n = FITS.filter(f => (f.sex === 2 || f.sex === sex) && f.ages & (1 << ai) && f.seasons & season).length
        assert.ok(n >= 4, `季节 ${season} 年龄 ${ai} 性别 ${sex} 只有 ${n} 套`)
      }
    }
  }
  for (const f of FITS)
    assert.ok(
      Math.abs(lum(f.top) - lum(f.bottom)) > 0.04,
      `上下装 ${f.top.toString(16)}/${f.bottom.toString(16)} 深浅太近`,
    )
})

test('buildLooks：年龄 / 性别 / 身高与台词说话人哈希一致；肤色、轮廓分布合理；同 look 结果稳定', () => {
  for (const season of ['short', 'long', 'outer']) {
    const L = buildLooks(true, season)
    for (let l = 0; l < 256; l++) {
      assert.equal(L.age[l], LOOK_AGE[l], `look ${l} 年龄`)
      assert.equal(L.sex[l], LOOK_FEMALE[l], `look ${l} 性别`)
      assert.ok(Math.abs(L.scale[l] - LOOK_SCALE[l]) < 1e-6, `look ${l} 身高`)
      assert.ok(L.fit[l] >= 0)
      const w = L.shirt[l * 4 + 3]
      assert.equal(w % TONE_STRIDE, L.skin[l])
      assert.ok(Math.floor(w / TONE_STRIDE) < HAIR_TONES.length)
      assert.ok(L.girth[l] > 0.85 && L.girth[l] < 1.3)
      if (L.age[l] === 3) assert.notEqual(L.kind[l], KIND_SKIRT, '老人不穿半裙')
      if (!L.sex[l]) assert.notEqual(L.kind[l], KIND_SKIRT, '男不穿半裙')
    }
    const skins = new Set(L.skin)
    assert.ok(skins.size >= 7, `${season} 肤色只出 ${skins.size} 档`)
    const fits = new Set(L.fit)
    assert.ok(fits.size >= 12, `${season} 只用了 ${fits.size} 套搭配`)
    const shorts = [...L.kind].filter(k => k === KIND_SHORTS).length
    if (season === 'outer') assert.equal(shorts, 0)
    if (season === 'short') assert.ok(shorts > 40 && [...L.acc].filter(a => a & ACC_HAT).length > 30)
  }
  const a = buildLooks(true, 'long')
  const b = buildLooks(true, 'long')
  assert.deepEqual([...a.shirt], [...b.shirt])
  const base = buildLooks(false, 'long')
  assert.ok(
    base.fit.every(f => f === -1),
    '基线模式不走搭配库',
  )
  assert.ok(
    [...base.pants].some((v, i) => i % 4 === 3 && v >= 0),
    '基线模式中圈色块仍戴帽',
  )
})

test('parkSeason：北京时间 5–9 月短袖、12–2 月外套、其余长袖', () => {
  assert.equal(parkSeason(Date.UTC(2026, 6, 1)), 'short')
  assert.equal(parkSeason(Date.UTC(2026, 11, 10)), 'outer')
  assert.equal(parkSeason(Date.UTC(2026, 3, 10)), 'long')
  assert.equal(parkSeason(Date.UTC(2026, 3, 30, 17)), 'short', '北京时间 5 月 1 日凌晨')
})
