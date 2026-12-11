/**
 * 梦幻旅程 V3 复古黄铜珐琅交互界面（单屏三 Tab 铁道抽屉 + 9:16 明信片双栏 + 乘坐铭牌）。
 *
 * - 严格复用 merryland-ui.css 的 --mld-* 令牌（根节点挂 .mld-ui，同时命中 input-guard 触屏白名单）；
 *   零 emoji、零 backdrop-filter、零纵向长滚动；纯线条内联 SVG（24 网格 stroke 1.8）。
 * - 弹层关闭时根节点 pointer-events:none，绝不拦截 3D 视角键鼠；Esc 只在弹层开启时接管。
 * - Node（无 document）环境返回安全空实现。
 */
import {
  RIDE_TIERS,
  PAN_MODES,
  RELICS,
  PERK_THRESHOLDS,
  DAILY_AMOUNT,
  FOIL_COST,
  DRAGON_PITY_MAX,
  SHARDS_PER_PASS,
  type RideTierId,
  type PanModeId,
  type JourneyProfile,
  type Perks,
  type RelicIconKey,
  type Rarity,
} from './economy.ts'
import type {PostcardMeta, PostcardResult} from './postcard.ts'
import { claimKeys } from '../../../keys.ts'

export interface RideBadgeState {
  actName: string
  combo: number
  /** 过载充能 0..100。 */
  overdrive: number
  feverLeft: number
  tier: RideTierId
}

export interface HubState {
  balance: number
  profile: JourneyProfile
  perks: Perks
  canClaimDaily: boolean
  selectedPan: PanModeId
  lastPanMessage?: string | null
}

export interface JourneyUICallbacks {
  onBuyTicket(tier: RideTierId): void
  onSelectPan(mode: PanModeId): void
  onPanNow(mode: PanModeId): void
  onClaimDaily(): void
  onBuyFoil(): void
  onClose(): void
  onRefreshPostcard(): PostcardResult | null
}

export type HubTab = 'ticket' | 'pan' | 'relics'

export interface JourneyUI {
  updateRideBadge(data: RideBadgeState | null): void
  openHub(tab: HubTab, data: HubState): void
  openPostcard(meta: PostcardMeta, result: PostcardResult, balance: number, foilFree: boolean): void
  syncHub(data: HubState): void
  close(): void
  isOpen(): boolean
  activeModal(): 'none' | 'hub' | 'postcard'
  dispose(): void
}

const STYLE_ID = 'mld-journey-v3-style'

const CSS = `
.mld-jn-root{position:fixed;inset:0;z-index:1200;pointer-events:none;font-family:var(--mld-font);color:var(--mld-on-plate);}
.mld-jn-root *{box-sizing:border-box;margin:0;padding:0;}
.mld-jn-root svg{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;width:18px;height:18px;flex:none;}
.mld-jn-badge{position:absolute;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;height:34px;padding:0 14px;background:var(--mld-navy);border:1px solid var(--mld-brass);border-radius:var(--mld-r-xs);box-shadow:var(--mld-drop);font-size:var(--mld-fs-xs);letter-spacing:var(--mld-track-body);pointer-events:none;max-width:min(54vw,420px);}
.mld-jn-badge[hidden]{display:none;}
.mld-jn-badge .jn-act{font-weight:700;color:var(--mld-bulb);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.mld-jn-badge .jn-combo{font-family:var(--mld-num);font-weight:700;color:var(--mld-cream);white-space:nowrap;}
.mld-jn-badge .jn-bar{width:64px;height:4px;background:var(--mld-fill-2);border-radius:2px;overflow:hidden;flex:none;}
.mld-jn-badge .jn-bar i{display:block;height:100%;width:0;background:var(--mld-brass);transition:width var(--mld-fast) var(--mld-ease);}
.mld-jn-badge.jn-fever .jn-bar i{background:var(--mld-bulb);}
.mld-jn-badge.jn-fever .jn-act{color:var(--mld-red-lt);}
.mld-jn-badge .jn-tier{color:var(--mld-on-plate-2);border-left:1px solid var(--mld-line);padding-left:10px;white-space:nowrap;}
.mld-jn-mask{position:absolute;inset:0;display:grid;place-items:center;background:var(--mld-scrim);pointer-events:auto;}
.mld-jn-mask[hidden]{display:none;}
.mld-jn-drawer{width:min(960px,94vw);height:min(520px,88dvh);display:flex;flex-direction:column;background:var(--mld-plate);background-image:var(--mld-rivets);border-radius:var(--mld-r);box-shadow:var(--mld-rule),var(--mld-shadow-lift);overflow:hidden;}
.jn-head{display:flex;align-items:baseline;gap:12px;padding:16px 20px 10px;}
.jn-title{font-family:var(--mld-disp);font-size:var(--mld-fs-lg);font-weight:700;letter-spacing:var(--mld-track-title);color:var(--mld-cream-hi);}
.jn-sub{font-size:var(--mld-fs-xs);color:var(--mld-on-plate-3);letter-spacing:var(--mld-track-caps);font-family:var(--mld-caps);}
.jn-x{margin-left:auto;align-self:center;width:38px;height:38px;padding:0;}
.jn-tabs{display:flex;gap:8px;padding:0 20px 12px;}
.jn-tab{height:38px;padding:0 18px;display:inline-flex;align-items:center;gap:8px;border:1px solid var(--mld-line-strong);border-radius:var(--mld-r-sm);background:var(--mld-fill);color:var(--mld-on-plate-2);font:inherit;font-size:var(--mld-fs-sm);letter-spacing:var(--mld-track);cursor:pointer;transition:transform var(--mld-press-t) var(--mld-ease-press),background var(--mld-fast) var(--mld-ease);}
.jn-tab:hover{background:var(--mld-fill-2);color:var(--mld-cream);}
.jn-tab:active{transform:scale(var(--mld-press));}
.jn-tab[aria-selected="true"]{background:var(--mld-cream);border-color:var(--mld-cream);color:var(--mld-navy);font-weight:700;box-shadow:0 3px 0 var(--mld-navy-d);}
.jn-body{flex:1;min-height:0;padding:0 20px;display:flex;flex-direction:column;overflow:hidden;}
.jn-hint{line-height:28px;padding:0 20px 6px;font-size:var(--mld-fs-xs);color:var(--mld-on-plate-3);letter-spacing:var(--mld-track-body);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.jn-hint:empty{display:none;}
.jn-hint.jn-good{color:var(--mld-bulb);}
.jn-hint.jn-err{color:var(--mld-red-lt);}
.jn-btn{appearance:none;border:1px solid var(--mld-line-strong);background:var(--mld-fill);color:var(--mld-cream);font:inherit;font-size:var(--mld-fs-sm);letter-spacing:var(--mld-track-body);border-radius:var(--mld-r-sm);height:var(--mld-hit);min-width:var(--mld-hit);padding:0 16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;transition:transform var(--mld-press-t) var(--mld-ease-press),background var(--mld-fast) var(--mld-ease),border-color var(--mld-fast) var(--mld-ease);}
.jn-btn:hover{border-color:var(--mld-line-hover);background:var(--mld-fill-2);}
.jn-btn:active{transform:scale(var(--mld-press));}
.jn-btn:disabled{opacity:.45;cursor:default;transform:none;}
.jn-btn-primary{background:var(--mld-red);border-color:var(--mld-red-d);color:var(--mld-cream-hi);box-shadow:0 3px 0 var(--mld-red-d);font-weight:700;}
.jn-btn-primary:hover{background:var(--mld-red-hi);border-color:var(--mld-red-d);}
.jn-btn-primary:active{box-shadow:0 1px 0 var(--mld-red-d);}
.jn-btn-gold{background:linear-gradient(180deg,#f5d476,#cfa14a);border-color:var(--mld-navy-d);color:var(--mld-navy-d);box-shadow:0 3px 0 var(--mld-navy-d);font-weight:700;}
.jn-btn-gold:hover{background:var(--mld-bulb);border-color:var(--mld-navy-d);}
.jn-btn-brass{background:rgba(207,161,74,0.16);border-color:var(--mld-brass);color:var(--mld-bulb);font-weight:700;}
.jn-btn-brass:hover{background:rgba(207,161,74,0.28);border-color:var(--mld-bulb);}
.jn-meta{display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap;}
.jn-chip{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:1px solid var(--mld-line);border-radius:var(--mld-r-xs);font-size:var(--mld-fs-sm);background:var(--mld-fill);color:var(--mld-on-plate-2);white-space:nowrap;}
.jn-chip .jn-num{font-family:var(--mld-num);font-weight:700;color:var(--mld-bulb);}
.jn-chip svg{width:16px;height:16px;color:var(--mld-brass);}
.jn-daily{margin-left:auto;height:34px;border-radius:17px;background:transparent;border-color:var(--mld-brass);color:var(--mld-bulb);font-weight:600;}
.jn-daily:hover{background:var(--mld-fill);border-color:var(--mld-bulb);color:var(--mld-bulb);}
.jn-daily:disabled{border-color:var(--mld-line);color:var(--mld-on-plate-3);}
.jn-tiers{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1.04fr 1.24fr;gap:12px;align-items:center;}
.jn-tier{display:flex;flex-direction:column;gap:8px;padding:14px;border:1px solid var(--mld-line);border-radius:var(--mld-r-sm);background:var(--mld-fill);position:relative;min-height:0;overflow:hidden;}
.jn-tier.jn-gilded{border-color:var(--mld-brass);}
.jn-tier.jn-royal{border:2px solid var(--mld-brass);background:#0f172a;}
.jn-tier.jn-royal{padding:16px 15px;}
.jn-tier.jn-royal::after{content:"";position:absolute;inset:3px;border:1px solid rgba(207,161,74,0.5);border-radius:calc(var(--mld-r-sm) - 3px);pointer-events:none;}
.jn-tier.jn-armed{border-color:var(--mld-brass);background:var(--mld-fill-2);}
.jn-tier.jn-royal.jn-armed{background:#0f172a;}
.jn-tier.jn-armed .jn-btn:disabled{opacity:.92;border-color:var(--mld-brass);color:var(--mld-bulb);background:rgba(207,161,74,0.14);font-weight:700;}
.jn-tier-no{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:-14px -14px 0;padding:5px 12px;border-bottom:1px dashed var(--mld-line-strong);font-family:var(--mld-caps);font-size:10px;letter-spacing:var(--mld-track-caps);color:var(--mld-on-plate-3);flex:none;}
.jn-tier.jn-royal .jn-tier-no{margin:-13px -13px 0;border-bottom-color:rgba(207,161,74,0.55);color:var(--mld-brass);}
.jn-tier-flag{color:var(--mld-bulb);font-weight:700;letter-spacing:var(--mld-track);white-space:nowrap;}
.jn-tier-armedtag{color:var(--mld-navy-d);background:var(--mld-brass);padding:1px 6px;border-radius:2px;font-weight:700;letter-spacing:var(--mld-track);white-space:nowrap;}
.jn-tier-name{font-size:var(--mld-fs-md);font-weight:700;color:var(--mld-cream-hi);letter-spacing:var(--mld-track);}
.jn-tier-cost{font-family:var(--mld-num);font-size:var(--mld-fs-xl);font-weight:700;color:var(--mld-bulb);line-height:var(--mld-lh-tight);}
.jn-tier-cost small{font-size:var(--mld-fs-xs);color:var(--mld-on-plate-2);font-family:var(--mld-font);font-weight:400;margin-left:6px;}
.jn-feats{list-style:none;display:flex;flex-direction:column;justify-content:space-evenly;gap:5px;font-size:var(--mld-fs-xs);color:var(--mld-on-plate-2);flex:1;min-height:0;overflow:hidden;}
.jn-feats li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.jn-feats li::before{content:"";display:inline-block;width:5px;height:5px;background:var(--mld-brass);margin-right:7px;transform:rotate(45deg);}
.jn-tier .jn-btn{width:100%;flex:none;}
.jn-pan-core{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;overflow:hidden;}
.jn-pan-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;}
.jn-pan-mode{display:flex;flex-direction:column;align-items:flex-start;gap:3px;height:64px;padding:10px 14px;border:1px solid var(--mld-line-strong);border-radius:var(--mld-r-sm);background:var(--mld-fill);color:var(--mld-cream);font:inherit;cursor:pointer;transition:transform var(--mld-press-t) var(--mld-ease-press),background var(--mld-fast) var(--mld-ease);}
.jn-pan-mode:hover{background:var(--mld-fill-2);}
.jn-pan-mode:active{transform:scale(var(--mld-press));}
.jn-pan-mode b{font-size:var(--mld-fs-sm);letter-spacing:var(--mld-track);}
.jn-pan-mode span{font-size:var(--mld-fs-xs);color:var(--mld-on-plate-2);font-family:var(--mld-num);}
.jn-pan-mode[aria-pressed="true"]{background:var(--mld-cream);border-color:var(--mld-cream);color:var(--mld-navy);box-shadow:0 3px 0 var(--mld-navy-d);}
.jn-pan-mode[aria-pressed="true"] span{color:var(--mld-navy-soft);}
.jn-pan-desc{font-size:var(--mld-fs-sm);color:var(--mld-on-plate-2);margin-bottom:6px;letter-spacing:var(--mld-track-body);}
.jn-pan-odds{font-size:11px;color:var(--mld-on-plate-3);margin-bottom:12px;line-height:1.45;letter-spacing:var(--mld-track-body);}
.jn-pity{margin-bottom:14px;}
.jn-pity-label{display:flex;justify-content:space-between;font-size:var(--mld-fs-xs);color:var(--mld-on-plate-2);margin-bottom:6px;letter-spacing:var(--mld-track-body);}
.jn-pity-label b{color:var(--mld-bulb);font-weight:700;}
.jn-pity-bar{display:flex;gap:6px;}
.jn-pity-bar i{flex:1;height:8px;border-radius:2px;background:var(--mld-fill-2);}
.jn-pity-bar i.jn-on{background:var(--mld-brass);}
.jn-pity-bar i.jn-next{background:var(--mld-bulb);box-shadow:inset 0 0 0 1px var(--mld-cream-hi);}
.jn-pan-msg{min-height:26px;font-size:var(--mld-fs-sm);color:var(--mld-bulb);margin-bottom:12px;letter-spacing:var(--mld-track-body);}
.jn-pan-go{height:52px;font-size:var(--mld-fs-md);width:100%;flex:none;margin-bottom:6px;letter-spacing:var(--mld-track);}
.jn-relics{flex:1;min-height:0;display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(3,1fr);gap:8px;}
.jn-relic{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border:1px solid var(--mld-line);border-radius:var(--mld-r-sm);background:var(--mld-fill);padding:6px 4px 4px;min-height:0;overflow:hidden;}
.jn-relic::before{content:"";position:absolute;top:0;left:0;right:0;height:4px;background:var(--rar-c,var(--mld-line-strong));}
.jn-relic.rar-R{--rar-c:#b8c4d4;}
.jn-relic.rar-SR{--rar-c:#38e8d0;}
.jn-relic.rar-SSR{--rar-c:#f6ca54;}
.jn-relic.rar-SSS{--rar-c:#ff6b5c;}
.jn-relic svg{width:30px;height:30px;color:var(--mld-bulb);}
.jn-relic .jn-rname{font-size:var(--mld-fs-xs);color:var(--mld-cream);white-space:nowrap;}
.jn-relic .jn-rrar{font-size:10px;font-family:var(--mld-caps);letter-spacing:var(--mld-track);font-weight:700;}
.jn-relic.jn-locked{background:#1a2846;border-color:rgba(207,161,74,0.34);}
.jn-relic.jn-locked::before{opacity:.95;}
.jn-relic.jn-locked svg{color:#a5b6d2;}
.jn-relic.jn-locked .jn-rname{color:#dfd4be;}
.jn-relic.jn-locked .jn-rrar{opacity:.95;}
.jn-rar-R{color:#d0dae6;}
.jn-rar-SR{color:#5ef2dc;}
.jn-rar-SSR{color:#f8d470;}
.jn-rar-SSS{color:#ff867a;}
.jn-perks{display:flex;gap:8px;margin-top:10px;flex:none;}
.jn-perk{flex:1;display:flex;align-items:center;gap:8px;height:40px;padding:0 10px;border:1px solid var(--mld-line);border-radius:var(--mld-r-xs);font-size:var(--mld-fs-xs);color:var(--mld-on-plate-3);white-space:nowrap;overflow:hidden;}
.jn-perk .jn-lamp{width:8px;height:8px;border-radius:50%;background:var(--mld-bulb-off);flex:none;}
.jn-perk.jn-lit{color:var(--mld-cream);border-color:var(--mld-brass);}
.jn-perk.jn-lit .jn-lamp{background:var(--mld-bulb);box-shadow:inset 0 0 0 1px var(--mld-cream-hi);}
.jn-card-wrap{display:grid;grid-template-columns:minmax(0,auto) minmax(270px,330px);grid-template-rows:minmax(0,1fr);width:min(780px,94vw);height:min(640px,90dvh);gap:20px;padding:18px;background:var(--mld-plate);background-image:var(--mld-rivets);border-radius:var(--mld-r);box-shadow:var(--mld-rule),var(--mld-shadow-lift);overflow:hidden;}
.jn-card-img{height:100%;min-height:0;min-width:0;overflow:hidden;display:flex;align-items:center;justify-content:center;}
.jn-card-img img{height:100%;max-height:100%;width:auto;max-width:100%;aspect-ratio:9/16;object-fit:contain;display:block;border-radius:var(--mld-r-xs);box-shadow:var(--mld-shadow-lift);}
.jn-card-side{display:flex;flex-direction:column;gap:10px;min-height:0;overflow:hidden;}
.jn-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none;}
.jn-card-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:var(--mld-disp);font-size:var(--mld-fs-md);font-weight:700;letter-spacing:var(--mld-track-title);color:var(--mld-cream-hi);}
.jn-card-head .jn-x{width:34px;height:34px;min-width:34px;flex:0 0 34px;padding:0;}
.jn-card-panel{flex:none;border:1px solid var(--mld-line);border-radius:var(--mld-r-sm);background:var(--mld-fill);padding:12px 14px;}
.jn-card-panel.jn-stats{flex:none;display:flex;flex-direction:column;gap:8px;overflow:hidden;}
.jn-card-quote{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:8px;border:1px dashed rgba(207,161,74,0.42);border-radius:var(--mld-r-sm);background:rgba(12,18,34,0.55);padding:12px 14px;overflow:hidden;}
.jn-card-quote p{font-family:var(--mld-disp);font-size:var(--mld-fs-sm);line-height:1.58;color:var(--mld-cream);letter-spacing:var(--mld-track-body);text-wrap:balance;}
.jn-grade-row{display:flex;align-items:center;gap:12px;}
.jn-grade{font-family:var(--mld-num);font-size:42px;font-weight:700;color:var(--mld-bulb);line-height:1;flex:none;}
.jn-grade-sub{font-size:var(--mld-fs-xs);color:var(--mld-on-plate-2);letter-spacing:var(--mld-track-body);line-height:1.45;}
.jn-pc-rows{display:flex;flex-direction:column;gap:8px;font-size:var(--mld-fs-sm);color:var(--mld-on-plate-2);}
.jn-pc-rows b{color:var(--mld-cream);font-weight:700;}
.jn-pc-rows .jn-new{color:var(--mld-red-lt);font-weight:700;}
.jn-pc-serial{font-family:var(--mld-num);font-size:var(--mld-fs-xs);color:var(--mld-brass);letter-spacing:var(--mld-track);}
.jn-card-actions{flex:none;display:flex;flex-direction:column;gap:8px;}
.jn-card-actions .jn-btn{width:100%;flex:none;}
@media (max-width:720px){
.mld-jn-badge{top:auto;bottom:82px;left:50%;transform:translateX(-50%);height:28px;padding:0 10px;gap:6px;font-size:11px;max-width:88vw;}
.mld-jn-badge .jn-tier{display:none;}
.mld-jn-badge .jn-bar{width:46px;}
.mld-jn-drawer{width:96vw;height:min(620px,92dvh);}
.jn-head{padding:12px 14px 8px;}
.jn-title{font-size:var(--mld-fs-md);}
.jn-sub{display:none;}
.jn-tabs{padding:0 14px 10px;}
.jn-tab{padding:0 12px;font-size:var(--mld-fs-xs);height:36px;}
.jn-body{padding:0 14px 10px;}
.jn-hint{padding:0 14px 6px;}
.jn-tiers{grid-template-columns:1fr;gap:8px;align-content:center;}
.jn-tier{display:grid;grid-template-columns:1fr auto;grid-template-rows:auto auto auto;column-gap:10px;row-gap:3px;padding:10px 12px;align-items:center;}
.jn-tier.jn-royal{padding:11px 12px;}
.jn-tier-no{grid-column:1 / -1;margin:-10px -12px 4px;padding:4px 12px;justify-content:space-between;min-height:22px;}
.jn-tier-no span:first-child{display:inline;}
.jn-tier.jn-royal .jn-tier-no{margin:-11px -12px 4px;}
.jn-tier-name{grid-column:1;grid-row:2;font-size:14px;letter-spacing:0;white-space:nowrap;}
.jn-tier-cost{grid-column:2;grid-row:2;font-size:var(--mld-fs-lg);text-align:right;}
.jn-feats{grid-column:1;grid-row:3;gap:2px;font-size:11px;justify-content:flex-start;}
.jn-feats li{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.35;}
.jn-feats li:nth-child(n+3){display:none;}
.jn-tier .jn-btn{grid-column:2;grid-row:3;width:auto;min-width:96px;height:36px;padding:0 10px;font-size:var(--mld-fs-xs);white-space:nowrap;gap:0;align-self:end;}
.jn-tier .jn-btn svg{display:none;}
.jn-daily{margin-left:0;}
.jn-pan-mode{padding:8px 10px;height:58px;}
.jn-relic svg{width:24px;height:24px;}
.jn-relic .jn-rname{font-size:11px;}
.jn-perk{font-size:10px;padding:0 6px;gap:5px;}
.jn-card-wrap{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) auto;width:94vw;height:92dvh;gap:10px;padding:12px;}
.jn-card-img img{height:100%;width:auto;}
.jn-card-side{gap:8px;}
.jn-card-panel{padding:8px 10px;}
.jn-card-panel.jn-stats{flex:none;justify-content:flex-start;}
.jn-card-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
.jn-card-actions .jn-btn{padding:0 8px;font-size:var(--mld-fs-xs);}
.jn-grade{font-size:32px;}
}
`

/** 24 网格纯线条图标（stroke 1.8，与 brand/icons.ts 同笔法）。 */
const JN_ICON = {
  ticket: 'M3.5 7.5h17v3.5a1.5 1.5 0 0 0 0 3v3.5h-17V14a1.5 1.5 0 0 0 0-3zM14.5 7.5v2M14.5 11v2M14.5 14.5v2',
  coin: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M10 10h4v4h-4z',
  crown: 'M5 17 4 8l4.5 3L12 5l3.5 6L20 8l-1 9zM5 20h14',
  camera: 'M3.5 8.5h3.8L9 6h6l1.7 2.5h3.8v11h-17zM8.7 13.8a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0-6.6 0',
  star: 'M12 4l2.2 4.9 5.3.6-4 3.6 1.1 5.2-4.6-2.7-4.6 2.7 1.1-5.2-4-3.6 5.3-.6z',
  close: 'M6 6l12 12M18 6 6 18',
  pan: 'M4 12h16l-2.5 6h-11zM8 12l2-4M14 12l1.5-3M9 15.5h.01M13 16h.01M16 15h.01',
  refresh: 'M5 12a7 7 0 0 1 12-4.5M19 12a7 7 0 0 1-12 4.5M17 3.5v4h-4M7 20.5v-4h4',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  save: 'M12 4v10M8 10l4 4 4-4M5 19h14',
  gift: 'M4 10h16v3H4zM6 13v7h12v-7M12 10v10M12 10c-4 0-5-4-2.5-5S12 8 12 10zM12 10c4 0 5-4 2.5-5S12 8 12 10',
} as const

const RELIC_PATH: Readonly<Record<RelicIconKey, string>> = {
  crystal: 'M9 20 7 11l2.5-6L12 11l-2 9zM14 20l2.5-4-1-5 2.5 3.5-1.5 5.5M5 20h14',
  lamp: 'M8 10a4 4 0 0 1 8 0v3H8zM12 6V4M9 4h6M8 13h8M10 16l-1.5 3M14 16l1.5 3M12 16v3',
  stalag: 'M4 20h16M7 20l2-9 2 9M12 20l2.5-13 2.5 13',
  scale: 'M4 10a4 4 0 0 1 8 0a4 4 0 0 1 8 0M4 15a4 4 0 0 1 8 0a4 4 0 0 1 8 0M8 5a4 4 0 0 1 8 0',
  star: JN_ICON.star,
  gate: 'M6 20V10a6 6 0 0 1 12 0v10M4 20h16M12 9l.9 2 2.1.3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L9 11.3l2.1-.3z',
  ember: 'M12 4c3 3.5 5 6 5 9a5 5 0 0 1-10 0c0-3 2-5.5 5-9zM12 12c1.2 1.3 2 2.3 2 3.5a2 2 0 0 1-4 0c0-1.2.8-2.2 2-3.5',
  gear: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M18 6l-2.1 2.1M8.1 15.9 6 18',
  chalice: 'M7 4h10c0 5-2 8-5 8s-5-3-5-8zM12 12v6M8 20h8M9.5 18h5',
  coin: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10M10 10h4v4h-4z',
  crown: JN_ICON.crown,
  dragon:
    'M7 12.5C4.8 11 3.6 8.2 4.2 4.5C6.6 5.8 8.2 7.4 9 9.5M17 12.5C19.2 11 20.4 8.2 19.8 4.5C17.4 5.8 15.8 7.4 15 9.5M12 5.5l3.6 5.5-3.6 5.5-3.6-5.5zM12 8.5l1.7 2.5-1.7 2.5-1.7-2.5zM7 19.5c1.5-1.4 3.2-2.1 5-2.1s3.5.7 5 2.1M9 21c.9-.8 1.9-1.2 3-1.2s2.1.4 3 1.2',
}

const icon = (name: keyof typeof JN_ICON): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${JN_ICON[name]}"/></svg>`
const relicIcon = (key: RelicIconKey): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${RELIC_PATH[key]}"/></svg>`

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const TIER_ORDER: readonly RideTierId[] = ['standard', 'gilded', 'royal']
const PAN_ORDER: readonly PanModeId[] = ['free', 'silver', 'dragon']
const RARITY_LABEL: Readonly<Record<Rarity, string>> = {R: 'R · 常见', SR: 'SR · 珍稀', SSR: 'SSR · 传世', SSS: 'SSS · 镇馆'}
const RARITY_SHORT: Readonly<Record<Rarity, string>> = {R: 'R', SR: 'SR', SSR: 'SSR', SSS: '镇馆'}
const TIER_SERIAL: Readonly<Record<RideTierId, string>> = {standard: 'MJ·STD 001', gilded: 'MJ·GLD 003', royal: 'MJ·RYL 010'}

function tierFeats(tier: RideTierId): string[] {
  const d = RIDE_TIERS[tier]
  const feats = [`探照光束 ×${d.beamWidth.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} 宽`]
  feats.push(d.hiddenVeins ? '隐藏金脉显形 + 护盾 1 次' : '基础光束 · 无护盾')
  feats.push(`返币 ×${d.coinMult} · 保底 ${d.minRarity} 藏品`)
  if (d.unlocksDragonAct) feats.push('解锁第六幕龙脉 + 免费黑金冲印')
  else feats.push('高连击 + 过载也可唤醒龙脉')
  return feats
}

/** 与 economy.buyTicket 同口径的展示价（通行证免费 / 12 件套装皇家 5 折）。 */
function effectiveCost(tier: RideTierId, p: JourneyProfile): number {
  if (tier === 'royal' && p.freeRoyalPasses > 0) return 0
  if (tier === 'royal' && p.relics.length >= PERK_THRESHOLDS[2]) return Math.ceil(RIDE_TIERS.royal.cost / 2)
  return RIDE_TIERS[tier].cost
}

export function createJourneyUI(callbacks: JourneyUICallbacks): JourneyUI {
  if (typeof document === 'undefined') {
    return {
      updateRideBadge: () => {},
      openHub: () => {},
      openPostcard: () => {},
      syncHub: () => {},
      close: () => {},
      isOpen: () => false,
      activeModal: () => 'none',
      dispose: () => {},
    }
  }

  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  let ownStyle = false
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
    ownStyle = true
  }

  const root = document.createElement('div')
  root.className = 'mld-ui mld-jn-root'
  root.innerHTML = `
<div class="mld-jn-badge" hidden>
  <span class="jn-act"></span><span class="jn-combo"></span>
  <span class="jn-bar"><i></i></span><span class="jn-tier"></span>
</div>
<div class="mld-jn-mask" data-jn="mask-hub" hidden>
  <div class="mld-jn-drawer" role="dialog" aria-label="梦幻旅程铁道服务台">
    <div class="jn-head">
      <span class="jn-title">梦幻旅程 · 铁道服务台</span>
      <span class="jn-sub">MAGICAL JOURNEY</span>
      <button class="jn-btn jn-x" data-jn="close" aria-label="关闭">${icon('close')}</button>
    </div>
    <div class="jn-tabs" role="tablist">
      <button class="jn-tab" role="tab" data-jn="tab" data-tab="ticket">${icon('ticket')}升舱购票</button>
      <button class="jn-tab" role="tab" data-jn="tab" data-tab="pan">${icon('pan')}狂热淘金</button>
      <button class="jn-tab" role="tab" data-jn="tab" data-tab="relics">${icon('star')}传世藏品</button>
    </div>
    <div class="jn-body"></div>
    <div class="jn-hint"></div>
  </div>
</div>
<div class="mld-jn-mask" data-jn="mask-card" hidden>
  <div class="jn-card-wrap" role="dialog" aria-label="梦幻旅程纪念明信片">
    <div class="jn-card-img"><img alt="梦幻旅程 9:16 纪念明信片预览"></div>
    <div class="jn-card-side"></div>
  </div>
</div>`
  document.body.appendChild(root)

  const badge = root.querySelector('.mld-jn-badge') as HTMLElement
  const badgeAct = badge.querySelector('.jn-act') as HTMLElement
  const badgeCombo = badge.querySelector('.jn-combo') as HTMLElement
  const badgeBar = badge.querySelector('.jn-bar i') as HTMLElement
  const badgeTier = badge.querySelector('.jn-tier') as HTMLElement
  const hubMask = root.querySelector('[data-jn="mask-hub"]') as HTMLElement
  const cardMask = root.querySelector('[data-jn="mask-card"]') as HTMLElement
  const hubBody = root.querySelector('.jn-body') as HTMLElement
  const hubHint = root.querySelector('.jn-hint') as HTMLElement
  const cardImg = root.querySelector('.jn-card-img img') as HTMLImageElement
  const cardSide = root.querySelector('.jn-card-side') as HTMLElement
  const tabs = Array.from(root.querySelectorAll('.jn-tab')) as HTMLButtonElement[]

  let hubOpen = false
  let cardOpen = false
  let tab: HubTab = 'ticket'
  let hub: HubState | null = null
  let pcMeta: PostcardMeta | null = null
  let pcResult: PostcardResult | null = null
  let pcBalance = 0
  let pcFoilFree = false
  let hintTimer = 0
  let copyTimer = 0
  let disposed = false

  const setHint = (text: string, kind: '' | 'jn-good' | 'jn-err' = '', sticky = false) => {
    hubHint.textContent = text
    hubHint.className = `jn-hint${kind ? ` ${kind}` : ''}`
    window.clearTimeout(hintTimer)
    if (!sticky && text) {
      hintTimer = window.setTimeout(() => {
        hubHint.textContent = ''
        hubHint.className = 'jn-hint'
      }, 2600)
    }
  }

  const renderTicket = (s: HubState): string => {
    const p = s.profile
    const armed = p.armedTier
    const dailyBtn = s.canClaimDaily
      ? `<button class="jn-btn jn-daily" data-jn="daily">${icon('gift')}每日体验金 +${DAILY_AMOUNT}</button>`
      : `<button class="jn-btn jn-daily" disabled>${icon('gift')}今日已领</button>`
    const cards = TIER_ORDER.map(id => {
      const d = RIDE_TIERS[id]
      const cost = effectiveCost(id, p)
      const costLabel =
        id === 'royal' && p.freeRoyalPasses > 0
          ? `0<small>通行证抵扣</small>`
          : cost === 0
            ? `0<small>免费</small>`
            : `${cost}<small>币${id === 'royal' && p.relics.length >= PERK_THRESHOLDS[2] ? ' · 大亨 5 折' : ''}</small>`
      const isArmed = armed === id
      const btnClass = id === 'royal' ? 'jn-btn-gold' : id === 'gilded' ? 'jn-btn-brass' : ''
      const btn = isArmed
        ? `<button class="jn-btn" disabled>已购票 · 待发车</button>`
        : `<button class="jn-btn ${btnClass}" data-jn="buy" data-tier="${id}" ${armed !== null ? 'disabled' : ''}>${icon('ticket')}${cost === 0 ? '免费领取' : '购票升舱'}</button>`
      const flag = isArmed
        ? '<span class="jn-tier-armedtag">待发车</span>'
        : id === 'royal'
          ? '<span class="jn-tier-flag">镇馆推荐</span>'
          : ''
      return `<div class="jn-tier jn-${id}${isArmed ? ' jn-armed' : ''}">
  <div class="jn-tier-no"><span>${TIER_SERIAL[id]}</span>${flag}</div>
  <div class="jn-tier-name">${esc(d.name)}</div>
  <div class="jn-tier-cost">${costLabel}</div>
  <ul class="jn-feats">${tierFeats(id).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
  ${btn}
</div>`
    }).join('')
    return `
<div class="jn-meta">
  <span class="jn-chip">${icon('coin')}奖券 <span class="jn-num">${s.balance}</span></span>
  <span class="jn-chip">${icon('crown')}皇家通行证 <span class="jn-num">×${p.freeRoyalPasses}</span></span>
  ${dailyBtn}
</div>
<div class="jn-tiers">${cards}</div>`
  }

  const renderPan = (s: HubState): string => {
    const p = s.profile
    const sel = s.selectedPan
    const modes = PAN_ORDER.map(id => {
      const m = PAN_MODES[id]
      return `<button class="jn-pan-mode" data-jn="pan-mode" data-mode="${id}" aria-pressed="${id === sel}">
  <b>${esc(m.name)}</b><span>${m.cost === 0 ? '免费' : `${m.cost} 币 / 盘`}</span>
</button>`
    }).join('')
    const pityLeft = DRAGON_PITY_MAX - p.dragonPity
    const pity =
      sel === 'dragon'
        ? `<div class="jn-pity">
  <div class="jn-pity-label"><span>龙脉保底</span><b>${pityLeft === 0 ? '下一盘必出稀有！' : `还差 ${pityLeft} 盘必出稀有`}</b></div>
  <div class="jn-pity-bar">${Array.from({length: DRAGON_PITY_MAX + 1}, (_, i) =>
    `<i class="${i < p.dragonPity ? 'jn-on' : i === p.dragonPity && pityLeft === 0 ? 'jn-next' : ''}"></i>`,
  ).join('')}</div>
</div>`
        : ''
    const cost = PAN_MODES[sel].cost
    return `
<div class="jn-meta">
  <span class="jn-chip">${icon('coin')}奖券 <span class="jn-num">${s.balance}</span></span>
  <span class="jn-chip">${icon('star')}藏宝碎片 <span class="jn-num">${p.mapShards}/${SHARDS_PER_PASS}</span></span>
  <span class="jn-chip">${icon('crown')}通行证 <span class="jn-num">×${p.freeRoyalPasses}</span></span>
</div>
<div class="jn-pan-core">
  <div class="jn-pan-modes">${modes}</div>
  <div class="jn-pan-desc">${esc(PAN_MODES[sel].desc)}</div>
<div class="jn-pan-odds">${esc(PAN_MODES[sel].odds)}</div>
  ${pity}
  <div class="jn-pan-msg">${s.lastPanMessage ? esc(s.lastPanMessage) : ''}</div>
</div>
<button class="jn-btn jn-btn-primary jn-pan-go" data-jn="pan-now">${icon('pan')}立即晃盘 · ${cost === 0 ? '免费' : `${cost} 币`}</button>`
  }

  const renderRelics = (s: HubState): string => {
    const owned = new Set(s.profile.relics)
    const cells = RELICS.map(r => {
      const has = owned.has(r.id)
      return `<div class="jn-relic rar-${r.rarity}${has ? '' : ' jn-locked'}" title="${esc(r.lore)}">
  ${relicIcon(r.iconKey)}
  <span class="jn-rname">${esc(r.name)}</span>
  <span class="jn-rrar jn-rar-${r.rarity}">${has ? RARITY_LABEL[r.rarity] : RARITY_SHORT[r.rarity]}</span>
</div>`
    }).join('')
    const perkDefs: [number, string][] = [
      [PERK_THRESHOLDS[0], '4 件 · 每趟结算 +2 币'],
      [PERK_THRESHOLDS[1], '8 件 · 过载充能 ×1.5'],
      [PERK_THRESHOLDS[2], '12 件 · 龙气免费 + 皇家 5 折'],
    ]
    const perks = perkDefs
      .map(
        ([n, label]) =>
          `<div class="jn-perk${s.perks.unlockedCount >= n ? ' jn-lit' : ''}"><i class="jn-lamp"></i>${esc(label)}</div>`,
      )
      .join('')
    return `
<div class="jn-meta">
  <span class="jn-chip">${icon('star')}图鉴 <span class="jn-num">${s.perks.unlockedCount}/${s.perks.totalCount}</span></span>
  <span class="jn-chip">第 6 幕龙脉藏品需觉醒或皇家票</span>
</div>
<div class="jn-relics">${cells}</div>
<div class="jn-perks">${perks}</div>`
  }

  const renderHub = () => {
    if (!hub) return
    tabs.forEach(b => {
      b.setAttribute('aria-selected', String(b.dataset.tab === tab))
    })
    hubBody.innerHTML = tab === 'ticket' ? renderTicket(hub) : tab === 'pan' ? renderPan(hub) : renderRelics(hub)
  }

  const renderCardSide = () => {
    if (!pcMeta || !pcResult) return
    const m = pcMeta
    const foilBtn = m.foil
      ? `<button class="jn-btn" disabled>${icon('crown')}黑金典藏版已冲印</button>`
      : pcFoilFree
        ? `<button class="jn-btn jn-btn-gold" data-jn="foil">${icon('crown')}免费冲印黑金典藏版</button>`
        : `<button class="jn-btn jn-btn-gold" data-jn="foil" ${pcBalance < FOIL_COST ? 'disabled' : ''}>${icon('crown')}${FOIL_COST} 币冲印黑金典藏版</button>`
    cardSide.innerHTML = `
<div class="jn-card-head">
  <span class="jn-card-title">旅程纪念明信片</span>
  <button class="jn-btn jn-x" data-jn="close" aria-label="关闭">${icon('close')}</button>
</div>
<div class="jn-card-panel">
  <div class="jn-grade-row"><span class="jn-grade">${esc(m.grade)}</span><span class="jn-grade-sub">${esc(RIDE_TIERS[m.tier].name)}<br>${esc(m.encounterName)}${m.dragonAwakened ? ' · 龙脉觉醒' : ''}</span></div>
</div>
<div class="jn-card-panel jn-stats">
  <div class="jn-pc-rows">
    <span>本趟爆金 <b>+${m.coins} 币</b> · 最高连击 <b>×${m.maxCombo}</b></span>
    <span>${m.relic ? `藏品 <b>${esc(m.relic.name)}</b>${m.isNewRelic ? ' <span class="jn-new">NEW 新入藏</span>' : ''}` : '本趟未获藏品'}</span>
    <span>图鉴 <b>${m.relicsUnlocked}/12</b> · 奖券余额 <b>${pcBalance}</b></span>
  </div>
</div>
<div class="jn-card-quote">
  <p>“${esc(pcResult.shareCopy.split('\n')[1] || '矿车冲进地下星门那一刻，整座圣殿下起了黄金雨。')}”</p>
  <div class="jn-pc-serial">${esc(pcResult.serial)}</div>
</div>
<div class="jn-card-actions">
  ${foilBtn}
  <button class="jn-btn jn-btn-primary" data-jn="save">${icon('save')}保存原图发圈</button>
  <button class="jn-btn" data-jn="copy">${icon('copy')}复制小红书文案</button>
  <button class="jn-btn" data-jn="refresh">${icon('camera')}重拍当前画面</button>
</div>`
  }

  const closeAll = () => {
    hubOpen = false
    cardOpen = false
    hubMask.hidden = true
    cardMask.hidden = true
  }

  const copyText = async (text: string, btn: HTMLElement) => {
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        ok = document.execCommand('copy')
        ta.remove()
      } catch {
        ok = false
      }
    }
    const old = btn.innerHTML
    btn.innerHTML = ok ? '已复制 · 去发圈吧' : '复制失败 · 长按图片分享'
    window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      if (!disposed && btn.isConnected) btn.innerHTML = old
    }, 1400)
  }

  const onClick = (e: Event) => {
    const target = e.target as Element
    const el = target.closest('[data-jn]') as HTMLElement | null
    if (!el || !root.contains(el)) return
    const action = el.dataset.jn
    if (action === 'mask-hub' || action === 'mask-card') {
      if (target === el) {
        closeAll()
        callbacks.onClose()
      }
      return
    }
    switch (action) {
      case 'close':
        closeAll()
        callbacks.onClose()
        break
      case 'tab':
        tab = (el.dataset.tab as HubTab) || 'ticket'
        renderHub()
        setHint('', '', true)
        break
      case 'buy': {
        if (!hub) break
        const tier = el.dataset.tier as RideTierId
        const cost = effectiveCost(tier, hub.profile)
        if (cost > hub.balance) {
          setHint('奖券不足：先领每日体验金，或去淘金盘晃两把', 'jn-err')
          break
        }
        callbacks.onBuyTicket(tier)
        break
      }
      case 'daily':
        callbacks.onClaimDaily()
        break
      case 'pan-mode':
        if (hub) {
          hub = {...hub, selectedPan: el.dataset.mode as PanModeId}
          renderHub()
        }
        callbacks.onSelectPan(el.dataset.mode as PanModeId)
        break
      case 'pan-now': {
        if (!hub) break
        const cost = PAN_MODES[hub.selectedPan].cost
        if (cost > hub.balance) {
          setHint('奖券不足：换免费盘，或先领每日体验金', 'jn-err')
          break
        }
        callbacks.onPanNow(hub.selectedPan)
        break
      }
      case 'foil':
        callbacks.onBuyFoil()
        break
      case 'save':
        pcResult?.download()
        break
      case 'copy':
        if (pcResult) void copyText(pcResult.shareCopy, el as HTMLElement)
        break
      case 'refresh': {
        const fresh = callbacks.onRefreshPostcard()
        if (fresh?.dataUrl) {
          pcResult = fresh
          cardImg.src = fresh.dataUrl
          renderCardSide()
        }
        break
      }
    }
  }


  root.addEventListener('click', onClick)
  const offKeys = claimKeys('west.journey', {
    tier: 'panel',
    active: () => hubOpen || cardOpen,
    close: () => {
      closeAll()
      callbacks.onClose()
    },
    down: e => {
      if (e.code === 'KeyB') {
        if (!e.repeat) {
          closeAll()
          callbacks.onClose()
        }
        return true
      }
    },
  })

  return {
    updateRideBadge(data) {
      if (disposed) return
      if (!data) {
        badge.hidden = true
        return
      }
      badge.hidden = false
      badgeAct.textContent = data.actName
      badgeCombo.textContent = `连击 ×${data.combo}`
      badgeBar.style.width = `${Math.max(0, Math.min(100, data.overdrive))}%`
      badgeTier.textContent = RIDE_TIERS[data.tier].name
      badge.classList.toggle('jn-fever', data.feverLeft > 0)
    },
    openHub(t, data) {
      if (disposed) return
      tab = t
      hub = data
      hubOpen = true
      cardOpen = false
      cardMask.hidden = true
      hubMask.hidden = false
      renderHub()
      setHint('', '', true)
    },
    openPostcard(meta, result, balance, foilFree) {
      if (disposed) return
      pcMeta = meta
      pcResult = result
      pcBalance = balance
      pcFoilFree = foilFree
      cardOpen = true
      hubOpen = false
      hubMask.hidden = true
      cardMask.hidden = false
      cardImg.src = result.dataUrl
      renderCardSide()
    },
    syncHub(data) {
      if (disposed) return
      hub = data
      if (hubOpen) renderHub()
      if (cardOpen) {
        pcBalance = data.balance
        renderCardSide()
      }
    },
    close() {
      if (disposed) return
      closeAll()
    },
    isOpen() {
      return hubOpen || cardOpen
    },
    activeModal() {
      return cardOpen ? 'postcard' : hubOpen ? 'hub' : 'none'
    },
    dispose() {
      if (disposed) return
      disposed = true
      window.clearTimeout(hintTimer)
      window.clearTimeout(copyTimer)
      root.removeEventListener('click', onClick)
      offKeys()
      root.remove()
      if (ownStyle) style?.remove()
    },
  }
}