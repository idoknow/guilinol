/**
 * 云霄青花 · 疯狂秋千 UI（L2 · DOM，0 WebGL DC、0 新增动画循环）。
 *
 * - 乘坐微 HUD：左上一小条珐琅灯牌（得分 / 连击印 / 风能条 / 外摆角）+ 右上两枚朱砂圆印（定格留影 / 燃放烟花）；
 *   牌面 pointer-events:none，绝不挡拖屏转视角，只有两枚印与留影缩略图吃指针。
 * - 「云霄御风台」弹层：直挂 document.body（z-index 260 靛青压幕 + body[data-mld-swing-modal] 隐园区 HUD），
 *   固定单屏 min(620px, 86vh)、overflow hidden，装扮 / 留影 / 祈福 三页切换，无长滚页。
 * - 云端留影明信片的抓帧 / 合成 / 下载全部在 ./postcard.ts；本模块原样 re-export 其公开 API，外部导入零破坏。
 *
 * 样式只读笑满天「珐琅灯牌 & 瓷白票根」--mld-* 令牌（每项自带兜底），自带 <style id="mld-swing-ui-style">，
 * dispose 摘干净；不对活画布做 backdrop-filter（IDOK-297）；图标为汉字朱砂方印、1.8px 线描 SVG 与皮肤彩色微章。
 */
import {CHARM_DRAW_COST, CHARM_IDS, FIREWORK_COST, FRAME_IDS, FRAME_UNLOCK_COST, SKINS, SKIN_IDS} from './gameplay.ts'
import type {CharmId, FrameId, RideSummary, SwingMeta, WingSkinId} from './gameplay.ts'
import {hexCss} from './palette.ts'
import { claimKeys } from '../../../keys.ts'
import {
  POSTCARD_H,
  POSTCARD_W,
  captureSnapshot,
  clearLastPostcard,
  downloadPostcard,
  paintMemorialScene,
  renderPostcardCanvas,
  type PostcardMeta,
  type SwingSnapshot,
} from './postcard.ts'

export {POSTCARD_H, POSTCARD_W, captureSnapshot, downloadPostcard, paintMemorialScene, renderPostcardCanvas}
export type {PostcardMeta, SwingSnapshot}

export interface SwingUiCallbacks {
  onRentSkin(id: WingSkinId): void
  onBuySkin(id: WingSkinId): void
  onEquipSkin(id: WingSkinId): void
  onLaunchFirework(): void
  onDrawCharm(): {ok: boolean; charm?: CharmId; isNew?: boolean; refund?: number; completeSet?: boolean}
  onSelectFrame(id: FrameId): void
  onCapturePhoto(): void
  onClose?(): void
}

export interface SwingUi {
  readonly open: boolean
  showModal(tab?: 'skins' | 'photo' | 'fortune', summary?: RideSummary | null): void
  hideModal(): void
  syncProfile(meta: SwingMeta, balance: number, rankName: string, effectiveSkin: WingSkinId): void
  setRideHud(state: {
    riding: boolean
    score: number
    combo: number
    charge01: number
    fever01: number
    feverActive: boolean
    speedDeg: number
    banner?: string | null
    balance: number
    /** 当前幕下标（SWING_PLAY_ACTS；−1 = 停站）。 */
    act?: number
  }): void
  /** 每帧：三道谱条。lane = 当前道；notes = 未来 LANE_AHEAD_S 秒内音符（dt 秒后到金线）。 */
  setLanes(lane: SwingLane, notes: readonly SwingLaneNote[]): void
  /** 判定字：妙 / 好 / 失。 */
  judge(kind: 'perfect' | 'good' | 'miss'): void
  captureNow(summary?: RideSummary | null): boolean
  flashShutter(): void
  dispose(): void
}

export type SwingLane = -1 | 0 | 1
export interface SwingLaneNote {
  dt: number
  lane: SwingLane
  kind: 'star' | 'ring' | 'golden_slipper'
}
/** 谱条可见提前量（s）与同屏音符上限。 */
export const LANE_AHEAD_S = 3
const LANE_DOTS = 8
const ACT_GLYPHS = ['起', '浪', '倒', '潮', '收'] as const
const JUDGE_TEXT = { perfect: '妙', good: '好', miss: '失' } as const

const STYLE_ID = 'mld-swing-ui-style'
const FRAME_INFO: Record<FrameId, {name: string; seal: string; note: string}> = {
  qinghua: {name: '青花雅韵', seal: '青', note: '宣纸瓷白外框 · 苏麻离青双回纹 · 四角缠枝莲'},
  nightgold: {name: '鎏金夜宴', seal: '金', note: '深黛珐琅底框 · 鎏金双线 · 暖金星芒角饰'},
  ticket: {name: '朱砂票根', seal: '票', note: '复古半圆缺口 · 朱红副券栏 · 白文方印'},
}
const CHARM_INFO: Record<CharmId, {name: string; seal: string; path: string}> = {
  koi: {
    name: '锦鲤衔福',
    seal: '鲤',
    path: 'M3 13c3.4-4.6 8.6-6.4 13.4-4.6M3 13c3.4 4.6 8.6 6.4 13.4 4.6M16.4 8.4 21 6.2l-1.5 5.4L21 17l-4.6-2.2M7.6 12.2h.01',
  },
  slipper_jade: {
    name: '玉拖鞋',
    seal: '履',
    path: 'M4 15.4c0-3 2.2-5.6 5.4-5.6h5.2c3 0 5.4 2.4 5.4 5.4 0 1.6-1.2 2.8-2.8 2.8H6.8C5.2 18 4 16.8 4 15.4ZM8.4 9.8c.6-2.4 2-3.6 4-3.6M12 12.6h4.6',
  },
  peacock_fan: {
    name: '孔雀扇',
    seal: '扇',
    path: 'M12 20V9M12 9 4.6 13.4M12 9l7.4 4.4M12 9 7 5.6M12 9l5-3.4M4.6 13.4A8.6 8.6 0 0 1 19.4 13.4M12 4.4h.01',
  },
  cloud_bell: {
    name: '流云铃',
    seal: '铃',
    path: 'M12 4.2v1.6M7 16.4V11a5 5 0 0 1 10 0v5.4l1.6 2H5.4l1.6-2ZM10.2 19.6a1.9 1.9 0 0 0 3.6 0M3.4 8.2c1.6-1.4 3-1.4 4.2 0M16.4 8.2c1.6-1.4 3-1.4 4.2 0',
  },
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const c01 = (v: unknown): number => clamp(num(v), 0, 1)
const f1 = (v: number): string => v.toFixed(1)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = c.getContext('2d')
  if (!g) throw new Error('2d context unavailable')
  return g
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

// ── 线描 SVG（24 网格 / 1.8px 圆头，同园区一套笔法） ───────────────────────

function iconSvg(path: string, size = 24): string {
  const head = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor"`
  return `${head} stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
}
const ICO_CLOSE = 'M6 6l12 12M18 6L6 18'
const ICO_SHUTTER = 'M4 8.4h3.2l1.6-2.4h6.4l1.6 2.4H20v10H4v-10ZM12 16.4a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8Z'
const ICO_DOWN = 'M12 4v11M7.6 10.6 12 15l4.4-4.4M4.6 19.4h14.8'

/** 月洞门珐琅圆窗主视觉：青花双弦圆窗 + 桂林远山流云 + 孔雀开屏飞椅高塔剪影，
 * 前景为鎏金镶边贝壳飞椅悬于四根亮银双 V 链，四款皮肤各带专属华贵翼饰。 */
function wingSvg(skin: WingSkinId): string {
  const pal: Record<WingSkinId, {hi: string; mid: string; deep: string; rim: string; sky: string}> = {
    standard: {hi: '#f4a9b8', mid: '#de5c72', deep: '#a83a50', rim: '#f2d16b', sky: '#fdeef2'},
    cloud: {hi: '#8fb4de', mid: '#2a5ea8', deep: '#163872', rim: '#f4f1ea', sky: '#e9f1fa'},
    phoenix: {hi: '#e8873c', mid: '#b52b25', deep: '#7e1d18', rim: '#f0c766', sky: '#fdf3e0'},
    nezha: {hi: '#d4552e', mid: '#9e231c', deep: '#57110d', rim: '#ffd85c', sky: '#fdeade'},
  }
  const c = pal[skin]
  const gid = `sw-shell-${skin}`
  const fx: Record<WingSkinId, string> = {
    standard: `<g stroke="#eef6ff" stroke-width="3" opacity=".9"><path d="M80 116C60 108 48 118 32 110M82 132C64 136 54 146 38 144"/><path d="M140 116C160 108 172 118 188 110M138 132C156 136 166 146 182 144"/></g><g stroke="#9fc9e8" stroke-width="1.1" opacity=".7"><path d="M80 122C62 118 50 126 36 122M140 122C158 118 170 126 184 122"/></g>`,
    cloud: `<g fill="#dcebf4" stroke="#2a5ea8" stroke-width="1.6"><path d="M82 114Q70 102 58 106Q50 98 42 106Q32 104 34 116C46 118 54 124 58 130C46 130 38 136 34 144C50 148 68 140 82 130Z"/><path d="M138 114Q150 102 162 106Q170 98 178 106Q188 104 186 116C174 118 166 124 162 130C174 130 182 136 186 144C170 148 152 140 138 130Z"/></g><g fill="#9fc9ff" opacity=".8"><path d="M80 120C68 112 56 114 48 122C58 124 64 128 68 134C74 130 78 126 80 120Z"/><path d="M140 120C152 112 164 114 172 122C162 124 156 128 152 134C146 130 142 126 140 120Z"/></g><g fill="#8be0d4" stroke="none"><circle cx="46" cy="152" r="2.6"/><circle cx="58" cy="158" r="2"/><circle cx="70" cy="162" r="1.5"/><circle cx="174" cy="152" r="2.6"/><circle cx="162" cy="158" r="2"/><circle cx="150" cy="162" r="1.5"/></g>`,
    phoenix: `<g fill="#ffba49" fill-opacity=".9" stroke="#f25236" stroke-width="1.7"><path d="M82 116C60 100 40 100 24 114C38 118 48 124 54 132C42 132 32 140 26 150C44 154 64 144 80 132Z"/><path d="M138 116C160 100 180 100 196 114C182 118 172 124 166 132C178 132 188 140 194 150C176 154 156 144 140 132Z"/></g><g fill="#f25236" fill-opacity=".85" stroke="#f0c766" stroke-width="1.2"><path d="M80 120C66 110 52 110 40 118C52 122 60 128 66 134C72 130 76 125 80 120Z"/><path d="M140 120C154 110 168 110 180 118C168 122 160 128 154 134C148 130 144 125 140 120Z"/></g><g stroke="#f0c766" stroke-width="1.2" opacity=".85"><path d="M78 130C64 128 52 134 42 144M142 130C156 128 168 134 178 144"/></g><g stroke-width="1.5"><ellipse cx="38" cy="118" rx="6.4" ry="4.4" fill="#f25236" stroke="#f0c766"/><circle cx="38" cy="118" r="1.8" fill="#ffd266" stroke="none"/><ellipse cx="182" cy="118" rx="6.4" ry="4.4" fill="#f25236" stroke="#f0c766"/><circle cx="182" cy="118" r="1.8" fill="#ffd266" stroke="none"/><ellipse cx="42" cy="146" rx="5" ry="3.4" fill="#f25236" stroke="#f0c766"/><circle cx="42" cy="146" r="1.4" fill="#ffd266" stroke="none"/><ellipse cx="178" cy="146" rx="5" ry="3.4" fill="#f25236" stroke="#f0c766"/><circle cx="178" cy="146" r="1.4" fill="#ffd266" stroke="none"/></g>`,
    nezha: `<g stroke="#ffd85c" stroke-width="3"><circle cx="44" cy="138" r="19"/><circle cx="176" cy="138" r="19"/></g><g stroke="#ff7b29" stroke-width="2"><circle cx="44" cy="138" r="12"/><circle cx="176" cy="138" r="12"/><path d="M44 119c6 6 6 12 0 19-6 6-6 12 0 19M25 138c6-6 12-6 19 0 6 6 12 6 19 0M176 119c6 6 6 12 0 19-6 6-6 12 0 19M157 138c6-6 12-6 19 0 6 6 12 6 19 0"/></g><circle cx="44" cy="138" r="3.2" fill="#ffd85c" stroke="none"/><circle cx="176" cy="138" r="3.2" fill="#ffd85c" stroke="none"/><g stroke="#ff7b29" stroke-width="1.6" opacity=".85"><path d="M30 164c6-4 12-4 18 0M172 164c6-4 12-4 18 0M36 170c4-3 9-3 13 0M171 170c4-3 9-3 13 0"/></g>`,
  }
  return `<svg viewBox="0 0 220 220" width="100%" height="100%" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<defs>
<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.hi}"/><stop offset=".55" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.deep}"/></linearGradient>
<linearGradient id="${gid}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdf8ec"/><stop offset=".6" stop-color="${c.sky}"/><stop offset="1" stop-color="#d8e6f2"/></linearGradient>
<clipPath id="${gid}-clip"><circle cx="110" cy="110" r="95"/></clipPath>
</defs>
<circle cx="110" cy="110" r="103" stroke="#163872" stroke-width="2.6"/>
<circle cx="110" cy="110" r="97.5" stroke="#2a5ea8" stroke-width="1.2"/>
<g fill="#cfa14a" stroke="none"><circle cx="110" cy="10" r="2.2"/><circle cx="110" cy="210" r="2.2"/><circle cx="10" cy="110" r="2.2"/><circle cx="210" cy="110" r="2.2"/></g>
<g clip-path="url(#${gid}-clip)">
<rect x="10" y="10" width="200" height="200" fill="url(#${gid}-sky)" stroke="none"/>
<circle cx="156" cy="56" r="9" fill="#f2d16b" opacity=".8" stroke="none"/>
<g stroke="#6f98cc" stroke-width="1.6" opacity=".55"><path d="M60 44c-9 0-11-10-2-12 7-2 10 4 6 8M68 40c4-8 16-8 20 0 8-2 12 6 6 10M150 96c-8 0-10-9-2-11 6-2 9 3 6 7M158 92c4-7 14-7 18 0"/></g>
<path d="M12 172Q32 128 52 170Q66 140 80 170Q96 130 112 172Q128 142 142 170Q158 128 176 170Q190 146 208 172L208 210H12Z" fill="#9db8d6" opacity=".55" stroke="none"/>
<path d="M12 186Q30 158 48 184Q64 162 82 186Q100 158 118 186Q136 164 154 186Q172 158 190 186Q200 172 208 184L208 210H12Z" fill="#6f98cc" opacity=".5" stroke="none"/>
<g transform="translate(48 96) scale(.5)" opacity=".65">
<path d="M-2.6 108L-1.2-64H1.2L2.6 108Z" fill="#163872" stroke="none"/>
<path d="M-34-64Q0-88 34-64Z" fill="#163872" stroke="none"/>
<path d="M-34-64a6.8 6.8 0 0 0 13.6 0 6.8 6.8 0 0 0 13.6 0 6.8 6.8 0 0 0 13.6 0 6.8 6.8 0 0 0 13.6 0 6.8 6.8 0 0 0 13.6 0" stroke="#163872" stroke-width="1.6"/>
<path d="M0-84V-92" stroke="#163872" stroke-width="2"/><circle cx="0" cy="-95" r="2.6" fill="#163872" stroke="none"/>
<g stroke="#163872" stroke-width="1.2"><path d="M-28-62-44-30M-14-62-20-30M14-62 20-30M28-62 44-30"/></g>
<g fill="#163872" stroke="none"><path d="M-49-30a5 5 0 0 0 10 0Z"/><path d="M-25-30a5 5 0 0 0 10 0Z"/><path d="M15-30a5 5 0 0 0 10 0Z"/><path d="M39-30a5 5 0 0 0 10 0Z"/></g>
</g>
${fx[skin]}
<g stroke="#cfd8e4" stroke-width="1.8" stroke-dasharray="3.4 2.6"><path d="M106 45 86 117M114 45 134 117M107 46 98 115M113 46 122 115"/></g>
<g stroke="#f6f9fd" stroke-width=".7" opacity=".9"><path d="M106 45 86 117M114 45 134 117M107 46 98 115M113 46 122 115"/></g>
<circle cx="110" cy="40" r="4.6" stroke="${c.rim}" stroke-width="2.2"/><path d="M110 35V28" stroke="${c.rim}" stroke-width="2"/><circle cx="110" cy="25" r="2.4" fill="${c.rim}" stroke="none"/>
<path d="M84 126C84 110 87 100 91 96A5.5 5.5 0 0 1 98 90A5.5 5.5 0 0 1 106 85.5A5.5 5.5 0 0 1 114 85.5A5.5 5.5 0 0 1 122 90A5.5 5.5 0 0 1 129 96C133 100 136 110 136 126Z" fill="url(#${gid})" stroke="${c.rim}" stroke-width="2"/>
<g stroke="${c.deep}" stroke-width="1.1" opacity=".55"><path d="M110 126 95 94M110 126 103 88M110 126 110 85M110 126 117 88M110 126 125 94"/></g>
<path d="M92 106C95 96 102 90 108 88" stroke="#fff8e8" stroke-width="1.6" opacity=".65"/>
<path d="M80 126Q110 139 140 126L133 148Q110 159 87 148Z" fill="url(#${gid})" stroke="${c.rim}" stroke-width="2"/>
<path d="M88 130Q110 140 132 130L128 141Q110 150 92 141Z" fill="#f7f1e3" opacity=".9" stroke="none"/>
<path d="M96 155Q110 163 124 155" stroke="${c.rim}" stroke-width="2.2"/>
<circle cx="96" cy="156" r="2" fill="${c.rim}" stroke="none"/><circle cx="124" cy="156" r="2" fill="${c.rim}" stroke="none"/>
</g>
</svg>`
}

/** 28×28 皮肤专属彩色国风微章：贝壳釉纹 / 青花云纹 / 鎏金凤羽 / 哪吒火轮。 */
function skinBadgeSvg(skin: WingSkinId): string {
  const art: Record<WingSkinId, string> = {
    standard: `<circle cx="14" cy="14" r="12.5" fill="#fdeef2" stroke="#de5c72" stroke-width="1.2"/><path d="M7.5 16.5C7.5 10.5 10.5 7.5 14 7.5C17.5 7.5 20.5 10.5 20.5 16.5Z" fill="#de5c72" stroke="#a83a50" stroke-width="1"/><path d="M14 16.5 9.5 11.5M14 16.5 14 8M14 16.5 18.5 11.5" stroke="#f4a9b8" stroke-width=".9"/><path d="M8.5 18.5Q14 21 19.5 18.5" stroke="#cfa14a" stroke-width="1.4"/>`,
    cloud: `<circle cx="14" cy="14" r="12.5" fill="#e9f1fa" stroke="#2a5ea8" stroke-width="1.2"/><path d="M6.5 16c-1-4 3-7 6-5 1-4 7-4 8 0 3-1 5 2 3 5Z" fill="#dcebf4" stroke="#2a5ea8" stroke-width="1.1"/><path d="M9 19c3 2 7 2 10 0" stroke="#6f98cc" stroke-width="1.1"/><circle cx="19.5" cy="8.5" r="1.4" fill="#8be0d4" stroke="none"/>`,
    phoenix: `<circle cx="14" cy="14" r="12.5" fill="#fdf3e0" stroke="#d4a017" stroke-width="1.2"/><path d="M8 20C7 12 11 6.5 19 6c1 6-2 12-9 13Z" fill="#ffba49" stroke="#b52b25" stroke-width="1.1"/><path d="M9.5 18C11 13 14 9.5 17.5 8" stroke="#b52b25" stroke-width=".9"/><ellipse cx="15.5" cy="9.5" rx="2.2" ry="1.6" fill="#f25236" stroke="#f0c766" stroke-width=".9"/>`,
    nezha: `<circle cx="14" cy="14" r="12.5" fill="#fdeae2" stroke="#e04f2f" stroke-width="1.2"/><circle cx="14" cy="14" r="7.5" stroke="#e04f2f" stroke-width="1.8"/><circle cx="14" cy="14" r="4.4" stroke="#ffd85c" stroke-width="1.4"/><path d="M14 6.5c2 2 2 4 0 6M14 21.5c-2-2-2-4 0-6" stroke="#ff7b29" stroke-width="1.2"/><circle cx="14" cy="14" r="1.4" fill="#ffd85c" stroke="none"/>`,
  }
  return `<svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${art[skin]}</svg>`
}

// ── 样式（只读 --mld-* 令牌，每项自带兜底） ────────────────────────────────

const CSS = `
.mld-sw {
  --sw-navy: var(--mld-navy, #1c2b55); --sw-navy-d: var(--mld-navy-d, #101934); --sw-navy-hi: var(--mld-plate-hi, #273a6e);
  --sw-cream: var(--mld-cream, #f7edd5); --sw-cream-hi: var(--mld-cream-hi, #fff8e8);
  --sw-red: var(--mld-red, #cf3a2b); --sw-red-hi: var(--mld-red-hi, #dc4a3a); --sw-red-d: var(--mld-red-d, #962619);
  --sw-brass: var(--mld-brass, #cfa14a); --sw-bulb: var(--mld-bulb, #ffe6a0); --sw-teal: var(--mld-teal, #1e8b80);
  --sw-disp: var(--mld-disp, "Hiragino Sans GB", "PingFang SC", "Heiti SC", sans-serif);
  --sw-num: var(--mld-num, "Rockwell", "American Typewriter", Georgia, serif);
  --sw-rivets: var(--mld-rivets, none); --sw-notch: var(--mld-notch, none);
  --sw-rule: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5);
  --sw-drop: var(--mld-drop, 0 3px 0 #101934); --sw-scrim: var(--mld-scrim, rgba(16, 25, 52, 0.56));
  --sw-ease: var(--mld-ease, cubic-bezier(0.2, 0.8, 0.2, 1)); --sw-map: 112px;
  font-family: var(--sw-disp); -webkit-tap-highlight-color: transparent;
}
.mld-sw[hidden] { display: none !important; }
.mld-sw [hidden] { display: none !important; }
@media (hover: hover) and (pointer: fine) { .mld-ui:not([data-touch="1"]) .mld-sw { --sw-map: 154px; } }
@keyframes mld-sw-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes mld-sw-pop { 0% { opacity: 0; transform: scale(0.9); } 60% { transform: scale(1.03); } 100% { opacity: 1; transform: scale(1); } }
@keyframes mld-sw-chase { to { background-position: 18px 0, 9px 0; } }
@keyframes mld-sw-fever { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(1.45); } }
@keyframes mld-sw-flash { 0% { opacity: 0; } 12% { opacity: 0.92; } 100% { opacity: 0; } }
@keyframes mld-sw-reveal { from { opacity: 0; transform: translateY(10px) rotate(-3deg); } to { opacity: 1; transform: none; } }
.mld-sw-hud { position: absolute; left: calc(14px + env(safe-area-inset-left)); top: calc(86px + env(safe-area-inset-top)); width: 214px; padding: 7px 10px 9px; border-radius: 10px; background: var(--sw-rivets), var(--sw-navy); box-shadow: var(--sw-rule), var(--sw-drop); color: var(--sw-cream); pointer-events: none; animation: mld-sw-rise 0.32s var(--sw-ease) both; }
.mld-sw-hud__row { display: flex; align-items: center; gap: 7px; height: 26px; }
.mld-sw-seal { flex: none; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--sw-red); color: var(--sw-cream); font: 700 12px/1 var(--sw-disp); box-shadow: inset 0 0 0 1.4px var(--sw-brass), inset 0 0 0 2.6px var(--sw-red), inset 0 0 0 3.6px var(--sw-cream); }
.mld-sw-hud__score { font: 700 22px/1 var(--sw-num); font-variant-numeric: tabular-nums; color: var(--sw-bulb); }
.mld-sw-hud__combo { display: inline-flex; align-items: center; gap: 3px; font: 700 13px/1 var(--sw-num); color: var(--sw-cream); }
.mld-sw-hud__combo i { display: grid; place-items: center; width: 17px; height: 17px; border-radius: 3px; background: var(--sw-red); color: var(--sw-cream); font: 700 10px/1 var(--sw-disp); font-style: normal; }
.mld-sw-hud__deg { margin-left: auto; font: 600 12px/1 var(--sw-num); font-variant-numeric: tabular-nums; color: rgba(247, 237, 213, 0.66); }
.mld-sw-hud__bar { position: relative; height: 8px; margin-top: 6px; border-radius: 5px; overflow: hidden; background: rgba(247, 237, 213, 0.14); box-shadow: inset 0 0 0 1.2px rgba(247, 237, 213, 0.3); }
.mld-sw-hud__bar i { position: absolute; inset: 0; transform-origin: left center; transform: scaleX(0); will-change: transform; }
.mld-sw-hud__charge { background: linear-gradient(90deg, var(--sw-teal), var(--sw-bulb)); transition: transform 0.12s linear; }
.mld-sw-hud__fever { background: linear-gradient(90deg, var(--sw-red), var(--sw-bulb)); opacity: 0; transition: transform 0.12s linear, opacity 0.2s var(--sw-ease); }
.mld-sw-hud[data-fever="1"] .mld-sw-hud__bar { animation: mld-sw-fever 0.9s var(--sw-ease) infinite; box-shadow: inset 0 0 0 1.2px var(--sw-bulb), 0 0 12px rgba(255, 230, 160, 0.5); }
.mld-sw-hud[data-fever="1"] .mld-sw-seal { background: var(--sw-brass); color: var(--sw-navy); }
.mld-sw-hud__acts { display: flex; gap: 3px; margin-top: 6px; }
.mld-sw-hud__acts span { flex: 1; height: 16px; display: grid; place-items: center; border-radius: 3px; font: 700 10px/1 var(--sw-disp); color: rgba(247, 237, 213, 0.4); background: rgba(247, 237, 213, 0.07); }
.mld-sw-hud__acts span[data-s="done"] { color: var(--sw-brass); background: rgba(207, 161, 74, 0.13); }
.mld-sw-hud__acts span[data-s="now"] { color: var(--sw-cream); background: var(--sw-red); box-shadow: inset 0 0 0 1px var(--sw-brass); }
.mld-sw-lanes { position: relative; height: 46px; margin-top: 6px; border-radius: 4px; overflow: hidden; background: linear-gradient(90deg, transparent 33.2%, rgba(247, 237, 213, 0.14) 33.2% 33.6%, transparent 33.6% 66.4%, rgba(247, 237, 213, 0.14) 66.4% 66.8%, transparent 66.8%), rgba(8, 14, 32, 0.38); }
.mld-sw-lanes::after { content: ''; position: absolute; left: 0; right: 0; bottom: 9px; height: 1.5px; background: var(--sw-brass); }
.mld-sw-lanes__you { position: absolute; left: 4px; bottom: 2px; width: calc(33.33% - 8px); height: 4px; border-radius: 2px; background: var(--sw-bulb); transition: left 0.12s var(--sw-ease); }
.mld-sw-lanes__n { position: absolute; top: 0; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; background: var(--sw-cream); will-change: transform; }
.mld-sw-lanes__n[data-k="ring"] { width: 11px; height: 11px; margin: -5.5px 0 0 -5.5px; background: transparent; box-shadow: inset 0 0 0 2px var(--sw-brass); }
.mld-sw-lanes__n[data-k="golden_slipper"] { width: 12px; height: 12px; margin: -6px 0 0 -6px; background: var(--sw-red); box-shadow: inset 0 0 0 1.5px var(--sw-bulb); }
.mld-sw-lanes__j { position: absolute; right: 5px; top: 4px; font: 700 13px/1 var(--sw-disp); color: var(--sw-bulb); opacity: 0; }
.mld-sw-lanes__j[data-k="good"] { color: var(--sw-cream); }
.mld-sw-lanes__j[data-k="miss"] { color: #e8a49b; }
.mld-sw-lanes__j[data-on="1"] { animation: mld-sw-judge 0.55s var(--sw-ease) both; }
@keyframes mld-sw-judge { 0% { opacity: 0; transform: translateY(4px); } 18% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.mld-sw-hud[data-fever="1"] .mld-sw-lanes { box-shadow: inset 0 0 0 1.2px var(--sw-bulb); }
.mld-sw-hud__banner { margin-top: 6px; font: 700 12px/1.3 var(--sw-disp); letter-spacing: 0.08em; color: var(--sw-bulb); }
.mld-sw-acts { position: absolute; right: calc(14px + env(safe-area-inset-right)); top: calc(12px + var(--sw-map) + 64px + env(safe-area-inset-top)); display: flex; align-items: center; gap: 8px; pointer-events: none; animation: mld-sw-rise 0.32s var(--sw-ease) both; }
.mld-sw-wallet { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 12px; background: var(--sw-cream); color: var(--sw-navy); border-radius: 4px; -webkit-mask: var(--sw-notch); mask: var(--sw-notch); font: 700 14px/1 var(--sw-num); font-variant-numeric: tabular-nums; pointer-events: none; }
.mld-sw-wallet i { font: 700 11px/1 var(--sw-disp); font-style: normal; color: var(--sw-red); }
.mld-sw-round { flex: none; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 50%; background: var(--sw-red); color: var(--sw-cream); cursor: pointer; pointer-events: auto; font: 700 17px/1 var(--sw-disp); box-shadow: inset 0 0 0 1.5px var(--sw-brass), inset 0 0 0 3px var(--sw-red), inset 0 0 0 4.2px var(--sw-cream), 0 3px 0 var(--sw-red-d); transition: transform 0.15s var(--sw-ease), background-color 0.15s var(--sw-ease); }
.mld-sw-round:hover { background: var(--sw-red-hi); }
.mld-sw-round:active { transform: translateY(2px); }
.mld-sw-round--fire { background: var(--sw-navy); color: var(--sw-bulb); box-shadow: inset 0 0 0 1.5px var(--sw-brass), inset 0 0 0 3px var(--sw-navy), inset 0 0 0 4.2px var(--sw-cream), 0 3px 0 var(--sw-navy-d); }
.mld-sw-round--fire:hover { background: var(--sw-navy-hi); }
.mld-sw-round:disabled { opacity: 0.45; cursor: default; transform: none; }
.mld-sw-round.is-lit { animation: mld-sw-pop 0.42s var(--sw-ease) both; box-shadow: inset 0 0 0 1.5px var(--sw-bulb), inset 0 0 0 3px var(--sw-navy), inset 0 0 0 4.2px var(--sw-cream), 0 0 16px rgba(255, 230, 160, 0.8), 0 3px 0 var(--sw-navy-d); }
.mld-sw-round:focus-visible, .mld-sw-btn:focus-visible, .mld-sw-tab:focus-visible, .mld-sw-chip:focus-visible, .mld-sw-close:focus-visible, .mld-sw-shot:focus-visible { outline: 2px solid var(--sw-bulb); outline-offset: 3px; }
.mld-sw-shot { position: absolute; right: calc(14px + env(safe-area-inset-right)); top: calc(12px + var(--sw-map) + 118px + env(safe-area-inset-top)); width: 178px; padding: 6px; border: 0; border-radius: 9px; cursor: pointer; pointer-events: auto; background: var(--sw-cream); color: var(--sw-navy); text-align: left; box-shadow: inset 0 0 0 2px var(--sw-navy), var(--sw-drop); animation: mld-sw-pop 0.28s var(--sw-ease) both; }
.mld-sw-shot canvas { display: block; width: 100%; height: auto; border-radius: 4px; }
.mld-sw-shot span { display: flex; justify-content: space-between; padding: 5px 2px 1px; font: 700 11px/1 var(--sw-disp); letter-spacing: 0.06em; }
.mld-sw-shot span i { font-style: normal; color: var(--sw-red); }
.mld-sw-flash { position: absolute; inset: 0; z-index: 20; background: var(--sw-cream-hi); pointer-events: none; opacity: 0; animation: mld-sw-flash 0.34s var(--sw-ease) both; }
.mld-sw-modal { position: fixed; inset: 0; z-index: 260; display: grid; place-items: center; padding: 16px; background: rgba(12, 20, 40, 0.84); pointer-events: auto; }
body[data-mld-swing-modal="1"] .mld-ui { opacity: 0 !important; pointer-events: none !important; transition: opacity 160ms ease; }
body[data-mld-swing-modal="1"] .mld-sw-hud, body[data-mld-swing-modal="1"] .mld-sw-acts, body[data-mld-swing-modal="1"] .mld-sw-shot { opacity: 0 !important; pointer-events: none !important; }
.mld-sw-board { position: relative; display: flex; flex-direction: column; width: min(940px, 96vw); height: min(620px, 86vh); max-height: 86vh; overflow: hidden; border-radius: 14px; background: var(--sw-rivets), linear-gradient(180deg, var(--sw-navy-hi), var(--sw-navy) 42%, var(--sw-navy-d)); box-shadow: var(--sw-rule), 0 18px 48px rgba(8, 12, 28, 0.5); color: var(--sw-cream); animation: mld-sw-rise 0.28s var(--sw-ease) both; }
.mld-sw-bulbs { flex: none; height: 14px; background-image: radial-gradient(circle at 7px 7px, var(--sw-bulb) 2.3px, rgba(255, 230, 160, 0.16) 3px, transparent 3.7px), radial-gradient(circle at 7px 7px, rgba(255, 230, 160, 0.4) 1.7px, transparent 2.4px); background-size: 18px 14px, 18px 14px; background-position: 0 0, 9px 0; animation: mld-sw-chase 1.6s linear infinite; }
.mld-sw-head { flex: none; display: flex; align-items: center; gap: 10px; padding: 8px 16px 6px; }
.mld-sw-head h2 { margin: 0; font: 700 20px/1.2 var(--sw-disp); letter-spacing: 0.16em; color: var(--sw-cream); }
.mld-sw-rank { padding: 4px 9px; border-radius: 4px; background: rgba(247, 237, 213, 0.1); box-shadow: inset 0 0 0 1.2px rgba(207, 161, 74, 0.6); font: 700 12px/1 var(--sw-disp); letter-spacing: 0.08em; color: var(--sw-bulb); white-space: nowrap; }
.mld-sw-head .mld-sw-wallet { margin-left: auto; }
.mld-sw-close { flex: none; display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--sw-cream); cursor: pointer; pointer-events: auto; box-shadow: inset 0 0 0 1.5px rgba(247, 237, 213, 0.34); }
.mld-sw-close:hover { background: rgba(247, 237, 213, 0.12); }
.mld-sw-tabs { flex: none; display: flex; gap: 6px; padding: 0 16px; border-bottom: 1.5px solid rgba(247, 237, 213, 0.16); }
.mld-sw-tab { display: inline-flex; align-items: center; gap: 7px; height: 40px; padding: 0 15px; border: 0; border-radius: 9px 9px 0 0; background: transparent; color: rgba(247, 237, 213, 0.62); cursor: pointer; pointer-events: auto; font: 700 14px/1 var(--sw-disp); letter-spacing: 0.12em; transition: background-color 0.15s var(--sw-ease), color 0.15s var(--sw-ease); }
.mld-sw-tab:hover { color: var(--sw-cream); background: rgba(247, 237, 213, 0.07); }
.mld-sw-tab i { display: grid; place-items: center; width: 19px; height: 19px; border-radius: 3px; background: var(--sw-red); color: var(--sw-cream); font: 700 11px/1 var(--sw-disp); font-style: normal; }
.mld-sw-tab[aria-selected="true"] { background: var(--sw-cream); color: var(--sw-navy); box-shadow: 0 3px 0 var(--sw-brass); }
.mld-sw-body { flex: 1 1 auto; min-height: 0; padding: 14px 16px; overflow: hidden; }
.mld-sw-body::-webkit-scrollbar { width: 9px; }
.mld-sw-body::-webkit-scrollbar-track { background: rgba(16, 25, 52, 0.5); border-radius: 8px; box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.14); }
.mld-sw-body::-webkit-scrollbar-thumb { border-radius: 8px; background: linear-gradient(180deg, var(--sw-brass), #9a7430); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.4); }
.mld-sw-body::-webkit-scrollbar-thumb:hover { background: var(--sw-bulb); }
.mld-sw-panel { display: grid; gap: 12px; height: 100%; min-height: 0; }
.mld-sw-panel[hidden] { display: none; }
.mld-sw-paper { background: var(--sw-cream); color: var(--sw-navy); border-radius: 10px; box-shadow: inset 0 0 0 2px var(--sw-cream), inset 0 0 0 3.4px rgba(28, 43, 85, 0.45), 0 3px 0 rgba(8, 12, 28, 0.45); }
.mld-sw-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; min-width: 42px; padding: 0 12px; border: 0; border-radius: 7px; background: var(--sw-navy); color: var(--sw-cream); cursor: pointer; pointer-events: auto; font: 700 13px/1 var(--sw-disp); letter-spacing: 0.06em; white-space: nowrap; box-shadow: inset 0 0 0 2px var(--sw-navy), inset 0 0 0 3.2px var(--sw-cream), 0 2px 0 var(--sw-navy-d); transition: transform 0.12s var(--sw-ease), background-color 0.15s var(--sw-ease); }
.mld-sw-btn:hover { background: var(--sw-navy-hi); }
.mld-sw-btn:active { transform: translateY(2px); }
.mld-sw-btn--seal { background: var(--sw-red); box-shadow: inset 0 0 0 2px var(--sw-red), inset 0 0 0 3.2px var(--sw-cream), 0 2px 0 var(--sw-red-d); }
.mld-sw-btn--seal:hover { background: var(--sw-red-hi); }
.mld-sw-btn--ghost { background: transparent; color: var(--sw-cream); box-shadow: inset 0 0 0 1.5px rgba(247, 237, 213, 0.34); }
.mld-sw-btn--ghost:hover { background: rgba(247, 237, 213, 0.1); }
.mld-sw-paper .mld-sw-btn--ghost { color: var(--sw-navy); box-shadow: inset 0 0 0 1.5px rgba(28, 43, 85, 0.32); }
.mld-sw-paper .mld-sw-btn--ghost:hover { background: rgba(28, 43, 85, 0.08); }
.mld-sw-btn:disabled { opacity: 0.42; cursor: default; transform: none; }
.mld-sw-btn--wide { width: 100%; height: 42px; font-size: 14px; }
html[data-input-mode="touch"] .mld-sw-btn { height: 42px; }
html[data-input-mode="touch"] .mld-sw-key { display: none; }
.mld-sw-key { display: inline-grid; place-items: center; min-width: 22px; height: 22px; padding: 0 5px; border-radius: 11px; background: var(--sw-cream); color: var(--sw-navy); box-shadow: inset 0 0 0 1.4px var(--sw-brass), 0 1.5px 0 rgba(8, 12, 28, 0.5); font: 700 11px/1 var(--sw-num); font-style: normal; }
.mld-sw-skins { grid-template-columns: 240px minmax(0, 1fr); align-items: stretch; }
.mld-sw-preview { display: flex; flex-direction: column; gap: 6px; padding: 10px 8px; min-height: 0; }
.mld-sw-preview__art { flex: 1 1 auto; min-height: 110px; display: grid; place-items: center; }
.mld-sw-preview__art svg { max-height: 228px; }
.mld-sw-preview__name { font: 700 16px/1.2 var(--sw-disp); letter-spacing: 0.08em; }
.mld-sw-preview__stats { display: grid; gap: 4px; padding-top: 8px; border-top: 1.5px dashed rgba(28, 43, 85, 0.24); }
.mld-sw-stat { display: flex; justify-content: space-between; font: 600 12px/1.4 var(--sw-disp); color: rgba(28, 43, 85, 0.7); }
.mld-sw-stat b { font-family: var(--sw-num); font-variant-numeric: tabular-nums; color: var(--sw-navy); }
.mld-sw-skingrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(2, auto); height: 100%; align-content: stretch; align-items: stretch; gap: 12px; min-height: 0; }
.mld-sw-skin { display: flex; flex-direction: column; gap: 7px; padding: 11px 12px 10px; position: relative; }
.mld-sw-skin[data-on="1"] { box-shadow: inset 0 0 0 2.5px #cfa14a, 0 0 0 3px rgba(207, 161, 74, 0.22), 0 3px 0 rgba(8, 12, 28, 0.45); }
.mld-sw-skin[data-on="1"]::before { content: ""; position: absolute; top: 0; left: 16px; right: 16px; height: 3px; border-radius: 0 0 3px 3px; background: linear-gradient(90deg, transparent, #cfa14a 22%, #f0c766 50%, #cfa14a 78%, transparent); }
.mld-sw-skin__top { display: flex; align-items: center; gap: 8px; }
.mld-sw-skin__badge { flex: none; display: grid; place-items: center; width: 28px; height: 28px; }
.mld-sw-skin__name { font: 700 15px/1.2 var(--sw-disp); letter-spacing: 0.05em; }
.mld-sw-skin__sub { font: 400 11.5px/1.4 var(--sw-disp); color: rgba(28, 43, 85, 0.66); }
.mld-sw-skin__nums { display: flex; flex-wrap: wrap; gap: 6px; }
.mld-sw-skin__nums span { padding: 4px 8px; border-radius: 5px; background: rgba(255, 248, 232, 0.9); box-shadow: inset 0 0 0 1px rgba(154, 116, 48, 0.55); font: 600 11px/1 var(--sw-num); font-variant-numeric: tabular-nums; color: var(--sw-navy); white-space: nowrap; }
.mld-sw-skin__acts { display: flex; gap: 6px; margin-top: auto; padding-top: 2px; }
.mld-sw-skin__acts .mld-sw-btn { flex: 1 1 auto; padding: 0 8px; }
.mld-sw-btn--worn, .mld-sw-btn--worn:disabled { background: #fbf4e4; color: #b52b25; border: 1.5px solid #b52b25; box-shadow: inset 0 0 0 2px #fbf4e4, inset 0 0 0 3px rgba(181, 43, 37, 0.55); opacity: 1; font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif; font-weight: 700; letter-spacing: 0.1em; cursor: default; transform: none; }
.mld-sw-tag { margin-left: auto; padding: 2px 7px; border-radius: 4px; background: rgba(181, 43, 37, 0.09); box-shadow: inset 0 0 0 1px rgba(181, 43, 37, 0.6); color: #b52b25; font: 700 10px/1.4 var(--sw-disp); letter-spacing: 0.06em; white-space: nowrap; }
.mld-sw-photo { grid-template-columns: minmax(0, 1fr) 222px; }
.mld-sw-stage { display: flex; flex-direction: column; gap: 8px; padding: 12px; min-height: 0; }
.mld-sw-stage__frame { flex: 1 1 auto; min-height: 0; display: grid; place-items: center; }
.mld-sw-stage canvas { display: block; max-width: 100%; max-height: 100%; border-radius: 5px; box-shadow: 0 3px 0 rgba(28, 43, 85, 0.3), 0 10px 24px rgba(28, 43, 85, 0.24); }
.mld-sw-side { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.mld-sw-side__label { font: 700 11px/1 var(--sw-disp); letter-spacing: 0.22em; color: rgba(247, 237, 213, 0.5); }
.mld-sw-frames { display: grid; gap: 5px; }
.mld-sw-chip { display: flex; align-items: center; gap: 8px; width: 100%; height: 36px; padding: 0 9px; border: 0; border-radius: 8px; background: rgba(247, 237, 213, 0.07); color: var(--sw-cream); cursor: pointer; pointer-events: auto; text-align: left; box-shadow: inset 0 0 0 1.4px rgba(247, 237, 213, 0.2); transition: background-color 0.15s var(--sw-ease); }
.mld-sw-chip:hover { background: rgba(247, 237, 213, 0.13); }
.mld-sw-chip[aria-pressed="true"] { background: var(--sw-cream); color: var(--sw-navy); box-shadow: inset 0 0 0 1.4px var(--sw-brass), 0 2px 0 var(--sw-brass); }
.mld-sw-chip i { flex: none; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 4px; background: var(--sw-red); color: var(--sw-cream); font: 700 12px/1 var(--sw-disp); font-style: normal; }
.mld-sw-chip b { font: 700 13px/1.2 var(--sw-disp); letter-spacing: 0.06em; }
.mld-sw-chip em { margin-left: auto; font: 700 11px/1 var(--sw-num); font-style: normal; color: var(--sw-bulb); white-space: nowrap; }
.mld-sw-chip[aria-pressed="true"] em { color: var(--sw-red); }
.mld-sw-framenote { padding: 8px 10px; border-radius: 8px; background: rgba(247, 237, 213, 0.06); box-shadow: inset 0 0 0 1.2px rgba(247, 237, 213, 0.16); }
.mld-sw-seg { display: flex; gap: 4px; padding: 3px; border-radius: 8px; background: rgba(16, 25, 52, 0.5); box-shadow: inset 0 0 0 1.4px rgba(247, 237, 213, 0.2); }
.mld-sw-seg button { flex: 1 1 0; height: 30px; border: 0; border-radius: 6px; background: transparent; color: rgba(247, 237, 213, 0.66); cursor: pointer; pointer-events: auto; font: 700 13px/1 var(--sw-disp); letter-spacing: 0.1em; }
.mld-sw-seg button[aria-pressed="true"] { background: var(--sw-brass); color: var(--sw-navy-d); }
.mld-sw-data { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.mld-sw-datum { padding: 5px 9px; border-radius: 7px; background: rgba(247, 237, 213, 0.06); box-shadow: inset 0 0 0 1.2px rgba(247, 237, 213, 0.16); }
.mld-sw-datum span { display: block; font: 600 10.5px/1.4 var(--sw-disp); color: rgba(247, 237, 213, 0.56); }
.mld-sw-datum b { font: 700 18px/1.1 var(--sw-num); font-variant-numeric: tabular-nums; color: var(--sw-bulb); }
.mld-sw-side__acts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.mld-sw-side__acts .mld-sw-btn { padding: 0 8px; height: 42px; }
.mld-sw-fortune { grid-template-columns: minmax(0, 1fr) 250px; }
.mld-sw-charms { display: flex; flex-direction: column; gap: 10px; padding: 12px; min-height: 0; }
.mld-sw-charmgrid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 9px; }
.mld-sw-charm { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 6px; border-radius: 9px; background: rgba(28, 43, 85, 0.05); box-shadow: inset 0 0 0 1.4px rgba(28, 43, 85, 0.18); }
.mld-sw-charm[data-got="1"] { background: rgba(207, 58, 43, 0.08); box-shadow: inset 0 0 0 1.6px var(--sw-red); }
.mld-sw-charm__art { display: grid; place-items: center; width: 54px; height: 54px; border-radius: 50%; color: rgba(28, 43, 85, 0.34); background: rgba(255, 248, 232, 0.7); box-shadow: inset 0 0 0 1.6px currentColor; }
.mld-sw-charm[data-got="1"] .mld-sw-charm__art { color: var(--sw-red); background: var(--sw-cream-hi); }
.mld-sw-charm__name { font: 700 12.5px/1.2 var(--sw-disp); color: rgba(28, 43, 85, 0.5); }
.mld-sw-charm[data-got="1"] .mld-sw-charm__name { color: var(--sw-navy); }
.mld-sw-charm__seal { padding: 2px 6px; border-radius: 3px; font: 700 10px/1.4 var(--sw-disp); background: rgba(28, 43, 85, 0.12); color: rgba(28, 43, 85, 0.56); }
.mld-sw-charm[data-got="1"] .mld-sw-charm__seal { background: var(--sw-red); color: var(--sw-cream); }
.mld-sw-charm[data-new="1"] { animation: mld-sw-reveal 0.4s var(--sw-ease) both; }
.mld-sw-fortune__foot { display: flex; align-items: center; gap: 8px; margin-top: auto; padding-top: 9px; border-top: 1.5px dashed rgba(28, 43, 85, 0.24); font: 600 12px/1.4 var(--sw-disp); color: rgba(28, 43, 35, 0.7); }
.mld-sw-progress { flex: 1 1 auto; height: 7px; border-radius: 4px; overflow: hidden; background: rgba(28, 43, 85, 0.12); }
.mld-sw-progress i { display: block; height: 100%; transform-origin: left; background: linear-gradient(90deg, var(--sw-red), var(--sw-brass)); transition: transform 0.3s var(--sw-ease); }
.mld-sw-fortune__side { display: flex; flex-direction: column; gap: 9px; min-height: 0; }
.mld-sw-result { padding: 10px 12px; min-height: 92px; display: flex; flex-direction: column; gap: 5px; }
.mld-sw-result__t { font: 700 14px/1.3 var(--sw-disp); letter-spacing: 0.05em; }
.mld-sw-result__d { font: 400 12px/1.5 var(--sw-disp); color: rgba(28, 43, 85, 0.7); }
.mld-sw-result[data-new="1"] { animation: mld-sw-reveal 0.4s var(--sw-ease) both; }
.mld-sw-fire { display: flex; align-items: center; gap: 9px; padding: 10px 12px; border-radius: 10px; background: rgba(247, 237, 213, 0.07); box-shadow: inset 0 0 0 1.4px rgba(207, 161, 74, 0.55); }
.mld-sw-fire__seal { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--sw-navy-d); color: var(--sw-bulb); font: 700 15px/1 var(--sw-disp); box-shadow: inset 0 0 0 1.5px var(--sw-brass), inset 0 0 0 3px var(--sw-navy-d), inset 0 0 0 4px var(--sw-cream); }
.mld-sw-fire__text { flex: 1 1 auto; min-width: 0; }
.mld-sw-fire__text b { display: block; font: 700 13px/1.3 var(--sw-disp); letter-spacing: 0.06em; }
.mld-sw-fire__text span { font: 500 11px/1.4 var(--sw-num); color: rgba(247, 237, 213, 0.6); }
.mld-sw-note { font: 400 11.5px/1.5 var(--sw-disp); color: rgba(247, 237, 213, 0.56); }
.mld-sw-foot { flex: none; display: flex; align-items: center; gap: 10px; padding: 8px 16px 11px; border-top: 1.5px solid rgba(247, 237, 213, 0.14); font: 500 11.5px/1.4 var(--sw-disp); color: rgba(247, 237, 213, 0.56); }
.mld-sw-foot__brand { margin-left: auto; font: 700 10.5px/1 var(--sw-num); letter-spacing: 0.24em; color: rgba(207, 161, 74, 0.8); white-space: nowrap; }
@media (max-width: 880px) {
  .mld-sw-skins { grid-template-columns: minmax(0, 1fr); }
  .mld-sw-preview { display: none; }
  .mld-sw-photo { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(150px, 1fr) auto; }
  .mld-sw-side { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; align-content: start; }
  .mld-sw-side__acts { grid-column: 1 / -1; }
  .mld-sw-fortune { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; }
  .mld-sw-fortune__side { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
  .mld-sw-fortune__side .mld-sw-btn--wide { grid-column: 1 / -1; }
}
@media (max-width: 560px) {
  .mld-sw-hud { width: 178px; top: calc(74px + env(safe-area-inset-top)); }
  .mld-sw-hud__score { font-size: 19px; }
  .mld-sw-lanes { height: 40px; }
  .mld-sw-head h2 { font-size: 17px; letter-spacing: 0.1em; }
  .mld-sw-rank { display: none; }
  .mld-sw-tab { padding: 0 10px; letter-spacing: 0.06em; }
  .mld-sw-skingrid { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; align-content: start; overflow-y: auto; }
  .mld-sw-skingrid::-webkit-scrollbar { width: 9px; }
  .mld-sw-skingrid::-webkit-scrollbar-track { background: rgba(16, 25, 52, 0.5); border-radius: 8px; box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.14); }
  .mld-sw-skingrid::-webkit-scrollbar-thumb { border-radius: 8px; background: linear-gradient(180deg, var(--sw-brass), #9a7430); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.4); }
  .mld-sw-charmgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mld-sw-side, .mld-sw-fortune__side { grid-template-columns: minmax(0, 1fr); }
  .mld-sw-foot__brand { display: none; }
}
/* 触屏矮横屏：留影卡原位（券行下）正盖右下互动键与弧上「拍照」情境键，挪到右上小地图下、券行上并收窄。 */
@media (max-height: 480px) {
  .mld-ui[data-touch="1"] .mld-sw-shot { top: calc(56px + env(safe-area-inset-top)); width: 150px; }
}
@media (max-height: 620px) {
  .mld-sw-body { padding: 10px 12px; }
  .mld-sw-preview__art { min-height: 80px; }
  .mld-sw-skin__sub { display: none; }
  .mld-sw-charm__art { width: 44px; height: 44px; }
  .mld-sw-result { min-height: 62px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-sw-hud, .mld-sw-acts, .mld-sw-board, .mld-sw-shot, .mld-sw-charm[data-new="1"], .mld-sw-result[data-new="1"], .mld-sw-bulbs, .mld-sw-hud[data-fever="1"] .mld-sw-hud__bar { animation: none; }
  .mld-sw-lanes__j[data-on="1"] { animation: none; opacity: 1; }
}
`

// ── 工厂 ──────────────────────────────────────────────────────────────────

const BLANK_META: SwingMeta = {
  bestScore: 0,
  bestCombo: 0,
  totalRides: 0,
  totalDistanceM: 0,
  totalStars: 0,
  totalRings: 0,
  caughtSlippers: 0,
  returnedSlippers: 0,
  ownedSkins: ['standard'],
  rentedSkin: null,
  equippedSkin: 'standard',
  ownedFrames: ['qinghua'],
  selectedFrame: 'qinghua',
  charms: [],
  drawCount: 0,
  dayRides: 0,
  nightRides: 0,
  fireworksLaunched: 0,
  welcomed: false,
}
type TabId = 'skins' | 'photo' | 'fortune'
const TABS: {id: TabId; seal: string; name: string}[] = [
  {id: 'skins', seal: '装', name: '装扮'},
  {id: 'photo', seal: '影', name: '留影'},
  {id: 'fortune', seal: '签', name: '祈福'},
]
const HINTS: Record<TabId, string> = {
  skins: '租翼单趟生效 · 典藏永久拥有',
  photo: '三款国风画框随时切换 · 一键保存高清大片',
  fortune: '求签 20 券一次，连抽 3 次未出新必保底；集齐四枚后每抽回礼 12 券。',
}

function noopUi(): SwingUi {
  return {
    open: false,
    showModal() {},
    hideModal() {},
    syncProfile() {},
    setRideHud() {},
    setLanes() {},
    judge() {},
    captureNow: () => false,
    flashShutter() {},
    dispose() {},
  }
}

export function createSwingUi(cb: SwingUiCallbacks): SwingUi {
  if (typeof document === 'undefined') return noopUi()
  const mount = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const timers = new Set<number>()
  const later = (fn: () => void, ms: number): void => {
    const id = window.setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
  }
  let disposed = false
  let meta: SwingMeta = BLANK_META
  let balance = 0
  let rankName = '乘风客'
  let effective: WingSkinId = 'standard'
  let frame: FrameId = 'qinghua'
  let nightOverride: boolean | null = null
  let summary: RideSummary | null = null
  let tab: TabId = 'skins'
  let isOpen = false
  let postcard: HTMLCanvasElement | null = null
  let lastSnap: SwingSnapshot | null = null
  let lastFocus: HTMLElement | null = null
  let noteTimer = 0
  let lastHud = ''
  const stop = (e: Event): void => e.stopPropagation()

  // 乘坐微 HUD
  const hud = el('div', 'mld-sw mld-sw-hud')
  hud.hidden = true
  hud.setAttribute('role', 'status')
  hud.setAttribute('aria-label', '疯狂秋千乘坐状态')
  const hudRow = el('div', 'mld-sw-hud__row')
  const hudScore = el('b', 'mld-sw-hud__score', '0')
  const hudCombo = el('span', 'mld-sw-hud__combo')
  hudCombo.hidden = true
  const comboNum = el('b', '', '×0')
  hudCombo.append(el('i', '', '连'), comboNum)
  const hudDeg = el('span', 'mld-sw-hud__deg', '0°')
  hudRow.append(el('span', 'mld-sw-seal', '风'), hudScore, hudCombo, hudDeg)
  const bar = el('div', 'mld-sw-hud__bar')
  const chargeFill = el('i', 'mld-sw-hud__charge')
  const feverFill = el('i', 'mld-sw-hud__fever')
  bar.append(chargeFill, feverFill)
  // 幕进度：起 浪 倒 潮 收
  const actRow = el('div', 'mld-sw-hud__acts')
  const actCells = ACT_GLYPHS.map(g => el('span', '', g))
  actRow.append(...actCells)
  let lastAct = -2
  // 三道谱条：左内道（A）· 中道（松手）· 右外道（D）；音符自上而下落到金线
  const lanes = el('div', 'mld-sw-lanes')
  const laneYou = el('i', 'mld-sw-lanes__you')
  const laneJudge = el('b', 'mld-sw-lanes__j')
  const laneDots = Array.from({length: LANE_DOTS}, () => {
    const d = el('i', 'mld-sw-lanes__n')
    d.hidden = true
    return d
  })
  lanes.append(...laneDots, laneYou, laneJudge)
  const dotLane: number[] = laneDots.map(() => 9)
  const dotKind: string[] = laneDots.map(() => '')
  let laneH = 0
  let laneNow = 9
  const banner = el('div', 'mld-sw-hud__banner')
  banner.hidden = true
  hud.append(hudRow, actRow, lanes, bar, banner)

  const acts = el('div', 'mld-sw mld-sw-acts')
  acts.hidden = true
  const walletNum = el('b', '', '0')
  const wallet = el('span', 'mld-sw-wallet')
  wallet.append(el('i', '', '券'), walletNum)
  const btnPhoto = el('button', 'mld-sw-round', '影')
  btnPhoto.type = 'button'
  btnPhoto.title = '定格留影'
  btnPhoto.setAttribute('aria-label', '定格留影')
  // 触屏下右拇指弧已有「拍照」情境键（index.ts provideTouchKeys 'china.swing.photo'），这枚只留桌面（touch/style.ts data-tk-twin）
  btnPhoto.dataset.tkTwin = 'swing.photo'
  const btnFire = el('button', 'mld-sw-round mld-sw-round--fire', '焰')
  btnFire.type = 'button'
  btnFire.title = `燃放烟花（${FIREWORK_COST} 券）`
  btnFire.setAttribute('aria-label', `燃放烟花，${FIREWORK_COST} 券`)
  acts.append(wallet, btnPhoto, btnFire)

  const shot = el('button', 'mld-sw mld-sw-shot')
  shot.type = 'button'
  shot.hidden = true
  shot.setAttribute('aria-label', '打开云端留影明信片')
  const shotCanvas = newCanvas(320, 180)
  const shotCap = el('span', '')
  shotCap.append(el('i', '', '赏'), document.createTextNode('云端留影 · 点开'))
  shot.append(shotCanvas, shotCap)
  const flash = el('div', 'mld-sw mld-sw-flash')
  flash.hidden = true
  flash.setAttribute('aria-hidden', 'true')

  // 弹层骨架
  const modal = el('div', 'mld-sw mld-sw-modal')
  modal.hidden = true
  const board = el('div', 'mld-sw-board')
  board.setAttribute('role', 'dialog')
  board.setAttribute('aria-modal', 'true')
  board.setAttribute('aria-label', '云霄御风台')
  const bulbs = el('div', 'mld-sw-bulbs')
  bulbs.setAttribute('aria-hidden', 'true')
  const head = el('div', 'mld-sw-head')
  const headRank = el('span', 'mld-sw-rank', '乘风客')
  const headWalletNum = el('b', '', '0')
  const headWallet = el('span', 'mld-sw-wallet')
  headWallet.append(el('i', '', '券'), headWalletNum)
  const closeBtn = el('button', 'mld-sw-close')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', '合上御风台')
  closeBtn.innerHTML = iconSvg(ICO_CLOSE, 18)
  head.append(el('span', 'mld-sw-seal', '风'), el('h2', '', '云霄御风台'), headRank, headWallet, closeBtn)
  const tabs = el('div', 'mld-sw-tabs')
  tabs.setAttribute('role', 'tablist')
  const tabBtns = new Map<TabId, HTMLButtonElement>()
  for (const t of TABS) {
    const b = el('button', 'mld-sw-tab')
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-selected', 'false')
    b.append(el('i', '', t.seal), document.createTextNode(t.name))
    b.addEventListener('click', () => setTab(t.id))
    tabs.append(b)
    tabBtns.set(t.id, b)
  }
  const body = el('div', 'mld-sw-body')
  const footHint = el('span', '', HINTS.skins)
  const foot = el('div', 'mld-sw-foot')
  foot.append(footHint, el('span', 'mld-sw-foot__brand', 'MERRYLAND · GUILIN'))
  board.append(bulbs, head, tabs, body, foot)
  modal.append(board)

  // 装扮页
  const skinPanel = el('div', 'mld-sw-panel mld-sw-skins')
  skinPanel.setAttribute('role', 'tabpanel')
  const preview = el('div', 'mld-sw-paper mld-sw-preview')
  const previewArt = el('div', 'mld-sw-preview__art')
  const previewName = el('div', 'mld-sw-preview__name', '釉彩贝壳')
  const previewStats = el('div', 'mld-sw-preview__stats')
  const statVals: HTMLElement[] = []
  for (const label of ['磁吸加成', '得分倍率', '历史最佳', '累计趟次']) {
    const row = el('div', 'mld-sw-stat')
    const b = el('b', '', '—')
    row.append(el('span', '', label), b)
    previewStats.append(row)
    statVals.push(b)
  }
  preview.append(previewArt, previewName, previewStats)
  const skinGrid = el('div', 'mld-sw-skingrid')
  const skinCards = new Map<
    WingSkinId,
    {root: HTMLElement; tag: HTMLElement; rent: HTMLButtonElement; buy: HTMLButtonElement; equip: HTMLButtonElement}
  >()
  for (const id of SKIN_IDS) {
    const def = SKINS[id]
    const card = el('div', 'mld-sw-paper mld-sw-skin')
    const top = el('div', 'mld-sw-skin__top')
    const tag = el('span', 'mld-sw-tag', '')
    tag.hidden = true
    const badge = el('span', 'mld-sw-skin__badge')
    badge.innerHTML = skinBadgeSvg(id)
    top.append(badge, el('span', 'mld-sw-skin__name', def.name), tag)
    const nums = el('div', 'mld-sw-skin__nums')
    nums.append(
      el('span', '', `磁吸 +${def.magnetBonus.toFixed(2)} m`),
      el('span', '', `得分 ×${def.scoreMult.toFixed(2)}`),
    )
    const row = el('div', 'mld-sw-skin__acts')
    const rent = el('button', 'mld-sw-btn mld-sw-btn--ghost', `租 ${def.rentCost}`)
    const buy = el('button', 'mld-sw-btn mld-sw-btn--seal', `藏 ${def.buyCost}`)
    const equip = el('button', 'mld-sw-btn', '装备')
    rent.type = buy.type = equip.type = 'button'
    rent.addEventListener('click', () => cb.onRentSkin(id))
    buy.addEventListener('click', () => cb.onBuySkin(id))
    equip.addEventListener('click', () => cb.onEquipSkin(id))
    row.append(rent, buy, equip)
    card.append(top, el('div', 'mld-sw-skin__sub', def.subtitle), nums, row)
    skinGrid.append(card)
    skinCards.set(id, {root: card, tag, rent, buy, equip})
  }
  skinPanel.append(preview, skinGrid)

  // 留影页
  const photoPanel = el('div', 'mld-sw-panel mld-sw-photo')
  photoPanel.setAttribute('role', 'tabpanel')
  photoPanel.hidden = true
  const stage = el('div', 'mld-sw-paper mld-sw-stage')
  const stageFrame = el('div', 'mld-sw-stage__frame')
  const previewCanvas = newCanvas(POSTCARD_W, POSTCARD_H)
  previewCanvas.setAttribute('aria-label', '云端留影明信片预览')
  stageFrame.append(previewCanvas)
  stage.append(stageFrame)
  const side = el('div', 'mld-sw-side')
  const frameList = el('div', 'mld-sw-frames')
  const frameBtns = new Map<FrameId, HTMLButtonElement>()
  for (const id of FRAME_IDS) {
    const info = FRAME_INFO[id]
    const b = el('button', 'mld-sw-chip')
    b.type = 'button'
    b.setAttribute('aria-pressed', 'false')
    b.append(el('i', '', info.seal), el('b', '', info.name), el('em', '', ''))
    b.addEventListener('click', () => pickFrame(id))
    frameList.append(b)
    frameBtns.set(id, b)
  }
  const frameNote = el('div', 'mld-sw-note mld-sw-framenote', FRAME_INFO.qinghua.note)
  const moodSeg = el('div', 'mld-sw-seg')
  const moodDay = el('button', '', '日景')
  const moodNight = el('button', '', '夜宴')
  moodDay.type = moodNight.type = 'button'
  moodDay.setAttribute('aria-label', '日景落款')
  moodNight.setAttribute('aria-label', '夜宴落款')
  moodDay.addEventListener('click', () => setNight(false))
  moodNight.addEventListener('click', () => setNight(true))
  moodSeg.append(moodDay, moodNight)
  const dataGrid = el('div', 'mld-sw-data')
  const dataVals: HTMLElement[] = []
  for (const label of ['得分', '最高连击', '外摆角', '里程']) {
    const d = el('div', 'mld-sw-datum')
    const b = el('b', '', '0')
    d.append(el('span', '', label), b)
    dataGrid.append(d)
    dataVals.push(b)
  }
  const btnCapture = el('button', 'mld-sw-btn mld-sw-btn--ghost')
  btnCapture.type = 'button'
  btnCapture.innerHTML = `${iconSvg(ICO_SHUTTER, 17)}<span>定格抓拍</span>`
  const btnDownload = el('button', 'mld-sw-btn mld-sw-btn--seal')
  btnDownload.type = 'button'
  btnDownload.innerHTML = `${iconSvg(ICO_DOWN, 17)}<span>下载明信片</span>`
  btnCapture.addEventListener('click', () => {
    cb.onCapturePhoto()
    captureNow(summary)
    flashShutter()
  })
  btnDownload.addEventListener('click', () => {
    if (!postcard) compose()
    const ok = downloadPostcard(postcard)
    note(ok ? '明信片已下载 · 发小红书 / 抖音带上 #兴安笑满天' : '下载失败：浏览器拦了文件写入，换个浏览器再试')
  })
  const sideActs = el('div', 'mld-sw-side__acts')
  sideActs.append(btnCapture, btnDownload)
  side.append(el('div', 'mld-sw-side__label', '画框'), frameList, frameNote, moodSeg, dataGrid, sideActs)
  photoPanel.append(stage, side)

  // 祈福页
  const fortunePanel = el('div', 'mld-sw-panel mld-sw-fortune')
  fortunePanel.setAttribute('role', 'tabpanel')
  fortunePanel.hidden = true
  const charms = el('div', 'mld-sw-paper mld-sw-charms')
  const charmGrid = el('div', 'mld-sw-charmgrid')
  const charmCards = new Map<CharmId, HTMLElement>()
  for (const id of CHARM_IDS) {
    const info = CHARM_INFO[id]
    const card = el('div', 'mld-sw-charm')
    const art = el('div', 'mld-sw-charm__art')
    art.innerHTML = iconSvg(info.path, 30)
    card.append(art, el('span', 'mld-sw-charm__name', info.name), el('span', 'mld-sw-charm__seal', '未得'))
    charmGrid.append(card)
    charmCards.set(id, card)
  }
  const progressFill = el('i', '')
  const progress = el('span', 'mld-sw-progress')
  progress.append(progressFill)
  const progressText = el('span', '', '已集 0/4')
  const charmFoot = el('div', 'mld-sw-fortune__foot')
  charmFoot.append(el('span', '', '四福挂件'), progress, progressText)
  charms.append(charmGrid, charmFoot)
  const btnDraw = el('button', 'mld-sw-btn mld-sw-btn--seal mld-sw-btn--wide', `求签 · ${CHARM_DRAW_COST} 券`)
  btnDraw.type = 'button'
  const result = el('div', 'mld-sw-paper mld-sw-result')
  const resultTitle = el('div', 'mld-sw-result__t', '签筒未开')
  const resultDesc = el(
    'div',
    'mld-sw-result__d',
    '四枚挂件各守一福：锦鲤衔福、玉拖鞋、孔雀扇、流云铃。集齐后每抽回礼 12 券。',
  )
  result.append(resultTitle, resultDesc)
  const fireNum = el('span', '', `已放 0 发 · ${FIREWORK_COST} 券 / 发`)
  const fireText = el('div', 'mld-sw-fire__text')
  fireText.append(el('b', '', '灵湖烟花'), fireNum)
  const btnFire2 = el('button', 'mld-sw-btn', '燃放')
  btnFire2.type = 'button'
  const fire = el('div', 'mld-sw-fire')
  fire.append(el('span', 'mld-sw-fire__seal', '焰'), fireText, btnFire2)
  const fortuneSide = el('div', 'mld-sw-fortune__side')
  fortuneSide.append(
    btnDraw,
    result,
    fire,
    el('div', 'mld-sw-note', '烟花在灵湖上空真实燃放，乘坐中按右上「焰」印同样可燃。'),
  )
  fortunePanel.append(charms, fortuneSide)

  body.append(skinPanel, photoPanel, fortunePanel)
  mount.append(hud, acts, shot, flash)
  document.body.append(modal)
  for (const node of [btnPhoto, btnFire, shot, closeBtn, board, ...tabBtns.values(), ...frameBtns.values()]) {
    node.addEventListener('pointerdown', stop)
    node.addEventListener('touchstart', stop, {passive: true})
    node.addEventListener('mousedown', stop)
  }
  modal.addEventListener('pointerdown', e => {
    if (e.target === modal) hideModal()
  })
  closeBtn.addEventListener('click', hideModal)
  shot.addEventListener('click', () => showModal('photo', summary))
  btnDraw.addEventListener('click', drawCharm)
  const launch = (): void => {
    if (balance < FIREWORK_COST) {
      note(`券不足：烟花需 ${FIREWORK_COST} 券`)
      return
    }
    cb.onLaunchFirework()
    btnFire.classList.add('is-lit')
    later(() => btnFire.classList.remove('is-lit'), 420)
    note('烟花已升空 · 灵湖上空见')
  }
  btnFire.addEventListener('click', launch)
  btnFire2.addEventListener('click', launch)
  btnPhoto.addEventListener('click', () => {
    cb.onCapturePhoto()
    captureNow(summary)
    flashShutter()
  })

  function note(text: string): void {
    footHint.textContent = text
    if (noteTimer) {
      window.clearTimeout(noteTimer)
      timers.delete(noteTimer)
    }
    noteTimer = window.setTimeout(() => {
      timers.delete(noteTimer)
      noteTimer = 0
      footHint.textContent = HINTS[tab]
    }, 3600)
    timers.add(noteTimer)
  }

  function renderWallets(): void {
    const text = String(Math.max(0, Math.round(balance)))
    if (walletNum.textContent !== text) walletNum.textContent = text
    if (headWalletNum.textContent !== text) headWalletNum.textContent = text
    btnFire.disabled = balance < FIREWORK_COST
    btnFire2.disabled = balance < FIREWORK_COST
    btnDraw.disabled = balance < CHARM_DRAW_COST
  }

  function renderSkins(): void {
    const def = SKINS[effective]
    previewArt.innerHTML = wingSvg(effective)
    preview.style.setProperty('--sw-accent', hexCss(def.accentHex))
    preview.style.setProperty('--sw-trail', hexCss(def.trailHex))
    previewName.textContent = def.name
    const vals = [
      `+${def.magnetBonus.toFixed(2)} m`,
      `×${def.scoreMult.toFixed(2)}`,
      meta.bestScore > 0 ? String(meta.bestScore) : '—',
      meta.totalRides > 0 ? String(meta.totalRides) : '—',
    ]
    statVals.forEach((b, i) => {
      if (b.textContent !== vals[i]) b.textContent = vals[i] ?? '—'
    })
    for (const id of SKIN_IDS) {
      const card = skinCards.get(id)
      if (!card) continue
      const d = SKINS[id]
      const owned = meta.ownedSkins.includes(id)
      const isOn = effective === id
      const rented = meta.rentedSkin === id
      card.root.dataset.on = isOn ? '1' : '0'
      card.tag.hidden = !(rented && !owned)
      card.tag.textContent = '本趟租用'
      card.equip.hidden = !owned
      card.equip.disabled = isOn
      card.equip.classList.toggle('mld-sw-btn--worn', isOn)
      card.equip.textContent = isOn ? '佩戴中' : '装备'
      card.rent.hidden = owned
      card.buy.hidden = owned
      card.rent.disabled = balance < d.rentCost
      card.buy.disabled = balance < d.buyCost
      card.rent.title = balance < d.rentCost ? `券不足：需 ${d.rentCost} 券` : `租用一趟 ${d.rentCost} 券`
      card.buy.title = balance < d.buyCost ? `券不足：需 ${d.buyCost} 券` : `永久典藏 ${d.buyCost} 券`
    }
  }

  function renderFrames(): void {
    for (const id of FRAME_IDS) {
      const b = frameBtns.get(id)
      if (!b) continue
      const owned = meta.ownedFrames.includes(id)
      b.setAttribute('aria-pressed', frame === id ? 'true' : 'false')
      const em = b.lastChild as HTMLElement
      em.textContent = owned ? (frame === id ? '在用' : '已解锁') : `${FRAME_UNLOCK_COST} 券`
      b.title = owned ? FRAME_INFO[id].note : `解锁 ${FRAME_INFO[id].name} 需 ${FRAME_UNLOCK_COST} 券`
    }
    frameNote.textContent = FRAME_INFO[frame].note
  }

  function renderCharms(): void {
    for (const id of CHARM_IDS) {
      const card = charmCards.get(id)
      if (!card) continue
      const got = meta.charms.includes(id)
      card.dataset.got = got ? '1' : '0'
      const seal = card.lastChild as HTMLElement
      seal.textContent = got ? CHARM_INFO[id].seal : '未得'
    }
    progressFill.style.transform = `scaleX(${meta.charms.length / CHARM_IDS.length})`
    progressText.textContent = `已集 ${meta.charms.length}/${CHARM_IDS.length}`
    fireNum.textContent = `已放 ${meta.fireworksLaunched} 发 · ${FIREWORK_COST} 券 / 发`
  }

  function renderData(): void {
    const score = summary && summary.score > 0 ? summary.score : meta.bestScore
    const hasRealScore = score > 0
    dataGrid.hidden = !hasRealScore
    if (hasRealScore) {
      const vals = [
        String(Math.round(num(score))),
        `×${Math.round(num(summary?.maxCombo, meta.bestCombo))}`,
        `${f1(num(summary?.peakFlareDeg))}°`,
        `${Math.round(num(summary?.distanceM))}m`,
      ]
      dataVals.forEach((b, i) => {
        if (b.textContent !== vals[i]) b.textContent = vals[i] ?? '—'
      })
    }
    headRank.textContent = rankName
  }

  function compose(forceCapture = false): void {
    if (forceCapture || !lastSnap) lastSnap = captureSnapshot(nightOverride ?? summary?.nightMode ?? false)
    const snap = lastSnap
    postcard = renderPostcardCanvas(snap, summary, frame, {
      night: nightOverride ?? summary?.nightMode ?? snap.night,
      rankName,
      skinId: effective,
      bestScore: meta.bestScore,
      totalRides: meta.totalRides,
      charms: meta.charms,
    })
    const g = ctx2d(previewCanvas)
    g.clearRect(0, 0, POSTCARD_W, POSTCARD_H)
    g.drawImage(postcard, 0, 0)
    const sg = ctx2d(shotCanvas)
    sg.clearRect(0, 0, shotCanvas.width, shotCanvas.height)
    sg.drawImage(postcard, 0, 0, shotCanvas.width, shotCanvas.height)
  }

  function setTab(id: TabId): void {
    tab = id
    for (const [key, b] of tabBtns) b.setAttribute('aria-selected', key === id ? 'true' : 'false')
    skinPanel.hidden = id !== 'skins'
    photoPanel.hidden = id !== 'photo'
    fortunePanel.hidden = id !== 'fortune'
    footHint.textContent = HINTS[id]
    if (id === 'photo') {
      renderFrames()
      renderData()
      const night = nightOverride ?? summary?.nightMode ?? false
      moodDay.setAttribute('aria-pressed', night ? 'false' : 'true')
      moodNight.setAttribute('aria-pressed', night ? 'true' : 'false')
      compose()
    }
    if (id === 'skins') renderSkins()
    if (id === 'fortune') renderCharms()
  }

  function pickFrame(id: FrameId): void {
    if (!meta.ownedFrames.includes(id) && balance < FRAME_UNLOCK_COST) {
      note(`券不足：解锁${FRAME_INFO[id].name}需 ${FRAME_UNLOCK_COST} 券`)
      return
    }
    frame = id
    cb.onSelectFrame(id)
    renderFrames()
    compose()
    note(`画框已换 · ${FRAME_INFO[id].name}`)
  }

  function setNight(night: boolean): void {
    nightOverride = night
    moodDay.setAttribute('aria-pressed', night ? 'false' : 'true')
    moodNight.setAttribute('aria-pressed', night ? 'true' : 'false')
    compose()
  }

  function drawCharm(): void {
    if (balance < CHARM_DRAW_COST) {
      note(`券不足：求签需 ${CHARM_DRAW_COST} 券`)
      return
    }
    const r = cb.onDrawCharm()
    if (!r.ok || !r.charm) {
      resultTitle.textContent = '签筒未开'
      resultDesc.textContent = `券不足或请求未入账：求签需 ${CHARM_DRAW_COST} 券，余额以服务端钱包为准。`
      return
    }
    const info = CHARM_INFO[r.charm]
    result.dataset.new = '1'
    later(() => delete result.dataset.new, 460)
    resultTitle.textContent = r.isNew ? `新得 · ${info.name}` : `再抽 · ${info.name}`
    const bits: string[] = []
    if (r.isNew) bits.push('已入挂件册')
    if (num(r.refund) > 0) bits.push(`全集齐回礼 +${Math.round(num(r.refund))} 券`)
    if (r.completeSet) bits.push('四福齐 · 御风圆满')
    if (!r.isNew && bits.length === 0) bits.push('重复挂件，下次保底更近一步')
    resultDesc.textContent = bits.join(' · ')
    const card = charmCards.get(r.charm)
    if (card && r.isNew) {
      card.dataset.new = '1'
      later(() => delete card.dataset.new, 460)
    }
    renderCharms()
  }

  function showModal(next: TabId = 'skins', nextSummary?: RideSummary | null): void {
    if (disposed) return
    if (nextSummary !== undefined) summary = nextSummary
    if (!isOpen) lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    isOpen = true
    shot.hidden = true
    modal.hidden = false
    document.body.dataset.mldSwingModal = '1'
    setTab(next)
    renderWallets()
    renderData()
    tabBtns.get(next)?.focus()
  }

  function hideModal(): void {
    if (!isOpen) return
    isOpen = false
    modal.hidden = true
    delete document.body.dataset.mldSwingModal
    if (lastFocus?.isConnected) lastFocus.focus()
    lastFocus = null
    cb.onClose?.()
  }

  function captureNow(nextSummary?: RideSummary | null): boolean {
    if (disposed) return false
    if (nextSummary !== undefined) summary = nextSummary
    try {
      compose(true)
      if (!postcard) return false
      shot.hidden = false
      later(() => {
        shot.hidden = true
      }, 4200)
      return true
    } catch {
      return false
    }
  }

  function flashShutter(): void {
    if (disposed) return
    flash.hidden = false
    flash.style.animation = 'none'
    void flash.offsetWidth
    flash.style.animation = ''
    later(() => {
      flash.hidden = true
    }, 360)
  }

  const offKeys = claimKeys('china.swing', { tier: 'panel', active: () => isOpen, close: () => hideModal() })

  function setRideHud(s: {
    riding: boolean
    score: number
    combo: number
    charge01: number
    fever01: number
    feverActive: boolean
    speedDeg: number
    banner?: string | null
    balance: number
    act?: number
  }): void {
    if (disposed) return
    hud.hidden = !s.riding
    acts.hidden = !s.riding
    if (s.riding) document.body.dataset.mldSwingRiding = '1'
    else delete document.body.dataset.mldSwingRiding
    if (!s.riding) {
      shot.hidden = true
      lastHud = ''
      laneH = 0
      return
    }
    const nextBalance = Math.max(0, num(s.balance))
    if (nextBalance !== balance) {
      balance = nextBalance
      renderWallets()
    }
    const score = String(Math.max(0, Math.round(num(s.score))))
    const combo = Math.max(0, Math.round(num(s.combo)))
    const deg = `${Math.max(0, num(s.speedDeg)).toFixed(0)}°`
    const key = `${score}|${combo}|${deg}|${s.banner ?? ''}|${s.feverActive ? 1 : 0}`
    if (key !== lastHud) {
      lastHud = key
      hudScore.textContent = score
      hudCombo.hidden = combo < 2
      comboNum.textContent = `×${combo}`
      hudDeg.textContent = deg
      const text = s.banner ?? ''
      banner.hidden = text.length === 0
      if (text) banner.textContent = text
      hud.dataset.fever = s.feverActive ? '1' : '0'
    }
    chargeFill.style.transform = `scaleX(${c01(s.charge01).toFixed(3)})`
    feverFill.style.transform = `scaleX(${c01(s.fever01).toFixed(3)})`
    feverFill.style.opacity = c01(s.fever01) > 0.01 ? '1' : '0'
    const act = Math.round(num(s.act, -1))
    if (act !== lastAct) {
      lastAct = act
      actCells.forEach((c, i) => (c.dataset.s = act < 0 ? '' : i < act ? 'done' : i === act ? 'now' : ''))
    }
  }

  function setLanes(lane: SwingLane, notes: readonly SwingLaneNote[]): void {
    if (disposed || hud.hidden) return
    if (!laneH) laneH = lanes.clientHeight
    const lineY = Math.max(0, laneH - 9)
    if (lane !== laneNow) {
      laneNow = lane
      laneYou.style.left = `calc(4px + ${((lane + 1) * 100) / 3}%)`
    }
    let k = 0
    for (const n of notes) {
      if (k >= LANE_DOTS) break
      if (!(n.dt <= LANE_AHEAD_S)) continue
      const d = laneDots[k]!
      if (dotLane[k] !== n.lane) {
        dotLane[k] = n.lane
        d.style.left = `${16.67 + (n.lane + 1) * 33.33}%`
      }
      if (dotKind[k] !== n.kind) {
        dotKind[k] = n.kind
        d.dataset.k = n.kind
      }
      d.style.transform = `translate3d(0, ${((1 - Math.max(-0.2, n.dt) / LANE_AHEAD_S) * lineY).toFixed(1)}px, 0)`
      d.hidden = false
      k++
    }
    for (; k < LANE_DOTS; k++) laneDots[k]!.hidden = true
  }

  function judge(kind: 'perfect' | 'good' | 'miss'): void {
    if (disposed || hud.hidden) return
    laneJudge.textContent = JUDGE_TEXT[kind]
    laneJudge.dataset.k = kind
    laneJudge.dataset.on = '0'
    void laneJudge.offsetWidth
    laneJudge.dataset.on = '1'
  }

  renderWallets()
  renderSkins()
  renderCharms()
  renderData()
  renderFrames()
  setTab('skins')

  return {
    get open() {
      return isOpen
    },
    showModal,
    hideModal,
    syncProfile(nextMeta, nextBalance, nextRank, nextEffective) {
      if (disposed) return
      meta = nextMeta ?? BLANK_META
      balance = Math.max(0, num(nextBalance))
      rankName = nextRank || '乘风客'
      effective = SKIN_IDS.includes(nextEffective) ? nextEffective : 'standard'
      if (meta.ownedFrames.includes(meta.selectedFrame)) frame = meta.selectedFrame
      renderWallets()
      renderSkins()
      renderCharms()
      renderData()
      renderFrames()
      if (isOpen && tab === 'photo') compose()
    },
    setRideHud,
    setLanes,
    judge,
    captureNow,
    flashShutter,
    dispose() {
      if (disposed) return
      disposed = true
      for (const id of timers) window.clearTimeout(id)
      timers.clear()
      offKeys()
      delete document.body.dataset.mldSwingModal
      delete document.body.dataset.mldSwingRiding
      for (const node of [hud, acts, shot, flash, modal]) node.remove()
      if (ownStyle) style?.remove()
      postcard = null
      lastSnap = null
      clearLastPostcard()
      summary = null
    },
  }
}
