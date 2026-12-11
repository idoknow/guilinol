// 梦幻旅程 V3 UI 与 9:16 纪念明信片单测（Node 无 DOM 降级、静态反 AI 味红线门禁与完整签名检查）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { RELICS } from './economy.ts'
import { captureHighlightFrame, renderJourneyPostcard } from './postcard.ts'
import { createJourneyUI } from './ui.ts'

test('postcard.ts：Node 环境安全降级，不抛错且产出合法编号与宣传文案', () => {
  assert.equal(captureHighlightFrame(), null)
  const res = renderJourneyPostcard({
    grade: 'SSS',
    score: 4200,
    maxCombo: 15,
    coins: 28,
    stampHits: 5,
    stampTotal: 5,
    targetsHit: 14,
    tier: 'royal',
    dragonAwakened: true,
    encounterName: '流星雨',
    relic: RELICS[11],
    isNewRelic: true,
    foil: true,
    ridesCount: 3,
    relicsUnlocked: 6,
  })
  assert.match(res.serial, /^MJ-2026-\d{6}$/)
  assert.ok(res.shareCopy.includes('梦幻旅程'))
  assert.ok(res.shareCopy.includes('#桂林笑满天'))
  assert.doesNotThrow(() => res.download())
})

test('ui.ts：Node 无 DOM 环境全接口安全空实现', () => {
  const ui = createJourneyUI({
    onBuyTicket() {},
    onSelectPan() {},
    onPanNow() {},
    onClaimDaily() {},
    onBuyFoil() {},
    onClose() {},
    onRefreshPostcard: () => null,
  })
  assert.equal(ui.isOpen(), false)
  assert.equal(ui.activeModal(), 'none')
  assert.doesNotThrow(() => {
    ui.updateRideBadge({ actName: '③ 苍穹星渊幻境', combo: 7, overdrive: 65, feverLeft: 0, tier: 'royal' })
    ui.updateRideBadge(null)
    ui.close()
    ui.dispose()
  })
})

test('静态反 AI 味红线：ui.ts 与 postcard.ts 零 backdrop-filter、零 emoji、零 OctahedronGeometry', () => {
  const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  for (const name of ['ui.ts', 'postcard.ts']) {
    const raw = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    assert.ok(!/backdrop-filter/i.test(src), `${name} must not use backdrop-filter`)
    assert.ok(!/\bOctahedronGeometry\b/.test(src), `${name} must not use OctahedronGeometry`)
    assert.ok(!EMOJI_RE.test(src), `${name} must not contain emoji glyphs`)
  }
})

test('ui.ts 精修门禁：冲印头部定宽关闭钮、9:16 票根完整装裱、皇家旗舰卡与废话提示清零', () => {
  const src = readFileSync(new URL('./ui.ts', import.meta.url), 'utf8')
  // 头部崩坏修复：全宽按钮只作用于操作区，关闭按钮 34px 定宽
  assert.ok(src.includes('.jn-card-actions .jn-btn{width:100%'))
  assert.ok(!src.includes('.jn-card-side .jn-btn{width:100%'))
  assert.ok(src.includes('.jn-card-head .jn-x{width:34px;height:34px;min-width:34px;flex:0 0 34px;padding:0;}'))
  assert.ok(src.includes('.jn-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none;}'))
  // 9:16 票根双栏装裱：固定单屏、整张可见
  assert.ok(src.includes('grid-template-columns:minmax(0,auto) minmax(270px,330px)'))
  assert.ok(src.includes('width:min(780px,94vw);height:min(640px,90dvh)'))
  assert.ok(src.includes('aspect-ratio:9/16;object-fit:contain'))
  // 购票抽屉收缩 + 三档主次 + 每日体验金描边胶囊
  assert.ok(src.includes('height:min(520px,88dvh)'))
  assert.ok(src.includes('.jn-tier.jn-royal{border:2px solid var(--mld-brass);background:#0f172a;}'))
  assert.ok(src.includes('镇馆推荐'))
  assert.ok(!src.includes('jn-btn-gold jn-daily'))
  // 废话提示清零：hint 仅错误/反馈时出现
  assert.ok(!/选好票档后到站台发车|集齐 4 \/ 8 \/ 12 件点亮套装特权|排队解闷晃两盘 · 龙脉盘 3 次保底/.test(src))
  assert.ok(src.includes('.jn-hint:empty{display:none;}'))
  // 图鉴未解锁卡槽：高对比暖象牙名字 + 4px 品级色条，不再有暗红「未解锁」
  assert.ok(!src.includes('未解锁'))
  assert.ok(src.includes('#dfd4be'))
  assert.ok(src.includes('.jn-relic::before'))
})

test('postcard.ts 精修门禁：页脚净空、火漆 r82 三行留白、龙髓徽章两版一致', () => {
  const pc = readFileSync(new URL('./postcard.ts', import.meta.url), 'utf8')
  const ui = readFileSync(new URL('./ui.ts', import.meta.url), 'utf8')
  // 页脚与四角回纹 ≥14px 净空
  assert.ok(pc.includes('实时留影`, 88, H - 44)'))
  assert.ok(pc.includes("'GUILIN ONLINE 3D', W - 88, H - 44)"))
  // 火漆 r82 双环 + 三行文字悬空
  assert.ok(pc.includes('divY + 200, 82, meta.grade'))
  assert.ok(pc.includes('radius - 8') && pc.includes('radius - 14'))
  assert.ok(pc.includes("ctx.fillText('星髓探照', 0, -39)"))
  assert.ok(pc.includes('ctx.fillText(grade, 0, 1)'))
  assert.ok(pc.includes('ctx.fillText(dateStr, 0, 39)'))
  assert.ok(!pc.includes('radius + 7'))
  // 中部副信息提亮 + 双层装裱线
  assert.ok(pc.includes('rgba(247, 237, 213, 0.86)'))
  assert.ok(pc.includes('strokeRect(margin + 5, margin + 5'))
  assert.ok(pc.includes('strokeRect(margin + 9, margin + 9'))
  // 龙髓徽章：ui 与 postcard 同一条对称几何路径
  const grab = s => s.match(/dragon:\s*\n?\s*'([^']+)'/)?.[1]
  const a = grab(ui)
  const b = grab(pc)
  assert.ok(a && b, 'dragon glyph path must exist in both files')
  assert.equal(a, b)
  assert.ok(!a.includes('S18 14'), 'old messy dragon polyline must be gone')
})
