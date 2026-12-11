/**
 * 梦幻水世界 `dream.water` 交互 UI（L2 · DOM）：珐琅冲浪记分条 + 锯齿战绩票根 + 水宫秘宝台。
 *
 * - 只用笑满天「珐琅灯牌」令牌（--mld-*，挂在 .mld-ui 上），自带 <style id="mld-dw-style">，dispose 一并摘掉；不碰 merryland-ui.css。
 * - 记分条顶部居中偏下、pointer-events:none，不压左上名牌与底部按键栏；票根 / 秘宝台单屏居中，零滚动。
 * - 文本只在内容变化时重写；能量槽每帧只改 transform。Node（无 document）下返回空实现。
 */
import type { MountId, SurfResult, WaterRankTitle, WaterSnapshot, WaterStore } from './rules.ts'
import { MOUNT_SPECS, WATER_ECONOMY, mountSpec } from './rules.ts'
import { touchSay } from '../../../touch/say.ts'
import { claimKeys } from '../../../keys.ts'

export interface WaterUIActions {
  onBuyGoldenShow(): void
  onBuyGoldenRun(): void
  onSelectMount(id: MountId): void
  onCloseShop(): void
  onCloseReceipt(): void
}

export interface WaterReceiptData {
  result: SurfResult
  ticketsEarned: number
  balance: number
  newBest: boolean
  rankTitle: WaterRankTitle
}

export interface WaterUI {
  /** 乘坐段顶部极简珐琅冲浪记分条（非乘坐时传 null 隐藏）。 */
  setRideHud(snap: WaterSnapshot | null, goldenRun: boolean, mount: MountId): void
  /** 落水结算复古锯齿票根（传 null 隐藏）。 */
  setReceipt(data: WaterReceiptData | null): void
  /** 场外单屏复古珐琅「水宫秘宝台」（open=false 隐藏）。 */
  setShop(open: boolean, store: WaterStore, goldenShowLeft: number): void
  readonly shopOpen: boolean
  readonly receiptOpen: boolean
  dispose(): void
}

const STYLE_ID = 'mld-dw-style'

/* 单色几何线描图标：stroke 1.8，圆头圆角。 */
const SVG = {
  wave: '<circle cx="12" cy="12" r="8.2"/><path d="M7 12c1.7-1.7 3.3-1.7 5 0s3.3 1.7 5 0"/>',
  flamingo:
    '<circle cx="16.2" cy="5.4" r="1.9"/><path d="M16.2 7.3c0 3.2-5.2 3.2-5.2 6.7"/><path d="M6.5 14a4.7 3.6 0 0 0 9.4 0c0-1.5-.8-2.7-2-3.4"/><path d="M10 17.6V21M13.2 17.6V21"/>',
  koi: '<path d="M4.5 12c2.6-3.6 6.6-4.6 9.6-2.6 1.8 1.2 2.6 2.6 2.6 2.6s-.8 1.4-2.6 2.6c-3 2-7 1-9.6-2.6z"/><path d="M16.7 12l4.3-3.6v7.2z"/><circle cx="8" cy="11" r="0.4"/>',
  crown: '<path d="M5 16.5h14M5 16.5L3.6 8l5 3.4L12 5.4l3.4 6 5-3.4-1.4 8.5"/><path d="M8 20h8"/>',
  rainbow: '<path d="M4 17a8 8 0 0 1 16 0"/><path d="M7.6 17a4.4 4.4 0 0 1 8.8 0"/><path d="M2.5 20h19"/>',
  pearl: '<circle cx="12" cy="13.5" r="5.2"/><path d="M12 3.5v2.6M5.2 5.6l1.9 1.9M18.8 5.6l-1.9 1.9"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
} as const

const icon = (name: keyof typeof SVG, size: number): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[name]}</svg>`

const MOUNT_ICON: Record<MountId, keyof typeof SVG> = { wave: 'wave', flamingo: 'flamingo', koi: 'koi', crown: 'crown' }

const CSS = `
.mld-dw-bar {
  position: fixed;
  left: 50%;
  top: calc(14px + env(safe-area-inset-top));
  z-index: 46;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 24px);
  padding: 8px 14px 9px 10px;
  border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  transform: translateX(-50%);
  pointer-events: none;
  animation: mld-dw-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-dw-bar__seal {
  flex: none;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: var(--mld-r-xs);
  background: var(--mld-red);
  color: var(--mld-cream);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass), inset 0 0 0 3px var(--mld-red), inset 0 0 0 4px var(--mld-cream);
  font: 700 13px / 1 var(--mld-disp);
}
.mld-dw-bar[data-golden="1"] .mld-dw-bar__seal {
  background: var(--mld-mustard);
  color: var(--mld-navy-d);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass), inset 0 0 0 3px var(--mld-mustard), inset 0 0 0 4px var(--mld-cream-hi);
}
.mld-dw-bar__score {
  min-width: 64px;
  font: 700 24px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--mld-cream-hi);
}
.mld-dw-bar[data-golden="1"] .mld-dw-bar__score { color: var(--mld-bulb); }
.mld-dw-bar__combo {
  flex: none;
  padding: 3px 6px;
  border-radius: var(--mld-r-xs);
  box-shadow: inset 0 0 0 1.5px var(--mld-line-strong);
  font: 700 13px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-on-plate-2);
}
.mld-dw-bar__combo[data-hot="1"] {
  background: var(--mld-mustard);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass);
  color: var(--mld-navy-d);
}
.mld-dw-bar__gauge {
  position: relative;
  flex: none;
  width: 132px;
  height: 18px;
  overflow: hidden;
  border-radius: 5px;
  background: var(--mld-navy-d);
  box-shadow: inset 0 0 0 1.5px var(--mld-line-strong);
}
.mld-dw-bar__fill {
  position: absolute;
  inset: 2.5px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--mld-teal), var(--dw-trail, var(--mld-teal)));
  transform-origin: left;
  will-change: transform;
}
.mld-dw-bar__gauge[data-hot="1"] .mld-dw-bar__fill {
  background: linear-gradient(90deg, var(--mld-mustard), var(--mld-bulb));
  animation: mld-dw-breath 0.9s var(--mld-ease) infinite alternate;
}
.mld-dw-bar__hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font: 700 10px / 1 var(--mld-font);
  font-style: normal;
  letter-spacing: 0.08em;
  color: var(--mld-cream-dim);
}
.mld-dw-bar__gauge[data-hot="1"] .mld-dw-bar__hint { color: var(--mld-navy-d); }
.mld-dw-bar__beat {
  position: absolute;
  right: 4px;
  top: 50%;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--mld-fill-2);
  transform: translateY(-50%);
}
.mld-dw-bar__beat[data-on="1"] {
  background: var(--mld-bulb);
  box-shadow: 0 0 6px var(--mld-bulb);
}
.mld-dw-bar__phase {
  flex: none;
  font: 700 12px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  color: var(--mld-on-plate-2);
  white-space: nowrap;
}
.mld-dw-bar[data-fever="1"] .mld-dw-bar__phase { color: var(--mld-bulb); }
@keyframes mld-dw-breath {
  from { opacity: 0.72; }
  to { opacity: 1; }
}
@keyframes mld-dw-rise {
  from { opacity: 0; transform: translate(-50%, var(--mld-rise)); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@keyframes mld-dw-pop {
  from { opacity: 0; transform: translateY(var(--mld-rise)); }
  to { opacity: 1; transform: none; }
}
.mld-dw-veil {
  position: fixed;
  inset: 0;
  z-index: 47;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  padding: 16px;
  box-sizing: border-box;
  background: var(--mld-scrim);
  pointer-events: auto;
}
.mld-dw-veil[hidden] { display: none; }
/* ── 锯齿战绩票根 ── */
.mld-dw-ticket {
  width: min(340px, 100%);
  border-radius: var(--mld-r-paper);
  background: var(--mld-cream);
  box-shadow: var(--mld-shadow-lift);
  color: var(--mld-navy);
  animation: mld-dw-pop var(--mld-slow) var(--mld-ease) both;
}
.mld-dw-ticket__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--mld-r-paper) var(--mld-r-paper) 0 0;
  background: var(--mld-rivets), var(--mld-navy);
  color: var(--mld-cream);
}
.mld-dw-ticket__name {
  font: 700 13px / 1.3 var(--mld-disp);
  letter-spacing: var(--mld-track);
}
.mld-dw-ticket__grade {
  flex: none;
  display: grid;
  place-items: center;
  min-width: 44px;
  height: 44px;
  margin-left: auto;
  padding: 0 5px;
  border-radius: var(--mld-r-xs);
  background: var(--mld-red);
  color: var(--mld-cream);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass), inset 0 0 0 3px var(--mld-red), inset 0 0 0 4px var(--mld-cream);
  font: 700 18px / 1 var(--mld-num);
  transform: rotate(-5deg);
}
.mld-dw-ticket__grade[data-gold="1"] {
  background: var(--mld-mustard);
  color: var(--mld-navy-d);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass), inset 0 0 0 3px var(--mld-mustard), inset 0 0 0 4px var(--mld-cream-hi);
}
.mld-dw-ticket__body {
  padding: 12px 18px 14px;
  background: var(--mld-cream);
  -webkit-mask: var(--mld-notch);
  mask: var(--mld-notch);
}
.mld-dw-ticket__stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 12px;
}
.mld-dw-ticket__cell i {
  display: block;
  font: 500 11px / 1 var(--mld-font);
  font-style: normal;
  letter-spacing: var(--mld-track);
  color: var(--mld-navy-soft);
}
.mld-dw-ticket__cell b {
  display: inline-block;
  margin-top: 3px;
  font: 700 21px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
}
.mld-dw-ticket__cell[data-kind="tickets"] b { color: var(--mld-red); }
.mld-dw-ticket__stamp {
  display: inline-block;
  margin-left: 6px;
  padding: 2px 4px;
  border: 1.5px solid var(--mld-red);
  border-radius: 3px;
  font: 700 10px / 1 var(--mld-font);
  font-style: normal;
  color: var(--mld-red);
  vertical-align: 4px;
  transform: rotate(-4deg);
}
.mld-dw-ticket__board {
  margin: 10px 0 0;
  padding: 8px 0 0;
  border-top: 1.5px dashed var(--mld-cream-line-strong);
  list-style: none;
}
.mld-dw-ticket__row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto;
  align-items: center;
  height: 22px;
  padding: 0 4px;
  font-size: var(--mld-fs-sm);
}
.mld-dw-ticket__row[data-me="1"] {
  box-shadow: inset 3px 0 var(--mld-mustard);
  font-weight: 700;
}
.mld-dw-ticket__row i {
  font: 700 12px / 1 var(--mld-num);
  font-style: normal;
  color: var(--mld-navy-soft);
  text-align: center;
}
.mld-dw-ticket__row span {
  overflow: hidden;
  padding-left: 6px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mld-dw-ticket__row b {
  font: 700 13px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
}
.mld-dw-ticket__foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}
.mld-dw-ticket__meta {
  min-width: 0;
  font: 500 11px / 1.4 var(--mld-font);
  color: var(--mld-navy-soft);
}
.mld-dw-ticket__foot .mld-btn { margin-left: auto; min-height: var(--mld-hit); }
/* ── 水宫秘宝台 ── */
.mld-dw-shop {
  width: min(520px, 100%);
  border-radius: var(--mld-r-paper);
  background: var(--mld-cream);
  box-shadow: var(--mld-shadow-lift);
  color: var(--mld-navy);
  animation: mld-dw-pop var(--mld-slow) var(--mld-ease) both;
}
.mld-dw-shop__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px 10px 16px;
  border-radius: var(--mld-r-paper) var(--mld-r-paper) 0 0;
  background: var(--mld-rivets), var(--mld-navy);
  color: var(--mld-cream);
}
.mld-dw-shop__title {
  font: 700 16px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track-title);
  white-space: nowrap;
}
.mld-dw-shop__purse {
  margin-left: auto;
  padding: 5px 9px;
  border-radius: var(--mld-r-xs);
  background: var(--mld-cream);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass);
  font: 600 12px / 1 var(--mld-font);
  color: var(--mld-navy);
  white-space: nowrap;
}
.mld-dw-shop__purse b { font: 700 14px / 1 var(--mld-num); font-variant-numeric: tabular-nums; }
.mld-dw-shop__rank {
  padding: 5px 7px;
  border-radius: var(--mld-r-xs);
  background: var(--mld-red);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass);
  font: 700 11px / 1 var(--mld-disp);
  letter-spacing: 0.06em;
  color: var(--mld-cream);
  white-space: nowrap;
}
.mld-dw-shop__x {
  flex: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--mld-line-strong);
  color: var(--mld-cream);
  cursor: pointer;
  transition: background-color var(--mld-fast) var(--mld-ease);
}
.mld-dw-shop__x:hover { background: var(--mld-fill-2); }
.mld-dw-shop__tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 10px 14px 0;
}
.mld-dw-shop__tab {
  height: 36px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: var(--mld-cream-fill);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line);
  font: 700 13px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  color: var(--mld-navy-soft);
  cursor: pointer;
  transition: background-color var(--mld-fast) var(--mld-ease), color var(--mld-fast) var(--mld-ease);
}
.mld-dw-shop__tab[data-on="1"] {
  background: var(--mld-navy);
  box-shadow: var(--mld-drop);
  color: var(--mld-cream);
}
.mld-dw-shop__pane { padding: 10px 14px 14px; }
.mld-dw-shop__pane[hidden] { display: none; }
.mld-dw-deal {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--mld-cream-hi);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line);
  -webkit-mask: var(--mld-notch);
  mask: var(--mld-notch);
}
.mld-dw-deal + .mld-dw-deal { margin-top: 8px; }
.mld-dw-deal__icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--mld-navy);
  color: var(--mld-bulb);
}
.mld-dw-deal__text { min-width: 0; flex: 1; }
.mld-dw-deal__text b {
  display: block;
  font: 700 14px / 1.2 var(--mld-disp);
  letter-spacing: 0.04em;
}
.mld-dw-deal__text i {
  display: block;
  margin-top: 3px;
  font: 500 11px / 1.35 var(--mld-font);
  font-style: normal;
  color: var(--mld-navy-soft);
}
.mld-dw-buy {
  flex: none;
  min-width: 88px;
  min-height: var(--mld-hit);
  padding: 0 12px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: var(--mld-red);
  color: var(--mld-cream);
  box-shadow: inset 0 0 0 3px var(--mld-red), inset 0 0 0 4.5px var(--mld-cream), 0 3px 0 var(--mld-red-d);
  font: 700 13px / 1 var(--mld-disp);
  letter-spacing: 0.04em;
  white-space: nowrap;
  cursor: pointer;
  transition: transform var(--mld-fast) var(--mld-ease), background-color var(--mld-fast) var(--mld-ease);
}
.mld-dw-buy:hover { background: var(--mld-red-hi); }
.mld-dw-buy:active { transform: translateY(2px); box-shadow: inset 0 0 0 3px var(--mld-red), inset 0 0 0 4.5px var(--mld-cream), 0 1px 0 var(--mld-red-d); }
.mld-dw-buy[data-gold="1"] {
  background: var(--mld-mustard);
  color: var(--mld-navy-d);
  box-shadow: inset 0 0 0 3px var(--mld-mustard), inset 0 0 0 4.5px var(--mld-cream-hi), 0 3px 0 var(--mld-brass);
  cursor: default;
}
.mld-dw-buy:disabled:not([data-gold="1"]) {
  background: var(--mld-cream-2);
  color: var(--mld-navy-soft);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong);
  cursor: default;
  transform: none;
}
.mld-dw-shop__record {
  margin: 0 2px 8px;
  font: 600 12px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  color: var(--mld-navy-soft);
}
.mld-dw-shop__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.mld-dw-mount {
  display: grid;
  justify-items: center;
  gap: 4px;
  padding: 10px 8px 10px;
  border-radius: 6px;
  background: var(--mld-cream-hi);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line);
  text-align: center;
}
.mld-dw-mount[data-equipped="1"] { box-shadow: inset 0 0 0 2px var(--mld-teal); }
.mld-dw-mount__icon { color: var(--mld-navy); }
.mld-dw-mount[data-equipped="1"] .mld-dw-mount__icon { color: var(--mld-teal); }
.mld-dw-mount__name { font: 700 13px / 1.2 var(--mld-disp); letter-spacing: 0.03em; }
.mld-dw-mount__bonus {
  font: 500 10.5px / 1.3 var(--mld-font);
  color: var(--mld-navy-soft);
  white-space: nowrap;
}
.mld-dw-mount__btn {
  width: 100%;
  min-height: var(--mld-hit);
  margin-top: 2px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-drop);
  font: 700 12.5px / 1 var(--mld-disp);
  letter-spacing: 0.05em;
  cursor: pointer;
  transition: transform var(--mld-fast) var(--mld-ease), background-color var(--mld-fast) var(--mld-ease);
}
.mld-dw-mount__btn:hover { background: var(--mld-plate-hi); }
.mld-dw-mount__btn:active { transform: translateY(2px); box-shadow: 0 1px 0 var(--mld-navy-d); }
.mld-dw-mount__btn[data-state="unlock"] {
  background: var(--mld-red);
  box-shadow: 0 3px 0 var(--mld-red-d);
}
.mld-dw-mount__btn[data-state="unlock"]:hover { background: var(--mld-red-hi); }
.mld-dw-mount__btn[data-state="equipped"] {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--mld-teal);
  color: var(--mld-teal);
  cursor: default;
  transform: none;
}
.mld-dw-mount__btn:disabled:not([data-state="equipped"]) {
  background: var(--mld-cream-2);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong);
  color: var(--mld-navy-soft);
  cursor: default;
  transform: none;
}
@media (max-width: 700px) {
  .mld-dw-bar { gap: 7px; padding: 7px 11px 8px 8px; }
  .mld-dw-bar__score { min-width: 52px; font-size: 20px; }
  .mld-dw-bar__gauge { width: 92px; }
  .mld-dw-bar__phase { font-size: 11px; }
  .mld-dw-shop__title { font-size: 14px; letter-spacing: var(--mld-track); }
  .mld-dw-shop__rank { display: none; }
  .mld-dw-deal { flex-wrap: wrap; }
  .mld-dw-deal__text { flex-basis: calc(100% - 46px); }
  .mld-dw-buy { flex: 1; }
  .mld-dw-mount__bonus { white-space: normal; }
}
@media (max-height: 600px) {
  .mld-dw-ticket__body { padding: 8px 16px 10px; }
  .mld-dw-ticket__cell b { font-size: 18px; }
  .mld-dw-ticket__row { height: 19px; }
  .mld-dw-shop__pane { padding: 8px 12px 10px; }
  .mld-dw-mount { padding: 7px 8px; gap: 3px; }
  .mld-dw-mount__btn { min-height: 36px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-dw-bar, .mld-dw-ticket, .mld-dw-shop { animation: none; }
  .mld-dw-bar__gauge[data-hot="1"] .mld-dw-bar__fill { animation: none; }
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const setText = (e: HTMLElement, s: string): void => {
  if (e.textContent !== s) e.textContent = s
}
const setFlag = (e: HTMLElement, k: string, on: boolean): void => {
  if (on) e.dataset[k] = '1'
  else delete e.dataset[k]
}
const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

const bonusLine = (id: MountId): string => {
  const s = mountSpec(id)
  const parts: string[] = []
  if (s.pickupBonus > 0) parts.push(`吸珠 +${Math.round(s.pickupBonus * 100)}%`)
  if (s.initEnergy > 0) parts.push(`开局涡流 ${Math.round(s.initEnergy * 100)}%`)
  if (s.scoreMult !== 1) parts.push(`分数 ×${s.scoreMult}`)
  return parts.length ? parts.join(' · ') : '标准吸珠 · 分数 ×1.0'
}

export function createWaterUI(actions: WaterUIActions): WaterUI {
  if (typeof document === 'undefined') {
    return {
      setRideHud() {},
      setReceipt() {},
      setShop() {},
      get shopOpen() {
        return false
      },
      get receiptOpen() {
        return false
      },
      dispose() {},
    }
  }

  const root = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  /* ── 组件 1：珐琅冲浪记分条 ── */
  const bar = el('div', 'mld-dw-bar')
  bar.hidden = true
  bar.setAttribute('role', 'status')
  const seal = el('span', 'mld-dw-bar__seal', '浪')
  const scoreEl = el('b', 'mld-dw-bar__score', '0')
  const comboEl = el('span', 'mld-dw-bar__combo', '×0')
  const gauge = el('span', 'mld-dw-bar__gauge')
  const fill = el('i', 'mld-dw-bar__fill')
  const hint = el('em', 'mld-dw-bar__hint')
  const beat = el('i', 'mld-dw-bar__beat')
  gauge.append(fill, hint, beat)
  const phaseEl = el('span', 'mld-dw-bar__phase')
  bar.append(seal, scoreEl, comboEl, gauge, phaseEl)
  root.append(bar)

  let lastScore = -1
  let lastCombo = -1
  let lastEnergy = -1
  let lastPhase = ''
  let lastHint = ''
  let lastBeat: boolean | null = null
  let lastGolden: boolean | null = null
  let lastMount = ''

  /* ── 组件 2：锯齿战绩票根 ── */
  const ticketVeil = el('div', 'mld-dw-veil')
  ticketVeil.hidden = true
  const ticket = el('div', 'mld-dw-ticket')
  ticket.setAttribute('role', 'dialog')
  ticket.setAttribute('aria-label', '潮汐纪念票')
  const tHead = el('div', 'mld-dw-ticket__head')
  tHead.append(el('span', 'mld-dw-ticket__name', '梦幻水世界 · 潮汐纪念票'))
  const gradeEl = el('b', 'mld-dw-ticket__grade')
  tHead.append(gradeEl)
  const tBody = el('div', 'mld-dw-ticket__body')
  const stats = el('div', 'mld-dw-ticket__stats')
  const cell = (label: string, kind: string): { cell: HTMLElement; val: HTMLElement } => {
    const c = el('span', 'mld-dw-ticket__cell')
    c.dataset.kind = kind
    c.append(el('i', '', label))
    const v = el('b', '')
    c.append(v)
    stats.append(c)
    return { cell: c, val: v }
  }
  const scoreCell = cell('得分', 'score')
  const comboCell = cell('最高连击', 'combo')
  const rankCell = cell('本班名次', 'rank')
  const ticketCell = cell('本局奖券', 'tickets')
  const bestStamp = el('em', 'mld-dw-ticket__stamp', '新纪录')
  const syncStamp = el('em', 'mld-dw-ticket__stamp', '巨浪同频')
  const boardEl = el('ol', 'mld-dw-ticket__board')
  const tFoot = el('div', 'mld-dw-ticket__foot')
  const metaEl = el('span', 'mld-dw-ticket__meta')
  const takeBtn = el('button', 'mld-btn mld-btn--seal', '收好票根')
  takeBtn.type = 'button'
  tFoot.append(metaEl, takeBtn)
  tBody.append(stats, boardEl, tFoot)
  ticket.append(tHead, tBody)
  ticketVeil.append(ticket)
  root.append(ticketVeil)

  /* ── 组件 3：水宫秘宝台 ── */
  const shopVeil = el('div', 'mld-dw-veil')
  shopVeil.hidden = true
  const shop = el('div', 'mld-dw-shop')
  shop.setAttribute('role', 'dialog')
  shop.setAttribute('aria-label', '水宫秘宝台')
  const sHead = el('div', 'mld-dw-shop__head')
  sHead.append(el('b', 'mld-dw-shop__title', '水宫秘宝台'))
  const purse = el('span', 'mld-dw-shop__purse')
  purse.append(document.createTextNode('奖券 '), el('b', '', '0'))
  const purseNum = purse.querySelector('b')!
  const rankSeal = el('span', 'mld-dw-shop__rank')
  const closeBtn = el('button', 'mld-dw-shop__x')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', '关闭')
  closeBtn.innerHTML = icon('close', 16)
  sHead.append(purse, rankSeal, closeBtn)

  const tabs = el('div', 'mld-dw-shop__tabs')
  const tabDeals = el('button', 'mld-dw-shop__tab', '狂欢 & 挑战')
  const tabMounts = el('button', 'mld-dw-shop__tab', '限定坐骑图鉴')
  tabDeals.type = 'button'
  tabMounts.type = 'button'
  tabs.append(tabDeals, tabMounts)

  const paneDeals = el('div', 'mld-dw-shop__pane')
  const deal = (ic: keyof typeof SVG, name: string, desc: string): { row: HTMLElement; btn: HTMLButtonElement } => {
    const row = el('div', 'mld-dw-deal')
    const iconBox = el('span', 'mld-dw-deal__icon')
    iconBox.innerHTML = icon(ic, 22)
    const text = el('span', 'mld-dw-deal__text')
    text.append(el('b', '', name), el('i', '', desc))
    const btn = el('button', 'mld-dw-buy')
    btn.type = 'button'
    row.append(iconBox, text, btn)
    paneDeals.append(row)
    return { row, btn }
  }
  const showDeal = deal('rainbow', '黄金潮汐双彩虹秀', '18 秒全园黄金瀑布 · 8 尊海豚冲天水穹 · 双层彩虹雨')
  const runDeal = deal('pearl', '黄金珍珠挑战赛', '下局 +6 枚金珍珠 · 满涡流开局 · 结算奖券 ×2')

  const paneMounts = el('div', 'mld-dw-shop__pane')
  paneMounts.hidden = true
  const recordEl = el('p', 'mld-dw-shop__record')
  const grid = el('div', 'mld-dw-shop__grid')
  const plates = MOUNT_SPECS.map(spec => {
    const plate = el('div', 'mld-dw-mount')
    const ic = el('span', 'mld-dw-mount__icon')
    ic.innerHTML = icon(MOUNT_ICON[spec.id], 30)
    const btn = el('button', 'mld-dw-mount__btn')
    btn.type = 'button'
    plate.append(ic, el('b', 'mld-dw-mount__name', spec.name), el('span', 'mld-dw-mount__bonus', bonusLine(spec.id)), btn)
    grid.append(plate)
    return { spec, plate, btn }
  })
  paneMounts.append(recordEl, grid)
  shop.append(sHead, tabs, paneDeals, paneMounts)
  shopVeil.append(shop)
  root.append(shopVeil)

  /* ── 事件 ── */
  let tab: 0 | 1 = 0
  let shopVisible = false
  let receiptVisible = false
  let lastShopKey = ''
  let lastReceiptKey = ''

  const click = (btn: HTMLButtonElement, fn: () => void): void => {
    btn.addEventListener('click', e => {
      e.stopPropagation()
      if (!btn.disabled) fn()
    })
  }
  click(takeBtn, () => actions.onCloseReceipt())
  click(closeBtn, () => actions.onCloseShop())
  click(showDeal.btn, () => actions.onBuyGoldenShow())
  click(runDeal.btn, () => actions.onBuyGoldenRun())
  for (const p of plates) click(p.btn, () => actions.onSelectMount(p.spec.id))
  const setTab = (t: 0 | 1): void => {
    tab = t
    paneDeals.hidden = t !== 0
    paneMounts.hidden = t !== 1
    setFlag(tabDeals, 'on', t === 0)
    setFlag(tabMounts, 'on', t === 1)
    lastShopKey = ''
  }
  click(tabDeals, () => setTab(0))
  click(tabMounts, () => setTab(1))
  setTab(0)

  ticketVeil.addEventListener('click', e => {
    if (e.target === ticketVeil) actions.onCloseReceipt()
  })
  ticket.addEventListener('click', e => e.stopPropagation())
  shopVeil.addEventListener('click', e => {
    if (e.target === shopVeil) actions.onCloseShop()
  })
  shop.addEventListener('click', e => e.stopPropagation())

  const offKeys = claimKeys('dream.water', {
    tier: 'panel',
    active: () => receiptVisible || shopVisible,
    close: () => {
      if (receiptVisible) actions.onCloseReceipt()
      else if (shopVisible) actions.onCloseShop()
    },
    down: e => {
      if (e.code === 'KeyF' && receiptVisible) {
        actions.onCloseReceipt()
        return true
      }
      return false
    },
  })

  /* ── 渲染 ── */
  const renderReceipt = (d: WaterReceiptData): void => {
    const r = d.result
    const key = `${r.score}|${r.maxCombo}|${r.grade}|${r.rank}|${r.bucketSynced}|${d.ticketsEarned}|${d.balance}|${d.newBest}|${d.rankTitle}|${r.board.map(b => `${b.name}:${b.score}:${b.me ? 1 : 0}`).join(',')}`
    if (key === lastReceiptKey) return
    lastReceiptKey = key
    setText(gradeEl, r.grade)
    setFlag(gradeEl, 'gold', r.grade === 'SSS' || r.grade === 'SS')
    setText(scoreCell.val, String(r.score))
    setText(comboCell.val, `×${r.maxCombo}`)
    setText(rankCell.val, `第${r.rank}/20`)
    setText(ticketCell.val, `+${d.ticketsEarned}`)
    bestStamp.remove()
    syncStamp.remove()
    if (d.newBest) scoreCell.cell.append(bestStamp)
    if (r.bucketSynced) scoreCell.cell.append(syncStamp)
    boardEl.replaceChildren(
      ...r.board.slice(0, 3).map((row, i) => {
        const li = el('li', 'mld-dw-ticket__row')
        if (row.me) li.dataset.me = '1'
        li.append(el('i', '', String(i + 1)), el('span', '', row.me ? '我' : row.name), el('b', '', String(row.score)))
        return li
      }),
    )
    setText(metaEl, `${d.rankTitle} · 余券 ${d.balance}`)
  }

  const renderShop = (store: WaterStore, goldenShowLeft: number): void => {
    const p = store.profile()
    const balance = store.balance()
    const rank = store.rankTitle()
    const showLeft = Math.max(0, Math.ceil(goldenShowLeft))
    const key = `${tab}|${balance}|${rank}|${showLeft}|${p.equipped}|${p.owned.join(',')}|${p.bestScore}|${p.bestCombo}|${p.goldenRunArmed}`
    if (key === lastShopKey) return
    lastShopKey = key
    setText(purseNum, String(balance))
    setText(rankSeal, rank)
    if (showLeft > 0) {
      setText(showDeal.btn, `盛演中 ${showLeft}s`)
      showDeal.btn.disabled = true
      setFlag(showDeal.btn, 'gold', true)
    } else {
      setText(showDeal.btn, `${WATER_ECONOMY.goldenShowCost} 券引爆`)
      showDeal.btn.disabled = balance < WATER_ECONOMY.goldenShowCost
      setFlag(showDeal.btn, 'gold', false)
    }
    if (p.goldenRunArmed) {
      setText(runDeal.btn, '下局生效')
      runDeal.btn.disabled = true
      setFlag(runDeal.btn, 'gold', true)
    } else {
      setText(runDeal.btn, `${WATER_ECONOMY.goldenRunCost} 券开启`)
      runDeal.btn.disabled = balance < WATER_ECONOMY.goldenRunCost
      setFlag(runDeal.btn, 'gold', false)
    }
    setText(recordEl, `最高分 ${p.bestScore} · 连击 ×${p.bestCombo} · 图鉴 ${p.owned.length}/${MOUNT_SPECS.length}`)
    for (const { spec, plate, btn } of plates) {
      const owned = p.owned.includes(spec.id)
      const equipped = p.equipped === spec.id
      setFlag(plate, 'equipped', equipped)
      if (equipped) {
        setText(btn, '已装备')
        btn.dataset.state = 'equipped'
        btn.disabled = true
      } else if (owned) {
        setText(btn, '换乘')
        btn.dataset.state = 'equip'
        btn.disabled = false
      } else {
        setText(btn, `${spec.cost} 券解锁`)
        btn.dataset.state = 'unlock'
        btn.disabled = balance < spec.cost
      }
    }
  }

  return {
    setRideHud(snap, goldenRun, mount) {
      if (!snap) {
        bar.hidden = true
        lastScore = -1
        lastCombo = -1
        lastEnergy = -1
        lastPhase = ''
        lastHint = ''
        lastBeat = null
        lastGolden = null
        lastMount = ''
        return
      }
      bar.hidden = false
      if (goldenRun !== lastGolden) {
        lastGolden = goldenRun
        setFlag(bar, 'golden', goldenRun)
        setText(seal, goldenRun ? '金' : '浪')
      }
      if (mount !== lastMount) {
        lastMount = mount
        bar.style.setProperty('--dw-trail', hex(mountSpec(mount).trailColor))
      }
      if (snap.score !== lastScore) {
        lastScore = snap.score
        setText(scoreEl, String(snap.score))
      }
      if (snap.combo !== lastCombo) {
        lastCombo = snap.combo
        comboEl.hidden = snap.combo < 2
        setText(comboEl, `×${snap.combo}`)
        setFlag(comboEl, 'hot', snap.combo >= 3)
      }
      const e = Math.round(Math.min(1, Math.max(0, snap.energy)) * 100) / 100
      if (e !== lastEnergy) {
        lastEnergy = e
        fill.style.transform = `scaleX(${e})`
      }
      const climbing = snap.phase === 'climb'
      const hot = climbing ? snap.beatHot : snap.phase === 'slide' && snap.energy >= 0.35
      setFlag(gauge, 'hot', hot)
      const hintText = climbing ? 'F 蓄能' : hot ? 'F 喷射' : ''
      if (hintText !== lastHint) {
        lastHint = hintText
        setText(hint, touchSay(hintText))
      }
      beat.hidden = !climbing
      if (climbing && snap.beatHot !== lastBeat) {
        lastBeat = snap.beatHot
        setFlag(beat, 'on', snap.beatHot)
      }
      const phase =
        snap.phase === 'climb'
          ? '登塔蓄能'
          : snap.phase === 'slide'
            ? snap.fever
              ? '狂热冲刺'
              : '压弯冲浪'
            : '巨浪同频'
      if (phase !== lastPhase) {
        lastPhase = phase
        setText(phaseEl, phase)
        setFlag(bar, 'fever', snap.phase === 'slide' && snap.fever)
      }
    },
    setReceipt(data) {
      receiptVisible = data !== null
      ticketVeil.hidden = !receiptVisible
      if (!data) {
        lastReceiptKey = ''
        return
      }
      renderReceipt(data)
    },
    setShop(open, store, goldenShowLeft) {
      shopVisible = open
      shopVeil.hidden = !open
      if (!open) {
        lastShopKey = ''
        return
      }
      renderShop(store, goldenShowLeft)
    },
    get shopOpen() {
      return shopVisible
    },
    get receiptOpen() {
      return receiptVisible
    },
    dispose() {
      offKeys()
      bar.remove()
      ticketVeil.remove()
      shopVeil.remove()
      if (ownStyle) style?.remove()
    },
  }
}