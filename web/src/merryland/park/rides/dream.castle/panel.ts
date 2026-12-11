/**
 * 笑满天 · 梦幻城堡 CastlePanel（L2 · DOM）：复古皇家珐琅 HUD + 单屏三切页典藏卡。
 *
 * - 浮签：非游览且靠近城堡时，左上安全位一块小珐琅牌「星辉礼遇 · 余 N 券」，点击开典藏卡。
 * - 游览 HUD：左上小匾（幕名 / 分数 / 连击 / 评级提示）+ 底部 240px 星轨节拍签
 *   （34px 鎏金星印靶圆可点共鸣，最多 5 枚滑点每帧只写 transform，命中轻闪「完美 / 佳拍」）。
 * - 典藏卡：680px 单屏居中、绝不长页滚动；「星辉礼遇 / 十二星辰 / 典藏明信片」三 Tab；
 *   瓷白内页 + 深靛蓝页头 + 黄铜铆钉，夜底遮罩，Esc / 点遮罩关闭。
 * - 样式 100% 用笑满天 V2-C 珐琅灯牌令牌（--mld-*），零 backdrop-filter、零 Emoji，
 *   12 枚徽章与全部小图标为原创 24×24 内联 SVG 线描纹章。
 * - 触屏：节拍签底边跟宿主让位线 --mld-touch-bottom（TOUCHLAY-PLAN），可点区 ≥ 42px。
 * - 严格脏检查：文本 / 余额 / 选态缓存串，帧内无变化 0 DOM 写；Node 环境空实现。
 */
import { CASTLE_THEMES, CUE_WINDOW, EMBLEM_MILESTONES, PASS_TIERS, STAR_EMBLEMS } from './contract.ts'
import type { EmblemId, PassTierId, ThemeId } from './contract.ts'
import { claimKeys } from '../../../keys.ts'

export type PanelTab = 'pass' | 'emblems' | 'postcard'

export interface PanelTourState {
  readonly active: boolean
  readonly actName: string
  readonly passTier: PassTierId
  readonly score: number
  readonly combo: number
  readonly gradeHint: string
  readonly lastJudge: { readonly grade: 'perfect' | 'good' | 'miss'; readonly seq: number } | null
  readonly upcomingCues: readonly { readonly id: number; readonly dt: number; readonly climax: boolean }[]
}

export interface PanelOverview {
  readonly nearCastle: boolean
  readonly balance: number
  readonly activePass: PassTierId
  readonly activeTheme: ThemeId
  readonly sovereignUnlocked: boolean
  readonly emblems: readonly EmblemId[]
  readonly visits: number
  readonly bestGrade: 'B' | 'A' | 'S' | 'SS' | 'SSS' | null
  readonly bestScore: number
  readonly customWish: string
  readonly lastSummary: {
    readonly serial: string
    readonly grade: 'B' | 'A' | 'S' | 'SS' | 'SSS'
    readonly score: number
    readonly maxCombo: number
    readonly reward: number
    readonly passTier: PassTierId
  } | null
}

export interface PanelCallbacks {
  readonly onSelectPass: (tier: PassTierId) => void
  readonly onSelectTheme: (theme: ThemeId) => void
  readonly onDemoVault: () => void
  readonly onFireworkPreview: () => void
  readonly onTapCue: () => void
  readonly onCapturePostcard: (wish: string) => { dataUrl: string | null; serial: string }
  readonly onDownloadPostcard: (dataUrl: string, serial: string) => void
}

export interface CastlePanel {
  readonly modalOpen: boolean
  openModal(tab?: PanelTab): void
  closeModal(): void
  update(overview: PanelOverview, tour: PanelTourState): void
  dispose(): void
}

/* ---------- 原创 24×24 线描纹章（1.6 圆头描边，同一笔法；绝无 Emoji） ---------- */

const ICON_PATHS = {
  star: '<path d="M12 3.4l2.4 5 5.5.7-4 3.8 1 5.5-4.9-2.7-4.9 2.7 1-5.5-4-3.8 5.5-.7z"/><circle cx="12" cy="10.8" r="0.9" fill="currentColor" stroke="none"/>',
  fountain:
    '<path d="M5 15.6h14"/><path d="M6.4 15.6c.5 2.3 2.7 3.8 5.6 3.8s5.1-1.5 5.6-3.8"/><path d="M12 15.6V9.2"/><path d="M12 9.2c-3.1-.2-4.7-2-4.9-4.6"/><path d="M12 9.2c3.1-.2 4.7-2 4.9-4.6"/><path d="M12 9.2V4.4"/><circle cx="6.6" cy="7.4" r="0.8" fill="currentColor" stroke="none"/><circle cx="17.4" cy="7.4" r="0.8" fill="currentColor" stroke="none"/>',
  book: '<path d="M12 6.6C10.3 5.2 8 4.5 4.6 4.5v13c3.4 0 5.7.7 7.4 2.1 1.7-1.4 4-2.1 7.4-2.1v-13C16 4.5 13.7 5.2 12 6.6z"/><path d="M12 6.6v13"/><path d="M7 8.7c1.3.1 2.4.4 3.2.8M7 11.7c1.3.1 2.4.4 3.2.8M13.8 9.5c.8-.4 1.9-.7 3.2-.8M13.8 12.5c.8-.4 1.9-.7 3.2-.8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7"/>',
  moon: '<path d="M19.6 14.2A8.3 8.3 0 1 1 9.8 4.4a6.6 6.6 0 0 0 9.8 9.8z"/><path d="M16.6 4.4v3M15.1 5.9h3"/>',
  harp: '<path d="M6.2 3.8v16"/><path d="M6.2 3.8c7 .7 11.3 5.6 11.9 15.4"/><path d="M6.2 19.8h11.9"/><path d="M9.4 5.2v14.6M12.4 7v12.8M15.4 10.4v9.4"/>',
  wreath:
    '<path d="M8.2 4.4C5.4 6.6 4.2 9.6 4.8 12.9c.5 2.9 2.3 5.2 5 6.4"/><path d="M15.8 4.4c2.8 2.2 4 5.2 3.4 8.5-.5 2.9-2.3 5.2-5 6.4"/><path d="M5.2 8.6c-1.5-.1-2.5-.9-3-2.3 1.5-.3 2.6.5 3 2.3z"/><path d="M4.7 12.8c-1.5.2-2.6-.4-3.3-1.7 1.4-.6 2.6 0 3.3 1.7z"/><path d="M6.5 16.7c-1.4.5-2.6.1-3.5-1 1.2-.9 2.5-.6 3.5 1z"/><path d="M18.8 8.6c1.5-.1 2.5-.9 3-2.3-1.5-.3-2.6.5-3 2.3z"/><path d="M19.3 12.8c1.5.2 2.6-.4 3.3-1.7-1.4-.6-2.6 0-3.3 1.7z"/><path d="M17.5 16.7c1.4.5 2.6.1 3.5-1-1.2-.9-2.5-.6-3.5 1z"/><path d="M12 8.2v5M9.5 10.7h5"/><path d="M9.8 19.3l2.2 1.4 2.2-1.4"/>',
  diamond:
    '<path d="M7.2 4.6h9.6l4 5-8.8 10.2L3.2 9.6z"/><path d="M3.2 9.6h17.6"/><path d="M8 9.6l4 10.2 4-10.2"/><path d="M7.2 4.6L8 9.6M16.8 4.6L16 9.6"/><path d="M8 9.6l4-5 4 5"/>',
  scepter:
    '<path d="M12 21V9.6"/><path d="M12 2.8l1.1 2.3 2.5.4-1.8 1.8.4 2.5-2.2-1.2-2.2 1.2.4-2.5-1.8-1.8 2.5-.4z"/><path d="M9.9 11.4h4.2"/><path d="M10.5 14h3"/><path d="M9.4 21h5.2"/>',
  crown:
    '<path d="M5.2 16.6L3.6 7.8l4.7 3.5L12 5l3.7 6.3 4.7-3.5-1.6 8.8z"/><path d="M5.2 16.6v2.8h13.6v-2.8"/><circle cx="3.6" cy="6.4" r="0.9"/><circle cx="12" cy="3.6" r="0.9"/><circle cx="20.4" cy="6.4" r="0.9"/><circle cx="12" cy="13.4" r="1" fill="currentColor" stroke="none"/>',
  frame:
    '<rect x="4" y="5" width="16" height="14" rx="1.2"/><rect x="7" y="8" width="10" height="8"/><path d="M7.6 14.8l2.5-2.9 1.9 2.1 1.5-1.7 2.9 3.3"/><circle cx="14.7" cy="10.2" r="0.9"/>',
  hourglass:
    '<path d="M6.4 3.4h11.2M6.4 20.6h11.2"/><path d="M8 3.4v2.6c0 2.5 4 4 4 6s-4 3.5-4 6v2.6"/><path d="M16 3.4v2.6c0 2.5-4 4-4 6s4 3.5 4 6v2.6"/><path d="M9.8 18.4c.7-1.1 1.4-1.7 2.2-1.7s1.5.6 2.2 1.7"/><path d="M12 11.4v2.2"/>',
  castle:
    '<path d="M3.6 20.6h16.8"/><path d="M8.6 20.6V9.8L12 6.6l3.4 3.2v10.8"/><path d="M4.8 20.6V10.4h1.2v1.2h1.2v-1.2h1.4v10.2"/><path d="M19.2 20.6V10.4H18v1.2h-1.2v-1.2h-1.4v10.2"/><path d="M12 6.6V3.2l2.1.8-2.1.8"/><path d="M10.8 20.6v-2.9a1.2 1.2 0 0 1 2.4 0v2.9"/><circle cx="12" cy="11.6" r="0.9"/>',
  lock: '<rect x="6.4" y="10.8" width="11.2" height="8.6" rx="1.6"/><path d="M8.8 10.8V8.2a3.2 3.2 0 0 1 6.4 0v2.6"/><circle cx="12" cy="14.6" r="1"/><path d="M12 15.6v1.6"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  ticket:
    '<path d="M4 7.6h16v3a1.4 1.4 0 0 0 0 2.8v3H4v-3a1.4 1.4 0 0 0 0-2.8z"/><path d="M14.6 7.6v8.8" stroke-dasharray="2 2.2"/>',
  camera:
    '<rect x="3.6" y="7.4" width="16.8" height="12" rx="2"/><path d="M8.8 7.4l1.3-2.2h3.8l1.3 2.2"/><circle cx="12" cy="13.4" r="3.4"/><circle cx="17.6" cy="10.2" r="0.8" fill="currentColor" stroke="none"/>',
  download: '<path d="M12 4v10.2M7.8 10.6l4.2 4.2 4.2-4.2"/><path d="M5 19.6h14"/>',
  burst:
    '<circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/><path d="M12 8.6V4.2M12 15.4v4.4M8.6 12H4.2M15.4 12h4.4M9.6 9.6L6.5 6.5M14.4 14.4l3.1 3.1M14.4 9.6l3.1-3.1M9.6 14.4l-3.1 3.1"/>',
  check: '<path d="M5 12.6l4.4 4.4L19 7.4"/>',
} as const

type IconName = keyof typeof ICON_PATHS

function icon(name: IconName, size = 24): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`
}

/* ---------- 常量 ---------- */

const STYLE_ID = 'mld-dc-style'
const TRACK_W = 240
const HIT_C = 22
const RAIL_PAD_R = 10
const SPAN = TRACK_W - HIT_C - RAIL_PAD_R
const DOTS = 5
const AHEAD = CUE_WINDOW.aheadS

const TIER_ICON: Readonly<Record<PassTierId, IconName>> = { standard: 'star', royal: 'scepter', sovereign: 'crown' }
const TIER_PITCH: Readonly<Record<PassTierId, string>> = {
  standard: '全套奇观 · 星轨共鸣',
  royal: '2× 倍率 · SSS 返 9 券',
  sovereign: '18 发皇冠烟花 · 稀世主题',
}
const TAB_LABEL: readonly { readonly id: PanelTab; readonly name: string }[] = [
  { id: 'pass', name: '星辉礼遇' },
  { id: 'emblems', name: '十二星辰' },
  { id: 'postcard', name: '典藏明信片' },
]
const EMPTY_OVERVIEW: PanelOverview = {
  nearCastle: false,
  balance: 0,
  activePass: 'standard',
  activeTheme: 'champagne',
  sovereignUnlocked: false,
  emblems: [],
  visits: 0,
  bestGrade: null,
  bestScore: 0,
  customWish: '',
  lastSummary: null,
}

const hexCss = (h: number) => `#${h.toString(16).padStart(6, '0')}`

/* ---------- 单段样式：只吃 --mld-* 珐琅灯牌令牌 ---------- */

const CSS = `
.mld-dc-chip[hidden], .mld-dc-hud[hidden], .mld-dc-track[hidden], .mld-dc-mask [hidden] { display: none !important; }
.mld-dc-chip {
  position: absolute;
  right: calc(16px + env(safe-area-inset-right));
  top: calc(92px + env(safe-area-inset-top));
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px 9px 12px;
  border: 0;
  border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  font: 600 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  cursor: pointer;
  pointer-events: auto;
  user-select: none;
  animation: mld-dc-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-dc-chip svg { color: var(--mld-bulb); flex: none; }
.mld-dc-chip b {
  font: 700 var(--mld-fs-sm) / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-bulb);
  letter-spacing: 0.02em;
}
.mld-dc-chip:active { transform: translateY(1px); }
.mld-dc-hud {
  position: absolute;
  left: calc(14px + env(safe-area-inset-left));
  top: calc(88px + env(safe-area-inset-top));
  width: 206px;
  box-sizing: border-box;
  padding: 8px 12px 9px 10px;
  border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  pointer-events: none;
  user-select: none;
  animation: mld-dc-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-dc-hud__head { display: flex; align-items: center; gap: 7px; }
.mld-dc-hud__head svg { color: var(--mld-bulb); flex: none; }
.mld-dc-hud__act {
  font: 700 var(--mld-fs-sm) / 1.2 var(--mld-disp);
  letter-spacing: 0.06em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mld-dc-hud__row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1.5px dashed var(--mld-line-strong);
}
.mld-dc-hud__score {
  font: 700 22px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-bulb);
}
.mld-dc-hud__combo {
  margin-left: auto;
  font: 600 var(--mld-fs-xs) / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-on-plate-2);
  white-space: nowrap;
}
.mld-dc-hud__combo[data-hot="1"] { color: var(--mld-red-lt); }
.mld-dc-hud__hint {
  margin-top: 5px;
  font: 500 11px / 1.3 var(--mld-font);
  color: var(--mld-on-plate-3);
  letter-spacing: 0.04em;
}
.mld-dc-hud__hint:empty { display: none; }
.mld-dc-track {
  --dc-hit-c: ${HIT_C}px;
  position: absolute;
  left: 50%;
  bottom: calc(92px + env(safe-area-inset-bottom));
  width: ${TRACK_W}px;
  height: 44px;
  border-radius: var(--mld-r);
  background: var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  transform: translateX(-50%);
  pointer-events: none;
  user-select: none;
  animation: mld-dc-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-dc-track__hit {
  position: absolute;
  left: 5px;
  top: 5px;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  box-sizing: border-box;
  padding: 0;
  border: 2px solid var(--mld-brass);
  border-radius: 50%;
  background: var(--mld-fill);
  color: var(--mld-bulb);
  cursor: pointer;
  pointer-events: auto;
}
.mld-dc-track__hit:active { transform: scale(var(--mld-press-deep)); }
.mld-dc-track__hit[data-grade="perfect"] {
  background: var(--mld-bulb);
  border-color: var(--mld-bulb);
  color: var(--mld-navy);
  animation: mld-dc-hit 300ms var(--mld-ease) both;
}
.mld-dc-track__hit[data-grade="good"] {
  background: var(--mld-cream);
  border-color: var(--mld-cream);
  color: var(--mld-navy);
  animation: mld-dc-hit 300ms var(--mld-ease) both;
}
.mld-dc-track__hit[data-grade="miss"] { border-color: var(--mld-on-plate-3); color: var(--mld-on-plate-3); }
.mld-dc-track__rail {
  position: absolute;
  left: var(--dc-hit-c);
  right: ${RAIL_PAD_R}px;
  top: 0;
  bottom: 0;
  overflow: hidden;
}
.mld-dc-track__dot {
  position: absolute;
  left: 0;
  top: 50%;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border-radius: 50%;
  background: var(--mld-on-plate);
  will-change: transform;
}
.mld-dc-track__dot[data-big="1"] {
  width: 14px;
  height: 14px;
  margin: -7px 0 0 -7px;
  background: var(--mld-bulb);
  box-shadow: 0 0 0 2px var(--mld-brass);
}
.mld-dc-track__judge {
  position: absolute;
  right: 4px;
  top: -24px;
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track-title);
  color: var(--mld-bulb);
  text-shadow: 0 2px 0 var(--mld-navy-d);
  opacity: 0;
}
.mld-dc-track__judge[data-grade="good"] { color: var(--mld-cream); }
.mld-dc-track__judge[data-grade="miss"] { color: var(--mld-on-plate-3); }
.mld-dc-track__judge.is-on { animation: mld-dc-judge 640ms var(--mld-ease) both; }
.mld-ui[data-touch="1"] .mld-dc-track {
  --dc-hit-c: 26px;
  height: 52px;
  bottom: calc(var(--mld-touch-bottom, 154px) + 14px);
}
.mld-ui[data-touch="1"] .mld-dc-track__hit { width: 42px; height: 42px; }
.mld-ui[data-touch="1"] .mld-dc-chip { min-height: 42px; box-sizing: border-box; }
.mld-dc-mask {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px 12px;
  box-sizing: border-box;
  background: var(--mld-scrim);
  pointer-events: auto;
  animation: mld-dc-fade var(--mld-fast) var(--mld-ease) both;
}
.mld-dc-card {
  display: flex;
  flex-direction: column;
  width: min(680px, 100%);
  max-height: calc(100dvh - 36px);
  border-radius: var(--mld-r-paper);
  background: var(--mld-cream);
  color: var(--mld-navy);
  box-shadow: var(--mld-shadow-lift);
  overflow: hidden;
  font-family: var(--mld-font);
  animation: mld-dc-pop var(--mld-slow) var(--mld-ease) both;
}
.mld-dc-head {
  flex: none;
  padding: 12px 14px 0;
  background: var(--mld-rivets), var(--mld-navy);
  color: var(--mld-cream);
}
.mld-dc-head__row { display: flex; align-items: center; gap: 10px; padding: 0 6px; }
.mld-dc-head__row > svg { color: var(--mld-bulb); flex: none; }
.mld-dc-head__title {
  font: 700 var(--mld-fs-md) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  white-space: nowrap;
}
.mld-dc-head__sub {
  font: 500 var(--mld-fs-xs) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  color: var(--mld-on-plate-3);
  white-space: nowrap;
}
.mld-dc-head__bal {
  margin-left: auto;
  font: 700 var(--mld-fs-sm) / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-bulb);
  white-space: nowrap;
}
.mld-dc-head__close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mld-on-plate-2);
  cursor: pointer;
}
.mld-dc-head__close:hover { color: var(--mld-cream); background: var(--mld-fill); }
.mld-dc-tabs { display: flex; gap: 4px; margin-top: 10px; padding: 0 6px; }
.mld-dc-tab {
  flex: 1;
  height: 36px;
  border: 0;
  border-radius: 8px 8px 0 0;
  background: transparent;
  color: var(--mld-on-plate-2);
  font: 600 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  cursor: pointer;
  white-space: nowrap;
}
.mld-dc-tab:hover { color: var(--mld-cream); }
.mld-dc-tab[data-on="1"] { background: var(--mld-cream); color: var(--mld-navy); font-weight: 700; }
.mld-dc-body { flex: 1; min-height: 0; padding: 14px 16px 16px; overflow: hidden; }
.mld-dc-tiers { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.mld-dc-tier {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 8px 10px;
  border: 1.5px solid var(--mld-cream-line-strong);
  border-radius: var(--mld-r-sm);
  background: var(--mld-cream-hi);
  color: var(--mld-navy);
  font-family: var(--mld-font);
  cursor: pointer;
  transition: border-color var(--mld-fast) var(--mld-ease), box-shadow var(--mld-fast) var(--mld-ease);
}
.mld-dc-tier svg { color: var(--mld-brass); }
.mld-dc-tier[data-on="1"] {
  border-color: var(--mld-brass);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass), 0 2px 0 var(--mld-cream-2);
}
.mld-dc-tier[data-on="1"] svg { color: var(--mld-mustard); }
.mld-dc-tier__name { font: 700 13px / 1.2 var(--mld-disp); letter-spacing: 0.05em; }
.mld-dc-tier__price {
  padding: 3px 9px;
  border-radius: 4px;
  background: var(--mld-red-wash);
  color: var(--mld-red-d);
  font: 700 12px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
}
.mld-dc-tier__pitch {
  font: 500 11px / 1.45 var(--mld-font);
  color: var(--mld-navy-soft);
  text-align: center;
}
.mld-dc-stats {
  margin-top: 10px;
  font: 500 11px / 1.5 var(--mld-font);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  color: var(--mld-navy-soft);
  text-align: center;
}
.mld-dc-themes { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
.mld-dc-themes__label {
  flex: none;
  font: 600 12px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  color: var(--mld-navy-soft);
}
.mld-dc-theme {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 4px;
  border: 1.5px solid var(--mld-cream-line-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--mld-navy);
  font: 600 12px / 1 var(--mld-disp);
  letter-spacing: 0.04em;
  cursor: pointer;
  white-space: nowrap;
}
.mld-dc-theme i {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px rgba(28, 43, 85, 0.28);
}
.mld-dc-theme[data-on="1"] { border-color: var(--mld-navy); background: var(--mld-navy); color: var(--mld-bulb); }
.mld-dc-theme[data-lock="1"] { opacity: 0.55; cursor: not-allowed; }
.mld-dc-theme svg { flex: none; }
.mld-dc-actions { display: flex; justify-content: center; gap: 10px; margin-top: 12px; }
.mld-dc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 38px;
  padding: 0 16px;
  border: 1.5px solid var(--mld-navy);
  border-radius: 8px;
  background: transparent;
  color: var(--mld-navy);
  font: 700 13px / 1 var(--mld-disp);
  letter-spacing: 0.08em;
  cursor: pointer;
  white-space: nowrap;
}
.mld-dc-btn:active { transform: translateY(1px); }
.mld-dc-btn:disabled { opacity: 0.45; cursor: default; transform: none; }
.mld-dc-btn--red {
  border-color: var(--mld-red-d);
  background: var(--mld-red);
  color: var(--mld-cream-hi);
  box-shadow: 0 2px 0 var(--mld-red-d);
}
.mld-dc-btn--red:hover { background: var(--mld-red-hi); }
.mld-dc-miles { display: flex; align-items: stretch; gap: 8px; }
.mld-dc-count {
  flex: none;
  display: flex;
  align-items: center;
  font: 700 13px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-navy);
  white-space: nowrap;
}
.mld-dc-mile {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 6px;
  border: 1.5px dashed var(--mld-cream-line-strong);
  border-radius: 6px;
  font: 600 11px / 1.2 var(--mld-font);
  color: var(--mld-navy-soft);
  white-space: nowrap;
}
.mld-dc-mile b { font-family: var(--mld-num); font-variant-numeric: tabular-nums; }
.mld-dc-mile svg { flex: none; }
.mld-dc-mile[data-done="1"] {
  border-style: solid;
  border-color: var(--mld-brass);
  background: var(--mld-bulb);
  color: var(--mld-navy);
}
.mld-dc-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 10px; }
.mld-dc-emb {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 9px 4px 8px;
  border: 1.5px solid var(--mld-cream-line);
  border-radius: 8px;
  color: var(--mld-navy-soft);
  opacity: 0.62;
}
.mld-dc-emb span {
  font: 600 11px / 1 var(--mld-disp);
  letter-spacing: 0.03em;
  white-space: nowrap;
}
.mld-dc-emb[data-on="1"] {
  border-color: var(--mld-navy);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-drop);
  color: var(--mld-bulb);
  opacity: 1;
}
.mld-dc-emb[data-on="1"] span { color: var(--mld-cream); }
.mld-dc-emb[data-on="1"][data-r="legend"] { border-color: var(--mld-brass); }
.mld-dc-post { display: flex; gap: 14px; align-items: stretch; }
.mld-dc-post__view { flex: 1.5; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.mld-dc-post__frame {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  max-height: calc(100dvh - 250px);
  border: 1.5px solid var(--mld-cream-line-strong);
  border-radius: 6px;
  background: var(--mld-cream-3);
  overflow: hidden;
}
.mld-dc-post__img { display: block; width: 100%; height: 100%; object-fit: contain; }
.mld-dc-post__ph {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--mld-navy-soft);
  font: 500 12px / 1 var(--mld-font);
  letter-spacing: 0.06em;
}
.mld-dc-post__serial {
  font: 600 11px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.1em;
  color: var(--mld-navy-soft);
}
.mld-dc-post__side {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
}
.mld-dc-post__label {
  font: 600 12px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  color: var(--mld-navy-soft);
}
.mld-dc-post__input {
  width: 100%;
  height: 38px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1.5px solid var(--mld-cream-line-strong);
  border-radius: 8px;
  background: var(--mld-cream-hi);
  color: var(--mld-navy);
  font: 500 13px / 1 var(--mld-font);
}
.mld-dc-post__input:focus { outline: 2px solid var(--mld-brass); outline-offset: 1px; border-color: var(--mld-navy); }
.mld-dc-post__side .mld-dc-btn { width: 100%; box-sizing: border-box; }
.mld-ui[data-touch="1"] .mld-dc-tab { min-height: 42px; }
.mld-ui[data-touch="1"] .mld-dc-head__close { width: 42px; height: 42px; }
.mld-ui[data-touch="1"] .mld-dc-btn,
.mld-ui[data-touch="1"] .mld-dc-theme,
.mld-ui[data-touch="1"] .mld-dc-post__input { min-height: 42px; }
@media (max-width: 620px) {
  .mld-dc-post { flex-direction: column; gap: 10px; }
  .mld-dc-post__frame { aspect-ratio: auto; height: min(34dvh, 300px); max-height: none; }
  .mld-dc-post__side { gap: 8px; }
}
@media (max-width: 480px) {
  .mld-dc-head__sub { display: none; }
  .mld-dc-body { padding: 12px 12px 14px; }
  .mld-dc-tiers { gap: 7px; }
  .mld-dc-tier { padding: 10px 5px 8px; }
  .mld-dc-tier__name { font-size: 12px; }
  .mld-dc-themes__label { display: none; }
  .mld-dc-grid { gap: 6px; }
  .mld-dc-mile { font-size: 10px; padding: 6px 3px; }
}
@media (max-height: 560px) {
  .mld-dc-head { padding-top: 8px; }
  .mld-dc-tabs { margin-top: 6px; }
  .mld-dc-tab { height: 30px; }
  .mld-dc-body { padding: 10px 14px 12px; }
  .mld-dc-tier { padding: 7px 6px 6px; gap: 4px; }
  .mld-dc-tier svg { width: 20px; height: 20px; }
  .mld-dc-tier__pitch { font-size: 10px; line-height: 1.3; }
  .mld-dc-stats { margin-top: 6px; }
  .mld-dc-themes { margin-top: 7px; }
  .mld-dc-actions { margin-top: 8px; }
  .mld-dc-btn { height: 32px; }
  .mld-dc-emb { padding: 5px 4px 5px; gap: 3px; }
  .mld-dc-emb svg { width: 20px; height: 20px; }
  .mld-dc-grid { gap: 6px; margin-top: 7px; }
  .mld-dc-mile { padding: 5px 4px; }
  .mld-dc-post__frame { max-height: calc(100dvh - 200px); }
  .mld-dc-post__side { gap: 7px; }
}
@keyframes mld-dc-rise {
  from { opacity: 0; translate: 0 var(--mld-rise); }
  to { opacity: 1; translate: 0 0; }
}
@keyframes mld-dc-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes mld-dc-pop {
  from { opacity: 0; transform: translateY(10px) scale(0.97); }
  to { opacity: 1; transform: none; }
}
@keyframes mld-dc-hit {
  from { transform: scale(1.3); }
  to { transform: scale(1); }
}
@keyframes mld-dc-judge {
  0% { opacity: 0; translate: 0 6px; }
  18% { opacity: 1; translate: 0 0; }
  70% { opacity: 1; }
  100% { opacity: 0; translate: 0 -4px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-dc-chip, .mld-dc-hud, .mld-dc-track, .mld-dc-mask, .mld-dc-card,
  .mld-dc-track__hit[data-grade], .mld-dc-track__judge.is-on { animation: none; }
  .mld-dc-track__judge.is-on { opacity: 1; }
}
`

/* ---------- 实现 ---------- */

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const costOf = (id: PassTierId): number => PASS_TIERS.find((t) => t.id === id)?.cost ?? 0

export function createCastlePanel(cb: PanelCallbacks): CastlePanel {
  if (typeof document === 'undefined') {
    return {
      get modalOpen() {
        return false
      },
      openModal() {},
      closeModal() {},
      update() {},
      dispose() {},
    }
  }

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const mount = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('.mld-ui .mld-park') ?? document.querySelector<HTMLElement>('.mld-ui')

  let disposed = false
  let open = false
  let tab: PanelTab = 'pass'
  let overview: PanelOverview = EMPTY_OVERVIEW

  /* 浮签 */
  const chip = el('button', 'mld-dc-chip')
  chip.type = 'button'
  chip.hidden = true
  chip.setAttribute('aria-label', '打开梦幻城堡星辉礼遇')
  chip.innerHTML = `${icon('star', 18)}<span>星辉礼遇</span><b></b>`
  const chipBal = chip.querySelector('b') as HTMLElement
  chip.addEventListener('click', () => openModal('pass'))

  /* 游览 HUD 小匾 */
  const hud = el('div', 'mld-dc-hud')
  hud.hidden = true
  hud.setAttribute('role', 'status')
  hud.innerHTML =
    `<div class="mld-dc-hud__head">${icon('star', 20)}<b class="mld-dc-hud__act"></b></div>` +
    `<div class="mld-dc-hud__row"><b class="mld-dc-hud__score"></b><span class="mld-dc-hud__combo"></span></div>` +
    `<div class="mld-dc-hud__hint"></div>`
  const hudAct = hud.querySelector('.mld-dc-hud__act') as HTMLElement
  const hudScore = hud.querySelector('.mld-dc-hud__score') as HTMLElement
  const hudCombo = hud.querySelector('.mld-dc-hud__combo') as HTMLElement
  const hudHint = hud.querySelector('.mld-dc-hud__hint') as HTMLElement

  /* 星轨节拍签 */
  const track = el('div', 'mld-dc-track')
  track.hidden = true
  const hit = el('button', 'mld-dc-track__hit')
  hit.type = 'button'
  hit.setAttribute('aria-label', '星轨共鸣')
  hit.innerHTML = icon('star', 20)
  hit.addEventListener('click', () => cb.onTapCue())
  const rail = el('div', 'mld-dc-track__rail')
  rail.setAttribute('aria-hidden', 'true')
  const dots = Array.from({ length: DOTS }, () => {
    const d = el('i', 'mld-dc-track__dot')
    d.style.display = 'none'
    rail.append(d)
    return d
  })
  const judge = el('span', 'mld-dc-track__judge')
  judge.setAttribute('role', 'status')
  track.append(hit, rail, judge)
  const dotTx = new Array<string>(DOTS).fill('')
  const dotBig = new Array<boolean>(DOTS).fill(false)
  const dotOn = new Array<boolean>(DOTS).fill(false)
  let judgeSeq = -1

  /* 典藏卡 */
  const mask = el('div', 'mld-dc-mask')
  const card = el('div', 'mld-dc-card')
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-label', '梦幻城堡典藏')
  mask.append(card)
  mask.addEventListener('click', (e) => {
    if (e.target === mask) closeModal()
  })

  const head = el('div', 'mld-dc-head')
  const headRow = el('div', 'mld-dc-head__row')
  headRow.innerHTML =
    `${icon('castle', 26)}<b class="mld-dc-head__title">梦幻城堡</b><span class="mld-dc-head__sub">星辉典藏</span>` +
    `<span class="mld-dc-head__bal"></span>`
  const headBal = headRow.querySelector('.mld-dc-head__bal') as HTMLElement
  const closeBtn = el('button', 'mld-dc-head__close')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', '关闭')
  closeBtn.innerHTML = icon('close', 18)
  closeBtn.addEventListener('click', () => closeModal())
  headRow.append(closeBtn)
  const tabsRow = el('div', 'mld-dc-tabs')
  tabsRow.setAttribute('role', 'tablist')
  const tabBtns = TAB_LABEL.map((t) => {
    const b = el('button', 'mld-dc-tab', t.name)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.addEventListener('click', () => setTab(t.id))
    tabsRow.append(b)
    return b
  })
  head.append(headRow, tabsRow)
  const body = el('div', 'mld-dc-body')
  card.append(head, body)

  /* Tab 1 · 星辉礼遇 */
  const passPage = el('section', 'mld-dc-page')
  const tiersRow = el('div', 'mld-dc-tiers')
  const tierBtns = PASS_TIERS.map((t) => {
    const b = el('button', 'mld-dc-tier')
    b.type = 'button'
    b.innerHTML =
      `${icon(TIER_ICON[t.id], 26)}<b class="mld-dc-tier__name"></b>` +
      `<span class="mld-dc-tier__price"></span><span class="mld-dc-tier__pitch"></span>`
    ;(b.querySelector('.mld-dc-tier__name') as HTMLElement).textContent = t.name
    ;(b.querySelector('.mld-dc-tier__price') as HTMLElement).textContent = t.cost === 0 ? '免费' : `${t.cost} 券`
    ;(b.querySelector('.mld-dc-tier__pitch') as HTMLElement).textContent = TIER_PITCH[t.id]
    b.addEventListener('click', () => cb.onSelectPass(t.id))
    tiersRow.append(b)
    return b
  })
  const stats = el('p', 'mld-dc-stats')
  const themesRow = el('div', 'mld-dc-themes')
  themesRow.append(el('span', 'mld-dc-themes__label', '光影主题'))
  const themeBtns = CASTLE_THEMES.map((t) => {
    const b = el('button', 'mld-dc-theme')
    b.type = 'button'
    b.innerHTML = `<i style="background:${hexCss(t.primary)}"></i><span></span>${icon('lock', 14)}`
    ;(b.querySelector('span') as HTMLElement).textContent = t.name
    b.title = t.sovereignOnly ? `${t.subtitle} · 城堡之主专属` : t.subtitle
    b.addEventListener('click', () => {
      if (b.dataset.lock !== '1') cb.onSelectTheme(t.id)
    })
    themesRow.append(b)
    return b
  })
  const actions = el('div', 'mld-dc-actions')
  const vaultBtn = el('button', 'mld-dc-btn')
  vaultBtn.type = 'button'
  vaultBtn.innerHTML = `${icon('ticket', 18)}<span>金库补给 +30 券</span>`
  vaultBtn.addEventListener('click', () => cb.onDemoVault())
  const fireBtn = el('button', 'mld-dc-btn mld-dc-btn--red')
  fireBtn.type = 'button'
  fireBtn.innerHTML = `${icon('burst', 18)}<span>绽放皇冠烟花</span>`
  fireBtn.addEventListener('click', () => cb.onFireworkPreview())
  actions.append(vaultBtn, fireBtn)
  passPage.append(tiersRow, stats, themesRow, actions)

  /* Tab 2 · 十二星辰 */
  const embPage = el('section', 'mld-dc-page')
  const miles = el('div', 'mld-dc-miles')
  const countEl = el('span', 'mld-dc-count')
  miles.append(countEl)
  const mileEls = EMBLEM_MILESTONES.map((m) => {
    const d = el('div', 'mld-dc-mile')
    d.innerHTML = `${icon('check', 14)}<span>${m.title} <b>${m.count}</b> 枚</span><b>+${m.reward} 券</b>`
    d.title = `集齐 ${m.count} 枚徽章：${m.title}，奖 ${m.reward} 券`
    miles.append(d)
    return d
  })
  const grid = el('div', 'mld-dc-grid')
  const embEls = STAR_EMBLEMS.map((e) => {
    const d = el('div', 'mld-dc-emb')
    d.innerHTML = `${icon(e.icon, 24)}<span></span>`
    ;(d.querySelector('span') as HTMLElement).textContent = e.name
    d.title = e.hint
    d.dataset.r = e.rarity
    d.setAttribute('aria-label', `${e.name}：${e.hint}`)
    grid.append(d)
    return d
  })
  embPage.append(miles, grid)

  /* Tab 3 · 典藏明信片 */
  const postPage = el('section', 'mld-dc-page')
  const post = el('div', 'mld-dc-post')
  const postView = el('div', 'mld-dc-post__view')
  const frame = el('div', 'mld-dc-post__frame')
  const img = el('img', 'mld-dc-post__img')
  img.alt = '梦幻城堡典藏明信片预览'
  img.hidden = true
  const ph = el('div', 'mld-dc-post__ph')
  ph.innerHTML = `${icon('castle', 32)}<span>正在取景…</span>`
  const phText = ph.querySelector('span') as HTMLElement
  frame.append(img, ph)
  const serialEl = el('span', 'mld-dc-post__serial', 'NO. —')
  postView.append(frame, serialEl)
  const side = el('div', 'mld-dc-post__side')
  const wishLabel = el('label', 'mld-dc-post__label', '星愿寄语 · 24 字内')
  const wishInput = el('input', 'mld-dc-post__input')
  wishInput.type = 'text'
  wishInput.maxLength = 24
  wishInput.placeholder = '写一句今夜星愿…'
  wishInput.id = 'mld-dc-wish'
  wishLabel.htmlFor = wishInput.id
  const reshootBtn = el('button', 'mld-dc-btn')
  reshootBtn.type = 'button'
  reshootBtn.innerHTML = `${icon('camera', 18)}<span>实景重拍</span>`
  const saveBtn = el('button', 'mld-dc-btn mld-dc-btn--red')
  saveBtn.type = 'button'
  saveBtn.innerHTML = `${icon('download', 18)}<span>保存高清明信片</span>`
  saveBtn.disabled = true
  side.append(wishLabel, wishInput, reshootBtn, saveBtn)
  post.append(postView, side)
  postPage.append(post)
  body.append(passPage, embPage, postPage)

  let pcUrl: string | null = null
  let pcSerial = ''
  const capture = () => {
    const res = cb.onCapturePostcard(wishInput.value.trim())
    pcUrl = res.dataUrl
    pcSerial = res.serial
    serialEl.textContent = res.serial || 'NO. —'
    if (res.dataUrl) {
      img.src = res.dataUrl
      img.hidden = false
      ph.hidden = true
      saveBtn.disabled = false
    } else {
      img.hidden = true
      img.removeAttribute('src')
      ph.hidden = false
      phText.textContent = '暂时无法取景'
      saveBtn.disabled = true
    }
  }
  reshootBtn.addEventListener('click', capture)
  wishInput.addEventListener('change', capture)
  saveBtn.addEventListener('click', () => {
    if (pcUrl) cb.onDownloadPostcard(pcUrl, pcSerial)
  })

  /* 脏检查缓存 */
  let chipKey = ''
  let hudKey = ''
  let modalKey = ''
  let trackShown = false

  const renderModal = () => {
    const o = overview
    const key =
      `${tab}|${o.balance}|${o.activePass}|${o.activeTheme}|${o.sovereignUnlocked ? 1 : 0}|` +
      `${o.emblems.join(',')}|${o.visits}|${o.bestGrade ?? ''}|${o.bestScore}|` +
      `${o.lastSummary ? `${o.lastSummary.grade}:${o.lastSummary.reward}` : ''}`
    if (key === modalKey) return
    modalKey = key
    headBal.textContent = `余 ${o.balance} 券`
    tabBtns.forEach((b, i) => {
      const on = TAB_LABEL[i].id === tab
      if (on) b.dataset.on = '1'
      else delete b.dataset.on
      b.setAttribute('aria-selected', on ? 'true' : 'false')
    })
    passPage.hidden = tab !== 'pass'
    embPage.hidden = tab !== 'emblems'
    postPage.hidden = tab !== 'postcard'

    tierBtns.forEach((b, i) => {
      if (PASS_TIERS[i].id === o.activePass) b.dataset.on = '1'
      else delete b.dataset.on
    })
    let stat = `已巡游 ${o.visits} 次`
    if (o.bestGrade) stat += ` · 最佳 ${o.bestGrade} ${o.bestScore.toLocaleString('en-US')} 分`
    if (o.lastSummary) stat += ` · 上局 ${o.lastSummary.grade} +${o.lastSummary.reward} 券`
    stats.textContent = stat
    themeBtns.forEach((b, i) => {
      const t = CASTLE_THEMES[i]
      const locked = t.sovereignOnly && !o.sovereignUnlocked
      if (t.id === o.activeTheme) b.dataset.on = '1'
      else delete b.dataset.on
      if (locked) b.dataset.lock = '1'
      else delete b.dataset.lock
      b.disabled = locked
      const lockSvg = b.querySelector('svg') as SVGElement
      lockSvg.style.display = locked ? '' : 'none'
    })
    vaultBtn.hidden = !(o.balance < 5 || o.balance < costOf(o.activePass))
    fireBtn.hidden = !o.sovereignUnlocked
    actions.hidden = vaultBtn.hidden && fireBtn.hidden

    countEl.textContent = `已集 ${o.emblems.length} / 12`
    mileEls.forEach((d, i) => {
      if (o.emblems.length >= EMBLEM_MILESTONES[i].count) d.dataset.done = '1'
      else delete d.dataset.done
    })
    const owned = new Set(o.emblems)
    embEls.forEach((d, i) => {
      if (owned.has(STAR_EMBLEMS[i].id)) d.dataset.on = '1'
      else delete d.dataset.on
    })
  }

  const setTab = (next: PanelTab) => {
    tab = next
    modalKey = ''
    renderModal()
    if (next === 'postcard') capture()
  }

  let offKeys: (() => void) | null = null

  function openModal(next: PanelTab = 'pass'): void {
    if (disposed) return
    const root = mount()
    if (!root) return
    if (!open) {
      open = true
      wishInput.value = overview.customWish
      if (mask.parentElement !== root) root.append(mask)
      offKeys?.()
      offKeys = claimKeys('dream.castle', { tier: 'panel', active: () => open, close: () => closeModal() })
    }
    setTab(next)
  }

  function closeModal(): void {
    if (!open) return
    open = false
    mask.remove()
    offKeys?.()
    offKeys = null
  }

  const clearTrack = () => {
    for (let i = 0; i < DOTS; i++) {
      if (dotOn[i]) {
        dotOn[i] = false
        dots[i].style.display = 'none'
      }
      dotTx[i] = ''
    }
    judgeSeq = -1
    delete hit.dataset.grade
    judge.classList.remove('is-on')
  }

  return {
    get modalOpen() {
      return open
    },
    openModal,
    closeModal,
    update(o, t) {
      if (disposed) return
      overview = o
      const root = mount()
      if (!root) return
      if (chip.parentElement !== root) root.append(chip)
      if (hud.parentElement !== root) root.append(hud)
      if (track.parentElement !== root) root.append(track)

      const showChip = !t.active && o.nearCastle
      const ck = `${showChip ? 1 : 0}|${o.balance}`
      if (ck !== chipKey) {
        chipKey = ck
        chip.hidden = !showChip
        chipBal.textContent = `余 ${o.balance} 券`
      }

      const hk = `${t.active ? 1 : 0}|${t.actName}|${t.score}|${t.combo}|${t.gradeHint}`
      if (hk !== hudKey) {
        hudKey = hk
        hud.hidden = !t.active
        if (t.active) {
          hudAct.textContent = t.actName
          hudScore.textContent = t.score.toLocaleString('en-US')
          hudCombo.textContent = `${t.combo} 连击`
          if (t.combo >= 6) hudCombo.dataset.hot = '1'
          else delete hudCombo.dataset.hot
          hudHint.textContent = t.gradeHint
        }
      }

      if (t.active !== trackShown) {
        trackShown = t.active
        track.hidden = !t.active
        if (!t.active) clearTrack()
      }
      if (t.active) {
        for (let i = 0; i < DOTS; i++) {
          const c = t.upcomingCues[i]
          const on = !!c && c.dt >= -0.18 && c.dt <= AHEAD + 0.2
          if (on !== dotOn[i]) {
            dotOn[i] = on
            dots[i].style.display = on ? '' : 'none'
          }
          if (!on || !c) continue
          const big = c.climax
          if (big !== dotBig[i]) {
            dotBig[i] = big
            if (big) dots[i].dataset.big = '1'
            else delete dots[i].dataset.big
          }
          const tx = `translate3d(${((Math.max(0, c.dt) / AHEAD) * SPAN).toFixed(1)}px,0,0)`
          if (tx !== dotTx[i]) {
            dotTx[i] = tx
            dots[i].style.transform = tx
          }
        }
        if (t.lastJudge && t.lastJudge.seq !== judgeSeq) {
          judgeSeq = t.lastJudge.seq
          const g = t.lastJudge.grade
          delete hit.dataset.grade
          void hit.offsetWidth
          hit.dataset.grade = g
          judge.textContent = g === 'perfect' ? '完美' : g === 'good' ? '佳拍' : '失拍'
          judge.dataset.grade = g
          judge.classList.remove('is-on')
          void judge.offsetWidth
          judge.classList.add('is-on')
        }
      }

      if (open) renderModal()
    },
    dispose() {
      if (disposed) return
      disposed = true
      closeModal()
      chip.remove()
      hud.remove()
      track.remove()
      mask.remove()
      offKeys?.()
      offKeys = null
      if (ownStyle) style?.remove()
      style = null
    },
  }
}