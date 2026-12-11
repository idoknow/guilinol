/**
 * 福满云天 · 双态界面（L2 · DOM）。
 *
 * 一态「乘坐中」：左上游戏匾同位（14 / 88）一块 236px 珐琅蓝板 —— 福印 + 阶段整行 + 连击分与灯阶 + 全阁共鸣金线 + 节拍黄铜准星。
 * 二态「出口签卡」：居中瓷白票根弹板，左预览右切页（本签 / 请灯 / 百福册），单屏固定视口、零整页滚动。
 * 只用笑满天 --mld-* 令牌（自带别名回退，挂 body 也不掉色）；零 backdrop-filter；指针只落在弹板本体，其余透传 3D 画布。
 * dispose 摘净 style 与 DOM；Node（无 document）下返回空实现，调用不抛错。
 */
import { FESTIVAL_COST, FESTIVAL_DURATION_S, LANTERN_OFFERINGS, RARITY_LABELS, RESEAL_COST } from './rules.ts'
import type { FumanMilestones, LanternTierId, SealRarity } from './rules.ts'
import { renderBlessingPoster } from './poster.ts'
import type { PosterInput } from './poster.ts'
import { claimKeys } from '../../../keys.ts'

export interface FumanRideHudState {
  active: boolean
  chapterLabel: string
  score: number
  combo: number
  /** 全阁共鸣 0..1。 */
  houseQi: number
  goldenAura: boolean
  /** 节拍准星亮度 0..1。 */
  beatGlow: number
  inBeatWindow: boolean
  inBellWindow: boolean
  bellStruck: boolean
  tierLabel: string
}

export interface FumanModalState {
  open: boolean
  tab: 'slip' | 'lantern' | 'album'
  poster: PosterInput | null
  balance: number
  armedTier: LanternTierId
  freeVouchers: number
  pityEpic: number
  pityEpicMax: number
  pityLegend: number
  pityLegendMax: number
  festivalLeftS: number
  streakDays: number
  seals: ReadonlyArray<{
    id: string
    code: string
    name: string
    sealChar: string
    rarity: SealRarity
    rarityLabel: string
    count: number
    accentHex: number
  }>
  milestones: FumanMilestones
  notice: string | null
}

export interface FumanPanelCallbacks {
  onClose(): void
  onTab(tab: 'slip' | 'lantern' | 'album'): void
  onDownloadPoster(): void
  onReseal(): void
  onSelectTier(tier: LanternTierId): void
  onFestival(): void
}

export interface FumanPanel {
  setRideHud(s: FumanRideHudState | null): void
  setModal(s: FumanModalState | null): void
  isModalOpen(): boolean
  dispose(): void
}

export type FumanTab = FumanModalState['tab']

const STYLE_ID = 'mld-fuman-style'
const TABS: readonly { id: FumanTab; label: string }[] = [
  { id: 'slip', label: '本签' },
  { id: 'lantern', label: '请灯' },
  { id: 'album', label: '百福册' },
]
const TIERS: readonly LanternTierId[] = ['plain', 'gilded', 'dragon']
const TIER_MARK: Readonly<Record<LanternTierId, string>> = { plain: '素', gilded: '鎏', dragon: '龙' }
const hex = (c: number): string => `#${(c >>> 0).toString(16).padStart(6, '0')}`

const CSS = `
.mld-fm-hud,
.mld-fm-layer {
  --fm-navy: var(--mld-navy, #1c2b55);
  --fm-navy-d: var(--mld-navy-d, #101934);
  --fm-navy-soft: var(--mld-navy-soft, #47527a);
  --fm-cream: var(--mld-cream, #f7edd5);
  --fm-cream-hi: var(--mld-cream-hi, #fff8e8);
  --fm-cream-2: var(--mld-cream-2, #e4d2a8);
  --fm-cream-line: var(--mld-cream-line, rgba(28, 43, 85, 0.16));
  --fm-cream-line-strong: var(--mld-cream-line-strong, rgba(28, 43, 85, 0.34));
  --fm-cream-fill: var(--mld-cream-fill, rgba(28, 43, 85, 0.07));
  --fm-red: var(--mld-red, #cf3a2b);
  --fm-red-hi: var(--mld-red-hi, #dc4a3a);
  --fm-red-d: var(--mld-red-d, #962619);
  --fm-brass: var(--mld-brass, #cfa14a);
  --fm-bulb: var(--mld-bulb, #ffe6a0);
  --fm-mustard: var(--mld-mustard, #e8aa36);
  --fm-on-plate: var(--mld-on-plate, #f7edd5);
  --fm-on-plate-2: var(--mld-on-plate-2, rgba(247, 237, 213, 0.74));
  --fm-on-plate-3: var(--mld-on-plate-3, rgba(247, 237, 213, 0.46));
  --fm-line: var(--mld-line, rgba(247, 237, 213, 0.16));
  --fm-line-strong: var(--mld-line-strong, rgba(247, 237, 213, 0.34));
  --fm-fill: var(--mld-fill, rgba(247, 237, 213, 0.08));
  --fm-fill-2: var(--mld-fill-2, rgba(247, 237, 213, 0.14));
  --fm-scrim: var(--mld-scrim, rgba(16, 25, 52, 0.56));
  --fm-r: var(--mld-r, 10px);
  --fm-r-paper: var(--mld-r-paper, 10px);
  --fm-rule: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5);
  --fm-drop: var(--mld-drop, 0 3px 0 #101934);
  --fm-lift: var(--mld-shadow-lift, 0 4px 0 #101934, 0 16px 36px rgba(16, 25, 52, 0.34));
  --fm-rivets: var(--mld-rivets, none);
  --fm-font: var(--mld-font, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif);
  --fm-disp: var(--mld-disp, "Hiragino Sans GB", "PingFang SC", sans-serif);
  --fm-num: var(--mld-num, "Rockwell", "American Typewriter", Georgia, serif);
  --fm-song: "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif;
  --fm-ease: var(--mld-ease, cubic-bezier(0.2, 0.8, 0.2, 1));
  --fm-fast: var(--mld-fast, 0.15s);
  --fm-slow: var(--mld-slow, 0.32s);
  font-family: var(--fm-font);
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}
.mld-fm-hud [hidden],
.mld-fm-layer [hidden] { display: none !important; }

/* 一态：乘坐中珐琅蓝板（避让中庭视野，不接指针）。 */
.mld-fm-hud {
  position: absolute;
  left: calc(14px + env(safe-area-inset-left));
  top: calc(88px + env(safe-area-inset-top));
  width: 236px;
  box-sizing: border-box;
  padding: 8px 10px 8px;
  border-radius: var(--fm-r);
  background: var(--fm-rivets), var(--fm-navy);
  box-shadow: var(--fm-rule), var(--fm-drop);
  color: var(--fm-on-plate);
  pointer-events: none;
  animation: mld-fm-rise var(--fm-slow) var(--fm-ease) both;
}
.mld-fm-hud[data-aura="1"] {
  box-shadow: inset 0 0 0 3px var(--fm-navy), inset 0 0 0 4.5px var(--fm-brass), var(--fm-drop);
}
.mld-fm-hud__head { display: flex; align-items: center; gap: 7px; }
.mld-fm-hud__seal,
.mld-fm__seal {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--fm-red);
  color: var(--fm-cream);
  box-shadow: inset 0 0 0 1.5px var(--fm-brass), inset 0 0 0 3px var(--fm-red), inset 0 0 0 4px var(--fm-cream);
  font: 700 12px / 1 var(--fm-disp);
}
.mld-fm-hud__chapter {
  overflow: hidden;
  font: 700 15px / 1.2 var(--fm-disp);
  letter-spacing: 0.08em;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mld-fm-hud__tier {
  margin-left: auto;
  font: 500 12px / 1 var(--fm-font);
  color: var(--fm-mustard);
  white-space: nowrap;
}
.mld-fm-hud__score { display: flex; align-items: baseline; gap: 8px; margin: 5px 0 0 2px; }
.mld-fm-hud__num {
  font: 700 26px / 1 var(--fm-num);
  font-variant-numeric: tabular-nums;
  color: var(--fm-bulb);
}
.mld-fm-hud__combo { font: 600 13px / 1 var(--fm-num); color: var(--fm-on-plate-2); }
.mld-fm-hud__qi {
  position: relative;
  height: 3px;
  margin: 7px 0 0;
  border-radius: 2px;
  background: var(--fm-fill-2);
  overflow: hidden;
}
.mld-fm-hud__qi i {
  position: absolute;
  inset: 0;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--fm-brass), var(--fm-bulb));
  transform-origin: left;
  will-change: transform;
}
.mld-fm-hud__beat { position: relative; height: 16px; margin-top: 6px; }
.mld-fm-hud__reticle {
  position: absolute;
  left: 50%;
  top: 1px;
  width: 14px;
  height: 14px;
  margin-left: -7px;
  box-sizing: border-box;
  border: 1.5px solid var(--fm-brass);
  border-radius: 50%;
  opacity: 0;
}
.mld-fm-hud__reticle::before,
.mld-fm-hud__reticle::after {
  content: '';
  position: absolute;
  background: var(--fm-brass);
}
.mld-fm-hud__reticle::before { left: 50%; top: -4px; bottom: -4px; width: 1px; margin-left: -0.5px; }
.mld-fm-hud__reticle::after { top: 50%; left: -4px; right: -4px; height: 1px; margin-top: -0.5px; }
.mld-fm-hud__reticle[data-hot="1"] {
  border-color: var(--fm-bulb);
  box-shadow: 0 0 8px rgba(255, 230, 160, 0.7);
}
.mld-fm-hud__reticle[data-hot="1"]::before,
.mld-fm-hud__reticle[data-hot="1"]::after { background: var(--fm-bulb); }
.mld-fm-hud__bell {
  position: absolute;
  right: 0;
  top: 0;
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  border: 1.5px solid var(--fm-brass);
  border-radius: 50%;
  font: 700 10px / 1 var(--fm-disp);
  color: var(--fm-brass);
}
.mld-fm-hud__bell[data-struck="1"] { background: var(--fm-brass); color: var(--fm-navy); }

/* 二态：出口瓷白票根弹板。 */
.mld-fm-layer {
  position: fixed;
  inset: 0;
  z-index: 46;
  display: grid;
  place-items: center;
  pointer-events: none;
}
.mld-fm-scrim { position: absolute; inset: 0; background: var(--fm-scrim); pointer-events: none; }
.mld-fm {
  position: relative;
  width: min(640px, 92vw);
  max-height: min(520px, 84vh);
  max-height: min(520px, 84dvh);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: 12px 14px 13px;
  border-radius: var(--fm-r-paper);
  background: var(--fm-rivets), var(--fm-cream);
  box-shadow: var(--fm-rule), var(--fm-lift);
  color: var(--fm-navy);
  pointer-events: auto;
  overflow: hidden;
  animation: mld-fm-rise var(--fm-slow) var(--fm-ease) both;
}
.mld-fm__head { display: flex; align-items: center; gap: 8px; flex: none; }
.mld-fm__title { font: 700 18px / 1 var(--fm-disp); letter-spacing: 0.12em; }
.mld-fm__serial { font: 600 13px / 1 var(--fm-num); color: var(--fm-navy-soft); font-variant-numeric: tabular-nums; }
.mld-fm__fest {
  padding: 3px 7px;
  border: 1.5px solid var(--fm-red);
  border-radius: 5px;
  font: 700 12px / 1 var(--fm-num);
  color: var(--fm-red);
  white-space: nowrap;
}
.mld-fm__close {
  margin-left: auto;
  height: 30px;
  padding: 0 11px;
  border: 1.5px solid var(--fm-cream-line-strong);
  border-radius: 7px;
  background: var(--fm-cream-fill);
  color: var(--fm-navy);
  font: 600 13px / 1 var(--fm-font);
  letter-spacing: 0.08em;
  cursor: pointer;
  transition: background var(--fm-fast) var(--fm-ease), transform var(--fm-fast) var(--fm-ease);
}
.mld-fm__close:hover { background: var(--fm-cream-2); }
.mld-fm__close:active { transform: scale(0.97); }
.mld-fm__body {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  gap: 14px;
  margin-top: 11px;
  min-height: 0;
  flex: 1;
}
.mld-fm__left { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.mld-fm__shot {
  flex: none;
  width: 224px;
  height: 299px;
  border: 1.5px solid var(--fm-navy);
  border-radius: 6px;
  background: var(--fm-cream-hi);
  box-shadow: 0 2px 0 rgba(28, 43, 85, 0.28);
  overflow: hidden;
}
.mld-fm__shot canvas { display: block; width: 100%; height: 100%; }
.mld-fm__side { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.mld-fm__tabs { display: flex; gap: 6px; flex: none; }
.mld-fm__tab {
  height: 30px;
  padding: 0 13px;
  border: 1.5px solid var(--fm-cream-line-strong);
  border-radius: 7px;
  background: transparent;
  color: var(--fm-navy);
  font: 600 14px / 1 var(--fm-disp);
  letter-spacing: 0.1em;
  cursor: pointer;
  transition: background var(--fm-fast) var(--fm-ease), color var(--fm-fast) var(--fm-ease);
}
.mld-fm__tab:hover { background: var(--fm-cream-fill); }
.mld-fm__tab[aria-selected="true"] {
  background: var(--fm-navy);
  border-color: var(--fm-navy);
  color: var(--fm-cream);
  box-shadow: inset 0 0 0 1.5px var(--fm-brass);
}
.mld-fm__pane { flex: 1 1 auto; min-height: 0; margin-top: 10px; overflow-y: auto; }
.mld-fm__notice {
  flex: none;
  margin: 6px 0 0;
  font: 600 12px / 1.4 var(--fm-font);
  color: var(--fm-red);
  letter-spacing: 0.04em;
}
.mld-fm__foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 9px;
  padding-top: 9px;
  border-top: 1.5px dashed var(--fm-cream-line-strong);
}
.mld-fm__bal { margin-right: auto; font: 500 12px / 1 var(--fm-font); color: var(--fm-navy-soft); white-space: nowrap; }
.mld-fm__bal b { font: 700 17px / 1 var(--fm-num); color: var(--fm-navy); font-variant-numeric: tabular-nums; }
.mld-fm__act,
.mld-fm__act2 {
  height: 36px;
  padding: 0 13px;
  border-radius: 8px;
  font: 700 14px / 1 var(--fm-disp);
  letter-spacing: 0.06em;
  white-space: nowrap;
  cursor: pointer;
  transition: transform var(--fm-fast) var(--fm-ease), background var(--fm-fast) var(--fm-ease);
}
.mld-fm__act {
  border: 1.5px solid var(--fm-red-d);
  background: var(--fm-red);
  color: var(--fm-cream);
  box-shadow: 0 2px 0 var(--fm-red-d);
}
.mld-fm__act:hover { background: var(--fm-red-hi); }
.mld-fm__act2 {
  border: 1.5px solid var(--fm-navy);
  background: transparent;
  color: var(--fm-navy);
  box-shadow: 0 2px 0 rgba(28, 43, 85, 0.24);
}
.mld-fm__act2:hover { background: var(--fm-cream-fill); }
.mld-fm__act:active,
.mld-fm__act2:active { transform: translateY(2px) scale(0.98); box-shadow: none; }
.mld-fm__act:disabled,
.mld-fm__act2:disabled {
  background: var(--fm-cream-fill);
  border-color: var(--fm-cream-line-strong);
  color: var(--fm-navy-soft);
  box-shadow: none;
  opacity: 1;
  cursor: default;
  transform: none;
}
.mld-fm__act:focus-visible,
.mld-fm__act2:focus-visible,
.mld-fm__tab:focus-visible,
.mld-fm__close:focus-visible,
.mld-fm-tier:focus-visible { outline: 2px solid var(--fm-red); outline-offset: 2px; }

/* 本签 */
.mld-fm-slip__name { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mld-fm-slip__char {
  flex: none;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: linear-gradient(135deg, var(--fm-red-hi), var(--fm-red-d));
  color: var(--fm-cream);
  box-shadow: inset 0 0 0 2px var(--fm-red), inset 0 0 0 3px rgba(247, 237, 213, 0.72);
  font: 700 15px / 1 var(--fm-song);
}
.mld-fm-slip__name b {
  overflow: hidden;
  font: 700 19px / 1.2 var(--fm-disp);
  letter-spacing: 0.06em;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mld-fm-slip__rare {
  flex: none;
  padding: 2px 7px;
  border: 1.5px solid var(--fm-red);
  border-radius: 4px;
  font: 700 12px / 1.3 var(--fm-disp);
  color: var(--fm-red);
  letter-spacing: 0.1em;
}
.mld-fm-slip__poem {
  margin: 9px 0 0;
  padding: 8px 10px 8px 12px;
  border-left: 2px solid var(--fm-red);
  border-radius: 0 7px 7px 0;
  background: var(--fm-cream-hi);
  box-shadow: inset 0 0 0 1px var(--fm-cream-line);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 10px;
}
.mld-fm-slip__poem p { margin: 0; font: 600 17px / 1.45 var(--fm-song); letter-spacing: 0.16em; white-space: nowrap; }
.mld-fm-slip__meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 9px; }
.mld-fm-slip__meta div {
  padding: 7px 8px 8px;
  border: 1.5px solid var(--fm-cream-line);
  border-radius: 7px;
  background: var(--fm-cream-hi);
  text-align: center;
}
.mld-fm-slip__meta span {
  display: block;
  font: 500 11px / 1 var(--fm-font);
  color: var(--fm-navy-soft);
  letter-spacing: 0.08em;
  white-space: nowrap;
}
.mld-fm-slip__meta b {
  display: block;
  margin-top: 5px;
  font: 700 17px / 1 var(--fm-num);
  color: var(--fm-navy);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.mld-fm-slip__meta div:last-child b { font: 700 13px / 1.3 var(--fm-disp); color: var(--fm-red); }

/* 请灯 */
.mld-fm-lan { display: grid; gap: 6px; }
.mld-fm-tier {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  height: 44px;
  padding: 0 10px 0 8px;
  border: 1.5px solid var(--fm-cream-line-strong);
  border-radius: 8px;
  background: var(--fm-cream-hi);
  color: var(--fm-navy);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--fm-fast) var(--fm-ease), background var(--fm-fast) var(--fm-ease);
}
.mld-fm-tier:hover { border-color: var(--fm-navy-soft); }
.mld-fm-tier[aria-pressed="true"] {
  border-color: var(--fm-navy);
  background: var(--fm-navy);
  color: var(--fm-cream);
  box-shadow: inset 0 0 0 1.5px var(--fm-brass);
}
.mld-fm-tier__mark {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 5px;
  background: var(--fm-red);
  color: var(--fm-cream);
  font: 700 14px / 1 var(--fm-disp);
}
.mld-fm-tier[aria-pressed="true"] .mld-fm-tier__mark { background: var(--fm-brass); color: var(--fm-navy); }
.mld-fm-tier__name { overflow: hidden; font: 700 14px / 1.2 var(--fm-disp); letter-spacing: 0.06em; white-space: nowrap; text-overflow: ellipsis; }
.mld-fm-tier__name em {
  display: block;
  overflow: hidden;
  font: 500 11px / 1.4 var(--fm-font);
  font-style: normal;
  letter-spacing: 0.02em;
  white-space: nowrap;
  text-overflow: ellipsis;
  opacity: 0.72;
}
.mld-fm-tier__cost { font: 700 13px / 1 var(--fm-num); white-space: nowrap; }
.mld-fm-voucher { margin: 1px 0 0; font: 600 12px / 1.4 var(--fm-font); color: var(--fm-red); }
.mld-fm-festbar {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 6px;
  padding: 6px 9px;
  border: 1.5px dashed var(--fm-cream-line-strong);
  border-radius: 7px;
  font: 500 12px / 1.4 var(--fm-font);
  color: var(--fm-navy-soft);
}
.mld-fm-festbar b {
  flex: none;
  font: 700 12px / 1.3 var(--fm-disp);
  color: var(--fm-navy);
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.mld-fm-festbar span { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.mld-fm-festbar[data-live="1"] {
  border-style: solid;
  border-color: var(--fm-brass);
  background: rgba(207, 161, 74, 0.14);
  color: var(--fm-navy);
}
.mld-fm-festbar[data-live="1"] b { color: var(--fm-red); }
.mld-fm-pity { display: grid; gap: 5px; margin-top: 3px; }
.mld-fm-pity div { display: grid; grid-template-columns: 62px minmax(0, 1fr) 44px; align-items: center; gap: 7px; }
.mld-fm-pity span { font: 500 12px / 1.3 var(--fm-font); color: var(--fm-navy-soft); }
.mld-fm-pity em { font: 700 12px / 1.3 var(--fm-num); font-style: normal; text-align: right; font-variant-numeric: tabular-nums; }
.mld-fm-pity i { position: relative; height: 5px; border-radius: 3px; background: var(--fm-cream-fill); overflow: hidden; }
.mld-fm-pity i b {
  position: absolute;
  inset: 0;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--fm-brass), var(--fm-mustard));
  transform-origin: left;
}
.mld-fm-pity div[data-full="1"] em { color: var(--fm-red); }

/* 百福册 */
.mld-fm-album__top { display: flex; align-items: center; gap: 8px; font: 600 13px / 1 var(--fm-font); color: var(--fm-navy-soft); }
.mld-fm-album__top b { font: 700 16px / 1 var(--fm-num); color: var(--fm-navy); }
.mld-fm-album__top i { position: relative; flex: 1; height: 5px; border-radius: 3px; background: var(--fm-cream-fill); overflow: hidden; }
.mld-fm-album__top i b { position: absolute; inset: 0; background: var(--fm-red); transform-origin: left; }
.mld-fm-album__ms { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 7px; }
.mld-fm-album__ms div {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 4px;
  border: 1.5px solid var(--fm-cream-line);
  border-radius: 7px;
  font: 500 11px / 1.3 var(--fm-font);
  color: var(--fm-navy-soft);
  white-space: nowrap;
}
.mld-fm-album__ms i {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  border: 1.5px solid var(--fm-cream-line-strong);
}
.mld-fm-album__ms b { font: 700 11px / 1.3 var(--fm-num); }
.mld-fm-album__ms div[data-on="1"] {
  border-color: var(--fm-brass);
  background: rgba(207, 161, 74, 0.14);
  box-shadow: inset 0 0 0 1px rgba(255, 230, 160, 0.5);
  color: var(--fm-navy);
  font-weight: 600;
}
.mld-fm-album__ms div[data-on="1"] i { background: var(--fm-brass); border-color: var(--fm-brass); }
.mld-fm-album__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 8px; }
.mld-fm-cell {
  position: relative;
  display: grid;
  place-items: center;
  height: 54px;
  border: 1.5px solid var(--fm-cream-line);
  border-radius: 7px;
  background: var(--fm-cream-hi);
  color: var(--fm-navy);
}
.mld-fm-cell b { font: 700 22px / 1 var(--fm-song); }
.mld-fm-cell span { position: absolute; left: 5px; top: 3px; font: 600 9px / 1 var(--fm-num); opacity: 0.6; }
.mld-fm-cell em {
  position: absolute;
  right: 4px;
  bottom: 2px;
  font: 700 10px / 1 var(--fm-num);
  font-style: normal;
  color: var(--fm-red);
}
.mld-fm-cell[data-own="0"] { background: var(--fm-cream-fill); border-style: dashed; color: var(--fm-navy-soft); }
.mld-fm-cell[data-own="0"] b { opacity: 0.34; }
.mld-fm-cell[data-own="1"] { box-shadow: inset 3px 0 0 var(--fm-cell-accent, var(--fm-brass)); }

@keyframes mld-fm-rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
html[data-input-mode="touch"] .mld-fm__close,
html[data-input-mode="touch"] .mld-fm__tab,
html[data-input-mode="touch"] .mld-fm__act,
html[data-input-mode="touch"] .mld-fm__act2 { min-height: 42px; }
html[data-input-mode="touch"] .mld-fm-tier { min-height: 46px; }
@media (max-width: 640px) {
  .mld-fm { width: 94vw; padding: 10px 11px 11px; }
  .mld-fm__body { grid-template-columns: 132px minmax(0, 1fr); gap: 10px; }
  .mld-fm__shot { width: 132px; height: 176px; }
  .mld-fm__act, .mld-fm__act2 { padding: 0 9px; font-size: 13px; }
  .mld-fm-slip__name b { font-size: 16px; }
  .mld-fm-slip__poem { padding: 6px 8px 6px 10px; gap: 3px 8px; }
  .mld-fm-slip__poem p { font-size: 15px; letter-spacing: 0.1em; }
  .mld-fm-slip__meta { grid-template-columns: 1fr; gap: 4px; }
  .mld-fm-slip__meta div { display: flex; align-items: baseline; justify-content: space-between; padding: 5px 8px; text-align: left; }
  .mld-fm-slip__meta b { margin-top: 0; font-size: 14px; }
  .mld-fm-slip__meta div:last-child b { font-size: 12px; }
  .mld-fm-album__ms span { display: none; }
  .mld-fm-cell { height: 46px; }
  .mld-fm-cell b { font-size: 19px; }
}
@media (max-width: 430px) {
  .mld-fm__body { grid-template-columns: 104px minmax(0, 1fr); gap: 9px; }
  .mld-fm__shot { width: 104px; height: 139px; }
  .mld-fm__foot { flex-wrap: wrap; }
  .mld-fm__bal { width: 100%; margin: 0 0 2px; }
  .mld-fm__tab { padding: 0 9px; font-size: 13px; }
  .mld-fm-tier { grid-template-columns: 22px minmax(0, 1fr) auto; gap: 6px; padding: 0 7px 0 6px; }
  .mld-fm-tier__mark { width: 22px; height: 22px; font-size: 12px; }
  .mld-fm-tier__name { font-size: 13px; }
}
@media (max-height: 620px) {
  .mld-fm__shot { width: 150px; height: 200px; }
  .mld-fm__body { grid-template-columns: 150px minmax(0, 1fr); }
  .mld-fm-tier { height: 38px; }
  .mld-fm-cell { height: 44px; }
  .mld-fm-slip__poem p { font-size: 15px; line-height: 1.35; }
  .mld-fm-slip__meta b { font-size: 15px; }
  .mld-fm__pane { margin-top: 7px; }
}
@media (max-height: 520px) {
  .mld-fm { padding: 8px 10px 9px; }
  .mld-fm__title { font-size: 15px; }
  .mld-fm__close { padding: 0 9px; font-size: 12px; }
  .mld-fm__body { grid-template-columns: 128px minmax(0, 1fr); margin-top: 7px; }
  .mld-fm__shot { width: 128px; height: 170px; }
  .mld-fm__tab { padding: 0 9px; font-size: 12px; }
  .mld-fm__pane { margin-top: 6px; }
  .mld-fm-tier__name em { display: none; }
  .mld-fm-voucher { display: none; }
  .mld-fm-pity { gap: 4px; margin-top: 2px; }
  .mld-fm-pity div { grid-template-columns: 52px minmax(0, 1fr) 40px; }
  .mld-fm-pity span, .mld-fm-pity em { font-size: 11px; }
  .mld-fm-slip__name b { font-size: 16px; }
  .mld-fm-slip__poem { margin-top: 6px; }
  .mld-fm-slip__poem p { font-size: 13px; line-height: 1.3; }
  .mld-fm-slip__meta { margin-top: 6px; gap: 4px; }
  .mld-fm-slip__meta div { padding: 4px 6px 5px; }
  .mld-fm-slip__meta b { margin-top: 2px; font-size: 13px; }
  .mld-fm-slip__meta div:last-child b { font-size: 11px; }
  .mld-fm-festbar { padding: 4px 7px; font-size: 11px; }
  .mld-fm-album__ms { gap: 4px; margin-top: 5px; }
  .mld-fm-album__ms div { padding: 3px 3px; }
  .mld-fm-album__grid { gap: 4px; margin-top: 6px; }
  .mld-fm-cell { height: 34px; }
  .mld-fm-cell b { font-size: 16px; }
  .mld-fm__notice { margin-top: 4px; font-size: 11px; }
  .mld-fm__foot { margin-top: 6px; padding-top: 6px; }
  .mld-fm__act, .mld-fm__act2 { font-size: 12px; }
  .mld-fm__close,
  .mld-fm__tab,
  .mld-fm__act,
  .mld-fm__act2,
  .mld-fm-tier { min-height: 42px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-fm-hud, .mld-fm { animation: none; }
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const noop: FumanPanel = {
  setRideHud() {},
  setModal() {},
  isModalOpen: () => false,
  dispose() {},
}

/** 挂点：园区 HUD（.mld-ui .mld-park）→ .mld-ui → body；不在浏览器时返回空实现。 */
export function createFumanPanel(cb: FumanPanelCallbacks, host?: HTMLElement | null): FumanPanel {
  if (typeof document === 'undefined') return noop
  const mount = (): HTMLElement =>
    host ??
    document.querySelector<HTMLElement>('.mld-ui .mld-park') ??
    document.querySelector<HTMLElement>('.mld-ui') ??
    document.body

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  // ---- 一态：乘坐中 ----
  const hud = el('div', 'mld-fm-hud')
  hud.setAttribute('role', 'group')
  const hudHead = el('div', 'mld-fm-hud__head')
  const hudSeal = el('span', 'mld-fm-hud__seal', '福')
  const hudChapter = el('b', 'mld-fm-hud__chapter')
  const hudTier = el('span', 'mld-fm-hud__tier')
  hudHead.append(hudSeal, hudChapter)
  const hudScore = el('div', 'mld-fm-hud__score')
  const hudNum = el('b', 'mld-fm-hud__num')
  const hudCombo = el('span', 'mld-fm-hud__combo')
  hudScore.append(hudNum, hudCombo, hudTier)
  const hudQi = el('div', 'mld-fm-hud__qi')
  const hudQiBar = el('i', '')
  hudQi.append(hudQiBar)
  const hudBeat = el('div', 'mld-fm-hud__beat')
  const reticle = el('span', 'mld-fm-hud__reticle')
  const bell = el('span', 'mld-fm-hud__bell', '钟')
  bell.hidden = true
  hudBeat.append(reticle, bell)
  hud.append(hudHead, hudScore, hudQi, hudBeat)
  hud.hidden = true

  let hudKey = ''
  let qiCache = -1
  let glowCache = -1

  // ---- 二态：出口签卡 ----
  const layer = el('div', 'mld-fm-layer')
  layer.hidden = true
  const scrim = el('div', 'mld-fm-scrim')
  const card = el('section', 'mld-fm')
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-label', '福满云天御赐签卡')
  card.tabIndex = -1

  const head = el('header', 'mld-fm__head')
  const title = el('b', 'mld-fm__title', '御赐签卡')
  const serial = el('span', 'mld-fm__serial')
  const fest = el('span', 'mld-fm__fest')
  fest.hidden = true
  const close = el('button', 'mld-fm__close', '收印')
  close.type = 'button'
  head.append(el('span', 'mld-fm__seal', '福'), title, serial, fest, close)

  const body = el('div', 'mld-fm__body')
  const left = el('div', 'mld-fm__left')
  const shot = el('div', 'mld-fm__shot')
  shot.setAttribute('role', 'img')
  shot.setAttribute('aria-label', '御赐签卡预览')
  const canvas = el('canvas', '')
  shot.append(canvas)
  left.append(shot)

  const side = el('div', 'mld-fm__side')
  const tabs = el('div', 'mld-fm__tabs')
  tabs.setAttribute('role', 'tablist')
  const tabBtns = TABS.map(({ id, label }) => {
    const b = el('button', 'mld-fm__tab', label)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.dataset.tab = id
    b.setAttribute('aria-selected', 'false')
    tabs.append(b)
    return b
  })

  // 本签
  const slipPane = el('div', 'mld-fm__pane')
  slipPane.setAttribute('role', 'tabpanel')
  const slipName = el('div', 'mld-fm-slip__name')
  const slipChar = el('span', 'mld-fm-slip__char', '福')
  const slipNameText = el('b', '')
  const slipRare = el('span', 'mld-fm-slip__rare')
  slipName.append(slipChar, slipNameText, slipRare)
  const poemBox = el('div', 'mld-fm-slip__poem')
  const poemLines = [0, 1, 2, 3].map(() => {
    const p = el('p', '')
    poemBox.append(p)
    return p
  })
  const slipMeta = el('div', 'mld-fm-slip__meta')
  const metaVals = (['共鸣分', '最高连击', '祈福加成'] as const).map(label => {
    const cell = el('div', '')
    const val = el('b', '')
    cell.append(el('span', '', label), val)
    slipMeta.append(cell)
    return val
  })
  slipPane.append(slipName, poemBox, slipMeta)

  // 请灯
  const lanPane = el('div', 'mld-fm__pane')
  lanPane.setAttribute('role', 'tabpanel')
  lanPane.hidden = true
  const lanList = el('div', 'mld-fm-lan')
  const tierBtns = TIERS.map(tier => {
    const spec = LANTERN_OFFERINGS[tier]
    const b = el('button', 'mld-fm-tier')
    b.type = 'button'
    b.dataset.tier = tier
    b.setAttribute('aria-pressed', 'false')
    const name = el('span', 'mld-fm-tier__name')
    const guarantee =
      spec.guaranteedMinRarity > 0 ? `必出${RARITY_LABELS[spec.guaranteedMinRarity]}+` : '常驻祈福'
    name.append(el('span', '', spec.title), el('em', '', `${spec.count} 盏 · ${guarantee}`))
    const cost = el('span', 'mld-fm-tier__cost')
    b.append(el('span', 'mld-fm-tier__mark', TIER_MARK[tier]), name, cost)
    lanList.append(b)
    return { tier, btn: b, cost }
  })
  const voucher = el('p', 'mld-fm-voucher')
  voucher.hidden = true
  const festbar = el('div', 'mld-fm-festbar')
  const festbarTitle = el('b', '')
  const festbarText = el('span', '')
  festbar.append(festbarTitle, festbarText)
  const pity = el('div', 'mld-fm-pity')
  const pityRows = (['绝品保底', '传说保底'] as const).map(label => {
    const row = el('div', '')
    const bar = el('i', '')
    const fill = el('b', '')
    bar.append(fill)
    const num = el('em', '')
    row.append(el('span', '', label), bar, num)
    pity.append(row)
    return { row, fill, num }
  })
  lanPane.append(lanList, voucher, festbar, pity)

  // 百福册
  const albumPane = el('div', 'mld-fm__pane')
  albumPane.setAttribute('role', 'tabpanel')
  albumPane.hidden = true
  const albumTop = el('div', 'mld-fm-album__top')
  const albumNum = el('b', '')
  const albumBar = el('i', '')
  const albumFill = el('b', '')
  albumBar.append(albumFill)
  albumTop.append(el('span', '', '百福集印'), albumNum, albumBar)
  const albumMs = el('div', 'mld-fm-album__ms')
  const msRows = (
    [
      ['cranePattern', '3 印', '青玉鹤纹'],
      ['grandChime', '6 印', '金钟齐鸣'],
      ['phoenixRain', '12 印', '万灯朝凤'],
    ] as const
  ).map(([key, num, label]) => {
    const row = el('div', '')
    row.title = `${num} · ${label}`
    row.append(el('i', ''), el('b', '', num), el('span', '', label))
    albumMs.append(row)
    return { key, row }
  })
  const grid = el('div', 'mld-fm-album__grid')
  albumPane.append(albumTop, albumMs, grid)

  const notice = el('p', 'mld-fm__notice')
  notice.hidden = true
  const foot = el('div', 'mld-fm__foot')
  const bal = el('span', 'mld-fm__bal')
  const balNum = el('b', '', '0')
  bal.append(document.createTextNode('奖券 '), balNum)
  const act = el('button', 'mld-fm__act')
  act.type = 'button'
  const act2 = el('button', 'mld-fm__act2')
  act2.type = 'button'
  foot.append(bal, act, act2)

  side.append(tabs, slipPane, lanPane, albumPane, notice, foot)
  body.append(left, side)
  card.append(head, body)
  layer.append(scrim, card)

  let open = false
  let tab: FumanTab = 'slip'
  let stateTab: FumanTab = 'slip'
  let armed: LanternTierId = 'plain'
  // 请灯页签的本地选中预览：点卡片只改它，点底部主按钮才真正供奉扣券。
  let selected: LanternTierId = 'plain'
  let posterKey = ''
  let albumKey = ''
  let last: FumanModalState | null = null

  const paintTabs = () => {
    tabBtns.forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab ? 'true' : 'false'))
    slipPane.hidden = tab !== 'slip'
    lanPane.hidden = tab !== 'lantern'
    albumPane.hidden = tab !== 'album'
  }

  const tierCost = (tier: LanternTierId, s: FumanModalState): number =>
    tier === 'gilded' && s.freeVouchers > 0 ? 0 : LANTERN_OFFERINGS[tier].cost

  const paintFoot = (s: FumanModalState) => {
    balNum.textContent = String(s.balance)
    const running = s.festivalLeftS > 0
    if (tab === 'lantern') {
      const cost = tierCost(selected, s)
      if (selected === armed) {
        act.textContent = '已供奉'
        act.disabled = true
      } else if (TIERS.indexOf(selected) < TIERS.indexOf(armed)) {
        act.textContent = '已供更高档'
        act.disabled = true
      } else {
        act.textContent = cost > 0 ? `请灯供奉 · ${cost} 券` : '请灯供奉'
        act.disabled = s.balance < cost
      }
      act2.textContent = running ? `盛典进行中 · ${Math.ceil(s.festivalLeftS)}s` : `万福盛典 · ${FESTIVAL_COST} 券`
      act2.disabled = running || s.balance < FESTIVAL_COST
    } else {
      act.textContent = '存签晒图'
      act.disabled = !s.poster
      act2.textContent = `再拓一印 · ${RESEAL_COST} 券`
      act2.disabled = s.balance < RESEAL_COST
    }
  }

  const paintAlbum = (s: FumanModalState) => {
    const key = s.seals.map(x => `${x.id}:${x.count}`).join(',')
    if (key !== albumKey) {
      albumKey = key
      grid.replaceChildren(
        ...s.seals.map(seal => {
          const root = el('div', 'mld-fm-cell')
          root.dataset.own = seal.count > 0 ? '1' : '0'
          root.title = seal.count > 0 ? `${seal.name} · ${seal.rarityLabel} ×${seal.count}` : `${seal.name} · 未集`
          root.style.setProperty('--fm-cell-accent', hex(seal.accentHex))
          root.append(
            el('span', '', seal.code),
            el('b', '', seal.sealChar),
            el('em', '', seal.count > 1 ? `×${seal.count}` : ''),
          )
          return root
        }),
      )
    }
    const total = s.seals.length || 12
    albumNum.textContent = `${s.milestones.albumCount}/${total}`
    albumFill.style.transform = `scaleX(${Math.min(1, s.milestones.albumCount / total)})`
  }

  const paint = (s: FumanModalState) => {
    const p = s.poster
    serial.textContent = p ? `第 ${p.serial} 盏 · ${p.night ? '夜放' : '昼祈'}` : ''
    fest.hidden = s.festivalLeftS <= 0
    if (!fest.hidden) fest.textContent = `盛典 ${Math.ceil(s.festivalLeftS)}s`

    const pk = p ? `${p.serial}|${p.rarity}|${p.score}|${p.combo}|${p.albumCount}|${p.totalLanterns}|${p.night}` : ''
    if (p && pk !== posterKey) {
      posterKey = pk
      renderBlessingPoster(canvas, p)
    }
    shot.hidden = !p
    msRows.forEach(({ key, row }) => {
      row.dataset.on = s.milestones[key] ? '1' : '0'
    })

    slipChar.textContent = p?.sealChar || '福'
    slipNameText.textContent = p?.sealName ?? '—'
    slipRare.textContent = p?.rarityLabel ?? ''
    poemLines.forEach((line, i) => {
      line.textContent = p?.poem[i] ?? ''
    })
    metaVals[0].textContent = p ? String(p.score) : '—'
    metaVals[1].textContent = p ? `×${p.combo}` : '—'
    metaVals[2].textContent = p ? (p.night ? '夜祈·珍绝×2' : `连祈 ${p.streakDays} 日`) : '—'

    if (s.armedTier !== armed) {
      armed = s.armedTier
      selected = s.armedTier
    }
    tierBtns.forEach(({ tier, btn, cost }) => {
      btn.setAttribute('aria-pressed', tier === selected ? 'true' : 'false')
      const c = tierCost(tier, s)
      cost.textContent = c > 0 ? `${c} 券` : tier === 'gilded' && s.freeVouchers > 0 ? '赠券 ×1' : '免费'
    })
    voucher.hidden = s.freeVouchers <= 0
    if (!voucher.hidden) voucher.textContent = `免费鎏金瑞灯券 ×${s.freeVouchers}`
    const festRunning = s.festivalLeftS > 0
    festbar.dataset.live = festRunning ? '1' : '0'
    festbarTitle.textContent = festRunning ? '盛典进行中' : `万福天灯夜盛典 · ${FESTIVAL_COST} 券`
    festbarText.textContent = festRunning
      ? `漫天金灯正升上灵湖 · ${Math.ceil(s.festivalLeftS)}s`
      : `全阁 ${FESTIVAL_DURATION_S}s 百灯星河齐升 · 全园共赏`
    const pityVals: [number, number][] = [
      [s.pityEpic, s.pityEpicMax],
      [s.pityLegend, s.pityLegendMax],
    ]
    pityRows.forEach(({ row, fill, num }, i) => {
      const [v, max] = pityVals[i]
      const m = max > 0 ? max : 1
      fill.style.transform = `scaleX(${Math.min(1, v / m)})`
      num.textContent = `${v}/${m}`
      row.dataset.full = v >= m ? '1' : '0'
    })

    paintAlbum(s)
    notice.hidden = !s.notice
    if (s.notice) notice.textContent = s.notice
    paintTabs()
    paintFoot(s)
  }

  const show = (on: boolean) => {
    if (open === on) return
    open = on
    layer.hidden = !on
    if (on) {
      const root = mount()
      if (layer.parentElement !== root) root.append(layer)
      card.focus({ preventScroll: true })
    }
  }

  const closeNow = () => {
    show(false)
    cb.onClose()
  }

  const offKeys = claimKeys('mantuoluo.fuman', {
    tier: 'panel',
    active: () => open,
    close: () => closeNow(),
  })

  close.addEventListener('click', closeNow)
  tabBtns.forEach(b => {
    b.addEventListener('click', () => {
      const next = b.dataset.tab as FumanTab
      if (next === tab) return
      tab = next
      paintTabs()
      if (last) paintFoot(last)
      cb.onTab(next)
    })
  })
  tierBtns.forEach(({ tier, btn }) => {
    btn.addEventListener('click', () => {
      selected = tier
      tierBtns.forEach(t => t.btn.setAttribute('aria-pressed', t.tier === tier ? 'true' : 'false'))
      if (last) paintFoot(last)
    })
  })
  act.addEventListener('click', () => {
    if (!last) return
    if (tab === 'lantern') cb.onSelectTier(selected)
    else cb.onDownloadPoster()
  })
  act2.addEventListener('click', () => {
    if (!last) return
    if (tab === 'lantern') cb.onFestival()
    else cb.onReseal()
  })

  return {
    setRideHud(s) {
      if (!s || !s.active) {
        hud.remove()
        hudKey = ''
        qiCache = -1
        glowCache = -1
        return
      }
      const root = mount()
      if (hud.parentElement !== root) root.append(hud)
      hud.hidden = false
      const key = `${s.chapterLabel}|${s.tierLabel}|${s.score}|${s.combo}|${s.goldenAura}|${s.inBeatWindow}|${s.inBellWindow}|${s.bellStruck}`
      if (key !== hudKey) {
        hudKey = key
        hudChapter.textContent = s.chapterLabel
        hudTier.textContent = s.tierLabel
        hudNum.textContent = String(s.score)
        hudCombo.textContent = `连击 ×${s.combo}`
        hud.dataset.aura = s.goldenAura ? '1' : '0'
        reticle.dataset.hot = s.inBeatWindow ? '1' : '0'
        bell.hidden = !s.inBellWindow
        bell.dataset.struck = s.bellStruck ? '1' : '0'
        hud.setAttribute('aria-label', `福满云天 ${s.chapterLabel} 共鸣分 ${s.score} 连击 ${s.combo}`)
      }
      const qi = Math.round(Math.min(1, Math.max(0, s.houseQi)) * 100) / 100
      if (qi !== qiCache) {
        qiCache = qi
        hudQiBar.style.transform = `scaleX(${qi})`
      }
      const glow = Math.round(Math.min(1, Math.max(0, s.beatGlow)) * 50) / 50
      if (glow !== glowCache) {
        glowCache = glow
        reticle.style.opacity = String(glow)
      }
    },
    setModal(s) {
      if (!s || !s.open) {
        last = null
        show(false)
        return
      }
      if (s.tab !== stateTab) {
        stateTab = s.tab
        tab = s.tab
      }
      last = s
      show(true)
      paint(s)
    },
    isModalOpen: () => open,
    dispose() {
      offKeys()
      hud.remove()
      layer.remove()
      if (ownStyle) style?.remove()
      last = null
      open = false
    },
  }
}