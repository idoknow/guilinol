/**
 * 笑满天「气球花车」单屏界面（固定一屏、不滚动）：气球四档（街口 / 精品 / 珍藏 / 传世）+ 随身四栏（环绕 / 拖尾 / 宠物 / 路标）切页。
 *
 * - 随身特效买断永久收藏，每栏戴一件：没有 → 价钱键；有没戴 → 戴上；戴着 → 卸下（卡描绿边）；
 * - 每款一张卡：手绘剪影（内联 SVG，按款式画，不用 emoji）、名字、小故事、价钱键；
 *   档位越高卡越讲究：珍藏金细边，传世金双边 + 朱红小印；
 * - 底栏：心愿（默认「气球自带心愿」= 领头那款的愿望语）+ 放飞键；
 * - 键鼠与触屏同一套：挂进 .mld-ui（触屏防穿透、data-touch 切大号可点区 ≥ 42 px），横屏 844×390 一屏放得下。
 */
import { touchSay } from '../../../touch/say.ts'
import {
  BALLOON_CATALOG,
  FLOAT_MIN_BALLOONS,
  MAX_BOUQUET,
  TIER_INFO,
  TIER_TABS,
  WISH_PRESETS,
  effectiveBalloonPrice,
  type BalloonCatalogItem,
  type BalloonCollection,
  type BalloonTier,
} from './balloon-catalog.ts'
import { WEAR_CATALOG, WEAR_SLOTS, WEAR_SLOT_NAME, slotPriceHint, wearOfSlot, type WearItem, type WearSlot, type WearState } from './wear-catalog.ts'
import { wearSvg } from './wear-svg.ts'

export interface BalloonShopCallbacks {
  getBalance(): number
  getCount(): number
  getCollection(): BalloonCollection
  onBuy(item: BalloonCatalogItem): { ok: boolean; msg: string }
  getWear(): WearState
  /** 点随身卡：买 / 戴 / 卸。 */
  onWear(item: WearItem): { ok: boolean; msg: string }
  /** wishText = null：用手里领头那款自带的心愿。 */
  onReleaseWish(wishText: string | null): { ok: boolean; msg: string }
  onClose(): void
}

export interface BalloonShopUi {
  open(): void
  close(): void
  isOpen(): boolean
  /** 当前选的心愿（null = 气球自带）：店开着按 G 也用这一句。 */
  wish(): string | null
  refresh(): void
  dispose(): void
}

const STYLE_ID = 'mld-balloon-shop-css'
type ShopTab = BalloonTier | WearSlot

const CSS = /* css */ `
.mld-bshop-mask {
  position: fixed; inset: 0; z-index: 62;
  display: flex; align-items: center; justify-content: center;
  background: rgba(18, 22, 34, 0.5);
  pointer-events: auto;
  font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  color: #2c211a; user-select: none; -webkit-user-select: none;
}
.mld-bshop-card {
  width: min(760px, 94vw); height: min(500px, 92dvh);
  background: #f8f1e2; border: 1.5px solid #cfb27a; border-radius: 14px;
  box-shadow: 0 22px 56px rgba(10, 14, 26, 0.38);
  display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; overflow: hidden;
}
.mld-bshop-head {
  display: flex; align-items: center; gap: 14px;
  padding: 10px 12px 8px 20px; background: #1f2b45; color: #f6ecd6;
}
.mld-bshop-title {
  font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
  font-size: 19px; font-weight: 700; letter-spacing: 0.08em; margin-right: auto;
}
.mld-bshop-stat { font-size: 12px; opacity: 0.86; white-space: nowrap; }
.mld-bshop-wallet { font-size: 13px; font-weight: 700; color: #f2c14e; white-space: nowrap; }
.mld-bshop-close {
  width: 34px; height: 34px; border: none; border-radius: 8px; background: transparent;
  color: #f6ecd6; cursor: pointer; display: grid; place-items: center;
}
.mld-bshop-close:hover { background: rgba(246, 236, 214, 0.12); }
.mld-bshop-tabs { display: flex; padding: 0 14px; background: #1f2b45; }
.mld-bshop-tab {
  flex: 1; border: none; background: transparent; cursor: pointer;
  padding: 8px 6px 9px; font-size: 14px; font-weight: 700; letter-spacing: 0.1em;
  color: rgba(246, 236, 214, 0.62); border-bottom: 3px solid transparent;
}
.mld-bshop-tab small { display: block; font-size: 10px; font-weight: 500; letter-spacing: 0; opacity: 0.8; margin-top: 1px; }
.mld-bshop-tab.on { color: #f6ecd6; border-bottom-color: #d8402e; }
.mld-bshop-tab.gap { margin-left: 10px; box-shadow: -10px 0 0 -9px rgba(246, 236, 214, 0.22); }
.mld-bshop-grid {
  display: grid; gap: 10px; padding: 12px 16px; min-height: 0;
  grid-template-columns: repeat(var(--n, 4), minmax(0, 1fr));
}
.mld-bshop-item {
  position: relative; min-height: 0;
  display: grid; grid-template-rows: minmax(0, 1fr) auto auto auto; justify-items: center; gap: 3px;
  padding: 8px 8px 9px; background: #fffaf0; border: 1px solid #e4d5b6; border-radius: 10px;
}
.mld-bshop-item.t3 { border-color: #d6ad55; }
.mld-bshop-item.t4 {
  border: 2px solid #c99a3a; outline: 1px solid #e8cf8e; outline-offset: -5px;
  background: #fff6e2;
}
.mld-bshop-pic { width: 100%; height: 100%; min-height: 0; display: grid; place-items: center; }
.mld-bshop-pic svg { height: 100%; max-height: 118px; width: auto; display: block; }
.mld-bshop-item.t4 .mld-bshop-pic svg { max-height: 150px; }
.mld-bshop-item.t1 .mld-bshop-pic svg { max-height: 84px; }
.mld-bshop-name { font-size: 14px; font-weight: 700; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.mld-bshop-story {
  font-size: 11px; line-height: 1.4; color: #6f5e4c; text-align: center;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.mld-bshop-seal {
  position: absolute; top: 7px; right: 7px; width: 26px; height: 26px; border-radius: 4px;
  border: 1.5px solid #c8323a; color: #c8323a; font-size: 10px; font-weight: 700; line-height: 1.05;
  display: grid; place-items: center; text-align: center; transform: rotate(-8deg); opacity: 0.88;
}
.mld-bshop-buy {
  margin-top: 3px; min-width: 76px; border: none; border-radius: 8px; cursor: pointer;
  background: #c8402e; color: #fffaf0; font-size: 13px; font-weight: 700; padding: 6px 12px;
}
.mld-bshop-buy.free { background: #2f7d58; }
.mld-bshop-buy.t4 { background: #1f2b45; color: #f2c14e; }
.mld-bshop-buy.own { background: #1f2b45; color: #f6ecd6; }
.mld-bshop-buy.off { background: #e9dcc0; color: #4a3b2c; }
.mld-bshop-item.on { border-color: #2f7d58; box-shadow: inset 0 0 0 1px #2f7d58; }
.mld-bshop-buy:hover { filter: brightness(1.07); }
.mld-bshop-foot {
  display: flex; align-items: center; gap: 10px; padding: 9px 16px;
  border-top: 1px solid #e4d5b6; background: #f3e8d2; font-size: 12px;
}
.mld-bshop-msg { flex: 1; min-width: 0; color: #b43225; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mld-bshop-select {
  max-width: 220px; background: #fffaf0; border: 1px solid #d3bf98; border-radius: 7px;
  padding: 6px 8px; font-size: 12px; color: #2c211a;
}
.mld-bshop-act {
  border: none; border-radius: 8px; background: #1f2b45; color: #f6ecd6; cursor: pointer;
  font-size: 13px; font-weight: 700; padding: 7px 14px; white-space: nowrap;
}
.mld-bshop-act:disabled { opacity: 0.45; cursor: default; }
.mld-ui[data-touch="1"] .mld-bshop-card, html[data-input-mode="touch"] .mld-bshop-card { width: 96vw; height: 94dvh; }
.mld-ui[data-touch="1"] .mld-bshop-close, html[data-input-mode="touch"] .mld-bshop-close { width: 44px; height: 44px; }
.mld-ui[data-touch="1"] .mld-bshop-tab, html[data-input-mode="touch"] .mld-bshop-tab { min-height: 44px; padding: 6px; }
.mld-ui[data-touch="1"] .mld-bshop-buy, .mld-ui[data-touch="1"] .mld-bshop-act, .mld-ui[data-touch="1"] .mld-bshop-select,
html[data-input-mode="touch"] .mld-bshop-buy, html[data-input-mode="touch"] .mld-bshop-act, html[data-input-mode="touch"] .mld-bshop-select { min-height: 42px; }
.mld-ui[data-touch="1"] .mld-bshop-story, html[data-input-mode="touch"] .mld-bshop-story { -webkit-line-clamp: 1; }
@media (max-height: 440px) {
  .mld-bshop-head { padding-top: 4px; padding-bottom: 2px; }
  .mld-bshop-title { font-size: 16px; }
  .mld-bshop-grid { padding: 8px 12px; gap: 8px; }
  .mld-bshop-item { padding: 5px 6px 6px; gap: 2px; }
  .mld-bshop-foot { padding: 5px 12px; }
  .mld-bshop-tab small { display: none; }
}
`

const hexCss = (n: number) => `#${n.toString(16).padStart(6, '0')}`

/** 每款一张手绘剪影（viewBox 0 0 64 76，底下一根绳）。 */
export function balloonSvg(item: Pick<BalloonCatalogItem, 'shape' | 'color' | 'accent'>): string {
  const c = hexCss(item.color)
  const a = hexCss(item.accent)
  const ink = '#1d2433'
  const rope = (y: number) => `<path d="M32 ${y} q-3 ${(76 - y) * 0.4} 1 ${(76 - y) * 0.7} q2 ${(76 - y) * 0.2} -1 ${(76 - y) * 0.3}" fill="none" stroke="#9a8a74" stroke-width="1.2"/>`
  const eyes = (y: number, dx = 6) => `<circle cx="${32 - dx}" cy="${y}" r="2.1" fill="${ink}"/><circle cx="${32 + dx}" cy="${y}" r="2.1" fill="${ink}"/>`
  const bubble = (inner: string) =>
    `${rope(54)}<circle cx="32" cy="30" r="23" fill="${c}" fill-opacity="0.28" stroke="${a}" stroke-width="1.6"/>${inner}<path d="M18 20 a17 17 0 0 1 10 -8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity="0.9"/>`
  let body: string
  switch (item.shape) {
    case 'drop':
      body = `${rope(52)}<path d="M32 6 C39 18 49 27 49 37 A17 15 0 0 1 15 37 C15 27 25 18 32 6Z" fill="${c}"/>${eyes(36)}<path d="M28 42 q4 3 8 0" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round"/><ellipse cx="24" cy="27" rx="2.6" ry="4" fill="#fff" opacity="0.8"/>`
      break
    case 'luohan':
      body = `${rope(50)}<circle cx="32" cy="31" r="19" fill="${c}"/><path d="M20 20 q-4 11 0 22 M44 20 q4 11 0 22 M32 12 v38" stroke="${a}" stroke-width="1.4" fill="none" opacity="0.7"/><rect x="30" y="8" width="4" height="6" rx="1" fill="#5c7a2a"/><ellipse cx="39" cy="10" rx="6" ry="2.4" fill="#6f9a36" transform="rotate(-20 39 10)"/><path d="M23 31 q3 -3 6 0 M35 31 q3 -3 6 0 M29 38 q3 2.5 6 0" fill="none" stroke="#2a1d14" stroke-width="1.6" stroke-linecap="round"/>`
      break
    case 'tuanzi':
      body = `${rope(46)}<ellipse cx="32" cy="32" rx="23" ry="15" fill="${c}"/><g fill="#f2a516"><circle cx="26" cy="20" r="1.6"/><circle cx="33" cy="18.5" r="1.6"/><circle cx="39" cy="21" r="1.6"/><circle cx="30" cy="22" r="1.2"/></g>${eyes(31, 7)}<ellipse cx="19" cy="35" rx="3.6" ry="2" fill="#f59a8c"/><ellipse cx="45" cy="35" rx="3.6" ry="2" fill="#f59a8c"/><path d="M29.5 36 q2.5 2 5 0" fill="none" stroke="#3a2414" stroke-width="1.5" stroke-linecap="round"/>`
      break
    case 'calf':
      body = `${rope(50)}<ellipse cx="13" cy="29" rx="7" ry="12" fill="${c}" opacity="0.92"/><ellipse cx="51" cy="29" rx="7" ry="12" fill="${c}" opacity="0.92"/><circle cx="32" cy="30" r="18" fill="${c}"/><path d="M32 38 q0 9 6 12 q5 2 6 -3" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/>${eyes(27, 7)}`
      break
    case 'bobo-raft':
      body = bubble(`<rect x="22" y="36" width="20" height="3.4" rx="1.2" fill="#8a5a2b"/><line x1="36" y1="36" x2="36" y2="24" stroke="#5a3a1c" stroke-width="1.2"/><circle cx="36" cy="23" r="3" fill="#ffb84a"/><circle cx="36" cy="23" r="6" fill="#ffb84a" opacity="0.28"/><g fill="#fff1b0"><circle cx="22" cy="24" r="1.3"/><circle cx="44" cy="30" r="1.3"/><circle cx="28" cy="16" r="1.1"/></g>`)
      break
    case 'bobo-osmanthus':
      body = bubble(`<g fill="#f6b324"><circle cx="28" cy="28" r="2.4"/><circle cx="34" cy="25" r="2.4"/><circle cx="36" cy="32" r="2.4"/><circle cx="30" cy="34" r="2.2"/><circle cx="25" cy="33" r="1.8"/><circle cx="39" cy="27" r="1.8"/></g><path d="M31 44 q2 -8 3 -12" stroke="#6b4a22" stroke-width="1.2" fill="none"/>`)
      break
    case 'bobo-xiuqiu':
      body = bubble(`<circle cx="32" cy="29" r="8.5" fill="#d8282e"/><path d="M24 29 h17 M32 21 v17 M26 23 l12 12 M38 23 l-12 12" stroke="#f2c14e" stroke-width="1.3"/><path d="M32 38 v4" stroke="#f2c14e" stroke-width="1.4"/><path d="M30 42 h4 l-1 7 h-2z" fill="#d8282e"/>`)
      break
    case 'foil-noodle':
      body = `${rope(54)}<path d="M23 14 q-3 -5 0 -9 M32 13 q-3 -5 0 -9 M41 14 q-3 -5 0 -9" fill="none" stroke="#c9d3df" stroke-width="1.6" stroke-linecap="round"/><path d="M8 26 h48 a24 22 0 0 1 -48 0z" fill="${c}"/><path d="M8 26 h48" stroke="${a}" stroke-width="3.4" stroke-linecap="round"/><path d="M14 36 h36" stroke="${a}" stroke-width="1.6" opacity="0.8"/><path d="M14 23 q4 -5 8 0 q4 -5 8 0 q4 -5 8 0 q4 -5 8 0" fill="none" stroke="#f0dcae" stroke-width="2.6"/><rect x="18" y="19" width="8" height="4" rx="1" fill="#7a3b1c"/><circle cx="41" cy="21" r="1.8" fill="#c98a4a"/><circle cx="45" cy="22" r="1.8" fill="#c98a4a"/><circle cx="33" cy="20" r="1.3" fill="#4caf3c"/><path d="M36 18 l6 1" stroke="#e0301e" stroke-width="2.2" stroke-linecap="round"/><rect x="27" y="47" width="10" height="4" rx="1.5" fill="${c}"/>`
      break
    case 'foil-pixel':
      body = `${rope(52)}<circle cx="14" cy="13" r="6.5" fill="#3ea4f4"/><circle cx="50" cy="13" r="6.5" fill="#3ea4f4"/><ellipse cx="32" cy="31" rx="21" ry="20" fill="#3ea4f4"/><path d="M14 22 a18 14 0 0 1 36 0 z" fill="#1b3b78"/><rect x="29" y="13" width="6" height="7" rx="1" fill="#fff"/><ellipse cx="32" cy="39" rx="8" ry="6" fill="#fff4e0"/><circle cx="32" cy="36" r="2" fill="${ink}"/>${eyes(30, 8)}`
      break
    case 'foil-koi':
      body = `${rope(46)}<path d="M50 30 l10 -8 v16z" fill="#f44632"/><ellipse cx="30" cy="30" rx="22" ry="15" fill="#fff8ee"/><path d="M14 22 q10 -8 22 -2 q-6 8 -18 8z" fill="#f44632"/><ellipse cx="38" cy="34" rx="6" ry="4" fill="#f44632"/><path d="M26 16 q6 -6 12 -1" fill="#ffcb3c"/><circle cx="14" cy="28" r="2.2" fill="${ink}"/><path d="M8 33 q2 2 4 0" fill="none" stroke="#f44632" stroke-width="1.6"/>`
      break
    case 'foil-wheel':
      body = `${rope(56)}<path d="M26 34 l-6 20 M38 34 l6 20 M16 54 h32" stroke="#c9d3df" stroke-width="2.2" stroke-linecap="round"/><circle cx="32" cy="28" r="21" fill="none" stroke="${c}" stroke-width="3"/><g stroke="${c}" stroke-width="1.2"><path d="M32 7 v42 M11 28 h42 M17 13 l30 30 M47 13 l-30 30"/></g><circle cx="32" cy="28" r="3" fill="#d8402e"/><rect x="29" y="3" width="6" height="5" rx="1" fill="#d8402e"/><rect x="50" y="17" width="6" height="5" rx="1" fill="#2f63b8"/><rect x="50" y="35" width="6" height="5" rx="1" fill="#f2c14e"/><rect x="29" y="48" width="6" height="5" rx="1" fill="#3aa86b"/><rect x="8" y="35" width="6" height="5" rx="1" fill="#f08a3c"/><rect x="8" y="17" width="6" height="5" rx="1" fill="#5fb8e8"/>`
      break
    case 'legend-airship':
      body = `${rope(66)}<path d="M32 3 C51 3 58 17 54 30 C51 40 42 44 39 48 H25 C22 44 13 40 10 30 C6 17 13 3 32 3Z" fill="${c}"/><g fill="${a}"><path d="M32 3 C27 12 26 34 29 48 H35 C38 34 37 12 32 3Z"/><path d="M18 8 C14 18 15 34 21 45 L24 47 C20 36 19 20 22 6Z"/><path d="M46 8 C50 18 49 34 43 45 L40 47 C44 36 45 20 42 6Z"/></g><path d="M11 25 H53" stroke="#f2c14e" stroke-width="2"/><path d="M27 49 l-2 8 M37 49 l2 8" stroke="#5a3a1c" stroke-width="1"/><rect x="24" y="57" width="16" height="9" rx="2" fill="#a8743a"/><rect x="30" y="51" width="4" height="7" fill="#f4eee0"/><path d="M29 51 l3 -4 l3 4z" fill="#2f4f9e"/><path d="M32 47 v-3 l4 1z" fill="#d8282e"/>`
      break
    case 'legend-elephant':
      body = `${rope(52)}<ellipse cx="11" cy="28" rx="10" ry="16" fill="${c}"/><ellipse cx="53" cy="28" rx="10" ry="16" fill="${c}"/><ellipse cx="11" cy="28" rx="6" ry="11" fill="#f2b8b0"/><ellipse cx="53" cy="28" rx="6" ry="11" fill="#f2b8b0"/><circle cx="32" cy="28" r="18" fill="${c}"/><path d="M32 36 q0 12 -6 15 q-5 2 -6 -3" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/><path d="M33 40 v2 M31 46 v2" stroke="#f2c14e" stroke-width="1.6"/><path d="M20 12 l3 -7 l4 5 l5 -7 l5 7 l4 -5 l3 7z" fill="#f2c14e"/><rect x="21" y="12" width="22" height="3" fill="#f2c14e"/><circle cx="32" cy="19" r="2.6" fill="#e8202a"/>${eyes(27, 8)}`
      break
    case 'bundle':
      body = `<path d="M32 74 L17 40 M32 74 L26 28 M32 74 L32 44 M32 74 L40 28 M32 74 L48 40" stroke="#9a8a74" stroke-width="1.1" fill="none"/><circle cx="17" cy="32" r="11" fill="#6aa0e8" fill-opacity="0.55" stroke="#b8d8ff"/><circle cx="48" cy="32" r="11" fill="#f2c14e" fill-opacity="0.6" stroke="#ffe8a0"/><circle cx="26" cy="18" r="11" fill="#3ea4f4"/><circle cx="40" cy="17" r="11" fill="#f44632"/><circle cx="32" cy="36" r="10" fill="#d8282e" fill-opacity="0.55" stroke="#ffc8c0"/><circle cx="40" cy="17" r="4" fill="#fff8ee"/>`
      break
    default:
      body = `${rope(52)}<circle cx="32" cy="30" r="20" fill="${c}"/>`
  }
  return `<svg viewBox="0 0 64 76" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`
}

const CLOSE_SVG = `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M4 4 L16 16 M16 4 L4 16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`

const TAB_HINT: Readonly<Record<BalloonTier, string>> = { 1: '0–8 券', 2: '15–20 券', 3: '22–32 券', 4: '55–88 券' }

export function createBalloonShopUi(cb: BalloonShopCallbacks): BalloonShopUi {
  let root: HTMLDivElement | null = null
  let tab: ShopTab = 2
  let msgText = ''
  let selectedWish: string | null = null

  const ensureStyle = () => {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
    const st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = CSS
    document.head.appendChild(st)
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'Escape' && root) {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text !== undefined) n.textContent = text
    return n
  }

  const render = () => {
    if (!root) return
    const bal = cb.getBalance()
    const cnt = cb.getCount()
    const col = cb.getCollection()
    const card = root.firstElementChild as HTMLDivElement
    card.innerHTML = ''

    const head = el('div', 'mld-bshop-head')
    head.append(
      el('div', 'mld-bshop-title', '笑满天气球花车'),
      el('span', 'mld-bshop-stat', `手牵 ${cnt}/${MAX_BOUQUET}${cnt >= FLOAT_MIN_BALLOONS ? touchSay(' · 空格浮空') : ''}`),
      typeof tab === 'number'
        ? el('span', 'mld-bshop-stat', `图鉴 ${col.owned.length}/${BALLOON_CATALOG.length}`)
        : el('span', 'mld-bshop-stat', `随身 ${cb.getWear().owned.length}/${WEAR_CATALOG.length}`),
      el('span', 'mld-bshop-wallet', `${bal} 游园券`),
    )
    const x = el('button', 'mld-bshop-close')
    x.type = 'button'
    x.setAttribute('aria-label', '关闭')
    x.innerHTML = CLOSE_SVG
    x.addEventListener('click', close)
    head.appendChild(x)
    card.appendChild(head)

    const tabs = el('div', 'mld-bshop-tabs')
    for (const [, t] of TIER_TABS) {
      const b = el('button', `mld-bshop-tab${tab === t ? ' on' : ''}`, TIER_INFO[t].name)
      b.type = 'button'
      b.appendChild(el('small', '', TAB_HINT[t]))
      b.addEventListener('click', () => {
        tab = t
        render()
      })
      tabs.appendChild(b)
    }
    for (const slot of WEAR_SLOTS) {
      const b = el('button', `mld-bshop-tab${tab === slot ? ' on' : ''}${slot === 'aura' ? ' gap' : ''}`, WEAR_SLOT_NAME[slot])
      b.type = 'button'
      b.appendChild(el('small', '', slotPriceHint(slot)))
      b.addEventListener('click', () => {
        tab = slot
        render()
      })
      tabs.appendChild(b)
    }
    card.appendChild(tabs)

    const grid = el('div', 'mld-bshop-grid')
    if (typeof tab !== 'number') {
      renderWear(grid, tab)
      card.appendChild(grid)
      card.appendChild(foot(cnt))
      return
    }
    const items = BALLOON_CATALOG.filter(it => it.tier === tab)
    grid.style.setProperty('--n', String(items.length))
    for (const item of items) {
      const price = effectiveBalloonPrice(item, col)
      const row = el('div', `mld-bshop-item t${item.tier}`)
      const pic = el('div', 'mld-bshop-pic')
      pic.innerHTML = balloonSvg(item)
      row.append(pic, el('div', 'mld-bshop-name', item.name), el('div', 'mld-bshop-story', item.story))
      if (item.tier === 4) row.appendChild(el('div', 'mld-bshop-seal', '传世'))
      const buy = el('button', `mld-bshop-buy${price === 0 ? ' free' : item.tier === 4 ? ' t4' : ''}`, price === 0 ? '免费领' : `${price} 券`)
      buy.type = 'button'
      buy.addEventListener('click', () => {
        msgText = cb.onBuy(item).msg
        render()
      })
      row.appendChild(buy)
      grid.appendChild(row)
    }
    card.appendChild(grid)
    card.appendChild(foot(cnt))
  }

  /** 随身一栏三张卡：小件 / 精品 / 传世，卡面讲究程度同气球档（t1 / t3 / t4）。 */
  const renderWear = (grid: HTMLDivElement, slot: WearSlot) => {
    const ws = cb.getWear()
    const items = wearOfSlot(slot)
    grid.style.setProperty('--n', String(items.length))
    for (const item of items) {
      const owned = ws.owned.includes(item.id)
      const on = ws.on[slot] === item.id
      const cls = item.rank === 3 ? 't4' : item.rank === 2 ? 't3' : 't1'
      const row = el('div', `mld-bshop-item ${cls}${on ? ' on' : ''}`)
      const pic = el('div', 'mld-bshop-pic')
      pic.innerHTML = wearSvg(item)
      row.append(pic, el('div', 'mld-bshop-name', item.name), el('div', 'mld-bshop-story', item.story))
      if (item.rank === 3) row.appendChild(el('div', 'mld-bshop-seal', '传世'))
      const label = !owned ? `${item.price} 券` : on ? '卸下' : '戴上'
      const buy = el('button', `mld-bshop-buy${!owned ? (item.rank === 3 ? ' t4' : '') : on ? ' off' : ' own'}`, label)
      buy.type = 'button'
      buy.addEventListener('click', () => {
        msgText = cb.onWear(item).msg
        render()
      })
      row.appendChild(buy)
      grid.appendChild(row)
    }
  }

  const foot = (cnt: number) => {
    const foot = el('div', 'mld-bshop-foot')
    const msg = el('div', 'mld-bshop-msg', touchSay(msgText))
    const sel = el('select', 'mld-bshop-select')
    const own = el('option', '', '气球自带心愿')
    own.value = ''
    sel.appendChild(own)
    for (const w of WISH_PRESETS) {
      const o = el('option', '', w)
      o.value = w
      if (w === selectedWish) o.selected = true
      sel.appendChild(o)
    }
    sel.addEventListener('change', () => {
      selectedWish = sel.value || null
    })
    const rel = el('button', 'mld-bshop-act', touchSay('放飞许愿 (G)'))
    rel.type = 'button'
    rel.disabled = cnt === 0
    rel.addEventListener('click', () => {
      const res = cb.onReleaseWish(selectedWish)
      msgText = res.msg
      if (res.ok) close()
      else render()
    })
    foot.append(msg, sel, rel)
    return foot
  }

  const open = () => {
    if (typeof document === 'undefined') return
    ensureStyle()
    if (!root) {
      root = document.createElement('div')
      root.className = 'mld-bshop-mask'
      root.appendChild(el('div', 'mld-bshop-card'))
      root.addEventListener('click', e => {
        if (e.target === root) close()
      })
      // 挂进 .mld-ui：触屏不穿透到 3D 视角（input-guard 认 .mld-ui），也跟着 data-touch 切大号键
      ;(document.querySelector('.mld-ui') ?? document.body).appendChild(root)
      window.addEventListener('keydown', onKey, true)
    }
    msgText = ''
    render()
  }

  const close = () => {
    if (!root) return
    root.remove()
    root = null
    window.removeEventListener('keydown', onKey, true)
    cb.onClose()
  }

  return {
    open,
    close,
    isOpen: () => root !== null,
    wish: () => selectedWish,
    refresh: () => {
      if (root) render()
    },
    dispose: () => close(),
  }
}
