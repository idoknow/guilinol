/**
 * 远端玩家的位置时间轴（IDOK: 联机同步平滑）。
 *
 * 问题：收到 {x,y,z,yaw} 就直接当目标做指数平滑，网络一抖动就表现为
 * 「远处的人来回闪」「突然瞬移」「和旁边的人对不上」。它不是带宽问题，
 * 是没有时间轴——发包节奏的任何抖动都直接变成画面抖动。
 *
 * 做法：服务端给每个位置包带一个单调 tick，客户端按 tick 排队，然后
 * **永远播放一小段固定延迟之前的时刻**，在相邻两个样本之间插值。
 *
 *  - 抖动测量：比较「相邻包的 tick 差」和「实际到达时间差」，用 EMA 平滑，
 *    抖动大就多缓冲几个 tick，用延迟换稳定。
 *  - 播放时钟：不允许直接跳，只允许 ±10% 变速追/等上游，所以既不会累积漂移，
 *    也不会因为单个包延迟就跳一帧。
 *  - 只有偏差超过阈值（重连、传送）才真的重置，重置是唯一会产生跳帧的地方。
 *  - 缓冲空了才外推，且最多 120 ms，避免「贴图一样滑出去再被拉回来」。
 */

/** 服务端 tick 的粒度（ms）。发包上限 20Hz，远端降频时同一 tick 会跨多个包。 */
export const TICK_MS = 50
/** 抖动低于这个值不额外缓冲，正常人看不出差别却白加延迟。 */
const JITTER_FLOOR_MS = 15
/** 抖动补偿最多多等这么多个 tick。 */
const MAX_EXTRA_TICKS = 2
/** 播放速率允许的追帧范围，超出肉眼可见，所以只给 ±10%。 */
const RATE_MIN = 0.9
const RATE_MAX = 1.1
/** 播放时钟与目标偏差超过这么多个 tick，说明不是抖动而是断流/重连。 */
const RESET_TICKS = 20
/** tick 倒退超过这么多，当成新会话处理（重连后服务端 tick 不会倒退，倒退即旧包）。 */
const STALE_TICKS = 8
/** 缓冲空时最多外推多久。 */
const MAX_EXTRAPOLATE_MS = 120
/** 样本上限。20Hz 下 24 个样本 = 1.2 s 历史，够覆盖任何抖动。 */
const CAPACITY = 24

export interface SmoothSample {
  tick: number
  x: number
  y: number
  z: number
  yaw: number
  v: number
}

export interface SmoothPoint {
  x: number
  y: number
  z: number
  yaw: number
  v: number
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const empty = (): SmoothPoint => ({x: 0, y: 0, z: 0, yaw: 0, v: 0})

export function createPoseTrack() {
  const samples: SmoothSample[] = []
  /** 最新样本的 tick。 */
  let head = -1
  /** 最新样本到达的本地时间。 */
  let arrived = 0
  /** 到达抖动的 EMA（ms）。 */
  let jitter = 0
  /** 相邻样本的平均 tick 间隔，远端降频时变大，决定基础延迟。 */
  let tickGap = 1
  /** 播放时钟，单位是 tick（允许小数）。 */
  let playhead: number | undefined
  /** 播放时钟上一次推进的本地时间。 */
  let drawn = 0

  const out = empty()
  const ahead = empty()

  function clear() {
    samples.length = 0
    head = -1
    arrived = 0
    jitter = 0
    tickGap = 1
    playhead = undefined
    drawn = 0
  }

  function push(sample: SmoothSample) {
    const last = samples[samples.length - 1]
    if (last && sample.tick <= last.tick) {
      // 迟到/重复包：落在历史里就丢掉，倒退太多说明换了会话，整条轴重建
      if (last.tick - sample.tick > STALE_TICKS) clear()
      return
    }
    samples.push(sample)
    if (samples.length > CAPACITY) samples.shift()
  }

  /**
   * 收到一个带 tick 的位置。
   * @param now 本地到达时间（performance.now()）
   */
  function receive(tick: number, pose: SmoothPoint, now: number) {
    if (!Number.isFinite(tick) || tick < 0) return
    const last = samples[samples.length - 1]
    if (last && tick <= last.tick && last.tick - tick > STALE_TICKS) {
      // 服务端 tick 大幅倒退：重连或换会话，整条轴重建，让这一包成为新起点
      clear()
    }
    const prev = samples[samples.length - 1]
    if (prev) {
      const expected = (tick - prev.tick) * TICK_MS
      const actual = now - arrived
      // 只统计正常的连续到达：断流恢复时 actual 会很离谱，那是重置不是抖动
      if (expected > 0 && actual > 0 && actual < 1500) {
        const error = Math.abs(actual - expected)
        jitter += (clamp(error, 0, 120) - jitter) * 0.125
      }
      const span = tick - prev.tick
      if (span > 0 && span < 64) tickGap += (span - tickGap) * 0.125
    }
    head = tick
    arrived = now
    push({tick, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, v: pose.v})
  }

  /** 基础延迟：远端的低频样本要跨多个 tick，必须多缓冲几个才插得出来。 */
  const baseTicks = () => clamp(Math.round(2 * tickGap), 2, 8)

  /** 抖动补偿：超过死区的部分折算成 tick，最多再加 MAX_EXTRA_TICKS。 */
  const extraTicks = () => Math.min(MAX_EXTRA_TICKS, Math.max(0, jitter - JITTER_FLOOR_MS) / TICK_MS)

  const delayTicks = () => baseTicks() + extraTicks()

  /**
   * 推进播放时钟。必须在每帧渲染前调用一次。
   * @param now 本地时间
   * @param dt 上一帧到这一帧的秒数
   */
  function advance(now: number, dt: number) {
    if (!samples.length) return
    const delay = delayTicks()
    // 估计「服务端此刻的 tick」：最新样本 + 从它到达至今流逝的时间
    const estimate = head + clamp((now - arrived) / TICK_MS, 0, 64)
    const target = estimate - delay
    if (playhead === undefined || Math.abs(target - playhead) > RESET_TICKS) {
      playhead = target
      drawn = now
      return
    }
    const elapsed = drawn ? Math.max(0, now - drawn) : 0
    const step = elapsed / TICK_MS
    // 落后就稍微加速、超前就稍微减速；只在这条窄带里追，永远不让画面跳
    const rate = clamp(1 + (target - playhead - step) * 0.05, RATE_MIN, RATE_MAX)
    playhead = Math.min(head, playhead + step * rate)
    drawn = now
  }

  function at(tick: number, out2: SmoothPoint) {
    const last = samples[samples.length - 1]
    const first = samples[0]
    if (tick <= first.tick) {
      out2.x = first.x
      out2.y = first.y
      out2.z = first.z
      out2.yaw = first.yaw
      out2.v = first.v
      return
    }
    if (tick >= last.tick) {
      // 缓冲用完了：按最后一段的速度外推，但封顶，避免滑得离谱
      const prev = samples[samples.length - 2]
      const span = prev ? (last.tick - prev.tick) * TICK_MS : TICK_MS
      const over = Math.min(MAX_EXTRAPOLATE_MS, (tick - last.tick) * TICK_MS)
      const k = span > 0 ? over / span : 0
      const dx = prev ? last.x - prev.x : 0
      const dy = prev ? last.y - prev.y : 0
      const dz = prev ? last.z - prev.z : 0
      const dyaw = prev ? wrap(last.yaw - prev.yaw) : 0
      out2.x = last.x + dx * k
      out2.y = last.y + dy * k
      out2.z = last.z + dz * k
      out2.yaw = last.yaw + dyaw * k
      out2.v = last.v
      return
    }
    // 找夹住 tick 的两个样本
    let lo = first
    let hi = last
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].tick >= tick) {
        hi = samples[i]
        lo = samples[i - 1]
        break
      }
    }
    const span = hi.tick - lo.tick
    const f = span > 0 ? clamp((tick - lo.tick) / span, 0, 1) : 0
    out2.x = lo.x + (hi.x - lo.x) * f
    out2.y = lo.y + (hi.y - lo.y) * f
    out2.z = lo.z + (hi.z - lo.z) * f
    out2.yaw = lo.yaw + wrap(hi.yaw - lo.yaw) * f
    out2.v = lo.v + (hi.v - lo.v) * f
  }

  /** 当前应该画在哪里。没有样本时返回 null，调用方退回旧的平滑逻辑。
   *  注意：返回的是内部复用的缓冲，需要保留请立刻取值。 */
  function sample(out2: SmoothPoint = out): SmoothPoint | null {
    if (!samples.length || playhead === undefined) return null
    at(playhead, out2)
    return out2
  }

  /**
   * 播放头往前推 dt 之后的位置。竖直速度要从两次采样的高度差推，
   * 直接用「最新包的高度」会把缓冲延迟误判成上升/下落。
   */
  function sampleAhead(dt: number, out2: SmoothPoint = ahead): SmoothPoint | null {
    if (!samples.length || playhead === undefined) return null
    at(playhead + dt * (1000 / TICK_MS), out2)
    return out2
  }

  /** 是否已经完全跟不上（长时间没有新包），调用方应退回兜底表现。 */
  const starving = (now: number) => !samples.length || now - arrived > 3000

  return {
    receive,
    advance,
    sample,
    sampleAhead,
    clear,
    starving,
    /** 诊断用：当前缓冲深度与抖动估计。 */
    stats: () => ({depth: samples.length, jitter: Math.round(jitter), delayTicks: delayTicks(), tickGap: +tickGap.toFixed(2), playhead: playhead ?? null, head}),
  }
}

export type PoseTrack = ReturnType<typeof createPoseTrack>
