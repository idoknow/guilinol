/**
 * 飞艇冲浪 HUD（L2 · DOM）：笑满天珐琅灯牌 & 瓷白齿孔票根极简 UI。
 * - 乘坐右上珐琅小牌：分数 + 连击印 + 4px 涡轮进度条 + 瞬闪动作提示；FEVER 边框切暖金。
 * - 火山顶起航签：珐琅蓝细槽 + 38%~62% 暖金高光区 + 朱砂滑针（只改 transform）。
 * - 码头单屏 3-Tab 飞艇工坊：飞艇坞 / 秘宝加持 / 秘宝匣；点遮罩 / × / Esc 关闭。
 * - 下船瓷白齿孔票根：朱砂大印 + 总分 + 4 格数据 + 段位进度 + 保存明信片 / 飞艇工坊；
 *   外层 pointer-events: none，绝不阻塞玩家按 F 离座。
 * 样式只用笑满天 --mld-* 令牌（带 fallback），自带 <style id="mld-surf-hud-style">，dispose 一并摘掉；
 * 无 DOM 环境（Node 单测）全部方法安全静默。文本只在内容变化时重写。
 */
import {
  GACHA_COST,
  GACHA_PITY,
  SURF_ACH,
  SURF_CHARMS,
  SURF_CRAFTS,
  SURF_RANKS,
  SURF_RELICS,
  type CharmId,
  type CraftId,
  type RelicId,
  type RunSettlement,
  type SurfSnapshot,
} from './economy.ts'
import { sayText } from '../../../touch/say.ts'
import { claimKeys } from '../../../keys.ts'

export interface SurfHudCallbacks {
  onClaimDaily(): void
  onSelectCraft(id: CraftId): void
  onRentCraft(id: CraftId): void
  onBuyCraft(id: CraftId): void
  onToggleCharm(id: CharmId): void
  onDrawGacha(): { ok: boolean; title: string; detail: string; isSSR?: boolean }
  onEquipRelic(id: RelicId | null, kind: 'trail' | 'crest'): void
  onDownloadPostcard(): void
  onOpenShop?(): void
  onCloseShop(): void
  onCloseResult(): void
}

export interface RideHudSnapshot {
  readonly riding: boolean
  readonly score: number
  readonly combo: number
  readonly fever: boolean
  readonly boost: number // 0..100
  readonly boosting: boolean
  readonly dropPhase: number | null // 非 null 时显示极简起航签
  readonly dropResult: 'perfect' | 'good' | null
  readonly flashText: string | null // 短促动作回馈（如 '完美起航 +600' / '险捞 +200' / '穿环加速'）
  readonly flashSeq: number // 递增触发弹跳
}

export interface SurfHud {
  /** 更新乘坐中极简右上珐琅牌与起航签（每帧调，内部脏检查，零无谓 DOM 写入！） */
  updateRide(s: RideHudSnapshot): void
  /** 打开/刷新码头单屏 3-Tab「飞艇工坊」（state 来自 economy.state()，类型为 economy.ts 导出的 SurfSnapshot） */
  openShop(state: SurfSnapshot, tab?: 'craft' | 'charm' | 'gacha'): void
  refreshShop(state: SurfSnapshot): void
  closeShop(): void
  readonly shopOpen: boolean
  /** 显示下船「瓷白齿孔票根」结算卡 */
  showResult(settlement: RunSettlement, extra: { craftName: string; mine: number; total: number; pearlsN: number; maxCombo: number; ringsPassed: number }): void
  closeResult(): void
  readonly resultOpen: boolean
  /** 极简工坊打开提示入口（在码头附近未乘船时右下/右侧轻巧一枚珐琅小签，不与底栏冲突；离开隐藏） */
  setDockBadge(show: boolean, balance: number, craftName: string): void
  dispose(): void
}

const STYLE_ID = 'mld-surf-hud-style'
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`

const NAVY = 'var(--mld-navy, #1c2b55)'
const NAVY_D = 'var(--mld-navy-d, #101934)'
const CREAM = 'var(--mld-cream, #f7edd5)'
const CREAM_2 = 'var(--mld-cream-2, #e4d2a8)'
const RED = 'var(--mld-red, #cf3a2b)'
const BRASS = 'var(--mld-brass, #cfa14a)'
const MUSTARD = 'var(--mld-mustard, #e8aa36)'
const BULB = 'var(--mld-bulb, #ffe6a0)'
const TEAL = 'var(--mld-teal, #1e8b80)'
const RIVETS = 'var(--mld-rivets, none)'
const RULE = 'var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5)'
const DROP = 'var(--mld-drop, 0 3px 0 #101934)'
const DISP = 'var(--mld-disp, "Hiragino Sans GB", "PingFang SC", "Heiti SC", "Microsoft YaHei", sans-serif)'
const NUM = 'var(--mld-num, "Rockwell", "American Typewriter", Georgia, "PingFang SC", serif)'
const FONT = 'var(--mld-font, "PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", system-ui, sans-serif)'

const CSS = `
.mld-surf-hud {
  position: absolute;
  left: 14px;
  top: 88px;
  right: auto;
  width: 176px;
  padding: 8px 10px 7px;
  border-radius: 10px;
  background-color: ${NAVY};
  background-image: ${RIVETS};
  box-shadow: ${RULE}, ${DROP};
  color: ${CREAM};
  pointer-events: none;
  animation: mld-surf-rise 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.mld-surf-hud[data-fever="1"] {
  box-shadow: inset 0 0 0 3px ${NAVY}, inset 0 0 0 4.5px ${BULB}, ${DROP};
}
.mld-surf-hud__row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.mld-surf-hud__score {
  font: 700 26px / 1 ${NUM};
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}
.mld-surf-hud__combo {
  margin-left: auto;
  padding: 2px 6px;
  border-radius: 5px;
  background: ${RED};
  color: ${CREAM};
  font: 700 13px / 1 ${NUM};
  white-space: nowrap;
}
.mld-surf-hud[data-fever="1"] .mld-surf-hud__combo {
  background: ${MUSTARD};
  color: ${NAVY_D};
}
.mld-surf-hud__boost {
  margin-top: 7px;
  height: 4px;
  border-radius: 2px;
  background: ${NAVY_D};
  overflow: hidden;
}
.mld-surf-hud__boost i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: ${TEAL};
  transform-origin: left;
  transform: scaleX(0);
  will-change: transform;
}
.mld-surf-hud__boost i[data-state="full"] { background: ${BULB}; }
.mld-surf-hud__boost i[data-state="fire"] { background: ${RED}; }
.mld-surf-hud__flash {
  height: 24px;
  margin-top: 4px;
  font: 600 13px / 24px ${FONT};
  color: ${BULB};
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  opacity: 0;
}
.mld-surf-hud__flash[data-on="1"] {
  animation: mld-surf-flash 1.1s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
@keyframes mld-surf-flash {
  0% { opacity: 0; transform: translateY(5px) scale(0.9); }
  14% { opacity: 1; transform: translateY(0) scale(1.06); }
  26% { transform: scale(1); }
  72% { opacity: 1; }
  100% { opacity: 0; }
}
.mld-surf-drop {
  position: absolute;
  left: 50%;
  bottom: calc(146px + env(safe-area-inset-bottom));
  width: 220px;
  transform: translateX(-50%);
  pointer-events: none;
}
.mld-surf-drop__slot {
  position: relative;
  height: 16px;
  border-radius: 5px;
  background: ${NAVY};
  box-shadow: inset 0 0 0 1.5px ${CREAM}, ${DROP};
  overflow: hidden;
}
.mld-surf-drop__sweet {
  position: absolute;
  left: 38%;
  width: 24%;
  top: 2px;
  bottom: 2px;
  border-radius: 2px;
  background: ${BULB};
}
.mld-surf-drop[data-grade="perfect"] .mld-surf-drop__sweet { background: ${MUSTARD}; }
.mld-surf-drop__needle {
  position: absolute;
  left: 2px;
  top: -2px;
  bottom: -2px;
  width: 3px;
  border-radius: 1px;
  background: ${RED};
  will-change: transform;
}
.mld-surf-drop[data-grade] .mld-surf-drop__needle { opacity: 0; }
.mld-surf-drop__label {
  margin-top: 5px;
  font: 600 12px / 1 ${FONT};
  letter-spacing: 0.1em;
  color: ${CREAM};
  text-align: center;
  text-shadow: 0 1px 0 ${NAVY_D};
}
.mld-surf-drop[data-grade="perfect"] .mld-surf-drop__label { color: ${BULB}; }
.mld-surf-shop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: grid;
  place-items: center;
  background: rgba(16, 25, 52, 0.56);
  pointer-events: auto;
}
.mld-surf-shop__panel {
  width: min(560px, 92vw);
  max-height: 82dvh;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  background-color: ${NAVY};
  background-image: ${RIVETS};
  box-shadow: ${RULE}, 0 4px 0 ${NAVY_D}, 0 16px 36px rgba(16, 25, 52, 0.34);
  color: ${CREAM};
  font-family: ${FONT};
  animation: mld-surf-rise 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  overflow: hidden;
}
.mld-surf-shop__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px 8px;
}
.mld-surf-shop__title {
  font: 700 16px / 1.2 ${DISP};
  letter-spacing: 0.08em;
  white-space: nowrap;
}
.mld-surf-shop__rank {
  padding: 3px 7px;
  border: 1.5px solid ${BRASS};
  border-radius: 6px;
  color: ${BULB};
  font-size: 12px;
  white-space: nowrap;
}
.mld-surf-shop__bal {
  margin-left: auto;
  font: 700 14px / 1 ${NUM};
  font-variant-numeric: tabular-nums;
  color: ${MUSTARD};
  white-space: nowrap;
}
.mld-surf-shop__daily {
  min-height: 42px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: ${RED};
  color: ${CREAM};
  font: 700 13px / 1 ${FONT};
  cursor: pointer;
}
.mld-surf-shop__x {
  min-width: 42px;
  min-height: 42px;
  flex-shrink: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: ${CREAM};
  font: 400 20px / 1 ${FONT};
  cursor: pointer;
}
.mld-surf-shop__x:hover { background: rgba(247, 237, 213, 0.12); }
.mld-surf-shop__tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 0 14px 10px;
}
.mld-surf-shop__tab {
  min-height: 42px;
  border: 1.5px solid rgba(247, 237, 213, 0.34);
  border-radius: 8px;
  background: transparent;
  color: ${CREAM};
  font: 600 14px / 1 ${FONT};
  letter-spacing: 0.06em;
  cursor: pointer;
}
.mld-surf-shop__tab[data-on="1"] {
  border-color: ${BULB};
  background: rgba(255, 230, 160, 0.14);
  color: ${BULB};
}
.mld-surf-shop__body {
  padding: 0 14px 14px;
  overflow-y: auto;
}
.mld-surf-crafts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.mld-surf-craft {
  border: 1.5px solid rgba(247, 237, 213, 0.24);
  border-radius: 10px;
  padding: 8px 10px 10px;
  background: rgba(16, 25, 52, 0.4);
}
.mld-surf-craft[data-on="1"] { border-color: ${BULB}; }
.mld-surf-craft[data-tier="ssr"] {
  border-color: #b08d3f;
  background: radial-gradient(120% 100% at 50% 0%, rgba(255, 214, 120, 0.16), rgba(16, 25, 52, 0.4) 72%);
}
.mld-surf-craft[data-tier="ssr"][data-on="1"] { border-color: ${BULB}; }
.mld-surf-craft__ssr {
  color: ${BULB};
  letter-spacing: 0.04em;
}
.mld-surf-craft__art { height: 72px; }
.mld-surf-craft__art svg {
  display: block;
  width: 100%;
  height: 100%;
}
.mld-surf-craft__name {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 7px;
  font: 700 14px / 1.2 ${DISP};
  white-space: nowrap;
}
.mld-surf-craft__mult {
  margin-left: auto;
  font: 700 12px / 1 ${NUM};
  color: ${MUSTARD};
}
.mld-surf-craft__tag {
  margin-top: 2px;
  font-size: 11px;
  color: rgba(247, 237, 213, 0.6);
}
.mld-surf-craft__deal {
  display: inline-block;
  margin-left: 5px;
  padding: 1px 4px;
  border-radius: 4px;
  background: ${RED};
  color: ${CREAM};
  font-size: 10px;
}
.mld-surf-craft__btns {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.mld-surf-btn {
  flex: 1;
  min-height: 42px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: ${RED};
  color: ${CREAM};
  font: 700 13px / 1 ${FONT};
  cursor: pointer;
  white-space: nowrap;
}
.mld-surf-btn[data-kind="plate"] {
  background: transparent;
  border: 1.5px solid ${BRASS};
  color: ${BULB};
}
.mld-surf-btn[data-on="1"] {
  background: ${MUSTARD};
  color: ${NAVY_D};
}
.mld-surf-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.mld-surf-charms {
  display: grid;
  gap: 8px;
}
.mld-surf-charm {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 6px 12px;
  border: 1.5px solid rgba(247, 237, 213, 0.24);
  border-radius: 10px;
  background: rgba(16, 25, 52, 0.4);
  color: ${CREAM};
  font-family: ${FONT};
  text-align: left;
  cursor: pointer;
}
.mld-surf-charm[data-on="1"] { border-color: ${BULB}; background: rgba(255, 230, 160, 0.1); }
.mld-surf-charm__check {
  width: 20px;
  height: 20px;
  border: 2px solid ${BRASS};
  border-radius: 5px;
  flex: none;
  display: grid;
  place-items: center;
  font: 700 13px / 1 ${FONT};
  color: ${NAVY_D};
}
.mld-surf-charm[data-on="1"] .mld-surf-charm__check { background: ${BULB}; border-color: ${BULB}; }
.mld-surf-charm__name { font: 700 14px / 1.3 ${DISP}; }
.mld-surf-charm__brief { font-size: 11px; color: rgba(247, 237, 213, 0.6); }
.mld-surf-charm__cost {
  margin-left: auto;
  font: 700 13px / 1 ${NUM};
  color: ${MUSTARD};
  white-space: nowrap;
}
.mld-surf-charms__foot {
  margin-top: 10px;
  font: 600 13px / 1 ${FONT};
  color: ${BULB};
  text-align: right;
}
.mld-surf-gacha__top {
  display: flex;
  align-items: center;
  gap: 10px;
}
.mld-surf-gacha__pity { flex: 1; }
.mld-surf-gacha__pitylabel {
  font: 600 12px / 1 ${FONT};
  color: rgba(247, 237, 213, 0.74);
}
.mld-surf-gacha__pitybar {
  margin-top: 5px;
  height: 6px;
  border-radius: 3px;
  background: ${NAVY_D};
  overflow: hidden;
}
.mld-surf-gacha__pitybar i {
  display: block;
  height: 100%;
  background: ${MUSTARD};
  transform-origin: left;
  will-change: transform;
}
.mld-surf-gacha__draw {
  min-height: 42px;
  padding: 0 16px;
  border: 0;
  border-radius: 8px;
  background: ${RED};
  color: ${CREAM};
  font: 700 14px / 1 ${FONT};
  cursor: pointer;
  white-space: nowrap;
}
.mld-surf-gacha__feed {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1.5px dashed rgba(247, 237, 213, 0.34);
  font-size: 12px;
  line-height: 1.5;
}
.mld-surf-gacha__feed[data-ssr="1"] { border-color: ${BULB}; color: ${BULB}; }
.mld-surf-gacha__feed b { font-family: ${DISP}; }
.mld-surf-relics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-top: 10px;
}
.mld-surf-relic {
  min-height: 48px;
  padding: 5px 7px;
  border: 1.5px solid rgba(247, 237, 213, 0.2);
  border-radius: 8px;
  background: rgba(16, 25, 52, 0.4);
  color: ${CREAM};
  font-family: ${FONT};
  text-align: left;
  cursor: pointer;
}
.mld-surf-relic:disabled { opacity: 0.45; cursor: default; }
.mld-surf-relic[data-on="1"] { border-color: ${BULB}; background: rgba(255, 230, 160, 0.12); }
.mld-surf-relic__name { display: block; font: 600 12px / 1.3 ${DISP}; }
.mld-surf-relic__r { font: 700 10px / 1 ${NUM}; color: ${MUSTARD}; }
.mld-surf-relic[data-on="1"] .mld-surf-relic__r { color: ${BULB}; }
.mld-surf-achs {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 10px;
}
.mld-surf-ach {
  padding: 3px 7px;
  border: 1.5px solid rgba(207, 58, 43, 0.65);
  border-radius: 6px;
  color: rgba(247, 237, 213, 0.74);
  font-size: 11px;
  white-space: nowrap;
}
.mld-surf-ach i { font-style: normal; color: ${MUSTARD}; font-family: ${NUM}; }
.mld-surf-ticket {
  position: absolute;
  right: 20px;
  bottom: 96px;
  top: auto;
  transform: none;
  width: min(320px, 88vw);
  z-index: 20;
  pointer-events: none;
}
.mld-surf-ticket__card {
  position: relative;
  pointer-events: auto;
  padding: 14px 16px 14px;
  border-radius: 10px;
  background: ${CREAM};
  color: ${NAVY};
  font-family: ${FONT};
  box-shadow: 0 4px 0 rgba(16, 25, 52, 0.35), 0 16px 36px rgba(16, 25, 52, 0.3);
  -webkit-mask-image: radial-gradient(circle 9px at 0 58%, transparent 9px, #000 9.5px), radial-gradient(circle 9px at 100% 58%, transparent 9px, #000 9.5px);
  -webkit-mask-composite: source-in;
  mask-image: radial-gradient(circle 9px at 0 58%, transparent 9px, #000 9.5px), radial-gradient(circle 9px at 100% 58%, transparent 9px, #000 9.5px);
  mask-composite: intersect;
  animation: mld-surf-rise 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.mld-surf-ticket__head {
  display: flex;
  align-items: center;
  font: 700 12px / 1 ${DISP};
  letter-spacing: 0.14em;
  color: ${NAVY};
}
.mld-surf-ticket__x {
  margin-left: auto;
  min-width: 42px;
  min-height: 42px;
  margin-top: -10px;
  margin-right: -10px;
  border: 0;
  background: transparent;
  color: ${NAVY};
  font: 400 18px / 1 ${FONT};
  cursor: pointer;
}
.mld-surf-ticket__seal {
  position: absolute;
  right: 18px;
  top: 40px;
  width: 58px;
  height: 58px;
  display: grid;
  place-items: center;
  border: 3px solid ${RED};
  border-radius: 50%;
  color: ${RED};
  font: 700 22px / 1 ${NUM};
  transform: rotate(-12deg);
  animation: mld-surf-stamp 0.42s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.mld-surf-ticket__seal small {
  display: block;
  font: 600 8px / 1 ${FONT};
  letter-spacing: 0.1em;
  margin-top: 2px;
}
@keyframes mld-surf-stamp {
  0% { transform: rotate(-12deg) scale(2.1); opacity: 0; }
  55% { transform: rotate(-12deg) scale(0.92); opacity: 1; }
  100% { transform: rotate(-12deg) scale(1); opacity: 1; }
}
.mld-surf-ticket__craft {
  margin-top: 6px;
  font-size: 11px;
  color: rgba(28, 43, 85, 0.62);
}
.mld-surf-ticket__score {
  margin-top: 4px;
  font: 700 38px / 1 ${NUM};
  font-variant-numeric: tabular-nums;
  color: ${NAVY};
}
.mld-surf-ticket__pct {
  margin-top: 4px;
  font: 600 12px / 1 ${FONT};
  color: ${TEAL};
}
.mld-surf-ticket__pct b { color: ${RED}; }
.mld-surf-ticket__grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin-top: 12px;
}
.mld-surf-ticket__cell {
  padding: 6px 4px;
  border-radius: 7px;
  background: rgba(28, 43, 85, 0.07);
  text-align: center;
}
.mld-surf-ticket__cell b {
  display: block;
  font: 700 16px / 1.2 ${NUM};
  font-variant-numeric: tabular-nums;
}
.mld-surf-ticket__cell span { font-size: 10px; color: rgba(28, 43, 85, 0.6); }
.mld-surf-ticket__cell[data-gold="1"] b { color: ${RED}; }
.mld-surf-ticket__tear {
  margin: 12px -16px 10px;
  border-top: 2px dashed rgba(28, 43, 85, 0.3);
}
.mld-surf-ticket__rank {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font: 700 13px / 1 ${DISP};
}
.mld-surf-ticket__ranknext {
  margin-left: auto;
  font: 600 11px / 1 ${FONT};
  color: rgba(28, 43, 85, 0.6);
}
.mld-surf-ticket__rankbar {
  margin-top: 6px;
  height: 6px;
  border-radius: 3px;
  background: rgba(28, 43, 85, 0.12);
  overflow: hidden;
}
.mld-surf-ticket__rankbar i {
  display: block;
  height: 100%;
  background: ${BRASS};
  transform-origin: left;
  will-change: transform;
}
.mld-surf-ticket__hook {
  margin-top: 5px;
  font-size: 11px;
  color: rgba(28, 43, 85, 0.62);
}
.mld-surf-ticket__actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.mld-surf-ticket__actions .mld-surf-btn { min-height: 44px; }
.mld-surf-ticket__actions .mld-surf-btn[data-kind="plate"] {
  border-color: ${NAVY};
  color: ${NAVY};
}
.mld-surf-dock {
  position: absolute;
  right: calc(16px + env(safe-area-inset-right));
  bottom: calc(146px + env(safe-area-inset-bottom));
  padding: 7px 11px;
  border-radius: 8px;
  background-color: ${NAVY};
  background-image: ${RIVETS};
  box-shadow: inset 0 0 0 1.5px ${CREAM_2}, ${DROP};
  color: ${CREAM};
  font: 600 12px / 1.4 ${FONT};
  text-align: right;
  pointer-events: none;
  animation: mld-surf-rise 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.mld-surf-dock b { color: ${BULB}; font-family: ${NUM}; }
@keyframes mld-surf-rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
.mld-surf-ticket .mld-surf-ticket__card { animation-name: mld-surf-ticket-rise; }
@keyframes mld-surf-ticket-rise {
  from { opacity: 0; transform: translateX(24px); }
  to { opacity: 1; transform: translateX(0); }
}
@media (max-width: 520px) {
  .mld-surf-hud {
    left: 10px;
    top: 72px;
    width: 152px;
  }
  .mld-surf-ticket {
    left: 50%;
    right: auto;
    bottom: 84px;
    transform: translateX(-50%);
    width: min(352px, calc(100vw - 20px));
  }
  .mld-surf-craft__art { height: 52px; }
}
@media (max-width: 480px) {
  .mld-surf-shop__head {
    flex-wrap: wrap;
    gap: 6px;
    padding: 10px 12px;
  }
  .mld-surf-shop__title {
    order: 0;
    flex: 1 1 calc(100% - 54px);
    min-width: 0;
  }
  .mld-surf-shop__x {
    order: 1;
    margin-left: auto;
  }
  .mld-surf-shop__rank { order: 2; }
  .mld-surf-shop__bal { order: 3; margin-left: 6px; }
  .mld-surf-shop__daily { order: 4; margin-left: auto; min-height: 36px; }
  .mld-surf-btn {
    font-size: 11px;
    padding: 0 6px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mld-surf-hud, .mld-surf-shop__panel, .mld-surf-ticket__card, .mld-surf-ticket__seal, .mld-surf-dock { animation: none; }
  .mld-surf-hud__flash[data-on="1"] { animation: none; opacity: 1; }
}
`

const ACH_NAMES: Readonly<Record<keyof typeof SURF_ACH, string>> = {
  haul: '满载而归',
  perfectDrop: '完美起航',
  comboKing: '连击之王',
  fullClear: '一网打尽',
  sss: '海神降临',
  nightRider: '夜航逐浪',
  collector: '秘宝收藏家',
}

/** 4 款飞艇定制侧 3/4 艇图（纯内联 SVG，0 外部图 / 0 WebGL DC）。 */
const CRAFT_ART: Readonly<Record<CraftId, string>> = {
  reef: `<svg viewBox="0 0 220 92" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
<defs>
<linearGradient id="mldArtReefHull" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c98d52"/><stop offset=".55" stop-color="#a06a38"/><stop offset="1" stop-color="#6f4522"/></linearGradient>
<linearGradient id="mldArtReefWake" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#d8f5fa" stop-opacity="0"/><stop offset="1" stop-color="#d8f5fa" stop-opacity=".9"/></linearGradient>
</defs>
<path d="M8 66 Q40 58 74 62 L74 70 Q40 74 8 70 Z" fill="url(#mldArtReefWake)"/>
<path d="M14 60 Q44 52 72 57" fill="none" stroke="#eafcff" stroke-opacity=".65" stroke-width="2" stroke-linecap="round"/>
<path d="M78 52 L64 26 L92 46 Z" fill="#c83e26"/>
<path d="M78 52 L64 26 L76 42 Z" fill="#e2573f"/>
<path d="M70 56 L150 44 L196 34 L206 40 L188 58 Q140 70 96 68 Q76 66 70 56 Z" fill="url(#mldArtReefHull)"/>
<path d="M70 56 L150 44 L196 34 L206 40 L156 50 L84 60 Z" fill="#e0b077"/>
<path d="M92 62 L182 50 M104 66 L176 56" stroke="#5d3a1e" stroke-width="1" stroke-opacity=".55" fill="none"/>
<path d="M78 60 Q140 68 188 56" stroke="#c83e26" stroke-width="3" fill="none" stroke-linecap="round"/>
<path d="M128 47 Q140 38 156 42 L150 48 Q138 50 128 47 Z" fill="#eaf6f4"/>
<path d="M198 44 Q212 48 216 58 M192 52 Q204 58 206 66" stroke="#eafcff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-opacity=".9"/>
<circle cx="212" cy="50" r="1.8" fill="#fff"/>
<circle cx="206" cy="62" r="1.4" fill="#fff" fill-opacity=".8"/>
</svg>`,
  jade: `<svg viewBox="0 0 220 92" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
<defs>
<linearGradient id="mldArtJadeHull" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fe0c3"/><stop offset=".55" stop-color="#1e8b80"/><stop offset="1" stop-color="#0f5f56"/></linearGradient>
<radialGradient id="mldArtJadePearl" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#bff2e6"/><stop offset="1" stop-color="#57c9b2"/></radialGradient>
<linearGradient id="mldArtJadeWake" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#78f0dc" stop-opacity="0"/><stop offset="1" stop-color="#78f0dc" stop-opacity=".85"/></linearGradient>
</defs>
<path d="M6 64 Q40 56 72 60 L72 68 Q40 72 6 68 Z" fill="url(#mldArtJadeWake)"/>
<path d="M12 58 Q36 52 64 55 M18 72 Q42 68 66 70" fill="none" stroke="#a8f4e4" stroke-opacity=".6" stroke-width="1.8" stroke-linecap="round"/>
<path d="M96 68 L128 84 L150 78 L118 64 Z" fill="#bfeee4" fill-opacity=".45"/>
<path d="M132 66 L164 82 L184 76 L152 62 Z" fill="#d6f6ee" fill-opacity=".35"/>
<path d="M108 62 L118 72 M148 60 L158 72" stroke="#9adccb" stroke-width="1.6" stroke-opacity=".8"/>
<path d="M72 56 Q100 42 150 40 Q186 38 202 44 Q188 58 150 62 Q104 66 72 56 Z" fill="url(#mldArtJadeHull)"/>
<path d="M84 52 Q120 44 168 43 Q140 50 100 54 Z" fill="#ffffff" fill-opacity=".35"/>
<path d="M78 57 Q120 63 178 55" stroke="#eef5ef" stroke-width="1.6" fill="none" stroke-opacity=".8"/>
<path d="M124 44 Q136 35 152 39 L146 45 Q134 47 124 44 Z" fill="#eaf6f4" fill-opacity=".95"/>
<circle cx="196" cy="37" r="5" fill="url(#mldArtJadePearl)"/>
<path d="M190 31 L193 25 L196 30 L199 24 L202 31" fill="none" stroke="#dfe9f0" stroke-width="1.6" stroke-linecap="round"/>
<path d="M200 48 Q212 52 215 60 M194 56 Q204 60 206 68" stroke="#c9f6ec" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-opacity=".9"/>
<circle cx="211" cy="54" r="1.6" fill="#fff" fill-opacity=".9"/>
</svg>`,
  lava: `<svg viewBox="0 0 220 92" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
<defs>
<linearGradient id="mldArtLavaHull" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e34224"/><stop offset=".52" stop-color="#9e1e18"/><stop offset="1" stop-color="#3c1518"/></linearGradient>
<linearGradient id="mldArtLavaGold" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff9933"/><stop offset=".55" stop-color="#ffd564"/><stop offset="1" stop-color="#fff0b0"/></linearGradient>
<linearGradient id="mldArtLavaFlame" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff4818" stop-opacity="0"/><stop offset=".5" stop-color="#ff7a22" stop-opacity=".85"/><stop offset="1" stop-color="#ffe27a"/></linearGradient>
</defs>
<path d="M4 58 Q28 48 64 52 L64 68 Q28 74 4 64 Z" fill="url(#mldArtLavaFlame)"/>
<path d="M16 58 Q36 53 60 57 Q36 64 16 62 Z" fill="#fff2b8" fill-opacity=".9"/>
<path d="M62 49 L82 47 L80 56 L62 55 Z" fill="#cfa14a" stroke="#fff0b0" stroke-width=".9"/>
<path d="M64 60 L84 58 L82 66 L64 65 Z" fill="#b4802a" stroke="#ffd564" stroke-width=".9"/>
<path d="M76 56 L146 40 L194 30 L212 38 L194 58 Q144 70 94 67 Q79 65 76 56 Z" fill="url(#mldArtLavaHull)" stroke="#ff9442" stroke-width="1.6"/>
<path d="M84 52 L146 39 L192 31 L204 37 L154 47 L92 58 Z" fill="url(#mldArtLavaGold)" fill-opacity=".82"/>
<path d="M100 62 L110 49 M122 61 L132 47 M146 58 L155 45 M168 54 L176 42" stroke="#ffd86b" stroke-width="2.2" stroke-linecap="round"/>
<path d="M82 60 Q140 69 194 55" stroke="#ff7a2e" stroke-width="2.4" fill="none" stroke-linecap="round"/>
<path d="M192 30 L205 18 L210 29 L218 26 L212 38 Z" fill="url(#mldArtLavaGold)" stroke="#a3271c" stroke-width="1"/>
<path d="M126 43 Q140 34 156 38 L150 45 Q136 47 126 43 Z" fill="#fff3d6" fill-opacity=".92"/>
<circle cx="204" cy="34" r="2.2" fill="#fff6c8"/>
<circle cx="24" cy="48" r="1.8" fill="#ffd564"/><circle cx="42" cy="70" r="1.6" fill="#ff7a2e"/>
</svg>`,
  crown: `<svg viewBox="0 0 220 92" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
<defs>
<radialGradient id="mldArtCrownHalo" cx=".62" cy=".48" r=".48"><stop offset="0" stop-color="#ffe794" stop-opacity=".34"/><stop offset="1" stop-color="#ffe794" stop-opacity="0"/></radialGradient>
<linearGradient id="mldArtCrownHull" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a5bc2"/><stop offset=".55" stop-color="#1d3278"/><stop offset="1" stop-color="#0f1b48"/></linearGradient>
<linearGradient id="mldArtCrownGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff6cf"/><stop offset=".45" stop-color="#ffd562"/><stop offset="1" stop-color="#b87e1a"/></linearGradient>
<linearGradient id="mldArtCrownTrail" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6ce8ff" stop-opacity="0"/><stop offset=".48" stop-color="#88d8ff" stop-opacity=".65"/><stop offset="1" stop-color="#ffe380"/></linearGradient>
</defs>
<ellipse cx="136" cy="48" rx="76" ry="38" fill="url(#mldArtCrownHalo)"/>
<path d="M4 60 Q38 50 72 56 L72 68 Q38 75 4 68 Z" fill="url(#mldArtCrownTrail)"/>
<path d="M18 50 L20 55 L25 57 L20 59 L18 64 L16 59 L11 57 L16 55 Z" fill="#fff8d6"/>
<path d="M42 62 L43.4 65.5 L47 67 L43.4 68.5 L42 72 L40.6 68.5 L37 67 L40.6 65.5 Z" fill="#ffe588"/>
<path d="M90 62 L116 86 L152 75 L120 58 Z" fill="url(#mldArtCrownGold)" stroke="#fff4c4" stroke-width="1"/>
<path d="M136 60 L166 82 L194 71 L160 55 Z" fill="url(#mldArtCrownGold)" fill-opacity=".86" stroke="#fff4c4" stroke-width=".9"/>
<path d="M70 55 Q102 38 154 36 Q192 34 210 43 Q192 60 150 64 Q102 68 70 55 Z" fill="url(#mldArtCrownHull)" stroke="url(#mldArtCrownGold)" stroke-width="2.2"/>
<path d="M78 52 Q122 41 174 39 L204 43 Q154 50 98 56 Z" fill="url(#mldArtCrownGold)"/>
<path d="M78 59 Q126 66 188 55" stroke="#ffe588" stroke-width="2.6" fill="none" stroke-linecap="round"/>
<path d="M122 42 Q136 32 156 36 L148 43 Q134 45 122 42 Z" fill="#eaf4ff"/>
<path d="M174 34 L180 14 L190 25 L199 10 L207 24 L216 15 L212 35 Z" fill="url(#mldArtCrownGold)" stroke="#7a4c08" stroke-width="1.1" stroke-linejoin="round"/>
<circle cx="199" cy="10" r="2.4" fill="#fffbe6"/><circle cx="180" cy="14" r="1.8" fill="#fffbe6"/><circle cx="216" cy="15" r="1.8" fill="#fffbe6"/>
<path d="M196 26 L199 21 L202 26 L199 30 Z" fill="#5ce8ff"/>
<path d="M204 49 Q215 54 217 64 M195 57 Q206 62 208 70" stroke="#ffe89c" stroke-width="2.4" fill="none" stroke-linecap="round"/>
</svg>`,
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const setText = (e: HTMLElement, s: string) => {
  if (e.textContent !== s) e.textContent = s
}

type ShopTab = 'craft' | 'charm' | 'gacha'

export function createSurfHud(cb: SurfHudCallbacks): SurfHud {
  if (typeof document === 'undefined') {
    return {
      updateRide() {},
      openShop() {},
      refreshShop() {},
      closeShop() {},
      get shopOpen() {
        return false
      },
      showResult() {},
      closeResult() {},
      get resultOpen() {
        return false
      },
      setDockBadge() {},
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
  const mount = (): HTMLElement =>
    document.querySelector<HTMLElement>('.mld-ui .mld-park') ?? document.querySelector<HTMLElement>('.mld-ui') ?? document.body

  // ── 乘坐右上珐琅小牌 ──
  const plate = el('div', 'mld-surf-hud')
  plate.setAttribute('role', 'status')
  const row = el('div', 'mld-surf-hud__row')
  const scoreEl = el('b', 'mld-surf-hud__score', '0')
  const comboEl = el('span', 'mld-surf-hud__combo')
  comboEl.style.display = 'none'
  row.append(scoreEl, comboEl)
  const boostBar = el('div', 'mld-surf-hud__boost')
  const boostFill = el('i', '')
  boostBar.append(boostFill)
  const flashEl = el('div', 'mld-surf-hud__flash')
  plate.append(row, boostBar, flashEl)

  // ── 火山顶起航签 ──
  const drop = el('div', 'mld-surf-drop')
  drop.setAttribute('aria-hidden', 'true')
  const slot = el('div', 'mld-surf-drop__slot')
  const sweet = el('span', 'mld-surf-drop__sweet')
  const needle = el('span', 'mld-surf-drop__needle')
  slot.append(sweet, needle)
  const dropLabel = sayText(el('div', 'mld-surf-drop__label'), 'F 完美起航')
  drop.append(slot, dropLabel)

  let lastScore = -1
  let lastCombo = -1
  let lastFever: boolean | null = null
  let lastBoost = -1
  let lastBoostState = ''
  let lastFlashSeq = -1
  let lastNeedle = -1
  let lastGrade = ''

  // ── 飞艇工坊（挂在 .mld-ui .mld-park 内部，严禁再套 .mld-ui 避免全屏 inset:0 撑爆！）──
  const scrim = el('div', 'mld-surf-shop')
  const panel = el('div', 'mld-surf-shop__panel')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-label', '飞艇工坊')
  const head = el('div', 'mld-surf-shop__head')
  const title = el('b', 'mld-surf-shop__title', '飞艇冲浪 · 飞艇工坊')
  const rankEl = el('span', 'mld-surf-shop__rank')
  const balEl = el('span', 'mld-surf-shop__bal')
  const dailyBtn = el('button', 'mld-surf-shop__daily', '领6券')
  dailyBtn.type = 'button'
  const xBtn = el('button', 'mld-surf-shop__x', '×')
  xBtn.type = 'button'
  xBtn.setAttribute('aria-label', '关闭飞艇工坊')
  head.append(title, rankEl, balEl, dailyBtn, xBtn)
  const tabs = el('div', 'mld-surf-shop__tabs')
  const TAB_LABELS: readonly [ShopTab, string][] = [
    ['craft', '飞艇坞'],
    ['charm', '秘宝加持'],
    ['gacha', '秘宝匣'],
  ]
  const tabBtns = TAB_LABELS.map(([id, label]) => {
    const b = el('button', 'mld-surf-shop__tab', label)
    b.type = 'button'
    b.addEventListener('click', () => {
      tab = id
      renderShop()
    })
    tabs.append(b)
    return b
  })
  const body = el('div', 'mld-surf-shop__body')
  panel.append(head, tabs, body)
  scrim.append(panel)

  let shopOpen = false
  let tab: ShopTab = 'craft'
  let lastState: SurfSnapshot | null = null
  let gachaFeed: { ok: boolean; title: string; detail: string; isSSR?: boolean } | null = null

  const renderCrafts = (s: SurfSnapshot) => {
    const grid = el('div', 'mld-surf-crafts')
    for (const def of SURF_CRAFTS) {
      const owned = s.ownedCrafts.includes(def.id)
      const active = s.activeCraft.id === def.id
      const deal = def.id === 'crown' && s.sStreak >= 3
      const price = (base: number) => (deal ? Math.round(base * 0.7) : base)
      const card = el('div', 'mld-surf-craft')
      if (active) card.dataset.on = '1'
      if (def.tier === 'legend') card.dataset.tier = 'ssr'
      const art = el('div', 'mld-surf-craft__art')
      art.setAttribute('aria-hidden', 'true')
      art.innerHTML = CRAFT_ART[def.id]
      const name = el('div', 'mld-surf-craft__name', def.name)
      name.append(el('span', 'mld-surf-craft__mult', `×${def.scoreMult}`))
      const tag = el('div', def.tier === 'legend' ? 'mld-surf-craft__tag mld-surf-craft__ssr' : 'mld-surf-craft__tag', def.tier === 'legend' ? 'SSR 旗舰 · 金冠尾浪' : def.tag)
      if (deal) tag.append(el('span', 'mld-surf-craft__deal', '7折'))
      const btns = el('div', 'mld-surf-craft__btns')
      if (owned) {
        const b = el('button', 'mld-surf-btn', active ? '已装备' : '装备')
        b.type = 'button'
        if (active) {
          b.dataset.on = '1'
          b.disabled = true
        } else b.addEventListener('click', () => cb.onSelectCraft(def.id))
        btns.append(b)
      } else {
        const rent = el('button', 'mld-surf-btn', `租 ${price(def.rentCost)}券`)
        rent.type = 'button'
        rent.dataset.kind = 'plate'
        rent.addEventListener('click', () => cb.onRentCraft(def.id))
        const buy = el('button', 'mld-surf-btn', `买 ${price(def.buyCost)}券`)
        buy.type = 'button'
        buy.addEventListener('click', () => cb.onBuyCraft(def.id))
        btns.append(rent, buy)
      }
      card.append(art, name, tag, btns)
      grid.append(card)
    }
    body.append(grid)
  }

  const renderCharms = (s: SurfSnapshot) => {
    const list = el('div', 'mld-surf-charms')
    let cost = 0
    for (const def of SURF_CHARMS) {
      const on = s.armedCharms.includes(def.id)
      if (on) cost += def.cost
      const row = el('button', 'mld-surf-charm')
      row.type = 'button'
      row.setAttribute('role', 'checkbox')
      row.setAttribute('aria-checked', on ? 'true' : 'false')
      if (on) row.dataset.on = '1'
      const check = el('span', 'mld-surf-charm__check', on ? '✓' : '')
      const mid = el('span', '')
      mid.append(el('span', 'mld-surf-charm__name', def.name), el('br', ''), el('span', 'mld-surf-charm__brief', def.brief))
      row.append(check, mid, el('span', 'mld-surf-charm__cost', `${def.cost}券`))
      row.addEventListener('click', () => cb.onToggleCharm(def.id))
      list.append(row)
    }
    body.append(list, el('div', 'mld-surf-charms__foot', `开船扣 ${cost} 券`))
  }

  const renderGacha = (s: SurfSnapshot) => {
    const top = el('div', 'mld-surf-gacha__top')
    const pity = el('div', 'mld-surf-gacha__pity')
    pity.append(el('div', 'mld-surf-gacha__pitylabel', `${s.pityCount}/${GACHA_PITY} 必出稀有`))
    const pityBar = el('div', 'mld-surf-gacha__pitybar')
    const pityFill = el('i', '')
    pityFill.style.transform = `scaleX(${Math.min(1, s.pityCount / GACHA_PITY)})`
    pityBar.append(pityFill)
    pity.append(pityBar)
    const draw = el('button', 'mld-surf-gacha__draw', `启匣 · ${GACHA_COST} 券`)
    draw.type = 'button'
    draw.addEventListener('click', () => {
      gachaFeed = cb.onDrawGacha()
      renderShop()
    })
    top.append(pity, draw)
    body.append(top)
    if (gachaFeed) {
      const feed = el('div', 'mld-surf-gacha__feed')
      if (gachaFeed.isSSR) feed.dataset.ssr = '1'
      feed.append(el('b', '', gachaFeed.title), el('br', ''), document.createTextNode(gachaFeed.detail))
      body.append(feed)
    }
    const relics = el('div', 'mld-surf-relics')
    for (const def of SURF_RELICS) {
      const owned = s.ownedRelics.includes(def.id)
      const equipped = s.equippedTrail === def.id || s.equippedCrest === def.id
      const b = el('button', 'mld-surf-relic')
      b.type = 'button'
      if (equipped) b.dataset.on = '1'
      b.disabled = !owned
      const name = el('span', 'mld-surf-relic__name', def.name)
      name.style.color = owned ? hex(def.hex) : ''
      b.append(name, el('span', 'mld-surf-relic__r', `${def.rarity}${equipped ? ' · 已装配' : owned ? '' : ' · 未得'}`))
      if (owned) b.addEventListener('click', () => cb.onEquipRelic(equipped ? null : def.id, def.kind))
      relics.append(b)
    }
    body.append(relics)
    const achs = el('div', 'mld-surf-achs')
    for (const key of Object.keys(SURF_ACH) as (keyof typeof SURF_ACH)[]) {
      const a = el('span', 'mld-surf-ach', ACH_NAMES[key])
      a.append(el('i', '', ` +${SURF_ACH[key].reward}`))
      achs.append(a)
    }
    body.append(achs)
  }

  const renderShop = () => {
    const s = lastState
    if (!s) return
    setText(rankEl, SURF_RANKS.reduce<string>((acc, r) => (s.careerScore >= r.at ? r.name : acc), SURF_RANKS[0]!.name))
    setText(balEl, `奖券 ${s.balance}`)
    dailyBtn.style.display = s.dailyClaimed ? 'none' : ''
    tabBtns.forEach((b, i) => {
      const on = TAB_LABELS[i]![0] === tab
      if (on) b.dataset.on = '1'
      else delete b.dataset.on
    })
    body.replaceChildren()
    if (tab === 'craft') renderCrafts(s)
    else if (tab === 'charm') renderCharms(s)
    else renderGacha(s)
  }

  const closeShop = () => {
    scrim.remove()
    shopOpen = false
  }
  const dismissShop = () => {
    if (!shopOpen) return
    closeShop()
    cb.onCloseShop()
  }
  dailyBtn.addEventListener('click', () => cb.onClaimDaily())
  xBtn.addEventListener('click', dismissShop)
  scrim.addEventListener('click', e => {
    if (e.target === scrim) dismissShop()
  })

  // ── 瓷白齿孔票根 ──
  const ticket = el('div', 'mld-surf-ticket')
  const card = el('div', 'mld-surf-ticket__card')
  card.setAttribute('role', 'status')
  const tHead = el('div', 'mld-surf-ticket__head', '兴安笑满天 · 飞艇冲浪')
  const tX = el('button', 'mld-surf-ticket__x', '×')
  tX.type = 'button'
  tX.setAttribute('aria-label', '收起结算票根')
  tHead.append(tX)
  const seal = el('div', 'mld-surf-ticket__seal')
  const sealGrade = el('b', '')
  const sealTitle = el('small', '')
  seal.append(sealGrade, sealTitle)
  const craftLine = el('div', 'mld-surf-ticket__craft')
  const tScore = el('div', 'mld-surf-ticket__score', '0')
  const tPct = el('div', 'mld-surf-ticket__pct')
  const grid = el('div', 'mld-surf-ticket__grid')
  const cells = ['拾珠', '连击', '穿环', '奖券'].map(label => {
    const c = el('div', 'mld-surf-ticket__cell')
    const v = el('b', '', '0')
    c.append(v, el('span', '', label))
    grid.append(c)
    return v
  })
  const tear = el('div', 'mld-surf-ticket__tear')
  const rankRow = el('div', 'mld-surf-ticket__rank')
  const rankName = el('span', '')
  const rankNext = el('span', 'mld-surf-ticket__ranknext')
  rankRow.append(rankName, rankNext)
  const rankBar = el('div', 'mld-surf-ticket__rankbar')
  const rankFill = el('i', '')
  rankBar.append(rankFill)
  const hook = el('div', 'mld-surf-ticket__hook')
  const actions = el('div', 'mld-surf-ticket__actions')
  const saveBtn = el('button', 'mld-surf-btn', '保存明信片')
  saveBtn.type = 'button'
  const shopBtn = el('button', 'mld-surf-btn', '飞艇工坊')
  shopBtn.type = 'button'
  shopBtn.dataset.kind = 'plate'
  actions.append(saveBtn, shopBtn)
  card.append(tHead, seal, craftLine, tScore, tPct, grid, tear, rankRow, rankBar, hook, actions)
  ticket.append(card)

  let resultOpen = false
  const closeResult = () => {
    ticket.remove()
    resultOpen = false
  }
  tX.addEventListener('click', () => {
    closeResult()
    cb.onCloseResult()
  })
  saveBtn.addEventListener('click', () => cb.onDownloadPostcard())
  shopBtn.addEventListener('click', () => {
    closeResult()
    cb.onCloseResult()
    if (cb.onOpenShop) {
      cb.onOpenShop()
    } else if (lastState) {
      mount().append(scrim)
      shopOpen = true
      renderShop()
    }
  })

  // ── 码头珐琅小签（可点直接进工坊，站台一键换飞艇）──
  const dock = el('button', 'mld-surf-dock')
  dock.type = 'button'
  dock.style.pointerEvents = 'auto'
  dock.style.cursor = 'pointer'
  dock.style.border = '0'
  dock.addEventListener('click', () => cb.onOpenShop?.())
  let dockKey = ''

  const offKeys = claimKeys('pacific.surf', {
    tier: 'panel',
    active: () => shopOpen || resultOpen,
    close: () => {
      if (shopOpen) dismissShop()
      else if (resultOpen) {
        closeResult()
        cb.onCloseResult()
      }
    },
  })

  return {
    updateRide(s) {
      if (!s.riding) {
        plate.remove()
        drop.remove()
        lastScore = -1
        lastCombo = -1
        lastFever = null
        lastBoost = -1
        lastBoostState = ''
        lastFlashSeq = -1
        lastNeedle = -1
        lastGrade = ''
        return
      }
      const root = mount()
      if (plate.parentElement !== root) root.append(plate)
      if (s.score !== lastScore) {
        lastScore = s.score
        setText(scoreEl, String(s.score))
      }
      if (s.combo !== lastCombo) {
        lastCombo = s.combo
        comboEl.style.display = s.combo >= 2 ? '' : 'none'
        setText(comboEl, `×${s.combo}`)
      }
      if (s.fever !== lastFever) {
        lastFever = s.fever
        if (s.fever) plate.dataset.fever = '1'
        else delete plate.dataset.fever
      }
      const boost = Math.round(Math.min(100, Math.max(0, s.boost)) * 10) / 10
      if (boost !== lastBoost) {
        lastBoost = boost
        boostFill.style.transform = `scaleX(${boost / 100})`
      }
      const boostState = s.boosting ? 'fire' : boost >= 100 ? 'full' : ''
      if (boostState !== lastBoostState) {
        lastBoostState = boostState
        if (boostState) boostFill.dataset.state = boostState
        else delete boostFill.dataset.state
      }
      if (s.flashSeq !== lastFlashSeq) {
        lastFlashSeq = s.flashSeq
        if (s.flashText) {
          setText(flashEl, s.flashText)
          delete flashEl.dataset.on
          void flashEl.offsetWidth
          flashEl.dataset.on = '1'
        }
      }
      if (s.dropPhase !== null) {
        if (drop.parentElement !== root) root.append(drop)
        const p = Math.round(Math.min(1, Math.max(0, s.dropPhase)) * 1000) / 1000
        if (p !== lastNeedle) {
          lastNeedle = p
          needle.style.transform = `translateX(${(p * 212).toFixed(1)}px)`
        }
        const grade = s.dropResult ?? ''
        if (grade !== lastGrade) {
          lastGrade = grade
          if (grade) drop.dataset.grade = grade
          else delete drop.dataset.grade
          sayText(dropLabel, grade === 'perfect' ? '完美起航！' : grade === 'good' ? '稳健起航' : 'F 完美起航')
        }
      } else {
        drop.remove()
        lastNeedle = -1
        lastGrade = ''
      }
    },
    openShop(state, t = 'craft') {
      lastState = state
      tab = t
      renderShop()
      if (!shopOpen) {
        mount().append(scrim)
        shopOpen = true
      }
    },
    refreshShop(state) {
      lastState = state
      if (shopOpen) renderShop()
    },
    closeShop,
    get shopOpen() {
      return shopOpen
    },
    showResult(settlement, extra) {
      setText(sealGrade, settlement.grade)
      setText(sealTitle, settlement.gradeTitle)
      seal.style.animation = 'none'
      void seal.offsetWidth
      seal.style.animation = ''
      setText(craftLine, `${extra.craftName} · 全船 ${extra.total} 颗${settlement.isNewRecord ? ' · 新纪录！' : ''}`)
      setText(tScore, String(settlement.score))
      tPct.replaceChildren(document.createTextNode(`超越 ${settlement.percentile.toFixed(1)}% 游客`))
      if (settlement.ticketsEarned > 0) {
        tPct.append(document.createTextNode(' · '))
        const b = el('b', '', `奖券 +${settlement.ticketsEarned}`)
        tPct.append(b)
      }
      setText(cells[0]!, `${extra.mine}/${extra.pearlsN}`)
      setText(cells[1]!, `×${extra.maxCombo}`)
      setText(cells[2]!, String(extra.ringsPassed))
      setText(cells[3]!, `+${settlement.ticketsEarned}`)
      cells[3]!.parentElement!.dataset.gold = settlement.ticketsEarned > 0 ? '1' : ''
      setText(rankName, settlement.rank)
      const cur = SURF_RANKS.find(r => r.name === settlement.rank)
      const nxt = settlement.nextRank ? SURF_RANKS.find(r => r.name === settlement.nextRank) : null
      if (cur && nxt) {
        rankFill.style.transform = `scaleX(${Math.min(1, Math.max(0, settlement.rankPct / 100))})`
        setText(rankNext, `下一段位 · ${nxt.name}`)
        setText(hook, `本局 +${settlement.score} 分计入段位 · 距下一段位还差 ${settlement.rankGap} 分`)
      } else {
        rankFill.style.transform = 'scaleX(1)'
        setText(rankNext, '段位已满')
        setText(hook, '星潮之巅')
      }
      if (!resultOpen) {
        mount().append(ticket)
        resultOpen = true
      }
    },
    closeResult,
    get resultOpen() {
      return resultOpen
    },
    setDockBadge(show, balance, craftName) {
      if (!show) {
        dock.remove()
        dockKey = ''
        return
      }
      const key = `${balance}|${craftName}`
      if (key !== dockKey) {
        dockKey = key
        dock.replaceChildren(document.createTextNode(`${craftName} · `), el('b', '', `${balance} 券`))
      }
      const root = mount()
      if (dock.parentElement !== root) root.append(dock)
    },
    dispose() {
      offKeys()
      plate.remove()
      drop.remove()
      scrim.remove()
      ticket.remove()
      dock.remove()
      if (ownStyle) style?.remove()
      shopOpen = false
      resultOpen = false
      lastState = null
    },
  }
}