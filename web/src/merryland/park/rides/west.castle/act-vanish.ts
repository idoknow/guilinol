// 第五幕「大变活人」纯逻辑（无 three）：助手站在魔术桌正中，一幅藏青丝绒幕从桌面升起把她整个挡住，
// 魔术师在桌左后挥杖、鼓点渐密，幕「哗」地落下——桌心空无一人；一团彩纸里她在桌子右端后面现身鞠躬。
// 白鸽在幕升起时离开侧幕束带，绕桌盘旋，她现身时飞回束带。观演收尾，不需要操作。
// 时钟 t = 本幕本地时间（0 = 本幕起点）。
import { clamp01, lerp, smooth, stageFront, stageTop, table } from './stage.ts'

export const VANISH = {
  /** 助手桌上亮相抬手、幕杆从桌面冒头。 */
  pose: 0.6,
  /** 幕升到顶。 */
  riseTo: 1.6,
  /** 幕顶住、鼓点（越来越密）。 */
  dropFrom: 3.0,
  /** 幕落下。 */
  dropTo: 3.4,
  /** 台下现身。 */
  appear: 3.6,
  bowFrom: 3.9,
  bowTo: 5.0,
} as const
export const vanishSeconds = 6.5

/** 丝绒幕：宽、高（米），幕面在助手身前（桌心偏观众 0.3 m）；宽 1 m 挡得住助手、又不挡桌左后的魔术师。 */
export const CLOTH = { w: 1.0, h: 1.95, z: table.z + 0.3 } as const
/** 现身点：桌右端后面的台面（前排正中也看得见她腰以上，40 座头腰都在画内；侧幕不挡）。 */
export const appearAt = { x: table.x + 1.0, y: stageTop, z: table.z - 0.75 }
/** 幕完全挡住助手的时刻（之后隐身）。 */
export const hideAt = 1.5

/** 幕：幕杆高（离桌面）、幕长缩放（0..1，从杆往下垂）、左右轻摆、整幅显隐缩放。 */
export interface ClothPose {
  x: number
  y: number
  z: number
  /** 幕长 = CLOTH.h × drop（0 = 收成一根杆）。 */
  drop: number
  sway: number
  scale: number
}

export function clothPose(t: number, out: ClothPose): ClothPose {
  out.x = table.x
  out.z = CLOTH.z
  out.sway = 0
  if (t < 0 || t >= VANISH.dropTo + 0.25) {
    out.y = table.top
    out.drop = 0
    out.scale = 0
    return out
  }
  out.scale = clamp01(t / 0.3)
  let rise: number
  if (t < VANISH.pose) rise = 0.04 * smooth(t / VANISH.pose)
  else if (t < VANISH.riseTo) rise = lerp(0.04, 1, smooth((t - VANISH.pose) / (VANISH.riseTo - VANISH.pose)))
  else if (t < VANISH.dropFrom) rise = 1
  else {
    // 落幕：越落越快（自由落体手感），落到桌面后收成一团烟
    const u = clamp01((t - VANISH.dropFrom) / (VANISH.dropTo - VANISH.dropFrom))
    rise = 1 - u * u
    out.scale = t < VANISH.dropTo ? 1 : 1 - clamp01((t - VANISH.dropTo) / 0.25)
  }
  out.y = table.top + CLOTH.h * rise
  out.drop = rise
  if (t >= VANISH.riseTo - 0.3 && t < VANISH.dropFrom) out.sway = 0.05 * Math.sin((t - VANISH.riseTo) * 5.2) * clamp01((t - VANISH.riseTo + 0.3) / 0.6)
  return out
}

/** 鼓点：幕顶住期间第 i 下的时刻（越来越密），给音效用。 */
export const DRUM: readonly number[] = (() => {
  const out: number[] = []
  let t = VANISH.riseTo + 0.1
  let gap = 0.42
  while (t < VANISH.dropFrom - 0.05) {
    out.push(t)
    t += gap
    gap = Math.max(0.12, gap * 0.78)
  }
  return out
})()

/** 助手：脚底、朝向、显隐、双臂上举 0..1、鞠躬前倾（弧度）、挥手 0..1、整体缩放（现身弹一下）。 */
export interface VanisherPose {
  x: number
  y: number
  z: number
  yaw: number
  visible: boolean
  arms: number
  bow: number
  wave: number
  scale: number
}

export function vanisherPose(t: number, out: VanisherPose): VanisherPose {
  out.yaw = 0
  out.bow = 0
  out.wave = 0
  out.scale = 1
  if (t < VANISH.appear) {
    out.x = table.x
    out.y = table.top
    out.z = table.z
    out.visible = t < hideAt
    out.arms = smooth(t / VANISH.pose) * 0.9
    return out
  }
  out.x = appearAt.x
  out.y = appearAt.y
  out.z = appearAt.z
  out.visible = true
  const pop = clamp01((t - VANISH.appear) / 0.3)
  out.scale = 0.55 + 0.45 * smooth(pop) + 0.06 * Math.sin(Math.PI * pop)
  out.y += 0.12 * Math.sin(Math.PI * pop)
  out.arms = t < VANISH.bowFrom ? 1 - smooth((t - VANISH.appear - 0.15) / 0.2) * 0.2 : 0
  if (t >= VANISH.bowFrom && t < VANISH.bowTo) out.bow = 0.5 * Math.sin(Math.PI * clamp01((t - VANISH.bowFrom) / (VANISH.bowTo - VANISH.bowFrom)))
  if (t >= VANISH.bowTo) out.wave = 1
  return out
}

/** 白鸽歇脚处：台口右侧幕的黄铜束带顶（大厅局部系，脚底）。 */
export const perch = { x: 1.68, y: 0.49 + 1.54, z: stageFront - 0.2 } as const

/** 白鸽：脚底、朝向、扇翅、显隐（同 act-dove 的 DovePose 口径）。 */
export interface FinaleDove {
  x: number
  y: number
  z: number
  yaw: number
  flap: number
  visible: boolean
}

/** 观众眼位（大厅局部系）：全中时白鸽飞到他面前道谢。 */
export interface Guest {
  readonly x: number
  readonly y: number
  readonly z: number
}

/**
 * 本幕白鸽：幕升起时离开束带绕桌盘旋两圈，现身时飞回束带；guest 非空（本机玩家五关全中）时，
 * 现身后先飞到他面前停一会儿再回束带。
 */
export function finaleDove(t: number, guest: Guest | null, out: FinaleDove): FinaleDove {
  out.visible = true
  out.flap = 0
  out.x = perch.x
  out.y = perch.y
  out.z = perch.z
  out.yaw = -0.5 + 0.25 * Math.sin(t * 0.8)
  const c = { x: table.x, y: table.top + 2.25, z: table.z + 0.1 }
  const R = 0.75
  const offFrom = VANISH.pose + 0.3
  const loopFrom = offFrom + 0.6
  const loopTo = VANISH.appear - 0.1
  const backTo = loopTo + 0.7
  // 盘旋圆上的角度：从束带方向起，两圈
  const a0 = Math.atan2(perch.z - c.z, perch.x - c.x)
  const ring = (a: number) => [c.x + R * Math.cos(a), c.y + 0.1 * Math.sin(a * 2), c.z + R * Math.sin(a)] as const
  if (t >= offFrom && t < loopFrom) {
    const k = smooth((t - offFrom) / (loopFrom - offFrom))
    const [x, y, z] = ring(a0)
    out.x = lerp(perch.x, x, k)
    out.y = lerp(perch.y, y, k) + 0.15 * Math.sin(Math.PI * k)
    out.z = lerp(perch.z, z, k)
    out.flap = 1
    out.yaw = Math.atan2(x - perch.x, z - perch.z)
    return out
  }
  if (t >= loopFrom && t < loopTo) {
    const a = a0 - ((t - loopFrom) / (loopTo - loopFrom)) * Math.PI * 4
    const [x, y, z] = ring(a)
    out.x = x
    out.y = y
    out.z = z
    out.flap = 1
    // 顺时针飞：切线方向
    out.yaw = Math.atan2(Math.sin(a), -Math.cos(a))
    return out
  }
  const aEnd = a0 - Math.PI * 4
  const [ex, ey, ez] = ring(aEnd)
  if (guest && t >= loopTo) {
    // 先飞到观众面前 0.95 m、略低于眼位（不糊满屏），停一会儿，再回束带
    const gx = guest.x, gy = guest.y - 0.25, gz = guest.z - 0.95
    const goTo = loopTo + 1.1, stayTo = goTo + 1.2, homeTo = stayTo + 1.1
    if (t < goTo) {
      const k = smooth((t - loopTo) / (goTo - loopTo))
      out.x = lerp(ex, gx, k)
      out.y = lerp(ey, gy, k) + 0.3 * Math.sin(Math.PI * k)
      out.z = lerp(ez, gz, k)
      out.flap = 1
      out.yaw = Math.atan2(gx - ex, gz - ez)
      return out
    }
    if (t < stayTo) {
      out.x = gx + 0.04 * Math.sin(t * 2.3)
      out.y = gy + 0.03 * Math.sin(t * 6)
      out.z = gz
      out.flap = 1
      out.yaw = Math.PI
      return out
    }
    if (t < homeTo) {
      const k = smooth((t - stayTo) / (homeTo - stayTo))
      out.x = lerp(gx, perch.x, k)
      out.y = lerp(gy, perch.y, k) + 0.3 * Math.sin(Math.PI * k)
      out.z = lerp(gz, perch.z, k)
      out.flap = 1
      out.yaw = Math.atan2(perch.x - gx, perch.z - gz)
      return out
    }
    return out
  }
  if (t >= loopTo && t < backTo) {
    const k = smooth((t - loopTo) / (backTo - loopTo))
    out.x = lerp(ex, perch.x, k)
    out.y = lerp(ey, perch.y, k) + 0.12 * Math.sin(Math.PI * k)
    out.z = lerp(ez, perch.z, k)
    out.flap = k < 0.95 ? 1 : 0
    out.yaw = Math.atan2(perch.x - ex, perch.z - ez)
  }
  return out
}
