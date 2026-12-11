import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PANDA_FORTUNES, PANDA_FRAMES, PANDA_RELICS } from './gameplay.ts'
import { createFrameSnapper, drawRelicEmblem, renderPandaPostcard } from './postcard.ts'
import { createPandaHud } from './hud.ts'

// ── mock Canvas 2D ─────────────────────────────────────────────────────────

function makeMockCanvas(w, h) {
  const counts = {}
  const gradient = { addColorStop() {} }
  const base = {
    measureText: t => ({ width: String(t).length * 12 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
  }
  const ctx = new Proxy(base, {
    get(t, k) {
      if (typeof k !== 'string') return undefined
      if (k in t) return t[k]
      return (...args) => {
        counts[k] = (counts[k] ?? 0) + 1
        void args
      }
    },
    set(t, k, v) {
      t[k] = v
      return true
    },
  })
  return {
    width: w,
    height: h,
    getContext: kind => (kind === '2d' ? ctx : null),
    toDataURL: () => 'data:image/png;base64,MOCKPANDA',
    __counts: counts,
  }
}

const mockHost = { createCanvas: (w, h) => makeMockCanvas(w, h) }

function makeReceipt(relic, frameId) {
  return {
    score: 2680, grade: 'SSS', maxCombo: 12, hits: 14, perfects: 10, goods: 4, misses: 1,
    totalNodes: 15, accuracy: 14 / 15, vip: true, blessed: true,
    tickets: 16, baseTickets: 10, vipBonus: 2, streakBonus: 4,
    draws: [{ relic, isNew: true, count: 1, serial: 'PD-001025' }],
    topRelic: relic, topSerial: 'PD-001025', achievements: ['merryland.panda.first'],
    frameId, streakDays: 3, rides: 7, balance: 21,
  }
}

const vaultSnapshot = {
  rides: 7, bestScore: 2680, bestCombo: 12, vipShows: 2, pitySsr: 2, pityUr: 2,
  relics: { 'bamboo-bell': 2 }, unlockedFrames: ['classic', 'royal-gold'], selectedFrame: 'classic',
  streakDays: 3, lastVisitDay: '2026-12-07', lastKnockDay: '2026-12-07', lastSettleDay: '2026-12-07',
  serialSeq: 1025, collectionGot: 1, collectionTotal: 8, nextSsrIn: 3, nextUrIn: 13,
}

const hudCallbacks = {
  onBuyVip() {}, onToggleBlessing() {}, onCloseLobby() {},
  onSelectFrame: () => true, onRebookVip: () => true, onCloseGallery() {},
}

// ── 1. Node 无 DOM 安全退化 ────────────────────────────────────────────────

test('createPandaHud 在无 document 环境安全退化且可 dispose', () => {
  assert.equal(typeof document, 'undefined')
  const hud = createPandaHud(hudCallbacks)
  const receipt = makeReceipt(PANDA_RELICS[0], 'classic')
  hud.setRideHud({
    actTitle: '竹影寻光', vip: true, score: 100, combo: 3, fever: 0.4, feverActive: false,
    rhythm: { progress: 0.5, aimX: 0.1, focused: true }, hit: { label: '金韵完美', seq: 1 },
  })
  hud.setRideHud(null)
  hud.setLobbyCard({ balance: 21, blessed: false, vipOwned: false, vault: vaultSnapshot })
  hud.setLobbyCard(null)
  hud.setGalleryModal({ receipt, vault: vaultSnapshot, fortune: PANDA_FORTUNES[0], sourceCanvas: null })
  hud.setGalleryModal(null)
  hud.dispose()
  hud.dispose()
})

test('createFrameSnapper 在无 document 环境空转不崩溃', () => {
  const snapper = createFrameSnapper()
  snapper.arm()
  let called = false
  snapper.grabNow(canvas => {
    called = true
    assert.equal(canvas, null)
  })
  assert.equal(called, true)
  assert.equal(snapper.getSnapshot(), null)
  snapper.clear()
  snapper.dispose()
  snapper.grabNow(canvas => assert.equal(canvas, null))
  snapper.arm()
})

test('renderPandaPostcard 无 document 且无宿主时返回 null 不崩溃', () => {
  const receipt = makeReceipt(PANDA_RELICS[0], 'classic')
  assert.equal(renderPandaPostcard(null, { receipt }), null)
})

// ── 2. mock canvas 完整绘制：4 相框 × 8 藏品 ──────────────────────────────

test('renderPandaPostcard 4 套相框 × 8 款 motif 全量绘制且规格正确', () => {
  assert.equal(PANDA_FRAMES.length, 4)
  assert.equal(PANDA_RELICS.length, 8)
  for (const frame of PANDA_FRAMES) {
    for (const relic of PANDA_RELICS) {
      const receipt = makeReceipt(relic, frame.id)
      const result = renderPandaPostcard(null, {
        receipt,
        fortune: PANDA_FORTUNES[0],
        frameId: frame.id,
        feverTriggered: true,
        capturedAt: new Date(2026, 11, 7),
      }, mockHost)
      assert.ok(result, `相框 ${frame.id} × 藏品 ${relic.id} 应产出画报`)
      assert.equal(result.width, 1080)
      assert.equal(result.height, 1440)
      assert.ok(result.dataUrl.startsWith('data:image/png'))
      assert.match(result.serial, /^NO\. PD-\d{6}$/)
      result.download()
    }
  }
})

test('renderPandaPostcard 兜底剪影不黑屏、实景帧走 drawImage 裁切', () => {
  const relic = PANDA_RELICS[7]
  const receipt = makeReceipt(relic, 'aurora-crown')

  const fallback = makeMockCanvas(1080, 1440)
  const r1 = renderPandaPostcard(null, { receipt }, { createCanvas: () => fallback })
  assert.ok(r1)
  assert.ok((fallback.__counts.fillText ?? 0) >= 8, '票根区应有完整文字排版')
  assert.ok((fallback.__counts.fill ?? 0) >= 40, '兜底剪影应有大量几何绘制')
  assert.equal(fallback.__counts.drawImage ?? 0, 0)

  const live = makeMockCanvas(1080, 1440)
  const source = makeMockCanvas(1920, 1080)
  const r2 = renderPandaPostcard(source, { receipt }, { createCanvas: () => live })
  assert.ok(r2)
  assert.ok((live.__counts.drawImage ?? 0) >= 1, '实景帧应经 drawImage 居中裁切贴入')
})

test('drawRelicEmblem 8 款 motif 独立绘制均有描边与填充', () => {
  for (const relic of PANDA_RELICS) {
    const canvas = makeMockCanvas(240, 240)
    const ctx = canvas.getContext('2d')
    drawRelicEmblem(ctx, 120, 120, 96, relic)
    assert.ok((canvas.__counts.fill ?? 0) >= 2, `${relic.motif} 应有填充`)
    assert.ok((canvas.__counts.stroke ?? 0) >= 2, `${relic.motif} 应有描边`)
  }
})

// ── 3. 源码静态检查（反 AI 味硬铁律） ──────────────────────────────────────

test('hud.ts 与 postcard.ts 无 backdrop-filter / Emoji / SKIN_HEX / OctahedronGeometry / 私建动画循环', () => {
  const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u
  for (const name of ['hud.ts', 'postcard.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8')
    assert.ok(!src.includes('backdrop-filter'), `${name} 不得用玻璃拟态`)
    assert.ok(!emoji.test(src), `${name} 不得含 Emoji`)
    assert.ok(!src.includes('SKIN_HEX'), `${name} 不得含 SKIN_HEX`)
    assert.ok(!src.includes('OctahedronGeometry'), `${name} 不得含 OctahedronGeometry`)
    assert.ok(!src.includes('requestAnimationFrame'), `${name} 不得私建动画循环`)
    assert.ok(!src.includes('setAnimationLoop'), `${name} 不得私建动画循环`)
  }
})

test('hud.ts 只读 --mld-* 令牌并自带可清理样式标签', () => {
  const src = readFileSync(fileURLToPath(new URL('./hud.ts', import.meta.url)), 'utf8')
  assert.ok(src.includes('mld-panda-style'))
  for (const token of ['--mld-navy', '--mld-cream', '--mld-red', '--mld-brass', '--mld-teal', '--mld-bulb', '--mld-rule', '--mld-rivets', '--mld-drop', '--mld-notch']) {
    assert.ok(src.includes(token), `应使用令牌 ${token}`)
  }
  assert.ok(!/--ui-/.test(src), '不得读桂林OL theme.css 的 --ui-* 令牌')
})