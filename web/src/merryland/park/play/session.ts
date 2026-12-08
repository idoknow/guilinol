/**
 * IDOK-644 R5 体验会话：集印 + 合影的每帧驱动与 F 键接口（零 THREE / DOM，Node 单测；core/park.ts 创建并持有，ParkScene.play）。
 *
 * - 场景零几何：集印点、合影点只经 HUD / toast 表现（移动档机位 14 三角形余量约 0.2k，见 R5 交接笔记）。
 * - 盖章：接驳 / 排队 / 乘坐 / 合影中不判（blocked 或合影态），其余每帧交给 StampTracker。
 * - 合影：合影点内 F 进入（相机受限环绕、人面向镜头，由 player 实现），再按 F / 走动 / 被接管即退出。
 * - 离园 `reset()`：退出合影、清驻留计时；集印记录在 localStorage 里保留。
 */
import { MLD_STAMP_STORAGE_KEY, type LandSpec, type StampSpec } from '../core/types.ts'
import { photoEntry, photoSpotAt, photoSpots, type PhotoFrame, type PhotoSpot } from './photo.ts'
import { browserStampStorage, createStampBook, createStampTracker, stampPoints, type StampStorage } from './stamps.ts'

/** 会话需要的玩家能力（ParkPlayer 的子集）。 */
export interface PlayPlayer {
  readonly x: number
  readonly z: number
  /** 相机朝向。 */
  readonly yaw: number
  /** 身体朝向。 */
  readonly heading: number
  readonly photoActive: boolean
  enterPhoto(frame: PhotoFrame): void
  exitPhoto(): void
}

export interface PlaySessionOptions {
  readonly specs: readonly LandSpec[]
  readonly player: PlayPlayer
  /** 接驳运镜 / 排队 / 乘坐中：不盖章、不进合影，已在合影的退出。 */
  readonly blocked: () => boolean
  /** 默认取浏览器 localStorage；测试传内存实现，null = 只记内存。 */
  readonly storage?: StampStorage | null
}

export interface StampCount {
  readonly got: number
  readonly total: number
}

export interface PlaySession {
  /** 每帧推进（core/park.ts 在 ride.update 之后调）；返回本帧新盖的印，同时记入待取。 */
  step(dt: number): StampSpec | null
  /** 取走上次以来新盖的印（runtime 出 toast 用；一帧至多一枚），没有返回 null。 */
  takeStamp(): StampSpec | null
  /** HUD 计数（盖章时才换新对象，可按引用比较）。 */
  count(): StampCount
  /** 合影中（HUD 隐藏）。 */
  readonly photo: boolean
  /** F 键文案：合影中「退出合影」，合影点内「合影」，否则 null。 */
  hud(): string | null
  /** F：进 / 出合影；没接住返回 false。 */
  interact(): boolean
  /** 离园：退出合影、清会话态（集印记录保留）。 */
  reset(): void
}

export function createPlaySession(o: PlaySessionOptions): PlaySession {
  const points = stampPoints(o.specs)
  const known = new Set(points.map(p => p.spec.id))
  const storage = o.storage === undefined ? browserStampStorage() : o.storage
  const book = createStampBook(storage, MLD_STAMP_STORAGE_KEY, known)
  const tracker = createStampTracker(points, book)
  const spots = photoSpots(o.specs, points)
  const p = o.player
  const probe = { x: 0, z: 0, yaw: 0, heading: 0 }
  let count: StampCount = { got: tracker.progress().got, total: points.length }
  let spot: PhotoSpot | null = null
  let pending: StampSpec | null = null

  return {
    step(dt) {
      const blocked = o.blocked()
      if (blocked && p.photoActive) p.exitPhoto()
      spot = blocked ? null : photoSpotAt(spots, p.x, p.z)
      probe.x = p.x
      probe.z = p.z
      probe.yaw = p.yaw
      probe.heading = p.heading
      const hit = tracker.step(probe, dt, blocked || p.photoActive)
      // 盖章时重数一遍（写入前合并过别的标签页的印）。
      if (hit) {
        count = { got: tracker.progress().got, total: points.length }
        pending = hit
      }
      return hit
    },
    takeStamp() {
      const s = pending
      pending = null
      return s
    },
    count: () => count,
    get photo() {
      return p.photoActive
    },
    hud() {
      if (p.photoActive) return '退出合影'
      return spot ? '合影' : null
    },
    interact() {
      if (p.photoActive) {
        p.exitPhoto()
        return true
      }
      if (!spot || o.blocked()) return false
      p.enterPhoto(photoEntry(spot, p.x, p.z, p.yaw))
      return true
    },
    reset() {
      if (p.photoActive) p.exitPhoto()
      spot = null
      pending = null
      tracker.reset()
    },
  }
}
