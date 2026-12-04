// IDOK-644 R4 C 组 · 内容三角形占比（park/core/content-share.ts）：分类表锁死 + 口径算例。零 THREE / DOM。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  INFRA_EXACT,
  MLD_CONTENT_SHARE_MIN,
  classifyTriKey,
  contentShare,
  isKnownTriKey,
  meetsContentShare,
} from './content-share.ts'

test('验收线 = 55%', () => {
  assert.equal(MLD_CONTENT_SHARE_MIN, 0.55)
})

test('基建表锁死：§A2 清单 + 天空穹顶 + 阴影代理，一个不多一个不少', () => {
  assert.deepEqual([...INFRA_EXACT].sort(), [
    'merryland-sky',
    'mld-bridges-mirror',
    'mld-far',
    'mld-far-ground',
    'mld-pave',
    'mld-shore-walls',
    'mld-skyline',
    'mld-solid-bridges',
    'mld-terrain',
    'mld-water',
  ])
  for (const n of [
    ...INFRA_EXACT,
    'mld-bridges:0',
    'mld-bridges:lake-3',
    'mld-caster',
    'mld-trees-caster',
    'mld-bus-caster',
    'china/gate:near:caster',
  ]) assert.equal(classifyTriKey(n), 'infra', n)
})

test('内容：簇 / 散件簇 / 人群 / 树 / 路边带 / 设施 / 招牌 / 夜灯实体都算内容', () => {
  for (const n of [
    'china/gate:near',
    'china/gate:near:toon',
    'west/street:mid',
    'dress/cell:12:-3:near',
    'dress/cell:0:7:mid',
    'mld-solid-china',
    'mld-solid-common',
    'mld-crowd-near',
    'mld-crowd-mid',
    'mld-crowd-glol-baked-0',
    'mld-crowd-shadow',
    'mld-festive-balloons-static',
    'mld-trees-round',
    'mld-trees-bush',
    'mld-ride-rig',
    'mld-mascot',
    'mld-avatar-body',
    'mld-return-bus',
    'mld-cloth',
    'mld-night',
    'mld-neon',
    'mld-chase',
    'mld-signs',
    'mld-contact-shadows',
    'mld-pools',
    'mld-china-carousel-rotor',
    'mld-dream-flying-swings',
    'mld-europe-karts-body',
    'mld-pp-pirate',
    'mld-pp-pacific-boats',
    'Walker',
    'rest-face',
    'creator-hair',
    'creator-body-outline',
    'creator-outline',
    'creator-skirt',
    'attach_torso',
    'passer-by backpack',
  ]) {
    assert.equal(classifyTriKey(n), 'content', n)
    assert.ok(isKnownTriKey(n), `${n} 应已登记`)
  }
})

test('近似名不误判：mld-terrain-x / mld-pave2 / mld-farm 都不是基建（整名匹配）', () => {
  for (const n of ['mld-terrain-x', 'mld-pave2', 'mld-farm', 'mld-water-fx', 'mld-bridges']) assert.equal(classifyTriKey(n), 'content', n)
})

test('没登记的名字按内容计，但记进 strayTris', () => {
  const s = contentShare(new Map([['(unnamed)', 300], ['china/gate:near', 700]]), { mirrorTris: 0, shadowTris: 0 })
  assert.equal(s.contentTris, 1000)
  assert.equal(s.strayTris, 300)
  assert.equal(isKnownTriKey('(unnamed)'), false)
})

test('口径算例：share 分母含倒影与阴影，shareMain 只看主画面', () => {
  const byName = new Map([
    ['mld-terrain', 15_800],
    ['mld-pave', 17_500],
    ['mld-bridges:0', 10_000],
    ['mld-bridges:1', 8_000],
    ['mld-skyline', 3_000],
    ['china/gate:near', 40_000],
    ['mld-crowd-near', 20_000],
    ['mld-trees-round', 12_000],
  ])
  const s = contentShare(byName, { mirrorTris: 9_000, shadowTris: 14_700 })
  assert.equal(s.contentTris, 72_000)
  assert.equal(s.infraTris, 54_300)
  assert.equal(s.passTris, 23_700)
  assert.equal(s.share, Math.round((72_000 / 150_000) * 1000) / 1000)
  assert.equal(s.shareMain, Math.round((72_000 / 126_300) * 1000) / 1000)
  assert.equal(s.strayTris, 0)
  assert.equal(meetsContentShare(s), false)
  assert.equal(meetsContentShare({ share: 0.55 }), true)
})

test('A2 诊断帧（基建 ≈ 65%）判不达标；内容过半且附加 pass 收住后达标', () => {
  const before = contentShare(new Map([['mld-pave', 65_000], ['china/gate:near', 18_000], ['(unnamed)', 17_000]]), { mirrorTris: 0, shadowTris: 0 })
  assert.equal(before.share, 0.35)
  assert.equal(meetsContentShare(before), false)
  const after = contentShare(new Map([['mld-terrain', 30_000], ['china/gate:near', 90_000]]), { mirrorTris: 12_000, shadowTris: 18_000 })
  assert.equal(after.share, 0.6)
  assert.ok(meetsContentShare(after))
})

test('空帧 / 非法输入不出 NaN', () => {
  const empty = contentShare(new Map(), { mirrorTris: 0, shadowTris: 0 })
  assert.deepEqual(empty, { contentTris: 0, infraTris: 0, passTris: 0, share: 0, shareMain: 0, strayTris: 0 })
  assert.equal(meetsContentShare(empty), false)
  const bad = contentShare(new Map([['mld-pave', NaN], ['china/gate:near', -5], ['west/a:near', 100]]), { mirrorTris: NaN, shadowTris: -1 })
  assert.deepEqual(bad, { contentTris: 100, infraTris: 0, passTris: 0, share: 1, shareMain: 1, strayTris: 0 })
})
