/**
 * IDOK-644 V1 小游戏「一桌」接口（宿主 host.ts 与各玩法桌共用；拆出来好让玩法桌单独成文件，如 photo/table.ts）。
 * 纯类型 + 两个常量，零 THREE / DOM。
 */
import type {ResultRow, SessionRoom} from '../session-room.ts'
import type {DrumView} from './panel.ts'
import type {ShutterView} from './photo/cue.ts'

/** 本机在房间里的座位 id。 */
export const GAME_ME = 'me'
export const isNpc = (id: string) => id.startsWith('npc:')

/** 宿主只用到玩家的这几样（ParkPlayer 满足）。x / z 可写：彩车开过来把人推出车身。 */
export interface GamePlayer {
  x: number
  z: number
  walkTo(x: number, z: number, face: number): void
  stopWalk(): void
  /** 舞龙开舞抬镜 / 合影转镜用（ParkPlayer 有；没有就不动镜头）。 */
  pitch?: number
  zoom?(deltaY: number): void
  /** 结算让镜推镜头位置 / 合影转镜用（ParkPlayer 有；没有就不让）。 */
  yaw?: number
  cameraDistance?(): number
  /** 合影：本机脸上的表情（ParkPlayer 换 rest-face 几何；没有就不换）。 */
  setFace?(expr: 'neutral' | 'smile' | 'serious'): void
}

export interface GameHud {
  readonly prompt: string
  readonly act: string
}

export type GameKey =
  | 'xiuqiu'
  | 'ringtoss'
  | 'dragon'
  | 'riddle'
  | 'parade'
  | 'lantern'
  | 'rat'
  | 'photo'
  | 'freeze'
  | 'dodge'
  | 'top'

export interface Table {
  readonly key: GameKey
  readonly name: string
  readonly seal: string
  readonly room: SessionRoom
  readonly at: readonly [number, number]
  /** 本机站在能入座的地方。 */
  canJoin(x: number, z: number): boolean
  /** 本机在座时是否已经走出场子。 */
  wandered(x: number, z: number): boolean
  /** 入座后宿主接管本机走位（walkTo）。 */
  readonly walks: boolean
  /** 场边多远算在看。 */
  readonly watchR: number
  /** 本局里弃权。 */
  drop(id: string): void
  /** 名次奖券之外的全员加奖。 */
  bonus(): number
  /** 鼓点签（只有舞龙有）。 */
  drum(): DrumView | null
  /** 快门签（只有合影打卡有；在座才有）。 */
  shutter?(): ShutterView | null
  /** 玩法一句话（匾上状态下面）；有它的桌站进能入座的范围就先亮匾说规则。null = 这会儿不用说。 */
  tip?(): string | null
  /** 名次之外的本局成就（猜灯谜全中）：成就 id + toast 尾注。 */
  feat?(): {readonly id: string; readonly label: string} | null
  begin(seed: number, ids: readonly string[]): void
  end(): void
  /** playing 中每帧；局终返回成绩。 */
  stepGame(dt: number): readonly ResultRow[] | null
  /** 大厅 / 倒数 / 结算：摆座位上的游客。 */
  stepLobby(): void
  stepView(dt: number): void
  input(): boolean
  playHud(): GameHud | null
  playStatus(): string
  scores(): readonly ResultRow[] | null
  meter(): number | null
  setVisible(v: boolean): void
  result: {rank: number; tickets: number} | null
}
