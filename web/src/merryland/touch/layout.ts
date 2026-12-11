// 笑满天触屏「键位」自定义：纯数据（读存 / 清洗 / 转 CSS 变量），可单测。
// 竖屏 p、横屏 l 各存一套位置与尺寸（同一偏移在两种朝向下意义不同）；透明度全局一份。
// 偏移 dx 右正、dy 上正（px，相对默认位），尺寸 s 为倍率；CSS 用外边距挪位（见 merryland-ui.css 触屏段）。

export const TK_STORE = 'glol.mld.touchLayout.v1'
export type TkId = 'stick' | 'act' | 'cam' | 'arc'
export type TkOrient = 'p' | 'l'
export const TK_IDS: readonly TkId[] = ['stick', 'act', 'cam', 'arc']
/** 每个控件靠哪条边锚定（决定 dx 写到 margin-left 还是 margin-right）。 */
export const TK_ANCHOR: Readonly<Record<TkId, 'left' | 'right'>> = { stick: 'left', act: 'right', cam: 'right', arc: 'right' }
export const TK_LABEL: Readonly<Record<TkId, string>> = { stick: '摇杆', act: '互动键', cam: '乘坐视角', arc: '快捷键' }
export const TK_S_MIN = 0.8
export const TK_S_MAX = 1.4
/** 按朝向封顶：竖屏 390 宽，摇杆过 1.1 会撞右拇指弧「视角」键（ring.ts 全档扫过，1.1 是其余三项任意档都留 ≥ 8px 的最大档）。 */
export const TK_S_CAP: Readonly<Record<TkOrient, Partial<Record<TkId, number>>>> = { p: { stick: 1.1 }, l: {} }
export const tkSMax = (o: TkOrient, id: TkId): number => TK_S_CAP[o][id] ?? TK_S_MAX
export const TK_ALPHA_MIN = 0.35
export const TK_OFF_MAX = 900

export interface TkItem {
  readonly dx: number
  readonly dy: number
  readonly s: number
}
export type TkSet = Readonly<Record<TkId, TkItem>>
export interface TkLayout {
  readonly v: 1
  readonly alpha: number
  readonly p: TkSet
  readonly l: TkSet
}

const ITEM0: TkItem = { dx: 0, dy: 0, s: 1 }
const set0 = (): TkSet => ({ stick: ITEM0, act: ITEM0, cam: ITEM0, arc: ITEM0 })

export function defaultLayout(): TkLayout {
  return { v: 1, alpha: 1, p: set0(), l: set0() }
}

const num = (v: unknown, lo: number, hi: number, d: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return d
  return Math.min(hi, Math.max(lo, n))
}
const r2 = (v: number) => Math.round(v * 100) / 100

export function sanitizeItem(raw: unknown, sMax: number = TK_S_MAX): TkItem {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    dx: Math.round(num(o.dx, -TK_OFF_MAX, TK_OFF_MAX, 0)),
    dy: Math.round(num(o.dy, -TK_OFF_MAX, TK_OFF_MAX, 0)),
    s: r2(num(o.s, TK_S_MIN, sMax, 1)),
  }
}

function sanitizeSet(raw: unknown, or: TkOrient): TkSet {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const it = (id: TkId) => sanitizeItem(o[id], tkSMax(or, id))
  return { stick: it('stick'), act: it('act'), cam: it('cam'), arc: it('arc') }
}

/** 任意输入 → 合法布局（坏字段回默认、越界夹住）。 */
export function sanitizeLayout(raw: unknown): TkLayout {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  if (o.v !== 1) return defaultLayout()
  return { v: 1, alpha: r2(num(o.alpha, TK_ALPHA_MIN, 1, 1)), p: sanitizeSet(o.p, 'p'), l: sanitizeSet(o.l, 'l') }
}

export function isDefaultLayout(l: TkLayout): boolean {
  if (l.alpha !== 1) return false
  for (const o of ['p', 'l'] as const) {
    for (const id of TK_IDS) {
      const it = l[o][id]
      if (it.dx !== 0 || it.dy !== 0 || it.s !== 1) return false
    }
  }
  return true
}

export const orientOf = (w: number, h: number): TkOrient => (h >= w ? 'p' : 'l')

/** 布局 → 写到 .mld-park 的 CSS 变量（全部给值，默认也给，便于整体覆盖）。 */
export function layoutVars(l: TkLayout, o: TkOrient): Record<string, string> {
  const out: Record<string, string> = { '--mld-tk-alpha': String(l.alpha) }
  for (const id of TK_IDS) {
    const it = l[o][id]
    const h = TK_ANCHOR[id] === 'left' ? it.dx : -it.dx
    out[`--mld-tk-${id}-h`] = `${h}px`
    out[`--mld-tk-${id}-v`] = `${it.dy}px`
    out[`--mld-tk-${id}-s`] = String(it.s)
  }
  return out
}

export function withItem(l: TkLayout, o: TkOrient, id: TkId, it: Partial<TkItem>): TkLayout {
  const next = sanitizeItem({ ...l[o][id], ...it }, tkSMax(o, id))
  return { ...l, [o]: { ...l[o], [id]: next } } as TkLayout
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const storeOf = (s?: Store | null): Store | null => {
  if (s !== undefined) return s
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function loadLayout(s?: Store | null): TkLayout {
  const st = storeOf(s)
  if (!st) return defaultLayout()
  try {
    const raw = st.getItem(TK_STORE)
    return raw ? sanitizeLayout(JSON.parse(raw)) : defaultLayout()
  } catch {
    return defaultLayout()
  }
}

/** 存盘；默认布局直接删键。返回是否成功。 */
export function saveLayout(l: TkLayout, s?: Store | null): boolean {
  const st = storeOf(s)
  if (!st) return false
  try {
    const clean = sanitizeLayout(l)
    if (isDefaultLayout(clean)) st.removeItem(TK_STORE)
    else st.setItem(TK_STORE, JSON.stringify(clean))
    return true
  } catch {
    return false
  }
}
