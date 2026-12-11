/**
 * 片区 BGM 文件循环播放器（纯 Web Audio，不依赖 vite 资源导入，可在 node 下用假 ctx 单测）。
 *
 * AAC 有编码延迟 / 补帧，`AudioBufferSourceNode.loop = true` 的回绕点会出可闻的缝。
 * 这里改为「接力」：同一份 AudioBuffer 排成首尾相接的两路 source，接缝处做 XFADE_S 秒等功率交叉淡化，
 * 每帧由 pump() 沿 ctx.currentTime 续排；停排时记下播放位置，恢复时从该位置续上。
 */

/** 接缝交叉淡化时长。 */
export const BGM_XFADE_S = 1.5
/** 至少提前排好多少秒（须明显大于一帧卡顿，覆盖整个淡化段）。 */
export const BGM_SCHEDULE_AHEAD_S = 5
/** 续上 / 补排时的短淡入。 */
const RESUME_FADE_IN_S = 0.4
const START_FADE_IN_S = 0.25
const LATE_FADE_IN_S = 0.3
const START_DELAY_S = 0.03
const STOP_FADE_TAU_S = 0.03
const STOP_AFTER_S = 0.3
const CURVE_POINTS = 48
const MAX_SEGMENTS_PER_PUMP = 4

/** 等功率淡入 / 淡出曲线（sin / cos），首尾相接的两路在接缝处总功率恒定。 */
export const FADE_IN_CURVE: Float32Array = new Float32Array(CURVE_POINTS)
export const FADE_OUT_CURVE: Float32Array = new Float32Array(CURVE_POINTS)
for (let i = 0; i < CURVE_POINTS; i++) {
  const a = (i / (CURVE_POINTS - 1)) * (Math.PI / 2)
  FADE_IN_CURVE[i] = Math.sin(a)
  FADE_OUT_CURVE[i] = Math.cos(a)
}

/**
 * 单曲循环形状：接缝交叠时长 + 首尾裁掉的静音（秒）。
 * 无缝整切的曲子交叠只需几毫秒（防爆点），有静音边 / 收尾渐弱的曲子先裁再长淡化。
 */
export interface BgmLoopShape {
  readonly xfadeS?: number
  readonly headS?: number
  readonly tailS?: number
}

/** 实际交叉淡化时长：不超过（循环段）长度的 1/4，保证两段淡化互不重叠。 */
export function bgmXfadeS(durationS: number, wantS: number = BGM_XFADE_S): number {
  if (!Number.isFinite(durationS) || durationS <= 0) return 0
  const want = Number.isFinite(wantS) && wantS > 0 ? wantS : BGM_XFADE_S
  return Math.min(want, durationS / 4)
}

/** 循环区间 [head, end) 与交叠时长；首尾各最多裁曲长的 1/4，非法值按 0。 */
export function bgmLoopSpan(durationS: number, shape?: BgmLoopShape): { head: number; end: number; xfade: number } {
  if (!Number.isFinite(durationS) || durationS <= 0) return { head: 0, end: 0, xfade: 0 }
  const trim = (v: number | undefined) => (Number.isFinite(v) && (v as number) > 0 ? Math.min(v as number, durationS / 4) : 0)
  const head = trim(shape?.headS)
  const end = durationS - trim(shape?.tailS)
  return { head, end, xfade: bgmXfadeS(end - head, shape?.xfadeS) }
}

/**
 * 续播起点：位置落在循环段末 2 个淡化段以内（来不及放完整淡入 + 淡出）、或在裁掉的片头里，就回到段头；
 * 非法值（负数 / NaN）同样回到段头。
 */
export function bgmResumeOffset(posS: number, durationS: number, shape?: BgmLoopShape): number {
  const { head, end, xfade } = bgmLoopSpan(durationS, shape)
  if (!Number.isFinite(posS) || posS <= head || !(end > head)) return head
  const p = posS % durationS
  return p <= head || end - p < 2 * xfade + 0.5 ? head : p
}

export interface BgmSegment {
  readonly src: AudioBufferSourceNode
  readonly env: GainNode
  /** ctx 时间：这一段开始发声。 */
  readonly startCtx: number
  /** 这一段从曲内哪一秒开始。 */
  readonly offset: number
  ended: boolean
}

export interface BgmLoop {
  /** 本次激活专属的出口推子：停排时单独淡出，不碰片区总推子。 */
  readonly out: GainNode
  readonly buffer: AudioBuffer
  readonly xfade: number
  /** 循环段：续排的段从 head 起放到 end（裁掉首尾静音）。 */
  readonly head: number
  readonly end: number
  readonly segments: BgmSegment[]
  /** 下一段应开始发声的 ctx 时间（= 上一段末尾 - XFADE_S）。 */
  nextStartCtx: number
}

function scheduleCurve(param: AudioParam, curve: Float32Array, at: number, dur: number, from: number, to: number): void {
  try {
    param.setValueCurveAtTime(curve, at, dur)
  } catch {
    // 个别旧内核不支持曲线：退化为线性斜坡
    param.setValueAtTime(from, at)
    param.linearRampToValueAtTime(to, at + dur)
  }
}

function disposeSegment(loop: BgmLoop, seg: BgmSegment): void {
  if (seg.ended) return
  seg.ended = true
  try {
    seg.src.disconnect()
  } catch {
    // 已断开
  }
  try {
    seg.env.disconnect()
  } catch {
    // 已断开
  }
  const i = loop.segments.indexOf(seg)
  if (i >= 0) loop.segments.splice(i, 1)
}

function scheduleSegment(ac: AudioContext, loop: BgmLoop, startCtx: number, offset: number, fadeInS: number): void {
  const rem = loop.end - offset
  const endCtx = startCtx + rem

  const src = ac.createBufferSource()
  src.buffer = loop.buffer
  const env = ac.createGain()
  env.gain.value = 0
  src.connect(env)
  env.connect(loop.out)

  // 淡入不得越过淡出起点（两条曲线不能在同一 AudioParam 上重叠）
  const fadeIn = Math.max(0.01, Math.min(fadeInS, rem - loop.xfade))
  scheduleCurve(env.gain, FADE_IN_CURVE, startCtx, fadeIn, 0, 1)
  scheduleCurve(env.gain, FADE_OUT_CURVE, endCtx - loop.xfade, loop.xfade, 1, 0)

  const seg: BgmSegment = { src, env, startCtx, offset, ended: false }
  loop.segments.push(seg)
  src.onended = () => disposeSegment(loop, seg)
  src.start(startCtx, offset)
  src.stop(endCtx + 0.05)

  loop.nextStartCtx = endCtx - loop.xfade
}

/** 在 now 起排出首段并返回循环句柄；resumePosS 为上次停排时的曲内位置（秒）。 */
export function startBgmLoop(
  ac: AudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  resumePosS: number,
  now: number,
  shape?: BgmLoopShape,
): BgmLoop {
  const out = ac.createGain()
  out.gain.value = 1
  out.connect(dest)
  const { head, end, xfade } = bgmLoopSpan(buffer.duration, shape)
  const loop: BgmLoop = { out, buffer, xfade, head, end, segments: [], nextStartCtx: now }
  const offset = bgmResumeOffset(resumePosS, buffer.duration, shape)
  scheduleSegment(ac, loop, now + START_DELAY_S, offset, offset > head ? RESUME_FADE_IN_S : START_FADE_IN_S)
  pumpBgmLoop(ac, loop, now)
  return loop
}

/** 每帧调用：保证未来 BGM_SCHEDULE_AHEAD_S 秒内的段都已排好（含接缝处的下一路）。 */
export function pumpBgmLoop(ac: AudioContext, loop: BgmLoop, now: number): void {
  for (let n = 0; n < MAX_SEGMENTS_PER_PUMP && loop.nextStartCtx < now + BGM_SCHEDULE_AHEAD_S; n++) {
    let start = loop.nextStartCtx
    let fadeIn = loop.xfade
    if (start < now + START_DELAY_S) {
      // 主线程长卡顿后补排：上一段已放完（或淡出到一半），从 now 起以短淡入接上
      start = now + START_DELAY_S
      fadeIn = LATE_FADE_IN_S
    }
    scheduleSegment(ac, loop, start, loop.head, Math.min(fadeIn, (loop.end - loop.head) / 4))
  }
}

/** 当前曲内位置（秒），用于停排后续上。首段尚未开始发声时取首段起点。 */
export function bgmLoopPosition(loop: BgmLoop, now: number): number {
  const dur = loop.buffer.duration
  if (!(dur > 0) || loop.segments.length === 0) return 0
  let primary: BgmSegment | null = null
  for (const seg of loop.segments) {
    if (seg.startCtx <= now && (!primary || seg.startCtx > primary.startCtx)) primary = seg
  }
  if (!primary) return loop.segments[0].offset
  const p = primary.offset + (now - primary.startCtx)
  return p < loop.end ? p : loop.head + ((p - loop.end) % Math.max(1e-3, loop.end - loop.head))
}

/** 停排：出口推子快速淡出，随后停掉全部 source 并断开节点（不留残余）。 */
export function stopBgmLoop(loop: BgmLoop, now: number): void {
  try {
    loop.out.gain.cancelScheduledValues(now)
    loop.out.gain.setTargetAtTime(0, now, STOP_FADE_TAU_S)
  } catch {
    // 忽略：下面的 stop 兜底
  }
  const segs = [...loop.segments]
  loop.segments.length = 0
  for (const seg of segs) {
    seg.src.onended = null
    try {
      seg.src.stop(now + STOP_AFTER_S)
    } catch {
      // 已停止
    }
  }
  // 淡出结束后再断开（计时器而非 onended：尚未开始的 source / 被挂起的 ctx 都不保证触发 ended）
  const timer = setTimeout(() => {
    for (const seg of segs) {
      seg.ended = true
      try {
        seg.src.disconnect()
      } catch {
        // 已断开
      }
      try {
        seg.env.disconnect()
      } catch {
        // 已断开
      }
    }
    try {
      loop.out.disconnect()
    } catch {
      // 已断开
    }
  }, (STOP_AFTER_S + 0.2) * 1000)
  // node 单测里不阻塞进程退出；浏览器返回 number 无此方法
  ;(timer as { unref?: () => void }).unref?.()
}

/** 立即断开（dispose / 拆图用）：不等淡出。 */
export function disposeBgmLoopNow(loop: BgmLoop): void {
  for (const seg of [...loop.segments]) {
    seg.src.onended = null
    try {
      seg.src.stop()
    } catch {
      // 已停止
    }
    disposeSegment(loop, seg)
  }
  try {
    loop.out.disconnect()
  } catch {
    // 已断开
  }
}
