/**
 * IDOK-644 R5 合影模式（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * - 合影点 = 各区 `beats` 里 kind === 'photo' 的节拍 ∪ 带 `mascot` 的印位（吉祥物假山、梦幻城堡等）；位置重合（≤ 1 m）的合并。
 *   背景地标：与印位重合的取该印的地标中心，否则取同区 PHOTO_TARGET_M 内最近的地标占地中心；都没有 = 无背景（环绕不限左右）。
 * - 进入：相机站到「人 → 地标」连线的反侧、看着人，地标落在人身后；人转身面向镜头（身体朝向 = 相机 yaw，见下）。
 * - 受限环绕：只绕人转，左右不超过入镜朝向 ±PHOTO_YAW_SPAN（有背景时），俯仰 / 吊臂夹在 PHOTO_PITCH / PHOTO_BOOM 内；不能走动。
 *
 * 朝向约定同 player.ts：相机视线 (−sin yaw, −cos yaw)；身体朝向 (sin heading, cos heading)。
 * 视线 L = 人 → 地标，则 yaw = atan2(−Lx, −Lz)；面向镜头即身体朝 −L，heading = atan2(−Lx, −Lz)，两者相等。
 */
import type { LandId, LandSpec } from '../core/types.ts'
import type { StampPoint } from './stamps.ts'

/** 节拍合影点的默认半径（印位自带半径的用印位的）。 */
export const PHOTO_RADIUS_M = 6
/** 找背景地标的最远距离。 */
export const PHOTO_TARGET_M = 45
/** 有背景时左右环绕的半角（弧度，约 70°）。 */
export const PHOTO_YAW_SPAN = (70 * Math.PI) / 180
/** 俯仰：正值仰视（YXZ，rotation.x = pitch）。 */
export const PHOTO_PITCH = { min: -0.35, max: 0.6, entry: 0.12 } as const
/** 吊臂长度（米）。 */
export const PHOTO_BOOM = { min: 1.8, max: 9, entry: 4.5 } as const

const MERGE_M = 1

export interface PhotoSpot {
  readonly id: string
  readonly land: LandId
  readonly at: readonly [number, number]
  readonly radiusM: number
  /** 背景地标中心；null = 无背景，环绕不限左右。 */
  readonly target: readonly [number, number] | null
}

/** 环绕相机姿态（与 player 的 yaw / pitch / boom 同口径）。 */
export interface PhotoOrbit {
  yaw: number
  pitch: number
  boom: number
}

/** 进入合影时的镜头：center = 入镜朝向（左右环绕以它为中心）。 */
export interface PhotoFrame extends PhotoOrbit {
  readonly center: number
  /** 人的身体朝向（面向镜头）。 */
  readonly heading: number
  /** 没有背景地标：左右不限。 */
  readonly free: boolean
}

const near = (a: readonly [number, number], b: readonly [number, number], m: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= m

/** 把角度折到 (−π, π]。 */
export function wrapAngle(a: number): number {
  const t = Math.PI * 2
  let r = a % t
  if (r <= -Math.PI) r += t
  else if (r > Math.PI) r -= t
  return r
}

export function photoSpots(specs: readonly LandSpec[], stamps: readonly StampPoint[]): PhotoSpot[] {
  const out: PhotoSpot[] = []
  const nearestLandmark = (land: LandSpec, at: readonly [number, number]): [number, number] | null => {
    let best: [number, number] | null = null
    let bestD = PHOTO_TARGET_M
    for (const lm of land.landmarks) {
      const d = Math.hypot(lm.site.x - at[0], lm.site.z - at[1])
      if (d <= bestD) {
        bestD = d
        best = [lm.site.x, lm.site.z]
      }
    }
    return best
  }
  const push = (s: PhotoSpot) => {
    if (out.some(o => near(o.at, s.at, MERGE_M))) return
    out.push(s)
  }
  for (const land of specs) {
    for (const b of land.beats) {
      if (b.kind !== 'photo') continue
      const st = stamps.find(p => p.spec.land === land.id && near(p.spec.at, b.at, MERGE_M))
      push({
        id: b.id,
        land: land.id,
        at: [b.at[0], b.at[1]],
        radiusM: st ? st.spec.radiusM : PHOTO_RADIUS_M,
        target: st ? st.target : nearestLandmark(land, b.at),
      })
    }
  }
  for (const p of stamps) {
    if (!p.spec.mascot) continue
    push({ id: p.spec.id, land: p.spec.land, at: [p.spec.at[0], p.spec.at[1]], radiusM: p.spec.radiusM, target: p.target })
  }
  return out
}

/** 玩家所在的合影点（多个重叠取最近）；不在任何合影点里返回 null。 */
export function photoSpotAt(spots: readonly PhotoSpot[], x: number, z: number): PhotoSpot | null {
  let best: PhotoSpot | null = null
  let bestD = Infinity
  for (const s of spots) {
    const d = Math.hypot(x - s.at[0], z - s.at[1])
    if (d <= s.radiusM && d < bestD) {
      bestD = d
      best = s
    }
  }
  return best
}

/** 进入合影的镜头：有背景时让地标落在人身后，人面向镜头；无背景时保留当前相机朝向，人转身面向镜头。 */
export function photoEntry(spot: PhotoSpot, px: number, pz: number, camYaw: number): PhotoFrame {
  let yaw = wrapAngle(camYaw)
  let free = true
  if (spot.target) {
    const lx = spot.target[0] - px
    const lz = spot.target[1] - pz
    if (Math.hypot(lx, lz) > 1e-3) {
      yaw = Math.atan2(-lx, -lz)
      free = false
    }
  }
  return { yaw, pitch: PHOTO_PITCH.entry, boom: PHOTO_BOOM.entry, center: yaw, heading: yaw, free }
}

/** 受限环绕：把想要的 yaw / pitch / boom 夹回合影范围（原地改 out 并返回）。 */
export function clampPhotoOrbit(frame: PhotoFrame, want: PhotoOrbit, out: PhotoOrbit = { yaw: 0, pitch: 0, boom: 0 }): PhotoOrbit {
  let yaw = want.yaw
  if (!frame.free) {
    const off = wrapAngle(want.yaw - frame.center)
    yaw = frame.center + Math.max(-PHOTO_YAW_SPAN, Math.min(PHOTO_YAW_SPAN, off))
  }
  out.yaw = wrapAngle(yaw)
  out.pitch = Math.max(PHOTO_PITCH.min, Math.min(PHOTO_PITCH.max, want.pitch))
  out.boom = Math.max(PHOTO_BOOM.min, Math.min(PHOTO_BOOM.max, want.boom))
  return out
}

/** 合影会话态（离园清零）：on 时记住入镜参数与进入前的相机，退出时还原。 */
export interface PhotoState {
  readonly on: boolean
  readonly frame: PhotoFrame | null
  readonly spot: PhotoSpot | null
  /** 进入前的相机（退出还原）。 */
  readonly before: PhotoOrbit | null
}

export const PHOTO_IDLE: PhotoState = { on: false, frame: null, spot: null, before: null }

export function enterPhoto(spot: PhotoSpot, px: number, pz: number, cam: PhotoOrbit): PhotoState {
  return { on: true, spot, frame: photoEntry(spot, px, pz, cam.yaw), before: { yaw: cam.yaw, pitch: cam.pitch, boom: cam.boom } }
}
