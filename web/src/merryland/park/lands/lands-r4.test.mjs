// R4 六区（西部 / 梦幻 / 海盗村 / 南太平洋 / 欧洲 / 曼佗罗）路边带纯数据单测：零 THREE / DOM。
// 口径：与 lands-r3 一样只跑求解器（不带片区运行时碰撞）；主路长度与件归属都按 collision.zoneAt 分区计
// （路网边的 land 标签与分区不总一致，补齐节拍也按 zoneAt 采样）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { zoneAt } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import { DRESS_LANDS_R3, DRESS_LANDS_R4, DRESS_RULES_R4, DRESS_THEME_R4, dressEdge, solveDressing } from '../dress/solve.ts'
import { BEAT_SAMPLE_M, fillRoadBeats, mainRoadSamples } from './beats.ts'
import { WEST_SPEC } from './west/spec.ts'
import { DREAM_SPEC } from './dream/spec.ts'
import { PIRATE_SPEC } from './pirate/spec.ts'
import { PACIFIC_SPEC } from './pacific/spec.ts'
import { EUROPE_SPEC } from './europe/spec.ts'
import { MANTUOLUO_SPEC } from './mantuoluo/spec.ts'

const SPECS = { west: WEST_SPEC, dream: DREAM_SPEC, pirate: PIRATE_SPEC, pacific: PACIFIC_SPEC, europe: EUROPE_SPEC, mantuoluo: MANTUOLUO_SPEC }
/** 节拍有实物支撑：节拍 12 m 内有件（R4 审计口径）。 */
const SUPPORT_M = 12
const q = getPathQuery()
const items = solveDressing({ query: q })
const keyOf = it => `${it.kind}/${it.variant}`
const ownItems = land => items.filter(it => it.land === land)
const nearest = (list, x, z) => list.reduce((m, it) => Math.min(m, Math.hypot(it.x - x, it.z - z)), Infinity)

/** 本区主路长度（m）：主路折线按 1 m 细分，取段中点 zoneAt。 */
function mainLengthIn(land) {
  let len = 0
  for (const e of q.graph.edges) {
    if (e.kind !== 'main' || !dressEdge(e)) continue
    for (let i = 1; i < e.points.length; i++) {
      const [ax, az] = e.points[i - 1]
      const [bx, bz] = e.points[i]
      const L = Math.hypot(bx - ax, bz - az)
      const n = Math.max(1, Math.ceil(L))
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n
        if (zoneAt(ax + (bx - ax) * t, az + (bz - az) * t) === land) len += L / n
      }
    }
  }
  return len
}

test('R4 路边带：六区主路每 100 m ≥ 12 件', () => {
  for (const land of DRESS_LANDS_R4) {
    const len = mainLengthIn(land)
    assert.ok(len > 20, `${land} 主路只有 ${len.toFixed(0)} m`)
    const n = ownItems(land).filter(it => q.graph.edges[it.edge].kind === 'main').length
    const per100 = n / (len / 100)
    assert.ok(per100 >= 12, `${land} 主路 ${len.toFixed(0)} m 只有 ${n} 件（${per100.toFixed(1)} / 100 m）`)
  }
})

test('R4 路边带：件只落 R4 六区、变体在本区规则表里、不混进 R3 样板区', () => {
  const r4 = items.filter(it => !DRESS_LANDS_R3.includes(it.land))
  assert.ok(r4.length > 0)
  for (const it of r4) {
    assert.ok(DRESS_LANDS_R4.includes(it.land), `${it.land}`)
    assert.ok(DRESS_RULES_R4[it.land].some(r => r.kind === it.kind && r.variant === it.variant), `${it.land} ${keyOf(it)}`)
  }
  // 输出顺序：R3 件全部在前（R3 画法共用的取数序列不被 R4 打乱）
  const firstR4 = items.findIndex(it => !DRESS_LANDS_R3.includes(it.land))
  assert.ok(items.slice(firstR4).every(it => !DRESS_LANDS_R3.includes(it.land)), 'R3 件须排在 R4 件之前')
  for (const land of DRESS_LANDS_R3) assert.ok(items.some(it => it.land === land), `${land} 样板区路边带缺失`)
})

test('R4 节拍有实物：本区主路每 5 m 采样点 12 m 内都有注记主题件（补齐节拍落在哪都不空）', () => {
  assert.equal(BEAT_SAMPLE_M, 5)
  for (const land of DRESS_LANDS_R4) {
    const keys = Object.values(DRESS_THEME_R4[land])
    const themed = ownItems(land).filter(it => keys.includes(keyOf(it)))
    const samples = mainRoadSamples([land])
    assert.ok(samples.length > 0, `${land} 无主路采样`)
    for (const [x, z] of samples) {
      const d = nearest(themed, x, z)
      assert.ok(d <= SUPPORT_M, `${land} 主路 (${x.toFixed(1)}, ${z.toFixed(1)}) 最近主题件 ${d.toFixed(1)} m`)
    }
  }
})

test('R4 补齐节拍：注记里的每个词都有对应路边带件，节拍 12 m 内有注记里的实物', () => {
  for (const land of DRESS_LANDS_R4) {
    const theme = DRESS_THEME_R4[land]
    const ruleKeys = new Set(DRESS_RULES_R4[land].map(r => `${r.kind}/${r.variant}`))
    for (const k of Object.values(theme)) assert.ok(ruleKeys.has(k), `${land} 主题件 ${k} 不在规则表`)
    const own = ownItems(land)
    // 主题件在本区真的落了地（不是只有规则）
    for (const [word, k] of Object.entries(theme)) assert.ok(own.some(it => keyOf(it) === k), `${land}「${word}」(${k}) 一件都没落下`)
    const themed = own.filter(it => Object.values(theme).includes(keyOf(it)))
    // 1) 片区卡里现有的补齐节拍（id = `${land}.road-n`）：注记词必须都在主题表里，且 12 m 内有注记点名的件
    const auto = SPECS[land].beats.filter(b => b.id.startsWith(`${land}.road-`))
    for (const b of auto) {
      const words = (b.note ?? '').split(' · ').map(w => w.trim()).filter(Boolean)
      assert.ok(words.length > 0, `${b.id} 无注记`)
      for (const w of words) assert.ok(theme[w], `${b.id} 注记「${w}」没有对应路边带件`)
      const named = own.filter(it => words.some(w => theme[w] === keyOf(it)))
      const d = nearest(named, b.at[0], b.at[1])
      assert.ok(d <= SUPPORT_M, `${b.id} (${b.at.join(', ')}) 离注记实物 ${d.toFixed(1)} m`)
    }
    // 2) 虚拟全路补齐（无命名节拍时 fillRoadBeats 会补出的全部节拍）：12 m 内都有主题件 —— 命名节拍怎么改都不出空节拍
    const virtual = fillRoadBeats(land, [], Object.keys(theme).join(' · '))
    assert.ok(virtual.length > 0, `${land} 虚拟补齐为空`)
    for (const b of virtual) {
      const d = nearest(themed, b.at[0], b.at[1])
      assert.ok(d <= SUPPORT_M, `${land} 虚拟补齐 ${b.id} (${b.at.join(', ')}) 离主题件 ${d.toFixed(1)} m`)
    }
  }
})

test('R4 画法表与规则表同步：每个 kind/variant 在 dress/build.ts 的 drawDressR4 里有 case', () => {
  const src = readFileSync(new URL('../dress/build.ts', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('export function drawDressR4'), src.indexOf('export function buildDressing'))
  for (const land of DRESS_LANDS_R4) {
    for (const r of DRESS_RULES_R4[land]) assert.ok(body.includes(`case '${r.kind}/${r.variant}':`), `drawDressR4 缺 ${r.kind}/${r.variant}`)
  }
})
