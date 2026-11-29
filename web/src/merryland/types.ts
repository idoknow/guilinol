/**
 * 乐满地宿主桥与探针类型（仅类型，打包后为空；entry.ts 只从这里取类型，不把运行时拉进主城首屏 chunk）。
 */
import type * as THREE from 'three'
import type { MldZoneId } from './contract.ts'
import type { MldScheduleSnapshot } from './schedule.ts'

export type { MldScheduleSnapshot }

export interface MldWalkerSnapshot {
  /** y = 脚底。 */
  position: { x: number; y: number; z: number }
  yaw: number
  pitch?: number
  onFoot: boolean
}

export interface MldObstacleBox {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  minY?: number
  maxY?: number
  walkable?: boolean
  label?: string
}

/** main.ts 落地的宿主能力。 */
export interface MldHostContext {
  readonly renderer: THREE.WebGLRenderer
  /** 主城场景：只挂旅游专线站台与大巴（轻量常驻）。 */
  readonly worldScene: THREE.Scene
  readonly worldCamera: THREE.PerspectiveCamera
  /** 步行 / 骑行中返回玩家（y = 脚底）；飞行、未落地返回 null。 */
  getWalker(): MldWalkerSnapshot | null
  /** 主城地面高度（找不到返回 undefined）。 */
  groundAt(x: number, z: number, refY?: number): number | undefined
  /** 传送到主城某点（宿主 walkTo，带转场遮罩）。 */
  walkTo(x: number, z: number, yaw: number, name: string): Promise<boolean>
  /** 世界可交互（已过开屏、未在换场、步行就绪；执勤中、小香港 / 上海街室内一律 false）。 */
  isWorldReady(): boolean
  /** 能否用宿主 walkTo 传送到站台：仅漫游模式且不在执勤中（单人模式 / 执勤中只能步行、骑车前往）。 */
  canTravel(): boolean
  /** 可选：canTravel() 为 false 时给玩家的提示（缺省按单人模式提示）。 */
  travelBlockedHint?(): string
  /** 暂停主城：停步行输入与物理、藏人物。 */
  suspendWorld(): void
  /** 恢复主城，把玩家放回站台（站台周边区块一直在内存里）；footY = 站台铺装面，宿主据此无缝续步。 */
  resumeWorldAt(point: { x: number; z: number; yaw: number; footY?: number }): Promise<boolean>
  /** 站台 / 大巴的步行碰撞（宿主 walker.setObstacleBoxes / removeObstacleVolume）。 */
  setObstacles?(id: string, boxes: readonly MldObstacleBox[], origin: readonly [number, number, number], rotationY: number): void
  removeObstacles?(id: string): void
  toast?(text: string, ms?: number): void
  /** 园区期间宿主键盘、触屏处理要让路：runtime 设 document.body.dataset.merrylandActive = '1'。 */
  readonly bodyFlag: 'merrylandActive'
}

export type MldAutostart = 'park' | 'stop' | 'rehearsal' | null

export interface MldRuntimeOptions {
  /** `?merryland=1|park`：DEV / `?verify` 直达园区（'park'）；`?merryland=bus`：DEV / `?verify` 彩排（'rehearsal'）；线上一律 'stop'（只去站台，不绕过时刻表与站台距离）。 */
  autostart?: MldAutostart
  /** 显式彩排偏移（秒到发车）；undefined 不偏移。 */
  rehearsalLeadS?: number
  /** 调试探针是否暴露 enter() 直达（DEV / verify）。 */
  debug?: boolean
}

export type MldState = 'unmounted' | 'city' | 'aboard' | 'entering' | 'park' | 'exiting' | 'disposed'

export interface MldEnterOptions {
  /** 跳过票根仪式（自动化验收用），仍然走遮罩换场。 */
  instant?: boolean
  /** 园区内落点（默认下车点）。 */
  at?: { x: number; z: number; yaw?: number }
}

export interface MldMetrics {
  drawCalls: number
  triangles: number
  textureBytes: number
  /** 园区资源是否常驻（离开后必须为 false）。 */
  parkResident: boolean
  parkBuilds: number
  parkDisposes: number
  lastBuildMs: number
  lastSwapMs: number
  /** 最近一次离开释放的资源数。 */
  lastDisposed: { geometries: number; materials: number; textures: number }
  /** 渲染器全局资源计数（宿主 + 园区），用来核对离开后回落。 */
  rendererGeometries: number
  rendererTextures: number
  /** 园区最近 1 s 平均帧率。 */
  fps: number
  budget: { drawCalls: number; triangles: number; textureBytes: number }
}

export interface MldStateSnapshot {
  state: MldState
  loaded: boolean
  parkResident: boolean
  zone: MldZoneId | null
  zoneName: string | null
  player: { x: number; y: number; z: number; yaw: number; pitch: number } | null
  schedule: MldScheduleSnapshot | null
  rehearsalOffsetMs: number
  nearStop: number | null
  night: number
}

export interface MldProbe {
  getState(): MldStateSnapshot
  getMetrics(): MldMetrics
  getSchedule(): MldScheduleSnapshot | null
  enter(opts?: MldEnterOptions): Promise<boolean>
  exit(): Promise<boolean>
  /** 回站台：园区内先离园；主城内 DEV / `?verify` 可直传，线上严守 canTravel（单人 / 执勤中只提示，不传送）。 */
  teleportToStop(): Promise<boolean>
  teleportInPark(x: number, z: number, yaw?: number): boolean
  /** 秒到发车；不传 = 默认彩排（马上进站候客），null = 清除偏移。 */
  setRehearsalOffset(sec?: number | null): Promise<MldScheduleSnapshot>
  boardBus(): Promise<boolean>
}

export interface MldInteractCandidate {
  shopId: string
  brandName: string
  displayName: string
  distance: number
}

export interface MldRuntime {
  readonly state: MldState
  step(dt: number): void
  render(): boolean
  isActive(): boolean
  getInteractCandidate(): MldInteractCandidate | null
  interact(): boolean
  probe: MldProbe
  dispose(): void
}
