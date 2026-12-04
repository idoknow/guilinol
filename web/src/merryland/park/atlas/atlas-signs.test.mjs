/**
 * IDOK-644 招牌单一来源：图集文字 = 八区片区卡 spec.signs 原文并集，atlas.ts 不硬编码招牌字。
 * 运行：node --test web/src/merryland/park/atlas/atlas-signs.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ATLAS_SIGN_BIND, atlasSignTexts, resolveAtlasSigns } from './signs.ts'
import { LAND_SIGN_SPECS, PARK_SIGNS } from './land-signs.ts'
import { QUEUE_SIGNS } from '../dress/queue-signs.ts'

const LAND_IDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const landSigns = LAND_SIGN_SPECS.flatMap(s => s.signs)
const textsOf = signs => new Set(signs.flatMap(s => s.lines.map(l => l.text)))

test('IDOK-644 招牌：汇总表正好是八区片区卡', () => {
  assert.deepEqual(LAND_SIGN_SPECS.map(s => s.id), LAND_IDS)
  for (const s of landSigns) assert.ok(LAND_IDS.includes(s.key.split('.')[0]), `${s.key} 前缀不是片区 id`)
})

test('IDOK-644 招牌：图集文字集合 = 八区 spec.signs 原文并集', () => {
  const T = resolveAtlasSigns(PARK_SIGNS)
  const want = textsOf(landSigns)
  assert.deepEqual([...atlasSignTexts(T)].sort(), [...want].sort())
})

test('IDOK-644 招牌：每块招牌都上图集，每个图集格逐行取原文（一字不改）', () => {
  const T = resolveAtlasSigns(PARK_SIGNS)
  const byKey = new Map(PARK_SIGNS.map(s => [s.key, s]))
  const bound = new Set(Object.values(ATLAS_SIGN_BIND).map(b => b.sign))
  for (const s of PARK_SIGNS) assert.ok(bound.has(s.key), `${s.key} 没绑图集格`)
  for (const [cell, bind] of Object.entries(ATLAS_SIGN_BIND)) {
    const spec = byKey.get(bind.sign)
    assert.ok(spec, `${cell} → ${bind.sign} 不存在`)
    const want = spec.lines.slice(0, bind.lines ?? spec.lines.length).map(l => l.text)
    assert.deepEqual(T[cell], want, `${cell} 文字与 ${bind.sign} 原文不符`)
  }
  // 一块招牌的每一行都至少被一个图集格画出
  for (const s of PARK_SIGNS) {
    const most = Math.max(...Object.values(ATLAS_SIGN_BIND).filter(b => b.sign === s.key).map(b => b.lines ?? s.lines.length))
    assert.equal(most, s.lines.length, `${s.key} 有行没上图集`)
  }
})

test('IDOK-644 招牌：缺招牌、取超行数、自造文案都抛错', () => {
  assert.throws(() => resolveAtlasSigns(PARK_SIGNS.filter(s => s.key !== 'china.gate')), /china\.gate/)
  const oneLine = PARK_SIGNS.map(s => (s.key === 'west.journey' ? { ...s, lines: [] } : s))
  assert.throws(() => resolveAtlasSigns(oneLine), /west\.journey/)
  const bad = PARK_SIGNS.map(s => (s.key === 'gate.tickets' ? { ...s, lines: [{ text: '桂林OL售票处', script: 'sc' }] } : s))
  assert.throws(() => resolveAtlasSigns(bad), /禁用自造字样/)
})

test('IDOK-644 招牌：三块桥头牌已在片区卡，原文出自 C3「跨水桥梁」卡', () => {
  const arch = readFileSync(new URL('../../ARCHITECTURE.md', import.meta.url), 'utf8')
  const card = arch.split('\n').find(l => l.startsWith('**跨水桥梁 `bridge`**'))
  assert.ok(card, 'ARCHITECTURE.md 找不到跨水桥梁卡')
  const byKey = new Map(landSigns.map(s => [s.key, s]))
  for (const key of ['west.canyonBridge', 'pacific.rainbow', 'europe.nineArch']) {
    const s = byKey.get(key)
    assert.ok(s, `${key} 不在片区卡里`)
    for (const l of s.lines) assert.ok(card.includes(`\`${l.text}\``), `${l.text} 不在 C3 桥卡里`)
  }
  assert.deepEqual(PARK_SIGNS, landSigns, '图集取字表应当就是八区片区卡')
})

test('IDOK-644 招牌：atlas.ts 源码里没有硬编码招牌字', () => {
  const src = readFileSync(new URL('../atlas.ts', import.meta.url), 'utf8')
  // 去注释；去字体栈（含「楷体」等字体名）；去返程站牌（游戏换乘指引，不是园区招牌）
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/^const (KAI|HEI_TC|SERIF_TC) = [^\n]*$/gm, '')
    .replace(/function drawReturn\([\s\S]*?\n}\n/, '')
  assert.ok(!/function drawReturn/.test(code))
  const literals = code.match(/'[^'\n]*'|`[^`]*`|"[^"\n]*"/g) ?? []
  for (const lit of literals) {
    const body = lit.replace(/\$\{[^}]*\}/g, '')
    assert.ok(!/[㐀-鿿豈-﫿]/.test(body), `atlas.ts 有中文字面量 ${lit}`)
    assert.ok(!/[A-Z]{3,}/.test(body), `atlas.ts 有大写英文字面量 ${lit}`)
  }
  for (const t of textsOf(PARK_SIGNS)) {
    if (t.length < 2) continue
    assert.ok(!code.includes(t), `atlas.ts 仍硬编码「${t}」`)
  }
})

test('IDOK-644 招牌：排队牌坊图集格的字 = 牌坊表字 = 片区卡原文', () => {
  const T = resolveAtlasSigns(PARK_SIGNS)
  for (const [id, s] of Object.entries(QUEUE_SIGNS)) {
    assert.ok(T[s.key], `${id} 牌坊图集格 ${s.key} 没绑招牌`)
    assert.equal(T[s.key][0], s.text, `${id} 图集格 ${s.key} 首行 ≠ 牌坊表字`)
  }
  // 牌坊只写项目名：不带英文副标
  assert.deepEqual(T.qJourney, [T.journey[0]])
  assert.deepEqual(T.qWater, [T.waterWorld[0]])
})
