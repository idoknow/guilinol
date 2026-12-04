/**
 * 联机同步的共享时间轴。
 *
 * 一个全局时钟 + 每个角色一份位置缓冲。
 *
 * 为什么必须共享时钟：远端玩家的位置被网络抖动污染，如果每人各算一套播放头，
 * A 可能画在 tick 100、B 画在 tick 102，两个人的相对位置就差了 100ms——
 * 这本身就是「不同步」。共用一个播放头，所有人都在同一刻被绘制。
 *
 * 为什么每个角色仍要独立缓冲：抖动、降频、丢包各自发生，缓冲深度要跟着各自的
 * 发包节奏走，不能一个人网络差就拖慢全场。
 *
 * 关键点：
 *  - 位置包带服务端 tick，客户端按 tick 排队，永远播放一小段延迟之前的时刻。
 *  - 抖动用「tick 差 vs 到达间隔差」的 EMA 估出来，抖得厉害就多缓冲几格。
 *  - 播放头只允许 ±10% 变速追/等上游：不跳帧，也不会累积漂移。
 *  - 缓冲空了才外推，且封顶，避免「滑出去再被拉回来」。
 *  - 载具位姿与人存在同一份样本里：车单独一条时间线一定会和人错开。
 */

/** 服务端 tick 的粒度（ms）。发包上限 20Hz；远端降频时同一 tick 跨多个包。 */
export const TICK_MS = 50
/** 抖动死区：低于这个值不额外缓冲（看不出差别，却白加延迟）。 */
const JITTER_FLOOR_MS = 15
/** 抖动补偿最多多等这么多个 tick。 */
const MAX_EXTRA_TICKS = 2
/** 追帧速率范围。±10% 肉眼不可见；再大就成了「加速跑」。 */
const RATE_MIN = 0.9
const RATE_MAX = 1.1
/** 播放头与目标偏差超过这么多格，判定为断流/重连而不是抖动。 */
const RESET_TICKS = 20
/** 单次推进间隔超过这么久（切后台回来），直接重新对齐。 */
const RESYNC_AFTER_MS = 1000
/** 缓冲里相邻样本间隔超过这么久，中间那段就是没有观测的空洞。
 *  不能用 STALE_TICKS：5Hz 远端丢两个包就有 400ms 间隔，那是正常丢包，
 *  清掉反而让它重新入场。真正的断流是秒级，取 800ms。 */
export const GAP_CLEAR_MS = 800

export function createCorrection(){
  let x=0,y=0,z=0,yaw=0
  return {
    settled:()=>Math.hypot(x,y,z)<.01 && Math.abs(yaw)<.001,
    reset(dx:number,dy:number,dz:number,angle:number,speed:number){
      const hard=Math.hypot(dx,dy,dz)>Math.max(5,speed*.5)
      x=hard?0:dx;y=hard?0:dy;z=hard?0:dz
      yaw=Math.atan2(Math.sin(angle),Math.cos(angle))
    },
    step(dt:number,target:{x:number,y:number,z:number,yaw:number}){
      const decay=Math.exp(-12*Math.max(0,dt))
      x*=decay;y*=decay;z*=decay;yaw*=decay
      target.x+=x;target.y+=y;target.z+=z;target.yaw+=yaw
    },
  }
}
/** 缓冲空时最多外推多久。 */
const MAX_EXTRAPOLATE_MS = 120
/** 每个角色的样本上限：20Hz 下 24 个 = 1.2s 历史。 */
const CAPACITY = 24

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/**
 * 共享时钟：估计「服务端此刻是第几 tick」，并维护一个全场共用的播放头。
 * 全场只有一个实例。
 */
export function createSyncClock() {
  /** 最新收到的 tick。 */
  let latest = -1
  /** 最新样本到达的本地时间。 */
  let receivedAt = 0
  /** 到达抖动 EMA（ms）。 */
  let jitter = 0
  /** 相邻 tick 的平均跨度；远端降频时会变大。 */
  let tickGap = 1
  /** 播放头（tick，可带小数）。 */
  let head: number | undefined
  /** 上次推进播放头的本地时间。 */
  let drawnAt = 0

  function reset() {
    latest = -1
    receivedAt = 0
    jitter = 0
    tickGap = 1
    head = undefined
    drawnAt = 0
  }

  /** 收到服务端 tick 时调用（每帧一次即可，传最大 tick）。 */
  function receive(tick: number, now: number) {
    if (!Number.isFinite(tick) || tick < 0) return
    const previous = latest
    if (latest >= 0 && tick < latest) {
      // 服务端 tick 是绝对时间且单调，倒退只可能是乱序迟到的包。
      // 那时候重置整条时间轴会让全场一起后退（一个迟到包惩罚所有人），
      // 正确做法是直接丢弃：这个时刻的信息已经过期，但对别人仍然有效。
      return
    }
    if (latest >= 0 && tick > latest) {
      const expected = (tick - latest) * TICK_MS
      const actual = now - receivedAt
      // 断流恢复时 actual 会很离谱，那是重置不是抖动
      if (actual > 0 && actual < 1500) {
        jitter += (Math.min(Math.abs(actual - expected), 120) - jitter) * 0.125
      }
      const span = tick - latest
      if (span <= GAP_CLEAR_MS / TICK_MS) tickGap += (span - tickGap) * 0.125
    }
    latest = tick
    // 只有「真的往前推进」才刷新到达时刻。同一 tick 会被别人重复喂入，
    // 若每次都刷新 receivedAt，estimate() 会被拽回去（实测偏 -14ms），
    // 共享播放头就被系统性往后压。
    if (previous !== tick) receivedAt = now
  }

  /** 基础延迟：至少落后一个发包间隔，否则没有「下一帧」可插。
   *  20Hz → 2 格 = 100ms；5Hz（AOI 外圈）→ 5 格 = 250ms。
   *  再多就没有信息增益，只是白白让人晚看见别人。 */
  const baseDelay = () => clamp(Math.round(tickGap) + 1, 2, 6)

  /** 抖动补偿。 */
  const extraDelay = () => Math.min(MAX_EXTRA_TICKS, Math.max(0, jitter - JITTER_FLOOR_MS) / TICK_MS)

  /** 渲染要落后多少格。 */
  const delayTicks = () => baseDelay() + extraDelay()

  /** 估计「服务端此刻」的 tick（不含延迟）。 */
  function estimate(now: number) {
    if (latest < 0) return 0
    return latest + clamp((now - receivedAt) / TICK_MS, 0, 64)
  }

  /**
   * 推进播放头，返回这一帧应绘制的 tick。
   * 全场每帧只调用一次，所有角色共用这个返回值。
   */
  function advance(now: number): number | undefined {
    if (latest < 0) return undefined
    // 播放头永远不能越过「最新样本 + 外推窗口」。这条上限必须同时约束
    // 对齐分支和追帧分支：只约束后者的话，断流时 target 会一路涨到
    // latest+62，对齐分支把 head 设过去、下一帧又被夹回来，两帧来回
    // 抖 ±2 秒——比硬停住更糟，正是玩家说的频闪。
    const ceiling = latest + MAX_EXTRAPOLATE_MS / TICK_MS
    const target = Math.min(ceiling, estimate(now) - delayTicks())
    const elapsed = drawnAt ? Math.max(0, now - drawnAt) : 0
    if (head === undefined || elapsed > RESYNC_AFTER_MS || Math.abs(target - head) > RESET_TICKS) {
      // 首次、切后台回来、或真断流：直接对齐到已夹取的目标。
      head = target
      drawnAt = now
      return head
    }
    const step = elapsed / TICK_MS
    const rate = clamp(1 + (target - head - step) * 0.05, RATE_MIN, RATE_MAX)
    // 上限是「最新 tick + 外推窗口」：只夹到 latest 的话播放头进不了外推区，
    // 断流时画面会硬停住，与「外推封顶」的设计不符。
    head = Math.min(ceiling, head + step * rate)
    drawnAt = now
    return head
  }

  return {
    receive,
    advance,
    reset,
    estimate,
    /** 当前播放头；没数据时 undefined。 */
    position: () => head,
    baseDelay,
    delayTicks,
    stats: () => ({
      latest,
      jitter: Math.round(jitter),
      delay: +delayTicks().toFixed(2),
      gap: +tickGap.toFixed(2),
      head: head === undefined ? null : +head.toFixed(2),
    }),
  }
}

export type SyncClock = ReturnType<typeof createSyncClock>

export interface PoseInput {
  x: number
  y: number
  z: number
  yaw: number
  v: number
  /** 载具世界位置；徒步时省略，等于人物位置。 */
  bx?: number
  bz?: number
  byaw?: number
  /** 车身相对人的高度差。 */
  vo?: number
  /** 有载具。 */
  riding?: boolean
}

export interface PosePoint {
  x: number
  y: number
  z: number
  yaw: number
  v: number
  bx: number
  bz: number
  byaw: number
  vo: number
  riding: boolean
}

interface PoseSample extends PosePoint {
  tick: number
}

const blank = (): PosePoint => ({x: 0, y: 0, z: 0, yaw: 0, v: 0, bx: 0, bz: 0, byaw: 0, vo: 0, riding: false})

/**
 * 单个角色的位置缓冲：按 tick 存样本，用共享播放头取值。
 * 载具位姿与人存在同一个样本里，天然不可能错开。
 */
export function createPoseBuffer() {
  const samples: PoseSample[] = []
  const out = blank()
  const gaps:number[]=[]
  let streamDelay=2, sampledTick=-Infinity

  function clear() {
    samples.length = 0
    gaps.length=0; streamDelay=2; sampledTick=-Infinity
  }

  function receive(tick: number, pose: PoseInput) {
    if (!Number.isFinite(tick) || tick < 0) return
    const last = samples[samples.length - 1]
    if (last) {
      if (tick < last.tick) return
      if (tick === last.tick) samples.pop()
      // 间隔远超正常发包节奏：中间那段没有观测。保留旧样本会让 at() 在
      // 「很久以前」和「现在」之间做假插值，画出一个不存在的中间位置
      //（实测断流 3 秒会造成 13.9m 的假瞬移）。清掉，让这个包成为起点。
      if ((tick - last.tick) * TICK_MS > GAP_CLEAR_MS) clear()
      else if(tick>last.tick){
        gaps.push(tick-last.tick);if(gaps.length>8)gaps.shift()
        const sorted=gaps.slice().sort((left,right)=>left-right),middle=sorted.length>>1
        const median=sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2
        streamDelay=clamp(Math.round(median)+1,2,6)
      }
    }
    samples.push({
      tick,
      x: pose.x,
      y: pose.y,
      z: pose.z,
      yaw: pose.yaw,
      v: pose.v,
      bx: pose.bx ?? pose.x,
      bz: pose.bz ?? pose.z,
      byaw: pose.byaw ?? pose.yaw,
      vo: pose.vo ?? 0,
      riding: pose.riding ?? false,
    })
    if (samples.length > CAPACITY) samples.shift()
  }

  /** 有没有可用样本；调用方据此决定是否退回旧的平滑逻辑。 */
  const ready = () => samples.length > 0

  /** 最新样本的 tick。 */
  const latest = () => (samples.length ? samples[samples.length - 1].tick : -1)

  function copy(from: PoseSample, to: PosePoint) {
    to.x = from.x
    to.y = from.y
    to.z = from.z
    to.yaw = from.yaw
    to.v = from.v
    to.bx = from.bx
    to.bz = from.bz
    to.byaw = from.byaw
    to.vo = from.vo
    to.riding = from.riding
  }

  /**
   * 在给定 tick 处取值。两端之外分别取端点 / 有上限外推。
   * 返回内部复用对象，需要保留请立刻取值。
   */
  function at(tick: number, to: PosePoint = out): PosePoint | null {
    if (!samples.length) return null
    const last = samples[samples.length - 1]
    const first = samples[0]
    if (tick <= first.tick) {
      copy(first, to)
      return to
    }
    if (tick >= last.tick) {
      const prev = samples[samples.length - 2]
      if (!prev) {
        copy(last, to)
        return to
      }
      const span = (last.tick - prev.tick) * TICK_MS
      const over = Math.min(MAX_EXTRAPOLATE_MS, (tick - last.tick) * TICK_MS)
      // k 必须封顶到 1：按「最后一段位移」外推一整段是合理的，超过一段就是
      // 拿旧速度赌未来。样本间隔很小（1 tick）时 over/span 能到 2.4，
      // 刚停下或急转的人会被推出 2.4 个身位再被拉回来——那一下就是过冲。
      const k = span > 0 ? Math.min(1, over / span) : 0
      to.x = last.x + (last.x - prev.x) * k
      to.y = last.y + (last.y - prev.y) * k
      to.z = last.z + (last.z - prev.z) * k
      to.yaw = last.yaw + wrap(last.yaw - prev.yaw) * k
      to.bx = last.bx + (last.bx - prev.bx) * k
      to.bz = last.bz + (last.bz - prev.bz) * k
      to.byaw = last.byaw + wrap(last.byaw - prev.byaw) * k
      to.v = last.v
      to.vo = last.vo
      to.riding = last.riding
      return to
    }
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
    to.x = lo.x + (hi.x - lo.x) * f
    to.y = lo.y + (hi.y - lo.y) * f
    to.z = lo.z + (hi.z - lo.z) * f
    to.yaw = lo.yaw + wrap(hi.yaw - lo.yaw) * f
    to.v = lo.v + (hi.v - lo.v) * f
    to.bx = lo.bx + (hi.bx - lo.bx) * f
    to.bz = lo.bz + (hi.bz - lo.bz) * f
    to.byaw = lo.byaw + wrap(hi.byaw - lo.byaw) * f
    to.vo = lo.vo + (hi.vo - lo.vo) * f
    // 上下车是离散状态，不插值
    to.riding = f < 0.5 ? lo.riding : hi.riding
    return to
  }

  function sampleShared(head:number,baseDelay:number,target?:PosePoint){
    sampledTick=Math.min(latest()+MAX_EXTRAPOLATE_MS/TICK_MS,Math.max(sampledTick,head-Math.max(0,streamDelay-baseDelay)))
    return at(sampledTick,target)
  }
  return {receive, at, sampleShared, clear, ready, latest}
}

export type PoseBuffer = ReturnType<typeof createPoseBuffer>
