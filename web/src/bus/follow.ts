/**
 * IDOK-853 / IDOK-1165：客户端画出来的公交车跟着权威车队走（authority.ts）。
 *
 * 权威车队跑在车辆核心上（lib/bus-fleet.mjs + lib/traffic-core/），公交和社会车辆在同一个模拟里互相可见，
 * 跟车、等灯、让行、进出站都已经在权威状态里，所以这里只做插值：追上权威位置、停站对齐站点、开关门、
 * 车灯（转向灯 / 刹车灯来自核心）。不再有「被本机车流挡住就落后、挡太久就穿过去」的兜底。
 */
import type {AuthorityBus} from './authority.ts'
import type {BusAgentState} from './schedule.ts'

/** 和权威位置差这么多直接跳过去（刚出现、服务器重启、断线重连）。 */
const SNAP_M = 54
/** 一帧超过这么久（低帧率、切回标签页）：直接对齐权威位置，否则会越落越远、错过停站开门。 */
const SLOW_FRAME_SEC = 0.25
const ACCEL = 2.7
const DECEL = 3.6

/**
 * 每辆车的插值状态：上一份权威状态的时刻和车速，以及由相邻两份算出的加速度（m/s²，平滑过）。
 * 服务端 0.5 s 才推一次，进站减速时按实测减速度外推，画出来的车才不会追上外推点停住、等下一份再走（一卡一卡）。
 */
export interface FollowState {
  at: number
  v: number
  acc: number
}

export function createFollowState(): FollowState {
  return {at: 0, v: 0, acc: 0}
}

/** 实测加速度的范围：比核心最急的刹车略宽，起步不超过公交的加速能力。 */
const ACC_MIN = -4.5
const ACC_MAX = 1.6

const TURN_SIGNAL = {none: 0, left: -1, right: 1, hazard: 1} as const

/** 推进一辆车的显示状态，返回车实际走了多少米。 */
export function followAuthority(
  agent: BusAgentState,
  a: AuthorityBus,
  dt: number,
  nowMs: number,
  state: FollowState,
): number {
  const poly = agent.polyline
  const stops = poly.route.stops
  if (a.at && a.at !== state.at) {
    const span = (a.at - state.at) / 1000
    if (state.at && span > 0.05 && span < 3) {
      const measured = Math.max(ACC_MIN, Math.min(ACC_MAX, (a.v - state.v) / span))
      state.acc += (measured - state.acc) * 0.6
    } else state.acc = 0
    state.at = a.at
    state.v = a.v
  }
  const extrap = a.stop >= 0 || a.doorPhase !== 'closed' ? 0 : Math.max(0, Math.min(1.2, (nowMs - a.at) / 1000))
  // 外推：按相邻两份权威状态实测的加减速度走（v·t + ½·a·t²，减到 0 为止）；进站不越过站点，免得停站时车往回跳。
  // 还没测到减速、但核心说在减速（进站、等灯、跟车）时，先按 2.2 m/s² 刹车外推。
  const braking =
    a.motion === 'approaching' ||
    a.motion === 'signal_wait' ||
    a.motion === 'traffic_wait' ||
    a.motion === 'player_wait'
  const acc = state.acc < -0.05 ? state.acc : braking ? -2.2 : Math.max(0, state.acc)
  const tStop = acc < 0 ? a.v / -acc : Infinity
  const tt = Math.min(extrap, tStop)
  let ahead0 = a.v * tt + 0.5 * acc * tt * tt
  if (a.motion === 'approaching') ahead0 = Math.min(ahead0, poly.forwardDist(a.s, stops[a.next].s))
  const target = a.at ? poly.wrap(a.s + Math.max(0, ahead0)) : a.s
  const prevS = agent.s
  let err = poly.signedDist(agent.s, target)

  if (agent.coasting || dt > SLOW_FRAME_SEC || Math.abs(err) > SNAP_M || err < -25) {
    agent.s = target
    agent.speed = a.v
    agent.coasting = false
    err = 0
  }

  // 想要的速度：权威车速 + 追赶量；本机跑到权威前面了就停下等它
  let desired = err < -0.5 ? 0 : Math.max(0, a.v + Math.max(-3, Math.min(5, err * 0.9)))
  // 追近停着（或很慢）的权威位置时按舒适减速度收住，不在最后一帧急停
  if (desired > 0) desired = Math.min(desired, a.v + Math.sqrt(2 * 2.4 * Math.max(0, err)))
  const prevSpeed = agent.speed
  agent.speed =
    agent.speed < desired ? Math.min(desired, agent.speed + ACCEL * dt) : Math.max(desired, agent.speed - DECEL * dt)
  let step = agent.speed * dt
  // 不超过权威位置（停站时正好停在站点上）
  if (step > err + 0.05) step = Math.max(0, err)
  agent.s = poly.wrap(agent.s + step)
  const gap = poly.signedDist(agent.s, a.s)
  const caught = Math.abs(gap) < 1.5

  if (a.stop >= 0 && caught) {
    if (gap > 0) agent.s = a.s
    agent.speed = 0
    agent.atStopIndex = a.stop
    agent.nextStopIndex = a.stop
    agent.lastDepartedStopIndex = -1
    agent.doorPhase = a.doorPhase
    agent.frontDoorOpen = a.door
    agent.rearDoorOpen = a.door
    agent.motion = 'dwelling'
    agent.turnSignal = a.indicator ? TURN_SIGNAL[a.indicator] : a.doorPhase === 'closing' ? -1 : 1
    agent.brakeLight = true
  } else {
    agent.atStopIndex = -1
    agent.nextStopIndex = a.stop >= 0 ? a.stop : a.next
    agent.lastDepartedStopIndex =
      a.stop >= 0 ? (a.stop - 1 + stops.length) % stops.length : (a.next - 1 + stops.length) % stops.length
    agent.doorPhase = 'closed'
    agent.frontDoorOpen = 0
    agent.rearDoorOpen = 0
    agent.motion = caught
      ? a.motion === 'dwelling'
        ? 'approaching'
        : a.motion === 'player_wait'
          ? 'traffic_wait'
          : a.motion
      : 'cruising'
    if (a.indicator) agent.turnSignal = TURN_SIGNAL[a.indicator]
    else agent.turnSignal = poly.forwardDist(agent.s, stops[agent.nextStopIndex].s) < 36 ? 1 : 0
    agent.brakeLight = a.brake || agent.speed < prevSpeed - 0.01 || agent.speed < 0.25
  }
  agent.trafficStuckSec = 0

  const moved = poly.forwardDist(prevS, agent.s)
  const travelled = moved > poly.totalLength / 2 ? 0 : moved
  agent.wheelSpin = (agent.wheelSpin + travelled / 0.48) % (Math.PI * 2)
  // 车身位姿：和服务端核心同一个自行车模型（后轴沿线路、车头外摆），只由 s 决定
  poly.samplePose(agent.s, agent.pose)
  // 核心公交绕开停着不走的车或挡路的玩家时偏出车道（lib/traffic-core/bypass.mjs）：沿线路法向平移。
  const side = (agent.side ?? 0) + ((a.side ?? 0) - (agent.side ?? 0)) * Math.min(1, dt * 3)
  agent.side = Math.abs(side) < 0.01 && !a.side ? 0 : side
  if (agent.side) {
    agent.pose.x -= agent.pose.uz * agent.side
    agent.pose.z += agent.pose.ux * agent.side
  }
  const rawSteer = Math.max(-0.42, Math.min(0.42, -agent.pose.curvature * 5.8))
  agent.steer += (rawSteer - agent.steer) * Math.min(1, dt * 8)
  return travelled
}

/** 离玩家很远、不画的车：只更新位置（站台倒计时用）。 */
export function coastTo(agent: BusAgentState, s: number, next: number): void {
  agent.coasting = true
  agent.s = s
  agent.speed = agent.polyline.route.cruiseSpeedMs * 0.7
  agent.atStopIndex = -1
  agent.nextStopIndex = next
  agent.doorPhase = 'closed'
  agent.frontDoorOpen = 0
  agent.rearDoorOpen = 0
  agent.motion = 'cruising'
  agent.polyline.sample(s, agent.pose)
}
