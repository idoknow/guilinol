/**
 * 逐实体运动样本缓冲：联机骨干的可复用部分。
 *
 * 设计要点（“可靠状态 + 可丢运动样本”的结构，不复制任何外部实现）：
 * - 可靠通道负责 tick / 实体 base / version / keyframe 列表；
 * - 运动样本可丢、可迟到：超过 TTL 直接丢弃，绝不回放到旧位置；
 * - version 变化或收到 keyframe 时，该实体以新基线立即重建，不做跨版本插值；
 * - 每个实体独立播放头与延迟，慢实体不会被全局播放头反复拉停；
 * - 样本不足时停在最后一个样本（有界），不外推。
 *
 * 本模块只处理已解码的数值样本，与具体传输/编解码无关。
 */

export type MotionSample = {
  id: string
  tick: number
  x: number
  y: number
  z: number
  yaw: number
  v: number
}

export type MotionBaseRow = {id: string} & Record<string, unknown>

export type MotionTracksOptions = {
  /** 超过该时长的样本直接丢弃，不回放。 */
  ttlMs?: number
  /** 每实体环形缓冲容量。 */
  capacity?: number
  /** 实体数上限，防止名册滥用。 */
  maxEntities?: number
  /** 一 tick 的墙钟时长，用来把 tick 换算成毫秒。 */
  tickMs?: number
  now?: () => number
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const validSample = (row: unknown): row is MotionSample => {
  if (row === null || typeof row !== 'object') return false
  const value = row as Record<string, unknown>
  return typeof value.id === 'string' && value.id.length > 0 &&
    Number.isSafeInteger(value.tick) && (value.tick as number) >= 0 &&
    [value.x, value.y, value.z, value.yaw, value.v].every(finite)
}

const lerp = (from: number, to: number, t: number) => from + (to - from) * t

/** 最短弧插值：179° → -179° 不应该让角色转一整圈。 */
export function lerpYaw(from: number, to: number, t: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return from + delta * t
}

export function createMotionTracks(options: MotionTracksOptions = {}) {
  const ttlMs = options.ttlMs ?? 1500
  const capacity = options.capacity ?? 16
  const maxEntities = options.maxEntities ?? 1024
  const tickMs = options.tickMs ?? 50
  const now = options.now ?? (() => performance.now())
  if (!Number.isFinite(ttlMs) || ttlMs < 100 || ttlMs > 30_000) throw new RangeError('ttlMs')
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > 256) throw new RangeError('capacity')
  if (!Number.isInteger(maxEntities) || maxEntities < 1 || maxEntities > 8192) throw new RangeError('maxEntities')
  if (!Number.isFinite(tickMs) || tickMs < 5 || tickMs > 1000) throw new RangeError('tickMs')

  type Track = {
    id: string
    version: number
    base: MotionBaseRow
    samples: MotionSample[]
    lastAt: number
    keyframe: boolean
  }

  const tracks = new Map<string, Track>()
  const stats = {accepted: 0, expired: 0, rejected: 0, keyframes: 0, resets: 0, removed: 0}
  // 全局唯一的服务端 tick 估计：最近 tick + 到达后经过的时间。
  // TTL 与播放头都基于它，客户端本地钟偏差不再影响样本是否过期。
  let serverTick = -1
  let serverAt = 0
  function observe(tick: number, at: number) {
    if (!Number.isSafeInteger(tick) || tick < 0) return
    if (tick > serverTick || serverTick < 0) { serverTick = tick; serverAt = at }
  }
  function serverNow(at = now()) {
    if (serverTick < 0) return 0
    return serverTick * tickMs + Math.max(0, at - serverAt)
  }

  const trim = (rows: MotionSample[]) => rows.length <= capacity ? rows : rows.slice(rows.length - capacity)

  /**
   * 应用一帧可靠状态：base 行 + 这些行使用的 version 与 keyframe 名单。
   * 状态帧里没有的行视为离场。
   */
  function applyState(frame: {
    tick: number
    bases: MotionBaseRow[]
    versions?: ReadonlyMap<string, number> | Record<string, number>
    keyframes?: Iterable<string> | null
    /** 只有全量帧（首发/重同步/基线恢复）才允许“缺席即离场”。 */
    full?: boolean
    /** 显式离场列表（快照 removed 字段），delta 帧靠它删实体。 */
    removed?: Iterable<string> | null
  }, at = now()) {
    if (!Number.isSafeInteger(frame.tick) || frame.tick < 0) throw new RangeError('state tick')
    observe(frame.tick, at)
    if (!Array.isArray(frame.bases)) throw new TypeError('state bases')
    const versionOf = (id: string): number | undefined => {
      const versions = frame.versions
      if (!versions) return undefined
      if (versions instanceof Map) return versions.get(id)
      return (versions as Record<string, number>)[id]
    }
    const keyframes = frame.keyframes ? new Set(frame.keyframes) : undefined
    const seen = new Set<string>()
    let removed = 0
    for (const row of frame.bases) {
      if (!row || typeof row.id !== 'string' || !row.id || seen.has(row.id)) continue
      seen.add(row.id)
      const version = versionOf(row.id)
      const existing = tracks.get(row.id)
      const versionChanged = version !== undefined && existing !== undefined && existing.version !== version
      const forced = keyframes?.has(row.id) === true
      if (!existing && tracks.size >= maxEntities) { stats.rejected++; continue }
      if (!existing || versionChanged || forced) {
        if (existing) stats.resets++
        if (forced) stats.keyframes++
        tracks.set(row.id, {
          id: row.id,
          version: version ?? existing?.version ?? 0,
          base: {...row},
          // 换版本/关键帧：旧样本属于旧基线，全部丢弃。
          samples: [],
          lastAt: at,
          keyframe: forced,
        })
      } else {
        existing.base = {...row}
        existing.lastAt = at
      }
    }
    const explicit = frame.removed ? new Set(frame.removed) : undefined
    for (const id of explicit ?? []) {
      if (typeof id === 'string' && tracks.delete(id)) { removed++; stats.removed++ }
    }
    // delta 帧只带发生变化的行：不在 bases 里的实体只是没变，不是离场。
    if (frame.full !== false) {
      for (const id of [...tracks.keys()]) {
        if (seen.has(id) || explicit?.has(id)) continue
        tracks.delete(id); removed++; stats.removed++
      }
    }
    return {tracked: tracks.size, removed}
  }

  /** 应用一批可丢样本：迟到/重复/未知实体计入 rejected/expired，绝不回放。 */
  function applySamples(rows: readonly MotionSample[], at = now()) {
    if (!Array.isArray(rows) && !(rows instanceof Set)) throw new TypeError('motion samples')
    let accepted = 0
    for (const row of rows) {
      if (!validSample(row)) { stats.rejected++; continue }
      observe(row.tick, at)
      if (serverNow(at) - row.tick * tickMs > ttlMs) { stats.expired++; continue }
      const track = tracks.get(row.id)
      if (!track) { stats.rejected++; continue }
      const last = track.samples[track.samples.length - 1]
      if (last && row.tick <= last.tick) { stats.rejected++; continue }
      track.samples = trim([...track.samples, {...row}])
      track.lastAt = at
      accepted++
    }
    stats.accepted += accepted
    return accepted
  }

  /** 单实体播放头：在相邻样本间插值，样本不足时停在最后一个样本。 */
  function sample(id: string, delayMs = 150, atMs = now()): MotionSample | null {
    const track = tracks.get(id)
    if (!track || track.samples.length === 0) return null
    const rows = track.samples
    const playhead = serverNow(atMs) - delayMs
    const timeOf = (row: MotionSample) => row.tick * tickMs
    if (playhead <= timeOf(rows[0])) return {...rows[0]}
    for (let index = 1; index < rows.length; index++) {
      const a = rows[index - 1]
      const b = rows[index]
      if (playhead <= timeOf(b)) {
        const span = timeOf(b) - timeOf(a)
        const t = span > 0 ? (playhead - timeOf(a)) / span : 0
        return {
          id,
          tick: b.tick,
          x: lerp(a.x, b.x, t),
          y: lerp(a.y, b.y, t),
          z: lerp(a.z, b.z, t),
          yaw: lerpYaw(a.yaw, b.yaw, t),
          v: lerp(a.v, b.v, t),
        }
      }
    }
    return {...rows[rows.length - 1]}
  }

  function base(id: string): MotionBaseRow | null {
    const track = tracks.get(id)
    return track ? {...track.base} : null
  }

  return {
    applyState,
    applySamples,
    sample,
    base,
    has: (id: string) => tracks.has(id),
    clear() { tracks.clear() },
    stats: () => ({...stats, serverTick, serverNow: serverNow()}),
    /** 服务端 tick 估计（毫秒），供渲染层统一取时间基准。 */
    serverNow,
    inspect: () => ({stats: {...stats}, entities: [...tracks.keys()]}),
  }
}
