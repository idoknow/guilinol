/**
 * 小地图「玩法标记」登记表（L0 · 纯数据 · 零 THREE / DOM，Node 单测）。
 *
 * 位置全取各玩法自己的选址常量，地图里不写坐标：场地挪了，标记跟着走。
 * 新玩法 / 额外项目合入时在这里加一行：seal = 该玩法 HUD 牌匾上的印字，位置取入座点或场心。
 */
import { BUMP_SITE } from '../extras/bumper/site.ts'
import { CLAW_SITE } from '../extras/claw/site.ts'
import { SHOOT_SITE } from '../extras/shooting/site.ts'
import { STAGE_C } from '../extras/theatre/sites.ts'
import { FIELD } from '../extras/treasure/sites.ts'
import { DODGE_SITE, DRAGON_SITE, FREEZE_SITE, LANTERN_SITE, PARADE_SITE, PHOTO_SITE, RAT_SITE, RIDDLE_SITE, RING_SITE, XIUQIU_SITE, TOP_SITE } from './games/sites.ts'
import { PARADE, homeSpot, paradeCourse } from './games/parade/rules.ts'

export interface PlayMark {
  readonly id: string
  /** 单字印文。 */
  readonly seal: string
  readonly x: number
  readonly z: number
}

type XZ = readonly [number, number]
const mark = (id: string, seal: string, [x, z]: XZ): PlayMark => ({ id, seal, x, z })

/** 巡游东站大厅（反向那趟开局方阵）中心。 */
export function paradeEastHall(): XZ {
  const c = paradeCourse(PARADE_SITE.raw, PARADE_SITE.stations[0], PARADE_SITE.stations[1], 1)
  let x = 0
  let z = 0
  for (let i = 0; i < PARADE.maxSlots; i++) {
    const p = homeSpot(c, i)
    x += p.x / PARADE.maxSlots
    z += p.z / PARADE.maxSlots
  }
  return [x, z]
}

export const PLAY_MARKS: readonly PlayMark[] = [
  mark(XIUQIU_SITE.id, '绣', XIUQIU_SITE.court.at),
  mark(RING_SITE.id, '圈', RING_SITE.counter),
  mark(DRAGON_SITE.id, '龙', DRAGON_SITE.court.at),
  mark(RIDDLE_SITE.id, '谜', RIDDLE_SITE.court.at),
  // 彩车在两站间往返；两站离套圈柜台都不到 20 m、西站北面还是打竹鼠摊，印落东站大厅（方阵中心，离套圈 ≈ 25 m）
  mark(PARADE_SITE.id, '游', paradeEastHall()),
  mark(LANTERN_SITE.id, '灯', LANTERN_SITE.course.steps),
  // 打竹鼠摊心离套圈柜台仅 14.6 m（导览图印径约 21 m 会叠），印落摊西头（摊后 2.5 m）
  mark(RAT_SITE.id, '鼠', [RAT_SITE.c[0] - RAT_SITE.n[1] * 7 + RAT_SITE.n[0] * 2.5, RAT_SITE.c[1] + RAT_SITE.n[0] * 7 + RAT_SITE.n[1] * 2.5]),
  // 合影站位排离猜灯谜场心仅 16.6 m，印落相机后 2 m
  mark(PHOTO_SITE.id, '影', [PHOTO_SITE.c[0] + PHOTO_SITE.n[0] * (PHOTO_SITE.camD + 2), PHOTO_SITE.c[1] + PHOTO_SITE.n[1] * (PHOTO_SITE.camD + 2)]),
  // 印落跑道中段
  mark(FREEZE_SITE.id, '木', [FREEZE_SITE.c[0] + FREEZE_SITE.u[0] * 9, FREEZE_SITE.c[1] + FREEZE_SITE.u[1] * 9]),
  mark(DODGE_SITE.id, '球', DODGE_SITE.c),
  mark(TOP_SITE.id, '陀', TOP_SITE.c),
  mark('extra.shooting', '靶', SHOOT_SITE.counter),
  mark('extra.bumper', '碰', BUMP_SITE.c),
  mark('extra.claw', '抓', CLAW_SITE.origin),
  mark('extra.treasure', '宝', FIELD.at),
  mark('extra.theatre', '戏', STAGE_C),
]
