/**
 * 画舫同游 V2「同舱合影」纯逻辑（无 three，单测直跑）。
 *
 * - 座号口径：24 座 = 3 舱 × 2 排 × 2 张双人凳；slot = 舱 × 8 + 凳 × 2 + 座（同 ride-groups SEAT_LAYOUT `{ car: 8, row: 2 }`）。
 *   一排 4 座左起 x = −1.78 / −0.92 | 0.92 / 1.78，凳 = 相邻两座；排距 2.2 m，前舱在船头（+z）。
 * - 合影窗：船时钟（run.elapsed）在远岸直航段 [WIN_OPEN, WIN_CLOSE]，窗内 F = 合影；窗外按不算、不扣分。
 * - 镜头：转向同舱的人（避开框架近景淡出，优先 ≥ 2 人清楚入镜、看得到脸），定格 HOLD_S，再转回原来的朝向；玩家一拖动就交还。
 * - 结算：离开乘坐段一行 toast；成就 本人拍到 → ACH_PHOTO，同舱 ≥ 2 名真人一起入镜 → ACH_CREW。
 */
import { carMates, type BatchKind, type RideBatch } from '../../life/ride-groups.ts'

export const CRUISE_ID = 'mantuoluo.cruise'
export const SEATS = 24
/** 每舱座数（ride-groups SEAT_LAYOUT car）。 */
export const CABIN_SEATS = 8
/** 每张双人凳座数（ride-groups SEAT_LAYOUT row）。 */
export const BENCH_SEATS = 2
export const SEAT_X = [-1.78, -0.92, 0.92, 1.78] as const
export const ROW_GAP = 2.2

const wrapSlot = (slot: number) => ((Math.floor(slot) % SEATS) + SEATS) % SEATS

/**
 * 第一视角座位视线偏航（rad，船体局部，+ = 朝 +x）—— V2-CAMFIX 第二段 A：靠窗座（|x| = 1.78）眼位离舱角红柱不到 0.5 m，
 * 平视船头时柱子（已被近景淡出抖成网点）仍占屏侧约 1/6；视线往船内偏 0.35 rad，柱子出画、同舱人和船头仍在画里。内侧座不偏。
 * seat.ts 写进座位朝向，index.ts 第一视角合影瞄准扣回它（合影方位仍按船头口径）。
 */
export const WINDOW_LOOK_RAD = 0.35
export function seatLookYaw(slot: number): number {
  const x = SEAT_X[wrapSlot(slot) % 4]
  return Math.abs(x) > 1.5 ? -Math.sign(x) * WINDOW_LOOK_RAD : 0
}

/** 座位在船体局部的 x / z（+z 船头）。 */
export function seatXZ(slot: number): [number, number] {
  const i = wrapSlot(slot)
  return [SEAT_X[i % 4], (2.5 - Math.floor(i / 4)) * ROW_GAP]
}
export const cabinOf = (slot: number) => Math.floor(wrapSlot(slot) / CABIN_SEATS)
export const benchOf = (slot: number) => Math.floor(wrapSlot(slot) / BENCH_SEATS)

/** 合影窗（船时钟，秒）：南回转弧出弯后的远岸直航段，船离码头 50 m 上下，回望能看到曼陀罗岸和桥群。 */
export const WIN_OPEN = 16.8
export const WIN_CLOSE = 21.6
export const inWindow = (rt: number) => rt >= WIN_OPEN && rt <= WIN_CLOSE

/** 镜头：转过去 / 定格 / 转回（秒）。 */
export const TURN_S = 0.55
export const HOLD_S = 1.0
export const BACK_S = 0.6
export const SHOT_S = TURN_S + HOLD_S + BACK_S
/** 闪光（灯笼 + 本舱木作提亮）衰减时长。 */
export const FLASH_S = 0.4

const ease = (k: number) => k * k * (3 - 2 * k)

/** 按下 F 之后 t 秒镜头偏向目标的权重（0 = 原朝向，1 = 对着同舱）。 */
export function shotWeight(t: number): number {
  if (!(t > 0)) return 0
  if (t < TURN_S) return ease(t / TURN_S)
  if (t < TURN_S + HOLD_S) return 1
  if (t < SHOT_S) return ease(1 - (t - TURN_S - HOLD_S) / BACK_S)
  return 0
}

/** 闪光强度：定格那一刻打满，FLASH_S 内退到 0。 */
export function flashK(t: number): number {
  const u = t - TURN_S
  return u < 0 || u > FLASH_S ? 0 : 1 - u / FLASH_S
}

/** 一次乘坐的合影：只认窗内第一下。 */
export class CruiseShot {
  /** 按下时的船时钟（没拍 = NaN）。 */
  at = NaN
  get shot(): boolean {
    return Number.isFinite(this.at)
  }
  press(rt: number): 'shot' | 'again' | 'closed' {
    if (!inWindow(rt)) return 'closed'
    if (this.shot) return 'again'
    this.at = rt
    return 'shot'
  }
}

export interface CrewSeat {
  readonly seat: number
  readonly kind: BatchKind
}

/** 本舱的人（含自己，按座号）：名单不是本项目布局或本舱没有玩家 = 只有自己。 */
export function cabinCrew(batch: RideBatch | null, slot: number): CrewSeat[] {
  const me = wrapSlot(slot)
  const c = cabinOf(me)
  const out: CrewSeat[] = [{ seat: me, kind: 'player' }]
  if (batch && batch.layout.car === CABIN_SEATS && batch.seats.some(s => s.kind === 'player' && cabinOf(s.seat) === c)) {
    for (const s of carMates(batch, me)) if (s.kind !== 'player' && s.seat !== me) out.push({ seat: s.seat, kind: s.kind })
  }
  return out.sort((a, b) => a.seat - b.seat)
}

/**
 * 合影要对着的人：座位都朝船头，同排看得到侧脸、后排看得到正脸，前排只剩后脑勺；
 * 所以优先同排和后排，全在前排才对着前排。
 */
export function shotTargets(crew: readonly CrewSeat[], slot: number): CrewSeat[] {
  const me = wrapSlot(slot)
  const mz = seatXZ(me)[1]
  const others = crew.filter(s => s.seat !== me)
  const facing = others.filter(s => seatXZ(s.seat)[1] <= mz + 1e-6)
  return facing.length ? facing : others
}

/**
 * 框架近景淡出（kit.CAM_NEAR_CLEAR_M，两档同值；实际让镜深度 = min(它, 臂长 − 0.6)，取上限最保守）：
 * 片元在视轴方向的深度 < 它就按 Bayer 网点渐隐（0.4 倍以内全丢）。注意是「视轴深度」不是直线距离，画面边上的人更容易被淡掉。
 */
export const FADE_M = 1.2
/** 判定余量（米）：身体轮廓之外再让一点。 */
const FADE_PAD = 0.1
/**
 * 判定用的半水平视角（rad）：第一视角 firstPersonFov(62°, 宽高比) 在 21:9 横屏约 54.5°、竖屏约 27°，
 * 环绕视角 62° 竖直 FOV 同量级；取 56° 覆盖两档、横竖屏。
 */
export const HALF_HFOV = (56 * Math.PI) / 180
/** 「在画面里」要比视角边缘再往里收的角度（rad），免得人只露半个身子。 */
const IN_FRAME_PAD = (12 * Math.PI) / 180
/** 环绕吊臂水平长（米）：flow.ts orbitM 4 × cos(俯 0.22)。 */
export const ORBIT_REACH = 4 * Math.cos(0.22)
/** 框架挡人锥（kit.CLEAR_CONE_W）：相机 → 玩家胸口之间、与玩家屏幕轮廓重叠的片元会被网点挖掉。 */
const CONE_W = 0.55
/** 坐姿身体的采样点（相对座位中心，船体局部；座位朝 +z）：两肩、两膝、脚尖。 */
const BODY: readonly (readonly [number, number])[] = [[-0.25, -0.1], [0.25, -0.1], [-0.2, 0.45], [0.2, 0.45], [0, 0.6]]
const TOE = 4
const STEP = (2 * Math.PI) / 180

export type ShotCam = 'first' | 'orbit'

export interface ShotFrame {
  /** 这个方向上会被近景淡出 / 挡人锥挖成网点的座位（必须为空才可用）。 */
  readonly fade: readonly number[]
  /** 清楚入镜的同舱座位（在视角内、视轴深度 ≥ FADE_M）。 */
  readonly inFrame: readonly number[]
}

const wrapA = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/**
 * 某个方向的入镜体检。yaw：第一视角 = 视线方位，环绕 = 吊臂方位（都是船体局部，atan2(x, z)，0 = 船头）。
 * occupied：船上所有有人的座位（含别舱，近景淡出不分舱）；crew：本舱的人（算入镜）。
 */
export function shotFrame(yaw: number, slot: number, occupied: readonly number[], crew: readonly CrewSeat[], cam: ShotCam = 'first'): ShotFrame {
  const me = wrapSlot(slot)
  const [mx, mz] = seatXZ(me)
  const bx = Math.sin(yaw)
  const bz = Math.cos(yaw)
  // 相机位置与视轴（第一视角在眼位往 yaw 看；环绕在吊臂端往回看）
  const cx = cam === 'orbit' ? mx + bx * ORBIT_REACH : mx
  const cz = cam === 'orbit' ? mz + bz * ORBIT_REACH : mz
  const fx = cam === 'orbit' ? -bx : bx
  const fz = cam === 'orbit' ? -bz : bz
  const fade: number[] = []
  const inFrame: number[] = []
  const mine = new Set(crew.map(c => wrapSlot(c.seat)))
  for (const raw of new Set(occupied.map(wrapSlot))) {
    if (raw === me) continue
    const [sx, sz] = seatXZ(raw)
    let bad = false
    for (let k = 0; k < BODY.length; k++) {
      const [ox, oz] = BODY[k]
      const px = sx + ox - cx
      const pz = sz + oz - cz
      const depth = px * fx + pz * fz
      const lat = px * fz - pz * fx
      if (depth > 0.15 && Math.abs(Math.atan2(lat, depth)) < HALF_HFOV && depth < FADE_M + FADE_PAD) bad = true
      // 脚尖贴地（脚底 + 0.35 m 以下），挡人锥不挖
      if (cam === 'orbit' && k < TOE) {
        // 挡人锥（kit.mldClearCut 第 2 条）：相机 → 玩家胸口之间、沿轴离胸口 > 0.5 m（水平约 0.46 m，这里取 0.42），
        // 截面半宽 = CLEAR_CONE_W × 到相机的距离比例；身体采样点外再让 FADE_PAD
        const qx = sx + ox - mx
        const qz = sz + oz - mz
        const d = qx * bx + qz * bz
        const perp = Math.abs(qx * bz - qz * bx)
        if (d > 0.42 && d < ORBIT_REACH && perp < CONE_W * ((ORBIT_REACH - d) / ORBIT_REACH) + FADE_PAD) bad = true
      }
    }
    if (bad) {
      fade.push(raw)
      continue
    }
    if (!mine.has(raw)) continue
    const px = sx - cx
    const pz = sz - cz
    const depth = px * fx + pz * fz
    // 环绕：不在玩家和相机之间（在玩家身侧或身后）
    const beside = cam === 'orbit' ? (sx - mx) * bx + (sz - mz) * bz < 0.3 : true
    if (beside && depth >= FADE_M + FADE_PAD && Math.abs(Math.atan2(px * fz - pz * fx, depth)) < HALF_HFOV - IN_FRAME_PAD) inFrame.push(raw)
  }
  return { fade, inFrame }
}

/** 本舱中线中心（船体局部 x, z）。 */
export function cabinCenter(slot: number): [number, number] {
  return [0, (2 - 2 * cabinOf(slot)) * ROW_GAP]
}

/** 选好的合影方向：yaw 船体局部方位（第一视角 = 视线，环绕 = 吊臂）；fade = 这个方向仍会被挖成网点的座位。 */
export interface ShotPick {
  readonly yaw: number
  readonly fade: readonly number[]
}

/**
 * 合影镜头方位。规则：
 * 1. 画面里不能有会被框架近景淡出 / 挡人锥挖成网点的人（shotFrame.fade 为空）；
 * 2. 优先能同时清楚入镜 ≥ 2 名同舱乘客的方向，其次人多、看得到脸（同排 / 后排）的，再其次靠近 shotTargets 中心；
 * 3. 没有合格对象就朝本舱中线中心看（环绕：吊臂在反方向），取离它最近的无网点方向；
 * 4. 无网点方向一个都没有（只会是环绕档：满舱中间排内座，同凳 + 身后排总有人落进挡人锥）→ 取网点人数最少的方向，fade 非空。
 */
export function shotPick(crew: readonly CrewSeat[], slot: number, occupied: readonly number[] = crew.map(c => c.seat), cam: ShotCam = 'first'): ShotPick | null {
  const me = wrapSlot(slot)
  const [mx, mz] = seatXZ(me)
  const flip = cam === 'orbit' ? Math.PI : 0
  const targets = shotTargets(crew, me)
  const [ccx, ccz] = cabinCenter(me)
  const center = Math.atan2(ccx - mx, ccz - mz) + flip
  let pref = center
  if (targets.length) {
    let tx = 0
    let tz = 0
    for (const t of targets) {
      const [x, z] = seatXZ(t.seat)
      tx += x / targets.length
      tz += z / targets.length
    }
    pref = Math.atan2(tx - mx, tz - mz) + flip
  }
  let best: ShotPick | null = null
  let bestScore = -Infinity
  let near: ShotPick | null = null
  let nearD = Infinity
  let least: ShotPick | null = null
  let leastKey = Infinity
  for (let i = 0; i < 180; i++) {
    const a = wrapA(-Math.PI + i * STEP)
    const f = shotFrame(a, me, occupied, crew, cam)
    let w = 0
    for (const s of f.inFrame) w += seatXZ(s)[1] <= mz + 1e-6 ? 1 : 0.5
    const score = 10 * Math.min(2, f.inFrame.length) + w + 0.5 * Math.cos(a - pref)
    if (f.fade.length) {
      const key = f.fade.length * 100 - score
      if (key < leastKey) {
        leastKey = key
        least = { yaw: a, fade: f.fade }
      }
      continue
    }
    const dc = Math.abs(wrapA(a - center))
    if (dc < nearD) {
      nearD = dc
      near = { yaw: a, fade: [] }
    }
    if (f.inFrame.length && score > bestScore) {
      bestScore = score
      best = { yaw: a, fade: [] }
    }
  }
  return best ?? near ?? least
}

/** 第一视角合影视线（船体局部方位；ParkPlayer yaw = yaw0 + 它）。 */
export function aimYaw(crew: readonly CrewSeat[], slot: number, occupied?: readonly number[]): number | null {
  return shotPick(crew, slot, occupied, 'first')?.yaw ?? null
}

/** 环绕合影吊臂方位（船体局部；ParkPlayer 环绕 yaw = 它 + 船头方位角）。 */
export function orbitYaw(crew: readonly CrewSeat[], slot: number, occupied?: readonly number[]): number | null {
  return shotPick(crew, slot, occupied, 'orbit')?.yaw ?? null
}

/**
 * 环绕合影俯角（ParkPlayer pitch，负 = 从上往下看）：干净方向用 −0.22；仍有人落锥时抬到 −0.5，
 * 让「相机 → 玩家胸口」锥轴从身后排头顶上过（水平判定不含高度，这一档是保守补救）。
 */
export const ORBIT_SHOT_PITCH = -0.22
export const ORBIT_SHOT_PITCH_HIGH = -0.5

export const ACH_PHOTO = 'merryland.cruise.photo'
export const ACH_CREW = 'merryland.cruise.crew'
export const ACH_LABEL: Readonly<Record<string, string>> = { [ACH_PHOTO]: '湖上合影', [ACH_CREW]: '同舟' }

export interface ShotResult {
  readonly shot: boolean
  /** 同舱人数（含自己）。 */
  readonly n: number
  /** 其中真人（玩家 + 同房间同伴）。 */
  readonly real: number
  readonly awards: readonly string[]
}

export function shotResult(shot: boolean, crew: readonly CrewSeat[]): ShotResult {
  const real = crew.filter(s => s.kind !== 'npc').length
  const awards = shot ? (real >= 2 ? [ACH_PHOTO, ACH_CREW] : [ACH_PHOTO]) : []
  return { shot, n: crew.length, real, awards }
}

/** 到站一行 toast；fresh = 这次新拿到的成就。 */
export function shotToast(r: ShotResult, fresh: readonly string[] = []): string {
  if (!r.shot) return '湖心那张没拍上，下回到了就按 F'
  const tail = fresh.map(a => ACH_LABEL[a]).filter(Boolean)
  return `湖心合影 · ${r.n > 1 ? `同舱 ${r.n} 人` : '一人一舱'}${tail.length ? ` · 成就「${tail.join('」「')}」` : ''}`
}

/** 乘坐段 HUD（窗外 null，交回框架的视角提示）。 */
export function shotHud(shot: CruiseShot, rt: number, n: number): { prompt: string; act: string } | null {
  if (shot.shot) return { prompt: n > 1 ? `拍好了 · 同舱 ${n} 人` : '拍好了', act: '合影' }
  return inWindow(rt) ? { prompt: '到湖心了 · F 合影', act: '合影' } : null
}
