/**
 * 镭射战船 V2-C 珐琅航海仪 HUD（L1 · DOM，样式一次性注入 #mld-laser-hud-style，dispose 彻底清除）。
 *
 * 四套界面：
 * a) setBattle —— 作战 HUD：左上珐琅战况匾（倒计时 / 火山血格 / 名次 / 战绩分 / 连击 / 三叉金盾徽）+
 *    中心战术锁敌准星（锁敌收紧描金、命中爆 Hitmarker，无距离数字）+ 底中字幕位战况横幅 +
 *    底部双技能仪（冲刺 / 超载，触屏加开炮）+ 受击径向压边；
 * b) setDockBadge —— 码头 / 排队 / 试炮仪附近，右上小地图下的船坞签「锚印 · 船坞 · N 券 · B」（每日军饷红点，离场即隐藏）；
 * c) openArmory / closeArmory —— 单屏 3-Tab 船坞（加成 / 涂装 + 盲盒 / 战绩），
 *    战备 / 军衔 / 勋章一律线条图标 + 文字名称，零单字印章；
 * d) showReport / closeReport —— 瓷白票根战报卡（端正冬青黑等级徽标 + 保存 1080×1440 明信片 / 船坞改装 / 关闭）。
 *
 * renderLaserPostcard 已拆至 ./postcard.ts（纯 Canvas 2D，1080×1440），此处 re-export 保持对外签名不变。
 * 触屏防穿透：根节点 / 码头提示条 / 军械库与战报弹层均挂全园白名单类 mld-ui（walk/input-guard.ts）。
 * 无新增动画循环：全部动效走 CSS transition / keyframes（≤200ms，cubic-bezier(0.23,1,0.32,1)）。
 * Node（typeof document === 'undefined'）返回空实现，全链路零异常。
 */
import type { DrawResult, LaserMemento, LaserProfile, LoadoutKey, SkinId } from './catalog.ts'
import { CHEST_COST, CHEST_PITY, DAILY_BONUS, LOADOUTS, MEDALS, SKINS, nextRankOfScore, rankOfScore, skinById } from './catalog.ts'
import { renderLaserPostcard } from './postcard.ts'

export { renderLaserPostcard } from './postcard.ts'

export interface BattleHudState {
  readonly active: boolean
  readonly phase: 'launch' | 'fight' | 'home' | 'still'
  readonly timeLeft: number
  readonly erupting: boolean
  readonly volcanoHp: number
  readonly volcanoMaxHp: number
  readonly rank: number
  readonly hits: number
  readonly score: number
  readonly combo: number
  /** 0..100 */
  readonly charge: number
  readonly boostReady: boolean
  /** 0..1 冷却完成度 */
  readonly boostRatio: number
  /** >0 显示三叉剩余秒数 */
  readonly tripleLeft: number
  readonly shieldOn: boolean
  readonly locked: boolean
  /** 类型兼容保留：锁定距离由 3D 锁敌光轨表达，HUD 不再渲染数字 */
  readonly targetDist: number
  /** 0..1 自己受击边缘红闪 */
  readonly hitFlash: number
  /** 0..1 命中敌船准星瞬闪 */
  readonly hitMark: number
  readonly banner: string | null
  /** 显示左上玩法卡（出港 + 开战头几秒）。 */
  readonly guide?: boolean
}

export interface DockPromptState {
  readonly visible: boolean
  readonly balance: number
  readonly skinName: string
  readonly armedCount: number
  readonly dailyReady: boolean
}

export interface LaserHudCallbacks {
  readonly onBoost: () => void
  readonly onOverdrive: () => void
  readonly onFire: () => void
  readonly onClaimDaily: () => { ok: boolean; gained: number; balance: number }
  readonly onToggleArm: (key: LoadoutKey) => void
  readonly onEquipOrBuy: (id: SkinId) => { ok: boolean; bought: boolean; need?: number; balance: number }
  readonly onDrawChest: () => DrawResult
  readonly getProfile: () => LaserProfile
  readonly getBalance: () => number
  readonly onSkinChanged?: (id: SkinId) => void
  readonly captureCanvas?: () => HTMLCanvasElement | null
}

export type ArmoryTab = 'loadout' | 'skins' | 'profile'

export interface LaserHud {
  setBattle(state: BattleHudState | null): void
  setDockBadge(state: DockPromptState): void
  openArmory(tab?: ArmoryTab): void
  closeArmory(): void
  readonly armoryOpen: boolean
  showReport(memento: LaserMemento): void
  closeReport(): void
  readonly reportOpen: boolean
  renderPostcard(memento: LaserMemento, srcCanvas?: HTMLCanvasElement | null): HTMLCanvasElement | null
  dispose(): void
}

const STYLE_ID = 'mld-laser-hud-style'
const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
const nat = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0)
const fmt = (n: number): string => String(nat(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`

// ── 统一矢量航海图标（24 网格，描边 1.8 圆头） ──
const ico = (body: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON = {
  anchor: ico('<circle cx="12" cy="5" r="2.2"/><path d="M12 7.2V20M12 20c-4.4 0-7.4-3-7.8-6.6M12 20c4.4 0 7.4-3 7.8-6.6M2.8 12.4l1.4 1 1.4-1M18.4 12.4l1.4 1 1.4-1M8.5 9.5h7"/>'),
  bolt: ico('<path d="M13 3 5.5 13.5h5L10 21l7.5-10.5h-5z"/>'),
  sun: ico('<circle cx="12" cy="12" r="4.2"/><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7"/>'),
  trident: ico('<path d="M12 21V6M12 6 9.5 3.5M12 6l2.5-2.5M6 4v4.5a6 6 0 0 0 12 0V4M6 4 4.6 5.6M6 4l1.4 1.6M18 4l-1.4 1.6M18 4l1.4 1.6M9.5 21h5"/>'),
  ticket: ico('<path d="M4 8h16v3a1.6 1.6 0 0 0 0 3.2V17H4v-2.8A1.6 1.6 0 0 0 4 11zM9.5 8v9" stroke-dasharray="2.4 2.2"/>'),
  close: ico('<path d="M6 6l12 12M18 6L6 18"/>'),
  wrench: ico('<path d="M14.5 6.5a4 4 0 0 0-5.4 4.9L4 16.5l3.5 3.5 5.1-5.1a4 4 0 0 0 4.9-5.4l-2.6 2.6-2.5-.9-.9-2.5z"/>'),
  chest: ico('<rect x="4" y="9" width="16" height="10" rx="1.6"/><path d="M4 13h16M12 11.5v3M4 9c0-3 3.6-5 8-5s8 2 8 5"/>'),
  save: ico('<path d="M12 4v10M8 10.5l4 4 4-4M4.5 19.5h15"/>'),
  check: ico('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  star: ico('<path d="M12 4.5 14 9l4.6.5-3.4 3.1.9 4.6L12 14.9l-4.1 2.3.9-4.6L5.4 9.5 10 9z"/>'),
  flame: ico('<path d="M12 3c1 3.4 4.8 5 4.8 9a4.8 4.8 0 0 1-9.6 0c0-2 1-3.4 2.2-4.6.2 1.4.8 2.2 1.8 2.6C10.6 7.6 11.4 5.4 12 3z"/>'),
  shield: ico('<path d="M12 3.5 5 6v6c0 4.4 3 7.6 7 8.5 4-.9 7-4.1 7-8.5V6z"/>'),
  crown: ico('<path d="M4 17.5h16M4.5 16 3.5 7.5l4.6 3.4L12 5l3.9 5.9 4.6-3.4L19.5 16z"/>'),
  medal: ico('<circle cx="12" cy="14.5" r="5"/><path d="M12 12.2l.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3zM8.5 10 6 3.5h4l2 4 2-4h4L15.5 10"/>'),
} as const

/** 旗舰涂装纹章小艇（40 网格，按调色实时换色）。 */
function boatSvg(id: SkinId): string {
  const p = skinById(id).palette
  const hull = hex(p.hull)
  const deck = hex(p.deck)
  const glow = hex(p.glow)
  const beam = hex(p.beam)
  const crown =
    id === 'sovereign'
      ? '<path d="M13 15l1.8-5.5 3.7 3 2.5-4.5 2.5 4.5 3.7-3L29 15z" fill="#ffe6a0" stroke="#6b4e12" stroke-width="1.2" stroke-linejoin="round"/>'
      : ''
  return `<svg viewBox="0 0 40 40" aria-hidden="true">${crown}<path d="M6 24h28l-4 8H10z" fill="${hull}" stroke="${hex(p.trim)}" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 24v-5h13l4 5" fill="${deck}" stroke="${hex(p.trim)}" stroke-width="1.4" stroke-linejoin="round"/><path d="M25 19l9-6" stroke="${beam}" stroke-width="2.2" stroke-linecap="round"/><circle cx="34" cy="13" r="2.4" fill="${glow}"/><path d="M8 34q3-2.4 6 0t6 0 6 0 6 0" fill="none" stroke="${glow}" stroke-width="1.6" stroke-linecap="round" opacity="0.8"/></svg>`
}

const CSS = `
.mld-lx-root { position: absolute; inset: 0; pointer-events: none; font-family: var(--mld-font, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif); color: var(--mld-cream, #f7edd5); -webkit-font-smoothing: antialiased; -webkit-tap-highlight-color: transparent; }
.mld-lx-root.mld-lx-floating { position: fixed; z-index: 60; }
.mld-lx-root [hidden] { display: none !important; }
.mld-lx-root svg { display: block; width: 100%; height: 100%; }
.mld-lx-root button { font-family: inherit; -webkit-tap-highlight-color: transparent; }
/* ── a) 作战 HUD ── */
.mld-lx-plate { position: absolute; top: calc(86px + env(safe-area-inset-top)); left: calc(14px + env(safe-area-inset-left)); width: 198px; padding: 9px 12px 10px; border-radius: var(--mld-r, 10px); background: var(--mld-rivets, none), var(--mld-navy, #1c2b55); box-shadow: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5), var(--mld-drop, 0 3px 0 #101934); }
.mld-lx-plate-head { display: flex; align-items: baseline; gap: 6px; }
.mld-lx-time { font: 700 30px/1 var(--mld-num, Rockwell, Georgia, serif); font-variant-numeric: tabular-nums; color: var(--mld-bulb, #ffe6a0); }
.mld-lx-time-unit { font: 600 11px/1 var(--mld-caps, "Gill Sans", sans-serif); color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-lx-phase { margin-left: auto; font: 600 11px/1 var(--mld-font); letter-spacing: var(--mld-track, 0.1em); color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-lx-plate[data-erupt="1"] .mld-lx-time { color: var(--mld-red-hi, #dc4a3a); animation: mld-lx-erupt 0.9s ease-in-out infinite; }
@keyframes mld-lx-erupt { 50% { opacity: 0.62; } }
.mld-lx-hp { display: flex; gap: 3px; margin-top: 6px; }
.mld-lx-hp i { flex: 1; height: 6px; border-radius: 2px; background: var(--mld-fill-2, rgba(247,237,213,0.14)); }
.mld-lx-hp i[data-on="1"] { background: var(--mld-red-hi, #dc4a3a); }
.mld-lx-plate-row { display: flex; justify-content: space-between; align-items: baseline; margin-top: 7px; padding-top: 6px; border-top: 1.5px dashed var(--mld-line-strong, rgba(247,237,213,0.34)); font: 600 13px/1 var(--mld-font); }
.mld-lx-rank { color: var(--mld-cream, #f7edd5); }
.mld-lx-score { font-family: var(--mld-num, Rockwell, serif); font-variant-numeric: tabular-nums; color: var(--mld-bulb, #ffe6a0); }
.mld-lx-combo { margin-top: 5px; font: 800 26px/1 var(--mld-num, Rockwell, serif); color: var(--mld-mustard, #e8aa36); letter-spacing: 0.02em; }
.mld-lx-combo.mld-lx-pop { animation: mld-lx-pop 0.18s cubic-bezier(0.23, 1, 0.32, 1); }
@keyframes mld-lx-pop { 0% { transform: scale(1.35); } 100% { transform: scale(1); } }
.mld-lx-buffs { display: flex; gap: 6px; margin-top: 7px; }
.mld-lx-buffs:empty { display: none; }
.mld-lx-guide { margin-top: 8px; padding-top: 7px; border-top: 1.5px dashed var(--mld-line-strong, rgba(247,237,213,0.34)); animation: mld-lx-rise 0.18s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-guide p { position: relative; margin: 0; padding-left: 11px; font: 600 11.5px/1.55 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.82)); }
.mld-lx-guide p::before { content: ""; position: absolute; left: 0; top: 0.62em; width: 5px; height: 5px; background: var(--mld-brass, #cfa14a); transform: rotate(45deg); }
.mld-lx-buff { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px; border-radius: 5px; font: 700 11px/1 var(--mld-font); letter-spacing: 0.06em; }
.mld-lx-buff svg { width: 12px; height: 12px; }
.mld-lx-buff-triple { color: var(--mld-bulb, #ffe6a0); box-shadow: inset 0 0 0 1.5px var(--mld-mustard, #e8aa36); }
.mld-lx-buff-shield { color: var(--mld-cream, #f7edd5); background: var(--mld-teal, #1e8b80); }
/* 准星 */
.mld-lx-aim { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
.mld-lx-aim-box { position: absolute; left: -60px; top: -60px; width: 120px; height: 120px; }
.mld-lx-aim-box svg { overflow: visible; }
.mld-lx-aim-corners { stroke: var(--mld-brass, #cfa14a); transform-box: fill-box; transform-origin: center; transition: transform 0.14s cubic-bezier(0.23, 1, 0.32, 1), stroke 0.14s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-aim[data-lock="1"] .mld-lx-aim-corners { transform: scale(0.8); stroke: var(--mld-bulb, #ffe6a0); }
.mld-lx-aim-dia { stroke: var(--mld-teal, #1e8b80); opacity: 0; transform-box: fill-box; transform-origin: center; transform: scale(1.18) rotate(45deg); transition: opacity 0.14s cubic-bezier(0.23, 1, 0.32, 1), transform 0.14s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-aim[data-lock="1"] .mld-lx-aim-dia { opacity: 1; transform: scale(1) rotate(45deg); }
.mld-lx-aim-mark { stroke: var(--mld-cream-hi, #fff8e8); opacity: 0; }
.mld-lx-aim-box.mld-lx-hit .mld-lx-aim-mark { animation: mld-lx-mark 0.18s cubic-bezier(0.23, 1, 0.32, 1); }
@keyframes mld-lx-mark { 0% { opacity: 1; transform: scale(1.35); } 70% { opacity: 1; } 100% { opacity: 0; transform: scale(0.9); } }
/* 横幅（底中字幕位，位于战斗仪表栏上方） / 压边 */
.mld-lx-banner { position: absolute; bottom: calc(96px + env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); max-width: calc(100vw - 48px); padding: 8px 16px; border-radius: 8px; background: var(--mld-navy, #1c2b55); box-shadow: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5), var(--mld-drop, 0 3px 0 #101934); font: 700 15px/1.2 var(--mld-disp, "Hiragino Sans GB", sans-serif); letter-spacing: 0.12em; color: var(--mld-bulb, #ffe6a0); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; animation: mld-lx-fade 0.16s cubic-bezier(0.23, 1, 0.32, 1); }
@keyframes mld-lx-fade { from { opacity: 0; transform: translateX(-50%) translateY(6px); } }
html[data-input-mode="touch"] .mld-lx-banner { bottom: calc(var(--mld-touch-bottom, 154px) + 84px); }
.mld-lx-vignette { position: absolute; inset: 0; opacity: 0; background: radial-gradient(ellipse at 50% 50%, rgba(150,38,25,0) 52%, rgba(150,38,25,0.62) 100%); }
/* 双技能仪 */
.mld-lx-skills { position: absolute; left: 50%; bottom: calc(14px + env(safe-area-inset-bottom)); transform: translateX(-50%); display: flex; gap: 10px; pointer-events: auto; }
.mld-lx-skill { position: relative; width: 64px; height: 64px; padding: 0; border: 0; border-radius: 12px; background: var(--mld-navy, #1c2b55); box-shadow: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5), var(--mld-drop, 0 3px 0 #101934); color: var(--mld-cream, #f7edd5); cursor: pointer; transition: transform 90ms cubic-bezier(0.23, 1, 0.32, 1), opacity 0.15s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-skill:active { transform: scale(0.97); }
.mld-lx-skill:disabled { opacity: 0.55; cursor: default; }
.mld-lx-skill:disabled:active { transform: none; }
.mld-lx-ring { position: absolute; inset: 5px; width: auto; height: auto; }
.mld-lx-ring-track { stroke: var(--mld-line-strong, rgba(247,237,213,0.34)); }
.mld-lx-ring-fill { stroke: var(--mld-teal, #1e8b80); transition: stroke 0.15s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-skill[data-kind="over"] .mld-lx-ring-fill { stroke: var(--mld-mustard, #e8aa36); }
.mld-lx-skill[data-kind="fire"] .mld-lx-ring-track { stroke: var(--mld-red, #cf3a2b); }
.mld-lx-skill[data-full="1"] .mld-lx-ring-fill { stroke: var(--mld-bulb, #ffe6a0); }
.mld-lx-skill[data-full="1"] .mld-lx-skill-ico { color: var(--mld-bulb, #ffe6a0); animation: mld-lx-full 0.9s ease-in-out infinite; }
@keyframes mld-lx-full { 50% { transform: translateX(-50%) scale(1.12); } }
.mld-lx-skill-ico { position: absolute; left: 50%; top: 13px; transform: translateX(-50%); width: 21px; height: 21px; color: var(--mld-cream, #f7edd5); }
.mld-lx-skill-cap { position: absolute; left: 0; right: 0; bottom: 7px; text-align: center; font: 700 10px/1 var(--mld-font); letter-spacing: 0.08em; color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-capkey { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 16px; padding: 0 4px; border-radius: 4px; box-shadow: inset 0 0 0 1.2px var(--mld-brass, #cfa14a); font: 700 9px/1 var(--mld-caps, "Gill Sans", sans-serif); color: var(--mld-cream, #f7edd5); }
.mld-lx-captouch { display: none; }
html[data-input-mode="touch"] .mld-lx-capkey { display: none; }
html[data-input-mode="touch"] .mld-lx-captouch { display: inline; }
html[data-input-mode="touch"] .mld-lx-skills { bottom: calc(var(--mld-touch-bottom, 154px) + 8px); }
/* 键鼠：技能环挪到右下、底栏上方（居中会压住底栏按键提示）。 */
html:not([data-input-mode="touch"]) .mld-lx-skills { left: auto; right: calc(24px + env(safe-area-inset-right)); bottom: calc(76px + env(safe-area-inset-bottom)); transform: none; }
.mld-lx-fire { display: none; }
html[data-input-mode="touch"] .mld-lx-fire { display: block; }
/* ── b) 船坞签：右上小地图（+ 返程签）正下方的状态区，红印 + 名 + 余券 + B 键帽；可点。弹窗开 / 开战 / 离场即隐藏 ── */
.mld-lx-root .mld-lx-dock.mld-ui { position: absolute; inset: auto; right: calc(14px + env(safe-area-inset-right)); top: calc(12px + var(--mld-map, 112px) + 74px + env(safe-area-inset-top)); z-index: 45; pointer-events: auto; }
.mld-lx-dock { display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 10px 0 5px; border: 0; border-radius: 10px; background: var(--mld-navy, #1c2b55); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a), var(--mld-drop, 0 3px 0 #101934); color: var(--mld-cream, #f7edd5); cursor: pointer; transition: transform 110ms cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-dock:active { transform: scale(0.96); }
.mld-lx-dock-seal { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 7px; background: var(--mld-red, #cf3a2b); box-shadow: inset 0 0 0 2px var(--mld-red, #cf3a2b), inset 0 0 0 3.2px var(--mld-cream, #f7edd5); color: var(--mld-cream, #f7edd5); }
.mld-lx-dock-seal svg { width: 20px; height: 20px; }
.mld-lx-dock-txt { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.mld-lx-dock-name { font: 700 13px/1 var(--mld-font); letter-spacing: 0.14em; }
.mld-lx-dock-bal { font: 700 11px/1 var(--mld-num, Rockwell, serif); color: var(--mld-bulb, #ffe6a0); white-space: nowrap; }
.mld-lx-dock .mld-lx-capkey { height: 20px; min-width: 22px; font-size: 10px; }
.mld-lx-dock-dot { position: absolute; top: -3px; right: -3px; width: 10px; height: 10px; border-radius: 50%; background: var(--mld-red, #cf3a2b); box-shadow: 0 0 0 2px var(--mld-cream, #f7edd5); }
html[data-input-mode="touch"] .mld-lx-dock { height: 46px; padding-right: 12px; }
html[data-input-mode="touch"] .mld-lx-dock .mld-lx-capkey { display: none; }
/* ── 弹窗骨架 ── */
.mld-lx-scrim { position: absolute; inset: 0; pointer-events: auto; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--mld-scrim, rgba(16,25,52,0.56)); }
.mld-lx-panel { position: relative; width: min(640px, 100%); max-height: min(88vh, 640px); display: flex; flex-direction: column; padding: 16px 16px 12px; border-radius: 12px; background: var(--mld-rivets, none), var(--mld-navy, #1c2b55); box-shadow: var(--mld-rule, inset 0 0 0 3px #1c2b55, inset 0 0 0 4.5px #f7edd5), var(--mld-shadow-lift, 0 4px 0 #101934, 0 16px 36px rgba(16,25,52,0.34)); animation: mld-lx-rise 0.18s cubic-bezier(0.23, 1, 0.32, 1); }
@keyframes mld-lx-rise { from { opacity: 0; transform: translateY(8px); } }
.mld-lx-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.mld-lx-title { display: flex; align-items: center; gap: 8px; font: 700 17px/1.2 var(--mld-disp, "Hiragino Sans GB", sans-serif); letter-spacing: 0.12em; }
.mld-lx-title svg { width: 20px; height: 20px; color: var(--mld-brass, #cfa14a); flex: none; }
.mld-lx-balance { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 6px; background: var(--mld-brass, #cfa14a); color: var(--mld-navy, #1c2b55); font: 800 13px/1 var(--mld-num, Rockwell, serif); box-shadow: 0 2px 0 var(--mld-navy-d, #101934); }
.mld-lx-balance svg { width: 15px; height: 15px; }
.mld-lx-daily { flex: none; height: 34px; padding: 0 10px; border: 0; border-radius: 8px; background: var(--mld-red, #cf3a2b); color: var(--mld-cream, #f7edd5); font: 700 12px/1 var(--mld-font); letter-spacing: 0.06em; cursor: pointer; box-shadow: 0 2px 0 var(--mld-red-d, #962619); transition: transform 90ms cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-daily:active { transform: scale(0.97); }
.mld-lx-daily:disabled { background: var(--mld-fill-2, rgba(247,237,213,0.14)); color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); box-shadow: none; cursor: default; }
.mld-lx-daily:disabled:active { transform: none; }
.mld-lx-x { flex: none; width: 34px; height: 34px; padding: 7px; border: 0; border-radius: 8px; background: var(--mld-fill-2, rgba(247,237,213,0.14)); color: var(--mld-cream, #f7edd5); cursor: pointer; box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); transition: transform 90ms cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-x:active { transform: scale(0.97); }
.mld-lx-tabs { display: flex; gap: 6px; margin-bottom: 10px; }
.mld-lx-tab { flex: 1; min-height: 38px; border: 0; border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08)); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); font: 700 14px/1 var(--mld-font); letter-spacing: 0.08em; cursor: pointer; box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); transition: transform 90ms cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-tab:active { transform: scale(0.97); }
.mld-lx-tab[aria-selected="true"] { background: var(--mld-cream, #f7edd5); color: var(--mld-navy, #1c2b55); box-shadow: 0 2px 0 var(--mld-navy-d, #101934); }
.mld-lx-page { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--mld-brass, #cfa14a) var(--mld-navy-d, #101934); }
.mld-lx-page::-webkit-scrollbar { width: 8px; }
.mld-lx-page::-webkit-scrollbar-track { background: var(--mld-navy-d, #101934); border-radius: 4px; }
.mld-lx-page::-webkit-scrollbar-thumb { background: var(--mld-brass, #cfa14a); border-radius: 4px; }
.mld-lx-page::-webkit-scrollbar-thumb:hover { background: var(--mld-bulb, #ffe6a0); }
.mld-lx-note { min-height: 18px; margin-top: 8px; font: 600 12px/1.4 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-note[data-tone="bad"] { color: var(--mld-red-lt, #f08a74); }
.mld-lx-note[data-tone="good"] { color: var(--mld-bulb, #ffe6a0); }
/* Tab 1 战备倍投 */
.mld-lx-arm { display: flex; align-items: center; gap: 10px; width: 100%; margin-bottom: 8px; padding: 9px 10px; border: 0; border-radius: 10px; background: var(--mld-fill, rgba(247,237,213,0.08)); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); color: var(--mld-cream, #f7edd5); text-align: left; cursor: pointer; transition: transform 90ms cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-arm:active { transform: scale(0.97); }
.mld-lx-arm[data-armed="1"] { box-shadow: inset 0 0 0 1.5px var(--mld-mustard, #e8aa36); background: var(--mld-fill-2, rgba(247,237,213,0.14)); }
.mld-lx-arm-ico { flex: none; display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; padding: 7px; border-radius: 8px; background: var(--mld-navy-d, #101934); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); color: var(--mld-mustard, #e8aa36); }
.mld-lx-arm-main { flex: 1; min-width: 0; }
.mld-lx-arm-name { font: 700 14px/1.3 var(--mld-font); }
.mld-lx-arm-brief { font: 500 12px/1.4 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-arm-cost { flex: none; font: 800 13px/1 var(--mld-num, Rockwell, serif); color: var(--mld-bulb, #ffe6a0); }
.mld-lx-arm-check { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 3px; border-radius: 5px; background: var(--mld-navy-d, #101934); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); color: var(--mld-navy, #1c2b55); transition: background 0.12s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-arm-check svg { opacity: 0; transition: opacity 0.12s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-arm[data-armed="1"] .mld-lx-arm-check { background: var(--mld-mustard, #e8aa36); box-shadow: inset 0 0 0 1.5px var(--mld-bulb, #ffe6a0); }
.mld-lx-arm[data-armed="1"] .mld-lx-arm-check svg { opacity: 1; }
.mld-lx-armtotal { display: flex; justify-content: space-between; align-items: baseline; margin-top: 4px; padding-top: 10px; border-top: 1.5px dashed var(--mld-line-strong, rgba(247,237,213,0.34)); font: 600 13px/1.4 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-armtotal b { font: 800 16px/1 var(--mld-num, Rockwell, serif); color: var(--mld-bulb, #ffe6a0); }
/* Tab 2 旗舰涂装 */
.mld-lx-skin { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; padding: 7px 10px; border-radius: 10px; background: var(--mld-fill, rgba(247,237,213,0.08)); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); }
.mld-lx-skin[data-equipped="1"] { box-shadow: inset 0 0 0 1.5px var(--mld-mustard, #e8aa36); background: var(--mld-fill-2, rgba(247,237,213,0.14)); }
.mld-lx-skin-boat { flex: none; width: 42px; height: 42px; padding: 3px; border-radius: 8px; background: var(--mld-navy-d, #101934); box-shadow: inset 0 0 0 1px var(--mld-line-strong, rgba(247,237,213,0.34)); }
.mld-lx-skin[data-equipped="1"] .mld-lx-skin-boat { box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-lx-skin-main { flex: 1; min-width: 0; }
.mld-lx-skin-name { display: flex; align-items: center; gap: 6px; font: 700 13px/1.3 var(--mld-font); }
.mld-lx-skin-rar { font: 600 11px/1 var(--mld-font); color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-lx-skin[data-rar="legend"] .mld-lx-skin-rar { color: var(--mld-bulb, #ffe6a0); }
.mld-lx-skin[data-rar="epic"] .mld-lx-skin-rar { color: var(--mld-red-lt, #f08a74); }
.mld-lx-skin-stars { display: inline-flex; gap: 1px; }
.mld-lx-skin-stars svg { width: 11px; height: 11px; color: var(--mld-mustard, #e8aa36); }
.mld-lx-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 34px; padding: 0 12px; border: 0; border-radius: 8px; background: var(--mld-fill-2, rgba(247,237,213,0.14)); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); color: var(--mld-cream, #f7edd5); font: 700 12px/1 var(--mld-font); letter-spacing: 0.04em; cursor: pointer; transition: transform 90ms cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-btn:active { transform: scale(0.97); }
.mld-lx-btn:disabled { opacity: 0.55; cursor: default; box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); }
.mld-lx-skin[data-equipped="1"] .mld-lx-btn:disabled { opacity: 0.92; color: var(--mld-bulb, #ffe6a0); box-shadow: inset 0 0 0 1.5px var(--mld-mustard, #e8aa36); }
.mld-lx-btn:disabled:active { transform: none; }
.mld-lx-btn svg { width: 15px; height: 15px; }
.mld-lx-btn-red { background: var(--mld-red, #cf3a2b); box-shadow: 0 2px 0 var(--mld-red-d, #962619); }
.mld-lx-btn-gold { background: var(--mld-mustard, #e8aa36); color: var(--mld-navy, #1c2b55); box-shadow: 0 2px 0 var(--mld-navy-d, #101934); }
.mld-lx-chest { margin-top: 10px; padding: 11px 12px; border-radius: 10px; background: var(--mld-navy-d, #101934); box-shadow: inset 0 0 0 1.5px var(--mld-brass, #cfa14a); }
.mld-lx-chest-head { display: flex; align-items: center; gap: 8px; font: 700 13px/1 var(--mld-font); letter-spacing: 0.06em; }
.mld-lx-chest-head svg { width: 17px; height: 17px; color: var(--mld-brass, #cfa14a); }
.mld-lx-chest-pity { margin-left: auto; font: 600 11px/1 var(--mld-num, Rockwell, serif); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-pity { display: flex; gap: 3px; margin: 8px 0; }
.mld-lx-pity i { flex: 1; height: 5px; border-radius: 2px; background: var(--mld-fill-2, rgba(247,237,213,0.14)); }
.mld-lx-pity i[data-on="1"] { background: var(--mld-mustard, #e8aa36); }
.mld-lx-chest-row { display: flex; align-items: center; gap: 10px; }
.mld-lx-chest-hint { flex: 1; font: 500 11px/1.4 var(--mld-font); color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
.mld-lx-draw { display: flex; align-items: center; gap: 8px; margin-top: 8px; padding: 7px 9px; border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08)); font: 600 12px/1.4 var(--mld-font); color: var(--mld-cream, #f7edd5); }
.mld-lx-draw-boat { flex: none; width: 30px; height: 30px; }
.mld-lx-draw b { color: var(--mld-bulb, #ffe6a0); }
/* Tab 3 海王档案 */
.mld-lx-rankbox { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 10px; background: var(--mld-fill, rgba(247,237,213,0.08)); box-shadow: inset 0 0 0 1px var(--mld-line, rgba(247,237,213,0.16)); }
.mld-lx-rank-ico { flex: none; display: flex; align-items: center; justify-content: center; width: 54px; height: 54px; padding: 12px; border-radius: 10px; background: var(--mld-navy-d, #101934); box-shadow: inset 0 0 0 2px var(--mld-brass, #cfa14a); color: var(--mld-bulb, #ffe6a0); }
.mld-lx-rankmain { flex: 1; min-width: 0; }
.mld-lx-rankname { font: 700 16px/1.3 var(--mld-disp, "Hiragino Sans GB", sans-serif); letter-spacing: 0.1em; }
.mld-lx-ranknext { font: 500 11px/1.5 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-rankbar { height: 7px; margin-top: 5px; border-radius: 4px; background: var(--mld-navy-d, #101934); overflow: hidden; }
.mld-lx-rankbar i { display: block; height: 100%; border-radius: 4px; background: var(--mld-mustard, #e8aa36); transition: width 0.18s cubic-bezier(0.23, 1, 0.32, 1); }
.mld-lx-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 8px; }
.mld-lx-stat { padding: 8px 6px; border-radius: 8px; background: var(--mld-fill, rgba(247,237,213,0.08)); text-align: center; }
.mld-lx-stat b { display: block; font: 800 19px/1.2 var(--mld-num, Rockwell, serif); font-variant-numeric: tabular-nums; color: var(--mld-bulb, #ffe6a0); }
.mld-lx-stat span { font: 600 11px/1.4 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-medals { display: flex; gap: 6px; margin-top: 10px; }
.mld-lx-medal { flex: 1; text-align: center; }
.mld-lx-medal-ico { display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; margin: 0 auto; padding: 10px; border-radius: 50%; background: var(--mld-navy-d, #101934); box-shadow: inset 0 0 0 2px var(--mld-brass, #cfa14a); color: var(--mld-mustard, #e8aa36); }
.mld-lx-medal span { display: block; margin-top: 4px; font: 600 11px/1.3 var(--mld-font); color: var(--mld-on-plate-2, rgba(247,237,213,0.74)); }
.mld-lx-medal[data-owned="0"] { opacity: 0.35; }
.mld-lx-medal[data-owned="0"] .mld-lx-medal-ico { box-shadow: inset 0 0 0 1.5px var(--mld-line-strong, rgba(247,237,213,0.34)); color: var(--mld-on-plate-3, rgba(247,237,213,0.46)); }
/* ── d) 战报票根卡 ── */
.mld-lx-report { position: relative; width: min(520px, 100%); max-height: min(88vh, 620px); overflow-y: auto; padding: 18px 18px 14px; border-radius: 10px; background: var(--mld-rivets, none), var(--mld-cream, #f7edd5); color: var(--mld-navy, #1c2b55); box-shadow: inset 0 0 0 3px var(--mld-navy, #1c2b55), inset 0 0 0 4.5px var(--mld-cream, #f7edd5), inset 0 0 0 6px var(--mld-navy, #1c2b55), var(--mld-shadow-lift, 0 4px 0 #101934, 0 16px 36px rgba(16,25,52,0.34)); -webkit-mask: var(--mld-notch); mask: var(--mld-notch); animation: mld-lx-rise 0.18s cubic-bezier(0.23, 1, 0.32, 1); scrollbar-width: thin; scrollbar-color: var(--mld-brass, #cfa14a) var(--mld-cream-2, #e4d2a8); }
.mld-lx-report::-webkit-scrollbar { width: 8px; }
.mld-lx-report::-webkit-scrollbar-track { background: var(--mld-cream-2, #e4d2a8); border-radius: 4px; }
.mld-lx-report::-webkit-scrollbar-thumb { background: var(--mld-brass, #cfa14a); border-radius: 4px; }
.mld-lx-report-head { padding-right: 96px; }
.mld-lx-report-title { font: 700 17px/1.3 var(--mld-disp, "Hiragino Sans GB", sans-serif); letter-spacing: 0.14em; }
.mld-lx-report-code { margin-top: 3px; font: 600 11px/1 var(--mld-num, Rockwell, serif); color: var(--mld-navy-soft, #47527a); letter-spacing: 0.08em; }
.mld-lx-grade { position: absolute; top: 14px; right: 16px; width: 84px; padding-top: 4px; text-align: center; color: var(--mld-navy, #1c2b55); }
.mld-lx-grade b { display: block; font: 800 34px/1 var(--mld-num, Rockwell, serif); letter-spacing: 0.02em; }
.mld-lx-grade span { display: block; margin-top: 5px; padding-top: 5px; border-top: 1px solid var(--mld-cream-line-strong, rgba(28,43,85,0.34)); font: 700 10px/1 var(--mld-font); letter-spacing: 0.06em; color: var(--mld-navy-soft, #47527a); }
.mld-lx-report-motto { margin-top: 10px; font: 600 14px/1.5 var(--mld-disp, "Hiragino Sans GB", sans-serif); letter-spacing: 0.06em; }
.mld-lx-report-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; margin-top: 12px; }
.mld-lx-cell { padding: 8px 6px; border-radius: 8px; box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong, rgba(28,43,85,0.34)); text-align: center; }
.mld-lx-cell span { display: block; font: 600 11px/1.4 var(--mld-font); color: var(--mld-navy-soft, #47527a); }
.mld-lx-cell b { display: block; font: 800 20px/1.25 var(--mld-num, Rockwell, serif); font-variant-numeric: tabular-nums; }
.mld-lx-cell[data-hot="1"] b { color: var(--mld-red, #cf3a2b); }
.mld-lx-report-medals { margin-top: 10px; font: 700 12px/1.5 var(--mld-font); color: var(--mld-red, #cf3a2b); }
.mld-lx-report-skin { margin-top: 8px; font: 600 12px/1.4 var(--mld-font); color: var(--mld-navy-soft, #47527a); }
.mld-lx-report-actions { display: flex; gap: 8px; margin-top: 14px; }
.mld-lx-report-actions .mld-lx-btn { flex: 1; min-height: 42px; color: var(--mld-navy, #1c2b55); background: var(--mld-cream-fill, rgba(28,43,85,0.07)); box-shadow: inset 0 0 0 1.5px var(--mld-navy, #1c2b55); }
.mld-lx-report-actions .mld-lx-btn-red { flex: 1.5; color: var(--mld-cream, #f7edd5); background: var(--mld-red, #cf3a2b); box-shadow: 0 2px 0 var(--mld-red-d, #962619); }
.mld-lx-report-actions .mld-lx-capkey { margin-left: 6px; color: var(--mld-navy, #1c2b55); box-shadow: inset 0 0 0 1.2px var(--mld-navy, #1c2b55); }
.mld-lx-report-note { min-height: 18px; margin-top: 8px; font: 600 12px/1.4 var(--mld-font); color: var(--mld-navy-soft, #47527a); }
.mld-lx-report-note[data-tone="good"] { color: var(--mld-teal, #1e8b80); }
.mld-lx-report-note[data-tone="bad"] { color: var(--mld-red, #cf3a2b); }
@media (max-width: 560px) {
  .mld-lx-plate { width: 176px; padding: 8px 10px 9px; }
  .mld-lx-time { font-size: 26px; }
  .mld-lx-banner { max-width: calc(100vw - 32px); font-size: 13px; }
  .mld-lx-panel { padding: 12px 12px 10px; }
  .mld-lx-title { font-size: 15px; letter-spacing: 0.08em; }
  .mld-lx-daily { padding: 0 8px; }
  .mld-lx-x { width: 42px; height: 42px; padding: 10px; }
  .mld-lx-stats { grid-template-columns: repeat(2, 1fr); }
  .mld-lx-report { padding: 14px 14px 12px; }
  .mld-lx-report-grid { gap: 5px; }
  .mld-lx-cell b { font-size: 17px; }
  .mld-lx-report-actions { flex-wrap: wrap; }
  .mld-lx-report-actions .mld-lx-btn-red { flex-basis: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-lx-root *, .mld-lx-root *::before, .mld-lx-root *::after { animation: none !important; transition: none !important; }
}
`

// ── DOM HUD ──
const SVG_NS = 'http://www.w3.org/2000/svg'
const RING_LEN = 2 * Math.PI * 20

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
function svgEl(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
  return n
}
function iconSpan(cls: string, svg: string): HTMLSpanElement {
  const s = el('span', cls)
  s.innerHTML = svg
  return s
}
function btn(cls: string, label: string, svg?: string): HTMLButtonElement {
  const b = el('button', cls)
  b.type = 'button'
  if (svg) b.append(iconSpan('', svg))
  if (label) b.append(el('span', '', label))
  return b
}
const retrigger = (n: HTMLElement, cls: string): void => {
  n.classList.remove(cls)
  void n.offsetWidth
  n.classList.add(cls)
}
const todayStr = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const PHASE_WORD: Record<BattleHudState['phase'], string> = { launch: '出港', fight: '交战', home: '回港', still: '泊定' }

export function createLaserHud(cb: LaserHudCallbacks): LaserHud {
  if (typeof document === 'undefined') {
    return {
      setBattle() {},
      setDockBadge() {},
      openArmory() {},
      closeArmory() {},
      armoryOpen: false,
      showReport() {},
      closeReport() {},
      reportOpen: false,
      renderPostcard: () => null,
      dispose() {},
    }
  }
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const root = el('div', 'mld-lx-root mld-ui')
  let disposed = false
  const mount = (): void => {
    if (disposed) return
    const host = document.querySelector<HTMLElement>('.mld-ui .mld-park')
    if (host) {
      root.classList.remove('mld-lx-floating')
      if (root.parentElement !== host) host.append(root)
    } else if (root.parentElement !== document.body) {
      root.classList.add('mld-lx-floating')
      document.body.append(root)
    }
  }

  // ── a) 作战 HUD ──
  const battle = el('div')
  battle.hidden = true
  const vignette = el('div', 'mld-lx-vignette')
  const plate = el('div', 'mld-lx-plate')
  const plateHead = el('div', 'mld-lx-plate-head')
  const timeEl = el('span', 'mld-lx-time', '0')
  const phaseEl = el('span', 'mld-lx-phase', '')
  plateHead.append(timeEl, el('span', 'mld-lx-time-unit', 'S'), phaseEl)
  const hpRow = el('div', 'mld-lx-hp')
  hpRow.hidden = true
  const hpCells = Array.from({ length: 5 }, () => {
    const c = el('i')
    hpRow.append(c)
    return c
  })
  const plateRow = el('div', 'mld-lx-plate-row')
  const rankEl = el('span', 'mld-lx-rank', '第1名')
  const scoreEl = el('span', 'mld-lx-score', '0 分')
  plateRow.append(rankEl, scoreEl)
  const comboEl = el('div', 'mld-lx-combo', '×2')
  comboEl.hidden = true
  const buffs = el('div', 'mld-lx-buffs')
  const tripleBuff = iconSpan('mld-lx-buff mld-lx-buff-triple', ICON.trident)
  const tripleText = el('span', '', '')
  tripleBuff.append(tripleText)
  tripleBuff.hidden = true
  const shieldBuff = iconSpan('mld-lx-buff mld-lx-buff-shield', ICON.shield)
  shieldBuff.append(el('span', '', '金盾'))
  shieldBuff.hidden = true
  buffs.append(tripleBuff, shieldBuff)
  // 玩法卡：挂在战况牌底部，只在出港 + 开战头几秒出现；键位由底栏 / 触屏按钮各自说明，这里只讲怎么得分。
  const guide = el('div', 'mld-lx-guide')
  for (const line of ['开炮打中别的船得分', '开过海面宝物有奖励', '后半场火山喷发，打它分数翻倍']) guide.append(el('p', '', line))
  guide.hidden = true
  plate.append(plateHead, hpRow, plateRow, comboEl, buffs, guide)

  const aim = el('div', 'mld-lx-aim')
  const aimBox = el('div', 'mld-lx-aim-box')
  aimBox.innerHTML = `<svg viewBox="-60 -60 120 120" fill="none" stroke-linecap="round" stroke-linejoin="round"><g class="mld-lx-aim-corners" stroke-width="1.8"><path d="M-46 -30v-16h16M30 -46h16v16M46 30v16h-16M-30 46h-16v-16"/></g><g class="mld-lx-aim-dia" stroke-width="1.8"><rect x="-25" y="-25" width="50" height="50"/></g><g class="mld-lx-aim-mark" stroke-width="2.6"><path d="M-15 -15l8 8M15 -15l-8 8M-15 15l8-8M15 15l-8-8"/></g><circle r="1.8" fill="#cfa14a" stroke="none"/></svg>`
  aim.append(aimBox)
  aim.hidden = true

  const banner = el('div', 'mld-lx-banner', '')
  banner.hidden = true

  const skills = el('div', 'mld-lx-skills')
  const makeSkill = (kind: 'boost' | 'over' | 'fire', icon: string, key: string, word: string): { b: HTMLButtonElement; fill: SVGElement } => {
    const b = el('button', `mld-lx-skill${kind === 'fire' ? ' mld-lx-fire' : ''}`)
    b.type = 'button'
    b.dataset.kind = kind
    b.setAttribute('aria-label', word)
    const svg = svgEl('svg', { viewBox: '0 0 48 48', class: 'mld-lx-ring', fill: 'none' })
    svg.append(svgEl('circle', { cx: '24', cy: '24', r: '20', 'stroke-width': '3', class: 'mld-lx-ring-track' }))
    const fill = svgEl('circle', {
      cx: '24', cy: '24', r: '20', 'stroke-width': '3', 'stroke-linecap': 'round',
      'stroke-dasharray': RING_LEN.toFixed(2), 'stroke-dashoffset': RING_LEN.toFixed(2),
      transform: 'rotate(-90 24 24)', class: 'mld-lx-ring-fill',
    })
    svg.append(fill)
    b.append(svg, iconSpan('mld-lx-skill-ico', icon))
    const cap = el('span', 'mld-lx-skill-cap')
    cap.append(el('span', 'mld-lx-capkey', key), el('span', 'mld-lx-captouch', word))
    b.append(cap)
    skills.append(b)
    return { b, fill }
  }
  const boost = makeSkill('boost', ICON.bolt, 'Shift', '冲刺')
  const over = makeSkill('over', ICON.sun, 'Q', '超载')
  const fire = makeSkill('fire', ICON.trident, 'F', '开炮')
  boost.b.addEventListener('click', () => cb.onBoost())
  over.b.addEventListener('click', () => cb.onOverdrive())
  fire.b.addEventListener('click', () => cb.onFire())
  battle.append(vignette, plate, aim, banner, skills)
  root.append(battle)

  let battleOn = false
  let bKey = ''
  let lastCombo = 0
  let lastHitMark = 0
  const setBattle = (v: BattleHudState | null): void => {
    if (!v || !v.active) {
      guide.hidden = true
      battle.hidden = true
      battleOn = false
      bKey = ''
      lastCombo = 0
      lastHitMark = 0
      return
    }
    mount()
    battle.hidden = false
    battleOn = true
    dock.hidden = true
    const t = Math.max(0, Math.ceil(Number.isFinite(v.timeLeft) ? v.timeLeft : 0))
    const hpOn = v.erupting ? Math.ceil(clamp01(v.volcanoMaxHp > 0 ? v.volcanoHp / v.volcanoMaxHp : 0) * 5) : 0
    const tripleS = v.tripleLeft > 0 ? Math.ceil(v.tripleLeft) : 0
    guide.hidden = !v.guide
    const key = `${t}|${v.phase}|${v.erupting}|${hpOn}|${v.rank}|${v.score}|${v.combo}|${tripleS}|${v.shieldOn}|${v.locked}|${v.banner ?? ''}`
    if (key !== bKey) {
      bKey = key
      timeEl.textContent = String(t)
      phaseEl.textContent = PHASE_WORD[v.phase] ?? ''
      plate.dataset.erupt = v.erupting ? '1' : '0'
      hpRow.hidden = !v.erupting
      hpCells.forEach((c, i) => { c.dataset.on = i < hpOn ? '1' : '0' })
      rankEl.textContent = `第${Math.max(1, nat(v.rank))}名`
      scoreEl.textContent = `${fmt(v.score)} 分`
      comboEl.hidden = v.combo < 2
      comboEl.textContent = `×${nat(v.combo)}`
      tripleBuff.hidden = tripleS <= 0
      tripleText.textContent = `三叉 ${tripleS}s`
      shieldBuff.hidden = !v.shieldOn
      aim.hidden = v.phase !== 'fight'
      aim.dataset.lock = v.locked ? '1' : '0'
      if (v.banner) {
        if (banner.hidden || banner.textContent !== v.banner) {
          banner.textContent = v.banner
          banner.hidden = false
          retrigger(banner, 'mld-lx-banner')
        }
      } else {
        banner.hidden = true
      }
      if (v.combo > lastCombo && v.combo >= 2) retrigger(comboEl, 'mld-lx-pop')
    }
    boost.fill.setAttribute('stroke-dashoffset', (RING_LEN * (1 - clamp01(v.boostRatio))).toFixed(2))
    over.fill.setAttribute('stroke-dashoffset', (RING_LEN * (1 - clamp01(v.charge / 100))).toFixed(2))
    boost.b.disabled = !v.boostReady
    over.b.disabled = clamp01(v.charge / 100) < 1
    over.b.dataset.full = v.charge >= 100 ? '1' : '0'
    vignette.style.opacity = (clamp01(v.hitFlash) * 0.9).toFixed(3)
    if (v.hitMark > lastHitMark && v.hitMark > 0) retrigger(aimBox, 'mld-lx-hit')
    lastCombo = v.combo
    lastHitMark = v.hitMark
  }

  // ── b) 码头轻量单行提示条 ──
  const dock = el('button', 'mld-lx-dock mld-ui')
  dock.type = 'button'
  dock.hidden = true
  dock.setAttribute('aria-label', '船坞改装')
  const dockTxt = el('span', 'mld-lx-dock-txt')
  const dockBal = el('span', 'mld-lx-dock-bal', '0')
  dockTxt.append(el('span', 'mld-lx-dock-name', '船坞'), dockBal)
  const dockDot = el('span', 'mld-lx-dock-dot')
  dockDot.hidden = true
  dock.append(iconSpan('mld-lx-dock-seal', ICON.anchor), dockTxt, el('span', 'mld-lx-capkey', 'B'), dockDot)
  dock.addEventListener('click', () => openArmory())
  root.append(dock)
  let dockWanted = false
  let armoryOpen = false
  let reportOpen = false
  const syncDock = (): void => {
    dock.hidden = !dockWanted || battleOn || armoryOpen || reportOpen
  }
  const setDockBadge = (s: DockPromptState): void => {
    dockWanted = s.visible
    if (!s.visible || battleOn || armoryOpen || reportOpen) {
      dock.hidden = true
      return
    }
    mount()
    dock.hidden = false
    dockBal.textContent = `${fmt(s.balance)} 券`
    dockDot.hidden = !s.dailyReady
    dock.title = `${s.skinName} · 已选 ${nat(s.armedCount)} 项加成`
  }

  // ── 弹窗骨架；Esc 统一由园区按键仲裁（keys.ts panel.close）关，这里不再自挂监听（会与宿主双响）。 ──
  const onKey = (_e: KeyboardEvent): void => {}
  const bindEsc = (): void => {}
  const unbindEsc = (): void => {}

  // ── c) 船坞军械库 ──
  const armoryScrim = el('div', 'mld-lx-scrim mld-ui')
  armoryScrim.hidden = true
  const armoryPanel = el('div', 'mld-lx-panel')
  armoryPanel.setAttribute('role', 'dialog')
  armoryPanel.setAttribute('aria-label', '镭射战船船坞军械库')
  const armoryHead = el('div', 'mld-lx-head')
  const armoryTitle = el('div', 'mld-lx-title')
  armoryTitle.append(iconSpan('', ICON.anchor), el('span', '', '镭射战船 · 船坞'))
  const balSeal = iconSpan('mld-lx-balance', ICON.ticket)
  const balNum = el('span', '', '0')
  balSeal.append(balNum)
  const dailyBtn = btn('mld-lx-daily', `领 +${DAILY_BONUS} 券`)
  const armoryX = btn('mld-lx-x', '')
  armoryX.innerHTML = ICON.close
  armoryX.setAttribute('aria-label', '关闭船坞')
  armoryHead.append(armoryTitle, balSeal, dailyBtn, armoryX)
  const tabBar = el('div', 'mld-lx-tabs')
  tabBar.setAttribute('role', 'tablist')
  const TABS: readonly { readonly id: ArmoryTab; readonly name: string }[] = [
    { id: 'loadout', name: '加成' },
    { id: 'skins', name: '涂装' },
    { id: 'profile', name: '战绩' },
  ]
  let tab: ArmoryTab = 'loadout'
  const tabBtns = TABS.map(t => {
    const b = el('button', 'mld-lx-tab', t.name)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.addEventListener('click', () => {
      tab = t.id
      renderArmory()
    })
    tabBar.append(b)
    return b
  })
  const page = el('div', 'mld-lx-page')
  const armoryNote = el('div', 'mld-lx-note')
  armoryPanel.append(armoryHead, tabBar, page, armoryNote)
  armoryScrim.append(armoryPanel)
  armoryScrim.addEventListener('click', e => {
    if (e.target === armoryScrim) closeArmory()
  })
  armoryX.addEventListener('click', () => closeArmory())
  root.append(armoryScrim)

  const note = (msg: string, tone: 'good' | 'bad' | '' = ''): void => {
    armoryNote.textContent = msg
    if (tone) armoryNote.dataset.tone = tone
    else delete armoryNote.dataset.tone
  }
  let drawResult: DrawResult | null = null
  const ARM_ICO: Record<LoadoutKey, string> = { bountyBet: ICON.ticket, startOverdrive: ICON.sun, startTriple: ICON.trident }

  function renderLoadout(p: LaserProfile): void {
    const wrap = el('div')
    let total = 0
    for (const l of LOADOUTS) {
      const armed = p.armed[l.key] === true
      if (armed) total += l.cost
      const row = el('button', 'mld-lx-arm')
      row.type = 'button'
      row.dataset.armed = armed ? '1' : '0'
      row.setAttribute('aria-pressed', armed ? 'true' : 'false')
      row.append(iconSpan('mld-lx-arm-ico', ARM_ICO[l.key]))
      const main = el('span', 'mld-lx-arm-main')
      main.append(el('span', 'mld-lx-arm-name', l.name), el('br'), el('span', 'mld-lx-arm-brief', l.brief))
      row.append(main, el('span', 'mld-lx-arm-cost', `${l.cost} 券`), iconSpan('mld-lx-arm-check', ICON.check))
      row.addEventListener('click', () => {
        cb.onToggleArm(l.key)
        renderArmory()
      })
      wrap.append(row)
    }
    const foot = el('div', 'mld-lx-armtotal')
    foot.append(el('span', '', total > 0 ? '下一局出港时扣券' : '不选也能免费开'))
    if (total > 0) foot.append(el('b', '', `${total} 券`))
    wrap.append(foot)
    page.replaceChildren(wrap)
  }

  function renderSkins(p: LaserProfile): void {
    const wrap = el('div')
    for (const s of SKINS) {
      const owned = p.ownedSkins.includes(s.id)
      const equipped = p.equippedSkin === s.id
      const row = el('div', 'mld-lx-skin')
      row.dataset.equipped = equipped ? '1' : '0'
      row.dataset.rar = s.rarity
      row.append(iconSpan('mld-lx-skin-boat', boatSvg(s.id)))
      const main = el('div', 'mld-lx-skin-main')
      const name = el('div', 'mld-lx-skin-name', s.name)
      name.append(el('span', 'mld-lx-skin-rar', s.rarityLabel))
      const stars = nat(p.skinStars[s.id])
      if (stars > 0) {
        const starBox = el('span', 'mld-lx-skin-stars')
        for (let i = 0; i < Math.min(5, stars); i++) starBox.append(iconSpan('', ICON.star))
        name.append(starBox)
      }
      main.append(name, el('div', 'mld-lx-arm-brief', s.tagline))
      row.append(main)
      const b = btn('mld-lx-btn', equipped ? '装备中' : owned ? '装备' : `${s.cost} 券直购`)
      if (equipped) b.disabled = true
      b.addEventListener('click', () => {
        const res = cb.onEquipOrBuy(s.id)
        if (res.ok) {
          note(res.bought ? `已购入并装备「${s.name}」` : `已装备「${s.name}」`, 'good')
          cb.onSkinChanged?.(s.id)
        } else {
          note(`奖券不足，还差 ${nat(res.need ?? 0)} 券`, 'bad')
        }
        renderArmory()
      })
      row.append(b)
      wrap.append(row)
    }
    // 海神盲盒
    const chest = el('div', 'mld-lx-chest')
    const chestHead = el('div', 'mld-lx-chest-head')
    chestHead.append(iconSpan('', ICON.chest), el('span', '', '盲盒'), el('span', 'mld-lx-chest-pity', `保底 ${nat(p.pity)}/${CHEST_PITY}`))
    const pityRow = el('div', 'mld-lx-pity')
    for (let i = 0; i < CHEST_PITY; i++) {
      const c = el('i')
      c.dataset.on = i < nat(p.pity) ? '1' : '0'
      pityRow.append(c)
    }
    const chestRow = el('div', 'mld-lx-chest-row')
    chestRow.append(el('span', 'mld-lx-chest-hint', `${CHEST_PITY} 抽内必出「皇家海王鎏金号」· 抽到重复返券`))
    const drawBtn = btn('mld-lx-btn mld-lx-btn-red', `${CHEST_COST} 券抽一次`)
    drawBtn.addEventListener('click', () => {
      const res = cb.onDrawChest()
      if (!res.ok) {
        note(`奖券不足，还差 ${nat(res.need ?? 0)} 券`, 'bad')
      } else {
        drawResult = res
        if (res.skin) {
          cb.onSkinChanged?.(res.skin.id)
          note(res.pityTriggered ? '保底出货：皇家海王鎏金号' : '开箱成功', 'good')
        }
      }
      renderArmory()
    })
    chestRow.append(drawBtn)
    chest.append(chestHead, pityRow, chestRow)
    if (drawResult?.ok && drawResult.skin) {
      const strip = el('div', 'mld-lx-draw')
      strip.append(iconSpan('mld-lx-draw-boat', boatSvg(drawResult.skin.id)))
      const txt = el('span')
      txt.append(el('b', '', `${drawResult.skin.name} · ${drawResult.skin.rarityLabel}`))
      txt.append(el('span', '', drawResult.isNew ? ' 新旗舰入坞' : ` 重复升星 ${nat(drawResult.star ?? 0)} · 返 ${nat(drawResult.duplicateRefund ?? 0)} 券`))
      strip.append(txt)
      chest.append(strip)
    }
    wrap.append(chest)
    page.replaceChildren(wrap)
  }

  function renderProfile(p: LaserProfile): void {
    const wrap = el('div')
    const rank = rankOfScore(p.careerScore)
    const next = nextRankOfScore(p.careerScore)
    const box = el('div', 'mld-lx-rankbox')
    box.append(iconSpan('mld-lx-rank-ico', ICON.crown))
    const main = el('div', 'mld-lx-rankmain')
    main.append(el('div', 'mld-lx-rankname', `${rank.name} · 生涯 ${fmt(p.careerScore)} 分`))
    main.append(el('div', 'mld-lx-ranknext', next ? `距「${next.name}」还差 ${fmt(next.minScore - p.careerScore)} 分` : '南洋之巅，海王无双'))
    const bar = el('div', 'mld-lx-rankbar')
    const fill = el('i')
    const ratio = next ? clamp01((p.careerScore - rank.minScore) / Math.max(1, next.minScore - rank.minScore)) : 1
    fill.style.width = `${(ratio * 100).toFixed(1)}%`
    bar.append(fill)
    main.append(bar)
    box.append(main)
    wrap.append(box)
    const stats = el('div', 'mld-lx-stats')
    for (const [label, value] of [
      ['最高分', fmt(p.bestScore)],
      ['总胜场', fmt(p.wins)],
      ['最高连击', `×${nat(p.bestCombo)}`],
      ['击破火山', fmt(p.totalVolcanoKills)],
    ] as const) {
      const cell = el('div', 'mld-lx-stat')
      cell.append(el('b', '', value), el('span', '', label))
      stats.append(cell)
    }
    wrap.append(stats)
    const medals = el('div', 'mld-lx-medals')
    for (const m of MEDALS) {
      const owned = p.medals.includes(m.id)
      const slot = el('div', 'mld-lx-medal')
      slot.dataset.owned = owned ? '1' : '0'
      slot.title = m.desc
      slot.append(iconSpan('mld-lx-medal-ico', ICON.medal), el('span', '', m.name))
      medals.append(slot)
    }
    wrap.append(medals)
    page.replaceChildren(wrap)
  }

  function renderArmory(): void {
    const p = cb.getProfile()
    const balance = cb.getBalance()
    balNum.textContent = fmt(balance)
    const dailyReady = p.dailyBonusDay !== todayStr()
    dailyBtn.disabled = !dailyReady
    dailyBtn.textContent = dailyReady ? `领 +${DAILY_BONUS} 券` : '今日已领'
    tabBtns.forEach((b, i) => {
      b.setAttribute('aria-selected', TABS[i]!.id === tab ? 'true' : 'false')
    })
    if (tab === 'loadout') renderLoadout(p)
    else if (tab === 'skins') renderSkins(p)
    else renderProfile(p)
  }

  dailyBtn.addEventListener('click', () => {
    const res = cb.onClaimDaily()
    note(res.ok ? `今日奖券 +${nat(res.gained)} 券` : '今天已经领过了', res.ok ? 'good' : '')
    renderArmory()
  })

  function openArmory(which: ArmoryTab = 'loadout'): void {
    closeReport()
    mount()
    tab = which
    armoryOpen = true
    armoryScrim.hidden = false
    syncDock()
    drawResult = null
    note('')
    renderArmory()
    bindEsc()
  }
  function closeArmory(): void {
    if (!armoryOpen) return
    armoryOpen = false
    armoryScrim.hidden = true
    syncDock()
    unbindEsc()
  }

  // ── d) 珐琅航海战报卡 ──
  const reportScrim = el('div', 'mld-lx-scrim mld-ui')
  reportScrim.hidden = true
  const report = el('div', 'mld-lx-report')
  report.setAttribute('role', 'dialog')
  report.setAttribute('aria-label', '珐琅航海战报')
  const reportHead = el('div', 'mld-lx-report-head')
  reportHead.append(el('div', 'mld-lx-report-title', '珐琅航海战报'))
  const reportCode = el('div', 'mld-lx-report-code', '')
  reportHead.append(reportCode)
  const gradeBadge = el('div', 'mld-lx-grade')
  const gradeText = el('b', '', 'B')
  const gradeRank = el('span', '', '')
  gradeBadge.append(gradeText, gradeRank)
  const mottoEl = el('div', 'mld-lx-report-motto', '')
  const grid = el('div', 'mld-lx-report-grid')
  const cellEls = ['命中', '战绩分', '最高连击', '击败舰长', '获颁奖券', '赏金收益'].map(label => {
    const cell = el('div', 'mld-lx-cell')
    const value = el('b', '', '0')
    cell.append(el('span', '', label), value)
    grid.append(cell)
    return { cell, value }
  })
  const medalsEl = el('div', 'mld-lx-report-medals', '')
  medalsEl.hidden = true
  const skinEl = el('div', 'mld-lx-report-skin', '')
  const actions = el('div', 'mld-lx-report-actions')
  const saveBtn = btn('mld-lx-btn mld-lx-btn-red', '保存炫耀明信片', ICON.save)
  const dockBtn = btn('mld-lx-btn', '船坞改装', ICON.wrench)
  const closeBtn = btn('mld-lx-btn', '关闭')
  closeBtn.append(el('span', 'mld-lx-capkey', 'F'))
  actions.append(saveBtn, dockBtn, closeBtn)
  const reportNote = el('div', 'mld-lx-report-note', '')
  report.append(reportHead, gradeBadge, mottoEl, grid, medalsEl, skinEl, actions, reportNote)
  reportScrim.append(report)
  reportScrim.addEventListener('click', e => {
    if (e.target === reportScrim) closeReport()
  })
  root.append(reportScrim)

  let memento: LaserMemento | null = null
  const rNote = (msg: string, tone: 'good' | 'bad' | '' = ''): void => {
    reportNote.textContent = msg
    if (tone) reportNote.dataset.tone = tone
    else delete reportNote.dataset.tone
  }
  const renderPostcard = (m: LaserMemento, srcCanvas?: HTMLCanvasElement | null): HTMLCanvasElement | null => {
    const src = srcCanvas === undefined ? cb.captureCanvas?.() ?? null : srcCanvas
    return renderLaserPostcard(m, src)
  }

  saveBtn.addEventListener('click', () => {
    if (!memento) return
    const canvas = renderPostcard(memento)
    if (!canvas) {
      rNote('当前环境无法生成明信片', 'bad')
      return
    }
    try {
      const url = canvas.toDataURL('image/png')
      const a = el('a')
      a.href = url
      a.download = `笑满天镭射战报-${memento.grade}-${memento.code}.png`
      document.body.append(a)
      a.click()
      a.remove()
      rNote('明信片已保存 · 1080×1440，去晒战绩吧', 'good')
    } catch {
      rNote('保存失败，请重试', 'bad')
    }
  })
  dockBtn.addEventListener('click', () => {
    closeReport()
    openArmory('skins')
  })
  closeBtn.addEventListener('click', () => closeReport())

  function showReport(m: LaserMemento): void {
    closeArmory()
    mount()
    memento = m
    reportOpen = true
    reportScrim.hidden = false
    syncDock()
    reportCode.textContent = `${m.code} · ${m.dateStr}`
    gradeText.textContent = m.grade
    gradeRank.textContent = m.rankName
    mottoEl.textContent = `「${m.motto}」`
    const values = [fmt(m.hits), fmt(m.score), `×${nat(m.maxCombo)}`, `${Math.min(100, nat(m.beatPct))}%`, `+${nat(m.reward)}`, nat(m.bountyWon) > 0 ? `+${nat(m.bountyWon)}` : '—']
    cellEls.forEach((c, i) => {
      c.value.textContent = values[i]!
      c.cell.dataset.hot = i >= 4 && nat(i === 4 ? m.reward : m.bountyWon) > 0 ? '1' : '0'
    })
    const newNames = m.newMedals.map(id => MEDALS.find(x => x.id === id)?.name ?? id)
    medalsEl.hidden = newNames.length === 0
    medalsEl.textContent = newNames.length > 0 ? `新授勋章 · ${newNames.join(' · ')}` : ''
    skinEl.textContent = `旗舰 · ${m.skinName} · 第${Math.max(1, nat(m.rank))}名`
    rNote('')
    bindEsc()
  }
  function closeReport(): void {
    if (!reportOpen) return
    reportOpen = false
    reportScrim.hidden = true
    syncDock()
    unbindEsc()
  }

  mount()

  return {
    setBattle(s) {
      if (disposed) return
      setBattle(s)
    },
    setDockBadge(s) {
      if (disposed) return
      setDockBadge(s)
    },
    openArmory(tab) {
      if (disposed) return
      openArmory(tab)
    },
    closeArmory,
    get armoryOpen() {
      return armoryOpen
    },
    showReport(m) {
      if (disposed) return
      showReport(m)
    },
    closeReport,
    get reportOpen() {
      return reportOpen
    },
    renderPostcard,
    dispose() {
      disposed = true
      armoryOpen = false
      reportOpen = false
      battleOn = false
      document.removeEventListener('keydown', onKey, true)
      root.remove()
      if (ownStyle) style?.remove()
    },
  }
}