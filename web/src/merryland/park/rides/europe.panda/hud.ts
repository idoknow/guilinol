/**
 * 熊猫城堡（europe.panda）珐琅灯牌极简 HUD：乘坐共鸣小匾 + 星钥韵律尺、门前升舱票根、
 * 结算皇家典藏画报工作台。只读 merryland-ui.css 的 --mld-* 令牌，线性 SVG 图标，
 * 全部单屏无滚动；Node（无 document）环境安全退化为空实现。
 */
import type { PandaFortune, PandaRunReceipt, PandaVaultSnapshot } from './gameplay.ts'
import { formatShareCopy, PANDA_ECONOMY, PANDA_FRAMES } from './gameplay.ts'
import type { PandaFrameId, PandaPostcardResult } from './postcard.ts'
import { renderPandaPostcard } from './postcard.ts'
import { claimKeys } from '../../../keys.ts'

// ── 视图与回调 ─────────────────────────────────────────────────────────────

export interface PandaRideHudView {
  readonly actTitle: string
  readonly vip: boolean
  readonly score: number
  readonly combo: number
  /** 极光充能 0..1。 */
  readonly fever: number
  readonly feverActive: boolean
  /** 星钥韵律尺：progress 0（远）..1（入窗），aimX -1..1；null 时整尺隐去。 */
  readonly rhythm: { readonly progress: number; readonly aimX: number; readonly focused: boolean } | null
  /** 命中瞬态反馈：seq 变化即重播 180ms 淡出。 */
  readonly hit?: { readonly label: string; readonly seq: number } | null
}

export interface PandaLobbyView {
  readonly balance: number
  readonly blessed: boolean
  readonly vipOwned: boolean
  readonly vault: PandaVaultSnapshot
}

export interface PandaGalleryView {
  readonly receipt: PandaRunReceipt
  readonly vault: PandaVaultSnapshot
  readonly fortune?: PandaFortune | null
  readonly feverTriggered?: boolean
  readonly sourceCanvas: HTMLCanvasElement | null
}

export interface PandaHudCallbacks {
  onBuyVip(): void
  onToggleBlessing(on: boolean): void
  onCloseLobby(): void
  /** 扣券解锁 / 选中相框；成功返回 true，HUD 即刻重绘预览。 */
  onSelectFrame(frameId: PandaFrameId): boolean
  /** 预订下一班星耀场；扣券成功返回 true。 */
  onRebookVip(): boolean
  onCloseGallery(): void
}

export interface PandaHud {
  setRideHud(view: PandaRideHudView | null): void
  setLobbyCard(view: PandaLobbyView | null): void
  setGalleryModal(view: PandaGalleryView | null): void
  dispose(): void
}

// ── 线性 SVG 图标（24 网格 · 1.8px 圆头，同笑满天笔法） ─────────────────────

const ICON_PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  crown: 'M4 18h16M4 18l-1.2-9 5 3.2L12 5l4.2 7.2 5-3.2L20 18',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6.2 6.2l2.8 2.8M15 15l2.8 2.8M17.8 6.2L15 9M9 15l-2.8 2.8',
  gift: 'M4 10h16v10H4zM4 10V7h16v3M12 7v13M12 7c-2 0-4.5-1-4.5-3S10 2 12 7c2-5 4.5-5 4.5-3S14 7 12 7',
  download: 'M12 4v10m0 0l-4-4m4 4l4-4M5 19h14',
  key: 'M15.5 8.5a4 4 0 1 0-4 4M11.5 12.5L4 20m3-3l2.5 2.5M7 17l2 2',
} as const

function icon(name: keyof typeof ICON_PATHS, size = 15): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON_PATHS[name]}"/></svg>`
}

// ── 样式（只读 --mld-* 令牌） ──────────────────────────────────────────────

const STYLE_ID = 'mld-panda-style'

const CSS = `
.mld-panda-root { position: fixed; inset: 0; z-index: 160; pointer-events: none; font-family: var(--mld-font); }
.mld-panda-root [hidden] { display: none !important; }
.mld-panda-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: var(--mld-hit); padding: 0 14px; border: 0; border-radius: var(--mld-r-sm); font: 600 var(--mld-fs-sm)/1 var(--mld-font); letter-spacing: var(--mld-track-body); cursor: pointer; box-shadow: var(--mld-drop); transition: transform var(--mld-press-t) var(--mld-ease-press); pointer-events: auto; }
.mld-panda-btn:active { transform: scale(var(--mld-press)); }
.mld-panda-btn:disabled { opacity: 0.55; cursor: default; }
.mld-panda-btn.red { background: var(--mld-red); color: var(--mld-cream-hi); }
.mld-panda-btn.navy { background: var(--mld-plate); color: var(--mld-on-plate); }
.mld-panda-btn.brass { background: var(--mld-brass); color: var(--mld-navy-d); }
.mld-panda-x { display: inline-flex; align-items: center; justify-content: center; width: var(--mld-hit); height: var(--mld-hit); margin: -10px -10px -10px 0; border: 0; background: none; color: inherit; cursor: pointer; pointer-events: auto; }

/* 乘坐中 · 左上极紧凑珐琅小匾（192px） */
.mld-panda-plaque { position: absolute; left: 16px; top: 96px; width: 192px; box-sizing: border-box; padding: 8px 12px 9px; border-radius: var(--mld-r-sm); background: var(--mld-rivets), var(--mld-plate); box-shadow: var(--mld-rule), var(--mld-drop); color: var(--mld-on-plate); }
.mld-panda-plq-head { display: flex; align-items: center; gap: 6px; font: 700 var(--mld-fs-xs)/1.2 var(--mld-disp); letter-spacing: var(--mld-track); }
.mld-panda-vip { flex: none; padding: 1px 5px; border: 1px solid var(--mld-brass); border-radius: 3px; color: var(--mld-bulb); font: 700 10px/1.2 var(--mld-caps); letter-spacing: 0.08em; }
.mld-panda-plq-score { display: flex; align-items: baseline; gap: 8px; margin-top: 3px; font: 700 var(--mld-fs-lg)/1.1 var(--mld-num); font-variant-numeric: tabular-nums; }
.mld-panda-combo { color: var(--mld-bulb); font-size: var(--mld-fs-sm); }
.mld-panda-fever { margin-top: 6px; height: 4px; border-radius: 2px; background: var(--mld-fill-2); overflow: hidden; }
.mld-panda-fever i { display: block; height: 100%; width: 0; background: var(--mld-brass); transition: width var(--mld-fast) var(--mld-ease); }
.mld-panda-fever.on i { background: var(--mld-bulb); }
.mld-panda-feverlabel { margin-top: 3px; font: 700 10px/1.2 var(--mld-disp); letter-spacing: var(--mld-track); color: var(--mld-bulb); }

/* 星钥韵律尺（236×28，底栏上方） */
.mld-panda-ruler { position: absolute; left: 50%; bottom: 148px; transform: translateX(-50%); width: 236px; height: 28px; border-radius: 6px; background: var(--mld-plate); box-shadow: inset 0 0 0 1.5px var(--mld-cream), var(--mld-drop); opacity: 1; transition: opacity var(--mld-fast) var(--mld-ease); }
.mld-panda-ruler.off { opacity: 0; }
.mld-panda-ruler .tick-a { stroke: var(--mld-teal); }
.mld-panda-ruler .tick-b { stroke: var(--mld-brass); }
.mld-panda-ruler .ring { stroke: var(--mld-red); }
.mld-panda-ruler.locked .ring { stroke: var(--mld-bulb); }
.mld-panda-ruler .marker { fill: var(--mld-bulb); }
.mld-panda-ruler .slider { fill: var(--mld-cream); }
.mld-panda-lock { position: absolute; right: 2px; top: -17px; font: 700 10px/1.2 var(--mld-disp); letter-spacing: var(--mld-track); color: var(--mld-bulb); }
.mld-panda-flash { position: absolute; left: 50%; top: -24px; transform: translateX(-50%); font: 700 var(--mld-fs-sm)/1.2 var(--mld-disp); letter-spacing: var(--mld-track); color: var(--mld-bulb); opacity: 0; white-space: nowrap; }
.mld-panda-flash.on { animation: mld-panda-flash 480ms var(--mld-ease) forwards; }
@keyframes mld-panda-flash { 0% { opacity: 1; } 62% { opacity: 1; } 100% { opacity: 0; } }

/* 门前迎宾 · 瓷白升舱票根（单屏） */
.mld-panda-lobby { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
.mld-panda-ticket { pointer-events: auto; width: min(400px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: hidden; box-sizing: border-box; padding: 16px 18px 14px; border-radius: var(--mld-r-paper); background: var(--mld-rivets), var(--mld-cream); color: var(--mld-navy); box-shadow: inset 0 0 0 3px var(--mld-cream), inset 0 0 0 4.5px var(--mld-navy), var(--mld-shadow-lift); -webkit-mask: var(--mld-notch); mask: var(--mld-notch); }
.mld-panda-t-head { display: flex; align-items: center; justify-content: space-between; font: 700 var(--mld-fs-md)/1.3 var(--mld-disp); letter-spacing: var(--mld-track); }
.mld-panda-owned { margin-top: 10px; padding: 10px 12px; border: 1.5px solid var(--mld-brass); border-radius: var(--mld-r-sm); color: var(--mld-navy); background: var(--mld-fill); font: 700 var(--mld-fs-sm)/1.5 var(--mld-disp); letter-spacing: var(--mld-track-body); }
.mld-panda-main { width: 100%; margin-top: 12px; font-size: var(--mld-fs-md); }
.mld-panda-lack { margin-top: 6px; font: 500 var(--mld-fs-xs)/1.5 var(--mld-font); color: var(--mld-red-d); }
.mld-panda-perks { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 6px; }
.mld-panda-perks li { display: flex; align-items: center; gap: 8px; font: 500 var(--mld-fs-sm)/1.4 var(--mld-font); }
.mld-panda-perks svg { flex: none; color: var(--mld-teal); }
.mld-panda-bless { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 9px 10px; border: 1.5px solid var(--mld-cream-line-strong); border-radius: var(--mld-r-sm); cursor: pointer; font: 600 var(--mld-fs-sm)/1.35 var(--mld-font); }
.mld-panda-bless input { width: 18px; height: 18px; accent-color: var(--mld-red); flex: none; }
.mld-panda-bless small { display: block; font: 400 var(--mld-fs-xs)/1.4 var(--mld-font); color: var(--mld-navy-soft); }
.mld-panda-assets { margin-top: 12px; padding-top: 9px; border-top: 1.5px solid var(--mld-cream-line); font: 600 var(--mld-fs-xs)/1.5 var(--mld-font); font-variant-numeric: tabular-nums; color: var(--mld-navy-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* 结算 · 皇家典藏画报工作台（单屏左右分栏） */
.mld-panda-gallery { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--mld-scrim); pointer-events: auto; }
.mld-panda-workbench { display: flex; width: min(980px, calc(100vw - 24px)); height: min(700px, calc(100vh - 24px)); border-radius: var(--mld-r-paper); overflow: hidden; background: var(--mld-cream); color: var(--mld-navy); box-shadow: inset 0 0 0 3px var(--mld-cream), inset 0 0 0 4.5px var(--mld-navy), var(--mld-shadow-lift); }
.mld-panda-tabs { display: none; }
.mld-panda-pane.preview { flex: 0 0 46%; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 14px; box-sizing: border-box; background: var(--mld-cream-3); border-right: 1.5px solid var(--mld-cream-line); }
.mld-panda-pane.preview img { flex: 1; min-height: 0; width: 100%; object-fit: contain; }
.mld-panda-frames { display: flex; gap: 6px; }
.mld-panda-frame { flex: 1; min-width: 0; min-height: var(--mld-hit); padding: 4px 2px; border: 1.5px solid var(--mld-cream-line-strong); border-radius: var(--mld-r-xs); background: var(--mld-cream); color: var(--mld-navy); cursor: pointer; pointer-events: auto; font: 600 var(--mld-fs-xs)/1.3 var(--mld-font); }
.mld-panda-frame small { display: block; font: 400 10px/1.3 var(--mld-font); color: var(--mld-navy-soft); }
.mld-panda-frame.on { border-color: var(--mld-red); box-shadow: inset 0 0 0 1px var(--mld-red); }
.mld-panda-frame.on small { color: var(--mld-red-d); }
.mld-panda-pane.stats { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; box-sizing: border-box; overflow: hidden; }
.mld-panda-grade-row { display: flex; align-items: center; gap: 12px; }
.mld-panda-grade { flex: none; width: 56px; height: 56px; display: inline-flex; align-items: center; justify-content: center; border: 2.2px solid var(--mld-red); border-radius: 50%; color: var(--mld-red); font: 700 var(--mld-fs-lg)/1 var(--mld-num); transform: rotate(-8deg); }
.mld-panda-nums { flex: 1; min-width: 0; font-variant-numeric: tabular-nums; }
.mld-panda-nums b { display: block; font: 700 var(--mld-fs-xl)/1.1 var(--mld-num); }
.mld-panda-nums small { font: 500 var(--mld-fs-xs)/1.4 var(--mld-font); color: var(--mld-navy-soft); }
.mld-panda-rebate { flex: none; padding: 4px 9px; border-radius: var(--mld-r-xs); background: var(--mld-brass); color: var(--mld-navy-d); font: 700 var(--mld-fs-sm)/1.2 var(--mld-num); }
.mld-panda-relic { padding: 10px 12px; border: 1.5px solid var(--mld-cream-line-strong); border-radius: var(--mld-r-sm); background: var(--mld-cream-hi); }
.mld-panda-relic-head { display: flex; align-items: center; gap: 8px; font: 700 var(--mld-fs-md)/1.3 var(--mld-disp); }
.mld-panda-rarity { padding: 1px 6px; border: 1.2px solid var(--mld-brass); border-radius: 3px; color: var(--mld-navy); font: 700 var(--mld-fs-xs)/1.3 var(--mld-num); }
.mld-panda-new { padding: 1px 6px; border-radius: 3px; background: var(--mld-red); color: var(--mld-cream-hi); font: 700 10px/1.4 var(--mld-caps); letter-spacing: 0.08em; }
.mld-panda-relic p { margin: 5px 0 0; font: 400 var(--mld-fs-sm)/1.5 var(--mld-font); color: var(--mld-navy-soft); }
.mld-panda-collect { margin-top: 6px; font: 600 var(--mld-fs-xs)/1.4 var(--mld-font); font-variant-numeric: tabular-nums; color: var(--mld-teal); }
.mld-panda-pity { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.mld-panda-pity i { display: inline-block; width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid var(--mld-brass); background: transparent; }
.mld-panda-pity i.on { background: var(--mld-brass); box-shadow: inset 0 0 0 2px var(--mld-cream-hi); }
.mld-panda-pity span { margin-left: 4px; font: 600 var(--mld-fs-xs)/1 var(--mld-font); color: var(--mld-navy-soft); }
.mld-panda-meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.mld-panda-meta-cell { padding: 8px 10px; border: 1.5px solid var(--mld-cream-line-strong); border-radius: var(--mld-r-xs); background: var(--mld-cream-3); }
.mld-panda-meta-cell small { display: block; font: 500 11px/1.3 var(--mld-font); color: var(--mld-navy-soft); }
.mld-panda-meta-cell b { display: block; margin-top: 2px; font: 700 var(--mld-fs-sm)/1.3 var(--mld-num); font-variant-numeric: tabular-nums; color: var(--mld-navy); }
.mld-panda-fortune { padding: 9px 12px; border: 1.5px dashed var(--mld-cream-line-strong); border-radius: var(--mld-r-xs); background: var(--mld-cream-hi); font: 500 var(--mld-fs-sm)/1.5 var(--mld-font); color: var(--mld-navy); }
.mld-panda-actions { margin-top: auto; display: grid; gap: 8px; }
.mld-panda-copy { display: flex; gap: 6px; }
.mld-panda-copy .mld-panda-btn { flex: 1; padding: 0 6px; font-size: var(--mld-fs-xs); }
.mld-panda-row { display: flex; gap: 8px; }
.mld-panda-row .brass { flex: 1; }
.mld-panda-toast { position: absolute; left: 50%; bottom: 200px; transform: translateX(-50%); padding: 9px 16px; border-radius: var(--mld-r-sm); background: var(--mld-rivets), var(--mld-plate); color: var(--mld-on-plate); box-shadow: var(--mld-rule), var(--mld-drop); font: 600 var(--mld-fs-sm)/1.4 var(--mld-font); letter-spacing: var(--mld-track-body); opacity: 0; transition: opacity var(--mld-fast) var(--mld-ease); white-space: nowrap; }
.mld-panda-toast.on { opacity: 1; }

/* 窄屏：Tab 切页，坚决无纵向滚动 */
@media (max-width: 719px) {
  .mld-panda-workbench { flex-direction: column; }
  .mld-panda-tabs { display: flex; flex: none; gap: 0; border-bottom: 1.5px solid var(--mld-cream-line); }
  .mld-panda-tabs button { flex: 1; min-height: var(--mld-hit); border: 0; background: none; font: 700 var(--mld-fs-sm)/1 var(--mld-disp); letter-spacing: var(--mld-track); color: var(--mld-navy-soft); cursor: pointer; pointer-events: auto; }
  .mld-panda-tabs button.on { color: var(--mld-red); box-shadow: inset 0 -2.5px 0 var(--mld-red); }
  .mld-panda-pane.preview { flex: 1; min-height: 0; border-right: 0; }
  .mld-panda-pane.stats { flex: 1; min-height: 0; }
  .mld-panda-workbench[data-tab="preview"] .mld-panda-pane.stats { display: none; }
  .mld-panda-workbench[data-tab="stats"] .mld-panda-pane.preview { display: none; }
  .mld-panda-plaque { top: 84px; }
}
`

// ── 实现 ───────────────────────────────────────────────────────────────────

const FRAME_SHORT: Readonly<Record<string, string>> = {
  classic: '瓷白珐琅',
  'royal-gold': '帝王鎏金',
  'guilin-jade': '烟雨竹韵',
  'aurora-crown': '极光星穹',
}

export function createPandaHud(callbacks: PandaHudCallbacks): PandaHud {
  if (typeof document === 'undefined') {
    return { setRideHud() {}, setLobbyCard() {}, setGalleryModal() {}, dispose() {} }
  }

  const mount = document.querySelector('.mld-ui') ?? document.body
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
  }

  const root = document.createElement('div')
  root.className = 'mld-panda-root'
  mount.appendChild(root)

  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
  }

  // 乘坐中 · 珐琅小匾
  const plaque = document.createElement('div')
  plaque.className = 'mld-panda-plaque'
  plaque.hidden = true
  plaque.innerHTML =
    `<div class="mld-panda-plq-head"><span data-f="act"></span><span class="mld-panda-vip" data-f="vip">VIP</span></div>` +
    `<div class="mld-panda-plq-score"><span data-f="score">0</span><span class="mld-panda-combo" data-f="combo"></span></div>` +
    `<div class="mld-panda-fever" data-f="fever"><i data-f="feverbar"></i></div>` +
    `<div class="mld-panda-feverlabel" data-f="feverlabel" hidden>极光绽放</div>`
  root.appendChild(plaque)
  const pq = (name: string) => plaque.querySelector(`[data-f="${name}"]`) as HTMLElement

  // 星钥韵律尺
  const ruler = document.createElement('div')
  ruler.className = 'mld-panda-ruler off'
  ruler.hidden = true
  let ticks = ''
  for (let i = 1; i <= 4; i++) {
    for (const side of [-1, 1]) {
      const x = 118 + side * i * 24
      ticks += `<line class="${i % 2 === 1 ? 'tick-a' : 'tick-b'}" x1="${x}" y1="11" x2="${x}" y2="21" stroke-width="1.8" stroke-linecap="round" opacity="${1 - i * 0.14}"/>`
    }
  }
  ruler.innerHTML =
    `<svg viewBox="0 0 236 28" width="236" height="28" aria-hidden="true">${ticks}` +
    `<circle class="ring" cx="118" cy="16" r="8" fill="none" stroke-width="1.8"/>` +
    `<path class="marker" data-f="marker" d="M0 -5L4 0L0 5L-4 0Z" transform="translate(22,16)"/>` +
    `<path class="slider" data-f="slider" d="M0 -3L3 0L0 3L-3 0Z" transform="translate(118,5)"/></svg>` +
    `<span class="mld-panda-lock" data-f="lock" hidden>神韵锁定</span>` +
    `<span class="mld-panda-flash" data-f="flash"></span>`
  root.appendChild(ruler)
  const rq = (name: string) => ruler.querySelector(`[data-f="${name}"]`) as unknown as HTMLElement
  let lastHitSeq = -1

  // 门前迎宾 · 升舱票根
  const lobby = document.createElement('div')
  lobby.className = 'mld-panda-lobby'
  lobby.hidden = true
  lobby.innerHTML =
    `<div class="mld-panda-ticket" role="dialog" aria-label="皇家礼遇升舱票根">` +
    `<div class="mld-panda-t-head"><span>皇家礼遇 · 升舱票根</span><button class="mld-panda-x" data-f="close" aria-label="关闭">${icon('close', 18)}</button></div>` +
    `<div class="mld-panda-owned" data-f="owned" hidden>金竹密匙已备好 · 请入队检票登廊</div>` +
    `<button class="mld-panda-btn red mld-panda-main" data-f="buy">${icon('crown')}<span data-f="buylabel"></span></button>` +
    `<div class="mld-panda-lack" data-f="lack" hidden></div>` +
    `<ul class="mld-panda-perks">` +
    `<li>${icon('spark')}全厅帝王鎏金极光变身</li>` +
    `<li>${icon('gift')}SSR 藏品爆率 ×3</li>` +
    `<li>${icon('download')}免费赠帝王鎏金画报框</li>` +
    `</ul>` +
    `<label class="mld-panda-bless" data-f="blessrow"><input type="checkbox" data-f="bless"><span>追加星运加护签 · ${PANDA_ECONOMY.BLESSING_COST} 奖券<small>结算多抽 1 枚藏品 + 保底 +1</small></span></label>` +
    `<div class="mld-panda-assets" data-f="assets"></div>` +
    `</div>`
  root.appendChild(lobby)
  const lq = (name: string) => lobby.querySelector(`[data-f="${name}"]`) as HTMLElement
  let lobbyOpen = false

  // 结算 · 画报工作台
  const gallery = document.createElement('div')
  gallery.className = 'mld-panda-gallery'
  gallery.hidden = true
  gallery.innerHTML =
    `<div class="mld-panda-workbench" data-tab="preview" role="dialog" aria-label="皇家典藏画报工作台">` +
    `<div class="mld-panda-tabs"><button data-tab-btn="preview" class="on">画报预览</button><button data-tab-btn="stats">藏品战绩</button></div>` +
    `<div class="mld-panda-pane preview"><img data-f="img" alt="熊猫城堡 1080×1440 纪念画报预览"><div class="mld-panda-frames" data-f="frames"></div></div>` +
    `<div class="mld-panda-pane stats">` +
    `<div class="mld-panda-grade-row"><span class="mld-panda-grade" data-f="grade"></span>` +
    `<span class="mld-panda-nums"><b data-f="score"></b><small data-f="combo"></small></span>` +
    `<span class="mld-panda-rebate" data-f="rebate"></span>` +
    `<button class="mld-panda-x" data-f="gclose" aria-label="关闭">${icon('close', 18)}</button></div>` +
    `<div class="mld-panda-relic"><div class="mld-panda-relic-head"><b data-f="rname"></b><span class="mld-panda-rarity" data-f="rrar"></span><span class="mld-panda-new" data-f="rnew" hidden>NEW</span></div>` +
    `<p data-f="rtitle"></p><div class="mld-panda-collect" data-f="collect"></div><div class="mld-panda-pity" data-f="pity"></div></div>` +
    `<div class="mld-panda-meta-grid">` +
    `<div class="mld-panda-meta-cell"><small>典藏编号</small><b data-f="mserial"></b></div>` +
    `<div class="mld-panda-meta-cell"><small>奇观场次</small><b data-f="mmode"></b></div>` +
    `<div class="mld-panda-meta-cell"><small>钱包余额</small><b data-f="mbal"></b></div></div>` +
    `<div class="mld-panda-fortune" data-f="fortune" hidden></div>` +
    `<div class="mld-panda-actions">` +
    `<button class="mld-panda-btn red" data-f="save">${icon('download')}保存 1080×1440 高清画报</button>` +
    `<div class="mld-panda-copy"><button class="mld-panda-btn navy" data-copy="xhs">小红书</button><button class="mld-panda-btn navy" data-copy="douyin">抖音</button><button class="mld-panda-btn navy" data-copy="moments">朋友圈</button></div>` +
    `<div class="mld-panda-row"><button class="mld-panda-btn brass" data-f="rebook">${icon('key')}备好 ${PANDA_ECONOMY.VIP_PASS_COST} 券 · 再开皇家星耀场</button><button class="mld-panda-btn navy" data-f="close2">关闭</button></div>` +
    `</div></div></div>`
  root.appendChild(gallery)
  const gq = (name: string) => gallery.querySelector(`[data-f="${name}"]`) as HTMLElement
  const workbench = gallery.querySelector('.mld-panda-workbench') as HTMLElement
  let galleryView: PandaGalleryView | null = null
  let galleryOpen = false
  let lastPostcard: PandaPostcardResult | null = null

  // toast
  const toast = document.createElement('div')
  toast.className = 'mld-panda-toast'
  root.appendChild(toast)
  const showToast = (msg: string) => {
    toast.textContent = msg
    toast.classList.add('on')
    later(() => toast.classList.remove('on'), 1800)
  }

  // ── 乘坐 HUD 更新 ──
  const setRideHud = (view: PandaRideHudView | null) => {
    plaque.hidden = view === null
    ruler.hidden = view === null
    if (!view) return
    pq('act').textContent = view.actTitle
    pq('vip').hidden = !view.vip
    pq('score').textContent = String(view.score)
    pq('combo').textContent = view.combo >= 2 ? `×${view.combo}` : ''
    pq('feverbar').style.width = `${Math.round(Math.max(0, Math.min(1, view.fever)) * 100)}%`
    pq('fever').classList.toggle('on', view.feverActive)
    pq('feverlabel').hidden = !view.feverActive

    if (view.rhythm) {
      const p = Math.max(0, Math.min(1, view.rhythm.progress))
      const mx = 118 - (1 - p) * 96
      rq('marker').setAttribute('transform', `translate(${mx.toFixed(1)},16)`)
      const ax = 118 + Math.max(-1, Math.min(1, view.rhythm.aimX)) * 100
      rq('slider').setAttribute('transform', `translate(${ax.toFixed(1)},5)`)
      ruler.classList.toggle('locked', view.rhythm.focused)
      rq('lock').hidden = !view.rhythm.focused
      ruler.classList.remove('off')
    } else {
      ruler.classList.add('off')
      rq('lock').hidden = true
    }

    if (view.hit && view.hit.seq !== lastHitSeq) {
      lastHitSeq = view.hit.seq
      const flash = rq('flash')
      flash.textContent = view.hit.label
      flash.classList.remove('on')
      void flash.offsetWidth
      flash.classList.add('on')
    }
  }

  // ── 升舱票根 ──
  const setLobbyCard = (view: PandaLobbyView | null) => {
    lobbyOpen = view !== null
    lobby.hidden = view === null
    if (!view) return
    const cost = PANDA_ECONOMY.VIP_PASS_COST
    const enough = view.balance >= cost
    lq('owned').hidden = !view.vipOwned
    const buy = lq('buy') as HTMLButtonElement
    buy.hidden = view.vipOwned
    buy.disabled = !enough
    lq('buylabel').textContent = `开启皇家星耀场 · ${cost} 奖券`
    const lack = lq('lack')
    lack.hidden = view.vipOwned || enough
    lack.textContent = `余 ${view.balance} 券 · 差 ${cost - view.balance} 券，可去叩竹门环或小游戏赢券`
    lq('blessrow').hidden = false
    ;(lq('bless') as HTMLInputElement).checked = view.blessed
    const v = view.vault
    lq('assets').textContent =
      `余 ${view.balance} 奖券 · 图鉴 ${v.collectionGot}/${v.collectionTotal} · 距 SSR 保底 ${v.nextSsrIn} 局 · 连签 ${v.streakDays} 天`
  }
  lq('close').addEventListener('click', () => callbacks.onCloseLobby())
  lq('buy').addEventListener('click', () => callbacks.onBuyVip())
  lq('bless').addEventListener('change', () => callbacks.onToggleBlessing((lq('bless') as HTMLInputElement).checked))

  // ── 画报工作台 ──
  const renderPreview = () => {
    if (!galleryView) return
    const frameId = galleryView.vault.selectedFrame as PandaFrameId
    lastPostcard = renderPandaPostcard(galleryView.sourceCanvas, {
      receipt: galleryView.receipt,
      fortune: galleryView.fortune ?? null,
      frameId,
      feverTriggered: galleryView.feverTriggered ?? false,
    })
    const img = gq('img') as HTMLImageElement
    if (lastPostcard) img.src = lastPostcard.dataUrl
    else img.removeAttribute('src')
  }

  const buildFrames = () => {
    if (!galleryView) return
    const box = gq('frames')
    box.textContent = ''
    const v = galleryView.vault
    for (const frame of PANDA_FRAMES) {
      const unlocked = v.unlockedFrames.includes(frame.id)
      const selected = v.selectedFrame === frame.id
      const btn = document.createElement('button')
      btn.className = `mld-panda-frame${selected ? ' on' : ''}`
      const b = document.createElement('b')
      b.textContent = FRAME_SHORT[frame.id] ?? frame.name
      const small = document.createElement('small')
      small.textContent = unlocked ? (selected ? '使用中' : '已解锁') : `${frame.cost} 券解锁`
      btn.appendChild(b)
      btn.appendChild(small)
      btn.addEventListener('click', () => {
        if (!galleryView) return
        if (galleryView.vault.selectedFrame === frame.id && unlocked) return
        if (!callbacks.onSelectFrame(frame.id as PandaFrameId)) {
          showToast(`奖券不足 · 解锁需 ${frame.cost} 券`)
          return
        }
        const cur = galleryView.vault
        galleryView = {
          ...galleryView,
          vault: {
            ...cur,
            selectedFrame: frame.id,
            unlockedFrames: cur.unlockedFrames.includes(frame.id) ? cur.unlockedFrames : [...cur.unlockedFrames, frame.id],
          },
        }
        buildFrames()
        renderPreview()
      })
      box.appendChild(btn)
    }
  }

  const setGalleryModal = (view: PandaGalleryView | null) => {
    galleryOpen = view !== null
    gallery.hidden = view === null
    galleryView = view
    if (!view) {
      lastPostcard = null
      ;(gq('img') as HTMLImageElement).removeAttribute('src')
      return
    }
    const r = view.receipt
    gq('grade').textContent = r.grade
    gq('score').textContent = `${r.score} 分`
    gq('combo').textContent = `最高连击 ${r.maxCombo} · 准确度 ${Math.round(r.accuracy * 100)}%`
    gq('rebate').textContent = `+${r.tickets} 券`
    const top = r.draws.find(d => d.relic.id === r.topRelic.id)
    gq('rname').textContent = r.topRelic.name
    gq('rrar').textContent = r.topRelic.rarity
    gq('rnew').hidden = !(top?.isNew ?? false)
    gq('rtitle').textContent = r.topRelic.title
    gq('collect').textContent = `图鉴 ${view.vault.collectionGot}/${view.vault.collectionTotal} · 距保底 SSR 还差 ${view.vault.nextSsrIn} 抽`
    const pityDone = Math.max(0, PANDA_ECONOMY.PITY_SSR - view.vault.nextSsrIn)
    const pityBox = gq('pity')
    pityBox.innerHTML =
      Array.from({ length: PANDA_ECONOMY.PITY_SSR }, (_, i) => `<i${i < pityDone ? ' class="on"' : ''}></i>`).join('') +
      `<span>SSR 保底 ${pityDone}/${PANDA_ECONOMY.PITY_SSR}</span>`
    gq('mserial').textContent = r.topSerial
    gq('mmode').textContent = r.vip ? '皇家星耀场' : (view.feverTriggered ? '极光盛典' : '星钥巡游')
    gq('mbal').textContent = `${r.balance} 奖券`
    const fortuneEl = gq('fortune')
    fortuneEl.hidden = !view.fortune
    if (view.fortune) fortuneEl.textContent = `${view.fortune.tier} · 「${view.fortune.verse}」`
    buildFrames()
    renderPreview()
  }

  const closeGallery = () => {
    setGalleryModal(null)
    callbacks.onCloseGallery()
  }
  gq('gclose').addEventListener('click', closeGallery)
  gq('close2').addEventListener('click', closeGallery)
  gallery.addEventListener('click', e => {
    if (e.target === gallery) closeGallery()
  })
  gq('save').addEventListener('click', () => lastPostcard?.download())
  gq('rebook').addEventListener('click', () => {
    const ok = callbacks.onRebookVip()
    showToast(ok ? '金竹密匙已备好 · 下一班星耀场为你保留' : '奖券不足 · 先去叩竹门环领赠券')
  })

  for (const btn of Array.from(gallery.querySelectorAll('[data-copy]')) as HTMLButtonElement[]) {
    const copyStyle = btn.dataset.copy as 'xhs' | 'douyin' | 'moments'
    const original = btn.textContent ?? ''
    btn.addEventListener('click', () => {
      if (!galleryView) return
      const text = formatShareCopy(galleryView.receipt, copyStyle)
      const done = () => {
        btn.textContent = '已复制文案'
        later(() => {
          btn.textContent = original
        }, 1200)
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(done, done)
      } else {
        done()
      }
    })
  }

  for (const btn of Array.from(gallery.querySelectorAll('[data-tab-btn]')) as HTMLButtonElement[]) {
    btn.addEventListener('click', () => {
      workbench.dataset.tab = btn.dataset.tabBtn
      for (const other of Array.from(gallery.querySelectorAll('[data-tab-btn]'))) {
        other.classList.toggle('on', other === btn)
      }
    })
  }

  const offKeys = claimKeys('europe.panda', {
    tier: 'panel',
    active: () => galleryOpen || lobbyOpen,
    close: () => {
      if (galleryOpen) closeGallery()
      else if (lobbyOpen) {
        setLobbyCard(null)
        callbacks.onCloseLobby()
      }
    },
  })

  return {
    setRideHud,
    setLobbyCard,
    setGalleryModal,
    dispose() {
      offKeys()
      for (const t of timers) clearTimeout(t)
      timers.clear()
      lastPostcard = null
      galleryView = null
      root.remove()
      style?.remove()
      style = null
    },
  }
}