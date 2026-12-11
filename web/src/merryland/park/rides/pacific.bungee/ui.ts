/**
 * 蹦极跳 `pacific.bungee` V3 UI（L2 · DOM）：乘坐中极简珐琅 HUD + 「极跃冲印馆」固定单屏工作室。
 *
 * - HUD：左上状态牌（88px 对齐 panel.ts）/ 起跳前 4 档票根签 / 256px 时机准星尺 / 快门取景闪光层（z-index 1，永不盖 HUD）。
 * - 冲印馆：min(860px,94vw) × min(516px,84dvh) 单屏四 Tab（海报冲印 / 跃迁选档 / 拖尾与图鉴 / 英雄榜），
 *   实色深夜藏青遮罩（z-index 95）隔绝底层园区 HUD；overflow:hidden 绝无滚动条；Esc / 点遮罩关闭。
 * - 高频 setRideHud 只写缓存 DOM 引用（textContent / transform / hidden），帧内零 innerHTML。
 * - 样式 100% 珐琅灯牌令牌（--mld-*），零 backdrop-filter、零 Emoji；触屏经 html[data-input-mode] 适配。
 */
import {mldIcon} from '../../../brand/icons.ts'
import {
  BUNGEE_ALBUM,
  BUNGEE_FRAMES,
  BUNGEE_RANKS,
  BUNGEE_TIERS,
  BUNGEE_TRAILS,
  bungeeTier,
  type BungeeFrameId,
  type BungeeTierId,
  type BungeeTrailId,
} from './constants.ts'
import type {BungeeState, BungeeProfile, BungeeRunSummary, DailyChallenge, LeaderboardEntry} from './gameplay.ts'
import { claimKeys } from '../../../keys.ts'

export interface BungeeRideHudView {
  readonly stage: 'seating' | 'ride'
  readonly state: BungeeState | null
  readonly tierId: BungeeTierId
  readonly balance: number
  readonly streak: number
  /** 0..1 快门白闪强度 */
  readonly shutterFlash: number
  /** 如 "离水面 0.18m · 抓拍成功" */
  readonly captureLabel: string | null
  readonly canPickTier: boolean
  /** 开场（升降笼登塔 / 走台口）实时离水高度；缺省按 63 m 台口 */
  readonly altM?: number
  /** 覆盖状态牌阶段名（开场用） */
  readonly phaseLabel?: string
}

export interface BungeePavilionData {
  readonly profile: BungeeProfile
  readonly balance: number
  readonly rank: {readonly index: number; readonly name: string; readonly nextXp: number | null}
  readonly daily: DailyChallenge
  readonly leaderboard: readonly LeaderboardEntry[]
  readonly latestRun: BungeeRunSummary | null
  readonly posterCanvas: HTMLCanvasElement | null
}

export interface BungeeUICallbacks {
  readonly onSelectTier: (id: BungeeTierId) => void
  readonly onAction: () => void
  readonly onPickFrame: (id: BungeeFrameId) => void
  readonly onPickTrail: (id: BungeeTrailId) => void
  readonly onDownloadPoster: () => void
  readonly onCopyShare: () => void
  readonly onClosePavilion: () => void
}

export type PavilionTab = 'poster' | 'tiers' | 'gear' | 'board'

export interface BungeeUI {
  setRideHud(view: BungeeRideHudView | null): void
  openPavilion(data: BungeePavilionData, tab?: PavilionTab): void
  updatePavilion(data: BungeePavilionData): void
  closePavilion(): void
  readonly pavilionOpen: boolean
  dispose(): void
}

/* ---------- 本地 24×24 线描小图标（1.7 圆头，与 brand/icons.ts 同笔法） ---------- */

const LOCAL_ICONS = {
  download: '<path d="M12 4v10.2M7.8 10.6l4.2 4.2 4.2-4.2M5 19.6h14"/>',
  copy: '<rect x="8.4" y="8.4" width="11" height="11" rx="1.8"/><path d="M15.6 8.4V6.2a1.8 1.8 0 0 0-1.8-1.8H6.2a1.8 1.8 0 0 0-1.8 1.8v7.6a1.8 1.8 0 0 0 1.8 1.8h2.2"/>',
  ticket:
    '<path d="M4 7.6h16v3a1.4 1.4 0 0 0 0 2.8v3H4v-3a1.4 1.4 0 0 0 0-2.8z"/><path d="M14.6 7.6v8.8" stroke-dasharray="2 2.2"/>',
  flame:
    '<path d="M12 3.4c1.2 3 .4 4.6-1 6.2-1.5 1.7-3 3.3-3 5.6a4.9 4.9 0 0 0 9.8 0c0-1.6-.7-2.9-1.6-4.1-.4 1-.9 1.5-1.7 2 .4-3.6-.6-7.4-2.5-9.7z"/>',
  lock: '<rect x="6.4" y="10.8" width="11.2" height="8.6" rx="1.6"/><path d="M8.8 10.8V8.2a3.2 3.2 0 0 1 6.4 0v2.6M12 14.6v2.6"/>',
  check: '<path d="M5 12.6l4.4 4.4L19 7.4"/>',
  trophy:
    '<path d="M7.4 4.4h9.2v4.4a4.6 4.6 0 0 1-9.2 0zM7.4 5.6H4.2a3.2 3.2 0 0 0 3.4 3.6M16.6 5.6h3.2a3.2 3.2 0 0 1-3.4 3.6M12 13.4v3.4M8.6 20.2h6.8M9.6 16.8h4.8"/>',
  gauge:
    '<path d="M4.6 15.4a8 8 0 1 1 14.8 0"/><path d="M12 15.4 15.6 9.8"/><circle cx="12" cy="15.4" r="1.2" fill="currentColor" stroke="none"/>',
} as const

function iconSvg(name: keyof typeof LOCAL_ICONS, size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LOCAL_ICONS[name]}</svg>`
}

/* ---------- 样式（只读珐琅灯牌令牌） ---------- */

const STYLE_ID = 'mld-bungee-v3-style'

const CSS = `
.mld-bng-hud, .mld-bng-tiers, .mld-bng-gauge, .mld-bng-shutter, .mld-bng-mask { font-family: var(--mld-disp); }
.mld-bng-hud[hidden], .mld-bng-tiers[hidden], .mld-bng-gauge[hidden], .mld-bng-shutter[hidden], .mld-bng-mask[hidden],
.mld-bng-page[hidden], .mld-bng-empty[hidden], .mld-bng-stamp[hidden], .mld-bng-highs[hidden], .mld-bng-high[hidden],
.mld-bng-hud__row[hidden], .mld-bng-hud__bal[hidden] { display: none !important; }

/* 左上紧凑珐琅状态牌（与 panel.ts 88px 对齐） */
.mld-bng-hud {
  position: absolute;
  left: calc(14px + env(safe-area-inset-left));
  top: calc(88px + env(safe-area-inset-top));
  z-index: 32;
  width: 196px;
  box-sizing: border-box;
  padding: 9px 12px 10px;
  border-radius: 10px;
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px rgba(247, 237, 213, 0.55), var(--mld-drop);
  color: var(--mld-cream);
  pointer-events: none;
}
.mld-bng-hud__phase { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; letter-spacing: 0.1em; color: var(--mld-bulb); }
.mld-bng-hud__phase .mld-ic { width: 15px; height: 15px; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.mld-bng-hud__alt { margin-top: 2px; font-family: var(--mld-num); font-size: 34px; font-weight: 700; line-height: 1.1; color: var(--mld-cream); }
.mld-bng-hud__alt small { font-size: 17px; font-weight: 600; color: rgba(247, 237, 213, 0.7); margin-left: 2px; }
.mld-bng-hud__row { display: flex; align-items: baseline; gap: 8px; margin-top: 3px; }
.mld-bng-hud__g { font-family: var(--mld-num); font-size: 16px; font-weight: 700; color: var(--mld-mustard); }
.mld-bng-hud__combo {
  font-family: var(--mld-num); font-size: 13px; font-weight: 700; color: var(--mld-cream);
  background: var(--mld-red); border-radius: 4px; padding: 1px 7px;
  box-shadow: 0 2px 0 rgba(16, 25, 52, 0.55);
}
.mld-bng-hud__score { margin-left: auto; font-family: var(--mld-num); font-size: 17px; font-weight: 700; color: var(--mld-cream); }

/* 起跳前挑战档：嵌在状态牌底部的 4 枚档位签（签头色条 = 档位色），不压画面中央；起跳后收起 */
.mld-bng-hud__bal { margin-left: auto; font-family: var(--mld-num); font-size: 12px; font-weight: 700; letter-spacing: 0; color: var(--mld-cream); }
.mld-bng-hud__bal small { font-family: var(--mld-disp); font-size: 10.5px; font-weight: 600; margin-left: 2px; color: rgba(247, 237, 213, 0.7); }
.mld-bng-tiers {
  display: grid; grid-template-rows: 1fr; margin-top: 8px; pointer-events: auto;
  transition: grid-template-rows 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), margin-top 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s;
}
.mld-bng-tiers.is-off { grid-template-rows: 0fr; margin-top: 0; opacity: 0; pointer-events: none; }
.mld-bng-tiers__in { min-height: 0; overflow: hidden; display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.mld-bng-tier {
  position: relative; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 1px;
  height: 46px; padding: 0 0 4px; border: 0; cursor: pointer; overflow: hidden;
  border-radius: 3px 3px 6px 6px;
  background: rgba(247, 237, 213, 0.08);
  box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.2);
  color: var(--mld-cream); font-family: var(--mld-disp);
  transition: background 0.15s, color 0.15s, transform 90ms;
}
.mld-bng-tier::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 5px; background: var(--acc, var(--mld-brass)); }
.mld-bng-tier:hover { background: rgba(247, 237, 213, 0.16); }
.mld-bng-tier:active { transform: translateY(1px); }
.mld-bng-tier.is-on { background: var(--mld-cream); color: var(--mld-red); box-shadow: inset 0 0 0 1.5px var(--mld-red); }
.mld-bng-tier.is-poor { opacity: 0.42; }
.mld-bng-tier__key { position: absolute; left: 4px; top: 8px; font-family: var(--mld-num); font-size: 9.5px; font-weight: 700; line-height: 1; color: var(--mld-brass); }
.mld-bng-tier.is-on .mld-bng-tier__key { color: var(--mld-red); }
.mld-bng-tier__name { font-size: 13px; font-weight: 700; letter-spacing: 0.02em; line-height: 1.15; }
.mld-bng-tier__cost { font-family: var(--mld-num); font-size: 10.5px; line-height: 1.1; opacity: 0.78; }

/* 时机准星尺：底部正中 232px，只留刻度条（动作字由宿主红签给，不重复） */
.mld-bng-gauge {
  position: absolute;
  left: 50%;
  bottom: calc(var(--mld-touch-bottom, 154px) + 10px);
  transform: translateX(-50%);
  z-index: 33;
  width: 232px;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 0; cursor: pointer;
  border-radius: 10px;
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px rgba(247, 237, 213, 0.55), var(--mld-drop);
  color: var(--mld-cream); font-family: var(--mld-disp);
}
.mld-bng-gauge:active { transform: translateX(-50%) scale(0.98); }
.mld-bng-gauge__rail {
  position: relative; height: 12px; border-radius: 6px; overflow: hidden;
  background: rgba(16, 25, 52, 0.85); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.28);
}
.mld-bng-gauge__sweet { position: absolute; top: 0; bottom: 0; background: var(--mld-red); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.45); }
.mld-bng-gauge__needle {
  position: absolute; top: -1px; bottom: -1px; left: 0; width: 5px; border-radius: 3px;
  background: var(--mld-bulb); box-shadow: 0 0 0 1px var(--mld-brass);
  will-change: transform;
}
.mld-bng-gauge.is-sweet .mld-bng-gauge__sweet { background: var(--mld-red-hi); }
.mld-bng-gauge.is-sweet { box-shadow: inset 0 0 0 2px var(--mld-mustard), var(--mld-drop); }

/* 快门取景器闪光层：z-index 1 恒低于 HUD/选档条/准星尺（32/33）与冲印馆遮罩（95）；
   中心极低透明、仅四周柔和边缘曝光，绝不洗灰 HUD 文字 */
.mld-bng-shutter { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
.mld-bng-shutter__flash {
  position: absolute; inset: 0; opacity: 0;
  background: radial-gradient(115% 115% at 50% 50%,
    rgba(255, 250, 238, 0.22) 0%, rgba(255, 250, 238, 0.22) 56%,
    rgba(255, 248, 230, 0.5) 85%, rgba(255, 246, 222, 0.8) 100%);
}
.mld-bng-shutter__corner { position: absolute; width: 36px; height: 36px; border: 0 solid rgba(255, 252, 244, 0.95); }
.mld-bng-shutter__corner--tl { left: 26px; top: 26px; border-left-width: 2px; border-top-width: 2px; }
.mld-bng-shutter__corner--tr { right: 26px; top: 26px; border-right-width: 2px; border-top-width: 2px; }
.mld-bng-shutter__corner--bl { left: 26px; bottom: 26px; border-left-width: 2px; border-bottom-width: 2px; }
.mld-bng-shutter__corner--br { right: 26px; bottom: 26px; border-right-width: 2px; border-bottom-width: 2px; }
.mld-bng-stamp {
  position: absolute; left: 50%; top: 40%;
  transform: translate(-50%, -50%) rotate(-2.5deg);
  padding: 8px 18px; border-radius: 8px;
  background: var(--mld-cream); color: var(--mld-red);
  border: 2px solid var(--mld-red);
  box-shadow: inset 0 0 0 1px rgba(207, 58, 43, 0.35), 0 3px 0 rgba(16, 25, 52, 0.4);
  font-size: 16px; font-weight: 700; letter-spacing: 0.08em; white-space: nowrap;
}

/* 冲印馆遮罩 + 单屏面板：纯实色高不透明深夜藏青，零 backdrop-filter，彻底隔绝底层园区 HUD */
.mld-bng-mask {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  padding: 14px 10px; box-sizing: border-box;
  pointer-events: auto;
}
.mld-bng-backdrop { z-index: 95; background: rgba(10, 16, 32, 0.84); }
.mld-bng-panel {
  width: min(860px, 94vw);
  height: min(516px, 84dvh);
  max-width: min(860px, 94vw);
  max-height: min(516px, 84dvh);
  overflow: hidden;
  display: flex; flex-direction: column;
  border-radius: 10px;
  background: var(--mld-rivets), linear-gradient(178deg, #273a6e 0%, var(--mld-navy) 34%, var(--mld-navy-d) 100%);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream), inset 0 0 0 5px var(--mld-navy), inset 0 0 0 6px rgba(247, 237, 213, 0.35),
    var(--mld-drop), 0 18px 44px rgba(16, 25, 52, 0.4);
  color: var(--mld-cream);
  animation: mld-bng-in 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}
@keyframes mld-bng-in { from { opacity: 0; transform: translateY(10px) scale(0.985); } to { opacity: 1; transform: none; } }

.mld-bng-head {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 16px 10px; flex: 0 0 auto;
  border-bottom: 1px solid rgba(247, 237, 213, 0.22);
}
.mld-bng-head__title { display: flex; align-items: center; gap: 8px; font-size: 19px; font-weight: 700; letter-spacing: 0.12em; white-space: nowrap; }
.mld-bng-head__title .mld-ic { width: 21px; height: 21px; stroke: var(--mld-mustard); fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.mld-bng-tabs { display: flex; gap: 4px; margin-left: 6px; }
.mld-bng-tab {
  border: 0; cursor: pointer; padding: 7px 12px; border-radius: 8px;
  background: transparent; color: rgba(247, 237, 213, 0.72);
  font-family: var(--mld-disp); font-size: 14px; font-weight: 600; letter-spacing: 0.05em;
  transition: background 0.15s, color 0.15s;
  white-space: nowrap;
}
.mld-bng-tab:hover { background: rgba(247, 237, 213, 0.1); color: var(--mld-cream); }
.mld-bng-tab.is-on { background: var(--mld-cream); color: var(--mld-navy); box-shadow: 0 2px 0 rgba(16, 25, 52, 0.5); }
.mld-bng-bal {
  margin-left: auto; display: flex; align-items: center; gap: 6px;
  padding: 5px 14px; border-radius: 6px;
  background: var(--mld-mustard); color: var(--mld-navy);
  font-size: 13px; font-weight: 600; white-space: nowrap;
  -webkit-mask: var(--mld-notch); mask: var(--mld-notch);
}
.mld-bng-bal b { font-family: var(--mld-num); font-size: 17px; font-weight: 700; }
.mld-bng-close {
  flex: 0 0 auto; width: 34px; height: 34px; border: 0; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  border-radius: 8px; background: rgba(247, 237, 213, 0.1); color: var(--mld-cream);
  transition: background 0.15s;
}
.mld-bng-close:hover { background: var(--mld-red); }
.mld-bng-close .mld-ic { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; }

.mld-bng-body { position: relative; flex: 1 1 auto; min-height: 0; }
.mld-bng-page { position: absolute; inset: 0; padding: 12px 16px 14px; box-sizing: border-box; overflow: hidden; }

/* Tab 1 海报冲印 */
.mld-bng-poster { display: grid; grid-template-columns: 46% 54%; grid-template-rows: 100%; gap: 0; height: 100%; }
.mld-bng-poster__left { position: relative; display: flex; align-items: center; justify-content: center; min-width: 0; min-height: 0; padding-right: 14px; }
.mld-bng-poster__cv {
  position: absolute; inset: 0; margin: auto; width: auto; height: auto;
  max-width: 100%; max-height: 100%; border-radius: 6px;
  box-shadow: 0 4px 0 var(--mld-navy-d), 0 12px 26px rgba(16, 25, 52, 0.45);
}
.mld-bng-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  width: 100%; height: 100%; border-radius: 8px;
  border: 1.5px dashed rgba(247, 237, 213, 0.35);
  color: rgba(247, 237, 213, 0.75); text-align: center; padding: 12px; box-sizing: border-box;
}
.mld-bng-empty .mld-ic { width: 40px; height: 40px; stroke: var(--mld-brass); fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.mld-bng-empty b { font-size: 16px; color: var(--mld-cream); }
.mld-bng-empty span { font-size: 12.5px; line-height: 1.6; }
.mld-bng-poster__right { display: flex; flex-direction: column; justify-content: space-between; gap: 7px; min-width: 0; min-height: 0; overflow: hidden; padding-left: 14px; border-left: 1px solid rgba(247, 237, 213, 0.18); }
.mld-bng-sealrow { display: flex; align-items: center; gap: 12px; }
.mld-bng-seal {
  flex: 0 0 auto; width: 54px; height: 54px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: radial-gradient(circle at 34% 30%, var(--mld-red-hi), var(--mld-red) 62%, #962619);
  box-shadow: inset 0 0 0 2px rgba(247, 237, 213, 0.7), inset 0 0 0 5px rgba(150, 38, 25, 0.6), 0 3px 0 var(--mld-navy-d);
  font-family: var(--mld-num); font-weight: 700; font-size: 21px; color: var(--mld-cream);
  transform: rotate(-6deg);
}
.mld-bng-seal.is-low { font-size: 26px; }
.mld-bng-sealmeta { min-width: 0; }
.mld-bng-sealmeta b { display: block; font-size: 18px; font-weight: 700; letter-spacing: 0.04em; }
.mld-bng-sealmeta span { display: block; margin-top: 2px; font-size: 12.5px; color: var(--mld-mustard); }
.mld-bng-sealmeta em { display: block; margin-top: 1px; font-style: normal; font-size: 12px; color: rgba(247, 237, 213, 0.65); }
.mld-bng-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.mld-bng-stat {
  padding: 4px 4px 5px; text-align: center; border-radius: 8px;
  background: rgba(247, 237, 213, 0.07); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.16);
}
.mld-bng-stat b { display: block; font-family: var(--mld-num); font-size: 18px; font-weight: 700; color: var(--mld-bulb); line-height: 1.2; }
.mld-bng-stat span { display: block; font-size: 11px; color: rgba(247, 237, 213, 0.66); margin-top: 1px; }
.mld-bng-frames { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.mld-bng-frame {
  border: 0; cursor: pointer; padding: 8px 6px 7px; border-radius: 8px; text-align: center;
  background: rgba(247, 237, 213, 0.07); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.2);
  color: var(--mld-cream); font-family: var(--mld-disp);
  transition: background 0.15s, box-shadow 0.15s, transform 90ms;
}
.mld-bng-frame:hover { background: rgba(247, 237, 213, 0.14); }
.mld-bng-frame:active { transform: scale(0.96); }
.mld-bng-frame.is-on { background: rgba(207, 58, 43, 0.2); box-shadow: inset 0 0 0 2px var(--mld-red-hi); }
.mld-bng-frame.is-locked { opacity: 0.68; }
.mld-bng-frame b { display: block; font-size: 13px; font-weight: 600; }
.mld-bng-frame span { display: block; margin-top: 2px; font-size: 11px; color: var(--mld-mustard); font-family: var(--mld-num); }
/* 28×20 微型材质色卡：一眼分辨三款实体质感 */
.mld-bng-frame__sw { display: block; width: 28px; height: 20px; margin: 0 auto 4px; border-radius: 3px; }
.mld-bng-frame__sw--postcard {
  background: var(--mld-cream);
  box-shadow: inset 0 0 0 1px var(--mld-navy), inset 0 0 0 2.5px var(--mld-cream), inset 0 0 0 3.5px rgba(28, 43, 85, 0.55);
}
.mld-bng-frame__sw--enamel {
  background:
    radial-gradient(circle at 30% 32%, var(--mld-brass) 0 1.6px, transparent 2.2px),
    radial-gradient(circle at 72% 68%, var(--mld-brass) 0 1.6px, transparent 2.2px),
    linear-gradient(160deg, #273a6e, var(--mld-navy-d));
  box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.5);
}
.mld-bng-frame__sw--blackgold {
  background:
    linear-gradient(115deg, transparent 44%, rgba(232, 170, 54, 0.85) 47%, rgba(232, 170, 54, 0.85) 53%, transparent 56%),
    linear-gradient(150deg, #23262f, #0c0e15);
  box-shadow: inset 0 0 0 1px rgba(232, 170, 54, 0.7);
}
/* 本跳高光印记：最多 3 枚紧凑珐琅小印章 */
.mld-bng-highs { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; min-width: 0; overflow: hidden; }
.mld-bng-highs__label { flex: 0 0 auto; font-size: 11px; letter-spacing: 0.1em; color: rgba(247, 237, 213, 0.55); white-space: nowrap; }
.mld-bng-high {
  flex: 0 0 auto; font-family: var(--mld-num); font-size: 11.5px; font-weight: 700; white-space: nowrap;
  padding: 3px 9px; border-radius: 999px;
  color: var(--mld-bulb); background: rgba(232, 170, 54, 0.13); box-shadow: inset 0 0 0 1px rgba(232, 170, 54, 0.5);
}
.mld-bng-high--red { color: var(--mld-cream); background: rgba(207, 58, 43, 0.32); box-shadow: inset 0 0 0 1px var(--mld-red-hi); }
.mld-bng-high--brass { color: var(--mld-navy); background: var(--mld-brass); box-shadow: inset 0 0 0 1px rgba(28, 43, 85, 0.4); }
.mld-bng-actions { display: flex; gap: 8px; }
.mld-bng-btn {
  flex: 1 1 0; display: flex; align-items: center; justify-content: center; gap: 7px;
  border: 0; cursor: pointer; padding: 9px 10px; border-radius: 8px;
  font-family: var(--mld-disp); font-size: 14.5px; font-weight: 700; letter-spacing: 0.06em;
  transition: filter 0.15s, transform 90ms;
}
.mld-bng-btn:active { transform: scale(0.97); }
.mld-bng-btn:disabled { opacity: 0.45; cursor: default; }
.mld-bng-btn--red { background: var(--mld-red); color: var(--mld-cream); box-shadow: inset 0 0 0 1.5px rgba(247, 237, 213, 0.5), 0 3px 0 #962619; }
.mld-bng-btn--red:hover:not(:disabled) { background: var(--mld-red-hi); }
.mld-bng-btn--brass { background: var(--mld-brass); color: var(--mld-navy); box-shadow: inset 0 0 0 1.5px rgba(28, 43, 85, 0.4), 0 3px 0 #8a6a2e; }
.mld-bng-btn--brass:hover:not(:disabled) { filter: brightness(1.08); }
.mld-bng-note { font-size: 11.5px; color: rgba(247, 237, 213, 0.6); text-align: center; flex: 0 0 auto; }

/* Tab 2 跃迁选档 */
.mld-bng-tierspage { display: flex; flex-direction: column; gap: 10px; height: 100%; }
.mld-bng-daily {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 8px;
  background: rgba(232, 170, 54, 0.14); box-shadow: inset 0 0 0 1px rgba(232, 170, 54, 0.45);
  font-size: 13.5px;
}
.mld-bng-daily__main, .mld-bng-daily__sub { display: contents; }
.mld-bng-daily .mld-ic { width: 17px; height: 17px; stroke: var(--mld-mustard); fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; flex: 0 0 auto; }
.mld-bng-daily b { color: var(--mld-bulb); font-weight: 600; min-width: 0; }
.mld-bng-daily__reward {
  flex: 0 0 auto; white-space: nowrap; font-family: var(--mld-num); font-size: 12px; font-weight: 700;
  color: var(--mld-navy); background: linear-gradient(180deg, var(--mld-bulb), var(--mld-mustard));
  padding: 2px 10px; border-radius: 999px; box-shadow: inset 0 0 0 1px rgba(28, 43, 85, 0.35);
}
.mld-bng-daily__reward.is-done { background: var(--mld-teal); color: var(--mld-cream); }
.mld-bng-daily__streak { margin-left: auto; font-family: var(--mld-num); font-size: 13px; font-weight: 700; color: var(--mld-mustard); white-space: nowrap; }
.mld-bng-daily__rank { flex: 0 0 auto; font-size: 12px; font-weight: 600; color: rgba(247, 237, 213, 0.75); white-space: nowrap; }
.mld-bng-tiergrid { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 10px; flex: 1 1 auto; min-height: 0; }
.mld-bng-tiercard {
  position: relative; border: 0; cursor: pointer; text-align: left;
  display: flex; flex-direction: column; gap: 4px; padding: 12px 14px;
  border-radius: 10px; background: rgba(247, 237, 213, 0.06);
  box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.2);
  color: var(--mld-cream); font-family: var(--mld-disp);
  transition: background 0.15s, box-shadow 0.15s, transform 90ms;
  overflow: hidden;
}
.mld-bng-tiercard:hover { background: rgba(247, 237, 213, 0.12); }
.mld-bng-tiercard:active { transform: scale(0.985); }
.mld-bng-tiercard.is-on { background: rgba(207, 58, 43, 0.16); box-shadow: inset 0 0 0 2px var(--mld-red-hi), inset 0 0 0 3.5px rgba(247, 237, 213, 0.3); }
.mld-bng-tiercard.is-poor { opacity: 0.62; }
.mld-bng-tiercard__top { display: flex; align-items: center; gap: 8px; }
.mld-bng-tiercard__top b { font-size: 17px; font-weight: 700; letter-spacing: 0.04em; }
.mld-bng-tiercard__cost { margin-left: auto; font-family: var(--mld-num); font-size: 13px; font-weight: 700; color: var(--mld-mustard); }
.mld-bng-tiercard__mult { font-family: var(--mld-num); font-size: 26px; font-weight: 700; color: var(--mld-bulb); line-height: 1.1; }
.mld-bng-tiercard__mult small { font-size: 12px; color: rgba(247, 237, 213, 0.6); font-weight: 600; margin-left: 4px; }
.mld-bng-tiercard__feat { font-size: 12.5px; color: rgba(247, 237, 213, 0.75); line-height: 1.5; }
.mld-bng-tiercard__state { margin-top: auto; font-size: 12px; font-weight: 600; color: var(--mld-cream-2); }
.mld-bng-tiercard:hover:not(.is-on):not(.is-poor) .mld-bng-tiercard__state { color: var(--mld-bulb); }
.mld-bng-tiercard.is-on .mld-bng-tiercard__state { color: var(--mld-red-hi); }
.mld-bng-tiercard.is-poor .mld-bng-tiercard__state { color: rgba(247, 237, 213, 0.55); }
.mld-bng-tierhint { font-size: 12px; color: rgba(247, 237, 213, 0.6); text-align: center; flex: 0 0 auto; }

/* Tab 3 拖尾与图鉴 */
.mld-bng-gear { display: grid; grid-template-columns: 43% 57%; height: 100%; }
.mld-bng-gear__left { display: flex; flex-direction: column; gap: 8px; padding-right: 14px; min-width: 0; }
.mld-bng-gear__right { display: flex; flex-direction: column; gap: 8px; padding-left: 14px; border-left: 1px solid rgba(247, 237, 213, 0.18); min-width: 0; }
.mld-bng-colhead { font-size: 13px; font-weight: 700; letter-spacing: 0.14em; color: var(--mld-mustard); flex: 0 0 auto; }
.mld-bng-trails { display: flex; flex-direction: column; gap: 7px; flex: 1 1 auto; min-height: 0; }
.mld-bng-trail {
  border: 0; cursor: pointer; display: flex; align-items: center; gap: 10px;
  padding: 9px 12px; border-radius: 8px; text-align: left; flex: 1 1 0;
  background: rgba(247, 237, 213, 0.06); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.18);
  color: var(--mld-cream); font-family: var(--mld-disp);
  transition: background 0.15s, box-shadow 0.15s;
}
.mld-bng-trail:hover { background: rgba(247, 237, 213, 0.12); }
.mld-bng-trail.is-on { background: rgba(207, 58, 43, 0.16); box-shadow: inset 0 0 0 2px var(--mld-red-hi); }
.mld-bng-trail__dots { display: flex; gap: 3px; flex: 0 0 auto; }
.mld-bng-trail__dots i { width: 11px; height: 11px; border-radius: 50%; box-shadow: 0 0 0 1px rgba(16, 25, 52, 0.5); }
.mld-bng-trail__meta { min-width: 0; flex: 1 1 auto; }
.mld-bng-trail__meta b { display: block; font-size: 14px; font-weight: 600; }
.mld-bng-trail__meta span { display: block; font-size: 11px; color: rgba(247, 237, 213, 0.6); margin-top: 1px; }
.mld-bng-trail__state { flex: 0 0 auto; font-size: 12px; font-weight: 700; color: var(--mld-teal); }
.mld-bng-trail.is-on .mld-bng-trail__state { color: var(--mld-red-hi); }
.mld-bng-trail.is-locked .mld-bng-trail__state { color: var(--mld-mustard); }
.mld-bng-album { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(3, 1fr); gap: 7px; flex: 1 1 auto; min-height: 0; }
.mld-bng-albumcell {
  position: relative; border-radius: 8px; padding: 8px 10px; overflow: hidden;
  background: var(--mld-cream); color: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-navy), inset 0 0 0 3px var(--mld-cream), inset 0 0 0 4px rgba(28, 43, 85, 0.35);
  display: flex; flex-direction: column; gap: 2px;
}
.mld-bng-albumcell b { font-size: 13px; font-weight: 700; }
.mld-bng-albumcell span { font-size: 11px; color: rgba(28, 43, 85, 0.68); line-height: 1.45; }
.mld-bng-albumcell em { margin-top: auto; font-style: normal; font-family: var(--mld-num); font-size: 11.5px; font-weight: 700; color: var(--mld-teal); }
.mld-bng-albumcell.is-locked { background: rgba(247, 237, 213, 0.1); color: rgba(247, 237, 213, 0.8); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.25); }
.mld-bng-albumcell.is-locked span { color: rgba(247, 237, 213, 0.55); }
.mld-bng-albumcell.is-locked em { color: var(--mld-mustard); }
.mld-bng-albumcell__seal {
  position: absolute; right: 6px; top: 6px; width: 40px; height: 40px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  border: 2px solid var(--mld-red); color: var(--mld-red);
  font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em;
  transform: rotate(-14deg); opacity: 0.92;
  box-shadow: inset 0 0 0 1px rgba(207, 58, 43, 0.4);
}

/* Tab 4 英雄榜 */
.mld-bng-board { display: flex; flex-direction: column; height: 100%; gap: 6px; }
.mld-bng-board__head, .mld-bng-row {
  display: grid; grid-template-columns: 44px 1fr 96px 86px; align-items: center; gap: 8px;
  padding: 0 12px;
}
.mld-bng-board__head { font-size: 11.5px; letter-spacing: 0.12em; color: rgba(247, 237, 213, 0.55); flex: 0 0 auto; height: 22px; }
.mld-bng-board__rows { display: flex; flex-direction: column; gap: 4px; flex: 1 1 auto; min-height: 0; }
.mld-bng-row {
  flex: 1 1 0; min-height: 0; border-radius: 8px;
  background: rgba(247, 237, 213, 0.05); box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.12);
  font-size: 13.5px;
}
.mld-bng-row.is-you { background: rgba(232, 170, 54, 0.18); box-shadow: inset 0 0 0 1.5px var(--mld-mustard); }
.mld-bng-row__rank { font-family: var(--mld-num); font-size: 16px; font-weight: 700; color: var(--mld-brass); }
.mld-bng-row.is-you .mld-bng-row__rank { color: var(--mld-bulb); }
.mld-bng-row__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.mld-bng-row__name small { font-weight: 500; font-size: 11.5px; color: rgba(247, 237, 213, 0.55); margin-left: 7px; }
.mld-bng-row.is-you .mld-bng-row__name small { color: rgba(255, 230, 160, 0.8); }
.mld-bng-row__score { font-family: var(--mld-num); font-weight: 700; font-size: 15px; text-align: right; color: var(--mld-cream); }
.mld-bng-row__clear { font-family: var(--mld-num); font-size: 12.5px; text-align: right; color: rgba(247, 237, 213, 0.65); }
.mld-bng-board__foot {
  flex: 0 0 auto; text-align: center; font-size: 13px; padding: 7px 10px; border-radius: 8px;
  background: rgba(232, 170, 54, 0.12); box-shadow: inset 0 0 0 1px rgba(232, 170, 54, 0.4);
  color: var(--mld-bulb);
}

/* 触屏适配：可点区 ≥ 42px、隐藏键帽 */
html[data-input-mode="touch"] .mld-bng-tier__key { display: none; }
html[data-input-mode="touch"] .mld-bng-hud { width: 206px; padding: 9px 10px 10px; }
html[data-input-mode="touch"] .mld-bng-tier { height: 48px; }
html[data-input-mode="touch"] .mld-bng-gauge { padding: 16px 11px; }
html[data-input-mode="touch"] .mld-bng-tab { min-height: 42px; }
html[data-input-mode="touch"] .mld-bng-close { width: 42px; height: 42px; }
html[data-input-mode="touch"] .mld-bng-btn { min-height: 46px; }
html[data-input-mode="touch"] .mld-bng-frame { min-height: 48px; }

/* 小屏压缩（保单屏无滚动） */
@media (max-width: 700px) {
  .mld-bng-head { padding: 10px 12px 8px; gap: 6px; row-gap: 6px; flex-wrap: wrap; }
  .mld-bng-head__title { font-size: 16px; letter-spacing: 0.06em; }
  .mld-bng-tabs { order: 3; flex: 1 1 100%; margin-left: 0; gap: 2px; }
  .mld-bng-tab { flex: 1 1 0; padding: 6px 4px; font-size: 12px; text-align: center; }
  .mld-bng-bal { padding: 4px 10px; font-size: 12px; }
  .mld-bng-page { padding: 10px 12px 12px; }
  .mld-bng-poster { grid-template-columns: 1fr; grid-template-rows: 38% 62%; }
  .mld-bng-poster__left { padding-right: 0; padding-bottom: 8px; }
  .mld-bng-poster__right { padding-left: 0; padding-top: 8px; border-left: 0; border-top: 1px solid rgba(247, 237, 213, 0.18); gap: 4px; }
  .mld-bng-seal { width: 44px; height: 44px; font-size: 17px; }
  .mld-bng-seal.is-low { font-size: 21px; }
  .mld-bng-sealmeta b { font-size: 15px; }
  .mld-bng-sealmeta span, .mld-bng-sealmeta em { font-size: 11px; }
  .mld-bng-stat b { font-size: 15px; }
  .mld-bng-stat span { font-size: 10px; }
  .mld-bng-frame b { font-size: 11.5px; }
  .mld-bng-frame span { font-size: 10px; }
  .mld-bng-frame__sw { display: none; }
  .mld-bng-highs { display: none; }
  .mld-bng-daily { font-size: 12px; gap: 8px; }
  .mld-bng-daily__streak { font-size: 12px; }
  .mld-bng-daily__rank { display: none; }
  .mld-bng-btn { font-size: 13px; padding: 8px 6px; gap: 5px; }
  .mld-bng-note { font-size: 10.5px; line-height: 1.25; }
  .mld-bng-gear { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
  .mld-bng-gear__left { padding-right: 0; padding-bottom: 8px; }
  .mld-bng-gear__right { padding-left: 0; padding-top: 8px; border-left: 0; border-top: 1px solid rgba(247, 237, 213, 0.18); }
  .mld-bng-trails { display: grid; grid-template-columns: 1fr 1fr; }
  .mld-bng-trail { padding: 7px 8px; gap: 6px; }
  .mld-bng-trail { gap: 6px; padding: 9px 10px; }
  .mld-bng-trail__dots { gap: 2px; }
  .mld-bng-trail__dots i { width: 8px; height: 8px; }
  .mld-bng-trail__meta b { font-size: 12px; white-space: nowrap; }
  .mld-bng-trail__meta span { display: none; }
  .mld-bng-trail__state { font-size: 11px; }
  .mld-bng-albumcell span { display: none; }
  .mld-bng-tiercard { padding: 9px 10px; }
  .mld-bng-tiercard__mult { font-size: 20px; }
  .mld-bng-board__head, .mld-bng-row { grid-template-columns: 32px 1fr 72px 64px; padding: 0 8px; }
}
/* 移动端「今日特训」两行布局：目标整句不劈字 + 鎏金胶囊，次行热度与段位 */
@media (max-width: 640px) {
  .mld-bng-daily { flex-direction: column; align-items: stretch; gap: 4px; padding: 8px 10px; }
  .mld-bng-daily__main, .mld-bng-daily__sub { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .mld-bng-daily b { flex: 1 1 auto; font-size: 12px; line-height: 1.35; }
  .mld-bng-daily__reward { flex-shrink: 0; }
  .mld-bng-daily__streak { margin-left: 0; font-size: 12px; }
  .mld-bng-daily__rank { display: block; font-size: 12px; color: var(--mld-cream-2); }
}
@media (max-height: 620px) {
  .mld-bng-head { padding: 8px 14px 6px; }
  .mld-bng-page { padding: 8px 14px 10px; }
  .mld-bng-poster__right { gap: 4px; }
  .mld-bng-seal { width: 46px; height: 46px; font-size: 18px; }
  .mld-bng-sealmeta b { font-size: 15px; }
  .mld-bng-stat { padding: 4px 4px 5px; }
  .mld-bng-stat b { font-size: 16px; }
  .mld-bng-btn { padding: 8px 10px; font-size: 13.5px; }
  .mld-bng-tiercard { gap: 2px; padding: 8px 12px; }
  .mld-bng-tiercard__mult { font-size: 19px; }
  .mld-bng-albumcell { padding: 5px 8px; }
  .mld-bng-albumcell span { display: none; }
  .mld-bng-board__rows { gap: 3px; }
  .mld-bng-row { font-size: 12.5px; }
}
@media (max-height: 440px) {
  .mld-bng-hud__alt { font-size: 27px; }
  .mld-bng-hud__alt small { font-size: 14px; }
  .mld-bng-tiers { margin-top: 6px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-bng-panel { animation: none; }
  .mld-bng-tiers, .mld-bng-tier, .mld-bng-tiercard, .mld-bng-frame, .mld-bng-btn { transition: none; }
}
`

/* ---------- 实现 ---------- */

const PHASE_NAMES: Readonly<Record<string, string>> = {
  ledge: '63m 绝壁',
  dive: '极速俯冲',
  kiss: '蜻蜓点水',
  rebound: '弹性回弹',
  skiff: '凯旋入港',
}

const TIER_FEATS: Readonly<Record<BungeeTierId, string>> = {
  free: '静环入门 · 安全回弹，第一跳的最佳选择',
  ember: '移动火环 · 0.55m 呼吸摆幅，追环更刺激',
  abyss: '玻璃碎裂跳台 · 完美卡点可贴水 0.18m',
  sovereign: '全湖礼花秀 · 0.12m 极限贴水，至尊排面',
}

const GAUGE_LABELS = {leap: '破风跃出', kiss: '蜻蜓点水', stunt: '空中翻腾'} as const
type GaugeMode = keyof typeof GAUGE_LABELS

const RAIL_SPAN = 232 - 22 - 5

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const lastText = new WeakMap<Element, string>()
function setText(e: Element, s: string): void {
  if (lastText.get(e) !== s) {
    e.textContent = s
    lastText.set(e, s)
  }
}
function show(e: HTMLElement, on: boolean): void {
  if (e.hidden !== !on) e.hidden = !on
}
function hex(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`
}

export function createBungeeUI(callbacks: BungeeUICallbacks): BungeeUI {
  if (typeof document === 'undefined') {
    return {
      setRideHud() {},
      openPavilion() {},
      updatePavilion() {},
      closePavilion() {},
      get pavilionOpen() {
        return false
      },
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
  const mount = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  let disposed = false
  let open = false
  let data: BungeePavilionData | null = null
  let lastPoster: HTMLCanvasElement | null = null

  /* ── 乘坐 HUD ── */
  const hud = el('div', 'mld-bng-hud')
  hud.hidden = true
  hud.setAttribute('role', 'status')
  const hudPhase = el('div', 'mld-bng-hud__phase')
  hudPhase.append(mldIcon('ride'), el('b', ''))
  const hudPhaseText = hudPhase.querySelector('b') as HTMLElement
  const hudAlt = el('div', 'mld-bng-hud__alt')
  const hudAltNum = el('span', '')
  hudAlt.append(hudAltNum, el('small', '', 'm'))
  const hudRow = el('div', 'mld-bng-hud__row')
  const hudG = el('span', 'mld-bng-hud__g')
  const hudCombo = el('span', 'mld-bng-hud__combo')
  const hudScore = el('span', 'mld-bng-hud__score')
  hudRow.append(hudG, hudCombo, hudScore)
  const hudBal = el('span', 'mld-bng-hud__bal')
  const balNum = el('b', '')
  hudBal.append(balNum, el('small', '', '券'))
  hudBal.hidden = true
  hudPhase.append(hudBal)

  /* 起跳前挑战档：状态牌底部 4 枚档位签 */
  const tierbar = el('div', 'mld-bng-tiers is-off')
  const tierIn = el('div', 'mld-bng-tiers__in')
  const tierBtns: HTMLButtonElement[] = []
  BUNGEE_TIERS.forEach((t, i) => {
    const b = el('button', 'mld-bng-tier')
    b.type = 'button'
    b.setAttribute('aria-label', `选择${t.name}`)
    b.style.setProperty('--acc', t.accent)
    b.append(
      el('span', 'mld-bng-tier__key', `${i + 1}`),
      el('span', 'mld-bng-tier__name', t.name.length <= 3 ? t.name.slice(0, 2) : t.name.slice(2)),
      el('span', 'mld-bng-tier__cost', t.cost === 0 ? '免费' : `${t.cost} 券`),
    )
    b.addEventListener('click', () => callbacks.onSelectTier(t.id))
    tierBtns.push(b)
    tierIn.append(b)
  })
  tierbar.append(tierIn)
  hud.append(hudPhase, hudAlt, hudRow, tierbar)

  /* 时机准星尺 */
  const gauge = el('button', 'mld-bng-gauge')
  gauge.type = 'button'
  gauge.hidden = true
  const rail = el('div', 'mld-bng-gauge__rail')
  rail.setAttribute('aria-hidden', 'true')
  const sweet = el('div', 'mld-bng-gauge__sweet')
  const needle = el('div', 'mld-bng-gauge__needle')
  rail.append(sweet, needle)
  gauge.append(rail)
  gauge.addEventListener('click', () => callbacks.onAction())
  let gaugeMode: GaugeMode | null = null
  let lastNeedleX = -1

  /* 快门闪光层 */
  const shutter = el('div', 'mld-bng-shutter')
  shutter.hidden = true
  shutter.setAttribute('aria-hidden', 'true')
  const flash = el('div', 'mld-bng-shutter__flash')
  shutter.append(flash)
  for (const pos of ['tl', 'tr', 'bl', 'br'])
    shutter.append(el('i', `mld-bng-shutter__corner mld-bng-shutter__corner--${pos}`))
  const stamp = el('div', 'mld-bng-stamp')
  stamp.hidden = true
  shutter.append(stamp)
  let lastFlash = -1

  /* ── 冲印馆 ── */
  const mask = el('div', 'mld-bng-mask mld-bng-backdrop')
  mask.hidden = true
  const panel = el('div', 'mld-bng-panel')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-label', '极跃冲印馆')
  mask.append(panel)
  mask.addEventListener('click', e => {
    if (e.target === mask) {
      callbacks.onClosePavilion()
      closePavilion()
    }
  })

  const head = el('div', 'mld-bng-head')
  const title = el('div', 'mld-bng-head__title')
  title.append(mldIcon('photo'), el('span', '', '极跃冲印馆'))
  const tabsWrap = el('div', 'mld-bng-tabs')
  const TAB_DEFS: readonly {id: PavilionTab; name: string}[] = [
    {id: 'poster', name: '海报冲印'},
    {id: 'tiers', name: '跃迁选档'},
    {id: 'gear', name: '拖尾与图鉴'},
    {id: 'board', name: '英雄榜'},
  ]
  const tabBtns = new Map<PavilionTab, HTMLButtonElement>()
  for (const t of TAB_DEFS) {
    const b = el('button', 'mld-bng-tab', t.name)
    b.type = 'button'
    b.addEventListener('click', () => setTab(t.id))
    tabBtns.set(t.id, b)
    tabsWrap.append(b)
  }
  const balTicket = el('div', 'mld-bng-bal')
  const headBal = el('b', '')
  balTicket.append(el('span', '', '余'), headBal, el('span', '', '券'))
  const closeBtn = el('button', 'mld-bng-close')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', '关闭极跃冲印馆（Esc）')
  closeBtn.append(mldIcon('close'))
  closeBtn.addEventListener('click', () => {
    callbacks.onClosePavilion()
    closePavilion()
  })
  head.append(title, tabsWrap, balTicket, closeBtn)

  const body = el('div', 'mld-bng-body')

  /* Tab 1 海报冲印 */
  const pagePoster = el('div', 'mld-bng-page mld-bng-poster')
  const posterLeft = el('div', 'mld-bng-poster__left')
  const preview = el('canvas', 'mld-bng-poster__cv')
  preview.width = 900
  preview.height = 1200
  const empty = el('div', 'mld-bng-empty')
  empty.append(
    mldIcon('photo'),
    el('b', '', '先体验一跳，即刻出片'),
    el('span', '', '落地后这里冲印 900×1200 高清典藏海报，实拍俯冲帧一键保存分享。'),
  )
  posterLeft.append(preview, empty)
  const posterRight = el('div', 'mld-bng-poster__right')
  const sealRow = el('div', 'mld-bng-sealrow')
  const seal = el('div', 'mld-bng-seal', '—')
  const sealMeta = el('div', 'mld-bng-sealmeta')
  const metaTitle = el('b', '', '尚未起跳')
  const metaRank = el('span', '')
  const metaSub = el('em', '')
  sealMeta.append(metaTitle, metaRank, metaSub)
  sealRow.append(seal, sealMeta)
  const statsWrap = el('div', 'mld-bng-stats')
  const statDefs = ['总分', '离水面', '峰值过载', '穿环'] as const
  const statVals: HTMLElement[] = []
  for (const label of statDefs) {
    const cell = el('div', 'mld-bng-stat')
    const v = el('b', '', '—')
    cell.append(v, el('span', '', label))
    statVals.push(v)
    statsWrap.append(cell)
  }
  const framesWrap = el('div', 'mld-bng-frames')
  const frameBtns: {btn: HTMLButtonElement; state: HTMLElement}[] = []
  for (const f of BUNGEE_FRAMES) {
    const b = el('button', 'mld-bng-frame')
    b.type = 'button'
    const st = el('span', '')
    b.append(el('i', `mld-bng-frame__sw mld-bng-frame__sw--${f.id}`), el('b', '', f.name), st)
    b.addEventListener('click', () => callbacks.onPickFrame(f.id))
    frameBtns.push({btn: b, state: st})
    framesWrap.append(b)
  }
  const highsRow = el('div', 'mld-bng-highs')
  highsRow.hidden = true
  highsRow.append(el('span', 'mld-bng-highs__label', '本跳高光印记'))
  const highChips: HTMLElement[] = []
  const HIGH_VARIANTS = ['', ' mld-bng-high--red', ' mld-bng-high--brass'] as const
  for (let i = 0; i < 3; i++) {
    const chip = el('span', `mld-bng-high${HIGH_VARIANTS[i]}`)
    chip.hidden = true
    highChips.push(chip)
    highsRow.append(chip)
  }
  const actions = el('div', 'mld-bng-actions')
  const saveBtn = el('button', 'mld-bng-btn mld-bng-btn--red')
  saveBtn.type = 'button'
  saveBtn.innerHTML = `${iconSvg('download')}<span>保存高清海报</span>`
  saveBtn.addEventListener('click', () => callbacks.onDownloadPoster())
  const copyBtn = el('button', 'mld-bng-btn mld-bng-btn--brass')
  copyBtn.type = 'button'
  copyBtn.innerHTML = `${iconSvg('copy')}<span>复制炫耀战报</span>`
  copyBtn.addEventListener('click', () => callbacks.onCopyShare())
  actions.append(saveBtn, copyBtn)
  const posterNote = el('div', 'mld-bng-note')
  posterRight.append(sealRow, statsWrap, framesWrap, highsRow, actions, posterNote)
  pagePoster.append(posterLeft, posterRight)

  /* Tab 2 跃迁选档 */
  const pageTiers = el('div', 'mld-bng-page mld-bng-tierspage')
  pageTiers.hidden = true
  const daily = el('div', 'mld-bng-daily')
  const dailyMain = el('div', 'mld-bng-daily__main')
  const dailyText = el('b', '')
  const dailyReward = el('span', 'mld-bng-daily__reward')
  dailyMain.append(mldIcon('ride'), dailyText, dailyReward)
  const dailySub = el('div', 'mld-bng-daily__sub')
  const dailyStreak = el('span', 'mld-bng-daily__streak')
  const dailyRank = el('span', 'mld-bng-daily__rank')
  dailySub.append(dailyStreak, dailyRank)
  daily.append(dailyMain, dailySub)
  const tierGrid = el('div', 'mld-bng-tiergrid')
  const tierCards: {btn: HTMLButtonElement; state: HTMLElement}[] = []
  BUNGEE_TIERS.forEach((t, i) => {
    const b = el('button', 'mld-bng-tiercard')
    b.type = 'button'
    const top = el('div', 'mld-bng-tiercard__top')
    top.append(
      el('span', 'mld-bng-tier__key', `${i + 1}`),
      el('b', '', t.name),
      el('span', 'mld-bng-tiercard__cost', t.cost === 0 ? '免费' : `${t.cost} 券`),
    )
    const mult = el('div', 'mld-bng-tiercard__mult')
    mult.append(document.createTextNode(`${t.rewardMult.toFixed(1)}×`), el('small', '', '结算倍率'))
    const st = el('div', 'mld-bng-tiercard__state')
    b.append(top, mult, el('div', 'mld-bng-tiercard__feat', TIER_FEATS[t.id]), st)
    b.addEventListener('click', () => callbacks.onSelectTier(t.id))
    tierCards.push({btn: b, state: st})
    tierGrid.append(b)
  })
  const tierHint = el('div', 'mld-bng-tierhint')
  pageTiers.append(daily, tierGrid, tierHint)

  /* Tab 3 拖尾与图鉴 */
  const pageGear = el('div', 'mld-bng-page mld-bng-gear')
  pageGear.hidden = true
  const gearLeft = el('div', 'mld-bng-gear__left')
  gearLeft.append(el('div', 'mld-bng-colhead', '空中尾焰'))
  const trailsWrap = el('div', 'mld-bng-trails')
  const trailRows: {btn: HTMLButtonElement; sub: HTMLElement; state: HTMLElement}[] = []
  for (const t of BUNGEE_TRAILS) {
    const b = el('button', 'mld-bng-trail')
    b.type = 'button'
    const dots = el('span', 'mld-bng-trail__dots')
    for (const c of t.colors) {
      const dot = el('i', '')
      dot.style.background = hex(c)
      dots.append(dot)
    }
    const meta = el('span', 'mld-bng-trail__meta')
    const sub = el('span', '')
    meta.append(el('b', '', t.name), sub)
    const st = el('span', 'mld-bng-trail__state')
    b.append(dots, meta, st)
    b.addEventListener('click', () => callbacks.onPickTrail(t.id))
    trailRows.push({btn: b, sub, state: st})
    trailsWrap.append(b)
  }
  gearLeft.append(trailsWrap)
  const gearRight = el('div', 'mld-bng-gear__right')
  gearRight.append(el('div', 'mld-bng-colhead', '极跃高光图鉴'))
  const albumWrap = el('div', 'mld-bng-album')
  const albumCells: {cell: HTMLElement; reward: HTMLElement; seal: HTMLElement}[] = []
  for (const a of BUNGEE_ALBUM) {
    const cell = el('div', 'mld-bng-albumcell')
    const reward = el('em', '')
    const sealEl = el('span', 'mld-bng-albumcell__seal', '已达成')
    sealEl.hidden = true
    cell.append(el('b', '', a.title), el('span', '', a.condText), reward, sealEl)
    albumCells.push({cell, reward, seal: sealEl})
    albumWrap.append(cell)
  }
  gearRight.append(albumWrap)
  pageGear.append(gearLeft, gearRight)

  /* Tab 4 英雄榜 */
  const pageBoard = el('div', 'mld-bng-page mld-bng-board')
  pageBoard.hidden = true
  const boardHead = el('div', 'mld-bng-board__head')
  boardHead.append(
    el('span', '', '名次'),
    el('span', '', '勇者'),
    el('span', '', '最佳总分'),
    el('span', '', '极限贴水'),
  )
  boardHead.children[2].setAttribute('style', 'text-align:right')
  boardHead.children[3].setAttribute('style', 'text-align:right')
  const rowsWrap = el('div', 'mld-bng-board__rows')
  const boardRows: {
    row: HTMLElement
    rank: HTMLElement
    name: HTMLElement
    title: HTMLElement
    score: HTMLElement
    clear: HTMLElement
  }[] = []
  for (let i = 0; i < 8; i++) {
    const row = el('div', 'mld-bng-row')
    row.hidden = true
    const rank = el('span', 'mld-bng-row__rank')
    const name = el('span', 'mld-bng-row__name')
    const nameText = document.createTextNode('')
    const titleSmall = el('small', '')
    name.append(nameText, titleSmall)
    const score = el('span', 'mld-bng-row__score')
    const clear = el('span', 'mld-bng-row__clear')
    row.append(rank, name, score, clear)
    boardRows.push({row, rank, name, title: titleSmall, score, clear})
    rowsWrap.append(row)
  }
  const boardFoot = el('div', 'mld-bng-board__foot')
  pageBoard.append(boardHead, rowsWrap, boardFoot)

  body.append(pagePoster, pageTiers, pageGear, pageBoard)
  panel.append(head, body)
  mount.append(hud, gauge, shutter, mask)

  const pages: Record<PavilionTab, HTMLElement> = {
    poster: pagePoster,
    tiers: pageTiers,
    gear: pageGear,
    board: pageBoard,
  }

  function setTab(t: PavilionTab): void {
    for (const [id, page] of Object.entries(pages)) show(page, id === t)
    for (const [id, btn] of tabBtns) btn.classList.toggle('is-on', id === t)
  }

  /* ── 冲印馆渲染（低频，缓存引用逐项写） ── */
  function renderPavilion(): void {
    if (!data) return
    const d = data
    const p = d.profile
    setText(headBal, `${d.balance}`)

    /* Tab 1 */
    const run = d.latestRun
    if (d.posterCanvas !== lastPoster) {
      lastPoster = d.posterCanvas
      const g = preview.getContext('2d')
      if (g) {
        g.clearRect(0, 0, 900, 1200)
        if (d.posterCanvas) g.drawImage(d.posterCanvas, 0, 0, 900, 1200)
      }
    }
    show(preview, !!d.posterCanvas)
    show(empty, !d.posterCanvas)
    setText(seal, run ? run.grade : '—')
    seal.classList.toggle('is-low', !run || run.grade.length === 1)
    setText(metaTitle, run ? `「${run.title}」` : '尚未起跳')
    setText(metaRank, `勇气段位 · ${d.rank.name}`)
    setText(
      metaSub,
      run
        ? `${run.night ? '星河夜场' : '碧湖日场'} · ${bungeeTier(run.tier).name} · 获券 +${run.ticketsWon}${d.profile.streak > 1 ? ` · 连跳 ×${d.profile.streak}` : ''}`
        : '完成一跳后解锁全部战绩与冲印',
    )
    setText(statVals[0], run ? `${run.score}` : '—')
    setText(statVals[1], run ? `${Math.round(run.clearanceM * 100)}cm` : '—')
    setText(statVals[2], run ? `${run.peakG.toFixed(1)}G` : '—')
    setText(statVals[3], run ? `${run.ringsHit}/5` : '—')
    BUNGEE_FRAMES.forEach((f, i) => {
      const {btn, state} = frameBtns[i]
      const unlocked = p.unlockedFrames.includes(f.id)
      const equipped = p.equippedFrame === f.id
      btn.classList.toggle('is-on', equipped)
      btn.classList.toggle('is-locked', !unlocked)
      setText(state, equipped ? '使用中' : unlocked ? '已解锁' : f.cost === 0 ? '免费' : `${f.cost} 券解锁`)
    })
    saveBtn.disabled = !d.posterCanvas
    copyBtn.disabled = !run
    setText(posterNote, run ? `认证编号 ${run.serialNo} · 900×1200 高清竖幅` : '起跳落地后自动抓拍俯冲高光帧')
    const marks: string[] = []
    if (run) {
      if (run.ringsHit >= 5) marks.push('五环全穿')
      if (run.clearanceM < 0.3) marks.push(`${run.clearanceM.toFixed(2)}m 神贴`)
      if (p.streak > 1) marks.push(`连跳 ×${(1 + 0.1 * Math.min(5, p.streak)).toFixed(1)}`)
      if (run.netProfit > 0) marks.push(`净赚 +${run.netProfit} 券`)
      if (marks.length === 0) marks.push(`${run.grade} 级认证`)
    }
    show(highsRow, marks.length > 0)
    highChips.forEach((chip, i) => {
      show(chip, i < marks.length)
      if (i < marks.length) setText(chip, marks[i])
    })

    /* Tab 2 */
    setText(dailyText, d.daily.text)
    setText(dailyReward, p.dailyDone ? '✓ 已达成' : `+${d.daily.rewardTickets} 券`)
    dailyReward.classList.toggle('is-done', p.dailyDone)
    setText(dailyStreak, `连跳热度 ×${(1 + 0.1 * Math.min(5, p.streak)).toFixed(1)}`)
    setText(dailyRank, d.rank.name)
    let anyPoor = false
    BUNGEE_TIERS.forEach((t, i) => {
      const {btn, state} = tierCards[i]
      const selected = p.selectedTier === t.id
      const poor = t.cost > d.balance
      if (poor) anyPoor = true
      btn.classList.toggle('is-on', selected)
      btn.classList.toggle('is-poor', poor && !selected)
      setText(state, selected ? '当前选择 · 起跳即生效' : poor ? `还差 ${t.cost - d.balance} 券` : '点击选择')
    })
    show(tierHint, anyPoor)
    if (anyPoor) setText(tierHint, '余券不足 · 园内小游戏赢券最快')

    /* Tab 3 */
    BUNGEE_TRAILS.forEach((t, i) => {
      const {btn, sub, state} = trailRows[i]
      const unlocked = p.unlockedTrails.includes(t.id)
      const equipped = p.equippedTrail === t.id
      const rankFree = d.rank.index >= t.unlockRank
      btn.classList.toggle('is-on', equipped)
      btn.classList.toggle('is-locked', !unlocked)
      setText(
        sub,
        unlocked
          ? '已解锁 · 空中尾焰'
          : rankFree
            ? `段位达成可免费解锁`
            : `${t.cost} 券直解 · 或段位「${BUNGEE_RANKS[t.unlockRank].name}」免费`,
      )
      setText(
        state,
        equipped ? '装备中' : unlocked ? '装备' : rankFree || t.cost === 0 ? '免费解锁' : `${t.cost} 券解锁`,
      )
    })
    BUNGEE_ALBUM.forEach((a, i) => {
      const {cell, reward, seal: sealEl} = albumCells[i]
      const unlocked = p.albumUnlocked.includes(a.id)
      cell.classList.toggle('is-locked', !unlocked)
      sealEl.hidden = !unlocked
      setText(reward, unlocked ? `奖励 +${a.rewardTickets} 券已入袋` : `达成回报 +${a.rewardTickets} 券`)
    })

    /* Tab 4 */
    const rows = d.leaderboard.slice(0, 8)
    let playerIdx = -1
    rows.forEach((r, i) => {
      const refs = boardRows[i]
      show(refs.row, true)
      refs.row.classList.toggle('is-you', r.isPlayer)
      if (r.isPlayer) playerIdx = i
      setText(refs.rank, `${i + 1}`)
      if (refs.name.firstChild) refs.name.firstChild.textContent = r.name
      setText(refs.title, r.title)
      setText(refs.score, `${r.score}`)
      setText(refs.clear, r.clearanceM >= 9 ? '—' : `${Math.round(r.clearanceM * 100)}cm`)
    })
    for (let i = rows.length; i < 8; i++) show(boardRows[i].row, false)
    if (playerIdx > 0) {
      const above = rows[playerIdx - 1]
      const gap = Math.max(1, above.score - rows[playerIdx].score + 1)
      setText(boardFoot, `距超越第 ${playerIdx} 名「${above.name}」仅差 ${gap} 分 · 再来一跳！`)
    } else if (playerIdx === 0) {
      setText(boardFoot, '你已登顶兴安之巅 · 守住王座，等待挑战者！')
    } else {
      setText(boardFoot, '完成首跳即可登上英雄榜 · 全园勇者等你亮相')
    }
  }

  /* ── Esc 关闭 ── */
  let offKeys: (() => void) | null = null

  function closePavilion(): void {
    if (!open) return
    open = false
    show(mask, false)
    offKeys?.()
    offKeys = null
  }

  return {
    setRideHud(view: BungeeRideHudView | null): void {
      if (disposed) return
      if (!view) {
        show(hud, false)
        tierbar.classList.add('is-off')
        show(gauge, false)
        show(shutter, false)
        return
      }
      const st = view.state
      /* 状态牌 */
      show(hud, true)
      setText(hudPhaseText, view.phaseLabel ?? (st ? PHASE_NAMES[st.phase] : view.stage === 'seating' ? '登塔就绪' : '准备起跳'))
      setText(hudAltNum, st ? st.altitudeM.toFixed(1) : (view.altM ?? 63).toFixed(1))
      setText(hudG, st ? `${st.gForce.toFixed(1)}G` : '0.0G')
      setText(hudCombo, `×${st ? Math.max(1, st.combo) : 1}`)
      show(hudCombo, !!st && st.combo >= 2)
      setText(hudScore, `${st ? st.score : 0}`)

      /* 档位签：一经起跳收起 */
      const wantTiers = view.canPickTier
      tierbar.classList.toggle('is-off', !wantTiers)
      show(hudBal, wantTiers)
      // 起跳前（含台口选档）不摆 0.0G / 0 分
      show(hudRow, !!st && !wantTiers)
      if (wantTiers) {
        setText(balNum, `${view.balance}`)
        BUNGEE_TIERS.forEach((t, i) => {
          tierBtns[i].classList.toggle('is-on', t.id === view.tierId)
          tierBtns[i].classList.toggle('is-poor', t.cost > view.balance && t.id !== view.tierId)
        })
      }

      /* 时机准星尺 */
      let mode: GaugeMode | null = null
      if (st) {
        if (st.phase === 'ledge') mode = 'leap'
        else if (st.waterWindow) mode = 'kiss'
        else if (st.stuntWindow) mode = 'stunt'
      }
      if (mode) {
        show(gauge, true)
        if (mode !== gaugeMode) {
          gaugeMode = mode
          gauge.setAttribute('aria-label', `F ${GAUGE_LABELS[mode]}`)
          const lo = mode === 'leap' ? 0.42 : mode === 'kiss' ? 0.64 : 0.3
          const hi = mode === 'leap' ? 0.58 : mode === 'kiss' ? 1.0 : 0.7
          sweet.style.left = `${lo * RAIL_SPAN}px`
          sweet.style.width = `${(hi - lo) * RAIL_SPAN}px`
        }
        const pos = mode === 'kiss' ? (st as BungeeState).waterSweet : (st as BungeeState).pulsePos
        const px = Math.round(pos * RAIL_SPAN)
        if (px !== lastNeedleX) {
          needle.style.transform = `translateX(${px}px)`
          lastNeedleX = px
        }
        const inSweet =
          mode === 'leap'
            ? (st as BungeeState).inPulseSweet
            : mode === 'kiss'
              ? (st as BungeeState).waterSweet >= 0.64
              : true
        gauge.classList.toggle('is-sweet', inSweet)
      } else {
        show(gauge, false)
        gaugeMode = null
      }

      /* 快门取景闪光 */
      const flashOn = view.shutterFlash > 0.01 || !!view.captureLabel
      show(shutter, flashOn)
      if (flashOn) {
        const f = Math.round(Math.min(1, Math.max(0, view.shutterFlash)) * 100) / 100
        if (f !== lastFlash) {
          flash.style.opacity = `${f * 0.85}`
          lastFlash = f
        }
        show(stamp, !!view.captureLabel)
        if (view.captureLabel) setText(stamp, view.captureLabel)
      }
    },

    openPavilion(d: BungeePavilionData, t: PavilionTab = 'poster'): void {
      if (disposed) return
      data = d
      setTab(t)
      renderPavilion()
      if (!open) {
        open = true
        show(mask, true)
        offKeys?.()
        offKeys = claimKeys('pacific.bungee', {
          tier: 'panel',
          active: () => open,
          close: () => {
            callbacks.onClosePavilion()
            closePavilion()
          },
        })
      }
    },

    updatePavilion(d: BungeePavilionData): void {
      if (disposed) return
      data = d
      if (open) renderPavilion()
    },

    closePavilion,

    get pavilionOpen(): boolean {
      return open
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      closePavilion()
      hud.remove()
      gauge.remove()
      shutter.remove()
      mask.remove()
      offKeys?.()
      offKeys = null
      if (ownStyle) style?.remove()
      style = null
      data = null
      lastPoster = null
    },
  }
}
