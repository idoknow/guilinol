// 笑满天触屏右拇指区几何（纯函数，无依赖，Node 单测可 import）：互动键圆心 → 弧形快捷键 / 情境键 / 乘坐视角板。
// 横屏乘坐视角板贴互动键左侧（12-10：原位在弧形左外、压魔术城堡舞台），乘坐情境键首格挪到视角板左侧。
// style.ts 的 CSS 公式用这里的常数拼（同一份数）；touch.test.mjs 用 ringGeom() 把互动键 / 快捷键 / 视角板 / 摇杆
// 0.8–1.4 全部尺寸档、竖屏 390×844 与横屏 844×390 扫一遍：同屏键两两 ≥ RING.gap、离屏幕下沿 ≥ RING.edge、可点区 ≥ 44px。

export const RING = {
  /** 同屏两键（含视角板）最小间距，px。 */
  gap: 8,
  /** 键离屏幕下沿（安全区内）最小距离，px。 */
  edge: 8,
  /** 弧键直径 = max(keyMin, keyBase × 快捷键倍率)。 */
  keyMin: 48,
  keyBase: 54,
  /** 互动键直径基数（× 互动键倍率）。 */
  act: 72,
  /** 弧半径 = max(互动键半径 + armPad + 弧键半径, (弧键直径 + gap) / armChord)：前者让弧离互动键 armPad，后者让相隔 45° 的两弧键仍留 gap。 */
  armPad: 10,
  /** 45° 弦长 / 半径 = 2 sin 22.5° = 0.76537，向下取 4 位（半径略大，间距只多不少）。 */
  armChord: 0.7653,
  /** 横屏步行情境键离互动键圆心的半径倍数（195° 方位）；竖屏改走外圈 120°（半径 = 弧半径 + 弧键直径 + gap，正好让开空格键）。 */
  walkK: 1.5,
  /** 乘坐视角板：两键各 camKeyW × camKeyH（× 视角板倍率），板内边距 camPad、键间 camGap。 */
  camKeyW: 56,
  camKeyH: 60,
  camPad: 6,
  camGap: 2,
} as const

/** 120° 格竖向分量（sin 60°，取 0.866：比真值略小，判让位只会更保守；CSS 同用这个数）。 */
export const RING_SIN60 = 0.866
/** CSS 无条件分支：「− max(0, 竖向余量) × CAM_STEP」让余量 ≥ 0.2px 时让位项压到负数、max() 落选（余量更小时是一段连续过渡）。ring.ts 照抄同一式。 */
export const CAM_STEP = 1000

/** 视角板宽 / 高（px，× 视角板倍率）。 */
export const camW = (s: number) => 2 * RING.camKeyW * s + RING.camGap + 2 * RING.camPad
export const camH = (s: number) => RING.camKeyH * s + 2 * RING.camPad

/** 三种版式：p 竖屏；l 横屏矮屏（高 ≤ 480，手机横屏）；lt 横屏高屏（平板横屏）。 */
export type RingRegime = 'p' | 'l' | 'lt'

export interface RingBase {
  /** 互动键默认右距 / 底距（px，不含安全区）。 */
  readonly actR: number
  readonly actB: number
  /** 视角板默认右距 / 底距。 */
  readonly camR: number
  readonly camB: number
  /** 视角板让位方向：h = 横屏，板贴互动键左侧、离 120° 格不够就往左让；v = 竖屏，板在弧上方、往上让。 */
  readonly camYield: 'h' | 'v'
  /** 摇杆默认左距 / 底距 / 直径基数。 */
  readonly stickL: number
  readonly stickB: number
  readonly stick: number
  /** 乘坐中情境键槽位：数 = 借弧位（度，0° = 右、90° = 上）；cam = 视角板左侧、与互动键圆心同高。 */
  readonly flow: readonly [number | 'cam', number]
  /** 步行情境键：low = 195° × walkK 贴底（横屏宽裕）；outer = 120° 外圈（竖屏窄，195° 会撞大摇杆）。 */
  readonly walk: 'low' | 'outer'
}

/** 与 merryland-ui.css 触屏段默认位一致（改那边要同步这里）。
 *  横屏视角板底距比互动键低 1px：默认档板顶 + gap 恰好低于 120° 格（余 0.16px），不触发让位，板就贴着互动键。 */
export const RING_BASE: Readonly<Record<RingRegime, RingBase>> = {
  p: { actR: 28, actB: 50, camR: 28, camB: 202, camYield: 'v', stickL: 22, stickB: 30, stick: 124, flow: [120, 75], walk: 'outer' },
  l: { actR: 26, actB: 32, camR: 106, camB: 31, camYield: 'h', stickL: 18, stickB: 16, stick: 108, flow: ['cam', 120], walk: 'low' },
  lt: { actR: 28, actB: 50, camR: 108, camB: 49, camYield: 'h', stickL: 22, stickB: 30, stick: 124, flow: ['cam', 120], walk: 'low' },
}

/** 步行弧三键方位：视角 165°、空格情境 120°、地图 75°（12-09 起 DOM 只建「浮空」120°；视角 / 地图两格留作步行情境键与 75° 左挪的保守量）。 */
export const ARC_DEG = { view: 165, space: 120, map: 75 } as const
/** 步行情境键方位：横屏贴底 / 竖屏外圈。 */
export const WALK_CTX_DEG = 195
export const WALK_CTX_OUTER_DEG = 120

export interface RingScale {
  readonly act: number
  readonly arc: number
  readonly cam: number
  readonly stick: number
}

export interface Box {
  readonly id: string
  /** 左距 / 底距 / 宽 / 高（px，视口坐标：x 从左、y 从下）。 */
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  /** 圆形键（间距按圆算）。 */
  readonly round?: boolean
}

export interface RingGeom {
  /** 弧键直径、弧半径、互动键圆心（右距 / 底距）。 */
  readonly b: number
  readonly r: number
  readonly cr: number
  readonly cb: number
  /** 弧组整体左挪量（75° 键贴右沿时；0 = 原位）。 */
  readonly nudge: number
  /** 视角板让位后的右距 / 底距。 */
  readonly camR: number
  readonly camB: number
  readonly act: Box
  readonly stick: Box
  readonly cam: Box
  readonly arc: readonly Box[]
  readonly walkCtx: Box
  readonly flowCtx: readonly Box[]
}

const rad = (d: number) => (d * Math.PI) / 180

/** 弧键直径（px）。 */
export const ringKey = (arcS: number) => Math.max(RING.keyMin, RING.keyBase * arcS)
/** 弧半径（px）。 */
export const ringArm = (actS: number, arcS: number) => {
  const b = ringKey(arcS)
  return Math.max((RING.act / 2) * actS + RING.armPad + b / 2, (b + RING.gap) / RING.armChord)
}

/** 步行情境键贴底时的上抬量（同时等量外推，让它离「视角」键仍 ≥ gap）：0 = 不贴底，原位。 */
export function walkLift(cb: number, r: number, b: number): number {
  const ky = RING.walkK * Math.sin(rad(WALK_CTX_DEG))
  return Math.max(0, RING.edge - cb - r * ky + b / 2)
}

/** 弧组（快捷键 + 情境键）整体左挪量：互动键小、快捷键大时 75° 键会探出右沿，整组左挪到离右沿 ≥ edge（相对位置不变）。 */
export function ringNudge(cr: number, r: number, b: number): number {
  return Math.max(0, RING.edge - (cr - r * Math.cos(rad(ARC_DEG.map)) - b / 2))
}

/** 视角板让位。
 *  横屏：板贴互动键左侧（右距 ≥ 互动键左沿 + gap）；板顶 + gap 若高过 120° 格（编辑态「浮空」/ 乘坐次格情境键）底沿，
 *  板右沿再退到该格左沿外 gap（按外接方框算，保守）。竖屏：板底距 ≥ 弧最高键（75°）上沿 + gap。 */
export function camYield(g: Pick<RingGeom, 'b' | 'r' | 'cr' | 'cb' | 'nudge'>, base: RingBase, camS = 1): { camR: number; camB: number } {
  if (base.camYield === 'h') {
    const adj = 2 * g.cr - base.actR + RING.gap
    const clear = g.cb + g.r * RING_SIN60 - g.b / 2 - (base.camB + camH(camS) + RING.gap)
    const off120 = g.cr + g.nudge + g.r * 0.5 + g.b / 2 + RING.gap - Math.max(0, clear) * CAM_STEP
    return { camR: Math.max(base.camR, adj, off120), camB: base.camB }
  }
  return { camR: base.camR, camB: Math.max(base.camB, g.cb + g.r * Math.sin(rad(ARC_DEG.map)) + g.b / 2 + RING.gap) }
}

/** 给定视口与各控件倍率，算全部默认位（未拖动）下的键框。 */
export function ringGeom(vw: number, vh: number, regime: RingRegime, s: RingScale): RingGeom {
  const base = RING_BASE[regime]
  const b = ringKey(s.arc)
  const r = ringArm(s.act, s.arc)
  const half = (RING.act / 2) * s.act
  const cr = base.actR + half
  const cb = base.actB + half
  const nudge = ringNudge(cr, r, b)
  const at = (id: string, deg: number, k = 1, lift = 0): Box => {
    const fromR = cr + nudge - r * k * Math.cos(rad(deg)) + lift
    const fromB = cb + r * k * Math.sin(rad(deg)) + lift
    return { id, x: vw - fromR - b / 2, y: fromB - b / 2, w: b, h: b, round: true }
  }
  const { camR, camB } = camYield({ b, r, cr, cb, nudge }, base, s.cam)
  const cw = camW(s.cam)
  const ch = camH(s.cam)
  const flowAt = (id: string, slot: number | 'cam'): Box =>
    slot === 'cam' ? { id, x: vw - camR - cw - RING.gap - b, y: cb - b / 2, w: b, h: b, round: true } : at(id, slot)
  const st = base.stick * s.stick
  return {
    b,
    r,
    cr,
    cb,
    nudge,
    camR,
    camB,
    act: { id: 'act', x: vw - base.actR - 2 * half, y: base.actB, w: 2 * half, h: 2 * half, round: true },
    stick: { id: 'stick', x: base.stickL, y: base.stickB, w: st, h: st, round: true },
    cam: { id: 'cam', x: vw - camR - cw, y: camB, w: cw, h: ch },
    arc: [at('view', ARC_DEG.view), at('space', ARC_DEG.space), at('map', ARC_DEG.map)],
    walkCtx:
      base.walk === 'outer'
        ? at('ctx', WALK_CTX_OUTER_DEG, (r + b + RING.gap) / r)
        : at('ctx', WALK_CTX_DEG, RING.walkK, walkLift(cb, r, b)),
    flowCtx: [flowAt('ctx1', base.flow[0]), flowAt('ctx2', base.flow[1])],
  }
}

/** 两框最近距离（px；圆按圆、方按方，圆 × 方按圆心到矩形距离减半径）；重叠为负。 */
export function boxGap(a: Box, c: Box): number {
  if (a.round && c.round) {
    const d = Math.hypot(a.x + a.w / 2 - (c.x + c.w / 2), a.y + a.h / 2 - (c.y + c.h / 2))
    return d - a.w / 2 - c.w / 2
  }
  if (a.round || c.round) {
    const [o, q] = a.round ? [a, c] : [c, a]
    const ox = o.x + o.w / 2
    const oy = o.y + o.h / 2
    const dx = Math.max(q.x - ox, 0, ox - (q.x + q.w))
    const dy = Math.max(q.y - oy, 0, oy - (q.y + q.h))
    const inside = dx === 0 && dy === 0
    return inside ? -o.w / 2 : Math.hypot(dx, dy) - o.w / 2
  }
  const dx = Math.max(c.x - (a.x + a.w), a.x - (c.x + c.w))
  const dy = Math.max(c.y - (a.y + a.h), a.y - (c.y + c.h))
  return dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)
}

/** 三种同屏组合：步行（摇杆 + 互动键 + 弧三键 + 步行情境键）、乘坐（摇杆 + 互动键 + 视角板 + 两枚情境键；弧三键让出）、
 *  键位编辑（全部控件，情境键不出；弧上只量实有的「浮空」键——视角 / 地图两格 12-09 已撤，横屏视角板正占着 165° 那片）。 */
export function ringScenes(g: RingGeom): Record<'walk' | 'flow' | 'edit', readonly Box[]> {
  return {
    walk: [g.stick, g.act, ...g.arc, g.walkCtx],
    flow: [g.stick, g.act, g.cam, ...g.flowCtx],
    edit: [g.stick, g.act, g.cam, g.arc[1]],
  }
}
