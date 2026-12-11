/**
 * IDOK-644 皇家旋转木马 UI（L2 · DOM）：乘坐星运匾 + 摘星准星签（RideHud）与「御马典藏阁」单屏 Tab 抽屉。
 *
 * - 只用笑满天「珐琅灯牌」令牌（--mld-*，挂在 .mld-ui 上），自带一段 <style>，dispose 一并摘掉；不碰 merryland-ui.css。
 * - 匾挂左上区名牌下（208px），签横在 F 提示条正上方（252×44）；文本只在内容变化时重写，轨道每帧只改 transform。
 * - 抽屉单屏无滚动：祈愿九驹格 / 星海盛典 / 留影票根三页，Esc / 遮罩 / × 关闭；余额不足浮暖黄铜转化条。
 * - 无 DOM（Node 单测）返回安全空壳；dispose 后一切空操作。
 */
import type { GameView } from './game.ts'
import type { CarouselPostcardResult, PostcardStyleId } from './postcard.ts'
import { claimKeys } from '../../../keys.ts'
import {
  GALA_DURATION_S,
  GALA_MULT,
  PITY_SR,
  PITY_SSR,
  PRICES,
  STEEDS,
  steedById,
  type RideGrade,
  type StablesSnapshot,
  type SteedId,
  type WishResult,
} from './stables.ts'

export type CarouselTab = 'steeds' | 'gala' | 'postcard'

export interface SettlementBanner {
  readonly grade: RideGrade
  readonly score: number
  readonly maxCombo: number
  readonly reward: number
  readonly newlyGilded: boolean
  readonly steedName: string
}

export interface CarouselUiCallbacks {
  onEquip(id: SteedId): void
  onWish(count: 1 | 3): void
  onTrial(id: SteedId): void
  onGala(kind: 'lantern' | 'royal'): void
  onUnlockPostcard(style: 'gilded' | 'deer'): void
  onCapturePostcard(style: PostcardStyleId): void
  onQuickSnap(): void
  onPreviewTopup(amount: number): void
  /** 仅 ?verify 预览环境开放试充按钮；线上生产默认关闭，改展示游园赚券引导。 */
  readonly allowPreviewTopup?: boolean
  onClose(): void
}

export interface CarouselUi {
  readonly open: boolean
  updateRideHud(
    view: GameView | null,
    steed: { name: string; rarity: string; gilded: boolean } | null,
    galaRemainS: number,
    lastGrade?: { label: string; seq: number } | null,
  ): void
  openPanel(tab: CarouselTab, snapshot: StablesSnapshot, opts?: { settlement?: SettlementBanner | null; postcard?: CarouselPostcardResult | null }): void
  syncSnapshot(
    snapshot: StablesSnapshot,
    opts?: {
      wishResults?: readonly WishResult[] | null
      postcard?: CarouselPostcardResult | null
      insufficient?: { need: number; balance: number } | null
      notice?: string | null
    },
  ): void
  closePanel(): void
  dispose(): void
}

/** 与 game.ts FEVER_COMBO 同值；不值导入 game.ts，避免把园区数据链带进本模块。 */
const FEVER_COMBO = 5
const TOPUP_PREVIEW = 50
const STYLE_ID = 'mld-crs-style'

const ICONS = {
  horse: '<path d="M6.5 20h11M8.5 20c0-4 1.2-6.4 4-8.2L11 9.5l.8-3 2.7 1.2 3.5 3.6c.9 1 .9 2.5-.1 3.4l-2.2 2c-.8.7-1.2 1.5-1.2 3.3M14.4 10.6h.01"/>',
  star: '<path d="M12 3.5l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  lantern: '<path d="M9.5 4.5h5M12 2.5v2M7.5 8.5c0-2.2 2-4 4.5-4s4.5 1.8 4.5 4v5c0 2.2-2 4-4.5 4s-4.5-1.8-4.5-4zM12 4.5v13M9.5 17.5h5M12 17.5v3"/>',
  camera: '<path d="M4 8h3.2L9 5.5h6L16.8 8H20v11H4zM12 16.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z"/>',
  crown: '<path d="M4.5 17.5h15M5 8.5l3.5 3 3.5-5 3.5 5 3.5-3-1.5 9h-11z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  coin: '<path d="M12 3.8a8.2 8.2 0 1 0 0 16.4 8.2 8.2 0 0 0 0-16.4zM9.4 9.4h5.2v5.2H9.4z"/>',
} as const

const svg = (name: keyof typeof ICONS): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`

/** 九驹专属微型纹章：24×24 手工线描，stroke 1.6，着色随 currentColor（嵌徽章时注入 accentHex）。 */
const CRESTS: Record<SteedId, string> = {
  // 雪影白驹：六瓣霜星 + 中央骏马剪影
  'snow-steed':
    '<path d="M12 3.2l7.6 13.2H4.4zM12 20.8L4.4 7.6h15.2z"/>' +
    '<path d="M10.2 15.3c-.2-1.8.4-3.1 1.7-4l-.4-1.4 1.6.7 1.3 1.4c.5.6.4 1.3-.2 1.8l-.8.7c-.4.4-.7.8-.7 1.5"/>',
  // 碧玉青骢：莲瓣玉环 + 踏云纹
  'jade-steed':
    '<circle cx="12" cy="9.8" r="6.1"/>' +
    '<path d="M12 5.4c1.4 1.6 1.4 3.2 0 4.8-1.4-1.6-1.4-3.2 0-4.8z"/>' +
    '<path d="M8.5 7.4c1.9.3 2.9 1.3 3.1 3M15.5 7.4c-1.9.3-2.9 1.3-3.1 3"/>' +
    '<path d="M4.4 18.6c1.6-1.7 3.5-1.7 5.1 0 1.6-1.7 3.4-1.7 5 0 1.6-1.7 3.5-1.7 5.1 0M7.2 21.2h9.6"/>',
  // 丹霞赤兔：烈焰流鬃马首
  'danxia-chitu':
    '<path d="M8.2 20.6c-.3-4.4.8-7.6 3.4-9.6l-.9-2.6 2.6 1.1 3.3 3.3c1 1 1 2.6-.1 3.5l-2 1.8c-.9.8-1.3 1.6-1.3 2.5"/>' +
    '<path d="M11.6 8.4c-1.2-1.7-1-3.4.6-4.9-.2 1.5.5 2.5 1.9 3 1.6.6 2.4 1.7 2.3 3.4"/>' +
    '<path d="M6.4 12.6c-1.4-1-1.8-2.4-1-4 .9.8 1.9 1.1 3 .9M14.9 12.3h.01"/>',
  // 青花瓷驹：缠枝青花云瓶
  'porcelain-steed':
    '<path d="M9.4 3.4h5.2M10.5 3.4v2.2c0 1-.5 1.7-1.4 2.4-1.5 1.1-2.3 2.5-2.3 4.4 0 3.6 2.3 6.1 5.2 6.1s5.2-2.5 5.2-6.1c0-1.9-.8-3.3-2.3-4.4-.9-.7-1.4-1.4-1.4-2.4V3.4"/>' +
    '<path d="M8.7 13c1.2-1.4 2.5-1.4 3.3 0 .8 1.4 2.1 1.4 3.3 0M9.4 16.3c1.7 1 3.5 1 5.2 0"/>',
  // 墨玉麒麟：祥火麒麟瑞角印（方印框）
  'ink-qilin':
    '<rect x="3.4" y="3.4" width="17.2" height="17.2" rx="3"/>' +
    '<path d="M8.2 16.9c-.2-2.9.7-5 2.5-6.3l-.6-1.8 1.9.8 2.3 2.2c.8.8.8 2-.1 2.7l-1.4 1.2c-.6.5-.9 1-.9 1.5"/>' +
    '<path d="M11.5 8.8l1-3 1.5 2.5M6.5 12.9c-.9-.7-1.1-1.6-.6-2.7M13.7 12h.01"/>',
  // 鎏金飞翼天马：舒展双翼 + 天马身躯
  'gilded-pegasus':
    '<path d="M10.6 11.9C7.8 11.7 5.4 10 3.8 6.9c2.6.5 4.7.2 6.3-1M13.4 11.9c2.8-.2 5.2-1.9 6.8-5-2.6.5-4.7.2-6.3-1"/>' +
    '<path d="M5.9 9.4c1.5.2 2.8 0 3.9-.7M18.1 9.4c-1.5.2-2.8 0-3.9-.7"/>' +
    '<path d="M9.8 20.2c-.1-3 .8-5.3 2.2-6.7 1.4 1.4 2.3 3.7 2.2 6.7M12 13.5v6.7"/>',
  // 孔雀仙鹿：开屏翎羽 + 仙鹿首
  'peacock-deer':
    '<path d="M12 13.2C7.6 12.6 4.7 10 3.6 6.1M12 13.2c-2.4-2.6-3.2-5.6-2.4-9M12 13.2V3.8M12 13.2c2.4-2.6 3.2-5.6 2.4-9M12 13.2c4.4-.6 7.3-3.2 8.4-7.1"/>' +
    '<path d="M5.6 7.4h.01M9.5 5.4h.01M12 5.2h.01M14.5 5.4h.01M18.4 7.4h.01"/>' +
    '<path d="M9.9 20.6c0-2.4.8-4.2 2.1-5.2 1.3 1 2.1 2.8 2.1 5.2M12 15.4v5.2"/>',
  // 星海九色鹿：分叉星辉鹿角 + 背光星轮
  'nine-color-deer':
    '<circle cx="12" cy="14" r="6.4"/>' +
    '<path d="M10.2 16.9c-1.7-1.1-2.7-2.8-2.9-5M7.3 11.9l-1.7-.8M7.6 14l-1.9.3M13.8 16.9c1.7-1.1 2.7-2.8 2.9-5M16.7 11.9l1.7-.8M16.4 14l1.9.3"/>' +
    '<path d="M10.5 19.4c0-1.7.6-3 1.5-3.8.9.8 1.5 2.1 1.5 3.8"/>' +
    '<path d="M12 2.6l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/>',
  // 漓江玄龙驹：龙首 + 山水祥云
  'guilin-dragon':
    '<path d="M7.4 12.6c-.3-2.8.9-5 3.4-6.2l-.4-2.4 2.2 1.3c2.3.4 3.9 1.7 4.6 3.9l1.8.7-1.6 1.2c-.2 1.6-1.2 2.7-2.9 3.2"/>' +
    '<path d="M13.1 8.7h.01M16.4 15.4c1.8-.4 3 .3 3.4 1.9"/>' +
    '<path d="M3.6 18.2l2.9-3.4 2.3 2.7 2.5-3.2 2.9 3.9"/>' +
    '<path d="M4 20.8c1.5-1.3 3-1.3 4.5 0 1.5-1.3 3-1.3 4.5 0 1.5-1.3 3-1.3 4.5 0"/>',
}

/** 神驹专属纹章 SVG（24×24 / stroke 1.6 / currentColor），供徽章与单测直接取用。 */
export const steedCrestSvg = (id: SteedId): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CRESTS[id]}</svg>`

/** 中式双标收藏印：保留原字母，兼容既有稀有度匹配。 */
const RARITY_LABEL: Record<string, string> = { R: '雅·R', SR: '珍·SR', SSR: '御·SSR', UR: '绝·UR' }
const rarityLabel = (r: string): string => RARITY_LABEL[r] ?? r

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

const PC_STYLES: readonly { id: PostcardStyleId; label: string; unlock: 'gilded' | 'deer' | null }[] = [
  { id: 'classic', label: '瓷白经典', unlock: null },
  { id: 'film2005', label: '2005胶片', unlock: null },
  { id: 'gilded', label: '鎏金夜宴', unlock: 'gilded' },
  { id: 'deer', label: '九色鹿', unlock: 'deer' },
]

const CSS = `
.mld-crs-plaque {
  position: absolute;
  left: calc(14px + env(safe-area-inset-left));
  top: calc(88px + env(safe-area-inset-top));
  width: 208px;
  box-sizing: border-box;
  padding: 8px 10px 9px;
  border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  pointer-events: none;
  animation: mld-crs-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-crs-plaque[hidden], .mld-crs-tag[hidden], .mld-crs-mask[hidden],
.mld-crs-tab[hidden], .mld-crs-settle[hidden], .mld-crs-galaline[hidden],
.mld-crs-notice[hidden], .mld-crs-lack[hidden], .mld-crs-reveal[hidden],
.mld-crs-photo[hidden], .mld-crs-empty[hidden], .mld-crs-gala[hidden],
.mld-crs-gild[hidden] { display: none; }
.mld-crs-plaque__head { display: flex; align-items: center; gap: 6px; }
.mld-crs-seal {
  display: inline-grid;
  place-items: center;
  min-width: 28px;
  height: 18px;
  padding: 0 4px;
  box-sizing: border-box;
  border: 1.5px solid currentColor;
  border-radius: 4px;
  font: 700 11px / 1 var(--mld-num);
  letter-spacing: 0.04em;
  color: var(--mld-on-plate-2);
}
.mld-crs-seal[data-rarity="SR"] { color: #6fd8c8; }
.mld-crs-seal[data-rarity="SSR"] { color: var(--mld-brass); }
.mld-crs-seal[data-rarity="UR"] { color: var(--mld-red-lt); }
.mld-crs-seal[data-gilded="1"] { color: var(--mld-bulb); box-shadow: 0 0 6px rgba(255, 230, 160, 0.45); }
.mld-crs-plaque__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font: 700 15px / 1.2 var(--mld-disp);
  letter-spacing: var(--mld-track-body);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mld-crs-snap {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 6px;
  background: var(--mld-fill);
  color: var(--mld-cream);
  cursor: pointer;
  pointer-events: auto;
}
.mld-crs-snap svg { width: 16px; height: 16px; }
.mld-crs-snap:hover { border-color: var(--mld-bulb); color: var(--mld-bulb); }
.mld-crs-plaque__nums { display: flex; align-items: baseline; gap: 8px; margin-top: 5px; }
.mld-crs-score { font: 700 22px / 1 var(--mld-num); font-variant-numeric: tabular-nums; }
.mld-crs-combo { font: 600 13px / 1 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-on-plate-3); }
.mld-crs-combo[data-hot="1"] { color: var(--mld-bulb); }
.mld-crs-gala { margin-left: auto; font: 600 11px / 1 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-bulb); white-space: nowrap; }
.mld-crs-fever { height: 3px; margin-top: 6px; border-radius: 2px; background: var(--mld-fill-2); overflow: hidden; }
.mld-crs-fever i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--mld-brass), var(--mld-bulb));
  transform-origin: left;
  transform: scaleX(0);
  will-change: transform;
}
.mld-crs-fever[data-fever="1"] { box-shadow: 0 0 8px rgba(255, 230, 160, 0.6); }
.mld-crs-tag {
  position: absolute;
  left: 50%;
  bottom: calc(138px + env(safe-area-inset-bottom));
  width: 252px;
  height: 44px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 12px 5px 8px;
  border-radius: 8px;
  background: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream), var(--mld-drop);
  transform: translateX(-50%);
  pointer-events: none;
}
.mld-crs-lanes { position: relative; width: 26px; height: 34px; display: grid; grid-template-rows: repeat(3, 1fr); gap: 2px; }
.mld-crs-lane { border-radius: 2px; background: var(--mld-fill); border: 1px solid transparent; }
.mld-crs-lane[data-target="1"] {
  border-color: var(--mld-bulb);
  background: rgba(255, 230, 160, 0.18);
  box-shadow: 0 0 6px rgba(255, 230, 160, 0.5);
}
.mld-crs-needle {
  position: absolute;
  left: -2px;
  top: 0;
  width: 30px;
  height: 3px;
  border-radius: 2px;
  background: var(--mld-red);
  box-shadow: 0 0 4px rgba(207, 58, 43, 0.8);
  will-change: transform;
}
.mld-crs-track { position: relative; flex: 1; height: 10px; border-radius: 5px; background: var(--mld-fill-2); }
.mld-crs-track i {
  position: absolute;
  inset: 0;
  border-radius: 5px;
  background: linear-gradient(90deg, var(--mld-navy-soft), var(--mld-brass));
  transform-origin: left;
  transform: scaleX(0);
  will-change: transform;
}
.mld-crs-ring {
  position: absolute;
  right: -6px;
  top: 50%;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  box-sizing: border-box;
  border: 2px solid var(--mld-red);
  border-radius: 50%;
  background: var(--mld-navy);
  color: var(--mld-cream);
  font: 700 12px / 1 var(--mld-num);
}
.mld-crs-tag[data-sweet="1"] .mld-crs-ring {
  border-color: var(--mld-bulb);
  background: var(--mld-red);
  color: var(--mld-bulb);
  box-shadow: 0 0 10px rgba(255, 230, 160, 0.8);
}
.mld-crs-grade {
  position: absolute;
  left: 50%;
  top: -26px;
  transform: translateX(-50%);
  font: 700 16px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track-title);
  color: var(--mld-bulb);
  text-shadow: 0 2px 0 var(--mld-navy-d);
  white-space: nowrap;
  opacity: 0;
}
.mld-crs-grade.is-on { animation: mld-crs-grade 0.45s var(--mld-ease) both; }
@keyframes mld-crs-grade {
  0% { opacity: 1; translate: 0 0; }
  70% { opacity: 1; }
  100% { opacity: 0; translate: 0 -8px; }
}
@keyframes mld-crs-rise {
  from { opacity: 0; translate: 0 var(--mld-rise); }
  to { opacity: 1; translate: 0 0; }
}
.mld-crs-mask {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 12px;
  box-sizing: border-box;
  background: var(--mld-scrim);
  pointer-events: auto;
}
.mld-crs-card {
  position: relative;
  width: min(680px, 100%);
  max-height: min(560px, 88vh);
  max-height: min(560px, 88dvh);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--mld-r-paper);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-shadow-lift);
  color: var(--mld-cream);
  animation: mld-crs-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-crs-card button { font-family: var(--mld-font); }
.mld-crs-bar { display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px; border-bottom: 1.5px dashed var(--mld-line-strong); }
.mld-crs-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font: 700 16px / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  white-space: nowrap;
}
.mld-crs-title svg { width: 18px; height: 18px; color: var(--mld-brass); }
.mld-crs-tabs { display: flex; gap: 4px; margin-left: 4px; }
.mld-crs-tabbtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1.5px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--mld-on-plate-2);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-tabbtn svg { width: 15px; height: 15px; }
.mld-crs-tabbtn:hover { border-color: var(--mld-line-hover); color: var(--mld-cream); }
.mld-crs-tabbtn[data-on="1"] { border-color: var(--mld-brass); background: var(--mld-fill-2); color: var(--mld-cream); }
.mld-crs-balance {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  height: 26px;
  padding: 0 9px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 6px;
  background: var(--mld-fill);
  font: 700 14px / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-bulb);
  white-space: nowrap;
}
.mld-crs-balance svg { width: 15px; height: 15px; }
.mld-crs-balance__label { font: 600 11px / 1 var(--mld-font); letter-spacing: 0.05em; color: var(--mld-on-plate-2); }
.mld-crs-crest {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  box-sizing: border-box;
  border: 1px solid var(--mld-brass);
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--mld-navy), inset 0 0 0 3px var(--mld-brass);
  background: var(--mld-fill);
}
.mld-crs-crest svg { width: 15px; height: 15px; }
.mld-crs-cell[data-gilded="1"] .mld-crs-crest { box-shadow: inset 0 0 0 2px var(--mld-navy), inset 0 0 0 3px var(--mld-bulb), 0 0 6px rgba(255, 230, 160, 0.55); }
.mld-crs-pick .mld-crs-crest { width: 30px; height: 30px; }
.mld-crs-pick .mld-crs-crest svg { width: 19px; height: 19px; }
.mld-crs-close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--mld-cream);
  cursor: pointer;
}
.mld-crs-close svg { width: 15px; height: 15px; }
.mld-crs-close:hover { border-color: var(--mld-red); color: var(--mld-red-lt); }
.mld-crs-settle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1.5px dashed var(--mld-line-strong);
  background: var(--mld-fill);
  font-size: 13px;
  font-weight: 600;
}
.mld-crs-settle__grade {
  padding: 1px 6px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 4px;
  font: 700 15px / 1.3 var(--mld-num);
  color: var(--mld-bulb);
}
.mld-crs-settle__nums { font-family: var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-on-plate-2); white-space: nowrap; }
.mld-crs-gild { display: inline-flex; align-items: center; gap: 4px; color: var(--mld-bulb); white-space: nowrap; }
.mld-crs-gild svg { width: 14px; height: 14px; }
.mld-crs-settle__btn {
  margin-left: auto;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: var(--mld-red);
  color: var(--mld-cream);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-settle__btn:hover { background: var(--mld-red-hi); }
.mld-crs-body { position: relative; flex: 1; min-height: 0; display: flex; padding: 12px; }
.mld-crs-tab { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
.mld-crs-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(3, 1fr); grid-auto-rows: 1fr; gap: 6px; }
.mld-crs-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-height: 0;
  padding: 6px 8px;
  overflow: hidden;
  border: 1.5px solid var(--mld-line);
  border-radius: 8px;
  background: var(--mld-fill);
  color: var(--mld-cream);
  text-align: left;
  cursor: pointer;
}
.mld-crs-cell:hover { border-color: var(--mld-line-hover); }
.mld-crs-cell[data-on="1"] { border-color: var(--mld-bulb); background: var(--mld-fill-2); box-shadow: inset 0 0 0 1px var(--mld-bulb); }
.mld-crs-cell__top { display: flex; align-items: center; gap: 5px; }
.mld-crs-cell__top .mld-crs-cell__seal { margin-left: auto; }
.mld-crs-swatch { width: 8px; height: 8px; box-sizing: border-box; border-radius: 2px; transform: rotate(45deg); flex: none; opacity: 0.85; }
.mld-crs-cell[data-gilded="1"] .mld-crs-swatch { box-shadow: 0 0 6px rgba(255, 230, 160, 0.7); opacity: 1; }
.mld-crs-cell__seal {
  display: inline-grid;
  place-items: center;
  height: 15px;
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 3px;
  font: 700 10px / 1 var(--mld-num);
  color: var(--mld-on-plate-2);
}
.mld-crs-cell__seal[data-rarity="SR"] { color: #6fd8c8; }
.mld-crs-cell__seal[data-rarity="SSR"] { color: var(--mld-brass); }
.mld-crs-cell__seal[data-rarity="UR"] { color: var(--mld-red-lt); }
.mld-crs-cell[data-gilded="1"] .mld-crs-cell__seal { color: var(--mld-bulb); }
.mld-crs-cell__name { overflow: hidden; font: 700 13px / 1.2 var(--mld-disp); white-space: nowrap; text-overflow: ellipsis; }
.mld-crs-cell[data-owned="0"] .mld-crs-cell__name { color: var(--mld-on-plate-2); }
.mld-crs-cell__status { font-size: 11px; font-weight: 500; color: var(--mld-on-plate-3); }
.mld-crs-cell[data-active="1"] .mld-crs-cell__status { color: var(--mld-bulb); }
.mld-crs-pick {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 5px 9px;
  border: 1.5px dashed var(--mld-line-strong);
  border-radius: 8px;
  background: var(--mld-fill);
  font-size: 13px;
}
.mld-crs-pick__title { font: 700 14px / 1.2 var(--mld-disp); color: var(--mld-bulb); white-space: nowrap; }
.mld-crs-pick__mult { font-family: var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-on-plate-2); white-space: nowrap; }
.mld-crs-pick__fortune { flex: 1; min-width: 0; overflow: hidden; font-size: 12px; color: var(--mld-on-plate-2); white-space: nowrap; text-overflow: ellipsis; }
.mld-crs-pick__btn {
  height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: 6px;
  background: var(--mld-red);
  color: var(--mld-cream);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-pick__btn:hover { background: var(--mld-red-hi); }
.mld-crs-pick__btn:disabled { opacity: 0.5; cursor: default; }
.mld-crs-wishbar { display: flex; align-items: center; gap: 8px; }
.mld-crs-wish1 {
  height: 38px;
  padding: 0 12px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 8px;
  background: transparent;
  color: var(--mld-cream);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-wish1:hover { background: var(--mld-fill-2); }
.mld-crs-wish3 {
  height: 38px;
  padding: 0 16px;
  border: none;
  border-radius: 8px;
  background: var(--mld-red);
  box-shadow: 0 3px 0 var(--mld-red-d);
  color: var(--mld-cream);
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-wish3:hover { background: var(--mld-red-hi); }
.mld-crs-wish3:active { transform: translateY(2px); box-shadow: 0 1px 0 var(--mld-red-d); }
.mld-crs-pity { margin-left: auto; font: 600 12px / 1.3 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-on-plate-2); white-space: nowrap; }
.mld-crs-reveal {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 16px;
  background: var(--mld-navy-d);
  animation: mld-crs-rise var(--mld-fast) var(--mld-ease) both;
}
.mld-crs-reveal__row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 250px;
  padding: 8px 14px;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 8px;
  background: var(--mld-fill);
}
.mld-crs-reveal__name { font: 700 15px / 1.2 var(--mld-disp); }
.mld-crs-reveal__tag { margin-left: auto; font-size: 12px; font-weight: 600; color: var(--mld-on-plate-2); white-space: nowrap; }
.mld-crs-reveal__tag[data-new="1"] { color: var(--mld-bulb); }
.mld-crs-reveal__ok {
  height: 38px;
  margin-top: 4px;
  padding: 0 24px;
  border: none;
  border-radius: 8px;
  background: var(--mld-red);
  box-shadow: 0 3px 0 var(--mld-red-d);
  color: var(--mld-cream);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}
.mld-crs-galaline {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 8px;
  background: rgba(255, 230, 160, 0.1);
  font-size: 13px;
  font-weight: 700;
  color: var(--mld-bulb);
}
.mld-crs-galaline svg { width: 16px; height: 16px; flex: none; }
.mld-crs-galarow {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 10px;
  background: var(--mld-fill);
}
.mld-crs-galarow > svg { width: 24px; height: 24px; flex: none; color: var(--mld-brass); }
.mld-crs-galarow--royal > svg { color: var(--mld-red-lt); }
.mld-crs-galarow__txt { flex: 1; min-width: 0; }
.mld-crs-galarow__txt b { display: block; font: 700 15px / 1.3 var(--mld-disp); letter-spacing: var(--mld-track-body); }
.mld-crs-galarow__txt small { display: block; margin-top: 3px; font-size: 12px; color: var(--mld-on-plate-2); }
.mld-crs-galabtn {
  height: 40px;
  padding: 0 14px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 8px;
  background: transparent;
  color: var(--mld-cream);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-galabtn:hover { background: var(--mld-fill-2); }
.mld-crs-galabtn--royal { border: none; background: var(--mld-red); box-shadow: 0 3px 0 var(--mld-red-d); }
.mld-crs-galabtn--royal:hover { background: var(--mld-red-hi); }
.mld-crs-tab--postcard { flex-direction: row; gap: 12px; }
.mld-crs-preview {
  position: relative;
  flex: none;
  height: 100%;
  aspect-ratio: 9 / 16;
  display: grid;
  place-items: center;
  overflow: hidden;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 8px;
  background: var(--mld-navy-d);
}
.mld-crs-photo { width: 100%; height: 100%; object-fit: contain; display: block; }
.mld-crs-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; font-size: 13px; color: var(--mld-on-plate-3); }
.mld-crs-empty svg { width: 28px; height: 28px; }
.mld-crs-pcctl { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.mld-crs-styles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.mld-crs-style {
  height: 36px;
  padding: 0 6px;
  border: 1.5px solid var(--mld-line-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--mld-on-plate-2);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-style:hover { border-color: var(--mld-line-hover); color: var(--mld-cream); }
.mld-crs-style[data-on="1"] { border-color: var(--mld-bulb); background: var(--mld-fill-2); color: var(--mld-cream); }
.mld-crs-retake {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  border: 1.5px dashed var(--mld-line-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--mld-cream);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.mld-crs-retake svg { width: 15px; height: 15px; }
.mld-crs-retake:hover { border-color: var(--mld-bulb); }
.mld-crs-save {
  height: 42px;
  border: none;
  border-radius: 8px;
  background: var(--mld-red);
  box-shadow: 0 3px 0 var(--mld-red-d);
  color: var(--mld-cream);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}
.mld-crs-save:hover { background: var(--mld-red-hi); }
.mld-crs-copy {
  height: 36px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 6px;
  background: transparent;
  color: var(--mld-cream);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.mld-crs-copy:hover { background: var(--mld-fill-2); }
.mld-crs-save:disabled, .mld-crs-copy:disabled { opacity: 0.45; cursor: default; }
.mld-crs-serial { font: 600 11px / 1 var(--mld-num); color: var(--mld-on-plate-3); text-align: center; }
.mld-crs-notice { padding: 6px 12px; border-top: 1.5px dashed var(--mld-line-strong); font-size: 12px; font-weight: 600; color: var(--mld-bulb); }
.mld-crs-lack {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1.5px solid var(--mld-brass);
  background: rgba(232, 170, 54, 0.12);
  font-size: 13px;
  font-weight: 600;
  color: var(--mld-bulb);
}
.mld-crs-lack__btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  height: 32px;
  padding: 0 10px;
  border: 1.5px solid var(--mld-brass);
  border-radius: 6px;
  background: var(--mld-navy);
  color: var(--mld-bulb);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.mld-crs-lack__btn svg { width: 14px; height: 14px; }
.mld-crs-lack__btn:hover { background: var(--mld-plate-hi); }
html[data-input-mode="touch"] .mld-crs-card button { min-height: 42px; }
html[data-input-mode="touch"] .mld-crs-snap, html[data-input-mode="touch"] .mld-crs-close { width: 42px; height: 42px; }
html[data-input-mode="touch"] .mld-crs-ring b { display: none; }
html[data-input-mode="touch"] .mld-crs-ring::after { content: ''; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
@media (max-width: 700px) {
  .mld-crs-tag { bottom: calc(24px + var(--mld-h) + 10px + env(safe-area-inset-bottom)); }
}
@media (max-width: 560px) {
  .mld-crs-bar { flex-wrap: wrap; gap: 6px; padding: 8px 10px 6px; }
  .mld-crs-title { font-size: 14px; }
  .mld-crs-tabbtn { padding: 0 7px; font-size: 12px; }
  .mld-crs-cell__top .mld-crs-swatch { display: none; }
  .mld-crs-crest { width: 22px; height: 22px; }
  .mld-crs-crest svg { width: 14px; height: 14px; }
  .mld-crs-tab--postcard { flex-direction: column; gap: 8px; }
  .mld-crs-preview { height: 42%; align-self: center; }
  .mld-crs-pcctl { min-height: 0; gap: 6px; }
  .mld-crs-style { height: 32px; }
  .mld-crs-retake, .mld-crs-copy { height: 32px; }
  .mld-crs-save { height: 38px; }
  .mld-crs-galarow { padding: 9px 10px; gap: 8px; }
  .mld-crs-galarow__txt small { font-size: 11px; }
}
@media (max-height: 480px) {
  .mld-crs-plaque { top: calc(64px + env(safe-area-inset-top)); width: 176px; }
  .mld-crs-body { padding: 8px; }
  .mld-crs-tab { gap: 6px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-crs-plaque, .mld-crs-card, .mld-crs-reveal, .mld-crs-grade.is-on { animation: none; }
  .mld-crs-grade.is-on { opacity: 1; }
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function btn(cls: string, label: string): HTMLButtonElement {
  const b = el('button', cls, label)
  b.type = 'button'
  return b
}

function icon(host: HTMLElement, name: keyof typeof ICONS): void {
  host.innerHTML = svg(name)
}

function setText(e: HTMLElement, s: string): void {
  if (e.textContent !== s) e.textContent = s
}

function flag(e: HTMLElement, k: string, on: boolean): void {
  if (on) e.dataset[k] = '1'
  else delete e.dataset[k]
}

const NOOP: CarouselUi = {
  open: false,
  updateRideHud() {},
  openPanel() {},
  syncSnapshot() {},
  closePanel() {},
  dispose() {},
}

export function createCarouselUi(callbacks: CarouselUiCallbacks): CarouselUi {
  if (typeof document === 'undefined') return NOOP

  const existingStyle = document.getElementById(STYLE_ID)
  const ownStyle = !existingStyle
  const style = existingStyle ?? el('style', '')
  if (ownStyle) {
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const existingRoot = document.querySelector<HTMLElement>('.mld-ui')
  const ownRoot = !existingRoot
  const root = existingRoot ?? el('div', 'mld-ui')
  if (ownRoot) document.body.append(root)

  /* ---- RideHud：星运匾 ---- */
  const plaque = el('div', 'mld-crs-plaque')
  plaque.hidden = true
  plaque.setAttribute('role', 'status')
  plaque.setAttribute('aria-label', '星运匾')
  const pHead = el('div', 'mld-crs-plaque__head')
  const pSeal = el('span', 'mld-crs-seal')
  const pName = el('b', 'mld-crs-plaque__name')
  const snapBtn = btn('mld-crs-snap', '')
  snapBtn.setAttribute('aria-label', '留影')
  icon(snapBtn, 'camera')
  pHead.append(pSeal, pName, snapBtn)
  const pNums = el('div', 'mld-crs-plaque__nums')
  const pScore = el('span', 'mld-crs-score', '0')
  const pCombo = el('span', 'mld-crs-combo', '×0')
  const pGala = el('span', 'mld-crs-gala')
  pGala.hidden = true
  pNums.append(pScore, pCombo, pGala)
  const fever = el('div', 'mld-crs-fever')
  const feverFill = el('i', '')
  fever.append(feverFill)
  plaque.append(pHead, pNums, fever)

  /* ---- RideHud：摘星准星签 ---- */
  const tag = el('div', 'mld-crs-tag')
  tag.hidden = true
  tag.setAttribute('aria-hidden', 'true')
  const lanes = el('div', 'mld-crs-lanes')
  const laneCells = [1, 0, -1].map(l => {
    const c = el('i', 'mld-crs-lane')
    c.dataset.lane = String(l)
    lanes.append(c)
    return c
  })
  const needle = el('span', 'mld-crs-needle')
  lanes.append(needle)
  const track = el('div', 'mld-crs-track')
  const trackFill = el('i', '')
  const ring = el('span', 'mld-crs-ring')
  ring.append(el('b', '', 'F'))
  track.append(trackFill, ring)
  const gradeFloat = el('span', 'mld-crs-grade')
  tag.append(lanes, track, gradeFloat)

  /* ---- 典藏阁：遮罩 + 单屏板 ---- */
  const mask = el('div', 'mld-crs-mask')
  mask.hidden = true
  const card = el('div', 'mld-crs-card')
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-label', '皇家旋转木马')

  const bar = el('div', 'mld-crs-bar')
  const title = el('h2', 'mld-crs-title')
  const titleIco = el('span', '')
  icon(titleIco, 'horse')
  title.append(titleIco, el('span', '', '皇家旋转木马'))
  const tabsBar = el('div', 'mld-crs-tabs')
  const TAB_DEFS: readonly { id: CarouselTab; label: string; ico: keyof typeof ICONS }[] = [
    { id: 'steeds', label: '御马祈愿', ico: 'horse' },
    { id: 'gala', label: '星海盛典', ico: 'lantern' },
    { id: 'postcard', label: '留影票根', ico: 'camera' },
  ]
  const tabBtns = TAB_DEFS.map(t => {
    const b = btn('mld-crs-tabbtn', '')
    const i = el('span', '')
    icon(i, t.ico)
    b.append(i, el('span', '', t.label))
    b.dataset.tab = t.id
    tabsBar.append(b)
    return b
  })
  const balance = el('span', 'mld-crs-balance')
  const balIco = el('span', '')
  icon(balIco, 'coin')
  const balNum = el('span', '', '0')
  balance.append(balIco, el('span', 'mld-crs-balance__label', '星运券'), balNum)
  const closeBtn = btn('mld-crs-close', '')
  closeBtn.setAttribute('aria-label', '关闭')
  icon(closeBtn, 'close')
  bar.append(title, tabsBar, balance, closeBtn)

  const settle = el('div', 'mld-crs-settle')
  settle.hidden = true
  const sGrade = el('span', 'mld-crs-settle__grade')
  const sNums = el('span', 'mld-crs-settle__nums')
  const sGild = el('span', 'mld-crs-gild')
  sGild.hidden = true
  const sGildIco = el('span', '')
  icon(sGildIco, 'crown')
  const sGildTxt = el('span', '')
  sGild.append(sGildIco, sGildTxt)
  const sBtn = btn('mld-crs-settle__btn', '生成战绩票根')
  settle.append(sGrade, sNums, sGild, sBtn)

  const body = el('div', 'mld-crs-body')

  /* Tab 1 御马祈愿 */
  const steedsTab = el('div', 'mld-crs-tab')
  const grid = el('div', 'mld-crs-grid')
  const cells = STEEDS.map(s => {
    const c = btn('mld-crs-cell', '')
    c.dataset.id = s.id
    const top = el('span', 'mld-crs-cell__top')
    const crest = el('span', 'mld-crs-crest')
    crest.innerHTML = steedCrestSvg(s.id)
    crest.style.color = hex(s.accentHex)
    crest.setAttribute('aria-hidden', 'true')
    const swatch = el('span', 'mld-crs-swatch')
    swatch.style.background = hex(s.bodyHex)
    swatch.style.border = `2px solid ${hex(s.accentHex)}`
    const seal = el('span', 'mld-crs-cell__seal', rarityLabel(s.rarity))
    seal.dataset.rarity = s.rarity
    top.append(crest, swatch, seal)
    const name = el('span', 'mld-crs-cell__name', s.name)
    const status = el('span', 'mld-crs-cell__status')
    c.append(top, name, status)
    grid.append(c)
    return { def: s, el: c, status }
  })
  const pick = el('div', 'mld-crs-pick')
  const pickCrest = el('span', 'mld-crs-crest')
  pickCrest.setAttribute('aria-hidden', 'true')
  const pickTitle = el('span', 'mld-crs-pick__title')
  const pickMult = el('span', 'mld-crs-pick__mult')
  const pickFortune = el('span', 'mld-crs-pick__fortune')
  const pickBtn = btn('mld-crs-pick__btn', '上马')
  pick.append(pickCrest, pickTitle, pickMult, pickFortune, pickBtn)
  const wishbar = el('div', 'mld-crs-wishbar')
  const wish1 = btn('mld-crs-wish1', `单次祈愿 · ${PRICES.WISH_SINGLE}券`)
  const wish3 = btn('mld-crs-wish3', `三连祈愿 · ${PRICES.WISH_TRIPLE}券`)
  const pity = el('span', 'mld-crs-pity')
  wishbar.append(wish1, wish3, pity)
  const reveal = el('div', 'mld-crs-reveal')
  reveal.hidden = true
  const revealRows = el('div', '')
  revealRows.style.display = 'contents'
  const revealOk = btn('mld-crs-reveal__ok', '收下')
  reveal.append(revealRows, revealOk)
  steedsTab.append(grid, pick, wishbar)

  /* Tab 2 星海盛典 */
  const galaTab = el('div', 'mld-crs-tab')
  galaTab.hidden = true
  const galaLine = el('div', 'mld-crs-galaline')
  galaLine.hidden = true
  const galaLineIco = el('span', '')
  icon(galaLineIco, 'star')
  const galaLineTxt = el('span', '')
  galaLine.append(galaLineIco, galaLineTxt)
  const galaRow = (ico: keyof typeof ICONS, name: string, detail: string, label: string, royal: boolean) => {
    const row = el('div', `mld-crs-galarow${royal ? ' mld-crs-galarow--royal' : ''}`)
    const i = el('span', '')
    icon(i, ico)
    const txt = el('div', 'mld-crs-galarow__txt')
    txt.append(el('b', '', name), el('small', '', detail))
    const b = btn(`mld-crs-galabtn${royal ? ' mld-crs-galabtn--royal' : ''}`, label)
    row.append(i, txt, b)
    galaTab.append(row)
    return b
  }
  galaTab.append(galaLine)
  const lanternBtn = galaRow('lantern', '万灯星海盛典', `${GALA_DURATION_S.lantern}秒黄金星海 · 孔明灯海 · 奖券×${GALA_MULT.lantern}`, `开启 · ${PRICES.GALA_LANTERN}券`, false)
  const royalBtn = galaRow('crown', '世纪锦鲤烟花秀', `${GALA_DURATION_S.royal}秒三波礼花 · 盛典喜报 · 奖券×${GALA_MULT.royal} · 赠鎏金票根`, `包场开启 · ${PRICES.GALA_ROYAL}券`, true)

  /* Tab 3 留影票根 */
  const pcTab = el('div', 'mld-crs-tab mld-crs-tab--postcard')
  pcTab.hidden = true
  const preview = el('div', 'mld-crs-preview')
  const photo = el('img', 'mld-crs-photo')
  photo.hidden = true
  photo.alt = '旋转木马留影票根'
  const empty = el('div', 'mld-crs-empty')
  const emptyIco = el('span', '')
  icon(emptyIco, 'camera')
  empty.append(emptyIco, el('span', '', '尚未留影'))
  preview.append(photo, empty)
  const pcCtl = el('div', 'mld-crs-pcctl')
  const stylesGrid = el('div', 'mld-crs-styles')
  const styleBtns = PC_STYLES.map(s => {
    const b = btn('mld-crs-style', '')
    b.dataset.style = s.id
    stylesGrid.append(b)
    return b
  })
  const retake = btn('mld-crs-retake', '')
  const retakeIco = el('span', '')
  icon(retakeIco, 'camera')
  retake.append(retakeIco, el('span', '', '重拍当前画面'))
  const saveBtn = btn('mld-crs-save', '保存高清票根')
  const copyBtn = btn('mld-crs-copy', '复制分享文案')
  const serial = el('span', 'mld-crs-serial')
  pcCtl.append(stylesGrid, retake, saveBtn, copyBtn, serial)
  pcTab.append(preview, pcCtl)

  body.append(steedsTab, galaTab, pcTab, reveal)

  const notice = el('div', 'mld-crs-notice')
  notice.hidden = true
  const allowTopup = callbacks.allowPreviewTopup === true
  const lack = el('div', 'mld-crs-lack')
  lack.hidden = true
  const lackTxt = el('span', '')
  const lackBtn = btn('mld-crs-lack__btn', '')
  const lackIco = el('span', '')
  icon(lackIco, 'coin')
  lackBtn.append(lackIco, el('span', '', `预览试充 +${TOPUP_PREVIEW} 券`))
  lackBtn.hidden = !allowTopup
  const lackHint = el('span', 'mld-crs-lack__hint', '可游玩套圈、舞龙或摘星赚取奖券')
  lackHint.hidden = allowTopup
  lack.append(lackTxt, lackBtn, lackHint)

  card.append(bar, settle, body, notice, lack)
  mask.append(card)
  root.append(plaque, tag, mask)

  /* ---- 状态 ---- */
  let disposed = false
  let panelOpen = false
  let tab: CarouselTab = 'steeds'
  let snapshot: StablesSnapshot | null = null
  let settlement: SettlementBanner | null = null
  let postcard: CarouselPostcardResult | null = null
  let selectedStyle: PostcardStyleId = 'classic'
  let selectedSteed: SteedId = 'snow-steed'
  let insufficient: { need: number; balance: number } | null = null
  let noticeText: string | null = null
  let galaRemainS = 0
  let lastGradeSeq = -1
  let lastHudKey = ''
  let pcAutoTried = false

  /** 进入留影页且尚无票根时自动抓帧一次；拿到图或关抽屉后重置，避免空框与重复触发。 */
  const autoCapturePostcard = () => {
    if (pcAutoTried || postcard?.dataUrl) return
    pcAutoTried = true
    callbacks.onCapturePostcard(selectedStyle)
  }

  const styleUnlocked = (id: PostcardStyleId): boolean => {
    const s = PC_STYLES.find(x => x.id === id)
    if (!s || !s.unlock) return true
    return snapshot?.postcardsUnlocked.includes(s.unlock) === true
  }

  const renderSteeds = () => {
    const snap = snapshot
    if (!snap) return
    for (const c of cells) {
      const owned = snap.owned[c.def.id]
      const active = snap.active.id === c.def.id
      const status = active
        ? snap.active.isTrial ? '试骑' : '在骑'
        : owned
          ? owned.gilded ? '镀金' : '上马'
          : c.def.rarity === 'SSR' || c.def.rarity === 'UR' ? '试骑' : '祈愿'
      setText(c.status, status)
      flag(c.el, 'owned', !!owned)
      flag(c.el, 'active', active)
      flag(c.el, 'gilded', owned?.gilded === true)
      flag(c.el, 'on', selectedSteed === c.def.id)
    }
    const def = steedById(selectedSteed) ?? STEEDS[0]
    const owned = snap.owned[def.id]
    const active = snap.active.id === def.id
    if (pickCrest.dataset.id !== def.id) {
      pickCrest.dataset.id = def.id
      pickCrest.innerHTML = steedCrestSvg(def.id)
      pickCrest.style.color = hex(def.accentHex)
    }
    setText(pickTitle, def.title)
    setText(pickMult, `×${def.bonusMult}`)
    setText(pickFortune, `「${def.fortune}」`)
    if (owned) {
      setText(pickBtn, active ? (snap.active.isTrial ? '试骑中' : '在骑') : '上马')
      pickBtn.disabled = active
    } else if (def.rarity === 'SSR' || def.rarity === 'UR') {
      setText(pickBtn, `钦点试骑 · ${PRICES.TRIAL_UR}券`)
      pickBtn.disabled = false
    } else {
      setText(pickBtn, `单次祈愿 · ${PRICES.WISH_SINGLE}券`)
      pickBtn.disabled = false
    }
    setText(pity, `SR 差 ${Math.max(0, PITY_SR - snap.pitySr)} · SSR 差 ${Math.max(0, PITY_SSR - snap.pitySsr)}`)
  }

  const renderGala = () => {
    const snap = snapshot
    const kind = snap?.galaKind ?? 'none'
    const on = kind !== 'none'
    galaLine.hidden = !on
    if (on) {
      const name = kind === 'royal' ? '世纪锦鲤烟花秀' : '万灯星海盛典'
      setText(galaLineTxt, galaRemainS > 0 ? `${name} 进行中 · 剩 ${Math.ceil(galaRemainS)}s` : `${name} 进行中`)
    }
  }

  const renderPostcard = () => {
    PC_STYLES.forEach((s, i) => {
      const b = styleBtns[i]
      const unlocked = styleUnlocked(s.id)
      setText(b, unlocked ? (s.unlock ? `${s.label} · 已解锁` : `${s.label} · 免费`) : `${s.label} · ${PRICES.POSTCARD_GOLD}券`)
      flag(b, 'on', selectedStyle === s.id)
    })
    const has = !!postcard?.dataUrl
    photo.hidden = !has
    empty.hidden = has
    if (has && postcard && photo.getAttribute('src') !== postcard.dataUrl) photo.setAttribute('src', postcard.dataUrl)
    saveBtn.disabled = !has
    copyBtn.disabled = !postcard?.shareCaption
    setText(serial, postcard?.serial ?? '')
  }

  const renderFoot = () => {
    notice.hidden = !noticeText
    if (noticeText) setText(notice, noticeText)
    lack.hidden = !insufficient
    if (insufficient) setText(lackTxt, `奖券不足（需 ${insufficient.need} · 余 ${insufficient.balance}）`)
  }

  const renderSettle = () => {
    settle.hidden = !settlement
    if (!settlement) return
    setText(sGrade, settlement.grade)
    setText(sNums, `摘星 ${settlement.score} · 连击 ×${settlement.maxCombo} · +${settlement.reward}券`)
    sGild.hidden = !settlement.newlyGilded
    if (settlement.newlyGilded) setText(sGildTxt, `${settlement.steedName} 鎏金觉醒`)
  }

  const renderAll = () => {
    setText(balNum, String(snapshot?.balance ?? 0))
    tabBtns.forEach((b, i) => flag(b, 'on', TAB_DEFS[i].id === tab))
    steedsTab.hidden = tab !== 'steeds'
    galaTab.hidden = tab !== 'gala'
    pcTab.hidden = tab !== 'postcard'
    renderSettle()
    renderSteeds()
    renderGala()
    renderPostcard()
    renderFoot()
  }

  const showReveal = (results: readonly WishResult[]) => {
    revealRows.replaceChildren(
      ...results.map(r => {
        const def = steedById(r.id)
        const row = el('div', 'mld-crs-reveal__row')
        const seal = el('span', 'mld-crs-cell__seal', rarityLabel(r.rarity))
        seal.dataset.rarity = r.rarity
        const name = el('span', 'mld-crs-reveal__name', def?.name ?? r.id)
        const tagTxt = el('span', 'mld-crs-reveal__tag', r.isNew ? '新得' : `返券 +${r.refund}${r.viaPity ? ' · 保底' : ''}`)
        flag(tagTxt, 'new', r.isNew)
        row.append(seal, name, tagTxt)
        return row
      }),
    )
    reveal.hidden = false
  }

  const close = (notify: boolean) => {
    if (!panelOpen) return
    panelOpen = false
    pcAutoTried = false
    mask.hidden = true
    reveal.hidden = true
    if (notify) callbacks.onClose()
  }

  const setTab = (t: CarouselTab) => {
    tab = t
    renderAll()
    if (t === 'postcard') autoCapturePostcard()
  }

  /* ---- 事件 ---- */
  snapBtn.addEventListener('click', () => callbacks.onQuickSnap())
  closeBtn.addEventListener('click', () => close(true))
  mask.addEventListener('click', ev => {
    if (ev.target === mask) close(true)
  })
  const offKeys = claimKeys('china.carousel', { tier: 'panel', active: () => panelOpen, close: () => close(true) })
  tabBtns.forEach((b, i) => b.addEventListener('click', () => setTab(TAB_DEFS[i].id)))
  cells.forEach(c => c.el.addEventListener('click', () => {
    selectedSteed = c.def.id
    renderSteeds()
  }))
  pickBtn.addEventListener('click', () => {
    const snap = snapshot
    if (!snap) return
    const def = steedById(selectedSteed)
    if (!def) return
    if (snap.owned[def.id]) {
      if (snap.active.id !== def.id) callbacks.onEquip(def.id)
    } else if (def.rarity === 'SSR' || def.rarity === 'UR') callbacks.onTrial(def.id)
    else callbacks.onWish(1)
  })
  wish1.addEventListener('click', () => callbacks.onWish(1))
  wish3.addEventListener('click', () => callbacks.onWish(3))
  revealOk.addEventListener('click', () => {
    reveal.hidden = true
  })
  lanternBtn.addEventListener('click', () => callbacks.onGala('lantern'))
  royalBtn.addEventListener('click', () => callbacks.onGala('royal'))
  styleBtns.forEach((b, i) => b.addEventListener('click', () => {
    const s = PC_STYLES[i]
    if (styleUnlocked(s.id)) {
      selectedStyle = s.id
      renderPostcard()
      callbacks.onCapturePostcard(s.id)
    } else if (s.unlock) callbacks.onUnlockPostcard(s.unlock)
  }))
  retake.addEventListener('click', () => callbacks.onCapturePostcard(selectedStyle))
  saveBtn.addEventListener('click', () => postcard?.download())
  copyBtn.addEventListener('click', () => {
    const text = postcard?.shareCaption
    if (!text) return
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (clip?.writeText) {
      clip.writeText(text).then(
        () => {
          noticeText = '分享文案已复制'
          renderFoot()
        },
        () => {
          noticeText = '复制未成功，请手动分享'
          renderFoot()
        },
      )
    } else {
      noticeText = '此环境不支持一键复制'
      renderFoot()
    }
  })
  sBtn.addEventListener('click', () => {
    pcAutoTried = false
    setTab('postcard')
  })
  lackBtn.addEventListener('click', () => {
    if (allowTopup) callbacks.onPreviewTopup(TOPUP_PREVIEW)
  })

  return {
    get open() {
      return panelOpen
    },

    updateRideHud(view, steed, remainS, lastGrade) {
      if (disposed) return
      galaRemainS = Math.max(0, remainS)
      if (!view) {
        plaque.hidden = true
        tag.hidden = true
        lastHudKey = ''
        lastGradeSeq = -1
        return
      }
      plaque.hidden = false
      const key = `${steed?.name ?? ''}|${steed?.rarity ?? ''}|${steed?.gilded ? 1 : 0}|${view.score}|${view.combo}|${Math.ceil(galaRemainS)}`
      if (key !== lastHudKey) {
        lastHudKey = key
        if (steed) {
          setText(pName, steed.name)
          setText(pSeal, rarityLabel(steed.rarity))
          pSeal.dataset.rarity = steed.rarity
          flag(pSeal, 'gilded', steed.gilded)
        }
        setText(pScore, view.score.toLocaleString('en-US'))
        setText(pCombo, `×${view.combo}`)
        flag(pCombo, 'hot', view.combo > 0)
        pGala.hidden = galaRemainS <= 0
        if (galaRemainS > 0) setText(pGala, `盛典 ${Math.ceil(galaRemainS)}s`)
      }
      const prog = view.fever ? 1 : Math.min(1, Math.max(0, view.combo) / FEVER_COMBO)
      feverFill.style.transform = `scaleX(${prog.toFixed(3)})`
      flag(fever, 'fever', view.fever)

      const nr = view.nextRing
      tag.hidden = !nr
      if (nr) {
        laneCells.forEach(c => flag(c, 'target', Number(c.dataset.lane) === nr.lane))
        const lane = Math.min(1, Math.max(-1, view.riderLane))
        needle.style.transform = `translateY(${((1 - (lane + 1) / 2) * 31).toFixed(1)}px)`
        trackFill.style.transform = `scaleX(${Math.min(1, Math.max(0, nr.approach)).toFixed(3)})`
        flag(tag, 'sweet', nr.inSweetSpot)
      }
      if (lastGrade && lastGrade.seq !== lastGradeSeq) {
        lastGradeSeq = lastGrade.seq
        setText(gradeFloat, lastGrade.label)
        gradeFloat.classList.remove('is-on')
        void gradeFloat.offsetWidth
        gradeFloat.classList.add('is-on')
      }
    },

    openPanel(t, snap, opts) {
      if (disposed) return
      snapshot = snap
      settlement = opts?.settlement ?? null
      if (opts?.postcard) {
        postcard = opts.postcard
        selectedStyle = opts.postcard.style ?? selectedStyle
        if (postcard.dataUrl) pcAutoTried = false
      }
      selectedSteed = snap.active.id
      insufficient = null
      noticeText = null
      reveal.hidden = true
      panelOpen = true
      mask.hidden = false
      tab = t
      renderAll()
      if (t === 'postcard') autoCapturePostcard()
    },

    syncSnapshot(snap, opts) {
      if (disposed) return
      snapshot = snap
      if (opts?.postcard) {
        postcard = opts.postcard
        selectedStyle = opts.postcard.style ?? selectedStyle
        if (postcard.dataUrl) pcAutoTried = false
      }
      insufficient = opts?.insufficient ?? null
      noticeText = opts?.notice ?? null
      if (opts?.wishResults && opts.wishResults.length > 0 && panelOpen) showReveal(opts.wishResults)
      if (panelOpen) renderAll()
    },

    closePanel() {
      if (disposed) return
      close(false)
    },

    dispose() {
      if (disposed) return
      disposed = true
      panelOpen = false
      offKeys()
      plaque.remove()
      tag.remove()
      mask.remove()
      if (ownRoot) root.remove()
      if (ownStyle) style.remove()
    },
  }
}