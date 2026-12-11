/**
 * 灵湖御舟 UI（L2 · DOM）：码头「登舟选舟签」+ 航行细条 + 纪念画卷弹层 + 宣纸奇遇图鉴。
 *
 * - 只挂 .mld-ui（没有则 document.body），自带 <style id="mld-cruise-style">，dispose 一并摘掉。
 * - 只用笑满天珐琅灯牌令牌（--mld-*）：珐琅藏蓝板 / 宣纸瓷白 / 朱砂红 / 黄铜铆钉；无 backdrop-filter。
 * - 选舟签停靠左上名牌正下方（与 .mld-game 同位），不遮画舫 C 位；画卷弹层为单列画廊 + 珐琅底条。
 * - 图标全为 16×16 单色 line SVG；文本仅在变化时重写，进度线只改 transform，不抖 DOM。
 * - 弹层单屏无滚动；遮罩点击 / Esc 关闭；所有按钮 stopPropagation 防误触相机。
 * - SSR / Node（无 document）返回安全空壳。
 */
import { sayText } from '../../../touch/say.ts'
import type { CruisePostcardResult } from './postcard.ts'
import { claimKeys } from '../../../keys.ts'

export interface CruiseDockView {
  visible: boolean
  selectedTier: 'standard' | 'royal' | 'celestial'
  balance: number
  freeRoyalPasses: number
  codexCount: number
  codexTotal: number
  rankTitle: string
  paddleClaimedToday: boolean
}

export interface CruiseRideBarView {
  visible: boolean
  actLabel: string
  tierName: string
  lanterns: number
  inShotWindow: boolean
  shotTaken: boolean
  canSalvo: boolean
  salvoCost: number
  balance: number
  progress01: number
}

export interface CruisePostcardModalView {
  result: CruisePostcardResult
  tierName: string
  encounterName: string
  encounterRarity: 'N' | 'R' | 'SSR' | 'UR'
  isNewDiscovery: boolean
  bonusTickets: number
  rankTitle: string
  rankUp: boolean
  poem: string
  balance: number
  canUpgradeRoyal: boolean
}

export interface CruiseCodexItem {
  id: string
  name: string
  rarity: 'N' | 'R' | 'SSR' | 'UR'
  unlocked: boolean
  timeHint: string
  poem: string
  rewardTickets: number
}

export interface CruiseCodexModalView {
  rankTitle: string
  nextRankTitle: string | null
  rankProgress01: number
  voyages: number
  totalLanterns: number
  pity: number
  pityMax: number
  balance: number
  freeRoyalPasses: number
  items: readonly CruiseCodexItem[]
}

export interface CruiseUiHandlers {
  onSelectTier(tier: 'standard' | 'royal' | 'celestial'): void
  onFireSalvo(): void
  onOpenCodex(): void
  onCloseModals(): void
  onUpgradeReplay(): void
}

export interface CruiseUi {
  setDock(view: CruiseDockView | null): void
  setRideBar(view: CruiseRideBarView | null): void
  openPostcard(view: CruisePostcardModalView | null): void
  openCodex(view: CruiseCodexModalView | null): void
  isModalOpen(): boolean
  dispose(): void
}

const STYLE_ID = 'mld-cruise-style'
const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'

const RARITY_LABEL: Readonly<Record<CruiseCodexItem['rarity'], string>> = {
  UR: '御赐', SSR: '珍稀', R: '雅遇', N: '清游',
}

const icon = (paths: string) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`

const ICO = {
  boat: icon('<path d="M2.5 10.5h11l-1.8 2.5H4.3z"/><path d="M4.5 10.5V7.5h7v3"/><path d="M3.5 7.5 8 4l4.5 3.5"/>'),
  ticket: icon('<path d="M2 5h12v2.2a1.4 1.4 0 0 0 0 2.6V12H2V9.8a1.4 1.4 0 0 0 0-2.6z"/><path d="M10 5.5v6" stroke-dasharray="1.5 1.6"/>'),
  book: icon('<path d="M8 3.6C6.8 2.7 5 2.6 2.5 2.9v9.6c2.5-.3 4.3-.2 5.5.7 1.2-.9 3-1 5.5-.7V2.9C11 2.6 9.2 2.7 8 3.6z"/><path d="M8 3.6v9.6"/>'),
  lantern: icon('<ellipse cx="8" cy="8" rx="4" ry="4.4"/><path d="M6.2 3.6h3.6M6.2 12.4h3.6M8 12.4v1.8"/>'),
  salvo: icon('<path d="M8 2v2.6M8 11.4V14M2 8h2.6M11.4 8H14M3.9 3.9l1.8 1.8M10.3 10.3l1.8 1.8M12.1 3.9l-1.8 1.8M5.7 10.3l-1.8 1.8"/>'),
  camera: icon('<rect x="2" y="4.5" width="12" height="8.5" rx="1.5"/><circle cx="8" cy="8.7" r="2.3"/><path d="M5.5 4.5 6.5 3h3l1 1.5"/>'),
  save: icon('<path d="M8 2.5v7M5 6.5l3 3 3-3M3 12.5h10"/>'),
  up: icon('<path d="M8 13V3M4 7l4-4 4 4"/>'),
  close: icon('<path d="M4 4l8 8M12 4l-8 8"/>'),
} as const

/** 六种奇遇的淡墨国风线描剪影（64×64 水印，未解锁暗墨 / 已解锁暖金）。 */
const CX_ART: Readonly<Record<string, string>> = {
  breeze: '<path d="M6 22h26a6 6 0 1 0-6-8"/><path d="M10 34h38a7 7 0 1 1-7 9"/><path d="M6 46h20a5 5 0 1 1-5 7"/>',
  lotus: '<path d="M32 12c-5 7-5 15 0 21 5-6 5-14 0-21z"/><path d="M19 21c-1 8 4 15 13 17-1-8-5-14-13-17z"/><path d="M45 21c1 8-4 15-13 17 1-8 5-14 13-17z"/><path d="M12 46c6 4 13 6 20 6s14-2 20-6"/><path d="M18 54c4 2 9 3 14 3s10-1 14-3"/>',
  osmanthus: '<path d="M10 56C22 42 34 28 54 12"/><path d="M28 38c-6-2-10-7-11-13"/><path d="M40 26c2-6 6-10 12-11"/><circle cx="15" cy="21" r="2.4"/><circle cx="21" cy="17" r="2.4"/><circle cx="19" cy="26" r="2.4"/><circle cx="52" cy="12" r="2.4"/><circle cx="46" cy="10" r="2.4"/><circle cx="51" cy="18" r="2.4"/><circle cx="33" cy="31" r="2.4"/><circle cx="38" cy="35" r="2.4"/>',
  koi_leap: '<path d="M16 42C19 26 32 15 47 17c-2 10-11 21-23 25"/><path d="M16 42c-4 2-7 6-8 11 5-1 9-4 12-7"/><circle cx="42" cy="21" r="1.6"/><path d="M31 27c-4 0-8 2-10 5"/><path d="M8 54c4-3 8-3 12 0s8 3 12 0 8-3 12 0 8 3 12 0"/><path d="M50 34l3 3M55 28l3 2"/>',
  hundred_lamps: '<path d="M14 5v7M32 3v9M50 7v6"/><ellipse cx="14" cy="21" rx="7" ry="8"/><ellipse cx="32" cy="25" rx="8" ry="9"/><ellipse cx="50" cy="22" rx="6" ry="7"/><path d="M10 17h8M28 20h8M46 18h8"/><path d="M14 29v6M32 34v7M50 29v6"/><path d="M12 52h40"/>',
  dragon_gala: '<path d="M8 48C12 34 24 30 32 36s14 6 20-4"/><path d="M52 32l8-6M52 32l9 1M56 26l2-7M60 27l4-5"/><circle cx="51" cy="29" r="1.5"/><path d="M16 38l-4-4M26 35l-2-6M38 39l3-5"/><circle cx="12" cy="17" r="3"/><path d="M12 11v-2M12 23v2M6 17H4M20 17h-2"/>',
}

const cxArt = (id: string) =>
  `<svg class="mld-cruise-cx__ink" viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CX_ART[id] ?? CX_ART.breeze}</svg>`

const CSS = `
.mld-cruise-dock,
.mld-cruise-bar {
  position: fixed;
  border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), inset 0 0 0 1px rgba(207, 161, 74, 0.35), var(--mld-drop);
  color: var(--mld-cream);
  font-family: var(--mld-font);
  pointer-events: auto;
  z-index: 52;
}
@keyframes mld-cruise-drop {
  from { opacity: 0; transform: translate(-50%, -8px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@keyframes mld-cruise-slide {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}
.mld-cruise-dock {
  left: calc(14px + env(safe-area-inset-left));
  top: calc(88px + env(safe-area-inset-top));
  width: 276px;
  max-width: calc(100vw - 28px - env(safe-area-inset-left));
  padding: 9px 12px 11px;
  animation: mld-cruise-slide var(--mld-slow) var(--mld-ease) both;
}
.mld-cruise-dock__head {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 22px;
}
.mld-cruise-seal {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  background: var(--mld-red);
  color: var(--mld-cream);
  font: 700 12px / 1 var(--mld-disp);
  flex: none;
}
.mld-cruise-dock__title {
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  white-space: nowrap;
}
.mld-cruise-dock__rank {
  font-size: var(--mld-fs-xs);
  color: var(--mld-on-plate-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mld-cruise-dock__bal {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: 700 var(--mld-fs-sm) / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-bulb);
  white-space: nowrap;
}
.mld-cruise-dock__tiers {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 8px;
}
.mld-cruise-tier {
  appearance: none;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  padding: 0 10px 0 13px;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: var(--mld-r-sm);
  background: var(--mld-fill);
  color: var(--mld-cream);
  font-family: var(--mld-font);
  cursor: pointer;
  transition: border-color var(--mld-fast) var(--mld-ease), background var(--mld-fast) var(--mld-ease), transform var(--mld-press-t) var(--mld-ease-press);
}
.mld-cruise-tier b {
  font: 700 13px / 1 var(--mld-disp);
  letter-spacing: 0.06em;
  white-space: nowrap;
}
.mld-cruise-tier em {
  font: 500 11px / 1 var(--mld-font);
  font-style: normal;
  color: var(--mld-on-plate-2);
  white-space: nowrap;
}
.mld-cruise-tier:hover { border-color: var(--mld-line-hover); }
.mld-cruise-tier:active { transform: scale(var(--mld-press)); }
.mld-cruise-tier[aria-pressed="true"] {
  background: var(--mld-red);
  border-color: var(--mld-brass);
  box-shadow: inset 0 0 0 1px rgba(255, 230, 160, 0.4);
}
.mld-cruise-tier[aria-pressed="true"]::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 6px;
  bottom: 6px;
  width: 3px;
  border-radius: 2px;
  background: var(--mld-bulb);
}
.mld-cruise-tier[aria-pressed="true"] em { color: rgba(247, 237, 213, 0.85); }
.mld-cruise-tier em[data-free="1"] { color: var(--mld-bulb); }
.mld-cruise-dock__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.mld-cruise-codexbtn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--mld-cream);
  font: 600 var(--mld-fs-xs) / 1 var(--mld-font);
  cursor: pointer;
  transition: border-color var(--mld-fast) var(--mld-ease);
}
.mld-cruise-codexbtn:hover { border-color: var(--mld-brass); color: var(--mld-bulb); }
.mld-cruise-dock__paddle {
  margin-left: auto;
  font-size: 11px;
  color: var(--mld-brass);
  white-space: nowrap;
}
.mld-cruise-bar {
  left: 50%;
  transform: translateX(-50%);
  top: calc(52px + env(safe-area-inset-top));
  animation: mld-cruise-drop var(--mld-slow) var(--mld-ease) both;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 12px;
  max-width: min(94vw, 560px);
  overflow: hidden;
}
.mld-cruise-bar[data-window="1"] { box-shadow: var(--mld-rule), var(--mld-drop), 0 0 0 2px var(--mld-bulb); }
.mld-cruise-bar__act {
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: 0.05em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mld-cruise-bar__tier {
  font-size: var(--mld-fs-xs);
  color: var(--mld-on-plate-2);
  white-space: nowrap;
}
.mld-cruise-bar__lamp {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: 700 var(--mld-fs-sm) / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-bulb);
  white-space: nowrap;
}
.mld-cruise-bar__state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--mld-fs-xs);
  color: var(--mld-on-plate-2);
  white-space: nowrap;
}
.mld-cruise-bar[data-window="1"] .mld-cruise-bar__state { color: var(--mld-bulb); }
.mld-cruise-bar[data-shot="1"] .mld-cruise-bar__state { color: var(--mld-brass); }
.mld-cruise-bar__salvo {
  appearance: none;
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border: none;
  border-radius: 6px;
  background: var(--mld-red);
  color: var(--mld-cream);
  font: 700 var(--mld-fs-xs) / 1 var(--mld-font);
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--mld-fast) var(--mld-ease), transform var(--mld-press-t) var(--mld-ease-press), opacity var(--mld-fast) var(--mld-ease);
}
.mld-cruise-bar__salvo::after { content: ''; position: absolute; inset: -8px -6px; }
.mld-cruise-bar__salvo:hover:not(:disabled) { background: var(--mld-red-hi); }
.mld-cruise-bar__salvo:active:not(:disabled) { transform: scale(var(--mld-press)); }
.mld-cruise-bar__salvo:disabled { opacity: 0.45; cursor: default; }
.mld-cruise-key {
  display: inline-grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 3px;
  border: 1px solid var(--mld-brass);
  border-radius: 4px;
  font: 700 10px / 1 var(--mld-num);
  color: var(--mld-bulb);
}
.mld-cruise-bar__prog {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--mld-brass);
  transform-origin: left center;
  transform: scaleX(0);
}
.mld-cruise-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 58px 16px 76px;
  background: rgba(10, 16, 32, 0.78);
  pointer-events: auto;
  animation: mld-cruise-fade var(--mld-fast) var(--mld-ease) both;
}
@keyframes mld-cruise-fade { from { opacity: 0; } to { opacity: 1; } }
.mld-cruise-pc {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 94vw;
  max-height: calc(100dvh - 134px);
  animation: mld-cruise-pop var(--mld-slow) var(--mld-ease) both;
}
@keyframes mld-cruise-pop {
  from { opacity: 0; transform: translateY(10px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.mld-cruise-pc__img {
  height: min(64dvh, 540px, calc(100dvh - 196px));
  aspect-ratio: 9 / 16;
  width: auto;
  max-width: 90vw;
  border: 3px solid var(--mld-brass);
  border-radius: 6px;
  background: var(--mld-navy-d);
  box-shadow: 0 18px 44px rgba(16, 25, 52, 0.5);
  object-fit: cover;
}
.mld-cruise-tray {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(92vw, 440px);
  height: 46px;
  flex: none;
  padding: 0 10px;
  border-radius: var(--mld-r-sm);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), inset 0 0 0 1px rgba(207, 161, 74, 0.35), var(--mld-drop);
}
.mld-cruise-receipt {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  padding: 4px 8px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 4px;
  background: var(--mld-red);
  box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.3);
  color: var(--mld-bulb);
  font: 700 11px / 1.2 var(--mld-disp);
  letter-spacing: 0.04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transform: rotate(-2deg);
}
.mld-cruise-tray__btns {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.mld-cruise-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 36px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1.5px solid transparent;
  font: 700 var(--mld-fs-xs) / 1 var(--mld-font);
  letter-spacing: 0.05em;
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--mld-fast) var(--mld-ease), transform var(--mld-press-t) var(--mld-ease-press), opacity var(--mld-fast) var(--mld-ease);
}
.mld-cruise-btn:active:not(:disabled) { transform: scale(var(--mld-press)); }
.mld-cruise-btn:disabled { opacity: 0.4; cursor: default; }
.mld-cruise-btn--main { background: var(--mld-red); color: var(--mld-cream-hi); box-shadow: 0 2px 0 var(--mld-red-d); }
.mld-cruise-btn--main:hover:not(:disabled) { background: var(--mld-red-hi); }
.mld-cruise-btn--gold { background: transparent; border-color: var(--mld-brass); color: var(--mld-bulb); }
.mld-cruise-btn--gold:hover:not(:disabled) { background: rgba(207, 161, 74, 0.16); }
.mld-cruise-btn--ghost { background: transparent; border-color: var(--mld-line-strong); color: var(--mld-cream); }
.mld-cruise-btn--ghost:hover { background: var(--mld-fill); border-color: var(--mld-line-hover); }
.mld-cruise-x {
  appearance: none;
  position: absolute;
  top: -12px;
  right: -12px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 50%;
  background: var(--mld-navy);
  color: var(--mld-cream);
  cursor: pointer;
}
.mld-cruise-x:hover { border-color: var(--mld-brass); color: var(--mld-bulb); }
.mld-cruise-codex {
  position: relative;
  width: min(94vw, 560px);
  max-height: 92vh;
  padding: 16px 18px 18px;
  border-radius: var(--mld-r-paper);
  background: linear-gradient(168deg, var(--mld-cream-hi), var(--mld-cream) 55%, var(--mld-cream-3));
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong), 0 18px 44px rgba(16, 25, 52, 0.5);
  color: var(--mld-navy);
  overflow: hidden;
  animation: mld-cruise-pop var(--mld-slow) var(--mld-ease) both;
}
.mld-cruise-codex__head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.mld-cruise-codex__seal {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex: none;
  border-radius: 5px;
  background: var(--mld-red);
  box-shadow: inset 0 0 0 2px var(--mld-cream-hi), inset 0 0 0 3.5px var(--mld-red);
  color: var(--mld-cream-hi);
  font: 700 15px / 1.2 ${SERIF};
  text-align: center;
  transform: rotate(-2.5deg);
}
.mld-cruise-codex__rank { flex: 1; min-width: 0; }
.mld-cruise-codex__rank b {
  display: block;
  font: 700 19px / 1.2 ${SERIF};
  letter-spacing: 0.05em;
}
.mld-cruise-codex__track {
  height: 4px;
  margin: 6px 0 4px;
  border-radius: 2px;
  background: rgba(28, 43, 85, 0.14);
  overflow: hidden;
}
.mld-cruise-codex__fill {
  display: block;
  height: 100%;
  background: var(--mld-brass);
  transform-origin: left center;
}
.mld-cruise-codex__next {
  font-size: 11px;
  color: rgba(28, 43, 85, 0.6);
}
.mld-cruise-codex__stats {
  margin: 10px 0 12px;
  padding: 7px 10px;
  border-top: 1.5px solid var(--mld-cream-line);
  border-bottom: 1.5px solid var(--mld-cream-line);
  font: 600 var(--mld-fs-xs) / 1.5 var(--mld-font);
  font-variant-numeric: tabular-nums;
  color: rgba(28, 43, 85, 0.72);
}
.mld-cruise-codex__grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.mld-cruise-cx {
  position: relative;
  min-height: 100px;
  padding: 8px 9px 7px;
  border: 1.5px solid var(--mld-cream-line-strong);
  border-radius: var(--mld-r-sm);
  overflow: hidden;
}
.mld-cruise-cx[data-on="0"] {
  border-color: var(--mld-cream-line);
  background: linear-gradient(160deg, rgba(28, 43, 85, 0.1), rgba(28, 43, 85, 0.03));
}
.mld-cruise-cx__ink {
  position: absolute;
  right: 3px;
  bottom: 3px;
  pointer-events: none;
  color: #3a3128;
  opacity: 0.16;
}
.mld-cruise-cx[data-on="1"] .mld-cruise-cx__ink {
  color: #a8781f;
  opacity: 0.24;
}
.mld-cruise-cx__name {
  display: block;
  font: 700 14px / 1.3 ${SERIF};
  letter-spacing: 0.03em;
  padding-right: 40px;
}
.mld-cruise-cx[data-on="0"] .mld-cruise-cx__name { color: rgba(28, 43, 85, 0.84); }
.mld-cruise-cx__seal {
  position: absolute;
  top: 7px;
  right: 7px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  width: 30px;
  height: 30px;
  border: 1.5px solid currentColor;
  border-radius: 3px;
  transform: rotate(-3deg);
  font-family: ${SERIF};
}
.mld-cruise-cx__seal b { font: 700 10px / 1 ${SERIF}; }
.mld-cruise-cx__seal i { font: 700 8px / 1 var(--mld-num); font-style: normal; letter-spacing: 0.02em; }
.mld-cruise-cx__seal[data-r="UR"] { background: #a8781f; border-color: #a8781f; color: var(--mld-cream-hi); box-shadow: inset 0 0 0 1px var(--mld-cream-hi); }
.mld-cruise-cx__seal[data-r="SSR"] { background: var(--mld-red); border-color: var(--mld-red); color: var(--mld-cream-hi); box-shadow: inset 0 0 0 1px var(--mld-cream-hi); }
.mld-cruise-cx__seal[data-r="R"] { color: var(--mld-red); }
.mld-cruise-cx__seal[data-r="N"] { color: #243b70; }
.mld-cruise-cx[data-on="0"] .mld-cruise-cx__seal { opacity: 0.78; }
.mld-cruise-cx__poem {
  margin: 4px 0 0;
  font: 400 11.5px / 1.45 ${SERIF};
  color: rgba(28, 43, 85, 0.68);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.mld-cruise-cx__hint {
  margin: 4px 0 0;
  font: 500 11px / 1.45 var(--mld-font);
  color: rgba(78, 66, 54, 0.72);
}
.mld-cruise-cx__reward {
  position: absolute;
  left: 9px;
  bottom: 6px;
  font: 700 10px / 1 var(--mld-num);
  color: #8e6222;
}
.mld-cruise-cx[data-on="0"] .mld-cruise-cx__reward { opacity: 0.80; }
.mld-cruise-codex .mld-cruise-x { top: 10px; right: 10px; }
html[data-input-mode="touch"] .mld-cruise-key,
.mld-ui[data-touch="1"] .mld-cruise-key { display: none; }
html[data-input-mode="touch"] .mld-cruise-codexbtn,
.mld-ui[data-touch="1"] .mld-cruise-codexbtn { height: 42px; }
html[data-input-mode="touch"] .mld-cruise-tier,
.mld-ui[data-touch="1"] .mld-cruise-tier { min-height: 42px; }
html[data-input-mode="touch"] .mld-cruise-btn,
.mld-ui[data-touch="1"] .mld-cruise-btn { min-height: 42px; }
html[data-input-mode="touch"] .mld-cruise-x,
.mld-ui[data-touch="1"] .mld-cruise-x { width: 42px; height: 42px; }
@media (max-width: 480px) {
  .mld-cruise-tray { gap: 6px; padding: 0 6px 0 8px; }
  .mld-cruise-tray__btns { gap: 4px; }
  .mld-cruise-btn { padding: 0 7px; font-size: 11px; }
  .mld-cruise-btn svg { display: none; }
  .mld-cruise-receipt { font-size: 10px; padding: 3px 6px; }
}
@media (max-height: 640px) {
  .mld-cruise-cx { min-height: 92px; }
  .mld-cruise-cx__poem { -webkit-line-clamp: 2; }
}
@media (max-height: 480px) {
  .mld-cruise-dock { top: 52px; left: 10px; width: 228px; padding: 6px 8px; gap: 3px; }
  .mld-cruise-dock__head { gap: 5px; min-height: 18px; }
  .mld-cruise-dock__tiers { gap: 3px; margin-top: 4px; }
  .mld-cruise-dock__foot { gap: 5px; margin-top: 4px; }
  .mld-cruise-tier,
  html[data-input-mode="touch"] .mld-cruise-tier,
  .mld-ui[data-touch="1"] .mld-cruise-tier { min-height: 30px; padding: 3px 7px; }
  .mld-cruise-codexbtn,
  html[data-input-mode="touch"] .mld-cruise-codexbtn,
  .mld-ui[data-touch="1"] .mld-cruise-codexbtn { height: 30px; }
  .mld-cruise-mask { padding: 12px 12px 16px; }
  .mld-cruise-pc {
    flex-direction: row;
    align-items: center;
    gap: 12px;
    max-height: calc(100dvh - 28px);
  }
  .mld-cruise-pc__img { height: calc(100dvh - 40px); max-height: 332px; width: auto; }
  .mld-cruise-tray {
    width: 138px;
    height: auto;
    flex-direction: column;
    align-items: stretch;
    padding: 10px 8px;
    gap: 6px;
  }
  .mld-cruise-tray__btns { margin-left: 0; flex-direction: column; width: 100%; }
  .mld-cruise-btn,
  html[data-input-mode="touch"] .mld-cruise-btn,
  .mld-ui[data-touch="1"] .mld-cruise-btn { width: 100%; min-height: 34px; }
  .mld-cruise-codex { padding: 8px 12px 10px; max-height: calc(100dvh - 24px); }
  .mld-cruise-codex__seal { width: 36px; height: 36px; font-size: 12px; }
  .mld-cruise-codex__rank b { font-size: 15px; }
  .mld-cruise-codex__stats { margin: 5px 0 6px; padding: 4px 8px; font-size: 11px; }
  .mld-cruise-codex__grid { gap: 5px; }
  .mld-cruise-cx { min-height: 64px; padding: 5px 7px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-cruise-dock, .mld-cruise-bar, .mld-cruise-mask, .mld-cruise-pc, .mld-cruise-codex { animation: none; }
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const setText = (e: HTMLElement, s: string) => {
  if (e.textContent !== s) e.textContent = s
}
const setData = (e: HTMLElement, k: string, v: string) => {
  if (e.dataset[k] !== v) e.dataset[k] = v
}
const setHidden = (e: HTMLElement, hidden: boolean) => {
  if (e.hidden !== hidden) e.hidden = hidden
}

export function createCruiseUi(handlers: CruiseUiHandlers): CruiseUi {
  if (typeof document === 'undefined') {
    return { setDock() {}, setRideBar() {}, openPostcard() {}, openCodex() {}, isModalOpen: () => false, dispose() {} }
  }

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const host = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const root = el('div', 'mld-cruise')

  /** 按钮防穿透：按下 / 点击都不冒泡给相机拖拽。 */
  const guard = (btn: HTMLElement, act: () => void) => {
    btn.addEventListener('pointerdown', e => e.stopPropagation())
    btn.addEventListener('click', e => {
      e.stopPropagation()
      act()
    })
  }

  // ── 码头：登舟选舟签 ──────────────────────────────────────────────
  const dock = el('div', 'mld-cruise-dock')
  dock.hidden = true
  dock.setAttribute('role', 'group')
  dock.setAttribute('aria-label', '灵湖画舫 登舟选签')
  const dHead = el('div', 'mld-cruise-dock__head')
  const dSeal = el('span', 'mld-cruise-seal', '舟')
  const dTitle = el('b', 'mld-cruise-dock__title', '登舟选签')
  const dRank = el('span', 'mld-cruise-dock__rank')
  const dBal = el('span', 'mld-cruise-dock__bal')
  dBal.innerHTML = ICO.ticket
  const dBalN = el('span', '')
  dBal.append(dBalN)
  dHead.append(dSeal, dTitle, dRank, dBal)
  const dTiers = el('div', 'mld-cruise-dock__tiers')
  const TIERS: { id: CruiseDockView['selectedTier']; name: string }[] = [
    { id: 'standard', name: '清风画舫' },
    { id: 'royal', name: '鎏金御舟' },
    { id: 'celestial', name: '星河龙舫' },
  ]
  const tierBtns = TIERS.map(t => {
    const b = el('button', 'mld-cruise-tier')
    b.type = 'button'
    b.setAttribute('aria-pressed', 'false')
    const name = el('b', '', t.name)
    const price = el('em', '')
    b.append(name, price)
    guard(b, () => handlers.onSelectTier(t.id))
    dTiers.append(b)
    return { b, price }
  })
  const dFoot = el('div', 'mld-cruise-dock__foot')
  const codexBtn = el('button', 'mld-cruise-codexbtn')
  codexBtn.type = 'button'
  codexBtn.innerHTML = ICO.book
  const codexLabel = el('span', '')
  codexBtn.append(codexLabel)
  guard(codexBtn, () => handlers.onOpenCodex())
  const dPaddle = el('span', 'mld-cruise-dock__paddle', '今日桨印已领')
  dPaddle.hidden = true
  dFoot.append(codexBtn, dPaddle)
  dock.append(dHead, dTiers, dFoot)

  let dockKey = ''
  const setDock = (view: CruiseDockView | null) => {
    if (!view || !view.visible) {
      setHidden(dock, true)
      dockKey = ''
      return
    }
    const key = `${view.selectedTier}|${view.balance}|${view.freeRoyalPasses}|${view.codexCount}|${view.codexTotal}|${view.rankTitle}|${view.paddleClaimedToday}`
    if (key === dockKey) {
      setHidden(dock, false)
      return
    }
    dockKey = key
    setHidden(dock, false)
    setText(dRank, view.rankTitle)
    setText(dBalN, `${view.balance} 券`)
    TIERS.forEach((t, i) => {
      const { b, price } = tierBtns[i]
      const pressed = view.selectedTier === t.id ? 'true' : 'false'
      if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed)
      if (t.id === 'standard') setText(price, '免费')
      else if (t.id === 'royal') {
        const free = view.freeRoyalPasses > 0
        setText(price, free ? `免券 · 通行证×${view.freeRoyalPasses}` : '3 券')
        setData(price, 'free', free ? '1' : '0')
      } else setText(price, '8 券')
    })
    setText(codexLabel, `奇遇图鉴 ${view.codexCount}/${view.codexTotal}`)
    setHidden(dPaddle, !view.paddleClaimedToday)
  }

  // ── 航行：顶部极简细条 ────────────────────────────────────────────
  const bar = el('div', 'mld-cruise-bar')
  bar.hidden = true
  bar.setAttribute('role', 'status')
  const bAct = el('b', 'mld-cruise-bar__act')
  const bTier = el('span', 'mld-cruise-bar__tier')
  const bLamp = el('span', 'mld-cruise-bar__lamp')
  bLamp.innerHTML = ICO.lantern
  const bLampN = el('span', '')
  bLamp.append(bLampN)
  const bState = el('span', 'mld-cruise-bar__state')
  bState.innerHTML = ICO.camera
  const bStateT = el('span', '')
  bState.append(bStateT)
  const salvo = el('button', 'mld-cruise-bar__salvo')
  salvo.type = 'button'
  salvo.innerHTML = ICO.salvo
  const salvoT = el('span', '')
  const salvoK = el('span', 'mld-cruise-key', 'G')
  salvo.append(salvoT, salvoK)
  guard(salvo, () => handlers.onFireSalvo())
  const prog = el('span', 'mld-cruise-bar__prog')
  bar.append(bAct, bTier, bLamp, bState, salvo, prog)

  let barKey = ''
  let barProg = -1
  const setRideBar = (view: CruiseRideBarView | null) => {
    if (!view || !view.visible) {
      setHidden(bar, true)
      barKey = ''
      barProg = -1
      return
    }
    setHidden(bar, false)
    const key = `${view.actLabel}|${view.tierName}|${view.lanterns}|${view.inShotWindow}|${view.shotTaken}|${view.canSalvo}|${view.salvoCost}|${view.balance}`
    if (key !== barKey) {
      barKey = key
      setText(bAct, view.actLabel)
      setText(bTier, view.tierName)
      setText(bLampN, String(view.lanterns))
      sayText(bStateT, view.shotTaken ? '已留影' : view.inShotWindow ? '合影窗 · 按 F' : '')
      setHidden(bState, !view.shotTaken && !view.inShotWindow)
      setData(bar, 'window', view.inShotWindow && !view.shotTaken ? '1' : '0')
      setData(bar, 'shot', view.shotTaken ? '1' : '0')
      setText(salvoT, `燃礼花 ${view.salvoCost}券`)
      if (salvo.disabled === view.canSalvo) salvo.disabled = !view.canSalvo
      salvo.title = `余额 ${view.balance} 券`
    }
    const p = Math.round(Math.min(1, Math.max(0, view.progress01)) * 200) / 200
    if (p !== barProg) {
      barProg = p
      prog.style.transform = `scaleX(${p})`
    }
  }

  // ── 弹层：纪念画卷 / 宣纸图鉴（共用遮罩，单屏无滚动） ─────────────
  const mask = el('div', 'mld-cruise-mask')
  mask.hidden = true
  mask.addEventListener('pointerdown', e => e.stopPropagation())
  mask.addEventListener('click', e => {
    e.stopPropagation()
    if (e.target === mask) handlers.onCloseModals()
  })

  // 画卷弹层：单一居中纵向画廊（9:16 画卷 + 珐琅底条）
  const pc = el('section', 'mld-cruise-pc')
  pc.hidden = true
  pc.setAttribute('role', 'dialog')
  pc.setAttribute('aria-label', '灵湖御舟纪念画卷')
  const pcImg = el('img', 'mld-cruise-pc__img')
  pcImg.alt = '灵湖御舟纪念画卷'
  const tray = el('div', 'mld-cruise-tray')
  const receipt = el('span', 'mld-cruise-receipt')
  receipt.hidden = true
  const trayBtns = el('div', 'mld-cruise-tray__btns')
  const saveBtn = el('button', 'mld-cruise-btn mld-cruise-btn--main')
  saveBtn.type = 'button'
  saveBtn.innerHTML = `${ICO.save}<span>保存画卷</span>`
  const upBtn = el('button', 'mld-cruise-btn mld-cruise-btn--gold')
  upBtn.type = 'button'
  upBtn.innerHTML = `${ICO.up}<span>升舱再游</span>`
  const foldBtn = el('button', 'mld-cruise-btn mld-cruise-btn--ghost', '收起')
  foldBtn.type = 'button'
  trayBtns.append(saveBtn, upBtn, foldBtn)
  tray.append(receipt, trayBtns)
  pc.append(pcImg, tray)

  let pcResult: CruisePostcardResult | null = null
  let pcKey = ''
  guard(saveBtn, () => pcResult?.download())
  guard(upBtn, () => handlers.onUpgradeReplay())
  guard(foldBtn, () => handlers.onCloseModals())

  // 图鉴弹层
  const codex = el('section', 'mld-cruise-codex')
  codex.hidden = true
  codex.setAttribute('role', 'dialog')
  codex.setAttribute('aria-label', '灵湖奇遇图鉴')
  const cHead = el('div', 'mld-cruise-codex__head')
  const cSeal = el('span', 'mld-cruise-codex__seal', '官印')
  const cRank = el('div', 'mld-cruise-codex__rank')
  const cRankName = el('b', '')
  const cTrack = el('div', 'mld-cruise-codex__track')
  const cFill = el('span', 'mld-cruise-codex__fill')
  cTrack.append(cFill)
  const cNext = el('span', 'mld-cruise-codex__next')
  cRank.append(cRankName, cTrack, cNext)
  cHead.append(cSeal, cRank)
  const cStats = el('p', 'mld-cruise-codex__stats')
  const cGrid = el('div', 'mld-cruise-codex__grid')
  const codexX = el('button', 'mld-cruise-x')
  codexX.type = 'button'
  codexX.setAttribute('aria-label', '收起')
  codexX.innerHTML = ICO.close
  guard(codexX, () => handlers.onCloseModals())
  codex.append(cHead, cStats, cGrid, codexX)

  let codexKey = ''
  const openCodex = (view: CruiseCodexModalView | null) => {
    if (!view) {
      codexOpen = false
      syncMask()
      return
    }
    codexOpen = true
    postcardOpen = false
    syncMask()
    const key = `${view.rankTitle}|${view.nextRankTitle}|${view.rankProgress01}|${view.voyages}|${view.totalLanterns}|${view.pity}|${view.pityMax}|${view.balance}|${view.freeRoyalPasses}|${view.items.map(i => `${i.id}:${i.unlocked}`).join(',')}`
    if (key === codexKey) return
    codexKey = key
    setText(cRankName, view.rankTitle)
    cFill.style.transform = `scaleX(${Math.min(1, Math.max(0, view.rankProgress01))})`
    setText(cNext, view.nextRankTitle ? `下一爵位「${view.nextRankTitle}」` : '已至极品官印')
    let stats = `航次 ${view.voyages} · 放灯 ${view.totalLanterns} 盏 · 保底 ${view.pity}/${view.pityMax} · 余 ${view.balance} 券`
    if (view.freeRoyalPasses > 0) stats += ` · 御舟通行证×${view.freeRoyalPasses}`
    setText(cStats, stats)
    cGrid.textContent = ''
    for (const item of view.items.slice(0, 6)) {
      const cell = el('div', 'mld-cruise-cx')
      setData(cell, 'on', item.unlocked ? '1' : '0')
      cell.insertAdjacentHTML('beforeend', cxArt(item.id))
      const seal = el('span', 'mld-cruise-cx__seal')
      setData(seal, 'r', item.rarity)
      seal.append(
        el('b', '', RARITY_LABEL[item.rarity]),
        el('i', '', item.rarity === 'SSR' || item.rarity === 'UR' ? item.rarity : '印'),
      )
      const name = el('b', 'mld-cruise-cx__name', item.unlocked ? item.name : '未识之遇')
      cell.append(seal, name)
      if (item.unlocked) {
        cell.append(el('p', 'mld-cruise-cx__poem', item.poem))
      } else {
        cell.append(el('p', 'mld-cruise-cx__hint', `${RARITY_LABEL[item.rarity]} · ${item.timeHint}`))
      }
      cell.append(el('span', 'mld-cruise-cx__reward', `+${item.rewardTickets}券`))
      cGrid.append(cell)
    }
  }

  let postcardOpen = false
  let codexOpen = false
  const syncMask = () => {
    setHidden(pc, !postcardOpen)
    setHidden(codex, !codexOpen)
    setHidden(mask, !postcardOpen && !codexOpen)
  }

  const openPostcard = (view: CruisePostcardModalView | null) => {
    if (!view) {
      postcardOpen = false
      syncMask()
      return
    }
    postcardOpen = true
    codexOpen = false
    syncMask()
    pcResult = view.result
    const key = `${view.result.serial}|${view.encounterName}|${view.encounterRarity}|${view.isNewDiscovery}|${view.bonusTickets}|${view.rankTitle}|${view.rankUp}|${view.poem}|${view.balance}|${view.canUpgradeRoyal}|${view.tierName}`
    if (key === pcKey) return
    pcKey = key
    if (view.result.dataUrl) {
      if (pcImg.getAttribute('src') !== view.result.dataUrl) pcImg.src = view.result.dataUrl
      setHidden(pcImg, false)
    } else setHidden(pcImg, true)
    if (view.rankUp) {
      setText(receipt, `晋升 ${view.rankTitle}`)
      setHidden(receipt, false)
    } else if (view.isNewDiscovery) {
      setText(receipt, view.bonusTickets > 0 ? `新图鉴 +${view.bonusTickets}券` : '新图鉴收录')
      setHidden(receipt, false)
    } else setHidden(receipt, true)
    if (view.tierName === '星河龙舫') {
      upBtn.innerHTML = '<span>再游一程</span>'
      setHidden(upBtn, false)
    } else if (view.canUpgradeRoyal) {
      upBtn.innerHTML = `${ICO.up}<span>升舱再游</span>`
      setHidden(upBtn, false)
    } else setHidden(upBtn, true)
  }

  const offKeys = claimKeys('mantuoluo.cruise', {
    tier: 'panel',
    active: () => postcardOpen || codexOpen,
    close: () => handlers.onCloseModals(),
  })

  mask.append(pc, codex)
  root.append(dock, bar, mask)
  host.append(root)

  return {
    setDock,
    setRideBar,
    openPostcard,
    openCodex,
    isModalOpen: () => postcardOpen || codexOpen,
    dispose() {
      offKeys()
      root.remove()
      if (ownStyle) style?.remove()
      pcResult = null
    },
  }
}