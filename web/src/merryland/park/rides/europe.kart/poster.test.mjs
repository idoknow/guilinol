// D式漂移海报 + 俱乐部 UI（poster.ts / club-ui.ts）：纯函数精确值、真实赛道投影、GP 编号持久化、
// 无 DOM 环境全方法安全空转、源码红线静态断言（无 backdrop-filter / 无 emoji / 无肤色八面体残留）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { LICENSES, dailyMissionsOf } from './career.ts'
import { captureWebglFrame, computeTrackSilhouette, formatLapTime, nextRaceSerial, renderKartPoster } from './poster.ts'
import { createKartClubUi } from './club-ui.ts'

const memStorage = () => {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    raw: m,
  }
}

const snapshot = () => ({
  balance: 128,
  liveries: ['monza_red', 'lijiang_celadon'],
  livery: 'monza_red',
  trails: ['classic_spark'],
  trail: 'classic_spark',
  upgrades: { engine: 1, tires: 0, nitro: 2, aero: 3 },
  mode: 'standard',
  paidMode: null,
  license: LICENSES[4],
  xp: 940,
  bestLapS: 12.48,
  bestSpeedKmh: 86,
  bestDriftScore: 1240,
  wins: 12,
  races: 30,
  streak: 3,
  missions: dailyMissionsOf('2026-12-07'),
  ghost: [],
  ghostTargetS: 12.6,
  percentile: 96.8,
  eggClaimedToday: false,
})

const report = () => ({
  placeReward: 15,
  streakBonus: 6,
  pbBonus: 15,
  ghostBonus: 0,
  total: 36,
  balance: 164,
  streak: 3,
  xpGain: 30,
  newBestLap: true,
  percentile: 96.8,
  license: LICENSES[4],
})

const hudFrame = () => ({
  active: true,
  speedKmh: 74.6,
  rank: 2,
  field: 6,
  lap: 1,
  laps: 2,
  lapS: 6.31,
  driftTier: 2,
  charge: 0.62,
  boost: false,
  driftScore: 480,
  combo: 3,
  drafting: true,
  modeLabel: '标准排位赛',
  countdown: 0,
  bannerText: '弯心切线 ×3',
})

const posterMeta = () => ({
  rank: 1,
  field: 6,
  lapS: 12.48,
  finished: true,
  topSpeedKmh: 86,
  driftScore: 1240,
  maxCombo: 5,
  apexHits: 9,
  modeName: '标准排位赛',
  modeId: 'standard',
  liveryName: '兴安绯红',
  liveryPrimaryHex: 0xc82829,
  liveryStripeHex: 0xf7edd5,
  licenseCode: 'S',
  licenseTitle: '兴安车神',
  percentile: 96.8,
  isNewBest: true,
  beatGhost: false,
  snapshotDataUrl: null,
})

// ── formatLapTime ────────────────────────────────────────────────────────────

test('formatLapTime：两位小数秒 + 引号；null / 非有限 / 非正 → DNF', () => {
  assert.equal(formatLapTime(12.48), '12.48"')
  assert.equal(formatLapTime(11.844), '11.84"')
  assert.equal(formatLapTime(0.5), '0.50"')
  assert.equal(formatLapTime(null), 'DNF')
  assert.equal(formatLapTime(NaN), 'DNF')
  assert.equal(formatLapTime(0), 'DNF')
  assert.equal(formatLapTime(-3), 'DNF')
  assert.equal(formatLapTime(Infinity), 'DNF')
})

// ── computeTrackSilhouette ───────────────────────────────────────────────────

test('赛道投影：真实闭合点列 > 50、全在归一化框内、无 NaN、起点在框内', () => {
  const w = 324
  const h = 306
  const pad = 30
  const { pts, start } = computeTrackSilhouette(w, h, pad)
  assert.ok(pts.length > 50, `点数 ${pts.length} 应 > 50`)
  const eps = 1e-6
  for (const [x, y] of pts) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), '投影点出现 NaN / Infinity')
    assert.ok(x >= pad - eps && x <= w - pad + eps, `x=${x} 越出内框`)
    assert.ok(y >= pad - eps && y <= h - pad + eps, `y=${y} 越出内框`)
  }
  assert.ok(Number.isFinite(start[0]) && Number.isFinite(start[1]))
  assert.ok(start[0] >= 0 && start[0] <= w && start[1] >= 0 && start[1] <= h)
  // 等比铺满：至少一维顶到 pad 边
  const xs = pts.map(p => p[0])
  const ys = pts.map(p => p[1])
  const spanX = Math.max(...xs) - Math.min(...xs)
  const spanY = Math.max(...ys) - Math.min(...ys)
  assert.ok(Math.abs(spanX - (w - pad * 2)) < 0.5 || Math.abs(spanY - (h - pad * 2)) < 0.5, '应等比铺满一维')
  // 闭合：首尾点相邻（重采样步长量级）
  const [fx, fy] = pts[0]
  const [lx, ly] = pts[pts.length - 1]
  assert.ok(Math.hypot(fx - lx, fy - ly) < spanX / 20, '首尾应闭合相邻')
  // D 形特征：宽明显大于高（东西直道长远超南北间距）
  assert.ok(spanX > spanY * 2, 'D 形赛道应横向舒展')
})

test('赛道投影：不同框尺寸等比缩放且保持长宽比', () => {
  const a = computeTrackSilhouette(300, 300, 20)
  const b = computeTrackSilhouette(600, 600, 40)
  const span = pts => {
    const xs = pts.map(p => p[0])
    const ys = pts.map(p => p[1])
    return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
  }
  const [ax, ay] = span(a.pts)
  const [bx, by] = span(b.pts)
  assert.ok(Math.abs(bx / ax - 2) < 0.01)
  assert.ok(Math.abs(by / ay - 2) < 0.01)
  assert.ok(Math.abs(ax / ay - bx / by) < 0.001)
})

// ── nextRaceSerial ───────────────────────────────────────────────────────────

test('GP 编号：GP-008421 起递增、持久化续接、坏数据兜底', () => {
  const s = memStorage()
  assert.equal(nextRaceSerial(s), 'GP-008421')
  assert.equal(nextRaceSerial(s), 'GP-008422')
  assert.equal(nextRaceSerial(s), 'GP-008423')
  assert.equal(s.raw.get('mld.kart.gp.serial.v1'), '8423')

  const seeded = memStorage()
  seeded.setItem('mld.kart.gp.serial.v1', '8500')
  assert.equal(nextRaceSerial(seeded), 'GP-008501')

  const broken = memStorage()
  broken.setItem('mld.kart.gp.serial.v1', 'not-a-number')
  assert.equal(nextRaceSerial(broken), 'GP-008421')

  const n1 = Number(nextRaceSerial(null).slice(3))
  const n2 = Number(nextRaceSerial(null).slice(3))
  assert.equal(n2, n1 + 1, '无存储时内存自增')
  assert.match(nextRaceSerial(memStorage()), /^GP-\d{6}$/)
})

// ── 无 DOM 安全 ──────────────────────────────────────────────────────────────

test('Node 无 DOM：captureWebglFrame 返回 null，renderKartPoster 明确拒绝', async () => {
  assert.equal(typeof document, 'undefined')
  assert.equal(captureWebglFrame(), null)
  await assert.rejects(() => renderKartPoster(posterMeta()))
})

test('俱乐部 UI 无 DOM：构造与全部方法零报错、isOpen 恒 false', () => {
  const calls = []
  const cb = {
    onSelectMode: id => calls.push(['mode', id]),
    onPayAndQueue: id => calls.push(['queue', id]),
    onBuyOrEquipLivery: id => calls.push(['livery', id]),
    onBuyOrEquipTrail: id => calls.push(['trail', id]),
    onUpgradePart: k => calls.push(['upgrade', k]),
    onClaimMission: id => calls.push(['claim', id]),
    onDownloadPoster: () => calls.push(['poster']),
    onRequestRecharge: n => calls.push(['recharge', n]),
    onClose: () => calls.push(['close']),
  }
  const ui = createKartClubUi(cb)
  ui.setHud(hudFrame())
  ui.setHud({ ...hudFrame(), countdown: 3, bannerText: null })
  ui.setHud(null)
  ui.openClub(snapshot(), null)
  ui.openClub(snapshot(), null, 'garage')
  ui.openClub(snapshot(), 'data:image/png;base64,AAAA', 'poster')
  assert.equal(ui.isOpen(), false)
  ui.showFinishCard(report(), null)
  ui.refresh(snapshot(), null)
  ui.close()
  ui.dispose()
  ui.dispose()
  ui.setHud(hudFrame())
  assert.deepEqual(calls, [], '无 DOM 不应触发任何回调')
})

// ── 源码红线静态断言 ─────────────────────────────────────────────────────────

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{2190}-\u{21FF}]/u

test('红线：club-ui.ts 无 backdrop-filter、无 emoji、自挂载 style 且 dispose 摘除', () => {
  const src = read('./club-ui.ts')
  assert.ok(!/backdrop-filter/i.test(src), '严禁 backdrop-filter')
  assert.ok(!EMOJI_RE.test(src), '严禁 emoji 符号当图标')
  assert.ok(src.includes("STYLE_ID = 'mld-kart-club-style'"), 'style 必须带指定 id')
  assert.ok(src.includes('style?.remove()'), 'dispose 必须摘掉自挂载 style')
  assert.ok(!/\bskin/i.test(src), '严禁含 skin 的标识')
  assert.ok(!src.includes('OctahedronGeometry'))
})

test('红线：poster.ts 无 emoji / 肤色残留，海报尺寸与下载文件名符合规格', () => {
  const src = read('./poster.ts')
  assert.ok(!EMOJI_RE.test(src), '严禁 emoji 符号')
  assert.ok(!/\bskin/i.test(src))
  assert.ok(!src.includes('OctahedronGeometry'))
  assert.ok(!/backdrop-filter/i.test(src))
  assert.ok(src.includes('merryland-kart-gp-${serial}.png'), '下载文件名规格')
  assert.ok(src.includes('CIRCUIT DE MERRYLAND · GRAND PRIX'), '顶部黄铜铭牌文案')
  assert.ok(src.includes('超越全园'), '朱砂超越条文案')
})