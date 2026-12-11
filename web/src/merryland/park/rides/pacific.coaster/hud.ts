/**
 * 破浪过山车珐琅灯牌 HUD（L1 · DOM，样式一次性注入 #mld-coaster-style，dispose 彻底清除）。
 *
 * 三层互斥界面：
 * a) setRideView —— 乘坐中感官层（pointer-events:none，z-index 25）：边缘流动风线 + 高速暗角 + 破浪溅屏水珠 +
 *    底部深色圆角小条（第几圈 / 神秘单词字母点位（只示个数不示字母）/ 速度）；
 *    拼完词 showSummary 右上小结 1.8 s 自动收起；
 * b) openResult —— 结算拍立得大片弹层（不自动弹出；左照片右明细，保存 PNG / 复制战报 / 直达影像屋）；
 * c) openDrawer —— 破浪影像屋单屏 4-Tab 抽屉（改装 / 盲盒 / 图鉴 / 日志），零竖向滚动。
 *
 * 弹窗统一挂在 body 顶层 .mld-pc-modals（z-index 9999），整屏深蓝遮罩盖住原生顶栏 / 底栏 / 小地图。
 * 无新增动画循环：风线由宿主 setRideView 驱动重绘，水珠 / 闪白 / 开盒 / 流光全走 CSS keyframes。
 * 随机一律确定性 LCG（视觉抖动可复现），不用 全局随机数。
 * Node（typeof document === 'undefined'）返回空实现，全链路零异常。
 */
import type {CoasterRunResult, CoasterView} from './gameplay.ts'
import type {CoasterEconomy, GachaPrize} from './economy.ts'
import { claimKeys } from '../../../keys.ts'
import {
  ALBUM_FULL_REWARD,
  ALBUM_SLOTS,
  COASTER_FRAMES,
  COASTER_SKINS,
  COASTER_TITLES,
  GACHA_COST,
  GACHA_PITY,
  VERIFY_BONUS,
  VIP_PASS_COST,
} from './economy.ts'
import type {PostcardData} from './postcard.ts'
import {
  captureLiveFrame,
  copyShareCaption,
  downloadPostcard,
  renderAlbumThumb,
  renderPostcardCanvas,
} from './postcard.ts'

export interface ResultInfo {
  readonly night?: number
  /** 本趟实发游乐币（含图鉴点亮）。 */
  readonly tickets?: number
  readonly newlyLit?: readonly number[]
  readonly doubleRainbow?: boolean
  readonly goldenWave?: boolean
  /** 破浪快门瞬间预先抓取的 3D 实时帧（缺省时现抓主画布）。 */
  readonly liveFrame?: HTMLCanvasElement | null
}

export interface CoasterHudOptions {
  readonly economy: CoasterEconomy
  /** 实时游乐币余额（宿主传 () => link.balance()）。 */
  readonly balance: () => number
  /** ?verify 模式：余额不足时给「领测试币 +30」。 */
  readonly isVerify?: boolean
  /** 穿戴涂装后宿主同步 3D 列车 / 特效。 */
  readonly onSkinChange?: (id: string) => void
  /** VIP 票激活后宿主同步开局参数。 */
  readonly onVipChange?: (armed: boolean) => void
  /** 消费游乐币时播音效。 */
  readonly onCoinSpend?: () => void
  /** 盲盒揭晓时播音效。 */
  readonly onGachaReveal?: (rare: boolean) => void
  /** 图鉴 / 涂装 / 签到变化时同步照片亭动态墙。 */
  readonly onEcoChange?: () => void
}

export interface CoasterHud {
  /** 宿主每帧传 run.read()；null = 不在乘坐，收起感官层。 */
  setRideView(v: CoasterView | null): void
  /** 破浪点触发：镜头边缘水珠；big = 更大一团。 */
  splash(big?: boolean): void
  /** 拼词后小结（右上「单词 WAVE」+ 奖励），1.8 s 后自动收起；同时作为日志页的最近一趟。 */
  showSummary(result: CoasterRunResult, tickets: number): void
  openResult(result: CoasterRunResult, info?: ResultInfo): void
  closeResult(): void
  openDrawer(tab?: number): void
  closeDrawer(): void
  isModalOpen(): boolean
  dispose(): void
}

const STYLE_ID = 'mld-coaster-style'

// ── 极简矢量图标（24 网格，描边 1.7 圆头圆角，同 brand/icons.ts 笔法） ──
const ico = (body: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON = {
  coin: ico(
    '<circle cx="12" cy="12" r="8.2"/><path d="M12 7.8v8.4M9.2 9.6c0-1 1.2-1.8 2.8-1.8s2.8.8 2.8 1.8-1.2 1.7-2.8 2.1-2.8 1.1-2.8 2.1 1.2 1.8 2.8 1.8 2.8-.8 2.8-1.8"/>',
  ),
  close: ico('<path d="M6 6l12 12M18 6 6 18"/>'),
  save: ico('<path d="M12 4v10M8 10.5l4 4 4-4M4.5 19.5h15"/>'),
  copy: ico('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5h-9a2 2 0 0 0-2 2v9"/>'),
  wave: ico(
    '<path d="M3 9c2.2-2.4 4.3-2.4 6.5 0s4.3 2.4 6.5 0 3-1.8 5 0M3 15c2.2-2.4 4.3-2.4 6.5 0s4.3 2.4 6.5 0 3-1.8 5 0"/>',
  ),
  camera: ico('<path d="M3.5 8.5h3.8L9 6h6l1.7 2.5h3.8v11h-17zM8.7 13.8a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0-6.6 0"/>'),
  skin: ico('<path d="M8 4.5 4 7l1.8 3.4L8 9.5V19h8V9.5l2.2.9L20 7l-4-2.5a4 4 0 0 1-8 0z"/>'),
  frame: ico('<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="7.5" y="7.5" width="9" height="9" rx="1"/>'),
  box: ico('<path d="M4 9.5 12 5l8 4.5v9L12 23l-8-4.5zM4 9.5 12 14l8-4.5M12 14v9M8 7.2l8 4.5"/>'),
  book: ico('<path d="M5 4.5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H5zM19 4.5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>'),
  crown: ico('<path d="M4 17.5h16M4.5 16 3.5 7.5l4.6 3.4L12 5l3.9 5.9 4.6-3.4L19.5 16z"/>'),
  bolt: ico('<path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12z"/>'),
  lock: ico('<rect x="6" y="10.5" width="12" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  left: ico('<path d="M14.5 5.5 8 12l6.5 6.5"/>'),
  right: ico('<path d="M9.5 5.5 16 12l-6.5 6.5"/>'),
  check: ico('<path d="M5 12.5 10 17.5 19 7"/>'),
  moon: ico('<path d="M14.5 4.5a8 8 0 1 0 5 13.5A8.6 8.6 0 0 1 14.5 4.5z"/>'),
} as const

const ALBUM_HINT: readonly string[] = [
  '白天冲一趟',
  '拼对神秘单词',
  '夜里冲一趟',
  '一次拼对单词',
  '两次内拼对',
  '付费涂装或 SSS',
]
const SKIN_TAG: Readonly<Record<string, string>> = {
  coral: '碧海白沫',
  volcano: '熔岩星火',
  biolum: '荧光蓝泪',
  dragon: '七彩巨浪',
}
const TITLE_MEDAL: Readonly<Record<string, {color: string; glyph: string}>> = {
  'wave-king': {
    color: '#f0d060',
    glyph: '<path d="M8.5 11.5h7M8.8 10.6 8.3 7.4l2 1.4 1.7-2.4 1.7 2.4 2-1.4-.5 3.2z"/>',
  },
  'sea-god': {color: '#e86a5a', glyph: '<path d="M8.5 9.5c1.2-1.2 2.3-1.2 3.5 0s2.3 1.2 3.5 0"/>'},
  'zero-g': {color: '#3fb8aa', glyph: '<path d="M12.6 6.2 9.8 9.8h2l-.6 3 2.8-3.6h-2z"/>'},
  'night-chaser': {color: '#7ef7ff', glyph: '<path d="M13 6.4a3.6 3.6 0 1 0 2.4 6A4 4 0 0 1 13 6.4z"/>'},
}

/** 涂装缩略卡：流线车头 + 鲨鳍犁头 + 破浪尾焰 + 能量流光（双色涂装）。 */
function skinThumbSVG(id: string, c0: string, c1: string): string {
  const gid = `mld-pc-sk-${id}`
  const extra =
    id === 'dragon'
      ? '<path d="M96 16 L102 8 L106 16Z" fill="#f0d060"/><circle cx="34" cy="24" r="1.6" fill="#ffe6a0"/><circle cx="52" cy="21" r="1.6" fill="#ffe6a0"/><circle cx="70" cy="20" r="1.6" fill="#ffe6a0"/>'
      : id === 'biolum'
        ? '<circle cx="36" cy="44" r="1.8" fill="#7ef7ff"/><circle cx="58" cy="47" r="1.4" fill="#24f0e8"/><circle cx="84" cy="44" r="1.8" fill="#7ef7ff"/>'
        : ''
  return `<svg viewBox="0 0 120 54" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></linearGradient></defs>
    <path d="M4 30 Q14 20 28 26 Q18 31 26 38 Q12 39 4 30Z" fill="${c1}" opacity="0.7"/>
    <path d="M10 22 Q20 16 30 22" stroke="${c0}" stroke-width="2" fill="none" opacity="0.6" stroke-linecap="round"/>
    <path d="M8 42 Q18 46 30 42" stroke="${c1}" stroke-width="2" fill="none" opacity="0.5" stroke-linecap="round"/>
    <path d="M2 48 Q14 42 26 48 T50 48 T74 48 T98 48 T118 48" stroke="#7ef7ff" stroke-width="2" fill="none" opacity="0.5" stroke-linecap="round"/>
    <path d="M28 34 Q30 20 46 18 L82 16 Q102 16 112 30 Q104 38 88 38 L40 38 Q30 38 28 34Z" fill="url(#${gid})"/>
    <path d="M82 16 L90 7 L97 16Z" fill="${c0}"/>
    <path d="M112 30 L119 36 L104 38Z" fill="${c1}"/>
    <path d="M84 20 Q96 20 104 28 L88 28Z" fill="#101934" opacity="0.85"/>
    <path d="M34 30 L78 26" stroke="#ffe6a0" stroke-width="2" opacity="0.9" stroke-linecap="round"/>
    <circle cx="110" cy="32" r="2.4" fill="#ffe6a0"/>
    ${extra}
  </svg>`
}

/** 相框缩略卡：微缩拍立得，一眼看清每款相纸工艺。 */
function frameThumbSVG(id: string): string {
  const sea = `<defs><linearGradient id="mld-pc-fp-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fc0d8"/><stop offset="1" stop-color="#175a7c"/></linearGradient></defs>
    <rect x="16" y="7" width="88" height="28" rx="2" fill="url(#mld-pc-fp-${id})"/>
    <path d="M16 28 Q30 22 44 28 T72 28 T104 28" stroke="rgba(255,255,255,0.7)" stroke-width="1.6" fill="none"/>
    <circle cx="92" cy="13" r="4" fill="#ffd98a"/>`
  if (id === 'sunset') {
    return `<svg viewBox="0 0 120 54" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${sea}
      <rect x="8" y="3" width="104" height="48" rx="4" fill="none" stroke="#231a16" stroke-width="8"/>
      <g fill="#0d0a08"><rect x="9" y="8" width="5" height="6" rx="1"/><rect x="9" y="20" width="5" height="6" rx="1"/><rect x="9" y="32" width="5" height="6" rx="1"/><rect x="106" y="8" width="5" height="6" rx="1"/><rect x="106" y="20" width="5" height="6" rx="1"/><rect x="106" y="32" width="5" height="6" rx="1"/></g>
      <rect x="16" y="39" width="30" height="7" rx="2" fill="#ff7a3c"/>
      <path d="M52 42h44" stroke="rgba(247,237,213,0.5)" stroke-width="2" stroke-linecap="round"/>
    </svg>`
  }
  if (id === 'nightsea') {
    return `<svg viewBox="0 0 120 54" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${sea}
      <rect x="8" y="3" width="104" height="48" rx="4" fill="none" stroke="#0e2238" stroke-width="8"/>
      <g fill="#7ef7ff"><circle cx="12" cy="10" r="1.4"/><circle cx="108" cy="14" r="1.2"/><circle cx="14" cy="40" r="1.4"/><circle cx="106" cy="42" r="1.4"/><circle cx="60" cy="46" r="1.2"/><circle cx="34" cy="45" r="1"/><circle cx="86" cy="46" r="1"/></g>
      <g fill="#24f0e8"><circle cx="110" cy="28" r="1.2"/><circle cx="10" cy="24" r="1.2"/><circle cx="48" cy="47" r="1"/></g>
      <path d="M20 41 Q34 37 48 41 T76 41 T100 41" stroke="rgba(126,247,255,0.6)" stroke-width="1.4" fill="none"/>
    </svg>`
  }
  if (id === 'goldssr') {
    return `<svg viewBox="0 0 120 54" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${sea}
      <rect x="8" y="3" width="104" height="48" rx="4" fill="none" stroke="#141d38" stroke-width="8"/>
      <rect x="6" y="2" width="108" height="50" rx="5" fill="none" stroke="#cfa14a" stroke-width="2.4"/>
      <rect x="10" y="5" width="100" height="44" rx="3" fill="none" stroke="#f0d060" stroke-width="1"/>
      <g fill="#f0d060"><circle cx="9" cy="5" r="2.2"/><circle cx="111" cy="5" r="2.2"/><circle cx="9" cy="49" r="2.2"/><circle cx="111" cy="49" r="2.2"/></g>
      <rect x="70" y="39" width="30" height="7" rx="2" fill="none" stroke="#f0d060" stroke-width="1.2"/>
    </svg>`
  }
  return `<svg viewBox="0 0 120 54" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${sea}
    <rect x="8" y="3" width="104" height="48" rx="5" fill="none" stroke="#f7edd5" stroke-width="8"/>
    <circle cx="8" cy="27" r="4" fill="#1c2b55"/><circle cx="112" cy="27" r="4" fill="#1c2b55"/>
    <path d="M18 39h84" stroke="rgba(28,43,85,0.5)" stroke-width="1.4" stroke-dasharray="4 3"/>
    <path d="M20 45h36" stroke="rgba(28,43,85,0.6)" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M84 45h16" stroke="#cf3a2b" stroke-width="2.4" stroke-linecap="round"/>
  </svg>`
}

/** 海神珍珠宝箱：深蓝船木 + 黄铜包边 + 珍珠贝壳锁扣 + 暖金辐射星芒。 */
const CHEST_SVG = `<svg viewBox="0 0 116 116" aria-hidden="true">
  <defs>
    <radialGradient id="mld-pc-chest-glow" cx="0.5" cy="0.45" r="0.6"><stop offset="0" stop-color="#ffe6a0" stop-opacity="0.5"/><stop offset="1" stop-color="#ffe6a0" stop-opacity="0"/></radialGradient>
    <linearGradient id="mld-pc-chest-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a3f74"/><stop offset="1" stop-color="#14203f"/></linearGradient>
    <linearGradient id="mld-pc-chest-brass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0d060"/><stop offset="0.6" stop-color="#cfa14a"/><stop offset="1" stop-color="#8a6a2a"/></linearGradient>
    <radialGradient id="mld-pc-chest-pearl" cx="0.38" cy="0.32" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="0.6" stop-color="#ffe6a0"/><stop offset="1" stop-color="#cfa14a"/></radialGradient>
  </defs>
  <circle cx="58" cy="54" r="52" fill="url(#mld-pc-chest-glow)"/>
  <g stroke="#f0d060" stroke-width="2" stroke-linecap="round" opacity="0.4">
    <path d="M58 6v10M58 96v10M10 54h10M96 54h10M24 20l7 7M85 81l7 7M92 20l-7 7M31 81l-7 7"/>
  </g>
  <path d="M22 52 Q22 28 58 28 Q94 28 94 52Z" fill="url(#mld-pc-chest-wood)" stroke="url(#mld-pc-chest-brass)" stroke-width="2.6"/>
  <rect x="22" y="52" width="72" height="38" rx="6" fill="url(#mld-pc-chest-wood)" stroke="url(#mld-pc-chest-brass)" stroke-width="2.6"/>
  <path d="M30 40 Q58 32 86 40" stroke="rgba(247,237,213,0.2)" stroke-width="1.6" fill="none"/>
  <path d="M26 62h64M26 74h64" stroke="rgba(247,237,213,0.12)" stroke-width="1.4"/>
  <rect x="36" y="30" width="7" height="60" fill="url(#mld-pc-chest-brass)" opacity="0.9"/>
  <rect x="73" y="30" width="7" height="60" fill="url(#mld-pc-chest-brass)" opacity="0.9"/>
  <circle cx="58" cy="58" r="12" fill="rgba(255,230,160,0.35)"/>
  <path d="M48 60 Q48 48 58 48 Q68 48 68 60 Q63 64 58 64 Q53 64 48 60Z" fill="#f7edd5" stroke="#cfa14a" stroke-width="1.6"/>
  <path d="M52 51 54 60M58 49v14M64 51 62 60" stroke="#cfa14a" stroke-width="1" opacity="0.7"/>
  <circle cx="58" cy="57" r="4.6" fill="url(#mld-pc-chest-pearl)"/>
  <rect x="26" y="90" width="10" height="5" rx="2" fill="#cfa14a"/>
  <rect x="80" y="90" width="10" height="5" rx="2" fill="#cfa14a"/>
  <g stroke="#ffe6a0" stroke-width="1.6" stroke-linecap="round" opacity="0.9">
    <path d="M20 34v8M16 38h8M96 30v8M92 34h8M100 66v6M97 69h6"/>
  </g>
</svg>`

const CSS = `
.mld-pc-root { position: fixed; inset: 0; z-index: 25; pointer-events: none; font-family: var(--mld-font, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif); color: var(--mld-cream, #f7edd5); -webkit-font-smoothing: antialiased; -webkit-tap-highlight-color: transparent; }
.mld-pc-modals { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; font-family: var(--mld-font, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif); color: var(--mld-cream, #f7edd5); -webkit-font-smoothing: antialiased; -webkit-tap-highlight-color: transparent; }
.mld-pc-root [hidden], .mld-pc-modals [hidden] { display: none !important; }
.mld-pc-root svg, .mld-pc-modals svg { display: block; width: 100%; height: 100%; }
.mld-pc-root button, .mld-pc-modals button { font-family: inherit; cursor: pointer; border: 0; margin: 0; }
/* ── a) 乘坐感官层 ── */
.mld-pc-ride { position: absolute; inset: 0; pointer-events: none; }
.mld-pc-wind { position: absolute; inset: 0; width: 100%; height: 100%; }
.mld-pc-drops { position: absolute; inset: 0; overflow: hidden; }
.mld-pc-drop { position: absolute; border-radius: 48% 52% 50% 50% / 56% 56% 44% 44%; background: radial-gradient(circle at 30% 24%, rgba(255,255,255,0.96) 0%, rgba(255,255,255,0.22) 16%, rgba(185,244,255,0.04) 48%, rgba(160,235,255,0.16) 80%, rgba(255,255,255,0.82) 95%, transparent 100%); box-shadow: inset 1px 1.5px 2px rgba(255,255,255,0.9), 0 0 6px rgba(170,242,255,0.38); animation: mld-pc-drop 2.8s cubic-bezier(0.45, 0, 0.7, 1) forwards; }
@keyframes mld-pc-drop { 0% { opacity: 0; transform: translateY(0) scale(0.6); } 7% { opacity: 1; transform: translateY(2px) scale(1); } 82% { opacity: 0.85; } 100% { opacity: 0; transform: translateY(var(--fall, 90px)) scale(0.94); } }
.mld-pc-bar { position: absolute; left: 50%; bottom: calc(98px + env(safe-area-inset-bottom)); transform: translateX(-50%); display: flex; align-items: center; gap: 12px; padding: 8px 14px; border-radius: var(--ui-r-md, 12px); background: var(--ui-surface-float, rgba(18,20,24,0.62)); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.1); color: var(--ui-text, #fff); font: 600 13px/1 var(--ui-sans, var(--mld-font)); white-space: nowrap; }
.mld-ui[data-touch="1"] .mld-pc-bar { bottom: calc(var(--mld-touch-bottom, 154px) + 12px); }
.mld-pc-lap, .mld-pc-kmh, .mld-pc-hint { color: var(--ui-text-2, rgba(255,255,255,0.74)); }
.mld-pc-dots { display: flex; gap: 8px; }
.mld-pc-dots > span { display: flex; gap: 3px; }
.mld-pc-dot { width: 7px; height: 7px; border-radius: 50%; box-shadow: inset 0 0 0 1.2px rgba(255,255,255,0.42); }
.mld-pc-dot[data-s="live"] { background: #fff; box-shadow: 0 0 6px rgba(255, 230, 160, 0.9); }
.mld-pc-dot[data-s="got"] { background: #f2b23a; box-shadow: none; }
.mld-pc-dot[data-s="missed"] { box-shadow: inset 0 0 0 1.2px rgba(255,255,255,0.16); }
.mld-pc-seal b, .mld-pc-kmh b { display: inline-block; font: 700 15px/1 var(--ui-num, var(--mld-num)); font-variant-numeric: tabular-nums; color: var(--ui-text, #fff); }
.mld-pc-kmh { min-width: 64px; text-align: right; }
.mld-pc-hint { display: none; }
.mld-pc-bar[data-hint="1"] .mld-pc-hint { display: inline; }
.mld-pc-seal { display: inline-flex; align-items: center; gap: 7px; color: var(--ui-text-2, rgba(255,255,255,0.74)); }
.mld-pc-sw { letter-spacing: 0.08em; }
.mld-pc-sw[data-ok="1"] { color: #f2b23a; }
.mld-pc-sw[data-ok="0"] { color: var(--ui-text-2, rgba(255,255,255,0.74)); }
.mld-pc-seal[data-pop="1"] .mld-pc-dots { animation: mld-pc-pop 0.32s cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes mld-pc-pop { 40% { transform: scale(1.3); color: #f2b23a; } }
/* 右上小地图 + 返程签下方（桌面图 154 px → 230，触屏 112 px → 188），不压它们。 */
.mld-pc-summary { position: absolute; right: calc(14px + env(safe-area-inset-right)); top: calc(230px + env(safe-area-inset-top)); display: flex; align-items: center; gap: 12px; padding: 9px 14px; border-radius: var(--ui-r-md, 12px); background: var(--ui-surface-float, rgba(18,20,24,0.62)); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.1); color: var(--ui-text, #fff); font: 600 14px/1 var(--ui-sans, var(--mld-font)); white-space: nowrap; animation: mld-pc-sum 1.8s ease-out forwards; }
.mld-pc-summary b { font: 700 16px/1 var(--ui-num, var(--mld-num)); font-variant-numeric: tabular-nums; }
.mld-pc-summary .mld-pc-gain { display: inline-flex; align-items: center; gap: 4px; color: var(--ui-money-gain, #5ed36a); }
.mld-pc-summary .mld-pc-gain svg { width: 15px; height: 15px; }
.mld-ui[data-touch="1"] .mld-pc-summary { top: calc(188px + env(safe-area-inset-top)); }
@keyframes mld-pc-sum { 0% { opacity: 0; transform: translateY(-4px); } 10%, 80% { opacity: 1; transform: none; } 100% { opacity: 0; } }
/* ── 弹层通用（body 顶层，整屏遮罩盖住原生 UI） ── */
.mld-pc-scrim { position: fixed; inset: 0; background: rgba(7, 12, 26, 0.92); pointer-events: auto; display: flex; align-items: center; justify-content: center; padding: 16px; }
.mld-pc-board { position: relative; border-radius: var(--mld-r, 10px); background-color: #142144; background-image: radial-gradient(circle at 14px 14px, rgba(207,161,74,0.45) 2.2px, transparent 2.6px), radial-gradient(circle at calc(100% - 14px) 14px, rgba(207,161,74,0.45) 2.2px, transparent 2.6px), radial-gradient(circle at 14px calc(100% - 14px), rgba(207,161,74,0.45) 2.2px, transparent 2.6px), radial-gradient(circle at calc(100% - 14px) calc(100% - 14px), rgba(207,161,74,0.45) 2.2px, transparent 2.6px); box-shadow: inset 0 0 0 3px #142144, inset 0 0 0 4.5px #f7edd5, 0 4px 0 #0b1329, 0 18px 40px rgba(4,8,18,0.68); color: #f7edd5; animation: mld-pc-rise var(--mld-slow, 0.32s) var(--mld-ease, cubic-bezier(0.2,0.8,0.2,1)) both; }
@keyframes mld-pc-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
.mld-pc-x { position: absolute; top: 12px; right: 12px; width: 32px; height: 32px; padding: 7px; border-radius: 8px; background: transparent; color: var(--mld-on-plate-2, rgba(247,237,213,0.78)); z-index: 2; }
.mld-pc-x:hover { color: var(--mld-cream, #f7edd5); background: var(--mld-fill, rgba(247,237,213,0.08)); }
html[data-input-mode="touch"] .mld-pc-x { width: 42px; height: 42px; padding: 10px; }
.mld-pc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 38px; padding: 0 16px; border-radius: 8px; font: 700 14px/1 var(--mld-font); letter-spacing: 0.04em; color: var(--mld-cream, #f7edd5); background: var(--mld-plate-hi, #273a6e); box-shadow: inset 0 0 0 1.5px var(--mld-line-strong, rgba(247,237,213,0.34)), 0 2px 0 var(--mld-navy-d, #101934); transition: transform var(--mld-press-t, 90ms) var(--mld-ease-press, cubic-bezier(0.3,0,0.5,1)); }
.mld-pc-btn svg { width: 16px; height: 16px; }
.mld-pc-btn:active { transform: scale(var(--mld-press, 0.97)); }
.mld-pc-btn[data-primary="1"] { background: var(--mld-red, #cf3a2b); box-shadow: inset 0 0 0 1.5px var(--mld-red-hi, #dc4a3a), 0 2px 0 var(--mld-red-d, #962619); }
.mld-pc-btn[disabled] { opacity: 0.5; cursor: default; }
html[data-input-mode="touch"] .mld-pc-btn { height: 42px; }
/* ── b) 结算大片弹层：左拍立得 + 右侧齐高三段 ── */
.mld-pc-result { width: min(880px, 100%); max-height: calc(100dvh - 32px); display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 20px; padding: 22px; overflow: hidden; align-items: stretch; }
.mld-pc-photo { display: flex; align-items: center; justify-content: center; min-height: 0; }
.mld-pc-photo canvas { width: auto; height: auto; max-width: 100%; max-height: min(510px, calc(100dvh - 80px)); display: block; transform: rotate(-1.5deg); border-radius: 4px; box-shadow: 0 10px 26px rgba(8, 12, 26, 0.5); }
.mld-pc-sum { display: flex; flex-direction: column; justify-content: space-between; gap: 12px; min-width: 0; }
.mld-pc-sum-top { display: flex; flex-direction: column; align-items: flex-start; gap: 9px; }
.mld-pc-sum-score { font: 800 52px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-bulb, #ffe6a0); font-variant-numeric: tabular-nums; }
.mld-pc-sum-score small { font: 600 15px/1 var(--mld-font); color: rgba(247,237,213,0.76); margin-left: 6px; }
.mld-pc-coins { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 8px; background: linear-gradient(90deg, rgba(207,161,74,0.3), rgba(240,208,96,0.14)); box-shadow: inset 0 0 0 1px rgba(240,208,96,0.5); font: 800 18px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-bulb, #ffe6a0); font-variant-numeric: tabular-nums; }
.mld-pc-coins svg { width: 16px; height: 16px; color: var(--mld-brass, #cfa14a); }
.mld-pc-mid { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.mld-pc-meter { display: grid; grid-template-columns: 98px minmax(0, 1fr) auto; align-items: center; gap: 8px; font: 600 12px/1.2 var(--mld-font); color: rgba(247,237,213,0.84); }
.mld-pc-meter > span:first-child { white-space: nowrap; }
.mld-pc-meter-track { display: block; height: 7px; border-radius: 4px; background: rgba(247,237,213,0.12); overflow: hidden; }
.mld-pc-meter-fill { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #cfa14a, #ffe6a0); }
.mld-pc-meter[data-teal="1"] .mld-pc-meter-fill { background: linear-gradient(90deg, #1e8b80, #7ef7ff); }
.mld-pc-meter b { font: 800 13px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-cream, #f7edd5); font-variant-numeric: tabular-nums; white-space: nowrap; }
.mld-pc-peak { display: flex; gap: 16px; font: 600 13px/1.3 var(--mld-font); color: rgba(247,237,213,0.76); }
.mld-pc-peak b { font: 800 15px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-pc-gap { padding: 7px 10px; border-radius: 8px; background: var(--mld-red-wash, rgba(207,58,43,0.16)); box-shadow: inset 0 0 0 1px rgba(207,58,43,0.4); font: 600 13px/1.4 var(--mld-font); color: var(--mld-red-lt, #f08a74); }
.mld-pc-gap[data-top="1"] { background: rgba(240,208,96,0.14); box-shadow: inset 0 0 0 1px rgba(240,208,96,0.5); color: var(--mld-bulb, #ffe6a0); }
.mld-pc-sum-line { display: flex; align-items: center; gap: 8px; font: 600 13px/1.4 var(--mld-font); color: rgba(247,237,213,0.76); }
.mld-pc-sum-line svg { width: 16px; height: 16px; color: var(--mld-brass, #cfa14a); flex: none; }
.mld-pc-actions { display: flex; flex-direction: column; gap: 8px; }
.mld-pc-actions-main { width: 100%; height: 44px; font-size: 15px; }
.mld-pc-actions-row { display: flex; gap: 8px; }
.mld-pc-actions-row .mld-pc-btn { flex: 1; min-width: 0; }
@media (max-width: 720px) {
  .mld-pc-result { grid-template-columns: 1fr; gap: 12px; padding: 16px; }
  .mld-pc-photo canvas { max-height: 34dvh; width: auto; max-width: 100%; }
  .mld-pc-sum { gap: 9px; }
  .mld-pc-sum-score { font-size: 34px; }
  .mld-pc-coins { font-size: 15px; padding: 5px 10px; }
  .mld-pc-mid { gap: 5px; }
  .mld-pc-actions-main { height: 42px; }
}
/* ── c) 影像屋单屏抽屉 ── */
.mld-pc-shop { width: min(780px, 100%); height: auto; max-height: calc(100dvh - 40px); display: flex; flex-direction: column; padding: 16px 18px 14px; overflow: hidden; }
.mld-pc-shop-head { display: flex; align-items: center; gap: 10px; padding-right: 40px; flex: none; }
.mld-pc-shop-title { font: 700 18px/1 var(--mld-disp, "Hiragino Sans GB", "PingFang SC", sans-serif); letter-spacing: var(--mld-track, 0.1em); white-space: nowrap; }
.mld-pc-bal { display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08)); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); font: 800 15px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-bulb, #ffe6a0); font-variant-numeric: tabular-nums; }
.mld-pc-bal svg { width: 15px; height: 15px; color: var(--mld-brass, #cfa14a); }
.mld-pc-tabs { display: flex; gap: 4px; margin-left: auto; }
.mld-pc-tab { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 11px; border-radius: 8px; background: transparent; font: 700 13px/1 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); box-shadow: inset 0 0 0 1px transparent; }
.mld-pc-tab svg { width: 15px; height: 15px; }
.mld-pc-tab[data-on="1"] { color: var(--mld-navy, #1c2b55); background: var(--mld-cream, #f7edd5); }
html[data-input-mode="touch"] .mld-pc-tab { height: 42px; }
.mld-pc-shop-body { margin-top: 12px; min-height: 0; }
.mld-pc-page { display: none; flex-direction: column; gap: 9px; min-height: 0; }
.mld-pc-page[data-on="1"] { display: flex; }
.mld-pc-sec { font: 600 11px/1 var(--mld-font); letter-spacing: var(--mld-track-caps, 0.3em); color: rgba(247,237,213,0.76); flex: none; }
.mld-pc-vip { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08)); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); flex: none; }
.mld-pc-vip > svg { width: 20px; height: 20px; color: var(--mld-bulb, #ffe6a0); flex: none; }
.mld-pc-vip-text { min-width: 0; flex: 1; }
.mld-pc-vip-name { font: 700 14px/1.3 var(--mld-font); }
.mld-pc-vip-sub { font: 500 11px/1.4 var(--mld-font); color: rgba(247,237,213,0.76); }
.mld-pc-vip .mld-pc-btn { height: 32px; flex: none; }
html[data-input-mode="touch"] .mld-pc-vip .mld-pc-btn { height: 42px; }
.mld-pc-row4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; flex: none; }
.mld-pc-item { display: flex; flex-direction: column; gap: 5px; padding: 8px; border-radius: 8px; background: #1d2d59; box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.18)); min-width: 0; }
.mld-pc-item[data-on="1"] { box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-pc-thumb { height: 54px; border-radius: 6px; overflow: hidden; flex: none; background: rgba(16,25,52,0.5); }
.mld-pc-item-name { font: 600 12px/1.3 var(--mld-font); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mld-pc-item-tag { font: 500 11px/1 var(--mld-font); letter-spacing: 0.08em; color: rgba(247,237,213,0.76); }
.mld-pc-item .mld-pc-btn { height: 28px; padding: 0 6px; font-size: 12px; }
html[data-input-mode="touch"] .mld-pc-item .mld-pc-btn { height: 42px; }
.mld-pc-gacha { display: flex; flex-direction: column; align-items: center; gap: 9px; padding: 4px 0 2px; }
.mld-pc-pity { display: flex; gap: 7px; align-items: center; font: 600 12px/1 var(--mld-font); color: rgba(247,237,213,0.76); }
.mld-pc-pity i { width: 12px; height: 12px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--mld-line-strong, rgba(247,237,213,0.34)); }
.mld-pc-pity i[data-on="1"] { background: var(--mld-brass, #cfa14a); box-shadow: none; }
.mld-pc-chest { width: 116px; height: 116px; }
.mld-pc-pool { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
.mld-pc-pool span { display: inline-flex; align-items: center; gap: 4px; padding: 4px 9px; border-radius: 999px; background: var(--mld-fill, rgba(247,237,213,0.08)); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); font: 600 11px/1 var(--mld-font); color: rgba(247,237,213,0.76); }
.mld-pc-pool svg { width: 12px; height: 12px; color: var(--mld-brass, #cfa14a); }
.mld-pc-prize { min-height: 40px; display: flex; align-items: center; justify-content: center; padding: 6px 16px; border-radius: 8px; font: 700 15px/1.4 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); text-align: center; }
.mld-pc-prize[data-pop="1"] { animation: mld-pc-pop 0.4s var(--mld-ease, cubic-bezier(0.2,0.8,0.2,1)); }
.mld-pc-prize[data-rare="1"] { color: var(--mld-bulb, #ffe6a0); background: var(--mld-fill-2, rgba(247,237,213,0.14)); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
@keyframes mld-pc-pop { 0% { transform: scale(0.7); opacity: 0; } 60% { transform: scale(1.08); opacity: 1; } 100% { transform: scale(1); } }
.mld-pc-titles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; flex: none; }
.mld-pc-title-card { position: relative; align-items: center; text-align: center; overflow: hidden; }
.mld-pc-medal { width: 34px; height: 34px; color: var(--medal, #cfa14a); flex: none; }
.mld-pc-title-card .mld-pc-item-name { max-width: 100%; }
.mld-pc-title-card[data-owned="1"] { box-shadow: inset 0 0 0 1.5px var(--medal, #cfa14a); }
.mld-pc-title-card[data-owned="1"]::after { content: ''; position: absolute; inset: 0; border-radius: 8px; background: linear-gradient(115deg, transparent 32%, rgba(255,230,160,0.16) 50%, transparent 68%); background-size: 220% 100%; animation: mld-pc-sheen 2.8s linear infinite; pointer-events: none; }
@keyframes mld-pc-sheen { 0% { background-position: 130% 0; } 100% { background-position: -130% 0; } }
.mld-pc-album { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.mld-pc-slot { position: relative; aspect-ratio: 4 / 3; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 6px; border-radius: 8px; background: #1d2d59; box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.18)); color: rgba(247,237,213,0.82); font: 600 12px/1.4 var(--mld-font); text-align: center; overflow: hidden; }
.mld-pc-slot svg { width: 20px; height: 20px; }
.mld-pc-slot[data-lit="1"] { padding: 0; box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); cursor: pointer; }
.mld-pc-slot canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.mld-pc-slot-tag { position: absolute; left: 0; right: 0; bottom: 0; display: flex; align-items: flex-end; justify-content: space-between; gap: 6px; padding: 16px 8px 6px; background: linear-gradient(180deg, rgba(16,25,52,0), rgba(16,25,52,0.88)); font: 600 12px/1.2 var(--mld-font); color: var(--mld-cream, #f7edd5); text-align: left; }
.mld-pc-slot-tag b { font: 800 13px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-pc-album-foot { flex: none; display: flex; align-items: center; gap: 8px; font: 600 13px/1 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.82)); }
.mld-pc-album-foot b { color: var(--mld-bulb, #ffe6a0); font-family: var(--mld-num, Rockwell, Georgia, serif); }
.mld-pc-sign { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; flex: none; }
.mld-pc-day { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 9px 3px; border-radius: 8px; background: #1d2d59; box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.18)); font: 600 11px/1.25 var(--mld-font); color: rgba(247,237,213,0.82); text-align: center; }
.mld-pc-day[data-done="1"] { color: #5fd0c4; box-shadow: inset 0 0 0 1.5px var(--mld-teal, #1e8b80); }
.mld-pc-day[data-today="1"] { color: var(--mld-red-lt, #f08a74); box-shadow: inset 0 0 0 1.5px var(--mld-red, #cf3a2b); }
.mld-pc-day[data-big="1"] { color: var(--mld-bulb, #ffe6a0); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-pc-day b { font: 800 13px/1 var(--mld-num, Rockwell, Georgia, serif); }
.mld-pc-day-mark { display: inline-flex; align-items: center; gap: 2px; font: 700 11px/1 var(--mld-font); }
.mld-pc-day-mark svg { width: 11px; height: 11px; }
.mld-pc-log { display: flex; flex-direction: column; gap: 6px; }
.mld-pc-log-rows { display: flex; flex-direction: column; gap: 3px; }
.mld-pc-log-row { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; align-items: center; gap: 8px; height: 34px; padding: 0 8px; border-radius: 6px; font: 600 13px/1 var(--mld-font); color: rgba(247,237,213,0.76); flex: none; }
.mld-pc-log-row[data-me="1"] { background: rgba(240,208,96,0.14); box-shadow: inset 0 0 0 1px rgba(240,208,96,0.45); color: var(--mld-bulb, #ffe6a0); }
.mld-pc-log-row b { font: 800 14px/1 var(--mld-num, Rockwell, Georgia, serif); font-variant-numeric: tabular-nums; }
.mld-pc-rank-badge { width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font: 800 12px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-navy, #1c2b55); background: rgba(247,237,213,0.2); }
.mld-pc-rank-badge[data-medal="gold"] { background: linear-gradient(135deg, #f0d060, #cfa14a); }
.mld-pc-rank-badge[data-medal="silver"] { background: linear-gradient(135deg, #e8eef4, #9aa4b4); }
.mld-pc-rank-badge[data-medal="bronze"] { background: linear-gradient(135deg, #d89a6a, #a05c2a); }
.mld-pc-best { flex: none; font: 600 13px/1 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-pc-best b { color: var(--mld-bulb, #ffe6a0); font-family: var(--mld-num, Rockwell, Georgia, serif); }
.mld-pc-need { flex: none; display: flex; align-items: center; gap: 10px; margin-top: 10px; padding: 8px 12px; border-radius: 8px; background: var(--mld-red-wash, rgba(207,58,43,0.16)); box-shadow: inset 0 0 0 1px rgba(207,58,43,0.4); font: 600 13px/1.4 var(--mld-font); color: var(--mld-red-lt, #f08a74); }
.mld-pc-need .mld-pc-btn { height: 30px; flex: none; margin-left: auto; }
html[data-input-mode="touch"] .mld-pc-need .mld-pc-btn { height: 42px; }
.mld-pc-lightbox { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 18px; max-height: calc(100dvh - 32px); }
.mld-pc-lightbox canvas { max-width: min(640px, 86vw); max-height: 64dvh; width: auto; height: auto; border-radius: 6px; box-shadow: 0 12px 32px rgba(8,12,26,0.55); }
.mld-pc-lb-name { font: 700 15px/1 var(--mld-font); letter-spacing: 0.08em; color: var(--mld-cream, #f7edd5); }
@media (max-height: 620px) {
  .mld-pc-shop { padding: 12px 14px 10px; }
  .mld-pc-page { gap: 6px; }
  .mld-pc-thumb { height: 44px; }
  .mld-pc-chest { width: 84px; height: 84px; }
  .mld-pc-vip { padding: 6px 10px; }
  .mld-pc-log-row { height: 28px; }
}
@media (max-width: 640px) {
  .mld-pc-scrim { padding: 10px; }
  .mld-pc-shop-head { flex-wrap: wrap; row-gap: 8px; }
  .mld-pc-shop-title { font-size: 15px; }
  .mld-pc-tabs { width: 100%; margin-left: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .mld-pc-tab { justify-content: center; padding: 0 4px; font-size: 12px; }
  .mld-pc-tab svg { display: none; }
  .mld-pc-row4, .mld-pc-titles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .mld-pc-shop { padding: 12px 12px 10px; }
  .mld-pc-page { gap: 7px; }
  .mld-pc-vip { padding: 7px 9px; gap: 7px; }
  .mld-pc-vip-name { font-size: 12px; white-space: nowrap; }
  .mld-pc-vip-sub { font-size: 10px; }
  .mld-pc-vip .mld-pc-btn { padding: 0 10px; font-size: 12px; }
  .mld-pc-thumb { height: 36px; }
  .mld-pc-item { padding: 6px 7px; gap: 3px; }
  .mld-pc-item-name { font-size: 12px; }
  .mld-pc-item-tag { font-size: 10px; white-space: nowrap; }
  .mld-pc-item .mld-pc-btn { height: 28px; font-size: 12px; }
  .mld-pc-slot { aspect-ratio: 3 / 2; }
  .mld-pc-day { font-size: 10px; padding: 5px 1px; }
  .mld-pc-day b { font-size: 11px; }
}
`

// ── 小工具 ─────────────────────────────────────────────────────────────

function lcg(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const put = (el: Element, s: string): void => {
  if (el.textContent !== s) el.textContent = s
}
const attr = (el: Element, k: string, v: string): void => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v)
}
const todayStr = (): string => {
  const t = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`
}
const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function createCoasterHud(opts: CoasterHudOptions): CoasterHud {
  if (typeof document === 'undefined') {
    return {
      setRideView() {},
      splash() {},
      showSummary() {},
      openResult() {},
      closeResult() {},
      openDrawer() {},
      closeDrawer() {},
      isModalOpen: () => false,
      dispose() {},
    }
  }
  const eco = opts.economy
  let dead = false
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (html) n.innerHTML = html
    return n
  }
  // 感官层挂在 .mld-ui（或 body），z-index 25；弹窗独立挂 body 顶层 z-index 9999
  const root = el('div', 'mld-pc-root')
  const host = document.querySelector<HTMLElement>('.mld-ui')
  if (host) host.append(root)
  else document.body.append(root)
  const modals = el('div', 'mld-pc-modals')
  document.body.append(modals)

  // ── a) 乘坐感官层 ──
  const ride = el('div', 'mld-pc-ride')
  ride.hidden = true
  const wind = el('canvas', 'mld-pc-wind')
  const windG = wind.getContext('2d')
  const drops = el('div', 'mld-pc-drops')
  const bar = el('div', 'mld-pc-bar')
  bar.innerHTML = `
    <span class="mld-pc-lap" data-r="lap">第 1 圈</span>
    <span class="mld-pc-seal" data-r="seal">单词 <span class="mld-pc-dots" data-r="wdots"></span></span>
    <span class="mld-pc-hint">记住亮起的字母</span>
    <span class="mld-pc-kmh"><b data-r="speed">0</b> km/h</span>`
  ride.append(wind, drops, bar)
  root.append(ride)
  const q = <T extends Element = HTMLElement>(sel: string): T => bar.querySelector<T>(sel)!
  const lapEl = q('[data-r="lap"]')
  const sealEl = q('[data-r="seal"]')
  const wdots = q('[data-r="wdots"]')
  const speedEl = q('[data-r="speed"]')
  let dots: HTMLElement[] = []

  // 风线：预生成边缘气流参数，宿主每帧按速度重绘（无自建循环）
  const windRnd = lcg(0xf10)
  const streaks = Array.from({length: 46}, () => ({
    t: windRnd(),
    side: Math.floor(windRnd() * 4),
    off: windRnd(),
    len: 0.5 + windRnd(),
    a: 0.3 + windRnd() * 0.7,
  }))
  let windKey = ''
  const drawWind = (speed: number, t: number): void => {
    if (!windG) return
    const w = wind.clientWidth
    const h = wind.clientHeight
    if (w === 0 || h === 0) return
    // 风线每帧流动（全屏画布按 1× 像素，手机也轻）
    if (wind.width !== Math.round(w) || wind.height !== Math.round(h)) {
      wind.width = Math.round(w)
      wind.height = Math.round(h)
    }
    const level = speed > 48 ? Math.min(1, (speed - 48) / 52) : 0
    if (level <= 0) {
      if (windKey !== '0') {
        windG.clearRect(0, 0, w, h)
        windKey = '0'
      }
      return
    }
    windKey = '1'
    windG.setTransform(1, 0, 0, 1, 0, 0)
    windG.clearRect(0, 0, w, h)
    const cx = w / 2
    const cy = h * 0.46
    // 高速暗角：边缘压暗，视线收拢到前方
    const vg = windG.createRadialGradient(cx, cy, Math.min(w, h) * 0.32, cx, cy, Math.hypot(w, h) * 0.62)
    vg.addColorStop(0, 'rgba(4, 10, 24, 0)')
    vg.addColorStop(1, `rgba(4, 10, 24, ${(0.42 * level).toFixed(3)})`)
    windG.fillStyle = vg
    windG.fillRect(0, 0, w, h)
    windG.lineCap = 'round'
    const flow = 0.55 + speed / 70
    for (const s of streaks) {
      // 从四周边缘向中心流入：每条按自身相位循环，头亮尾淡
      let x0 = 0
      let y0 = 0
      if (s.side === 0) {
        x0 = s.t * w
        y0 = 0
      } else if (s.side === 1) {
        x0 = s.t * w
        y0 = h
      } else if (s.side === 2) {
        x0 = 0
        y0 = s.t * h
      } else {
        x0 = w
        y0 = s.t * h
      }
      const dx = cx - x0
      const dy = cy - y0
      const dist = Math.hypot(dx, dy) || 1
      const ux = dx / dist
      const uy = dy / dist
      const ph = (s.off + t * flow * (0.6 + s.len * 0.4)) % 1
      const env = Math.sin(ph * Math.PI)
      const a0 = level * s.a * env * 0.9
      if (a0 < 0.02) continue
      const start = dist * (0.36 - ph * 0.3)
      const len = (30 + speed * 0.9) * s.len
      const xs = x0 + ux * start
      const ys = y0 + uy * start
      const xe = x0 + ux * (start + len)
      const ye = y0 + uy * (start + len)
      const g = windG.createLinearGradient(xe, ye, xs, ys)
      const rgb = s.off > 0.66 ? '255, 244, 206' : '218, 250, 255'
      g.addColorStop(0, `rgba(${rgb}, 0)`)
      g.addColorStop(1, `rgba(${rgb}, ${a0.toFixed(3)})`)
      windG.strokeStyle = g
      windG.lineWidth = 1.2 + s.len * 1.8
      windG.beginPath()
      windG.moveTo(xs, ys)
      windG.lineTo(xe, ye)
      windG.stroke()
    }
  }

  let prevShown = 0
  const setRideView = (v: CoasterView | null): void => {
    if (dead) return
    if (!v) {
      ride.hidden = true
      windKey = ''
      prevShown = 0
      return
    }
    ride.hidden = false
    put(lapEl, `第 ${v.lap + 1} 圈`)
    if (dots.length !== v.total) {
      wdots.innerHTML = Array.from({length: v.total}, () => '<i class="mld-pc-dot"></i>').join('')
      dots = Array.from(wdots.querySelectorAll<HTMLElement>('.mld-pc-dot'))
    }
    for (let i = 0; i < dots.length; i++) {
      const st = v.seen[i] ?? 0
      attr(dots[i], 'data-s', st === 1 ? 'live' : st === 2 ? 'got' : st === 3 ? 'missed' : 'hidden')
    }
    if (v.shown > prevShown) {
      sealEl.removeAttribute('data-pop')
      void sealEl.offsetWidth
      attr(sealEl, 'data-pop', '1')
    }
    prevShown = v.shown
    attr(bar, 'data-hint', v.shown === 0 ? '1' : '0')
    put(speedEl, String(Math.round(v.speedKmh)))
    drawWind(v.speedKmh, v.t)
  }

  // 溅屏水珠
  const dropRnd = lcg(0xd40b)
  const splash = (big = false): void => {
    if (dead) return
    const n = big ? 14 : 11
    const w = root.clientWidth || window.innerWidth
    const h = root.clientHeight || window.innerHeight
    for (let i = 0; i < n; i++) {
      const d = el('span', 'mld-pc-drop')
      const size = 7 + dropRnd() * (big ? 18 : 13)
      // 边缘偏置：水花糊在镜头四周，不挡中央视野
      const edge = dropRnd()
      const x = edge < 0.3 ? dropRnd() * w * 0.22 : edge < 0.6 ? w * (0.78 + dropRnd() * 0.2) : dropRnd() * w
      const y = dropRnd() * h * 0.66
      d.style.width = `${size.toFixed(1)}px`
      d.style.height = `${(size * (1 + dropRnd() * 0.25)).toFixed(1)}px`
      d.style.left = `${x.toFixed(1)}px`
      d.style.top = `${y.toFixed(1)}px`
      d.style.setProperty('--fall', `${(50 + dropRnd() * 90).toFixed(0)}px`)
      d.addEventListener('animationend', () => d.remove(), {once: true})
      drops.append(d)
    }
  }

  // 下车小结：右上一条，CSS 1.8 s 淡出后自删
  let summaryEl: HTMLElement | null = null
  let summaryTimer: ReturnType<typeof setTimeout> | null = null
  const showSummary = (result: CoasterRunResult, tickets: number): void => {
    if (dead) return
    lastResult = result
    summaryEl?.remove()
    const n = el(
      'div',
      'mld-pc-summary',
      `<span>单词 <b class="mld-pc-sw" data-ok="${result.solved ? 1 : 0}">${esc(result.word)}</b></span><span class="mld-pc-gain">${ICON.coin}<b>+${tickets}</b></span>`,
    )
    root.append(n)
    summaryEl = n
    // 定时收起（不靠 animationend：减弱动效下动画不跑也照样 1.8 s 后消失）
    if (summaryTimer) clearTimeout(summaryTimer)
    summaryTimer = setTimeout(() => {
      n.remove()
      if (summaryEl === n) summaryEl = null
      summaryTimer = null
    }, 1800)
  }

  // ── b) 结算大片弹层 ──
  const resultScrim = el('div', 'mld-pc-scrim')
  resultScrim.hidden = true
  const resultBoard = el('div', 'mld-pc-board mld-pc-result')
  resultBoard.innerHTML = `
    <button class="mld-pc-x" data-act="close-result" aria-label="关闭">${ICON.close}</button>
    <div class="mld-pc-photo" data-r="photo"></div>
    <div class="mld-pc-sum">
      <div class="mld-pc-sum-top">
        <span class="mld-pc-sum-score"><span data-r="rscore">0</span><small>分</small></span>
        <span class="mld-pc-coins">${ICON.coin}<span data-r="coins">+0 游乐币</span></span>
      </div>
      <div class="mld-pc-mid">
        <div class="mld-pc-meter"><span>车上看到</span><span class="mld-pc-meter-track"><span class="mld-pc-meter-fill" data-r="m-seen"></span></span><b data-r="v-seen">0/0</b></div>
        <div class="mld-pc-meter" data-teal="1"><span>神秘单词</span><span class="mld-pc-meter-track"><span class="mld-pc-meter-fill" data-r="m-try"></span></span><b data-r="v-try">—</b></div>
        <div class="mld-pc-meter"><span>拼词用时</span><span class="mld-pc-meter-track"><span class="mld-pc-meter-fill" data-r="m-time"></span></span><b data-r="v-time">—</b></div>
        <div class="mld-pc-peak"><span>最高极速 <b data-r="v-speed">0</b> km/h</span><span>峰值 <b data-r="v-g">0.0</b> G</span></div>
        <div class="mld-pc-gap" data-r="gap" hidden></div>
        <div class="mld-pc-sum-line" data-r="litline" hidden>${ICON.camera}<span data-r="lit"></span></div>
      </div>
      <div class="mld-pc-actions">
        <button class="mld-pc-btn mld-pc-actions-main" data-primary="1" data-act="save">${ICON.save}保存 1080P 破浪大片</button>
        <div class="mld-pc-actions-row">
          <button class="mld-pc-btn" data-act="copy">${ICON.copy}<span data-r="copylabel">复制爆款战报</span></button>
          <button class="mld-pc-btn" data-act="goto-shop">${ICON.skin}破浪影像屋</button>
        </div>
      </div>
    </div>`
  resultScrim.append(resultBoard)
  modals.append(resultScrim)
  const rq = <T extends Element = HTMLElement>(sel: string): T => resultBoard.querySelector<T>(sel)!
  const photoBox = rq('[data-r="photo"]')
  let postcard: {canvas: HTMLCanvasElement; data: PostcardData} | null = null
  let lastResult: CoasterRunResult | null = null
  let copyTimer: ReturnType<typeof setTimeout> | null = null
  const setMeter = (key: string, pct: number, text: string): void => {
    rq(`[data-r="m-${key}"]`).style.width = `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`
    put(rq(`[data-r="v-${key}"]`), text)
  }

  const openResult = (result: CoasterRunResult, info: ResultInfo = {}): void => {
    if (dead) return
    lastResult = result
    const st = eco.state()
    const data: PostcardData = {
      result,
      frame: st.frame,
      skin: st.skin,
      title: st.title,
      night: info.night ?? 0,
      doubleRainbow: info.doubleRainbow ?? false,
      goldenWave: info.goldenWave ?? false,
      live: info.liveFrame === undefined ? captureLiveFrame() : info.liveFrame,
    }
    const canvas = renderPostcardCanvas(data)
    postcard = canvas ? {canvas, data} : null
    photoBox.replaceChildren()
    if (canvas) photoBox.append(canvas)
    put(rq('[data-r="rscore"]'), Math.round(result.score).toLocaleString('en-US'))
    put(rq('[data-r="coins"]'), `+${info.tickets ?? result.ticketReward} 游乐币`)
    const len = result.word.length
    setMeter('seen', (result.shown / Math.max(1, len)) * 100, `${result.shown}/${len}`)
    setMeter('try', result.solved ? ((4 - result.tries) / 3) * 100 : 0, result.solved ? `${result.word} · 第 ${result.tries} 次` : `${result.word} · 没拼出`)
    const ms = result.spellMs
    setMeter('time', ms === null ? 0 : Math.max(0, 1 - ms / 20_000) * 100, ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`)
    put(rq('[data-r="v-speed"]'), String(Math.round(result.maxSpeedKmh)))
    put(rq('[data-r="v-g"]'), result.maxG.toFixed(1))
    const gap = rq('[data-r="gap"]')
    const topText = result.boardRank === 1 ? '已登顶今日兴安浪王榜首！' : null
    const gapText = result.gapText ?? topText
    gap.hidden = !gapText
    attr(gap, 'data-top', result.gapText ? '0' : '1')
    if (gapText) put(gap, gapText)
    const litLine = rq('[data-r="litline"]')
    const lit = info.newlyLit ?? []
    litLine.hidden = lit.length === 0
    if (lit.length > 0) put(rq('[data-r="lit"]'), `点亮图鉴 ${lit.map(i => ALBUM_SLOTS[i]?.name ?? '').join(' / ')}`)
    put(rq('[data-r="copylabel"]'), '复制爆款战报')
    closeDrawer()
    resultScrim.hidden = false
  }
  const closeResult = (): void => {
    resultScrim.hidden = true
  }

  // ── c) 影像屋单屏抽屉 ──
  const drawerScrim = el('div', 'mld-pc-scrim')
  drawerScrim.hidden = true
  const shop = el('div', 'mld-pc-board mld-pc-shop')
  shop.innerHTML = `
    <button class="mld-pc-x" data-act="close-drawer" aria-label="关闭">${ICON.close}</button>
    <div class="mld-pc-shop-head">
      <span class="mld-pc-shop-title">破浪影像屋</span>
      <span class="mld-pc-bal">${ICON.coin}<span data-r="bal">0</span></span>
      <span class="mld-pc-tabs">
        <button class="mld-pc-tab" data-act="tab" data-tab="0">${ICON.skin}改装</button>
        <button class="mld-pc-tab" data-act="tab" data-tab="1">${ICON.box}盲盒</button>
        <button class="mld-pc-tab" data-act="tab" data-tab="2">${ICON.camera}图鉴</button>
        <button class="mld-pc-tab" data-act="tab" data-tab="3">${ICON.book}日志</button>
      </span>
    </div>
    <div class="mld-pc-shop-body">
      <div class="mld-pc-page" data-page="0">
        <div class="mld-pc-vip" data-r="vip"></div>
        <div class="mld-pc-sec">列车涂装</div>
        <div class="mld-pc-row4" data-r="skins"></div>
        <div class="mld-pc-sec">拍立得相框</div>
        <div class="mld-pc-row4" data-r="frames"></div>
      </div>
      <div class="mld-pc-page" data-page="1">
        <div class="mld-pc-gacha">
          <span class="mld-pc-chest">${CHEST_SVG}</span>
          <div class="mld-pc-pool">
            <span>${ICON.coin}88 币暴击</span>
            <span>${ICON.skin}限定涂装</span>
            <span>${ICON.bolt}VIP 狂飙券</span>
            <span>${ICON.crown}传奇称号</span>
          </div>
          <div class="mld-pc-pity" data-r="pity"></div>
          <div class="mld-pc-prize" data-r="prize">海神盲盒 · 稀有称号保底</div>
          <button class="mld-pc-btn" data-primary="1" data-act="gacha">${ICON.coin}开启海神盲盒 · ${GACHA_COST} 币/抽</button>
        </div>
        <div class="mld-pc-sec">称号穿戴</div>
        <div class="mld-pc-titles" data-r="titles"></div>
      </div>
      <div class="mld-pc-page" data-page="2">
        <div class="mld-pc-album" data-r="album"></div>
        <div class="mld-pc-album-foot" data-r="albumfoot"></div>
      </div>
      <div class="mld-pc-page" data-page="3">
        <div class="mld-pc-sec">7 天浪王航海日志</div>
        <div class="mld-pc-sign" data-r="sign"></div>
        <button class="mld-pc-btn" data-act="sign" data-r="signbtn">领今日奖励</button>
        <div class="mld-pc-sec">今日兴安浪王榜</div>
        <div class="mld-pc-log">
          <div class="mld-pc-log-rows" data-r="board"></div>
          <div class="mld-pc-best" data-r="best"></div>
        </div>
      </div>
    </div>
    <div class="mld-pc-need" data-r="need" hidden></div>`
  drawerScrim.append(shop)
  modals.append(drawerScrim)
  const sq = <T extends Element = HTMLElement>(sel: string): T => shop.querySelector<T>(sel)!
  let drawerTab = 0
  let needInfo: {need: number; reason: string} | null = null

  // 图鉴放大灯箱
  const lbScrim = el('div', 'mld-pc-scrim')
  lbScrim.hidden = true
  const lbBoard = el('div', 'mld-pc-board mld-pc-lightbox')
  lbBoard.innerHTML = `
    <button class="mld-pc-x" data-act="lb-close" aria-label="关闭">${ICON.close}</button>
    <div data-r="lbphoto"></div>
    <div class="mld-pc-lb-name" data-r="lbname"></div>
    <button class="mld-pc-btn" data-primary="1" data-act="lb-save">${ICON.save}下载 PNG</button>`
  lbScrim.append(lbBoard)
  modals.append(lbScrim)
  let lbCanvas: HTMLCanvasElement | null = null
  let lbName = ''

  const SIGN_LABEL: readonly string[] = ['+6币', 'VIP×1', '+10币', '+8币', 'VIP×2', '+15币', '+30币<br>夜海框']

  const refresh = (): void => {
    const st = eco.state()
    put(sq('[data-r="bal"]'), String(opts.balance()))
    // Tab 高亮
    for (const t of Array.from(shop.querySelectorAll<HTMLElement>('.mld-pc-tab')))
      attr(t, 'data-on', t.dataset.tab === String(drawerTab) ? '1' : '0')
    for (const p of Array.from(shop.querySelectorAll<HTMLElement>('.mld-pc-page')))
      attr(p, 'data-on', p.dataset.page === String(drawerTab) ? '1' : '0')
    // VIP
    const vip = sq('[data-r="vip"]')
    const vipBtn = st.vipArmed
      ? `<button class="mld-pc-btn" disabled>已就绪</button>`
      : `<button class="mld-pc-btn" data-primary="1" data-act="vip">${st.freeVipLeft > 0 ? '免费启用' : `启用 · ${VIP_PASS_COST} 币/趟`}</button>`
    vip.innerHTML = `${ICON.bolt}<span class="mld-pc-vip-text"><span class="mld-pc-vip-name">VIP 极速狂飙票${st.freeVipLeft > 0 ? ` · 体验券 ×${st.freeVipLeft}` : ''}</span><br><span class="mld-pc-vip-sub">双倍爆奖 · 双倍巨浪 · 防闭眼保底</span></span>${vipBtn}`
    // 涂装（流线车头缩略卡 + 4 字特性）
    sq('[data-r="skins"]').innerHTML = COASTER_SKINS.map(s => {
      const owned = st.skins.includes(s.id)
      const on = st.skin === s.id
      const btn = on
        ? `<button class="mld-pc-btn" disabled>使用中</button>`
        : owned
          ? `<button class="mld-pc-btn" data-act="skin" data-id="${s.id}">穿戴</button>`
          : `<button class="mld-pc-btn" data-primary="1" data-act="skin" data-id="${s.id}">${s.cost} 币</button>`
      return `<div class="mld-pc-item" data-on="${on ? 1 : 0}"><span class="mld-pc-thumb">${skinThumbSVG(s.id, s.colors[0], s.colors[1])}</span><span class="mld-pc-item-name">${esc(s.name)}</span><span class="mld-pc-item-tag">${SKIN_TAG[s.id] ?? ''}</span>${btn}</div>`
    }).join('')
    // 相框（微缩拍立得预览卡）
    sq('[data-r="frames"]').innerHTML = COASTER_FRAMES.map(f => {
      const owned = st.frames.includes(f.id)
      const on = st.frame === f.id
      const btn = on
        ? `<button class="mld-pc-btn" disabled>使用中</button>`
        : owned
          ? `<button class="mld-pc-btn" data-act="frame" data-id="${f.id}">穿戴</button>`
          : `<button class="mld-pc-btn" data-primary="1" data-act="frame" data-id="${f.id}">${f.cost} 币</button>`
      return `<div class="mld-pc-item" data-on="${on ? 1 : 0}"><span class="mld-pc-thumb">${frameThumbSVG(f.id)}</span><span class="mld-pc-item-name">${esc(f.name)}</span>${btn}</div>`
    }).join('')
    // 盲盒保底进度
    sq('[data-r="pity"]').innerHTML =
      `保底 ${Array.from({length: GACHA_PITY}, (_, i) => `<i data-on="${i < st.pity ? 1 : 0}"></i>`).join('')}`
    // 称号（海洋色系勋章 + 流光边框）
    sq('[data-r="titles"]').innerHTML = COASTER_TITLES.map(t => {
      const owned = st.titles.includes(t.id)
      const on = st.title === t.id
      const medal = TITLE_MEDAL[t.id] ?? {color: '#cfa14a', glyph: '<circle cx="12" cy="9" r="2.4"/>'}
      const btn = !owned
        ? `<button class="mld-pc-btn" disabled>未解锁</button>`
        : on
          ? `<button class="mld-pc-btn" data-act="title" data-id="">卸下</button>`
          : `<button class="mld-pc-btn" data-act="title" data-id="${t.id}">穿戴</button>`
      const medalSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.6 13.5 7 21l5-2.6L17 21l-1.6-7.5"/><circle cx="12" cy="9" r="6.2"/>${medal.glyph}</svg>`
      return `<div class="mld-pc-item mld-pc-title-card" data-on="${on ? 1 : 0}" data-owned="${owned ? 1 : 0}" style="--medal:${medal.color}"><span class="mld-pc-medal">${medalSvg}</span><span class="mld-pc-item-name">${esc(t.name)}</span>${btn}</div>`
    }).join('')
    // 图鉴（纯净插画 + DOM 景名 / 评级标签栏）
    const albumBox = sq('[data-r="album"]')
    const albumPhoto = st.photos.find(p => p.run > 0) ?? null
    albumBox.innerHTML = ALBUM_SLOTS.map((s, i) => {
      const lit = st.album[i] === true
      return lit
        ? `<button class="mld-pc-slot" data-lit="1" data-act="album" data-slot="${i}" aria-label="${esc(s.name)}"></button>`
        : `<div class="mld-pc-slot">${ICON.lock}<span>${esc(s.name)}</span><span>${ALBUM_HINT[i] ?? ''}</span></div>`
    }).join('')
    for (const slot of Array.from(albumBox.querySelectorAll<HTMLElement>('[data-lit="1"]'))) {
      const i = Number(slot.dataset.slot)
      const thumb = renderAlbumThumb(i, albumPhoto, 240, 180)
      if (thumb) slot.append(thumb)
      const tag = el(
        'span',
        'mld-pc-slot-tag',
        `<span>${esc(ALBUM_SLOTS[i]?.name ?? '')}</span>${albumPhoto ? `<b>${esc(albumPhoto.rank)}</b>` : ''}`,
      )
      slot.append(tag)
    }
    const litCount = st.album.filter(Boolean).length
    sq('[data-r="albumfoot"]').innerHTML =
      `已点亮 <b>${litCount}/${ALBUM_SLOTS.length}</b>${st.albumPaid ? ' · 全满奖励已领' : ` · 全满 +${ALBUM_FULL_REWARD} 币`}`
    // 签到（已领 / 今日可领 / 第 7 天大奖三态）
    const signedToday = st.signLast === todayStr()
    const cycleDay = st.signDays > 0 ? ((st.signDays - 1) % 7) + 1 : 0
    const claimed = signedToday ? cycleDay : cycleDay % 7
    sq('[data-r="sign"]').innerHTML = SIGN_LABEL.map((label, i) => {
      const done = i < claimed
      const today = !signedToday && i === claimed
      const mark = done
        ? `<span class="mld-pc-day-mark">${ICON.check}已领</span>`
        : today
          ? '<span class="mld-pc-day-mark">可领</span>'
          : ''
      return `<span class="mld-pc-day" data-done="${done ? 1 : 0}" data-today="${today ? 1 : 0}" data-big="${i === 6 ? 1 : 0}"><b>第${i + 1}天</b>${label}${mark}</span>`
    }).join('')
    const signBtn = sq<HTMLButtonElement>('[data-r="signbtn"]')
    signBtn.disabled = signedToday
    attr(signBtn, 'data-primary', signedToday ? '0' : '1')
    put(signBtn, signedToday ? '今日已签' : '领今日奖励')
    // 浪王榜（前三名金银铜圆章，本人暖金高亮）
    const rows: {name: string; score: number; me: boolean}[] = lastResult
      ? [
          ...lastResult.rivals.map(r => ({name: r.name, score: r.score, me: false})),
          {name: '我', score: lastResult.score, me: true},
        ]
      : [{name: '我', score: st.bestScore, me: true}]
    rows.sort((a, b) => b.score - a.score)
    const MEDALS = ['gold', 'silver', 'bronze'] as const
    sq('[data-r="board"]').innerHTML = rows
      .slice(0, 6)
      .map(
        (r, i) =>
          `<div class="mld-pc-log-row" data-me="${r.me ? 1 : 0}"><span class="mld-pc-rank-badge"${i < 3 ? ` data-medal="${MEDALS[i]}"` : ''}>${i + 1}</span><span>${esc(r.name)}</span><b>${Math.round(r.score)}</b></div>`,
      )
      .join('')
    sq('[data-r="best"]').innerHTML =
      `个人历史最高 <b>${st.bestScore}</b>${st.bestRank ? ` · ${st.bestRank}` : ''} · 累计 ${st.runs} 趟`
    // 余额不足引导条
    const needBar = sq('[data-r="need"]')
    if (needInfo) {
      const canVerify = opts.isVerify === true && !st.verifyClaimed
      needBar.hidden = false
      needBar.innerHTML = `<span>还差 ${needInfo.need} 币${canVerify ? '' : '：去签到或再冲一趟赚币'}</span>${canVerify ? `<button class="mld-pc-btn" data-act="need-verify">领测试币 +${VERIFY_BONUS}</button>` : `<button class="mld-pc-btn" data-act="need-topup">去充值</button>`}`
    } else {
      needBar.hidden = true
    }
  }

  const showNeed = (need: number, reason: string): void => {
    needInfo = {need, reason}
    refresh()
  }
  const openDrawer = (tab = 0): void => {
    if (dead) return
    drawerTab = Math.min(3, Math.max(0, tab))
    closeResult()
    refresh()
    drawerScrim.hidden = false
  }
  const closeDrawer = (): void => {
    drawerScrim.hidden = true
    needInfo = null
  }
  const openLightbox = (slot: number): void => {
    const st = eco.state()
    lbCanvas = renderAlbumThumb(slot, st.photos[0] ?? null, 720, 540)
    lbName = ALBUM_SLOTS[slot]?.name ?? '破浪'
    const box = lbBoard.querySelector('[data-r="lbphoto"]')!
    box.replaceChildren()
    if (lbCanvas) box.append(lbCanvas)
    put(lbBoard.querySelector('[data-r="lbname"]')!, lbName)
    lbScrim.hidden = false
  }

  const showPrize = (prize: GachaPrize): void => {
    const p = sq('[data-r="prize"]')
    p.removeAttribute('data-pop')
    void p.offsetWidth
    put(p, prize.kind === 'coins' || prize.kind === 'refund' ? `${prize.name} +${prize.amount ?? 0}` : prize.name)
    attr(p, 'data-rare', prize.rare ? '1' : '0')
    attr(p, 'data-pop', '1')
  }

  // ── 统一事件委托 ──
  const onClick = (e: Event): void => {
    if (dead) return
    const btn = (e.target as Element).closest<HTMLElement>('[data-act]')
    if (!btn || btn.hasAttribute('disabled')) return
    const act = btn.dataset.act
    const id = btn.dataset.id ?? ''
    if (act === 'tab') {
      drawerTab = Number(btn.dataset.tab) || 0
      refresh()
    } else if (act === 'vip') {
      const r = eco.buyVipPass()
      if (r.ok) {
        needInfo = null
        if (!r.free) opts.onCoinSpend?.()
        opts.onVipChange?.(true)
        opts.onEcoChange?.()
        refresh()
      } else showNeed(r.need ?? VIP_PASS_COST, 'vip')
    } else if (act === 'skin') {
      const st = eco.state()
      const owned = st.skins.includes(id)
      const r = owned ? {ok: eco.equipSkin(id), need: undefined as number | undefined} : eco.buySkin(id)
      if (r.ok) {
        needInfo = null
        if (!owned) opts.onCoinSpend?.()
        opts.onSkinChange?.(id)
        opts.onEcoChange?.()
        refresh()
      } else showNeed(r.need ?? 0, `skin.${id}`)
    } else if (act === 'frame') {
      const st = eco.state()
      const owned = st.frames.includes(id)
      const r = owned ? {ok: eco.equipFrame(id), need: undefined as number | undefined} : eco.buyFrame(id)
      if (r.ok) {
        needInfo = null
        if (!owned) opts.onCoinSpend?.()
        opts.onEcoChange?.()
        refresh()
      } else showNeed(r.need ?? 0, `frame.${id}`)
    } else if (act === 'gacha') {
      const r = eco.gacha()
      if (r.ok && r.prize) {
        needInfo = null
        opts.onGachaReveal?.(r.prize.rare === true)
        if (r.prize.kind === 'skin' && r.prize.id) opts.onSkinChange?.(r.prize.id)
        opts.onEcoChange?.()
        showPrize(r.prize)
        refresh()
      } else showNeed(r.need ?? GACHA_COST, 'gacha')
    } else if (act === 'title') {
      eco.equipTitle(id === '' ? null : id)
      opts.onEcoChange?.()
      refresh()
    } else if (act === 'sign') {
      const r = eco.claimDailySignIn(todayStr())
      if (r.ok) {
        needInfo = null
        opts.onEcoChange?.()
      }
      refresh()
    } else if (act === 'album') {
      openLightbox(Number(btn.dataset.slot) || 0)
    } else if (act === 'lb-close') {
      lbScrim.hidden = true
    } else if (act === 'lb-save') {
      downloadPostcard(lbCanvas, `笑满天-破浪图鉴-${lbName}.png`)
    } else if (act === 'save') {
      if (postcard) downloadPostcard(postcard.canvas, `笑满天-破浪过山车-${postcard.data.result.rank}.png`)
    } else if (act === 'copy') {
      if (postcard) {
        copyShareCaption(postcard.data)
        put(rq('[data-r="copylabel"]'), '已复制')
        if (copyTimer) clearTimeout(copyTimer)
        copyTimer = setTimeout(() => put(rq('[data-r="copylabel"]'), '复制爆款战报'), 1400)
      }
    } else if (act === 'goto-shop') {
      openDrawer(0)
    } else if (act === 'need-verify') {
      const r = eco.claimVerifyBonus(true)
      if (r.ok) needInfo = null
      refresh()
    } else if (act === 'need-topup') {
      if (needInfo) {
        const r = eco.requestTopup(needInfo.need, needInfo.reason)
        if (!r.hooked && r.hint) {
          const bar = sq('[data-r="need"]')
          const span = bar.querySelector('span')
          if (span) span.textContent = r.hint
        }
      }
    } else if (act === 'close-result') {
      closeResult()
    } else if (act === 'close-drawer') {
      closeDrawer()
    }
  }
  root.addEventListener('click', onClick)
  modals.addEventListener('click', onClick)

  const offKeys = claimKeys('pacific.coaster', {
    tier: 'panel',
    active: () => !dead && (!lbScrim.hidden || !drawerScrim.hidden || !resultScrim.hidden),
    close: () => {
      if (!lbScrim.hidden) lbScrim.hidden = true
      else if (!drawerScrim.hidden) closeDrawer()
      else if (!resultScrim.hidden) closeResult()
    },
  })
  const onResize = (): void => {
    windKey = ''
  }
  window.addEventListener('resize', onResize)

  const dispose = (): void => {
    if (dead) return
    dead = true
    root.removeEventListener('click', onClick)
    modals.removeEventListener('click', onClick)
    offKeys()
    window.removeEventListener('resize', onResize)
    if (copyTimer) clearTimeout(copyTimer)
    if (summaryTimer) clearTimeout(summaryTimer)
    root.remove()
    modals.remove()
    if (ownStyle) style?.remove()
    postcard = null
    lbCanvas = null
  }

  return {
    setRideView,
    splash,
    showSummary,
    openResult,
    closeResult,
    openDrawer,
    closeDrawer,
    isModalOpen: () => !dead && (!resultScrim.hidden || !drawerScrim.hidden || !lbScrim.hidden),
    dispose,
  }
}
