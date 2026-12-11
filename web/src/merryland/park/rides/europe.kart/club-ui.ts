/**
 * D式漂移俱乐部（L2 · DOM）：固定视口单屏切页卡片（赛事挑战 / 改装车库 / 冠军战报）+
 * 极简竞速 HUD（右上珐琅仪表牌 / 中下三阶漂移充能弧 / 高光短闪 / 发车红灯）+ 赛后瓷白票根结算卡。
 * 100% 复用笑满天 V2-C 珐琅灯牌令牌（--mld-*），自带 <style id="mld-kart-club-style">，dispose 一并摘掉；
 * 不碰 merryland-ui.css，不对活画布做背景模糊（IDOK-297），图标全部 crisp 内联 SVG / 汉字红印章。
 * 无 DOM 的 Node 环境下构造与全部方法安全空转。
 */
import { LIVERIES, RACE_MODES, TRAIL_FX, UPGRADES } from './career.ts'
import type { CareerSnapshot, LiveryId, RaceModeId, RaceSettleReport, TrailFxId, UpgradeKey } from './career.ts'
import { formatLapTime } from './poster.ts'
import { claimKeys } from '../../../keys.ts'

export interface KartHudFrame {
  readonly active: boolean
  readonly speedKmh: number
  readonly rank: number
  readonly field: number
  readonly lap: number
  readonly laps: number
  readonly lapS: number
  readonly driftTier: 0 | 1 | 2 | 3
  readonly charge: number
  readonly boost: boolean
  readonly driftScore: number
  readonly combo: number
  readonly drafting: boolean
  readonly modeLabel: string
  /** 0 = 已发车，1..5 = 红灯数。 */
  readonly countdown: number
  /** 短闪高光，如「完美弹射!」「弯心切线 ×3」。 */
  readonly bannerText: string | null
}

export interface KartClubCallbacks {
  onSelectMode(id: RaceModeId): void
  onPayAndQueue(id: RaceModeId): void
  onBuyOrEquipLivery(id: LiveryId): void
  onBuyOrEquipTrail(id: TrailFxId): void
  onUpgradePart(key: UpgradeKey): void
  onClaimMission(id: string): void
  onDownloadPoster(): void
  onRequestRecharge(shortfall: number): void
  onClose(): void
}

export type KartClubTab = 'race' | 'garage' | 'poster'

export interface KartClubUi {
  setHud(frame: KartHudFrame | null): void
  openClub(snap: CareerSnapshot, latestPosterUrl: string | null, tab?: KartClubTab): void
  showFinishCard(report: RaceSettleReport, posterUrl: string | null): void
  isOpen(): boolean
  close(): void
  refresh(snap: CareerSnapshot, latestPosterUrl: string | null): void
  dispose(): void
}

const STYLE_ID = 'mld-kart-club-style'
const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`
const clamp01 = (v: number): number => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))

const ICONS: Readonly<Record<string, string>> = {
  coin: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="3.4"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 21V3.5M5.5 4h12l-2.5 3.5L17.5 11h-12"/><path d="M9 4v7M13 4v7M5.5 7.5h12" stroke-width="1.2"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10M7.5 10.5L12 15l4.5-4.5M5 19h14"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v6a4 4 0 0 1-8 0V4zM8 5.5H4.5a3.5 3.5 0 0 0 3.6 3.6M16 5.5h3.5a3.5 3.5 0 0 1-3.6 3.6M12 14v3.5M8.5 20h7M10 17.5h4"/></svg>',
  wrench: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5a4 4 0 0 0-5.4 4.9L4 16.5V20h3.5l5.1-5.1a4 4 0 0 0 4.9-5.4L14.6 12l-2.6-2.6 2.5-2.9z"/></svg>',
  ghost: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 20V11a6.5 6.5 0 0 1 13 0v9l-2.2-1.8-2.1 1.8-2.2-1.8L9.8 20l-2.1-1.8L5.5 20z"/><path d="M9.5 10.5h.01M14.5 10.5h.01" stroke-width="2.6"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L5.5 13.5H11L9.5 21 18 10.5h-5.5L13 3z"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.6 2.6M15.4 15.4L18 18M18 6l-2.6 2.6M8.6 15.4L6 18"/></svg>',
  gauge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 17.5a8.5 8.5 0 1 1 15 0M12 14.5l4-5"/><circle cx="12" cy="15" r="1.6"/></svg>',
}
const icon = (name: string): string => ICONS[name] ?? ''

const RARITY_CN: Readonly<Record<string, string>> = { classic: '经典', rare: '稀有', epic: '史诗', legend: '传说' }
const TAB_LABELS: readonly (readonly [KartClubTab, string])[] = [
  ['race', '赛事挑战'],
  ['garage', '改装车库'],
  ['poster', '冠军战报'],
]

const ARC_LEN = Math.PI * 84

const CSS = `
.mld-kart { position: absolute; inset: 0; pointer-events: none; font-family: var(--mld-font); -webkit-font-smoothing: antialiased; }
.mld-kart [hidden] { display: none !important; }
.mld-kart svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.mld-kart button { font-family: inherit; cursor: pointer; border: 0; margin: 0; }
.mld-kart button:focus-visible { outline: var(--mld-focus-w) solid var(--mld-focus); outline-offset: 2px; }

/* ── 竞速 HUD：右上珐琅仪表牌 ── */
.mld-kart-hud {
  position: absolute; right: calc(14px + env(safe-area-inset-right)); top: calc(88px + env(safe-area-inset-top));
  width: 178px; padding: 8px 12px 9px; border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy); box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream); animation: mld-kart-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-kart-hud__mode { font: 600 11px/1 var(--mld-font); letter-spacing: var(--mld-track); color: var(--mld-on-plate-3); padding: 2px 0 4px; }
.mld-kart-hud__main { display: flex; align-items: baseline; gap: 5px; }
.mld-kart-hud__speed { font: 700 40px/1 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-cream-hi, #fff8e8); }
.mld-kart-hud__unit { font: 700 11px/1 var(--mld-caps); letter-spacing: 0.12em; color: var(--mld-on-plate-2); }
.mld-kart-hud__rank { margin-left: auto; font: 700 20px/1 var(--mld-num); color: var(--mld-bulb); }
.mld-kart-hud__sub { display: flex; justify-content: space-between; margin-top: 5px; padding-top: 5px; border-top: 1.5px dashed var(--mld-line-strong); font: 500 13px/1.2 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-on-plate-2); }
.mld-kart-hud__drift { display: flex; align-items: center; gap: 6px; margin-top: 4px; font: 500 13px/1.2 var(--mld-num); color: var(--mld-on-plate-2); }
.mld-kart-hud__combo { color: var(--mld-mustard); font-weight: 700; }
.mld-kart-hud__draft { margin-left: auto; padding: 2px 6px; border-radius: 3px; background: var(--mld-fill-2); color: var(--mld-bulb); font: 600 11px/1 var(--mld-font); letter-spacing: 0.08em; }

/* ── 发车红灯 ── */
.mld-kart-lights {
  position: absolute; left: 50%; top: 15%; transform: translateX(-50%);
  display: flex; gap: 10px; padding: 9px 14px; border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy); box-shadow: var(--mld-rule), var(--mld-drop);
}
.mld-kart-lights i { width: 16px; height: 16px; border-radius: 50%; background: var(--mld-bulb-off); opacity: 0.4; }
.mld-kart-lights i[data-on="1"] { background: var(--mld-red-hi); opacity: 1; box-shadow: 0 0 12px rgba(220,74,58,0.9); }

/* ── 中下三阶漂移充能弧 + 高光短闪 ── */
.mld-kart-charge { position: absolute; left: 50%; bottom: calc(86px + env(safe-area-inset-bottom)); transform: translateX(-50%); width: 210px; text-align: center; }
.mld-kart-charge svg { width: 210px; height: 112px; overflow: visible; }
.mld-kart-charge__banner {
  display: inline-block; margin-bottom: 2px; padding: 5px 14px; border-radius: var(--mld-r-xs);
  background: var(--mld-red); color: var(--mld-cream); box-shadow: var(--mld-drop);
  font: 700 15px/1 var(--mld-disp); letter-spacing: var(--mld-track);
}
.mld-kart-charge__banner.is-flash { animation: mld-kart-flash 1.5s var(--mld-ease) both; }
.mld-kart-charge.is-boost svg { animation: mld-kart-boost 0.5s ease-in-out infinite alternate; }
.mld-kart-charge__combo { font: 700 26px/1 var(--mld-num); fill: var(--mld-bulb); }
.mld-kart-charge__label { font: 700 10px/1 var(--mld-caps); letter-spacing: 0.3em; fill: var(--mld-on-plate-3); }

/* ── 俱乐部单屏卡片 ── */
.mld-kart-club { position: absolute; inset: 0; display: grid; place-items: center; background: var(--mld-scrim); pointer-events: auto; }
.mld-kart-club__card {
  display: flex; flex-direction: column; width: min(760px, calc(100vw - 24px)); height: min(540px, 84dvh);
  overflow: hidden; border-radius: var(--mld-r-paper);
  background: var(--mld-rivets), var(--mld-cream); box-shadow: var(--mld-rule), var(--mld-shadow-lift);
  color: var(--mld-navy); animation: mld-kart-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-kart-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px 8px; flex: none; }
.mld-kart-seal {
  display: grid; place-items: center; width: 30px; height: 30px; border-radius: 5px;
  background: var(--mld-red); color: var(--mld-cream); font: 700 17px/1 var(--mld-disp);
  box-shadow: inset 0 0 0 1.5px rgba(247,237,213,0.55), var(--mld-drop);
}
.mld-kart-title { font: 700 18px/1 var(--mld-disp); letter-spacing: var(--mld-track); }
.mld-kart-license { padding: 4px 8px; border-radius: 4px; background: var(--mld-navy); color: var(--mld-bulb); font: 700 12px/1 var(--mld-num); letter-spacing: 0.06em; }
.mld-kart-balance { margin-left: auto; display: flex; align-items: center; gap: 5px; font: 700 17px/1 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-navy); }
.mld-kart-balance svg { color: var(--mld-brass); }
.mld-kart-x { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 6px; background: var(--mld-cream-fill); color: var(--mld-navy); transition: background var(--mld-fast) var(--mld-ease); }
.mld-kart-x:hover { background: var(--mld-red-wash); color: var(--mld-red); }
.mld-kart-tabs { display: flex; gap: 8px; padding: 0 16px 10px; flex: none; }
.mld-kart-tabs button {
  flex: 1; height: 36px; border-radius: 6px; background: var(--mld-cream-fill); color: var(--mld-navy);
  font: 700 14px/1 var(--mld-disp); letter-spacing: var(--mld-track);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line); transition: background var(--mld-fast) var(--mld-ease), transform var(--mld-press-t) var(--mld-ease-press);
}
.mld-kart-tabs button:hover { background: var(--mld-fill-2); }
.mld-kart-tabs button:active { transform: scale(var(--mld-press)); }
.mld-kart-tabs button[data-on="1"] { background: var(--mld-red); color: var(--mld-cream); box-shadow: var(--mld-drop); }
.mld-kart-body { flex: 1; min-height: 0; padding: 0 16px 14px; }
.mld-kart-cols { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: minmax(0, 1fr); gap: 14px; height: 100%; min-height: 0; }
.mld-kart-col { height: 100%; min-height: 0; overflow-y: auto; padding-right: 4px; scrollbar-width: thin; scrollbar-color: var(--mld-brass) transparent; }
.mld-kart-col::-webkit-scrollbar { width: 7px; }
.mld-kart-col::-webkit-scrollbar-track { background: var(--mld-cream-fill); border-radius: 4px; }
.mld-kart-col::-webkit-scrollbar-thumb { background: var(--mld-brass); border-radius: 4px; }
.mld-kart-col::-webkit-scrollbar-thumb:hover { background: var(--mld-mustard); }
.mld-kart-col h4 { margin: 2px 0 8px; font: 700 12px/1 var(--mld-font); letter-spacing: var(--mld-track-title); color: var(--mld-navy-soft); }

/* 赛事卡 */
.mld-kart-mode {
  display: flex; align-items: center; gap: 10px; width: 100%; min-height: 62px; margin-bottom: 8px; padding: 8px 10px;
  border-radius: 8px; background: var(--mld-cream-hi, #fff8e8); text-align: left; color: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line); transition: box-shadow var(--mld-fast) var(--mld-ease), transform var(--mld-press-t) var(--mld-ease-press);
}
.mld-kart-mode:hover { box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong); }
.mld-kart-mode:active { transform: scale(var(--mld-press)); }
.mld-kart-mode[data-on="1"] { box-shadow: inset 0 0 0 2.5px var(--mld-red); }
.mld-kart-mode__seal { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 6px; background: var(--mld-navy); color: var(--mld-bulb); font: 700 18px/1 var(--mld-disp); flex: none; }
.mld-kart-mode[data-on="1"] .mld-kart-mode__seal { background: var(--mld-red); color: var(--mld-cream); }
.mld-kart-mode__name { display: flex; flex-direction: column; gap: 4px; min-width: 0; font: 700 15px/1.1 var(--mld-disp); }
.mld-kart-mode__name b { font: 500 12px/1.2 var(--mld-font); color: var(--mld-navy-soft); }
.mld-kart-mode__go { margin-left: auto; flex: none; padding: 7px 10px; border-radius: 5px; background: var(--mld-navy); color: var(--mld-cream); font: 700 12px/1 var(--mld-font); }
.mld-kart-mode[data-on="1"] .mld-kart-mode__go { background: var(--mld-red); }
.mld-kart-mode__go[data-lock="1"] { background: var(--mld-teal); }

/* 任务 */
.mld-kart-mission { margin-bottom: 10px; padding: 9px 10px; border-radius: 8px; background: var(--mld-cream-hi, #fff8e8); box-shadow: inset 0 0 0 1.5px var(--mld-cream-line); }
.mld-kart-mission__top { display: flex; justify-content: space-between; gap: 8px; font: 600 13px/1.3 var(--mld-font); }
.mld-kart-mission__top b { color: var(--mld-red); font-family: var(--mld-num); flex: none; }
.mld-kart-bar { height: 7px; margin: 7px 0 6px; border-radius: 4px; background: var(--mld-cream-fill); overflow: hidden; }
.mld-kart-bar i { display: block; height: 100%; border-radius: 4px; background: var(--mld-brass); transition: width var(--mld-slow) var(--mld-ease); }
.mld-kart-mission[data-done="1"] .mld-kart-bar i { background: var(--mld-teal); }
.mld-kart-mission__foot { display: flex; align-items: center; justify-content: space-between; font: 500 12px/1 var(--mld-num); color: var(--mld-navy-soft); }
.mld-kart-claim { padding: 6px 12px; border-radius: 5px; background: var(--mld-red); color: var(--mld-cream); font: 700 12px/1 var(--mld-font); box-shadow: var(--mld-drop); }
.mld-kart-claim:disabled { background: var(--mld-cream-2); color: var(--mld-navy-soft); box-shadow: none; cursor: default; }
.mld-kart-claim:not(:disabled):active { transform: scale(var(--mld-press)); }

/* 车库 */
.mld-kart-item { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 42px; margin-bottom: 6px; padding: 5px 9px; border-radius: 7px; background: var(--mld-cream-hi, #fff8e8); color: var(--mld-navy); text-align: left; box-shadow: inset 0 0 0 1.5px var(--mld-cream-line); transition: box-shadow var(--mld-fast) var(--mld-ease); }
.mld-kart-item:hover { box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong); }
.mld-kart-item[data-on="1"] { box-shadow: inset 0 0 0 2.5px var(--mld-red); }
.mld-kart-swatch { position: relative; width: 30px; height: 22px; border-radius: 4px; flex: none; box-shadow: inset 0 0 0 1px rgba(28,43,85,0.35); overflow: hidden; }
.mld-kart-swatch i { position: absolute; left: 0; right: 0; top: 9px; height: 5px; }
.mld-kart-item__name { min-width: 0; font: 700 13px/1.2 var(--mld-disp); }
.mld-kart-item__name em { font: 500 11px/1 var(--mld-font); font-style: normal; color: var(--mld-navy-soft); margin-left: 5px; }
.mld-kart-item__cost { margin-left: auto; flex: none; font: 700 12px/1 var(--mld-num); color: var(--mld-navy-soft); }
.mld-kart-item[data-on="1"] .mld-kart-item__cost { color: var(--mld-red); }
.mld-kart-chips { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
.mld-kart-chip { display: flex; align-items: center; gap: 6px; min-height: 40px; padding: 5px 8px; border-radius: 7px; background: var(--mld-cream-hi, #fff8e8); color: var(--mld-navy); font: 700 12px/1.2 var(--mld-disp); box-shadow: inset 0 0 0 1.5px var(--mld-cream-line); text-align: left; }
.mld-kart-chip[data-on="1"] { box-shadow: inset 0 0 0 2.5px var(--mld-red); }
.mld-kart-chip i { width: 12px; height: 12px; border-radius: 50%; flex: none; box-shadow: 0 0 6px currentColor; }
.mld-kart-chip span { margin-left: auto; font: 700 11px/1 var(--mld-num); color: var(--mld-navy-soft); flex: none; }
.mld-kart-chip[data-on="1"] span { color: var(--mld-red); }
.mld-kart-up { margin-bottom: 8px; padding: 8px 10px; border-radius: 8px; background: var(--mld-cream-hi, #fff8e8); box-shadow: inset 0 0 0 1.5px var(--mld-cream-line); }
.mld-kart-up__top { display: flex; justify-content: space-between; font: 700 13px/1.2 var(--mld-disp); }
.mld-kart-up__top span { font: 500 11px/1.4 var(--mld-font); color: var(--mld-navy-soft); }
.mld-kart-up__row { display: flex; align-items: center; gap: 8px; margin-top: 7px; }
.mld-kart-lv { display: flex; gap: 4px; }
.mld-kart-lv i { width: 26px; height: 10px; border-radius: 3px; background: var(--mld-cream-fill); box-shadow: inset 0 0 0 1px var(--mld-cream-line); }
.mld-kart-lv i[data-on="1"] { background: var(--mld-brass); box-shadow: inset 0 0 0 1px var(--mld-red-d); }
.mld-kart-upbtn { margin-left: auto; padding: 7px 11px; border-radius: 5px; background: var(--mld-navy); color: var(--mld-cream); font: 700 12px/1 var(--mld-font); box-shadow: var(--mld-drop); white-space: nowrap; }
.mld-kart-upbtn:active { transform: scale(var(--mld-press)); }
.mld-kart-upbtn:disabled { background: var(--mld-teal); box-shadow: none; cursor: default; }
.mld-kart-short { display: flex; align-items: center; gap: 8px; margin-top: 4px; padding: 8px 10px; border-radius: 8px; background: var(--mld-red-wash); box-shadow: inset 0 0 0 1.5px rgba(207,58,43,0.4); font: 700 13px/1.2 var(--mld-font); color: var(--mld-red-d); }
.mld-kart-short button { padding: 7px 10px; border-radius: 5px; font: 700 12px/1 var(--mld-font); }
.mld-kart-short__win { margin-left: auto; background: var(--mld-navy); color: var(--mld-cream); }
.mld-kart-short__pay { background: var(--mld-red); color: var(--mld-cream); box-shadow: var(--mld-drop); }

/* 战报页 */
.mld-kart-posterbox { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; min-height: 0; overflow: hidden; padding: 2px 0; }
.mld-kart-posterbox img { height: 100%; width: auto; max-width: 100%; max-height: 100%; border-radius: 6px; box-shadow: var(--mld-rule), var(--mld-drop); object-fit: contain; }
.mld-kart-posterbox svg { width: 120px; height: 120px; color: var(--mld-navy-soft); opacity: 0.5; }
.mld-kart-stat { display: flex; justify-content: space-between; align-items: baseline; padding: 9px 2px; border-bottom: 1.5px dashed var(--mld-cream-line-strong); font: 600 13px/1.2 var(--mld-font); color: var(--mld-navy-soft); }
.mld-kart-stat b { font: 700 22px/1 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-navy); }
.mld-kart-stat[data-hot="1"] b { color: var(--mld-red); }
.mld-kart-save { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 46px; margin-top: 14px; border-radius: 8px; background: var(--mld-red); color: var(--mld-cream); font: 700 15px/1 var(--mld-disp); letter-spacing: var(--mld-track); box-shadow: var(--mld-drop); transition: transform var(--mld-press-t) var(--mld-ease-press); }
.mld-kart-save:hover { background: var(--mld-red-hi); }
.mld-kart-save:active { transform: scale(var(--mld-press)); }
.mld-kart-note { margin-top: 9px; font: 500 12px/1.5 var(--mld-font); color: var(--mld-navy-soft); }

/* ── 赛后瓷白票根结算卡 ── */
.mld-kart-finish {
  position: absolute; right: calc(16px + env(safe-area-inset-right)); bottom: calc(104px + env(safe-area-inset-bottom));
  width: min(470px, calc(100vw - 24px)); padding: 12px 14px 12px; border-radius: var(--mld-r-paper);
  background: var(--mld-cream); color: var(--mld-navy); pointer-events: auto;
  box-shadow: var(--mld-rule), var(--mld-shadow-lift);
  -webkit-mask: var(--mld-notch); mask: var(--mld-notch);
  animation: mld-kart-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-kart-finish__head { display: flex; align-items: center; gap: 8px; padding: 0 8px 8px; }
.mld-kart-finish__head b { font: 700 16px/1 var(--mld-disp); letter-spacing: var(--mld-track); }
.mld-kart-finish__head .mld-kart-x { margin-left: auto; }
.mld-kart-finish__body { display: grid; grid-template-columns: 96px 1fr; gap: 12px; padding: 0 8px; }
.mld-kart-finish__body img { width: 96px; height: 171px; object-fit: cover; border-radius: 5px; box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong); }
.mld-kart-finish__ph { display: grid; place-items: center; width: 96px; height: 171px; border-radius: 5px; background: var(--mld-navy); color: var(--mld-bulb); }
.mld-kart-finish__ph svg { width: 40px; height: 40px; }
.mld-kart-finish__line { display: flex; gap: 10px; font: 700 15px/1.3 var(--mld-num); font-variant-numeric: tabular-nums; }
.mld-kart-finish__line em { font: 500 12px/1.7 var(--mld-font); font-style: normal; color: var(--mld-navy-soft); }
.mld-kart-finish__rewards { margin-top: 6px; padding-top: 6px; border-top: 1.5px dashed var(--mld-cream-line-strong); font: 500 12px/1.7 var(--mld-font); color: var(--mld-navy-soft); }
.mld-kart-finish__total { display: flex; align-items: baseline; gap: 6px; margin-top: 4px; font: 700 13px/1 var(--mld-font); color: var(--mld-navy-soft); }
.mld-kart-finish__total b { font: 700 28px/1 var(--mld-num); color: var(--mld-red); }
.mld-kart-finish__btns { display: flex; gap: 8px; padding: 10px 8px 0; }
.mld-kart-finish__btns button { flex: 1; min-height: 38px; border-radius: 6px; font: 700 13px/1 var(--mld-disp); letter-spacing: 0.04em; background: var(--mld-navy); color: var(--mld-cream); box-shadow: var(--mld-drop); }
.mld-kart-finish__btns button:active { transform: scale(var(--mld-press)); }
.mld-kart-finish__btns button[data-hot="1"] { background: var(--mld-red); }

html[data-input-mode="touch"] .mld-kart-tabs button { height: 42px; }
html[data-input-mode="touch"] .mld-kart-x { width: 42px; height: 42px; }
html[data-input-mode="touch"] .mld-kart-item, html[data-input-mode="touch"] .mld-kart-chip { min-height: 44px; }
html[data-input-mode="touch"] .mld-kart-claim, html[data-input-mode="touch"] .mld-kart-upbtn { padding: 11px 14px; }
html[data-input-mode="touch"] .mld-kart-finish__btns button { min-height: 44px; }

@media (max-width: 620px) {
  .mld-kart-head { gap: 6px; padding: 10px 12px 6px; }
  .mld-kart-title { font-size: 15px; white-space: nowrap; }
  .mld-kart-license { font-size: 11px; white-space: nowrap; }
  .mld-kart-balance { font-size: 15px; }
  .mld-kart-tabs { gap: 6px; padding: 0 12px 8px; }
  .mld-kart-body { padding: 0 12px 12px; }
  .mld-kart-cols { display: block; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--mld-brass) transparent; }
  .mld-kart-cols::-webkit-scrollbar { width: 7px; }
  .mld-kart-cols::-webkit-scrollbar-track { background: var(--mld-cream-fill); border-radius: 4px; }
  .mld-kart-cols::-webkit-scrollbar-thumb { background: var(--mld-brass); border-radius: 4px; }
  .mld-kart-col { overflow: visible; padding-right: 0; }
  .mld-kart-col + .mld-kart-col { margin-top: 14px; }
  .mld-kart-posterbox { height: auto; padding: 4px 0; }
  .mld-kart-posterbox img { width: min(230px, 72%); max-height: none; }
  .mld-kart-finish { right: 12px; bottom: calc(96px + env(safe-area-inset-bottom)); }
}

@keyframes mld-kart-rise { from { opacity: 0; transform: translateY(var(--mld-rise)); } to { opacity: 1; transform: translateY(0); } }
@keyframes mld-kart-flash { 0% { opacity: 0; transform: scale(0.8); } 12% { opacity: 1; transform: scale(1.06); } 20% { transform: scale(1); } 78% { opacity: 1; } 100% { opacity: 0; transform: translateY(-6px); } }
@keyframes mld-kart-boost { from { opacity: 0.82; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .mld-kart *, .mld-kart { animation: none !important; transition: none !important; } }
`

// ── 渲染片段 ─────────────────────────────────────────────────────────────────

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 海报只接受本地生成的 data:image URL，其余一律按无图兜底。 */
const safeImgUrl = (url: string | null): string | null => (url && url.startsWith('data:image/') ? url : null)

function raceHtml(snap: CareerSnapshot, shortfall: number | null): string {
  const selected = snap.paidMode ?? snap.mode
  const modes = RACE_MODES.map(m => {
    const on = selected === m.id
    const locked = snap.paidMode === m.id
    const go = locked ? '已投币' : m.entryFee > 0 ? `投币 ${m.entryFee} 币` : on ? '已选定' : '选定'
    const sub = `${m.entryFee > 0 ? `${m.entryFee} 币入场` : '免费入场'} · 冠军 ${m.topReward} 币${m.id === 'gold_gp' ? ' · 3倍返奖' : ''}`
    return `<button class="mld-kart-mode" data-act="mode" data-id="${m.id}" data-on="${on ? 1 : 0}">
      <span class="mld-kart-mode__seal">${m.seal}</span>
      <span class="mld-kart-mode__name">${esc(m.name)}<b>${sub}</b></span>
      <span class="mld-kart-mode__go" data-lock="${locked ? 1 : 0}">${go}</span>
    </button>`
  }).join('')
  const missions = snap.missions.map(m => {
    const done = m.progress >= m.target
    const pct = Math.round(clamp01(m.progress / m.target) * 100)
    const btn = m.claimed
      ? '<button class="mld-kart-claim" disabled>已领</button>'
      : `<button class="mld-kart-claim" data-act="claim" data-id="${esc(m.id)}" ${done ? '' : 'disabled'}>领 ${m.reward} 币</button>`
    const prog = m.kind === 'subLap' ? `${done ? '达标' : '未达标'}` : `${Math.min(Math.floor(m.progress), m.target)}/${m.target}`
    return `<div class="mld-kart-mission" data-done="${done ? 1 : 0}">
      <div class="mld-kart-mission__top"><span>${esc(m.label)}</span><b>+${m.reward}</b></div>
      <div class="mld-kart-bar"><i style="width:${pct}%"></i></div>
      <div class="mld-kart-mission__foot"><span>${prog}</span>${btn}</div>
    </div>`
  }).join('')
  const cur = RACE_MODES.find(m => m.id === selected) ?? RACE_MODES[0]
  const ctaText = snap.paidMode === cur.id
    ? `已锁定「${cur.name}」 · 前往发车`
    : cur.entryFee > 0 ? `投币 ${cur.entryFee} 币 · 锁定「${cur.name}」` : `确认「${cur.name}」 · 立即发车`
  const cta = `<button class="mld-kart-save" data-act="mode" data-id="${cur.id}">${icon('flag')}${esc(ctaText)}</button>`
  const short = shortfall !== null
    ? `<div class="mld-kart-short">还差 ${shortfall} 币<button class="mld-kart-short__win" data-act="gowin">去赢大奖赛</button><button class="mld-kart-short__pay" data-act="recharge">充值游戏币</button></div>`
    : ''
  return `<div class="mld-kart-cols">
    <section class="mld-kart-col"><h4>选一场发车</h4>${modes}${cta}${short}</section>
    <section class="mld-kart-col"><h4>今日任务</h4>${missions}</section>
  </div>`
}

function garageHtml(snap: CareerSnapshot, shortfall: number | null): string {
  const liveries = LIVERIES.map(l => {
    const owned = snap.liveries.includes(l.id)
    const on = snap.livery === l.id
    const cost = on ? '已装备' : owned ? '装备' : `${l.cost} 币`
    return `<button class="mld-kart-item" data-act="livery" data-id="${l.id}" data-on="${on ? 1 : 0}">
      <span class="mld-kart-swatch" style="background:${hex(l.primary)}"><i style="background:${hex(l.stripe)}"></i></span>
      <span class="mld-kart-item__name">${esc(l.name)}<em>${RARITY_CN[l.rarity] ?? ''}</em></span>
      <span class="mld-kart-item__cost">${cost}</span>
    </button>`
  }).join('')
  const trails = TRAIL_FX.map(t => {
    const owned = snap.trails.includes(t.id)
    const on = snap.trail === t.id
    const cost = on ? '已装备' : owned ? '装备' : `${t.cost} 币`
    return `<button class="mld-kart-chip" data-act="trail" data-id="${t.id}" data-on="${on ? 1 : 0}">
      <i style="background:${hex(t.sparkA)};color:${hex(t.sparkB)}"></i>${esc(t.name)}<span>${cost}</span>
    </button>`
  }).join('')
  const ups = UPGRADES.map(u => {
    const lv = snap.upgrades[u.key] ?? 0
    const maxed = lv >= u.maxLv
    const blocks = [0, 1, 2].map(i => `<i data-on="${i < lv ? 1 : 0}"></i>`).join('')
    const btn = maxed
      ? '<button class="mld-kart-upbtn" disabled>已满级</button>'
      : `<button class="mld-kart-upbtn" data-act="upgrade" data-id="${u.key}">${u.costs[lv]} 币升级</button>`
    return `<div class="mld-kart-up">
      <div class="mld-kart-up__top">${esc(u.name)}<span>${esc(u.statLabel)}</span></div>
      <div class="mld-kart-up__row"><span class="mld-kart-lv">${blocks}</span>${btn}</div>
    </div>`
  }).join('')
  const short = shortfall !== null
    ? `<div class="mld-kart-short">还差 ${shortfall} 币<button class="mld-kart-short__win" data-act="gowin">去赢大奖赛</button><button class="mld-kart-short__pay" data-act="recharge">充值游戏币</button></div>`
    : ''
  return `<div class="mld-kart-cols">
    <section class="mld-kart-col"><h4>涂装 · 5 款</h4>${liveries}<h4>漂移特效 · 4 款</h4><div class="mld-kart-chips">${trails}</div>${short}</section>
    <section class="mld-kart-col"><h4>性能改装 · 3 级满效</h4>${ups}</section>
  </div>`
}

function posterHtml(snap: CareerSnapshot, posterUrl: string | null): string {
  const url = safeImgUrl(posterUrl)
  const left = url
    ? `<div class="mld-kart-posterbox"><img src="${esc(url)}" alt="9:16 冲线战报海报"></div>`
    : `<div class="mld-kart-posterbox">${icon('flag')}</div>`
  const lap = snap.bestLapS > 0 ? formatLapTime(snap.bestLapS) : '—'
  const rows: readonly (readonly [string, string, boolean])[] = [
    ['历史最快圈', lap, true],
    ['最高时速', snap.bestSpeedKmh > 0 ? `${Math.round(snap.bestSpeedKmh)} km/h` : '—', false],
    ['超越全园', `${snap.percentile.toFixed(1)}%`, true],
    ['胜场 / 总场次', `${snap.wins} / ${snap.races}`, false],
    ['当前连胜', `×${snap.streak}`, false],
  ]
  const stats = rows.map(([k, v, hot]) => `<div class="mld-kart-stat" data-hot="${hot ? 1 : 0}">${k}<b>${v}</b></div>`).join('')
  const note = url ? '' : '<p class="mld-kart-note">完成一场比赛，即可生成专属 9:16 冲线战报大片。</p>'
  return `<div class="mld-kart-cols">
    <section class="mld-kart-col">${left}</section>
    <section class="mld-kart-col"><h4>生涯战报</h4>${stats}
      <button class="mld-kart-save" data-act="poster">${icon('down')}保存 9:16 战报大片</button>${note}
    </section>
  </div>`
}

// ── 工厂 ─────────────────────────────────────────────────────────────────────

export function createKartClubUi(callbacks: KartClubCallbacks): KartClubUi {
  if (typeof document === 'undefined') {
    return {
      setHud() {},
      openClub() {},
      showFinishCard() {},
      isOpen: () => false,
      close() {},
      refresh() {},
      dispose() {},
    }
  }

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const host = document.querySelector<HTMLElement>('.mld-ui .mld-park') ?? document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const root = document.createElement('div')
  root.className = 'mld-kart'
  root.innerHTML = `
    <div class="mld-kart-hud" hidden>
      <div class="mld-kart-hud__mode"></div>
      <div class="mld-kart-hud__main"><b class="mld-kart-hud__speed">0</b><span class="mld-kart-hud__unit">KM/H</span><span class="mld-kart-hud__rank">P1</span></div>
      <div class="mld-kart-hud__sub"><span class="mld-kart-hud__lapn">LAP 1/1</span><span class="mld-kart-hud__lapt">0.00</span></div>
      <div class="mld-kart-hud__drift"><span class="mld-kart-hud__score">漂移 0</span><span class="mld-kart-hud__combo" hidden>×0</span><span class="mld-kart-hud__draft" hidden>尾流</span></div>
    </div>
    <div class="mld-kart-lights" hidden><i></i><i></i><i></i><i></i><i></i></div>
    <div class="mld-kart-charge" hidden>
      <div class="mld-kart-charge__banner" hidden></div>
      <svg viewBox="0 0 200 112" aria-hidden="true">
        <path d="M 16 100 A 84 84 0 0 1 184 100" stroke="var(--mld-navy)" stroke-width="13" fill="none" stroke-linecap="round" opacity="0.85"/>
        <path d="M 16 100 A 84 84 0 0 1 184 100" stroke="var(--mld-line-strong)" stroke-width="7" fill="none" stroke-linecap="round"/>
        <path class="mld-kart-charge__fill" d="M 16 100 A 84 84 0 0 1 184 100" stroke="var(--mld-bulb)" stroke-width="7" fill="none" stroke-linecap="round" stroke-dasharray="0 999"/>
        <path d="M 58 27.5 L 63 36.2 M 142 27.5 L 137 36.2" stroke="var(--mld-cream)" stroke-width="2" opacity="0.6"/>
        <text class="mld-kart-charge__combo" x="100" y="88" text-anchor="middle"></text>
        <text class="mld-kart-charge__label" x="100" y="104" text-anchor="middle">DRIFT</text>
      </svg>
    </div>
    <div class="mld-kart-club" hidden>
      <div class="mld-kart-club__card" role="dialog" aria-label="D式漂移俱乐部">
        <header class="mld-kart-head">
          <span class="mld-kart-seal">漂</span>
          <b class="mld-kart-title">D式漂移俱乐部</b>
          <span class="mld-kart-license"></span>
          <span class="mld-kart-balance">${icon('coin')}<b>0</b></span>
          <button class="mld-kart-x" data-act="close" aria-label="关闭">${icon('x')}</button>
        </header>
        <nav class="mld-kart-tabs">${TAB_LABELS.map(([id, label]) => `<button data-act="tab" data-id="${id}">${label}</button>`).join('')}</nav>
        <div class="mld-kart-body"></div>
      </div>
    </div>
    <div class="mld-kart-finish" hidden></div>
  `
  host.append(root)

  const q = <T extends Element>(sel: string): T => root.querySelector(sel) as T
  const hud = q<HTMLElement>('.mld-kart-hud')
  const hudMode = q<HTMLElement>('.mld-kart-hud__mode')
  const hudSpeed = q<HTMLElement>('.mld-kart-hud__speed')
  const hudRank = q<HTMLElement>('.mld-kart-hud__rank')
  const hudLapN = q<HTMLElement>('.mld-kart-hud__lapn')
  const hudLapT = q<HTMLElement>('.mld-kart-hud__lapt')
  const hudScore = q<HTMLElement>('.mld-kart-hud__score')
  const hudCombo = q<HTMLElement>('.mld-kart-hud__combo')
  const hudDraft = q<HTMLElement>('.mld-kart-hud__draft')
  const lights = q<HTMLElement>('.mld-kart-lights')
  const lampEls = Array.from(lights.querySelectorAll('i'))
  const charge = q<HTMLElement>('.mld-kart-charge')
  const chargeFill = q<SVGPathElement>('.mld-kart-charge__fill')
  const chargeCombo = q<SVGTextElement>('.mld-kart-charge__combo')
  const banner = q<HTMLElement>('.mld-kart-charge__banner')
  const club = q<HTMLElement>('.mld-kart-club')
  const licEl = q<HTMLElement>('.mld-kart-license')
  const balEl = q<HTMLElement>('.mld-kart-balance b')
  const tabBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('.mld-kart-tabs button'))
  const body = q<HTMLElement>('.mld-kart-body')
  const finish = q<HTMLElement>('.mld-kart-finish')

  let snap: CareerSnapshot | null = null
  let posterUrl: string | null = null
  let tab: KartClubTab = 'race'
  let shortfall: number | null = null
  let lastHud: KartHudFrame | null = null
  let lastBanner: string | null = null
  let disposed = false

  const setText = (el: HTMLElement | SVGTextElement, text: string): void => {
    if (el.textContent !== text) el.textContent = text
  }
  const setHidden = (el: HTMLElement, hidden: boolean): void => {
    if (el.hidden !== hidden) el.hidden = hidden
  }

  const renderClub = (): void => {
    if (!snap) return
    setText(licEl, `${snap.license.code} · ${snap.license.title}`)
    setText(balEl, String(Math.floor(snap.balance)))
    for (const b of tabBtns) b.dataset.on = b.dataset.id === tab ? '1' : '0'
    body.innerHTML = tab === 'race' ? raceHtml(snap, shortfall) : tab === 'garage' ? garageHtml(snap, shortfall) : posterHtml(snap, posterUrl)
  }

  const closeClub = (byUser: boolean): void => {
    setHidden(club, true)
    shortfall = null
    if (byUser) callbacks.onClose()
  }

  const renderFinish = (report: RaceSettleReport, posterUrlIn: string | null): void => {
    const url = safeImgUrl(posterUrlIn)
    const rank = lastHud ? `P${lastHud.rank}/${lastHud.field}` : '—'
    const lap = lastHud && lastHud.lapS > 0 ? formatLapTime(lastHud.lapS) : report.newBestLap ? 'PB' : '—'
    const thumb = url
      ? `<img src="${esc(url)}" alt="冲线战报缩略图">`
      : `<div class="mld-kart-finish__ph">${icon('flag')}</div>`
    const parts: string[] = [`名次奖 +${report.placeReward}`]
    if (report.streakBonus > 0) parts.push(`连胜×${report.streak} +${report.streakBonus}`)
    if (report.pbBonus > 0) parts.push(`破纪录 +${report.pbBonus}`)
    if (report.ghostBonus > 0) parts.push(`胜幽灵 +${report.ghostBonus}`)
    finish.innerHTML = `
      <div class="mld-kart-finish__head"><span class="mld-kart-seal">冲</span><b>冲线战报</b>
        <button class="mld-kart-x" data-act="fclose" aria-label="关闭">${icon('x')}</button></div>
      <div class="mld-kart-finish__body">${thumb}
        <div>
          <div class="mld-kart-finish__line"><span>${rank}</span><span>${lap}</span><span>${report.percentile.toFixed(1)}%</span></div>
          <div class="mld-kart-finish__line"><em>名次</em><em>最快圈</em><em>超越全园</em></div>
          <div class="mld-kart-finish__rewards">${parts.join(' · ')}<br>驾照 ${report.license.code} · ${esc(report.license.title)} · 经验 +${report.xpGain}</div>
          <div class="mld-kart-finish__total">奖券收益<b>+${report.total}</b>余额 ${report.balance}</div>
        </div>
      </div>
      <div class="mld-kart-finish__btns">
        <button data-act="poster" data-hot="1">保存大片</button>
        <button data-act="again">再来一局</button>
        <button data-act="togarage">改装车库</button>
      </div>`
    setHidden(finish, false)
  }

  const needCoins = (cost: number): boolean => {
    if (!snap) return false
    if (snap.balance >= cost) return false
    shortfall = Math.ceil(cost - snap.balance)
    renderClub()
    return true
  }

  const onClick = (ev: Event): void => {
    const target = (ev.target as Element | null)?.closest<HTMLElement>('[data-act]')
    if (!target || !root.contains(target)) return
    const act = target.dataset.act ?? ''
    const id = target.dataset.id ?? ''
    if (act === 'close') closeClub(true)
    else if (act === 'fclose') setHidden(finish, true)
    else if (act === 'tab') {
      tab = id as KartClubTab
      shortfall = null
      renderClub()
    } else if (act === 'mode') {
      const m = RACE_MODES.find(x => x.id === id)
      if (!m || !snap) return
      if (m.entryFee === 0) {
        callbacks.onSelectMode(m.id)
        snap = { ...snap, mode: m.id }
        renderClub()
      } else if (snap.paidMode !== m.id) {
        if (needCoins(m.entryFee)) return
        callbacks.onPayAndQueue(m.id)
      }
    } else if (act === 'livery') {
      const l = LIVERIES.find(x => x.id === id)
      if (!l || !snap) return
      if (!snap.liveries.includes(l.id) && needCoins(l.cost)) return
      callbacks.onBuyOrEquipLivery(l.id)
    } else if (act === 'trail') {
      const t = TRAIL_FX.find(x => x.id === id)
      if (!t || !snap) return
      if (!snap.trails.includes(t.id) && needCoins(t.cost)) return
      callbacks.onBuyOrEquipTrail(t.id)
    } else if (act === 'upgrade') {
      const u = UPGRADES.find(x => x.key === id)
      if (!u || !snap) return
      const lv = snap.upgrades[u.key] ?? 0
      if (lv >= u.maxLv) return
      if (needCoins(u.costs[lv])) return
      callbacks.onUpgradePart(u.key)
    } else if (act === 'claim') {
      callbacks.onClaimMission(id)
    } else if (act === 'poster') {
      callbacks.onDownloadPoster()
    } else if (act === 'recharge') {
      callbacks.onRequestRecharge(shortfall ?? 0)
    } else if (act === 'gowin') {
      shortfall = null
      tab = 'race'
      renderClub()
      callbacks.onSelectMode('gold_gp')
    } else if (act === 'again') {
      setHidden(finish, true)
      callbacks.onPayAndQueue(snap?.mode ?? 'standard')
    } else if (act === 'togarage') {
      setHidden(finish, true)
      if (snap) {
        tab = 'garage'
        setHidden(club, false)
        renderClub()
      }
    }
  }

  root.addEventListener('click', onClick)
  const offKeys = claimKeys('europe.kart', {
    tier: 'panel',
    active: () => !finish.hidden || !club.hidden,
    close: () => {
      if (!finish.hidden) setHidden(finish, true)
      else if (!club.hidden) closeClub(true)
    },
  })

  const TIER_COLOR = ['var(--mld-on-plate-3)', 'var(--mld-bulb)', 'var(--mld-mustard)', 'var(--mld-red-hi)'] as const

  return {
    setHud(frame: KartHudFrame | null): void {
      if (disposed) return
      if (!frame || !frame.active) {
        setHidden(hud, true)
        setHidden(lights, true)
        setHidden(charge, true)
        lastBanner = null
        return
      }
      lastHud = frame
      setHidden(hud, false)
      setText(hudMode, frame.modeLabel)
      setText(hudSpeed, String(Math.max(0, Math.round(frame.speedKmh))))
      setText(hudRank, `P${frame.rank}/${frame.field}`)
      setText(hudLapN, `LAP ${frame.lap}/${frame.laps}`)
      setText(hudLapT, frame.lapS > 0 ? frame.lapS.toFixed(2) : '0.00')
      setText(hudScore, `漂移 ${Math.round(frame.driftScore)}`)
      setHidden(hudCombo, frame.combo <= 1)
      if (frame.combo > 1) setText(hudCombo, `×${frame.combo}`)
      setHidden(hudDraft, !frame.drafting)

      const cd = Math.max(0, Math.min(5, Math.round(frame.countdown)))
      setHidden(lights, cd <= 0)
      if (cd > 0) lampEls.forEach((el, i) => (el.dataset.on = i < cd ? '1' : '0'))

      setHidden(charge, cd > 0)
      const c = clamp01(frame.charge)
      chargeFill.setAttribute('stroke-dasharray', `${(c * ARC_LEN).toFixed(1)} 999`)
      chargeFill.setAttribute('stroke', TIER_COLOR[frame.driftTier])
      charge.classList.toggle('is-boost', frame.boost)
      setText(chargeCombo, frame.combo > 1 ? `×${frame.combo}` : '')

      if (frame.bannerText !== lastBanner) {
        lastBanner = frame.bannerText
        if (frame.bannerText) {
          banner.textContent = frame.bannerText
          setHidden(banner, false)
          banner.classList.remove('is-flash')
          void banner.offsetWidth
          banner.classList.add('is-flash')
        } else {
          setHidden(banner, true)
        }
      }
    },

    openClub(s: CareerSnapshot, url: string | null, t: KartClubTab = 'race'): void {
      if (disposed) return
      snap = s
      posterUrl = url
      tab = t
      shortfall = null
      setHidden(finish, true)
      setHidden(club, false)
      renderClub()
    },

    showFinishCard(report: RaceSettleReport, url: string | null): void {
      if (disposed) return
      renderFinish(report, url)
    },

    isOpen(): boolean {
      return !disposed && !club.hidden
    },

    close(): void {
      if (disposed) return
      setHidden(club, true)
      setHidden(finish, true)
      shortfall = null
    },

    refresh(s: CareerSnapshot, url: string | null): void {
      if (disposed) return
      snap = s
      posterUrl = url
      if (!club.hidden) renderClub()
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      root.removeEventListener('click', onClick)
      offKeys()
      root.remove()
      if (ownStyle) style?.remove()
    },
  }
}