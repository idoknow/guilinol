/**
 * 威尼斯秘殿（europe.venice）高定界面（L2 · 纯 DOM，零 THREE）。
 *
 * 珐琅灯牌 × 文艺复兴铜版画：深珐琅海军蓝 + 阿马尔菲瓷白 + 朱砂红 + 24K 黄铜。
 * 固定视口单屏，中央 ≥82% 留给 3D 秘殿；中央空白区拖拽 → onDragRotate 盘玩圣坛藏品。
 * 模式 A 逛店引流条（E / 点击入店）；模式 B 沉浸工坊：顶部双徽 44px + 底部三切页黄铜主控台。
 * 火窑 QTE 刻针 60fps 只改 transform（setHeat），其余节点按差分键更新，不重绘整棵 DOM。
 * 样式注入 <style id="mld-venice-ui-style">，dispose 一并摘除；非浏览器环境安全降级。
 */
import {
  NIGHT_THRESHOLD,
  PITY_SSR,
  PITY_UR,
  VENICE_CATALOG,
  VENICE_CRESTS,
  VENICE_FINISHES,
  VENICE_KILNS,
  VENICE_PACKS,
} from './economy.ts'
import type { ForgePull, OwnedItem, VeniceArtifact, VeniceKilnId, VeniceSnapshot } from './economy.ts'
import type { VenicePosterResult } from './poster.ts'

export type VeniceUiMode = 'hidden' | 'tour' | 'workshop'
export type VeniceUiTab = 'forge' | 'craft' | 'codex'
export type VeniceForgeStage = 'select' | 'blowing' | 'reveal'

export interface VeniceUiState {
  mode: VeniceUiMode
  tab: VeniceUiTab
  forgeStage: VeniceForgeStage
  selectedKiln: VeniceKilnId
  heat01: number
  lastGradeLabel: string | null
  pulls: readonly ForgePull[]
  activePullIdx: number
  inspectCatalogId: string | null
  snapshot: VeniceSnapshot
  night: number
  muted: boolean
  canCheckIn: boolean
  modal: null | { kind: 'bank' } | { kind: 'poster'; result: VenicePosterResult }
  notice: string | null
}

export interface VeniceUiCallbacks {
  onEnterWorkshop(): void
  onExitWorkshop(): void
  onTab(tab: VeniceUiTab): void
  onSelectKiln(kilnId: VeniceKilnId): void
  onBlowStart(): void
  onBlowRelease(): void
  onContinueForge(): void
  onPickPull(idx: number): void
  onInspect(catalogId: string): void
  onApplyFinish(catalogId: string, finishId: string): void
  onApplyCrest(catalogId: string, crestId: string, inscription: string): void
  onTransmute(catalogId: string): void
  onEquip(catalogId: string | null): void
  onCheckIn(): void
  onToggleMute(): void
  onOpenBank(): void
  onRecharge(packId: string): void
  onOpenPoster(): void
  onCloseModal(): void
  onDragRotate(dx: number, dy: number): void
}

export interface VeniceUi {
  render(state: VeniceUiState): void
  setHeat(heat01: number): void
  dispose(): void
}

const STYLE_ID = 'mld-venice-ui-style'

/* 20px 单线图标：1.6px 圆头描边，无 emoji。 */
const ICONS: Readonly<Record<string, string>> = {
  ticket: '<rect x="2.4" y="5.6" width="15.2" height="8.8" rx="1.6"/><path d="M12.6 5.6v8.8" stroke-dasharray="2 2.2"/>',
  bank: '<path d="M3 8 10 3.4 17 8"/><path d="M4.6 8.6v5.8M10 8.6v5.8M15.4 8.6v5.8"/><path d="M3 16.6h14"/>',
  soundOn: '<path d="M3.4 8v4h2.9l4.2 3.4V4.6L6.3 8z"/><path d="M13.4 7.6a3.6 3.6 0 0 1 0 4.8"/><path d="M15.6 5.8a6.4 6.4 0 0 1 0 8.4"/>',
  soundOff: '<path d="M3.4 8v4h2.9l4.2 3.4V4.6L6.3 8z"/><path d="M13.4 8.2l3.6 3.6M17 8.2l-3.6 3.6"/>',
  exit: '<path d="M11.2 3.6H4.4v12.8h6.8"/><path d="M8.6 10h8M13.8 7.2l2.8 2.8-2.8 2.8"/>',
  seal: '<circle cx="10" cy="7.6" r="4"/><path d="M7.6 11.4 6.2 16.4h7.6l-1.4-5"/>',
  flame: '<path d="M10 2.6c2.7 2.7 4.7 5 4.7 7.8a4.7 4.7 0 0 1-9.4 0c0-2.8 2-5.1 4.7-7.8z"/><path d="M10 8.6c1 1.1 1.7 2 1.7 3a1.7 1.7 0 0 1-3.4 0c0-1 .7-1.9 1.7-3z"/>',
  rotate: '<path d="M16.6 10a6.6 6.6 0 1 1-2.1-4.8"/><path d="M14.9 2.6l.2 2.8-2.8.2"/>',
  wear: '<circle cx="10" cy="6" r="3"/><path d="M4 16.6c.8-3.3 3-4.9 6-4.9s5.2 1.6 6 4.9"/>',
  poster: '<rect x="3" y="3" width="14" height="14" rx="1.6"/><circle cx="7.2" cy="7.2" r="1.3"/><path d="M3.6 14.4 8 10.4l3.4 3 2.4-2 2.6 2.6"/>',
  close: '<path d="M5.2 5.2l9.6 9.6M14.8 5.2l-9.6 9.6"/>',
  lock: '<rect x="4.6" y="8.6" width="10.8" height="7.8" rx="1.6"/><path d="M7 8.6V6.6a3 3 0 0 1 6 0v2"/>',
  quill: '<path d="M15.6 4.4c-4.6.2-8.6 3.4-10.2 9.4"/><path d="M15.6 4.4c.4 4.6-2.6 8.6-8.4 9.2"/><path d="M4.2 15.8l3.2-3.2"/>',
  check: '<path d="M4 10.4l4 4 8-8.8"/>',
}

const icon = (name: string): string =>
  `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`

const KILN_LABEL: Readonly<Record<VeniceKilnId, { name: string; cost: string }>> = {
  free: { name: '首窑免费', cost: '今日 1 次' },
  standard: { name: '寻常窑', cost: '2券' },
  gilded: { name: '鎏金窑', cost: '6券' },
  doge5: { name: '总督五连', cost: '25券' },
}

const FINISH_LABEL: Readonly<Record<string, { name: string; chip: string }>> = {
  default: { name: '原窑', chip: 'linear-gradient(135deg,#f4e8ce 0%,#e6a08e 100%)' },
  'velvet-crimson': { name: '深红丝绒', chip: 'linear-gradient(135deg,#96222e 0%,#521018 100%)' },
  'marco-cobalt': { name: '钴蓝珐琅', chip: 'linear-gradient(135deg,#2a5fc0 0%,#162447 100%)' },
  'gold-crackle': {
    name: '金箔裂纹',
    chip: 'repeating-linear-gradient(115deg,#e8b84b 0 4px,#a87c22 4px 5px,#fff1b8 5px 8px,#8a6418 8px 9px)',
  },
  'murano-aurora': { name: '极光虹彩', chip: 'linear-gradient(135deg,#28a8b8 0%,#e8b84b 52%,#e6a08e 100%)' },
  'obsidian-gold': { name: '黑曜鎏金', chip: 'linear-gradient(135deg,#1a1a24 0%,#1a1a24 55%,#d9a848 100%)' },
}

const CREST_LABEL: Readonly<Record<string, string>> = {
  none: '无',
  peacock: '孔雀翠翎',
  sunburst: '太阳金芒',
  laurel: '月桂星冠',
}

const RARITY_CLASS: Readonly<Record<string, string>> = { R: 'r', SR: 'sr', SSR: 'ssr', UR: 'ur' }

const CSS = `
/* 工坊开启时隐藏底层游园 HUD，彻底零叠字、零串台，离店瞬间复原。 */
body[data-venice-workshop="1"] .mld-ui > :not(.vz-root){
  opacity:0!important;pointer-events:none!important;
}
.vz-root{
  --vz-navy:var(--mld-navy-d,#162447);
  --vz-navy2:var(--mld-navy,#1c2b55);
  --vz-navy3:#223462;
  --vz-ink:#0d1530;
  --vz-cream:var(--mld-cream,#f7edd5);
  --vz-cream-hi:#fff8e8;
  --vz-cream-2:#e4d2a8;
  --vz-red:var(--mld-red,#cf3a2b);
  --vz-red-d:#962619;
  --vz-gold:#d9a848;
  --vz-gold-hi:#fff1b8;
  --vz-velvet:#7a1c24;
  --vz-teal:#1e8b80;
  --vz-line:rgba(247,237,213,.2);
  --vz-dim:rgba(247,237,213,.62);
  --vz-serif:"Songti SC","Noto Serif SC",Georgia,"Times New Roman",serif;
  --vz-body:var(--mld-font,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif);
  --vz-num:var(--mld-num,"Rockwell","American Typewriter",Georgia,serif);
  --vz-ease:var(--mld-ease,cubic-bezier(.2,.8,.2,1));
  --vz-rivets:
    radial-gradient(circle at 7px 7px,var(--vz-gold) 1.7px,#0000 2.3px),
    radial-gradient(circle at calc(100% - 7px) 7px,var(--vz-gold) 1.7px,#0000 2.3px),
    radial-gradient(circle at 7px calc(100% - 7px),var(--vz-gold) 1.7px,#0000 2.3px),
    radial-gradient(circle at calc(100% - 7px) calc(100% - 7px),var(--vz-gold) 1.7px,#0000 2.3px);
  position:fixed;inset:0;z-index:46;pointer-events:none;
  font-family:var(--vz-body);color:var(--vz-cream);
  -webkit-user-select:none;user-select:none;
}
:where(.vz-root *){box-sizing:border-box;margin:0;}
:where(.vz-root button){font-family:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent;}
.vz-root button:focus-visible,.vz-root input:focus-visible{outline:2px solid var(--vz-gold-hi);outline-offset:2px;}
.vz-root svg{display:block;flex:none;}
.vz-root[data-mode="hidden"]>*{display:none!important;}

/* —— 中央盘玩画布（工坊态才接管指针）—— */
.vz-drag{position:absolute;inset:0;pointer-events:none;touch-action:none;}
.vz-root[data-mode="workshop"] .vz-drag{pointer-events:auto;cursor:grab;}
.vz-drag[data-held="1"]{cursor:grabbing;}

/* —— 珐琅铭牌通用 —— */
.vz-plate{
  background:var(--vz-rivets),linear-gradient(180deg,var(--vz-navy3),var(--vz-navy));
  border-radius:10px;
  box-shadow:inset 0 0 0 1.5px rgba(217,168,72,.6),inset 0 0 0 3px var(--vz-navy),inset 0 0 0 4px var(--vz-line),0 3px 0 var(--vz-ink),0 12px 28px rgba(9,14,34,.5);
}
.vz-paper{
  background:linear-gradient(180deg,var(--vz-cream-hi),var(--vz-cream));
  color:var(--vz-navy);border-radius:10px;
  box-shadow:inset 0 0 0 1.5px var(--vz-gold),inset 0 0 0 3px var(--vz-cream),inset 0 0 0 4px rgba(22,36,71,.4),0 3px 0 var(--vz-ink),0 12px 28px rgba(9,14,34,.5);
}

/* —— 模式 A：逛店引流条 —— */
.vz-tour{position:absolute;left:50%;bottom:calc(20px + env(safe-area-inset-bottom));transform:translateX(-50%);display:none;}
.vz-root[data-mode="tour"] .vz-tour{display:block;animation:vz-rise .32s var(--vz-ease) both;}
.vz-tour__btn{
  pointer-events:auto;display:flex;align-items:center;gap:9px;height:46px;padding:0 22px 0 16px;
  color:var(--vz-gold-hi);font:600 15px/1 var(--vz-body);letter-spacing:.12em;white-space:nowrap;
  transition:transform .15s var(--vz-ease),box-shadow .15s var(--vz-ease);
}
.vz-tour__btn svg{color:var(--vz-gold);}
.vz-tour__btn:hover{transform:translateY(-2px);}
.vz-tour__btn:active{transform:translateY(1px);}

/* —— 模式 B：顶部双徽（44px）—— */
.vz-top{position:absolute;top:calc(10px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left));right:calc(12px + env(safe-area-inset-right));display:none;justify-content:space-between;align-items:flex-start;gap:8px;}
.vz-root[data-mode="workshop"] .vz-top{display:flex;}
.vz-idplate{pointer-events:auto;display:flex;align-items:center;gap:9px;height:44px;padding:0 12px;animation:vz-drop .32s var(--vz-ease) both;}
.vz-idplate__mark{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;color:var(--vz-navy);background:radial-gradient(circle at 34% 30%,var(--vz-gold-hi),var(--vz-gold) 70%);box-shadow:0 1px 0 var(--vz-ink);}
.vz-idplate__mark svg{width:17px;height:17px;}
.vz-idplate__name{font:700 15px/1.15 var(--vz-serif);letter-spacing:.14em;color:var(--vz-cream-hi);}
.vz-idplate__vip{font:500 10px/1.2 var(--vz-body);letter-spacing:.2em;color:var(--vz-gold);}
.vz-checkin{position:relative;display:grid;place-items:center;width:34px;height:34px;margin-left:2px;border-radius:8px;color:var(--vz-cream);background:rgba(247,237,213,.08);box-shadow:inset 0 0 0 1.5px var(--vz-line);transition:background .15s;}
.vz-checkin:hover{background:rgba(247,237,213,.16);}
.vz-checkin:disabled{opacity:.45;cursor:default;}
.vz-checkin__dot{position:absolute;top:4px;right:4px;width:7px;height:7px;border-radius:50%;background:var(--vz-gold-hi);display:none;}
.vz-checkin[data-pulse="1"] .vz-checkin__dot{display:block;animation:vz-pulse 1.8s ease-in-out infinite;}
.vz-ledger{pointer-events:auto;display:flex;align-items:center;gap:6px;height:44px;padding:0 8px 0 12px;animation:vz-drop .32s var(--vz-ease) both;}
.vz-ledger__balance{display:flex;align-items:center;gap:6px;color:var(--vz-gold-hi);font:700 17px/1 var(--vz-num);font-variant-numeric:tabular-nums;letter-spacing:.02em;padding-right:4px;}
.vz-ledger__balance svg{color:var(--vz-gold);}
.vz-ledger__sep{width:1.5px;height:22px;background:var(--vz-line);}
.vz-iconbtn{display:flex;align-items:center;justify-content:center;gap:5px;height:34px;min-width:34px;padding:0 8px;border-radius:8px;color:var(--vz-cream);font:600 12px/1 var(--vz-body);letter-spacing:.08em;background:rgba(247,237,213,.08);box-shadow:inset 0 0 0 1.5px var(--vz-line);transition:background .15s,color .15s;}
.vz-iconbtn:hover{background:rgba(247,237,213,.18);color:var(--vz-cream-hi);}
.vz-iconbtn--gold{color:var(--vz-navy);background:linear-gradient(180deg,var(--vz-gold-hi),var(--vz-gold));box-shadow:inset 0 0 0 1.5px rgba(22,36,71,.35),0 2px 0 var(--vz-ink);}
.vz-iconbtn--gold:hover{background:linear-gradient(180deg,#fff8d8,#e8b84b);color:var(--vz-navy);}
.vz-iconbtn--exit{color:var(--vz-cream);}
.vz-iconbtn--exit:hover{color:#ffb4a6;}

/* —— 底部主控台 —— */
.vz-console{position:absolute;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);width:min(760px,calc(100vw - 14px));display:none;pointer-events:auto;}
.vz-root[data-mode="workshop"] .vz-console{display:block;animation:vz-rise .32s var(--vz-ease) both;}
.vz-tabs{display:flex;gap:6px;padding:0 10px;}
.vz-tab{display:flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:8px 8px 0 0;color:#efe4cc!important;font:600 12.5px/1 var(--vz-body);letter-spacing:.14em;background:#162447;box-shadow:inset 0 0 0 1.5px rgba(217,168,72,.42);border-bottom:0;transition:color .15s,background .15s;}
.vz-tab svg{width:15px;height:15px;color:var(--vz-gold);}
.vz-tab:hover{color:var(--vz-cream-hi)!important;background:#1e305c;}
.vz-tab[aria-selected="true"]{color:var(--vz-gold-hi)!important;background:linear-gradient(180deg,#2a3d72,var(--vz-navy));box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi);}
.vz-body{padding:9px 12px 11px;}
.vz-pane{display:none;}
.vz-console[data-tab="forge"] .vz-pane--forge{display:block;}
.vz-console[data-tab="craft"] .vz-pane--craft{display:block;}
.vz-console[data-tab="codex"] .vz-pane--codex{display:block;}

/* —— 切页 1 · 火窑 —— */
.vz-forge__stage{display:none;}
.vz-forge[data-stage="select"] .vz-forge__select{display:block;}
.vz-forge[data-stage="blowing"] .vz-forge__blowing{display:flex;}
.vz-forge[data-stage="reveal"] .vz-forge__reveal{display:flex;align-items:center;gap:8px;}
.vz-kilns{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;}
.vz-kiln{display:flex;flex-direction:column;align-items:center;gap:3px;height:46px;justify-content:center;border-radius:8px;background:linear-gradient(180deg,#2a3c6e,var(--vz-navy2));box-shadow:inset 0 0 0 1.5px rgba(217,168,72,.5),0 2px 0 var(--vz-ink);transition:transform .12s var(--vz-ease),box-shadow .12s;}
.vz-kiln:hover{transform:translateY(-1.5px);box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 3px 0 var(--vz-ink);}
.vz-kiln:active{transform:translateY(1px);}
.vz-kiln__name{font:700 13px/1 var(--vz-serif);letter-spacing:.1em;color:var(--vz-cream-hi);}
.vz-kiln__cost{font:600 10.5px/1 var(--vz-num);font-variant-numeric:tabular-nums;letter-spacing:.06em;color:var(--vz-gold);}
.vz-kiln[data-hot="1"]{background:linear-gradient(180deg,#dc4a3a,var(--vz-red-d));box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 2px 0 var(--vz-ink);}
.vz-kiln[data-hot="1"] .vz-kiln__cost{color:var(--vz-gold-hi);}
.vz-kiln[data-poor="1"]{opacity:.55;}
.vz-kiln[data-used="1"]{opacity:.4;}
.vz-pity{display:flex;justify-content:center;gap:10px;margin-top:7px;font:500 11px/1 var(--vz-num);font-variant-numeric:tabular-nums;letter-spacing:.05em;color:var(--vz-dim);}
.vz-pity__night{color:var(--vz-gold-hi);font-family:var(--vz-serif);letter-spacing:.12em;display:none;}
.vz-pity[data-night="1"] .vz-pity__night{display:inline;}
.vz-forge__blowing{align-items:center;gap:12px;}
.vz-blowinfo{flex:none;display:flex;flex-direction:column;gap:3px;min-width:64px;}
.vz-blowinfo__kiln{font:700 13px/1 var(--vz-serif);letter-spacing:.08em;color:var(--vz-gold-hi);}
.vz-blowinfo__hint{font:500 10px/1.3 var(--vz-body);letter-spacing:.06em;color:var(--vz-dim);}
.vz-gauge{position:relative;flex:1;height:24px;border-radius:6px;background:var(--vz-ink);box-shadow:inset 0 0 0 1.5px var(--vz-gold),0 2px 0 rgba(9,14,34,.6);}
.vz-gauge__grad{position:absolute;inset:3px;border-radius:3px;background:linear-gradient(90deg,#521018 0%,#7c1d10 26%,#e85d1a 50%,#ffba3b 64%,#ffe7a8 74%,#fff6d6 82%,#cfeaff 96%);}
.vz-gauge__zone{position:absolute;left:66%;width:16%;top:1px;bottom:1px;border-radius:3px;background:rgba(255,241,184,.22);box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 0 8px rgba(255,241,184,.45);display:grid;place-items:center;}
.vz-gauge__zone i{padding:2px 5px;border-radius:3px;background:#101934;font:700 10px/1 var(--vz-serif);font-style:normal;letter-spacing:.12em;color:#ffe7a8;box-shadow:0 0 0 1px rgba(217,168,72,.7);}
.vz-gauge__mark{position:absolute;inset:-4px 0;will-change:transform;pointer-events:none;}
.vz-gauge__mark::before{content:'';position:absolute;left:-1.5px;top:0;bottom:0;width:3px;border-radius:1.5px;background:var(--vz-cream-hi);box-shadow:0 0 7px rgba(255,231,168,.9);}
.vz-gauge__mark::after{content:'';position:absolute;left:-4.5px;top:-3px;border:4.5px solid transparent;border-top:5px solid var(--vz-cream-hi);}
.vz-blowbtn{flex:none;display:flex;align-items:center;justify-content:center;gap:8px;height:48px;padding:0 18px;border-radius:9px;color:var(--vz-cream-hi);font:700 14px/1 var(--vz-body);letter-spacing:.1em;white-space:nowrap;background:linear-gradient(180deg,#dc4a3a,var(--vz-red-d));box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),inset 0 -3px 0 rgba(82,16,24,.6),0 3px 0 var(--vz-ink);touch-action:none;transition:transform .1s var(--vz-ease);}
.vz-blowbtn[data-held="1"]{transform:translateY(2px);box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),inset 0 3px 8px rgba(82,16,24,.7),0 1px 0 var(--vz-ink);background:linear-gradient(180deg,#e85a48,#a82c1c);}
.vz-forge__reveal{padding:0;}
.vz-revealcard{flex:1;min-width:0;display:flex;align-items:center;gap:9px;padding:6px 9px;border-radius:8px;}
.vz-seal{flex:none;display:grid;place-items:center;width:38px;height:38px;border-radius:7px;font:800 13px/1 var(--vz-num);letter-spacing:.02em;color:var(--vz-cream-hi);box-shadow:inset 0 0 0 1.5px rgba(255,248,232,.55),0 1.5px 0 rgba(22,36,71,.4);}
.vz-seal[data-r="r"]{background:#47527a;}
.vz-seal[data-r="sr"]{background:var(--vz-teal);}
.vz-seal[data-r="ssr"]{background:linear-gradient(160deg,#e8b84b,#b07f22);color:var(--vz-navy);}
.vz-seal[data-r="ur"]{background:linear-gradient(160deg,#dc4a3a,var(--vz-velvet));box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 0 12px rgba(217,168,72,.55);}
.vz-revealcard__names{flex:1;min-width:140px;}
.vz-revealcard__name{font:700 16px/1.2 var(--vz-serif);letter-spacing:.05em;color:var(--vz-navy);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.vz-revealcard__sub{display:flex;align-items:baseline;gap:8px;margin-top:2px;min-width:0;flex-wrap:wrap;}
.vz-revealcard__ital{font:italic 600 11.5px/1.1 var(--vz-serif);color:var(--vz-velvet);white-space:nowrap;}
.vz-revealcard__serial{font:600 10px/1 var(--vz-num);font-variant-numeric:tabular-nums;letter-spacing:.05em;color:rgba(22,36,71,.55);white-space:nowrap;}
.vz-revealcard__grade{font:600 10px/1 var(--vz-serif);letter-spacing:.1em;color:#a87c22;white-space:nowrap;}
.vz-pullcells{flex:none;display:none;gap:5px;}
.vz-pullcells[data-on="1"]{display:flex;}
.vz-pullcell{display:flex;flex-direction:column;align-items:center;gap:2px;width:46px;padding:4px 2px;border-radius:6px;background:rgba(22,36,71,.06);box-shadow:inset 0 0 0 1.5px rgba(22,36,71,.2);transition:box-shadow .12s;}
.vz-pullcell b{font:800 11px/1 var(--vz-num);color:var(--vz-navy);}
.vz-pullcell span{width:100%;font:500 8.5px/1 var(--vz-body);color:rgba(22,36,71,.66);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.vz-pullcell[data-r="ssr"] b{color:#a87c22;}
.vz-pullcell[data-r="ur"] b{color:var(--vz-red);}
.vz-pullcell[aria-pressed="true"]{background:var(--vz-navy);box-shadow:inset 0 0 0 1.5px var(--vz-gold);}
.vz-pullcell[aria-pressed="true"] b{color:var(--vz-gold-hi);}
.vz-pullcell[aria-pressed="true"] span{color:var(--vz-dim);}
.vz-actions{display:flex;gap:7px;margin-top:8px;}
.vz-forge__reveal .vz-actions{flex:none;margin-top:0;gap:6px;}
.vz-forge__reveal .vz-act{flex:none;padding:0 10px;}
.vz-act{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;height:36px;border-radius:8px;font:600 12.5px/1 var(--vz-body);letter-spacing:.08em;white-space:nowrap;color:var(--vz-cream-hi)!important;background:linear-gradient(180deg,#2a3c6e,var(--vz-navy2));box-shadow:inset 0 0 0 1.5px rgba(217,168,72,.58),0 2px 0 var(--vz-ink);transition:transform .12s var(--vz-ease);}
.vz-act svg{width:16px;height:16px;color:var(--vz-gold-hi);}
.vz-act:hover{transform:translateY(-1px);}
.vz-act:active{transform:translateY(1px);}
.vz-act--red{background:linear-gradient(180deg,#dc4a3a,var(--vz-red-d));color:var(--vz-cream-hi)!important;box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 2px 0 var(--vz-ink);}
.vz-act--red svg{color:var(--vz-gold-hi);}
.vz-act--gold{background:linear-gradient(180deg,var(--vz-gold-hi),var(--vz-gold));color:var(--vz-navy)!important;box-shadow:inset 0 0 0 1.5px rgba(22,36,71,.35),0 2px 0 var(--vz-ink);}
.vz-act--gold svg{color:var(--vz-navy);}

/* —— 切页 2 · 大师定制 —— */
.vz-craft__row{display:flex;align-items:center;gap:6px;}
.vz-craft__row + .vz-craft__row{margin-top:6px;}
.vz-console[data-tab="craft"] .vz-body{padding:8px 12px 9px;}
.vz-finishes{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;flex:1;}
.vz-finish{display:flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 5px;border-radius:7px;background:rgba(247,237,213,.06);box-shadow:inset 0 0 0 1.5px var(--vz-line);transition:box-shadow .12s,background .12s;}
.vz-finish:hover{background:rgba(247,237,213,.12);}
.vz-finish__chip{flex:none;width:16px;height:16px;border-radius:3px;box-shadow:inset 0 0 0 1px rgba(13,21,48,.5),0 1px 0 rgba(9,14,34,.5);}
.vz-finish__name{font:600 10px/1 var(--vz-body);letter-spacing:.02em;color:var(--vz-cream);white-space:nowrap;}
.vz-finish__cost{font:600 8.5px/1 var(--vz-num);color:var(--vz-gold);white-space:nowrap;}
.vz-finish[aria-pressed="true"]{background:rgba(217,168,72,.16);box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi);}
.vz-finish[aria-pressed="true"] .vz-finish__name{color:var(--vz-gold-hi);}
.vz-crests{display:flex;gap:5px;}
.vz-crest{display:flex;align-items:center;justify-content:center;gap:4px;height:32px;padding:0 9px;border-radius:7px;font:600 11.5px/1 var(--vz-body);letter-spacing:.05em;color:var(--vz-cream);background:rgba(247,237,213,.06);box-shadow:inset 0 0 0 1.5px var(--vz-line);white-space:nowrap;transition:box-shadow .12s;}
.vz-crest i{font:600 9px/1 var(--vz-num);font-style:normal;color:var(--vz-gold);}
.vz-crest[aria-pressed="true"]{background:rgba(217,168,72,.16);box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi);color:var(--vz-gold-hi);}
.vz-revealcard .vz-iconbtn{color:var(--vz-cream-hi)!important;background:linear-gradient(180deg,#2a3c6e,var(--vz-navy2));box-shadow:inset 0 0 0 1.5px rgba(217,168,72,.58),0 2px 0 var(--vz-ink);}
.vz-revealcard .vz-iconbtn svg{color:var(--vz-gold-hi);}
.vz-inscribe{width:96px;height:32px;padding:0 8px;border:0;border-radius:7px;background:#fffaf0;color:#101934;font:700 13px/1 var(--vz-serif);letter-spacing:.12em;text-align:center;box-shadow:inset 0 0 0 1.5px var(--vz-gold);}
.vz-inscribe::placeholder{color:rgba(16,25,52,.72);letter-spacing:.06em;font-size:11.5px;}
.vz-inscribe:disabled{opacity:.45;}
.vz-craft__row .vz-iconbtn{height:32px;}
.vz-craft__spacer{flex:1;}
.vz-craft__empty{display:none;font:500 12px/1.4 var(--vz-body);letter-spacing:.08em;color:var(--vz-dim);text-align:center;padding:14px 0;}
.vz-pane--craft[data-empty="1"] .vz-craft__row{display:none;}
.vz-pane--craft[data-empty="1"] .vz-craft__empty{display:block;}

/* —— 切页 3 · 狂欢集鉴 —— */
.vz-codex{display:grid;grid-template-columns:repeat(6,1fr);grid-template-rows:repeat(2,1fr);gap:6px;max-height:186px;}
.vz-cell{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:78px;padding:6px 3px;border-radius:7px;background:rgba(22,36,71,.05);box-shadow:inset 0 0 0 1.5px rgba(22,36,71,.22);transition:box-shadow .12s,background .12s;overflow:hidden;}
.vz-cell:hover{background:rgba(22,36,71,.1);}
.vz-cell__r{font:800 10px/1 var(--vz-num);letter-spacing:.04em;color:#47527a;}
.vz-cell[data-r="SR"] .vz-cell__r{color:var(--vz-teal);}
.vz-cell[data-r="SSR"] .vz-cell__r{color:#a87c22;}
.vz-cell[data-r="UR"] .vz-cell__r{color:var(--vz-red);}
.vz-cell__name{width:100%;font:600 10.5px/1.3 var(--vz-serif);letter-spacing:.02em;color:var(--vz-navy);text-align:center;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.vz-cell__count{font:600 10px/1 var(--vz-num);font-variant-numeric:tabular-nums;color:rgba(22,36,71,.6);}
.vz-cell__lock{color:rgba(22,36,71,.4);display:none;}
.vz-cell__lock svg{width:16px;height:16px;}
.vz-cell[data-locked="1"]{background:rgba(22,36,71,.03);box-shadow:inset 0 0 0 1.5px rgba(22,36,71,.12);cursor:default;}
.vz-cell[data-locked="1"] .vz-cell__name{color:rgba(22,36,71,.38);}
.vz-cell[data-locked="1"] .vz-cell__count{display:none;}
.vz-cell[data-locked="1"] .vz-cell__lock{display:block;}
.vz-cell[data-inspect="1"]{background:var(--vz-navy);box-shadow:inset 0 0 0 1.5px var(--vz-gold);}
.vz-cell[data-inspect="1"] .vz-cell__name{color:var(--vz-cream-hi);}
.vz-cell[data-inspect="1"] .vz-cell__count{color:var(--vz-dim);}
.vz-cell[data-inspect="1"] .vz-cell__r{color:var(--vz-gold-hi);}
.vz-cell__trans{position:absolute;top:3px;right:3px;display:none;align-items:center;height:18px;padding:0 5px;border-radius:4px;font:700 8.5px/1 var(--vz-body);letter-spacing:.02em;color:var(--vz-cream-hi);background:linear-gradient(180deg,#dc4a3a,var(--vz-red-d));box-shadow:inset 0 0 0 1px var(--vz-gold-hi),0 1px 0 rgba(22,36,71,.4);}
.vz-cell[data-trans="1"] .vz-cell__trans{display:flex;}

/* —— 短提示 —— */
.vz-notice{position:absolute;left:50%;bottom:calc(150px + env(safe-area-inset-bottom));transform:translateX(-50%);display:none;pointer-events:none;padding:8px 16px;border-radius:8px;font:600 13px/1 var(--vz-body);letter-spacing:.1em;color:var(--vz-gold-hi);white-space:nowrap;}
.vz-notice[data-on="1"]{display:block;animation:vz-notice .26s var(--vz-ease) both;}

/* —— 次级弹签 —— */
.vz-scrim{position:absolute;inset:0;display:none;place-items:center;background:rgba(10,16,36,.78);pointer-events:auto;z-index:10;}
.vz-scrim[data-on="1"]{display:grid;animation:vz-fade .2s ease-out both;}
.vz-modal{--vz-lift:-5vh;transform:translateY(var(--vz-lift));width:min(360px,calc(100vw - 32px));padding:14px 16px 16px;animation:vz-modal-in .26s var(--vz-ease) both;}
.vz-modal__head{display:flex;align-items:center;gap:8px;margin-bottom:10px;}
.vz-modal__title{font:700 16px/1 var(--vz-serif);letter-spacing:.16em;color:var(--vz-cream-hi);}
.vz-modal__head svg{color:var(--vz-gold);}
.vz-modal__close{margin-left:auto;display:grid;place-items:center;width:30px;height:30px;border-radius:7px;color:var(--vz-dim);background:rgba(247,237,213,.08);box-shadow:inset 0 0 0 1.5px var(--vz-line);}
.vz-modal__close:hover{color:var(--vz-cream-hi);background:rgba(247,237,213,.16);}
.vz-modal__close svg{width:15px;height:15px;color:inherit;}
.vz-packs{display:flex;flex-direction:column;gap:7px;}
.vz-pack{display:flex;align-items:center;gap:10px;height:48px;padding:0 12px;border-radius:8px;background:linear-gradient(180deg,#2a3c6e,var(--vz-navy2));box-shadow:inset 0 0 0 1.5px rgba(217,168,72,.5),0 2px 0 var(--vz-ink);transition:transform .12s var(--vz-ease);}
.vz-pack:hover{transform:translateY(-1px);box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 3px 0 var(--vz-ink);}
.vz-pack__name{font:700 13.5px/1 var(--vz-serif);letter-spacing:.1em;color:var(--vz-cream-hi);}
.vz-pack__num{margin-left:auto;font:700 15px/1 var(--vz-num);font-variant-numeric:tabular-nums;color:var(--vz-gold-hi);}
.vz-pack__num i{font:600 11px/1 var(--vz-num);font-style:normal;color:var(--vz-gold);}
.vz-pack svg{width:15px;height:15px;color:var(--vz-gold);}
.vz-modal__note{margin-top:10px;font:500 11px/1.5 var(--vz-body);letter-spacing:.05em;color:var(--vz-dim);text-align:center;}
.vz-modal--poster{width:min(380px,calc(100vw - 24px));--vz-lift:0px;}
.vz-posterimg{display:block;width:100%;max-height:min(68vh,560px);object-fit:contain;border-radius:6px;background:var(--vz-ink);box-shadow:inset 0 0 0 1.5px var(--vz-gold);}
.vz-postersave{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;height:42px;margin-top:10px;border-radius:8px;font:700 13.5px/1 var(--vz-body);letter-spacing:.12em;color:var(--vz-cream-hi);background:linear-gradient(180deg,#dc4a3a,var(--vz-red-d));box-shadow:inset 0 0 0 1.5px var(--vz-gold-hi),0 2px 0 var(--vz-ink);}
.vz-postersave:hover{background:linear-gradient(180deg,#e85a48,#a82c1c);}
.vz-postersave svg{width:16px;height:16px;color:var(--vz-gold-hi);}

@keyframes vz-rise{from{opacity:0;transform:translate(var(--vz-tx,0),10px);}to{opacity:1;transform:translate(var(--vz-tx,0),0);}}
@keyframes vz-drop{from{opacity:0;transform:translateY(-8px);}to{opacity:1;transform:translateY(0);}}
@keyframes vz-fade{from{opacity:0;}to{opacity:1;}}
@keyframes vz-modal-in{from{opacity:0;transform:translateY(calc(var(--vz-lift) + 12px));}to{opacity:1;transform:translateY(var(--vz-lift));}}
@keyframes vz-notice{from{opacity:0;transform:translate(-50%,8px);}to{opacity:1;transform:translate(-50%,0);}}
@keyframes vz-pulse{0%,100%{box-shadow:0 0 0 0 rgba(255,241,184,.7);}50%{box-shadow:0 0 0 5px rgba(255,241,184,0);}}
.vz-tour,.vz-console{--vz-tx:-50%;}
.vz-notice{--vz-tx:-50%;}

/* —— 手机竖屏 —— */
@media (max-width:600px){
  .vz-idplate{padding:0 9px;gap:7px;}
  .vz-idplate__name{font-size:13px;letter-spacing:.08em;}
  .vz-ledger{padding:0 6px 0 9px;gap:4px;}
  .vz-ledger__balance{font-size:15px;}
  .vz-iconbtn{padding:0 7px;font-size:11px;}
  .vz-iconbtn--slim span{display:none;}
  .vz-body{padding:8px 9px 10px;}
  .vz-kiln__name{font-size:11.5px;letter-spacing:.04em;}
  .vz-kiln__cost{font-size:9.5px;}
  .vz-tab{padding:0 10px;font-size:11.5px;letter-spacing:.08em;}
  .vz-forge__blowing{flex-wrap:wrap;gap:8px;}
  .vz-blowinfo{flex-direction:row;align-items:baseline;min-width:0;width:100%;gap:8px;}
  .vz-blowbtn{height:44px;padding:0 12px;font-size:12.5px;}
  .vz-forge[data-stage="reveal"] .vz-forge__reveal{flex-wrap:wrap;}
  .vz-revealcard{flex-wrap:wrap;gap:8px;padding:7px 8px;width:100%;}
  .vz-forge__reveal .vz-actions{width:100%;}
  .vz-forge__reveal .vz-act{flex:1;padding:0;}
  .vz-revealcard__name{font-size:14px;}
  .vz-pullcells{width:100%;justify-content:space-between;}
  .vz-pullcell{flex:1;width:auto;}
  .vz-act{font-size:11px;letter-spacing:.02em;gap:4px;height:42px;}
  .vz-act svg{width:14px;height:14px;}
  .vz-craft__row--crest{flex-wrap:wrap;}
  .vz-crests{flex:1;}
  .vz-crest{flex:1;padding:0 5px;font-size:10.5px;}
  .vz-inscribe{width:78px;}
  .vz-finish{flex-direction:column;height:auto;padding:4px 2px 3px;gap:2px;}
  .vz-finish__chip{width:22px;height:12px;}
  .vz-finish__name{font-size:9px;}
  .vz-finish__cost{font-size:8px;height:8px;}
  .vz-codex{gap:4px;}
  .vz-cell{min-height:72px;padding:5px 2px;}
  .vz-cell__name{font-size:9px;}
  .vz-cell__trans{font-size:7.5px;padding:0 3px;height:16px;}
  .vz-notice{bottom:calc(170px + env(safe-area-inset-bottom));font-size:12px;}
}
/* —— 手机横屏 / 矮视口 —— */
@media (max-height:460px){
  .vz-top{top:calc(6px + env(safe-area-inset-top));}
  .vz-idplate,.vz-ledger{height:38px;}
  .vz-console{bottom:calc(6px + env(safe-area-inset-bottom));width:min(720px,calc(100vw - 12px));}
  .vz-body{padding:6px 10px 8px;}
  .vz-kiln{height:40px;}
  .vz-codex{max-height:150px;}
  .vz-cell{min-height:62px;}
  .vz-posterimg{max-height:38vh;}
  .vz-modal{--vz-lift:-2vh;padding:10px 14px 12px;}
  .vz-notice{bottom:calc(130px + env(safe-area-inset-bottom));}
}
@media (prefers-reduced-motion:reduce){
  .vz-root *,.vz-root *::before,.vz-root *::after{animation:none!important;transition:none!important;}
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (html !== undefined) e.innerHTML = html
  return e
}

function btn(cls: string, html: string, label: string): HTMLButtonElement {
  const b = el('button', cls, html)
  b.type = 'button'
  b.setAttribute('aria-label', label)
  return b
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)

export function createVeniceUi(callbacks: VeniceUiCallbacks): VeniceUi {
  if (typeof document === 'undefined') {
    return { render() {}, setHeat() {}, dispose() {} }
  }

  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const root = el('div', 'vz-root')
  root.dataset.mode = 'hidden'

  /* 中央盘玩画布 */
  const drag = el('div', 'vz-drag')
  drag.setAttribute('aria-hidden', 'true')
  let dragId: number | null = null
  let dragX = 0
  let dragY = 0
  const onDragDown = (e: PointerEvent): void => {
    if (dragId !== null) return
    dragId = e.pointerId
    dragX = e.clientX
    dragY = e.clientY
    drag.dataset.held = '1'
    drag.setPointerCapture(e.pointerId)
  }
  const onDragMove = (e: PointerEvent): void => {
    if (e.pointerId !== dragId) return
    const dx = e.clientX - dragX
    const dy = e.clientY - dragY
    dragX = e.clientX
    dragY = e.clientY
    if (dx !== 0 || dy !== 0) callbacks.onDragRotate(dx, dy)
  }
  const onDragUp = (e: PointerEvent): void => {
    if (e.pointerId !== dragId) return
    dragId = null
    delete drag.dataset.held
  }
  drag.addEventListener('pointerdown', onDragDown)
  drag.addEventListener('pointermove', onDragMove)
  drag.addEventListener('pointerup', onDragUp)
  drag.addEventListener('pointercancel', onDragUp)

  /* 模式 A 引流条 */
  const tour = el('div', 'vz-tour')
  const tourBtn = btn('vz-tour__btn vz-plate', `${icon('flame')}<span>进入琉璃工坊 · 吹制珍藏</span>`, '进入琉璃工坊')
  tourBtn.addEventListener('click', () => callbacks.onEnterWorkshop())
  tour.append(tourBtn)

  /* 顶部双徽 */
  const top = el('div', 'vz-top')
  const idplate = el('div', 'vz-idplate vz-plate')
  const mark = el('span', 'vz-idplate__mark', icon('seal'))
  const idText = el('div', '')
  const idName = el('div', 'vz-idplate__name', '威尼斯秘殿')
  const idVip = el('div', 'vz-idplate__vip')
  idText.append(idName, idVip)
  const checkBtn = btn('vz-checkin', `${icon('seal')}<span class="vz-checkin__dot"></span>`, '每日签到领券')
  checkBtn.addEventListener('click', () => callbacks.onCheckIn())
  idplate.append(mark, idText, checkBtn)

  const ledger = el('div', 'vz-ledger vz-plate')
  const balance = el('span', 'vz-ledger__balance', `${icon('ticket')}<b>0</b>`)
  const balanceNum = balance.querySelector('b')!
  balance.setAttribute('aria-label', '游园券余额')
  const bankBtn = btn('vz-iconbtn vz-iconbtn--gold', `${icon('bank')}<span>银庄</span>`, '威尼斯银庄补给')
  bankBtn.addEventListener('click', () => callbacks.onOpenBank())
  const muteBtn = btn('vz-iconbtn vz-iconbtn--slim', icon('soundOn'), '静音切换')
  muteBtn.addEventListener('click', () => callbacks.onToggleMute())
  const exitBtn = btn('vz-iconbtn vz-iconbtn--exit vz-iconbtn--slim', `${icon('exit')}<span>离店</span>`, '离开琉璃工坊')
  exitBtn.addEventListener('click', () => callbacks.onExitWorkshop())
  ledger.append(balance, el('span', 'vz-ledger__sep'), bankBtn, muteBtn, exitBtn)
  top.append(idplate, ledger)

  /* 底部主控台 */
  const consoleBox = el('div', 'vz-console')
  const tabsRow = el('div', 'vz-tabs')
  tabsRow.setAttribute('role', 'tablist')
  const TAB_DEFS: readonly { id: VeniceUiTab; name: string; ic: string }[] = [
    { id: 'forge', name: '火窑吹制', ic: 'flame' },
    { id: 'craft', name: '大师定制', ic: 'rotate' },
    { id: 'codex', name: '狂欢集鉴', ic: 'poster' },
  ]
  const tabBtns = TAB_DEFS.map((t) => {
    const b = btn('vz-tab', `${icon(t.ic)}<span>${t.name}</span>`, t.name)
    b.setAttribute('role', 'tab')
    b.addEventListener('click', () => callbacks.onTab(t.id))
    tabsRow.append(b)
    return b
  })
  const body = el('div', 'vz-body vz-plate')
  body.style.borderRadius = '0 10px 10px 10px'

  /* 切页 1 · 火窑 */
  const forgePane = el('div', 'vz-pane vz-pane--forge vz-forge')
  forgePane.dataset.stage = 'select'

  const fSelect = el('div', 'vz-forge__stage vz-forge__select')
  const kilnRow = el('div', 'vz-kilns')
  const kilnBtns = VENICE_KILNS.map((k) => {
    const lab = KILN_LABEL[k.id]
    const b = btn('vz-kiln', `<span class="vz-kiln__name">${lab.name}</span><span class="vz-kiln__cost">${lab.cost}</span>`, `${lab.name} · ${lab.cost}`)
    b.addEventListener('click', () => callbacks.onSelectKiln(k.id))
    kilnRow.append(b)
    return b
  })
  const pity = el('div', 'vz-pity')
  const pityText = el('span', '')
  const pityNight = el('span', 'vz-pity__night', '夜宴 UR×2')
  pity.append(pityText, pityNight)
  fSelect.append(kilnRow, pity)

  const fBlow = el('div', 'vz-forge__stage vz-forge__blowing')
  const blowInfo = el('div', 'vz-blowinfo')
  const blowKiln = el('span', 'vz-blowinfo__kiln')
  const blowHint = el('span', 'vz-blowinfo__hint', '星辉区 66–82%')
  blowInfo.append(blowKiln, blowHint)
  const gauge = el('div', 'vz-gauge')
  gauge.setAttribute('aria-hidden', 'true')
  gauge.append(el('div', 'vz-gauge__grad'), el('div', 'vz-gauge__zone', '<i>星辉</i>'))
  const heatMark = el('span', 'vz-gauge__mark')
  gauge.append(heatMark)
  const blowBtn = btn('vz-blowbtn', `${icon('flame')}<span>按住吹气 · 松手定型</span>`, '按住吹气，松手定型')
  fBlow.append(blowInfo, gauge, blowBtn)

  let blowHeld = false
  const blowStart = (): void => {
    if (blowHeld) return
    blowHeld = true
    blowBtn.dataset.held = '1'
    callbacks.onBlowStart()
  }
  const blowRelease = (): void => {
    if (!blowHeld) return
    blowHeld = false
    delete blowBtn.dataset.held
    callbacks.onBlowRelease()
  }
  blowBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    blowBtn.setPointerCapture(e.pointerId)
    blowStart()
  })
  blowBtn.addEventListener('pointerup', blowRelease)
  blowBtn.addEventListener('pointercancel', blowRelease)

  const fReveal = el('div', 'vz-forge__stage vz-forge__reveal')
  const revealCard = el('div', 'vz-revealcard vz-paper')
  const revealSeal = el('span', 'vz-seal')
  const revealNames = el('div', 'vz-revealcard__names')
  const revealName = el('div', 'vz-revealcard__name')
  const revealSub = el('div', 'vz-revealcard__sub')
  const revealItal = el('span', 'vz-revealcard__ital')
  const revealSerial = el('span', 'vz-revealcard__serial')
  const revealGrade = el('span', 'vz-revealcard__grade')
  revealSub.append(revealItal, revealSerial, revealGrade)
  revealNames.append(revealName, revealSub)
  const pullCells = el('div', 'vz-pullcells')
  const pullCellBtns = Array.from({ length: 5 }, (_, i) => {
    const b = btn('vz-pullcell', '<b></b><span></span>', `第 ${i + 1} 件藏品`)
    b.addEventListener('click', () => callbacks.onPickPull(i))
    pullCells.append(b)
    return b
  })
  revealCard.append(revealSeal, revealNames, pullCells)
  const revealActions = el('div', 'vz-actions')
  const actCraft = btn('vz-act', `${icon('rotate')}<span>360°定制</span>`, '360度定制')
  actCraft.addEventListener('click', () => callbacks.onTab('craft'))
  const actEquip = btn('vz-act vz-act--gold', `${icon('wear')}<span>佩戴出游</span>`, '佩戴出游')
  const actPoster = btn('vz-act', `${icon('poster')}<span>典藏海报</span>`, '典藏海报')
  actPoster.addEventListener('click', () => callbacks.onOpenPoster())
  const actAgain = btn('vz-act vz-act--red', `${icon('flame')}<span>再吹一窑</span>`, '再吹一窑')
  actAgain.addEventListener('click', () => callbacks.onContinueForge())
  revealActions.append(actCraft, actEquip, actPoster, actAgain)
  fReveal.append(revealCard, revealActions)
  forgePane.append(fSelect, fBlow, fReveal)

  /* 切页 2 · 大师定制 */
  const craftPane = el('div', 'vz-pane vz-pane--craft')
  const craftRow1 = el('div', 'vz-craft__row')
  const finishRow = el('div', 'vz-finishes')
  const finishBtns = VENICE_FINISHES.map((f) => {
    const lab = FINISH_LABEL[f.id] ?? { name: f.name, chip: '#888' }
    const b = btn(
      'vz-finish',
      `<span class="vz-finish__chip" style="background:${lab.chip}"></span><span class="vz-finish__name">${lab.name}</span><span class="vz-finish__cost">${f.cost > 0 ? `${f.cost}券` : ''}</span>`,
      `${f.name}${f.cost > 0 ? ` · ${f.cost}券` : ''}`,
    )
    b.addEventListener('click', () => {
      if (inspectId) callbacks.onApplyFinish(inspectId, f.id)
    })
    finishRow.append(b)
    return b
  })
  craftRow1.append(finishRow)
  const craftRow2 = el('div', 'vz-craft__row vz-craft__row--crest')
  const crestRow = el('div', 'vz-crests')
  let pendingCrest = 'none'
  const crestBtns = VENICE_CRESTS.map((c) => {
    const b = btn('vz-crest', `<span>${CREST_LABEL[c.id] ?? c.name}</span>${c.cost > 0 ? `<i>${c.cost}券</i>` : ''}`, `${c.name}${c.cost > 0 ? ` · ${c.cost}券` : ''}`)
    b.addEventListener('click', () => {
      pendingCrest = c.id
      syncCrestButtons()
    })
    crestRow.append(b)
    return b
  })
  const inscribeInput = el('input', 'vz-inscribe')
  inscribeInput.type = 'text'
  inscribeInput.maxLength = 4
  inscribeInput.placeholder = '四字落款'
  inscribeInput.setAttribute('aria-label', '四字落款')
  const engraveBtn = btn('vz-iconbtn vz-iconbtn--gold', `${icon('quill')}<span>铭刻</span>`, '确认铭刻羽冠与落款')
  engraveBtn.addEventListener('click', () => {
    if (inspectId) callbacks.onApplyCrest(inspectId, pendingCrest, inscribeInput.value.trim())
  })
  const craftSpacer = el('span', 'vz-craft__spacer')
  const craftEquip = btn('vz-iconbtn vz-iconbtn--slim', `${icon('wear')}<span>佩戴出游</span>`, '佩戴出游')
  const craftPoster = btn('vz-iconbtn vz-iconbtn--slim', `${icon('poster')}<span>典藏海报</span>`, '典藏海报')
  craftPoster.addEventListener('click', () => callbacks.onOpenPoster())
  craftRow2.append(crestRow, inscribeInput, engraveBtn, craftSpacer, craftEquip, craftPoster)
  const craftEmpty = el('div', 'vz-craft__empty', '尚无藏品 · 先去火窑吹制一件')
  craftPane.append(craftRow1, craftRow2, craftEmpty)

  const syncCrestButtons = (): void => {
    VENICE_CRESTS.forEach((c, i) => {
      crestBtns[i]!.setAttribute('aria-pressed', pendingCrest === c.id ? 'true' : 'false')
    })
    inscribeInput.disabled = pendingCrest === 'none'
    engraveBtn.disabled = pendingCrest !== 'none' && [...inscribeInput.value.trim()].length !== 4
  }
  inscribeInput.addEventListener('input', syncCrestButtons)

  /* 切页 3 · 狂欢集鉴 */
  const codexPane = el('div', 'vz-pane vz-pane--codex')
  const codexGrid = el('div', 'vz-codex vz-paper')
  codexGrid.style.padding = '7px'
  interface CodexCell {
    root: HTMLButtonElement
    count: HTMLElement
    artifact: VeniceArtifact
  }
  const codexCells: CodexCell[] = VENICE_CATALOG.map((a) => {
    const b = btn(
      'vz-cell',
      `<span class="vz-cell__r">${a.rarity}</span><span class="vz-cell__name">${a.name}</span><span class="vz-cell__count"></span><span class="vz-cell__lock">${icon('lock')}</span><span class="vz-cell__trans">3合1升阶</span>`,
      a.name,
    )
    b.dataset.r = a.rarity
    b.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.vz-cell__trans')) return
      if (b.dataset.locked !== '1') callbacks.onInspect(a.id)
    })
    const trans = b.querySelector<HTMLElement>('.vz-cell__trans')!
    trans.addEventListener('click', (e) => {
      e.stopPropagation()
      callbacks.onTransmute(a.id)
    })
    codexGrid.append(b)
    return { root: b, count: b.querySelector<HTMLElement>('.vz-cell__count')!, artifact: a }
  })
  codexPane.append(codexGrid)

  body.append(forgePane, craftPane, codexPane)
  consoleBox.append(tabsRow, body)

  /* 短提示 */
  const notice = el('div', 'vz-notice vz-plate')
  notice.setAttribute('role', 'status')

  /* 次级弹签 */
  const scrim = el('div', 'vz-scrim')
  scrim.addEventListener('pointerdown', (e) => {
    if (e.target === scrim) callbacks.onCloseModal()
  })
  const bankModal = el('div', 'vz-modal vz-plate')
  const bankHead = el('div', 'vz-modal__head', `${icon('bank')}<span class="vz-modal__title">威尼斯银庄</span>`)
  const bankClose = btn('vz-modal__close', icon('close'), '关闭银庄')
  bankClose.addEventListener('click', () => callbacks.onCloseModal())
  bankHead.append(bankClose)
  const packList = el('div', 'vz-packs')
  VENICE_PACKS.forEach((p) => {
    const num = p.bonus > 0 ? `${p.tickets}<i>+${p.bonus}券</i>` : `${p.tickets}<i>券</i>`
    const b = btn('vz-pack', `<span class="vz-pack__name">${p.name}</span><span class="vz-pack__num">${num}</span>${icon('ticket')}`, `${p.name} ${p.tickets + p.bonus}券`)
    b.addEventListener('click', () => callbacks.onRecharge(p.id))
    packList.append(b)
  })
  const bankNote = el('div', 'vz-modal__note', '也可畅玩园内小游戏免费赢取游园券')
  bankModal.append(bankHead, packList, bankNote)

  const posterModal = el('div', 'vz-modal vz-modal--poster vz-plate')
  const posterHead = el('div', 'vz-modal__head', `${icon('poster')}<span class="vz-modal__title">典藏海报</span>`)
  const posterClose = btn('vz-modal__close', icon('close'), '关闭海报预览')
  posterClose.addEventListener('click', () => callbacks.onCloseModal())
  posterHead.append(posterClose)
  const posterImg = el('img', 'vz-posterimg')
  posterImg.alt = '威尼斯秘殿典藏海报预览'
  const posterSave = btn('vz-postersave', `${icon('poster')}<span>保存典藏海报 (PNG)</span>`, '保存典藏海报 PNG')
  let posterResult: VenicePosterResult | null = null
  posterSave.addEventListener('click', () => posterResult?.download())
  posterModal.append(posterHead, posterImg, posterSave)
  scrim.append(bankModal, posterModal)

  root.append(drag, tour, top, consoleBox, notice, scrim)
  const mount = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  mount.append(root)

  /* 键盘：E 入店 / Esc 离店或关弹签 / Space 吹气 */
  const isTyping = (t: EventTarget | null): boolean => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement
  let cur: VeniceUiState | null = null

  /* —— 差分渲染 —— */
  let lastHeat = -1
  const setHeat = (heat01: number): void => {
    const h = Math.round(clamp01(heat01) * 1000) / 1000
    if (h === lastHeat) return
    lastHeat = h
    heatMark.style.transform = `translateX(${h * 100}%)`
  }

  let kMode = ''
  let kVip = ''
  let kBalance = -1
  let kCheck: boolean | null = null
  let kMuted: boolean | null = null
  let kTab = ''
  let kStage = ''
  let kKilnState = ''
  let kPity = ''
  let kReveal = ''
  let kEquipTarget = ''
  let kCraft = ''
  let kCodex = ''
  let kModal = ''
  let kPoster = ''
  let kNotice: string | null = null
  let inspectId: string | null = null
  let kInspectTarget: string | null = null

  const ownedMapOf = (s: VeniceUiState): Map<string, OwnedItem> => new Map(s.snapshot.owned.map((it) => [it.catalogId, it]))

  const activePull = (s: VeniceUiState): ForgePull | null => s.pulls[Math.min(Math.max(0, s.activePullIdx), s.pulls.length - 1)] ?? null

  const equipLabel = (b: HTMLButtonElement, equipped: boolean): void => {
    const span = b.querySelector('span')
    if (span) span.textContent = equipped ? '卸下佩戴' : '佩戴出游'
    b.setAttribute('aria-label', equipped ? '卸下佩戴' : '佩戴出游')
  }

  const render = (s: VeniceUiState): void => {
    cur = s
    if (s.mode !== kMode) {
      kMode = s.mode
      root.dataset.mode = s.mode
      if (typeof document !== 'undefined') {
        if (s.mode === 'workshop') document.body.dataset.veniceWorkshop = '1'
        else delete document.body.dataset.veniceWorkshop
      }
      if (s.mode !== 'workshop' && blowHeld) blowRelease()
    }
    if (s.mode === 'hidden') return

    if (s.mode === 'workshop') {
      if (s.snapshot.vipName !== kVip) {
        kVip = s.snapshot.vipName
        idVip.textContent = s.snapshot.vipName
      }
      if (s.snapshot.balance !== kBalance) {
        kBalance = s.snapshot.balance
        balanceNum.textContent = String(s.snapshot.balance)
      }
      if (s.canCheckIn !== kCheck) {
        kCheck = s.canCheckIn
        checkBtn.dataset.pulse = s.canCheckIn ? '1' : ''
        checkBtn.disabled = !s.canCheckIn
      }
      if (s.muted !== kMuted) {
        kMuted = s.muted
        muteBtn.innerHTML = icon(s.muted ? 'soundOff' : 'soundOn')
        muteBtn.setAttribute('aria-pressed', s.muted ? 'true' : 'false')
        muteBtn.setAttribute('aria-label', s.muted ? '取消静音' : '静音')
      }
      if (s.tab !== kTab) {
        kTab = s.tab
        consoleBox.dataset.tab = s.tab
        TAB_DEFS.forEach((t, i) => tabBtns[i]!.setAttribute('aria-selected', t.id === s.tab ? 'true' : 'false'))
      }

      /* 火窑 */
      if (s.forgeStage !== kStage) {
        kStage = s.forgeStage
        forgePane.dataset.stage = s.forgeStage
        if (s.forgeStage !== 'blowing' && blowHeld) blowRelease()
      }
      const kilnState = `${s.selectedKiln}|${s.snapshot.freeAvailable}|${s.snapshot.balance}`
      if (kilnState !== kKilnState) {
        kKilnState = kilnState
        VENICE_KILNS.forEach((k, i) => {
          const b = kilnBtns[i]!
          const freeUsed = k.dailyFree === true && !s.snapshot.freeAvailable
          b.dataset.hot = k.dailyFree === true && s.snapshot.freeAvailable ? '1' : ''
          b.dataset.used = freeUsed ? '1' : ''
          b.dataset.poor = k.cost > s.snapshot.balance ? '1' : ''
          const costEl = b.querySelector<HTMLElement>('.vz-kiln__cost')!
          costEl.textContent = freeUsed ? '今日已试吹' : KILN_LABEL[k.id].cost
        })
        blowKiln.textContent = KILN_LABEL[s.selectedKiln].name
      }
      const pityKey = `${s.snapshot.pitySsr}|${s.snapshot.pityUr}|${s.night >= NIGHT_THRESHOLD}`
      if (pityKey !== kPity) {
        kPity = pityKey
        pityText.textContent = `SSR 保底 ${s.snapshot.pitySsr}/${PITY_SSR} · UR 星穹 ${s.snapshot.pityUr}/${PITY_UR}`
        pity.dataset.night = s.night >= NIGHT_THRESHOLD ? '1' : ''
      }
      if (s.forgeStage === 'blowing') setHeat(s.heat01)

      const pull = activePull(s)
      const revealKey = `${s.pulls.map((p) => `${p.item.uid}:${p.item.count}:${p.artifact.rarity}`).join(',')}|${s.activePullIdx}|${s.lastGradeLabel ?? ''}`
      if (revealKey !== kReveal) {
        kReveal = revealKey
        if (pull) {
          revealSeal.textContent = pull.artifact.rarity
          revealSeal.dataset.r = RARITY_CLASS[pull.artifact.rarity] ?? 'r'
          revealName.textContent = pull.artifact.name
          revealItal.textContent = pull.artifact.ital
          revealSerial.textContent = pull.item.serial + (pull.duplicate ? ` ×${pull.item.count}` : '')
          revealGrade.textContent = s.lastGradeLabel ?? ''
        }
        const multi = s.pulls.length > 1
        pullCells.dataset.on = multi ? '1' : ''
        pullCellBtns.forEach((b, i) => {
          const p = s.pulls[i]
          b.style.display = multi && p ? '' : 'none'
          if (!p) return
          b.dataset.r = RARITY_CLASS[p.artifact.rarity] ?? 'r'
          b.setAttribute('aria-pressed', i === s.activePullIdx ? 'true' : 'false')
          b.querySelector('b')!.textContent = p.artifact.rarity
          b.querySelector('span')!.textContent = p.artifact.name
        })
      }
      const equipTargetKey = `${pull?.artifact.id ?? ''}|${s.snapshot.equippedId}`
      if (equipTargetKey !== kEquipTarget) {
        kEquipTarget = equipTargetKey
        equipLabel(actEquip, pull !== null && s.snapshot.equippedId === pull.artifact.id)
      }

      /* 大师定制：若当前检视藏品未拥有但背包已有藏品，自动回落到第一件已拥有藏品防误报“尚无藏品” */
      const owned = ownedMapOf(s)
      inspectId = s.inspectCatalogId ?? pull?.artifact.id ?? null
      let craftItem = inspectId ? owned.get(inspectId) ?? null : null
      if (!craftItem && s.snapshot.owned.length > 0) {
        craftItem = s.snapshot.owned[0]!
        inspectId = craftItem.catalogId
      }
      if (inspectId !== kInspectTarget) {
        kInspectTarget = inspectId
        pendingCrest = craftItem?.crest ?? 'none'
        inscribeInput.value = craftItem?.inscription ?? ''
      }
      const craftKey = `${inspectId ?? ''}|${craftItem?.finish ?? ''}|${craftItem?.crest ?? ''}|${craftItem?.inscription ?? ''}|${s.snapshot.equippedId}`
      if (craftKey !== kCraft) {
        kCraft = craftKey
        craftPane.dataset.empty = craftItem ? '' : '1'
        VENICE_FINISHES.forEach((f, i) => {
          const b = finishBtns[i]!
          const on = craftItem?.finish === f.id
          b.setAttribute('aria-pressed', on ? 'true' : 'false')
          b.querySelector<HTMLElement>('.vz-finish__cost')!.textContent = f.cost > 0 && !on ? `${f.cost}券` : ''
        })
        if (craftItem && pendingCrest !== craftItem.crest && inscribeInput.value === (craftItem.inscription ?? '')) {
          pendingCrest = craftItem.crest
        }
        equipLabel(craftEquip, craftItem !== null && s.snapshot.equippedId === inspectId)
        syncCrestButtons()
      }

      /* 狂欢集鉴 */
      const codexKey = `${s.snapshot.owned.map((it) => `${it.catalogId}:${it.count}`).join(',')}|${s.inspectCatalogId ?? ''}`
      if (codexKey !== kCodex) {
        kCodex = codexKey
        codexCells.forEach((c) => {
          const it = owned.get(c.artifact.id)
          c.root.dataset.locked = it ? '' : '1'
          c.root.dataset.inspect = s.inspectCatalogId === c.artifact.id ? '1' : ''
          c.root.dataset.trans = it && it.count >= 4 && c.artifact.rarity !== 'UR' ? '1' : ''
          c.count.textContent = it ? `×${it.count}` : ''
        })
      }
    }

    /* 弹签 */
    const modalKey = s.modal?.kind ?? ''
    if (modalKey !== kModal) {
      kModal = modalKey
      scrim.dataset.on = s.modal ? '1' : ''
      bankModal.style.display = s.modal?.kind === 'bank' ? '' : 'none'
      posterModal.style.display = s.modal?.kind === 'poster' ? '' : 'none'
    }
    if (s.modal?.kind === 'poster') {
      posterResult = s.modal.result
      if (s.modal.result.dataUrl !== kPoster) {
        kPoster = s.modal.result.dataUrl
        posterImg.src = s.modal.result.dataUrl
      }
    } else {
      posterResult = null
    }

    /* 短提示 */
    if (s.notice !== kNotice) {
      kNotice = s.notice
      if (s.notice) {
        notice.textContent = s.notice
        notice.dataset.on = ''
        void notice.offsetWidth
        notice.dataset.on = '1'
      } else {
        notice.dataset.on = ''
      }
    }
  }

  actEquip.addEventListener('click', () => {
    if (!cur) return
    const pull = activePull(cur)
    if (!pull) return
    callbacks.onEquip(cur.snapshot.equippedId === pull.artifact.id ? null : pull.artifact.id)
  })
  craftEquip.addEventListener('click', () => {
    if (!inspectId) return
    callbacks.onEquip(cur?.snapshot.equippedId === inspectId ? null : inspectId)
  })

  syncCrestButtons()

  return {
    render,
    setHeat,
    dispose() {
      if (typeof document !== 'undefined') delete document.body.dataset.veniceWorkshop
      drag.removeEventListener('pointerdown', onDragDown)
      drag.removeEventListener('pointermove', onDragMove)
      drag.removeEventListener('pointerup', onDragUp)
      drag.removeEventListener('pointercancel', onDragUp)
      root.remove()
      if (ownStyle) style?.remove()
      cur = null
    },
  }
}