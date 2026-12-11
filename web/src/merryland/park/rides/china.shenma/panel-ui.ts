/**
 * 神马影院 2.0 极简珐琅灯牌 UI（L2 · DOM）：演出顶角微 HUD + 出口「天马典藏匣」三 Tab 单屏。
 *
 * - 只用笑满天 V2-C 令牌（--mld-*，缺省回退同值），独立 <style id="mld-shenma-ui-style">，dispose 全摘。
 * - 微 HUD pointer-events:none，只 4 个核心数字；典藏匣固定视口居中、overflow:hidden、无纵向滚动。
 * - 事件全走根节点委托 + stopPropagation，Esc / 遮罩即关，不穿透 3D 视角。
 * - Node 无 document：createShenmaUi 返回安全 no-op 空壳。
 */
import {
  CHARTER_COST, GACHA_PITY, GRADE_MOTTO, SHOWS, SKINS,
  type ShenmaStore, type ShowId, type SkinId, type SkinRarity, type TicketMemento,
} from './catalog.ts'
import { SKIN_PALETTES, hexToCss } from './art-palette.ts'
import { downloadTicketPng, paintShowThumb, paintSkinEmblem, renderTicketCanvas } from './posters.ts'

export type ShenmaTab = 'shows' | 'gacha' | 'ticket'

/** 演出段喝彩表快照（非演出传 null 隐藏）：底部居中一块走马灯匾，灯从两头往中间聚，聚满 = 判定窗开。 */
export interface ShowHudState {
  /** 每侧亮了几盏（0..CHEER_SIDE_LAMPS）。 */
  lit: number
  /** 判定窗开着（中间主灯亮）。 */
  open: boolean
  /** 每个喝彩点：1 喝中 / 0 没中 / -1 未结算。 */
  marks: readonly number[]
  /** 正在预告 / 判定的喝彩点下标（-1 = 都过了）。 */
  beat: number
  /** 玩家喝中次数（变大就闪一下主灯）。 */
  hits: number
  combo: number
  /** 全场合拍率 0..100；还没结算 = null。 */
  housePct: number | null
  /** 终幕满堂彩：灯走马。 */
  finale: boolean
}

export interface ShenmaUiHandle {
  readonly isOpen: boolean
  open(tab?: ShenmaTab): void
  close(): void
  refresh(): void
  setShowHud(state: ShowHudState | null): void
  dispose(): void
}

export interface ShenmaUiOpts {
  store: ShenmaStore
  onEquipSkin(skin: SkinId): void
  onSelectShow(show: ShowId): void
  onCharterBought(): void
  onDrawSkin(rarity: SkinRarity): void
  onToast(msg: string): void
  /** 喝彩表每侧灯数（缺省 CHEER_SIDE_LAMPS；手机可少一盏）。 */
  sideLamps?: number
}

/** 喝彩表每侧灯数（桌面）。 */
export const CHEER_SIDE_LAMPS = 4

const STYLE_ID = 'mld-shenma-ui-style'

const CSS = `
.mld-sm { position: fixed; inset: 0; z-index: 80; pointer-events: none; font-family: var(--mld-font, "PingFang SC", "Microsoft YaHei", sans-serif); }
.mld-sm [hidden] { display: none !important; }
.mld-sm-cheer {
  position: absolute; left: 50%; bottom: calc(138px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
  display: flex; align-items: center; gap: 16px; padding: 8px 18px 9px;
  border-radius: var(--mld-r, 10px);
  background: var(--mld-navy, #1c2b55);
  box-shadow: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5), var(--mld-drop, 0 3px 0 #101934);
  color: var(--mld-cream, #f7edd5); pointer-events: none;
}
.mld-sm-cheer__stat { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 42px; }
.mld-sm-cheer__stat b { font: 700 19px/1 var(--mld-num, Georgia, serif); font-variant-numeric: tabular-nums; color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-sm-cheer__stat i { font: 500 10px/1 var(--mld-font, sans-serif); font-style: normal; letter-spacing: 0.16em; color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-sm-cheer__stat[data-hot="1"] b { color: var(--mld-bulb, #ffe6a0); }
.mld-sm-cheer__rail { display: grid; justify-items: center; gap: 7px; }
.mld-sm-cheer__row { display: flex; align-items: center; gap: 9px; }
.mld-sm-cheer__bulb {
  width: 10px; height: 10px; border-radius: 50%; background: #34261a;
  box-shadow: inset 0 0 0 1.5px rgba(207, 161, 74, 0.5);
  transition: background-color 80ms linear, box-shadow 80ms linear;
}
.mld-sm-cheer__bulb[data-on="1"] { background: #e9a53c; box-shadow: inset 0 0 0 1.5px #ffd98a, 0 0 7px rgba(255, 176, 64, 0.55); }
.mld-sm-cheer__bulb[data-on="2"] { background: #fff0c2; box-shadow: inset 0 0 0 1.5px #fff8e8, 0 0 11px 1px rgba(255, 214, 120, 0.85); }
.mld-sm-cheer__core { position: relative; width: 30px; height: 30px; margin: 0 3px; border-radius: 50%; background: #241a12; box-shadow: inset 0 0 0 2px var(--mld-brass, #cfa14a); }
.mld-sm-cheer__core::before {
  content: ""; position: absolute; inset: 6px; border-radius: 50%; background: #45321c;
  transition: background-color 80ms linear, box-shadow 120ms linear;
}
.mld-sm-cheer[data-open="1"] .mld-sm-cheer__core::before { background: #ffe6a0; box-shadow: 0 0 16px 5px rgba(255, 196, 88, 0.7); }
.mld-sm-cheer__core::after { content: ""; position: absolute; inset: -3px; border-radius: 50%; box-shadow: 0 0 0 2px #fff4dc; opacity: 0; }
.mld-sm-cheer[data-hit="a"] .mld-sm-cheer__core::after { animation: mld-sm-burst-a 0.46s cubic-bezier(0.2, 0.8, 0.2, 1); }
.mld-sm-cheer[data-hit="b"] .mld-sm-cheer__core::after { animation: mld-sm-burst-b 0.46s cubic-bezier(0.2, 0.8, 0.2, 1); }
.mld-sm-cheer[data-hit="a"] .mld-sm-cheer__combo b { animation: mld-sm-pop-a 0.24s cubic-bezier(0.2, 0.8, 0.2, 1); }
.mld-sm-cheer[data-hit="b"] .mld-sm-cheer__combo b { animation: mld-sm-pop-b 0.24s cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes mld-sm-burst-a { from { opacity: 1; transform: scale(0.85); } to { opacity: 0; transform: scale(2.2); } }
@keyframes mld-sm-burst-b { from { opacity: 1; transform: scale(0.85); } to { opacity: 0; transform: scale(2.2); } }
@keyframes mld-sm-pop-a { from { transform: scale(1.28); color: #fff4dc; } to { transform: scale(1); } }
@keyframes mld-sm-pop-b { from { transform: scale(1.28); color: #fff4dc; } to { transform: scale(1); } }
.mld-sm-cheer[data-fin="1"] .mld-sm-cheer__bulb { animation: mld-sm-chase 0.6s steps(1, end) infinite; animation-delay: calc(var(--i, 0) * -0.15s); }
@keyframes mld-sm-chase {
  0% { background: #fff0c2; box-shadow: inset 0 0 0 1.5px #fff8e8, 0 0 11px 1px rgba(255, 214, 120, 0.85); }
  25% { background: #e9a53c; box-shadow: inset 0 0 0 1.5px #ffd98a, 0 0 7px rgba(255, 176, 64, 0.55); }
  50% { background: #34261a; box-shadow: inset 0 0 0 1.5px rgba(207, 161, 74, 0.5); }
}
.mld-sm-cheer__beats { display: flex; gap: 4px; }
.mld-sm-cheer__beats i { width: 8px; height: 3px; border-radius: 2px; background: rgba(247, 237, 213, 0.18); }
.mld-sm-cheer__beats i[data-m="c"] { background: rgba(247, 237, 213, 0.62); }
.mld-sm-cheer__beats i[data-m="1"] { background: var(--mld-bulb, #ffe6a0); }
.mld-sm-cheer__beats i[data-m="0"] { background: rgba(220, 74, 58, 0.6); }
.mld-ui[data-touch="1"] .mld-sm-cheer { bottom: calc(16px + env(safe-area-inset-bottom, 0px)); gap: 12px; padding: 7px 14px 8px; }
.mld-ui[data-touch="1"] .mld-sm-cheer__row { gap: 7px; }
@media (max-width: 700px) {
  .mld-sm-cheer { bottom: calc(80px + env(safe-area-inset-bottom, 0px)); }
}
@media (prefers-reduced-motion: reduce) {
  .mld-sm-cheer *, .mld-sm-cheer *::before, .mld-sm-cheer *::after { animation: none !important; transition: none !important; }
}
.mld-sm-wrap { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: auto; }
.mld-sm-scrim { position: absolute; inset: 0; background: rgba(10, 16, 34, 0.74); }
.mld-sm-modal {
  position: relative; width: min(700px, 92vw); height: min(418px, 82dvh);
  display: flex; flex-direction: column; overflow: hidden;
  border-radius: var(--mld-r, 10px);
  background: var(--mld-rivets, none), var(--mld-navy, #1c2b55);
  box-shadow: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5), var(--mld-shadow-lift, 0 4px 0 #101934, 0 16px 36px rgba(16,25,52,0.34));
  color: var(--mld-cream, #f7edd5);
  animation: mld-sm-rise 0.32s var(--mld-ease, cubic-bezier(0.2,0.8,0.2,1)) both;
}
@keyframes mld-sm-rise { from { opacity: 0; transform: translateY(8px); } }
@keyframes mld-sm-pop { 0% { transform: scale(0.9); opacity: 0; } 60% { transform: scale(1.03); } 100% { transform: scale(1); opacity: 1; } }
.mld-sm-modal button {
  border: 0; cursor: pointer; font-family: inherit; border-radius: var(--mld-r-sm, 8px);
  transition: transform 90ms var(--mld-ease-press, ease), background-color 0.15s, box-shadow 0.15s;
}
.mld-sm-modal button:active { transform: scale(0.97); }
.mld-sm-modal button:focus-visible { outline: 2px solid var(--mld-focus, #ffe6a0); outline-offset: 1px; }
.mld-sm-modal button:disabled { cursor: default; }
.mld-sm-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px; }
.mld-sm-seal {
  width: 26px; height: 26px; display: grid; place-items: center; border-radius: 4px; flex: none;
  background: var(--mld-red, #cf3a2b); color: var(--mld-cream, #f7edd5);
  font: 900 15px/1 var(--mld-disp, sans-serif); box-shadow: inset 0 0 0 1.5px rgba(247,237,213,0.8); transform: rotate(-3deg);
}
.mld-sm-head h2 { margin: 0; font: 700 16px/1 var(--mld-disp, sans-serif); letter-spacing: var(--mld-track-title, 0.16em); white-space: nowrap; }
.mld-sm-balance {
  margin-left: auto; display: flex; align-items: center; gap: 5px; padding: 5px 9px; border-radius: 4px;
  background: var(--mld-brass, #cfa14a); color: var(--mld-navy-d, #101934);
  font: 700 13px/1 var(--mld-num, Georgia, serif); font-variant-numeric: tabular-nums;
  box-shadow: inset 0 0 0 1px rgba(16,25,52,0.25); white-space: nowrap;
}
.mld-sm-balance i { font: 700 10px/1 var(--mld-font, sans-serif); font-style: normal; }
.mld-sm-daily {
  height: 30px; padding: 0 10px; background: rgba(207,161,74,0.22); color: var(--mld-bulb, #ffe6a0);
  font: 700 11px/1 var(--mld-disp, sans-serif); letter-spacing: 0.04em; white-space: nowrap;
  box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a);
}
.mld-sm-daily:hover { background: rgba(207,161,74,0.34); }
.mld-sm-x {
  width: 30px; height: 30px; flex: none; background: var(--mld-fill, rgba(247,237,213,0.08));
  color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); font: 500 17px/1 var(--mld-font, sans-serif);
  box-shadow: inset 0 0 0 1.5px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-x:hover { background: var(--mld-fill-2, rgba(247,237,213,0.14)); color: var(--mld-cream, #f7edd5); }
.mld-sm-tabs { display: flex; gap: 6px; padding: 0 12px 9px; border-bottom: 1.5px solid var(--mld-line-strong, rgba(247,237,213,0.34)); }
.mld-sm-tabs button {
  flex: 1; height: 34px; background: var(--mld-fill, rgba(247,237,213,0.08));
  color: var(--mld-on-plate-2, rgba(247,237,213,0.74));
  font: 700 13px/1 var(--mld-disp, sans-serif); letter-spacing: 0.1em;
  box-shadow: inset 0 0 0 1.5px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-tabs button:hover { background: var(--mld-fill-2, rgba(247,237,213,0.14)); }
.mld-sm-tabs button[data-on="1"] {
  background: var(--mld-cream, #f7edd5); color: var(--mld-navy, #1c2b55);
  box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a), inset 0 -3px 0 var(--mld-cream-2, #e4d2a8);
}
.mld-sm-body { flex: 1; min-height: 0; padding: 12px; display: grid; }
.mld-sm-page { display: none; min-height: 0; gap: 10px; }
.mld-sm-page[data-on="1"] { display: grid; }
.mld-sm-page[data-page="shows"] { grid-template-rows: minmax(0, 1fr) auto; }
.mld-sm-page[data-page="gacha"] { grid-template-columns: minmax(150px, 236px) minmax(0, 1fr); }
.mld-sm-page[data-page="ticket"] { grid-template-columns: auto minmax(0, 1fr); gap: 14px; }
.mld-sm-shows { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; min-height: 0; }
.mld-sm-show {
  display: flex; flex-direction: column; gap: 5px; padding: 9px 10px 10px; overflow: hidden;
  border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08));
  box-shadow: inset 0 0 0 1.5px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-show[data-on="1"] { background: var(--mld-fill-2, rgba(247,237,213,0.14)); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-sm-show__thumb {
  display: block; width: 100%; height: auto; aspect-ratio: 240 / 128; flex: none;
  border-radius: 5px; box-shadow: 0 0 0 1px rgba(207,161,74,0.55);
}
.mld-sm-show h3 { margin: 2px 0 0; font: 700 15px/1.2 var(--mld-disp, sans-serif); letter-spacing: 0.06em; }
.mld-sm-show p { margin: 0; font-size: 10px; line-height: 1.35; color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-sm-show__meta { display: flex; justify-content: space-between; margin-top: auto; font: 600 10px/1 var(--mld-num, Georgia, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-sm-show button {
  height: 32px; font: 700 12px/1 var(--mld-disp, sans-serif); letter-spacing: 0.08em;
  background: var(--mld-plate-hi, #273a6e); color: var(--mld-cream, #f7edd5);
  box-shadow: inset 0 0 0 1.5px var(--mld-line-strong, rgba(247,237,213,0.34));
}
.mld-sm-show button:hover:not(:disabled) { background: var(--mld-navy-soft, #47527a); }
.mld-sm-show button[data-state="on"] { background: var(--mld-cream, #f7edd5); color: var(--mld-navy, #1c2b55); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-sm-show button[data-state="buy"] { background: rgba(207,161,74,0.22); color: var(--mld-bulb, #ffe6a0); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-sm-show button[data-state="buy"]:hover { background: rgba(207,161,74,0.34); }
.mld-sm-charter {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 8px;
  background: linear-gradient(90deg, rgba(207,161,74,0.2), rgba(207,161,74,0.05));
  box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a);
}
.mld-sm-charter__lead { display: flex; align-items: center; gap: 8px; flex: none; }
.mld-sm-charter__seal {
  width: 26px; height: 26px; display: grid; place-items: center; border-radius: 4px; flex: none;
  background: var(--mld-red, #cf3a2b); color: var(--mld-cream, #f7edd5);
  font: 900 14px/1 var(--mld-disp, sans-serif); box-shadow: inset 0 0 0 1.2px rgba(247,237,213,0.8); transform: rotate(-3deg);
}
.mld-sm-charter b { display: block; font: 700 13px/1.3 var(--mld-disp, sans-serif); letter-spacing: 0.08em; color: var(--mld-bulb, #ffe6a0); }
.mld-sm-charter__lead span { font-size: 9px; color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-sm-charter__perks { flex: 1; display: flex; justify-content: center; gap: 6px; min-width: 0; }
.mld-sm-charter__perks i {
  padding: 5px 8px; border-radius: 4px; font: 600 10px/1 var(--mld-font, sans-serif); font-style: normal;
  color: var(--mld-bulb, #ffe6a0); background: rgba(207,161,74,0.16);
  box-shadow: inset 0 0 0 1px rgba(207,161,74,0.7); white-space: nowrap;
}
.mld-sm-charter button {
  flex: none; height: 32px; padding: 0 14px;
  background: var(--mld-red, #cf3a2b); color: var(--mld-cream, #f7edd5);
  font: 700 12px/1 var(--mld-disp, sans-serif); letter-spacing: 0.06em;
  box-shadow: inset 0 0 0 1.5px rgba(247,237,213,0.55), 0 2px 0 var(--mld-red-d, #962619);
}
.mld-sm-charter button:hover { background: var(--mld-red-hi, #dc4a3a); }
.mld-sm-charter__gold {
  flex: none; padding: 7px 10px; border-radius: 4px;
  background: var(--mld-brass, #cfa14a); color: var(--mld-navy-d, #101934);
  font: 700 11px/1 var(--mld-disp, sans-serif); letter-spacing: 0.06em; white-space: nowrap;
}
.mld-sm-draw {
  display: flex; flex-direction: column; justify-content: space-between; gap: 8px; padding: 12px; min-height: 0; overflow: hidden;
  border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08));
  box-shadow: inset 0 0 0 1.5px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-draw__cur { display: flex; align-items: center; gap: 10px; }
.mld-sm-draw__emblem { width: 78px; height: 78px; flex: none; filter: drop-shadow(0 3px 6px rgba(16,25,52,0.5)); }
.mld-sm-draw__cur b { display: block; font: 700 15px/1.3 var(--mld-disp, sans-serif); }
.mld-sm-draw__cur span { display: block; margin-top: 3px; font-size: 11px; color: var(--mld-bulb, #ffe6a0); }
.mld-sm-draw__tag { margin: 0; font-size: 11px; line-height: 1.45; color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-sm-pity { display: flex; align-items: center; gap: 8px; font: 600 10px/1 var(--mld-num, Georgia, serif); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); white-space: nowrap; }
.mld-sm-pity__bar { flex: 1; height: 6px; border-radius: 3px; overflow: hidden; background: rgba(16,25,52,0.6); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); }
.mld-sm-pity__bar i { display: block; height: 100%; background: linear-gradient(90deg, var(--mld-brass, #cfa14a), var(--mld-bulb, #ffe6a0)); transition: width 0.32s var(--mld-ease, ease); }
.mld-sm-red {
  height: 38px; background: var(--mld-red, #cf3a2b); color: var(--mld-cream, #f7edd5);
  font: 700 13px/1 var(--mld-disp, sans-serif); letter-spacing: 0.08em;
  box-shadow: inset 0 0 0 1.5px rgba(247,237,213,0.55), 0 3px 0 var(--mld-red-d, #962619);
}
.mld-sm-red:hover { background: var(--mld-red-hi, #dc4a3a); }
.mld-sm-reveal {
  margin-top: auto; padding: 8px 10px; border-radius: 8px; text-align: center;
  background: rgba(207,161,74,0.15); box-shadow: inset 0 0 0 2px var(--mld-brass, #cfa14a);
}
.mld-sm-reveal b { display: block; font: 700 14px/1.4 var(--mld-disp, sans-serif); color: var(--mld-bulb, #ffe6a0); }
.mld-sm-reveal span { font-size: 10px; color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-sm-reveal[data-pop] { animation: mld-sm-pop 0.4s var(--mld-ease, ease) both; }
.mld-sm-skins { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); gap: 8px; min-height: 0; }
.mld-sm-skin {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  padding: 6px 8px; background: var(--mld-fill, rgba(247,237,213,0.08)); color: var(--mld-cream, #f7edd5);
  box-shadow: inset 0 0 0 1.5px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-skin[data-legend="1"] {
  grid-column: span 2; flex-direction: row; justify-content: flex-start; gap: 12px; padding: 8px 14px; text-align: left;
  background: linear-gradient(90deg, rgba(207,161,74,0.22), rgba(207,161,74,0.06));
  box-shadow: inset 0 0 0 1.5px rgba(207,161,74,0.72);
}
.mld-sm-skin[data-legend="1"] .mld-sm-skin__info { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.mld-sm-skin[data-legend="1"] b { font-size: 14px; color: var(--mld-bulb, #ffe6a0); }
.mld-sm-skin[data-legend="1"] em { font: 500 10px/1.3 var(--mld-font, sans-serif); font-style: normal; color: var(--mld-on-plate-2, rgba(247,237,213,0.78)); }
.mld-sm-skin:hover:not(:disabled) { background: var(--mld-fill-2, rgba(247,237,213,0.14)); }
.mld-sm-skin[data-owned="0"] { opacity: 0.82; }
.mld-sm-skin[data-on="1"] { background: var(--mld-fill-2, rgba(247,237,213,0.14)); box-shadow: inset 0 0 0 2px var(--mld-brass, #cfa14a); }
.mld-sm-skin__emblem { width: 58px; height: 58px; display: block; flex: none; }
.mld-sm-skin[data-legend="1"] .mld-sm-skin__emblem { width: 72px; height: 72px; }
.mld-sm-skin b { font: 700 11px/1.25 var(--mld-font, sans-serif); text-align: center; white-space: nowrap; }
.mld-sm-skin span { font: 600 10px/1 var(--mld-num, Georgia, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-sm-skin[data-owned="0"] b, .mld-sm-skin[data-owned="0"] span { color: rgba(247,237,213,0.74); }
.mld-sm-ticketview { display: grid; place-items: center; min-height: 0; }
.mld-sm-ticketview canvas {
  height: 100%; max-height: 292px; width: auto; aspect-ratio: 9 / 16; border-radius: 6px;
  filter: drop-shadow(0 6px 14px rgba(16,25,52,0.5));
}
.mld-sm-ticketinfo { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.mld-sm-ticketinfo__head { display: flex; align-items: center; gap: 8px; }
.mld-sm-ticketinfo__head b { font: 700 16px/1.3 var(--mld-disp, sans-serif); letter-spacing: 0.06em; }
.mld-sm-ticketinfo__grade {
  width: 24px; height: 24px; display: grid; place-items: center; border-radius: 50%; flex: none;
  background: var(--mld-red, #cf3a2b); color: var(--mld-cream, #f7edd5);
  font: 900 11px/1 var(--mld-num, Georgia, serif); box-shadow: inset 0 0 0 1.2px rgba(247,237,213,0.85); transform: rotate(-6deg);
}
.mld-sm-ticketinfo code { font: 600 11px/1 var(--mld-num, Georgia, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-sm-tkstats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.mld-sm-tkstats div {
  padding: 6px 10px; border-radius: 8px; background: rgba(247,237,213,0.07);
  box-shadow: inset 0 0 0 1.5px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-tkstats i { display: block; margin-bottom: 4px; font: 500 9px/1 var(--mld-font, sans-serif); font-style: normal; letter-spacing: 0.1em; color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-sm-tkstats b { font: 700 17px/1 var(--mld-num, Georgia, serif); font-variant-numeric: tabular-nums; color: var(--mld-cream, #f7edd5); }
.mld-sm-tkskin {
  display: flex; align-items: center; gap: 7px; padding: 6px 10px; border-radius: 8px;
  background: rgba(207,161,74,0.12); box-shadow: inset 0 0 0 1px rgba(207,161,74,0.55);
  font: 600 11px/1 var(--mld-font, sans-serif); white-space: nowrap;
}
.mld-sm-tkskin i { display: none; }
.mld-sm-tkskin span { margin-left: auto; font: 600 10px/1 var(--mld-num, Georgia, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-sm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.mld-sm-chips button {
  padding: 7px 8px; font: 600 10px/1 var(--mld-num, Georgia, serif);
  background: var(--mld-fill, rgba(247,237,213,0.08)); color: var(--mld-on-plate-2, rgba(247,237,213,0.74));
  box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16));
}
.mld-sm-chips button[data-on="1"] { background: var(--mld-cream, #f7edd5); color: var(--mld-navy, #1c2b55); box-shadow: inset 0 0 0 1px var(--mld-brass, #cfa14a); }
.mld-sm-ticketinfo__foot { margin-top: auto; display: flex; flex-direction: column; gap: 6px; }
.mld-sm-save { align-self: stretch; width: 100%; padding: 0 22px; }
.mld-sm-ticketinfo__hint { margin: 0; font-size: 10px; letter-spacing: 0.04em; color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
html[data-input-mode="touch"] .mld-sm-modal button { min-height: 42px; }
html[data-input-mode="touch"] .mld-sm-x { min-width: 42px; }
@media (max-width: 620px) {
  .mld-sm-head { gap: 6px; padding: 8px 10px; }
  .mld-sm-head h2 { font-size: 14px; letter-spacing: 0.08em; }
  .mld-sm-balance { padding: 4px 6px; font-size: 12px; }
  .mld-sm-daily { font-size: 10px; padding: 0 7px; }
  .mld-sm-show h3 { font-size: 13px; }
  .mld-sm-show p { display: none; }
  .mld-sm-charter { flex-wrap: wrap; gap: 6px; padding: 8px 10px; }
  .mld-sm-charter__lead { flex: 1 1 auto; }
  .mld-sm-charter__lead span { display: none; }
  .mld-sm-charter__perks { order: 3; flex: 1 1 100%; justify-content: flex-start; }
  .mld-sm-charter__perks i { font-size: 9px; padding: 4px 6px; }
  .mld-sm-charter button { padding: 0 10px; font-size: 11px; }
  .mld-sm-page[data-page="gacha"] { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .mld-sm-draw { flex-direction: row; flex-wrap: wrap; align-items: center; gap: 8px; }
  .mld-sm-draw__cur { flex: 1 1 auto; min-width: 0; }
  .mld-sm-draw__emblem { width: 56px; height: 56px; }
  .mld-sm-draw .mld-sm-red { flex: 0 0 auto; padding: 0 14px; }
  .mld-sm-pity { order: 3; flex: 1 1 100%; }
  .mld-sm-reveal { order: 4; flex: 1 1 100%; margin-top: 0; }
  .mld-sm-skin__emblem { width: 42px; height: 42px; }
  .mld-sm-skin b { font-size: 9px; }
  .mld-sm-ticketview canvas { max-height: 252px; }
  .mld-sm-tkskin { font-size: 10px; padding: 6px 8px; }
  .mld-sm-save { min-width: 0; width: 100%; padding: 0 10px; font-size: 12px; }
  .mld-sm-ticketinfo__hint { font-size: 9px; }
}
@media (max-height: 560px) {
  .mld-sm-head { padding: 6px 12px 4px; }
  .mld-sm-tabs { padding: 0 12px 6px; }
  .mld-sm-tabs button { height: 28px; }
  .mld-sm-body { padding: 8px 12px; }
  .mld-sm-charter__perks { display: none; }
  .mld-sm-draw__emblem { width: 52px; height: 52px; }
  .mld-sm-skin__emblem { width: 38px; height: 38px; }
  .mld-sm-ticketview canvas { max-height: 210px; }
  .mld-sm-tkstats div { padding: 5px 8px; }
  .mld-sm-tkstats b { font-size: 14px; }
  .mld-sm-chips { display: none; }
  .mld-sm-ticketinfo__hint { display: none; }
}
`

const MARKUP = `
<div class="mld-sm-cheer" hidden>
  <span class="mld-sm-cheer__stat" data-r="cHouse"><b>—</b><i>合拍</i></span>
  <span class="mld-sm-cheer__rail">
    <span class="mld-sm-cheer__row" data-r="cRow"></span>
    <span class="mld-sm-cheer__beats" data-r="cBeats"></span>
  </span>
  <span class="mld-sm-cheer__stat mld-sm-cheer__combo" data-r="cCombo"><b>×0</b><i>连击</i></span>
</div>
<div class="mld-sm-wrap" hidden>
  <div class="mld-sm-scrim" data-act="close"></div>
  <section class="mld-sm-modal" role="dialog" aria-modal="true" aria-label="神马典藏匣">
    <header class="mld-sm-head">
      <span class="mld-sm-seal">马</span>
      <h2>神马典藏匣</h2>
      <span class="mld-sm-balance"><i>奖券</i><b data-r="balance">0</b></span>
      <button type="button" class="mld-sm-daily" data-act="daily" hidden>领今日赠券 +3</button>
      <button type="button" class="mld-sm-x" data-act="close" aria-label="关闭">×</button>
    </header>
    <nav class="mld-sm-tabs">
      <button type="button" data-act="tab" data-tab="shows" data-on="1">选片包场</button>
      <button type="button" data-act="tab" data-tab="gacha" data-on="0">灵马祈福</button>
      <button type="button" data-act="tab" data-tab="ticket" data-on="0">留念票根</button>
    </nav>
    <div class="mld-sm-body">
      <div class="mld-sm-page" data-page="shows" data-on="1">
        <div class="mld-sm-shows" data-r="shows"></div>
        <div class="mld-sm-charter" data-r="charter"></div>
      </div>
      <div class="mld-sm-page" data-page="gacha" data-on="0">
        <div class="mld-sm-draw">
          <div class="mld-sm-draw__cur">
            <canvas class="mld-sm-draw__emblem" data-r="eqEmblem" width="96" height="96"></canvas>
            <div><b data-r="eqName"></b><span data-r="eqSub"></span></div>
          </div>
          <p class="mld-sm-draw__tag" data-r="eqTag"></p>
          <div class="mld-sm-pity">
            <div class="mld-sm-pity__bar"><i data-r="pityBar"></i></div>
            <span data-r="pityTxt">保底 0/10</span>
          </div>
          <button type="button" class="mld-sm-red" data-act="draw">祈福一次 · 3 券</button>
          <div class="mld-sm-reveal" data-r="reveal" hidden></div>
        </div>
        <div class="mld-sm-skins" data-r="skins"></div>
      </div>
      <div class="mld-sm-page" data-page="ticket" data-on="0">
        <div class="mld-sm-ticketview"><canvas data-r="canvas" width="540" height="960"></canvas></div>
        <div class="mld-sm-ticketinfo">
          <div class="mld-sm-ticketinfo__head"><b data-r="tkTitle"></b><span class="mld-sm-ticketinfo__grade" data-r="tkGrade"></span></div>
          <code data-r="tkCode"></code>
          <div class="mld-sm-tkstats" data-r="tkStats"></div>
          <div class="mld-sm-tkskin" data-r="tkSkin"></div>
          <div class="mld-sm-chips" data-r="chips"></div>
          <div class="mld-sm-ticketinfo__foot">
            <button type="button" class="mld-sm-red mld-sm-save" data-act="save">保存 2K 票根 PNG</button>
            <p class="mld-sm-ticketinfo__hint">1080×1920 竖版 · 适配抖音/小红书</p>
          </div>
        </div>
      </div>
    </div>
  </section>
</div>
`

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const showTitle = (id: ShowId): string => SHOWS.find(s => s.id === id)?.title ?? SHOWS[0]!.title
const skinName = (id: SkinId): string => SKINS.find(s => s.id === id)?.name ?? SKINS[0]!.name

function sampleTicket(): TicketMemento {
  const d = new Date()
  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return {
    code: 'GL-SM-0001',
    showId: 'lijiang',
    skinId: 'jade',
    grade: 'S',
    score: 82,
    housePct: 76,
    hits: 11,
    totalBeats: 12,
    rings: 6,
    totalRings: 8,
    maxCombo: 9,
    charter: false,
    reward: 4,
    dateStr,
    motto: GRADE_MOTTO.S,
  }
}

export function createShenmaUi(opts: ShenmaUiOpts): ShenmaUiHandle {
  if (typeof document === 'undefined') {
    return {
      isOpen: false,
      open() {},
      close() {},
      refresh() {},
      setShowHud() {},
      dispose() {},
    }
  }
  document.getElementById(STYLE_ID)?.remove()
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  const host = document.querySelector('.mld-ui') ?? document.body
  const root = document.createElement('div')
  root.className = 'mld-sm'
  root.innerHTML = MARKUP
  host.appendChild(root)

  const q = (sel: string): HTMLElement => root.querySelector(sel) as HTMLElement
  const cheer = q('.mld-sm-cheer')
  const wrap = q('.mld-sm-wrap')
  const balanceEl = q('[data-r="balance"]')
  const dailyBtn = q('.mld-sm-daily')
  const showsEl = q('[data-r="shows"]')
  const charterEl = q('[data-r="charter"]')
  const eqEmblem = q('[data-r="eqEmblem"]') as HTMLCanvasElement
  const eqName = q('[data-r="eqName"]')
  const eqSub = q('[data-r="eqSub"]')
  const eqTag = q('[data-r="eqTag"]')
  const pityBar = q('[data-r="pityBar"]')
  const pityTxt = q('[data-r="pityTxt"]')
  const revealEl = q('[data-r="reveal"]')
  const skinsEl = q('[data-r="skins"]')
  const canvas = q('[data-r="canvas"]') as HTMLCanvasElement
  const tkTitle = q('[data-r="tkTitle"]')
  const tkGrade = q('[data-r="tkGrade"]')
  const tkCode = q('[data-r="tkCode"]')
  const tkStats = q('[data-r="tkStats"]')
  const tkSkin = q('[data-r="tkSkin"]')
  const chipsEl = q('[data-r="chips"]')
  const cHouse = q('[data-r="cHouse"] b')
  const cCombo = q('[data-r="cCombo"]')
  const cComboB = q('[data-r="cCombo"] b')
  const cRow = q('[data-r="cRow"]')
  const cBeats = q('[data-r="cBeats"]')
  const sideLamps = opts.sideLamps ?? CHEER_SIDE_LAMPS
  const bulbs: HTMLElement[] = []
  const mkBulb = (i: number) => {
    const b = document.createElement('i')
    b.className = 'mld-sm-cheer__bulb'
    b.style.setProperty('--i', String(i))
    bulbs.push(b)
    return b
  }
  // 左右各 sideLamps 盏，外侧先亮往中间聚：bulbs[k] / bulbs[sideLamps + k] = 第 k 盏（k = 0 最外）
  for (let k = 0; k < sideLamps; k++) cRow.append(mkBulb(k))
  const core = document.createElement('span')
  core.className = 'mld-sm-cheer__core'
  cRow.append(core)
  for (let k = sideLamps - 1; k >= 0; k--) cRow.append(mkBulb(sideLamps * 2 - 1 - k))
  const ticks: HTMLElement[] = []
  const tabBtns = Array.from(root.querySelectorAll<HTMLElement>('.mld-sm-tabs button'))
  const pages = Array.from(root.querySelectorAll<HTMLElement>('.mld-sm-page'))

  let opened = false
  let disposed = false
  let tab: ShenmaTab = 'shows'
  let pickedCode: string | null = null
  let revealHtml: string | null = null
  let hudKey = ''
  let hitsSeen = 0
  let hitFlip = false

  const currentTicket = (): TicketMemento => {
    const p = opts.store.profile()
    return p.history.find(t => t.code === pickedCode) ?? p.lastTicket ?? p.history[0] ?? sampleTicket()
  }

  const refresh = (): void => {
    if (disposed) return
    const p = opts.store.profile()
    balanceEl.textContent = String(opts.store.balance())
    dailyBtn.hidden = !opts.store.canClaimDaily()
    for (const b of tabBtns) b.dataset.on = b.dataset.tab === tab ? '1' : '0'
    for (const pg of pages) pg.dataset.on = pg.dataset.page === tab ? '1' : '0'
    // Tab 1 选片包场
    showsEl.innerHTML = SHOWS.map(s => {
      const unlocked = p.unlockedShows.includes(s.id)
      const on = p.selectedShow === s.id
      const state = on ? 'on' : unlocked ? 'swap' : 'buy'
      const label = on ? '已选' : unlocked ? '切换' : `${s.cost} 券解锁`
      return `<article class="mld-sm-show" data-on="${on ? 1 : 0}">
        <canvas class="mld-sm-show__thumb" data-show="${s.id}" width="240" height="112"></canvas>
        <h3>${s.title}</h3>
        <p>${s.subtitle}</p>
        <div class="mld-sm-show__meta"><span>奖励 ×${s.rewardMult}</span><span>${s.cost === 0 ? '免费' : `${s.cost} 券`}</span></div>
        <button type="button" data-act="select" data-id="${s.id}" data-state="${state}"${on ? ' disabled' : ''}>${label}</button>
      </article>`
    }).join('')
    showsEl.querySelectorAll<HTMLCanvasElement>('canvas[data-show]').forEach(c => paintShowThumb(c, c.dataset.show as ShowId))
    charterEl.innerHTML = `<div class="mld-sm-charter__lead"><span class="mld-sm-charter__seal">尊</span><div><b>天马至尊包场</b><span>下场专属特权</span></div></div>
      <div class="mld-sm-charter__perks"><i>银幕署名</i><i>神话终幕</i><i>双倍奖券</i></div>` +
      (p.charterActive
        ? `<span class="mld-sm-charter__gold">已备好 · 下场生效</span>`
        : `<button type="button" data-act="charter">${CHARTER_COST} 券激活</button>`)
    // Tab 2 灵马祈福
    const eq = SKINS.find(s => s.id === p.equippedSkin) ?? SKINS[0]!
    paintSkinEmblem(eqEmblem, eq.id)
    eqName.textContent = eq.name
    eqSub.textContent = `${eq.rarityLabel}${p.skinStars[eq.id] > 0 ? ` · 升星 ×${p.skinStars[eq.id]}` : ''}`
    eqTag.textContent = `${eq.tagline} · 装备即实时显化于圣坛与影厅`
    pityBar.style.width = `${(p.pity / GACHA_PITY) * 100}%`
    pityTxt.textContent = `保底 ${p.pity}/${GACHA_PITY}`
    if (revealHtml) {
      revealEl.innerHTML = revealHtml
      revealEl.hidden = false
    }
    skinsEl.innerHTML = SKINS.map(s => {
      const owned = p.ownedSkins.includes(s.id)
      const on = p.equippedSkin === s.id
      const stars = p.skinStars[s.id]
      const state = owned ? (on ? '已装备' : stars > 0 ? `★×${stars}` : s.rarityLabel) : '未拥有'
      const legend = s.rarity === 'legend' ? 1 : 0
      return `<button type="button" class="mld-sm-skin" data-act="equip" data-id="${s.id}" data-owned="${owned ? 1 : 0}" data-on="${on ? 1 : 0}" data-legend="${legend}"${owned ? '' : ' disabled'}>
        <canvas class="mld-sm-skin__emblem" data-skin="${s.id}" width="84" height="84"></canvas>
        ${legend ? `<div class="mld-sm-skin__info"><b>${s.name}</b><em>${s.tagline}</em><span>${state} · 十抽必得</span></div>` : `<b>${s.name}</b><span>${state}</span>`}
      </button>`
    }).join('')
    skinsEl.querySelectorAll<HTMLCanvasElement>('canvas[data-skin]').forEach(c => paintSkinEmblem(c, c.dataset.skin as SkinId))
    // Tab 3 留念票根
    const t = currentTicket()
    renderTicketCanvas(canvas, t)
    const isSample = !p.lastTicket && p.history.length === 0
    const tSkin = SKINS.find(s => s.id === t.skinId) ?? SKINS[0]!
    tkTitle.textContent = showTitle(t.showId)
    tkGrade.textContent = t.grade
    tkCode.textContent = isSample ? `${t.code} · 样票` : `${t.code} · ${t.dateStr || '—'}`
    tkStats.innerHTML = ([
      ['全场合拍', `${t.housePct}%`],
      ['喝彩连击', `×${t.maxCombo}`],
      ['御风穿云', `${t.rings}/${t.totalRings}`],
      ['获赠奖券', `+${t.reward}`],
    ] as const).map(([k, v]) => `<div><i>${k}</i><b>${v}</b></div>`).join('')
    tkSkin.innerHTML = `<i style="background:${hexToCss(SKIN_PALETTES[tSkin.id].body)}"></i>驾驭灵马 · ${tSkin.name}<span>${tSkin.rarityLabel}</span>`
    chipsEl.innerHTML = p.history.slice(0, 4).map(h =>
      `<button type="button" data-act="pick" data-code="${esc(h.code)}" data-on="${h.code === t.code ? 1 : 0}">#${esc(h.code.slice(-4))} · ${h.grade}</button>`,
    ).join('')
  }

  const close = (): void => {
    opened = false
    wrap.hidden = true
  }

  const onClick = (e: MouseEvent): void => {
    e.stopPropagation()
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
    if (!el || !root.contains(el)) return
    const act = el.dataset.act
    if (act === 'close') {
      close()
      return
    }
    if (act === 'tab') {
      tab = (el.dataset.tab as ShenmaTab) ?? 'shows'
      refresh()
      return
    }
    if (act === 'daily') {
      const r = opts.store.claimDaily()
      if (r.ok) {
        opts.onToast(`今日赠券 +${r.gained} 已入账`)
        refresh()
      }
      return
    }
    if (act === 'select') {
      const id = el.dataset.id as ShowId
      const r = opts.store.selectOrBuyShow(id)
      if (r.ok) {
        opts.onSelectShow(id)
        if (r.bought) opts.onToast(`已解锁《${showTitle(id)}》`)
        refresh()
      } else {
        opts.onToast(`奖券不足，还差 ${r.need ?? 0} 张`)
      }
      return
    }
    if (act === 'charter') {
      const r = opts.store.buyCharter()
      if (r.ok && !r.already) {
        opts.onCharterBought()
        opts.onToast('至尊包场已备好，下场生效')
        refresh()
      } else if (!r.ok) {
        opts.onToast(`奖券不足，还差 ${r.need ?? 0} 张`)
      }
      return
    }
    if (act === 'draw') {
      const r = opts.store.drawSkin()
      if (!r.ok || !r.skin) {
        opts.onToast(`奖券不足，还差 ${r.need ?? 0} 张`)
        return
      }
      const s = r.skin
      opts.onDrawSkin(s.rarity)
      revealHtml = `<b>${s.name}</b><span>${r.pityTriggered ? '十抽保底 · ' : ''}${s.rarityLabel} · ${r.isNew ? '已请上圣坛' : `升星 +1 · 返 ${r.duplicateRefund ?? 1} 券`}</span>`
      refresh()
      revealEl.removeAttribute('data-pop')
      void revealEl.offsetWidth
      revealEl.setAttribute('data-pop', '1')
      return
    }
    if (act === 'equip') {
      const id = el.dataset.id as SkinId
      if (opts.store.equipSkin(id)) {
        opts.onEquipSkin(id)
        opts.onToast(`已装备 · ${skinName(id)}`)
        refresh()
      }
      return
    }
    if (act === 'pick') {
      pickedCode = el.dataset.code ?? null
      refresh()
      return
    }
    if (act === 'save') {
      const ok = downloadTicketPng(currentTicket())
      opts.onToast(ok ? '高清票根已保存，去晒图吧' : '保存失败，请重试')
    }
  }
  const stopPointer = (e: Event): void => e.stopPropagation()
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && opened) {
      e.preventDefault()
      e.stopImmediatePropagation()
      e.stopPropagation()
      close()
    }
  }
  root.addEventListener('click', onClick)
  wrap.addEventListener('pointerdown', stopPointer)
  wrap.addEventListener('touchstart', stopPointer, { passive: true })
  document.addEventListener('keydown', onKey, true)

  return {
    get isOpen() {
      return opened
    },
    open(t?: ShenmaTab) {
      if (disposed) return
      opened = true
      if (t) tab = t
      wrap.hidden = false
      refresh()
    },
    close,
    refresh,
    setShowHud(state: ShowHudState | null) {
      if (disposed) return
      if (!state) {
        cheer.hidden = true
        hudKey = ''
        hitsSeen = 0
        delete cheer.dataset.hit
        return
      }
      const key = `${state.lit}|${state.open}|${state.marks.join('')}|${state.beat}|${state.hits}|${state.combo}|${state.housePct}|${state.finale}`
      if (key === hudKey && !cheer.hidden) return
      hudKey = key
      while (ticks.length < state.marks.length) {
        const t = document.createElement('i')
        ticks.push(t)
        cBeats.append(t)
      }
      for (let i = 0; i < ticks.length; i++) {
        const m = state.marks[i]
        const v = m === 1 ? '1' : m === 0 ? '0' : i === state.beat ? 'c' : ''
        if (ticks[i]!.dataset.m !== v) ticks[i]!.dataset.m = v
        ticks[i]!.hidden = i >= state.marks.length
      }
      const lit = Math.max(0, Math.min(sideLamps, state.lit))
      for (let k = 0; k < sideLamps; k++) {
        const on = k < lit ? (state.open ? '2' : '1') : '0'
        bulbs[k]!.dataset.on = on
        bulbs[sideLamps * 2 - 1 - k]!.dataset.on = on
      }
      cheer.dataset.open = state.open ? '1' : '0'
      cheer.dataset.fin = state.finale ? '1' : '0'
      if (state.hits > hitsSeen) {
        hitFlip = !hitFlip
        cheer.dataset.hit = hitFlip ? 'a' : 'b'
      }
      hitsSeen = state.hits
      cHouse.textContent = state.housePct === null ? '—' : `${Math.round(state.housePct)}%`
      cComboB.textContent = `×${state.combo}`
      cCombo.dataset.hot = state.combo >= 2 ? '1' : '0'
      cheer.hidden = false
    },
    dispose() {
      if (disposed) return
      disposed = true
      document.removeEventListener('keydown', onKey, true)
      root.removeEventListener('click', onClick)
      wrap.removeEventListener('pointerdown', stopPointer)
      wrap.removeEventListener('touchstart', stopPointer)
      root.remove()
      style.remove()
    },
  }
}