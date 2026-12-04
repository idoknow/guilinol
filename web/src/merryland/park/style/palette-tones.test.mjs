/**
 * IDOK-644 R4 色板：C3 片区卡色值全部入表；R4 立面细部色（MLD_LAND_TONES）里被 C3 改正的部位等于 C3 原值。
 * 运行：node --test web/src/merryland/park/style/palette-tones.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from './palette.ts'

const arch = readFileSync(new URL('../../ARCHITECTURE.md', import.meta.url), 'utf8')
const c3 = arch.slice(arch.indexOf('### C3'), arch.indexOf('## D.'))
const CARD = { gate: '正门', china: '欢乐中国城', west: '美国西部', dream: '梦幻世界', pirate: '海盗村', pacific: '南太平洋', europe: '欧洲区', mantuoluo: '曼佗罗园' }
const hex = s => Number.parseInt(s.slice(1), 16)

/** 片区卡「色板」行里的全部色值。 */
function cardSwatches(land) {
  const card = c3.split('\n**').find(c => c.startsWith(CARD[land]))
  assert.ok(card, `C3 找不到 ${land} 片区卡`)
  const line = card.split('\n').find(l => l.startsWith('- 色板'))
  assert.ok(line, `${land} 片区卡没有色板行`)
  return (line.match(/#[0-9A-Fa-f]{6}/g) ?? []).map(hex)
}

function flat(v, out = []) {
  if (typeof v === 'number') out.push(v)
  else if (Array.isArray(v)) for (const x of v) flat(x, out)
  else if (v && typeof v === 'object') for (const x of Object.values(v)) flat(x, out)
  return out
}

test('IDOK-644 色板：C3 八区色板行的每个色值都在 MLD_LAND_PALETTE 对应区', () => {
  for (const land of Object.keys(CARD)) {
    const have = new Set(flat(MLD_LAND_PALETTE[land]))
    for (const c of cardSwatches(land)) assert.ok(have.has(c), `${land} 缺 C3 色 #${c.toString(16).padStart(6, '0')}`)
  }
})

test('IDOK-644 色板：细部色都是合法 24 位色', () => {
  for (const [land, tones] of Object.entries(MLD_LAND_TONES)) {
    for (const c of flat(tones)) assert.ok(Number.isInteger(c) && c >= 0 && c <= 0xffffff, `${land} 细部色非法：${c}`)
  }
})

test('IDOK-644 色板：与 C3 冲突的细部色以 C3 为准', () => {
  const T = MLD_LAND_TONES
  // 南太茅草：C3 #A8824A / #6E5232（旧 #8A6A3A、#C9A25A 两种黄作废）
  assert.deepEqual([T.pacific.thatch.light, T.pacific.thatch.dark], [0xa8824a, 0x6e5232])
  // 高空飞翔桁架：C3 桁架橘红 #E2512A（旧 #F07A1E 作废）
  assert.equal(T.dream.flyingTruss, 0xe2512a)
  assert.deepEqual([...T.dream.factoryMosaic], [0xe8b84a, 0x7d93a8, 0xb8553a])
  // 骷髅崖：C3 黑岩 #2A2A2E / #3E3A3A、骨白 #E8DFC8（旧灰褐层理作废）
  const sk = T.pirate.skull
  assert.equal(sk.bone, 0xe8dfc8)
  assert.equal(sk.ledge, 0x2a2a2e)
  for (const c of sk.strata) {
    for (const s of [16, 8, 0]) {
      const ch = (c >> s) & 0xff
      assert.ok(ch >= 0x2a && ch <= 0x3e, `骷髅崖层理 #${c.toString(16)} 超出 C3 黑岩两色区间`)
    }
  }
  // 熊猫城堡：C3 深蓝紫 / 砖红锥顶 / 鹅黄 / 珊瑚粉
  assert.equal(T.europe.castle.wall, 0x3e3a8c)
  assert.equal(T.europe.castle.spire, 0xb5482e)
  assert.equal(T.europe.castle.yellow, 0xf4d36a)
  assert.equal(T.europe.castle.coral, 0xf29a8c)
  // 曼佗罗堡门小亭瓦：C3 青灰瓦 #4B575B
  assert.equal(T.mantuoluo.gateRoof, 0x4b575b)
  // 西部木屋五档两端 = C3 木屋两色
  assert.equal(T.west.house[0], 0x8a5a3a)
  assert.equal(T.west.house.at(-1), 0x5a3a24)
})
