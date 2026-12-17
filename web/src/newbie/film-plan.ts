/**
 * 新手带玩到场短片的分镜（纯函数，不引 three.js，Node 单测直接驱动）。
 *
 * 玩家走到这一步的地点附近时放一段约 9 s 的实景短片：高空远景 → 绕场半环 → 玩家肩后。
 * 机位方向取「地点 → 玩家」：玩家是沿街走来的，这一侧是开阔的街面；肩后一镜落在跟随相机的位置，交还时不跳。
 * 墙挡视线时（`los` 返回的可见距离不够）换方向、压半径或抬高，见 `planFilm`。
 */

export type V3 = readonly [number, number, number]

export interface FilmCaption {
  title: string
  sub?: string
}

export interface FilmShot {
  id: 'wide' | 'orbit' | 'close'
  seconds: number
  /** 镜头内进度 u ∈ [0, 1] 的机位与注视点 */
  pose(u: number): {pos: V3; look: V3}
  fov: number
  /** 用直升机的加载预算（高空远景） */
  aerial: boolean
  caption: FilmCaption
}

export interface FilmPlanInput {
  /** 地点（短片中心） */
  at: {x: number; z: number}
  /** 玩家脚下 */
  player: V3
  /** 地面高度；没加载的地块给 null，按玩家脚下高度兜底 */
  ground(x: number, z: number): number | null
  /** 从 a 看向 b 的无遮挡距离（m）；全通返回 a→b 的距离。不给就不避障 */
  los?(a: V3, b: V3): number
  /** 文字：标题（地名）与两句说明（绕场、肩后各一句） */
  title: string
  lines: readonly [string, string]
  /** 地点附近的楼高（m），远景和绕场据此抬高；默认 18 */
  height?: number
  /** 减弱动态：镜头不推不绕，只切三个定点 */
  still?: boolean
  /** 画面宽高比（肩后一镜按它把玩家放到画面左侧三分之一，避开底部字幕）；默认 16:9 */
  aspect?: number
}

export const SHOT_SECONDS = {wide: 3.4, orbit: 3.4, close: 3.2} as const
export const DIP = 0.28

const RAD = Math.PI / 180
const ease = (u: number) => u * u * (3 - 2 * u)
const lerp = (a: number, b: number, u: number) => a + (b - a) * u

/** 地点 → 玩家的水平方向（玩家站得太近就取正南），弧度，0 = +x */
export function approachYaw(at: {x: number; z: number}, player: V3): number {
  const dx = player[0] - at.x
  const dz = player[2] - at.z
  return Math.hypot(dx, dz) < 3 ? Math.PI / 2 : Math.atan2(dz, dx)
}

export function planFilm(input: FilmPlanInput): FilmShot[] {
  const {at, player, title, lines} = input
  const floor = (x: number, z: number) => input.ground(x, z) ?? player[1]
  const gy = floor(at.x, at.z)
  const tall = Math.max(8, input.height ?? 18)
  const yaw = approachYaw(at, player)
  const look = (h: number): V3 => [at.x, gy + h, at.z]
  const ring = (a: number, r: number, h: number): V3 => {
    const x = at.x + Math.cos(a) * r
    const z = at.z + Math.sin(a) * r
    return [x, Math.max(floor(x, z) + 1.6, gy + h), z]
  }
  const seen = (cam: V3, target: V3) => {
    if (!input.los) return 1
    const d = Math.hypot(cam[0] - target[0], cam[1] - target[1], cam[2] - target[2])
    return d < 0.01 ? 1 : Math.min(1, input.los(target, cam) / d)
  }

  // 远景：玩家来向偏 25°，110 m 外、楼顶以上，缓缓压到 80 m
  const wideLook = look(Math.min(6, tall * 0.25))
  let wideH = tall + 30
  while (wideH < tall + 90 && seen(ring(yaw + 25 * RAD, 110, wideH), wideLook) < 0.98) wideH += 15
  const wideFrom = ring(yaw + 25 * RAD, 110, wideH)
  const wideTo = ring(yaw + 12 * RAD, 80, wideH - 12)

  // 绕场：以来向为中心扫 45°；挡住就换来向的两侧、再压半径；都有遮挡时取看得见的机位最多的一组
  const orbitLook = look(3)
  const orbitH = Math.max(10, tall * 0.7)
  let orbit = {mid: yaw, r: 30, h: orbitH}
  let best = -1
  search: for (const r of [30, 22, 15])
    for (const off of [0, 35, -35, 70, -70]) {
      const mid = yaw + off * RAD
      const score = [-22.5, 0, 22.5].filter(a => seen(ring(mid + a * RAD, r, orbitH), orbitLook) > 0.97).length
      if (score > best) {
        best = score
        orbit = {mid, r, h: orbitH}
      }
      if (score === 3) break search
    }

  // 肩后：玩家身后 4.6 m、高 1.9 m，越过玩家看向地点；就地短片看向前方 10 m、略俯，玩家全身落在字幕上方。
  // 机位和注视点一起横移，玩家固定在画面左侧三分之一，不压底部居中的字幕；身后是墙就往前收。
  const here = Math.hypot(player[0] - at.x, player[2] - at.z) < 3
  const away = here ? yaw : Math.atan2(player[2] - at.z, player[0] - at.x)
  const ax = Math.cos(away),
    az = Math.sin(away)
  const fovClose = 52
  const halfW = Math.tan((fovClose / 2) * RAD) * Math.max(0.4, input.aspect ?? 16 / 9)
  const side = (d: number) => Math.min(1.8, (d * halfW) / 3)
  const behind = (d: number, h: number): V3 => [
    player[0] + ax * d + az * side(d),
    player[1] + h,
    player[2] + az * d - ax * side(d),
  ]
  const head: V3 = [player[0], player[1] + 1.6, player[2]]
  let back = 4.6
  while (back > 1.6 && seen(behind(back, 1.9), head) < 0.97) back -= 0.6
  const target: V3 = here ? [player[0] - ax * 10, player[1] - 0.4, player[2] - az * 10] : look(2.5)
  const closeLook = (d: number): V3 => [target[0] + az * side(d), target[1], target[2] - ax * side(d)]

  const still = !!input.still
  const shots: FilmShot[] = [
    {
      id: 'wide',
      seconds: SHOT_SECONDS.wide,
      fov: 46,
      aerial: true,
      caption: {title},
      pose: u => {
        const k = still ? 0.5 : ease(u)
        return {
          pos: [lerp(wideFrom[0], wideTo[0], k), lerp(wideFrom[1], wideTo[1], k), lerp(wideFrom[2], wideTo[2], k)],
          look: wideLook,
        }
      },
    },
    {
      id: 'orbit',
      seconds: SHOT_SECONDS.orbit,
      fov: 50,
      aerial: false,
      caption: {title, sub: lines[0]},
      pose: u => ({
        pos: ring(orbit.mid + (still ? 0 : lerp(-22.5, 22.5, ease(u))) * RAD, orbit.r, orbit.h),
        look: orbitLook,
      }),
    },
    {
      id: 'close',
      seconds: SHOT_SECONDS.close,
      fov: fovClose,
      aerial: false,
      caption: {title, sub: lines[1]},
      pose: u => {
        const k = still ? 1 : ease(u)
        const d = lerp(back + 1.4, back, k)
        return {pos: behind(d, lerp(2.4, 1.9, k)), look: closeLook(d)}
      },
    },
  ]
  return shots
}

/** 整段时长（含镜头间的淡出淡入） */
export const filmSeconds = (shots: readonly FilmShot[]) => shots.reduce((n, s) => n + s.seconds, 0) + DIP

/** 时间 t 落在哪一镜、镜内进度、黑场遮罩（0–1，镜头交界与收尾淡黑） */
export function filmAt(shots: readonly FilmShot[], t: number): {index: number; u: number; dip: number} | null {
  let start = 0
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i]
    if (t < start + s.seconds) {
      const local = t - start
      const edgeIn = i === 0 ? 1 : Math.min(1, local / DIP)
      const edgeOut = i === shots.length - 1 ? 1 : Math.min(1, (s.seconds - local) / DIP)
      return {index: i, u: local / s.seconds, dip: 1 - Math.min(edgeIn, edgeOut)}
    }
    start += s.seconds
  }
  // 收尾：最后一镜定格，淡出到 DIP 后交还
  const tail = t - start
  if (tail < DIP) return {index: shots.length - 1, u: 1, dip: tail / DIP}
  return null
}
