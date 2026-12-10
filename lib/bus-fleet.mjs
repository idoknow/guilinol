// IDOK-853：公交车队的权威模拟。联机时跑在 rt 服务端，单人离线时跑在浏览器里，两边是同一份代码。
//
// 以前每个客户端各自模拟公交，刹车看的是本机的路人车流、路边停的车、站牌护栏，
// 一蹭到就停在原地等（截图里 11 路贴着中央绿化带卡死）。现在车队只看这几样：
//   - 时刻表（全服同一个钟）、站点停靠和开关门；
//   - 红绿灯（和客户端同一份配时，时钟 = 全服时间）；
//   - 前方同向的公交车（不分线路）；
//   - 联机玩家（站在车前会停，但最多等几秒，之后照常开走，绝不无限期卡住）。
// 路人车流、停着的车这些只存在于各自客户端的东西不再影响车队；客户端画车时可以为它们稍微落后几米，
// 被挡太久就直接穿过去追上（见 web/src/bus/follow.ts）。
//
// 纯 JS：只依赖 lib/traffic-core/（信号求值）。rt 镜像拷这个文件和 traffic-core/ 目录，浏览器端由 vite 打包。

import {createSignalPlan} from './traffic-core/signals.mjs'
import {matchLine, nearestLane, placeStop, projectOnLine} from './traffic-core/transit.mjs'
import {createVehicleSim, routeLinks} from './traffic-core/vehicles.mjs'

/** @typedef {'run'|'dwell'} BusMode */

export const BUS_FLEET = Object.freeze({
  tickSec: 0.2,
  accel: 1.3,
  decel: 1.65,
  brake: 3.0,
  doorSec: 1.25,
  dwellBaseSec: 8,
  dwellMinSec: 5,
  /** 比时刻表早到时最多在站里多等这么久，把发车间隔拉匀。 */
  dwellEarlyMaxSec: 12,
  /** 上下车的乘客、车门口的玩家最多让车多停这么久。 */
  holdMaxSec: 15,
  bodyM: 10.5,
  /** 跟车时车头离前车车尾至少留这么多。 */
  followGapM: 3,
  /** 车头前多远内的玩家算挡路（13 m/s 按 3 m/s² 刹停要 28.2 m，再留余量）。 */
  playerAheadM: 36,
  playerLaneM: 1.5,
  /** 玩家挡路最多等这么久，之后按喇叭直接开走（不再看玩家，直到驶过 ghostM）。 */
  playerWaitSec: 6,
  /** 被别的公交车挡住最多等这么久（同站并排、掉头口交错），之后无视它往前开。 */
  busWaitSec: 30,
  ghostM: 25,
  /** 任何原因（红灯除外）连续这么久没走出 1 m：看门狗直接放行。 */
  watchdogSec: 90,
  /** 早到 / 晚点超过这么多、车上没人、附近也没玩家：直接回到时刻表位置。 */
  resyncSec: 600,
  curveMinMs: 4.4,
})

/** 运行状态编码（广播用）。 */
export const BUS_MOTION = Object.freeze(['cruising', 'approaching', 'dwelling', 'signal_wait', 'traffic_wait', 'player_wait'])
const M_CRUISE = 0, M_APPROACH = 1, M_DWELL = 2, M_SIGNAL = 3, M_TRAFFIC = 4, M_PLAYER = 5

const wrapS = (line, s) => { const m = s % line.total; return m < 0 ? m + line.total : m }
const fwd = (line, from, to) => wrapS(line, to - from)
const signed = (line, from, to) => { let d = wrapS(line, to - from); if (d > line.total / 2) d -= line.total; return d }

/** 时刻表周期（与 web/src/bus/schedule.ts 的 nominalLoopDurationSec 相同）。 */
export function loopSec(route) {
  return Math.max(60, route.headwaySec * route.busCount)
}

/** 第 slot 辆车在 epochSec 时的时刻表位置（与 schedule.ts 的 scheduledBusS 相同）。 */
export function scheduledS(line, slot, epochSec) {
  const loop = loopSec(line)
  const phase = (epochSec + slot * line.headwaySec) % loop
  return wrapS(line, (phase < 0 ? phase + loop : phase) * (line.total / loop))
}

// ───────────── 信号灯：与街面车流、灯头、运营面板同一个求值器（lib/traffic-core/signals.mjs，IDOK-1161） ─────────────

export {createSignalPlan}

/** lib/signal-plans.json 是 {version, plans}；旧的逐节点数组也接受。 */
export const signalPlanList = data => (Array.isArray(data) ? data : data?.plans ?? [])

// ───────────── 线路几何 ─────────────

function buildLine(route, index) {
  const raw = route.points ?? []
  const n = Math.floor(raw.length / 3)
  if (n < 3) return null
  const xs = new Float64Array(n), zs = new Float64Array(n), arc = new Float64Array(n), len = new Float64Array(n)
  const ux = new Float64Array(n), uz = new Float64Array(n)
  for (let i = 0; i < n; i++) { xs[i] = raw[i * 3]; zs[i] = raw[i * 3 + 2] }
  let total = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = xs[j] - xs[i], dz = zs[j] - zs[i], d = Math.hypot(dx, dz)
    arc[i] = total; len[i] = d
    ux[i] = d > 1e-6 ? dx / d : i ? ux[i - 1] : 0
    uz[i] = d > 1e-6 ? dz / d : i ? uz[i - 1] : 1
    total += d
  }
  const line = {
    index, id: String(route.id), code: route.code, name: route.name, accent: route.accent,
    headwaySec: route.headwaySec, busCount: route.busCount, cruise: route.cruiseSpeedMs || 10.8,
    total, n, xs, zs, arc, len, ux, uz, cap: new Float64Array(n),
    stops: (route.stops ?? []).map((stop, i) => ({index: i, name: stop.name, s: stop.s, x: stop.x, z: stop.z})),
    signals: (route.signals ?? []).map(sig => ({node: sig.node, lane: sig.laneId, line: sig.stopLineS})),
  }
  // 站序就是线路数据里的顺序（11 路首站的 s 在圈尾，不能按 s 重排，客户端用同一套序号）
  // 弯道限速：前后各 8 m 的航向差 / 距离 ≈ 曲率；v = sqrt(2.35 / k)（与客户端旧模拟同一条经验式），再向后传播刹车距离。
  const headingAt = s => { const i = segAt(line, wrapS(line, s), 0); return Math.atan2(line.ux[i], line.uz[i]) }
  for (let i = 0; i < n; i++) {
    const s = arc[i] + len[i] / 2
    let d = headingAt(s + 8) - headingAt(s - 8)
    d = Math.atan2(Math.sin(d), Math.cos(d))
    const k = Math.abs(d) / 16
    line.cap[i] = k > 0.012 ? Math.max(BUS_FLEET.curveMinMs, Math.min(line.cruise, Math.sqrt(2.35 / k))) : line.cruise
  }
  for (let pass = 0; pass < 2; pass++) for (let i = n - 1; i >= 0; i--) {
    const j = (i + 1) % n
    const v = Math.sqrt(line.cap[j] ** 2 + 2 * BUS_FLEET.decel * len[i])
    if (v < line.cap[i]) line.cap[i] = v
  }
  return line
}

/** s 所在线段；hint 是上次的线段号（大多数时候就是它或下一段）。 */
function segAt(line, s, hint) {
  const {arc, len, n} = line
  for (let k = 0, i = hint; k < 4; k++, i = (i + 1) % n) if (s >= arc[i] && s < arc[i] + len[i]) return i
  let lo = 0, hi = n - 1
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (arc[mid] <= s) lo = mid; else hi = mid - 1 }
  return lo
}

function place(bus) {
  const line = bus.line
  const i = bus.seg = segAt(line, bus.s, bus.seg)
  const t = Math.max(0, Math.min(line.len[i], bus.s - line.arc[i]))
  bus.x = line.xs[i] + line.ux[i] * t
  bus.z = line.zs[i] + line.uz[i] * t
  bus.ux = line.ux[i]
  bus.uz = line.uz[i]
}

function nextStopAfter(line, s) {
  let best = 0, bestD = Infinity
  for (const stop of line.stops) {
    const d = fwd(line, s + 0.5, stop.s)
    if (d < bestD) { bestD = d; best = stop.index }
  }
  return best
}

/** 线路表的指纹：客户端和服务端的线路数据对不上时，客户端不用服务端的车队（各跑各的）。 */
export function fleetKey(dataset) {
  let h = 2166136261
  const text = (dataset.routes ?? []).map(r => `${r.id}:${r.busCount}:${Math.round(r.totalLength)}:${r.stops?.length ?? 0}`).join('|')
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

// ───────────── 车队 ─────────────

/**
 * @param dataset web/src/bus/routes-data.json
 * @param signalSpecs lib/signal-plans.json（全城路口配时，与世界包同一份方案）
 * @param epochSec 全服时间（秒）
 */
export function createBusFleet(dataset, signalSpecs, epochSec, options = {}) {
  const lines = []
  for (const route of dataset.routes ?? []) {
    const line = buildLine(route, lines.length)
    if (line) { line.points = route.points; lines.push(line) }
  }
  const plan = createSignalPlan(signalPlanList(signalSpecs))
  const buses = []
  for (const line of lines) for (let slot = 0; slot < line.busCount; slot++) {
    const bus = {
      index: buses.length, id: `bus-${line.id}-${slot}`, line, slot,
      s: 0, v: 0, seg: 0, x: 0, z: 0, ux: 0, uz: 1,
      mode: 'run', motion: M_CRUISE, door: 0, doorPhase: 'closed',
      stop: -1, next: 0, dwellLeft: 0, holdUsed: 0, committed: -1,
      lateSec: 0, waitSec: 0, waitFor: '', blocked: '', ghostM: 0, stillSec: 0, stillFromS: 0,
      riders: 0, holds: 0, ghosts: 0, resyncs: 0, indicator: 'none', brake: false, vehicle: null, missed: 0,
    }
    resync(bus, epochSec)
    buses.push(bus)
  }
  const byId = new Map(buses.map(bus => [bus.id, bus]))
  // IDOK-1161：车队键带上信号方案版本。rt 每个公交包都带 k，客户端和服务端方案不一致时，客户端不跟服务端的车（改跑本机车队），不会看着红灯开过去。
  const signalVersion = Array.isArray(signalSpecs) ? (signalSpecs[0]?.v ?? null) : (signalSpecs?.version ?? null)
  const key = signalVersion ? `${fleetKey(dataset)}~s${signalVersion}` : fleetKey(dataset)
  const stats = {ticks: 0, ghosts: 0, resyncs: 0, watchdog: 0, startedAt: epochSec, missedStops: 0, coreLines: 0}
  const fleet = {
    key, signalVersion, lines, buses, byId, stats, plan, core: null,
    /**
     * 推进一步。ctx 可选：
     *  signalTime   信号灯时钟（秒），默认 epochSec
     *  players      [{x,z}] 会挡路的玩家（不含车上的乘客）
     *  hold(bus)    true = 有人正在上下车 / 车门口有人，停站时多等一会儿
     *  riders(bus)  车上乘客数
     *  watched(bus) true = 附近有玩家（不能直接瞬移回时刻表）
     */
    step(dt, epochSec, ctx = {}) { if (this.core) coreStep(this, dt, epochSec, ctx); else step(this, dt, epochSec, ctx) },
    resync: (bus, at) => resync(bus, at),
    /** 把车直接摆到 s（verify / 调试用）。 */
    moveTo(bus, s) {
      bus.s = wrapS(bus.line, s); bus.stillFromS = bus.s; bus.stillSec = 0; place(bus)
      if (bus.vehicle) { this.core.sim.remove(bus.vehicle); bus.vehicle = null; spawnCore(this, bus) }
    },
  }
  if (options.network || options.sim) attachCore(fleet, options)
  return fleet
}

function resync(bus, epochSec) {
  const line = bus.line
  bus.s = scheduledS(line, bus.slot, epochSec)
  bus.v = line.cruise * 0.7
  bus.mode = 'run'
  bus.motion = M_CRUISE
  bus.door = 0
  bus.doorPhase = 'closed'
  bus.stop = -1
  bus.next = nextStopAfter(line, bus.s)
  bus.committed = -1
  bus.waitSec = 0
  bus.ghostM = 0
  bus.stillSec = 0
  bus.stillFromS = bus.s
  place(bus)
}

/** 空间网格：40 m 一格，找前方同向的车 / 挡路的玩家。 */
const CELL = 40
const cellKey = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL)
function gridOf(items) {
  const grid = new Map()
  for (const item of items) {
    const k = cellKey(item.x, item.z)
    const list = grid.get(k)
    if (list) list.push(item); else grid.set(k, [item])
  }
  return grid
}
function* near(grid, x, z) {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL)
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const list = grid.get((cx + i) * 100003 + (cz + j))
    if (list) yield* list
  }
}

function step(fleet, rawDt, epochSec, ctx) {
  const dt = Math.max(0, Math.min(0.5, rawDt))
  if (!(dt > 0)) return
  const F = BUS_FLEET
  const signalTime = ctx.signalTime ?? epochSec
  fleet.stats.ticks++
  const busGrid = gridOf(fleet.buses)
  const playerGrid = ctx.players?.length ? gridOf(ctx.players) : null

  for (const bus of fleet.buses) {
    const line = bus.line
    const avg = line.total / loopSec(line)
    bus.lateSec = signed(line, bus.s, scheduledS(line, bus.slot, epochSec)) / Math.max(2, avg)
    bus.riders = ctx.riders?.(bus) ?? 0

    // 太离谱的早到 / 晚点（服务器刚重启、长时间被挡）：没人在车上、附近没人看着，就悄悄回到时刻表位置。
    if (Math.abs(bus.lateSec) > F.resyncSec && !bus.riders && !(ctx.watched?.(bus))) {
      resync(bus, epochSec)
      bus.resyncs++
      fleet.stats.resyncs++
      continue
    }

    if (bus.mode === 'dwell') { dwell(bus, dt, epochSec, ctx, avg); continue }

    // ── 行驶 ──
    let target = line.cruise
    let motion = M_CRUISE
    // 时刻表纠偏：晚点稍快；早到就开慢点（站少的线路全程能快出十来分钟），不靠在站里久等压住后面的车
    target *= 1 + Math.max(-0.45, Math.min(0.08, bus.lateSec * 0.004))
    // 弯道（已按刹车距离向后传播）
    const capHere = line.cap[bus.seg]
    if (capHere < target) target = capHere

    // 进站
    const stop = line.stops[bus.next]
    const toStop = stop ? fwd(line, bus.s, stop.s) : Infinity
    if (stop && toStop < 80) {
      if (toStop <= 0.3 && bus.v <= F.brake * dt + 0.05) {
        arrive(bus, stop, epochSec, avg)
        continue
      }
      const cap = Math.max(toStop <= 0.3 ? 0 : toStop < 1.5 ? 0.3 : 0.6, Math.sqrt(2 * F.decel * Math.max(0, toStop - 0.2)))
      if (cap < target) { target = cap; motion = M_APPROACH }
    }

    // 红绿灯：车头过停止线就算已通过，不再回头判
    const front = wrapS(line, bus.s + F.bodyM / 2)
    if (bus.committed >= 0) {
      const sig = line.signals[bus.committed]
      const d = sig ? signed(line, front, sig.line) : -99
      if (d < -40 || d > 60) bus.committed = -1
    }
    for (let i = 0; i < line.signals.length; i++) {
      const sig = line.signals[i]
      const d = signed(line, front, sig.line)
      if (d > 70 || d < -0.05) { if (d >= -0.05 || d < -35) continue; bus.committed = i; continue }
      if (bus.committed === i) continue
      const color = fleet.plan.color(sig.node, sig.lane, signalTime)
      if (color == null || color === 'green') continue
      if (color === 'yellow') {
        const need = (bus.v * bus.v) / (2 * 2.5) + 0.45
        if (d < need && bus.v > 2) { bus.committed = i; continue }
      }
      const rem = Math.max(0, d - 0.45)
      const cap = rem <= 0.08 ? 0 : Math.sqrt(2 * 2.15 * rem)
      if (cap < target) { target = cap; motion = M_SIGNAL }
      break
    }

    // 前方同向的公交车（任何线路）
    let blockedBy = ''
    if (bus.ghostM <= 0 || bus.waitFor !== 'bus') {
      let gap = Infinity, blocker = null
      for (const other of near(busGrid, bus.x, bus.z)) {
        if (other === bus) continue
        const rx = other.x - bus.x, rz = other.z - bus.z
        const along = rx * bus.ux + rz * bus.uz
        if (along <= 0.5 || along > 45) continue
        if (Math.abs(rx * bus.uz - rz * bus.ux) > 2.2) continue
        if (other.ux * bus.ux + other.uz * bus.uz < 0.8) continue
        const g = along - F.bodyM - F.followGapM
        if (g < gap) { gap = g; blocker = other }
      }
      if (gap < 40) {
        const cap = gap <= 0.05 ? 0 : Math.sqrt(2 * 2 * gap)
        // 前车在站里上下客：排队等它走，不算「被卡」
        if (cap < target) { target = cap; motion = M_TRAFFIC; blockedBy = blocker && (blocker.mode === 'dwell' || blocker.motion === M_SIGNAL || blocker.blocked === 'queue') ? 'queue' : 'bus' }
      }
    }
    // 挡在车头前的联机玩家
    if (playerGrid && (bus.ghostM <= 0 || bus.waitFor !== 'player')) {
      let gap = Infinity
      for (const p of near(playerGrid, bus.x, bus.z)) {
        const rx = p.x - bus.x, rz = p.z - bus.z
        const along = rx * bus.ux + rz * bus.uz - F.bodyM / 2
        if (along < -1 || along > F.playerAheadM) continue
        if (Math.abs(rx * bus.uz - rz * bus.ux) > F.playerLaneM) continue
        if (along < gap) gap = along
      }
      if (gap < Infinity) {
        const cap = gap <= 2 ? 0 : Math.sqrt(2 * 2.8 * (gap - 2))
        if (cap < target) { target = cap; motion = M_PLAYER; blockedBy = 'player' }
      }
    }

    bus.blocked = blockedBy
    // 积分
    if (bus.v < target) bus.v = Math.min(target, bus.v + F.accel * dt)
    else bus.v = Math.max(target, bus.v - (motion === M_CRUISE || motion === M_APPROACH ? F.decel : F.brake) * dt)
    let ds = bus.v * dt
    if (stop && toStop < 80 && ds > toStop) ds = toStop
    bus.s = wrapS(line, bus.s + ds)
    if (bus.ghostM > 0) bus.ghostM = Math.max(0, bus.ghostM - ds)
    bus.motion = motion
    place(bus)
    if (stop && toStop - ds <= 0.3 && bus.v <= F.brake * dt + 0.05 && motion !== M_TRAFFIC && motion !== M_PLAYER) {
      arrive(bus, stop, epochSec, avg)
      continue
    }

    // 等人 / 等车太久：放行
    if (blockedBy && blockedBy !== 'queue' && bus.v < 0.1) {
      bus.waitFor = blockedBy
      bus.waitSec += dt
      if (bus.waitSec > (blockedBy === 'player' ? F.playerWaitSec : F.busWaitSec)) {
        bus.ghostM = F.ghostM
        bus.waitSec = 0
        bus.ghosts++
        fleet.stats.ghosts++
      }
    } else if (blockedBy !== 'bus' && blockedBy !== 'player') bus.waitSec = 0

    // 看门狗：不管什么原因（红灯除外），90 s 走不出 1 m 就放行
    if (fwd(line, bus.stillFromS, bus.s) > 1) { bus.stillFromS = bus.s; bus.stillSec = 0 }
    else if (motion !== M_SIGNAL && blockedBy !== 'queue') {
      bus.stillSec += dt
      if (bus.stillSec > F.watchdogSec) {
        bus.ghostM = F.ghostM
        bus.waitFor = blockedBy === 'player' ? 'player' : 'bus'
        bus.stillSec = 0
        bus.committed = -1
        fleet.stats.watchdog++
      }
    }
  }
}

function arrive(bus, stop, epochSec, avg) {
  const F = BUS_FLEET
  // 核心车队停在哪就是哪（被挡时站点前 18 m 内也算进站），不跳到站点，免得客户端画的车停了又往前蹭
  if (!bus.vehicle) bus.s = stop.s
  bus.v = 0
  bus.mode = 'dwell'
  bus.motion = M_DWELL
  bus.stop = stop.index
  bus.doorPhase = 'opening'
  bus.holdUsed = 0
  bus.waitSec = 0
  bus.ghostM = 0
  bus.stillSec = 0
  bus.stillFromS = bus.s
  const line = bus.line
  const late = signed(line, bus.s, scheduledS(line, bus.slot, epochSec)) / Math.max(2, avg)
  bus.dwellLeft = late < -15
    ? F.dwellBaseSec + Math.min(F.dwellEarlyMaxSec, (-late - 15) * 0.6)
    : Math.max(F.dwellMinSec, F.dwellBaseSec - Math.max(0, late) * 0.05)
  place(bus)
}

function dwell(bus, dt, epochSec, ctx) {
  const F = BUS_FLEET
  bus.v = 0
  bus.motion = M_DWELL
  const holding = bus.holdUsed < F.holdMaxSec && Boolean(ctx.hold?.(bus))
  if (bus.doorPhase === 'opening') {
    bus.door = Math.min(1, bus.door + dt / F.doorSec)
    if (bus.door >= 1) bus.doorPhase = 'open'
  } else if (bus.doorPhase === 'open') {
    if (holding && bus.dwellLeft < 2) { if (!bus.holdUsed) bus.holds++; bus.holdUsed += dt; bus.dwellLeft = 2 }
    bus.dwellLeft -= dt
    if (bus.dwellLeft <= 0) bus.doorPhase = 'closing'
  } else if (bus.doorPhase === 'closing') {
    if (holding) { bus.doorPhase = 'opening'; bus.holdUsed += dt; return }
    bus.door = Math.max(0, bus.door - dt / F.doorSec)
    if (bus.door <= 0) {
      bus.doorPhase = 'closed'
      bus.mode = 'run'
      bus.motion = M_CRUISE
      bus.stop = -1
      bus.next = (bus.next + 1) % bus.line.stops.length
      bus.stillFromS = bus.s
      bus.stillSec = 0
    }
  } else bus.doorPhase = 'opening'
}

// ───────────── 车辆核心驱动（IDOK-1165） ─────────────
// 有路网时，每辆公交是车辆核心（lib/traffic-core/vehicles.mjs）里的一辆 kind='bus' 的车：线路匹配成核心路段环线，
// 跟车、红绿灯、让行、换道都由核心负责，和社会车辆在同一个模拟里互相可见；车队这层只管时刻表、站点停靠
// （核心的 dock / depart：进站打右灯靠边，开关门，出站打左灯让后车）和晚点纠偏。广播仍是线路弧长 s。

/** 公交在核心里的尺寸、进站靠边距离。 */
export const BUS_CORE = Object.freeze({length: 12, width: 2.5, curbM: 0.9, dockAheadM: 160, minCoverage: 0.85})

// 核心停站点是车头的位置（vehicle.s = 车头），线路弧长 s 和客户端画车都按车身中点：车头再往前半个车身，
// 停稳时车身中点才在站点上（不然到站一刻广播的 s 往前跳 6–12 m，客户端画的车停了又往前蹭）。
function centreOnStop(at) {
  const hi = at.lane.junction && at.lane.stopS != null ? at.lane.stopS - 2 : at.lane.len - 1
  return {...at, s: Math.max(at.s, Math.min(at.s + BUS_CORE.length / 2, hi))}
}

function attachCore(fleet, options) {
  const sim = options.sim ?? createVehicleSim(options.network, {
    seed: options.seed ?? 853,
    signalColor: (node, lane, t) => fleet.plan.color(node, lane, t),
    visible: options.visible,
  })
  const net = sim.net
  fleet.core = {sim, shared: Boolean(options.sim), lines: 0}
  for (const line of fleet.lines) {
    const m = matchLine(net, line.points, {routeLinks})
    line.match = {coverage: m.coverage, gaps: m.gaps, links: m.links.length}
    if (m.coverage < BUS_CORE.minCoverage || m.links.length < 2) continue
    line.loop = m.links
    const onLine = new Set(m.links)
    line.coreStops = line.stops.map(stop => {
      const at = wrapS(line, stop.s)
      const i = segAt(line, at, 0)
      const placed = placeStop(net, m.links, stop.x ?? line.xs[i], stop.z ?? line.zs[i], line.ux[i], line.uz[i])
      if (placed) return centreOnStop(placed)
      // 站点附近折线没匹配上线路路段：沿线前后 40 m 找最近能匹配的点，停在那段的最右车道
      for (const d of [5, -5, 10, -10, 20, -20, 30, -30, 40, -40]) {
        const s2 = wrapS(line, at + d), j = segAt(line, s2, i), t = s2 - line.arc[j]
        const hit = nearestLane(net, line.xs[j] + line.ux[j] * t, line.zs[j] + line.uz[j] * t, line.ux[j], line.uz[j], 10)
        if (!hit || !onLine.has(hit.lane.link)) continue
        const kerb = hit.lane.link.lanes[hit.lane.link.lanes.length - 1]
        const hi = kerb.junction && kerb.stopS != null ? kerb.stopS - 2 : kerb.len - 1
        if (hi < 14) continue
        return centreOnStop({lane: kerb, s: Math.max(13, Math.min(hit.s, hi)), k: m.links.indexOf(kerb.link)})
      }
      return null
    })
    line.match.unplaced = line.coreStops.filter(x => !x).length
    fleet.stats.coreLines++
  }
  for (const bus of fleet.buses) if (bus.line.loop) spawnCore(fleet, bus)
}

/** 在时刻表位置把车放进核心（放不下就下一 tick 再试）。 */
function spawnCore(fleet, bus) {
  const line = bus.line
  const sim = fleet.core.sim
  if (!line.loopSet) line.loopSet = new Set(line.loop)
  const onLine = line.loopSet
  // 时刻表位置没对上车道（匹配空洞）或者有车占着：沿线往前找最近能放的位置
  for (let ahead = 0; ahead <= 400; ahead += 20) {
    const s = wrapS(line, bus.s + ahead)
    const i = segAt(line, s, bus.seg)
    const t = s - line.arc[i]
    const m = nearestLane(sim.net, line.xs[i] + line.ux[i] * t, line.zs[i] + line.uz[i] * t, line.ux[i], line.uz[i], 12)
    if (!m || !onLine.has(m.lane.link)) continue
    const lanes = m.lane.link.lanes
    for (let k = lanes.length - 1; k >= 0; k--) {
      const v = sim.spawn({lane: lanes[k].id, s: m.s, v: Math.min(bus.v, 8), kind: 'bus',
        length: BUS_CORE.length, width: BUS_CORE.width, style: 1, loop: line.loop})
      if (!v) continue
      v.bus = bus
      v.baseFactor = v.speedFactor
      bus.vehicle = v
      if (ahead) { bus.s = s; bus.next = nextStopAfter(line, s) }
      return v
    }
  }
  return null
}

const MOTION_OF = {signal: M_SIGNAL, follow: M_TRAFFIC, yield: M_TRAFFIC, crosswalk: M_TRAFFIC, stop: M_TRAFFIC}

function coreStep(fleet, rawDt, epochSec, ctx) {
  const dt = Math.max(0, Math.min(0.5, rawDt))
  if (!(dt > 0)) return
  const {sim, shared} = fleet.core
  const signalTime = ctx.signalTime ?? epochSec
  fleet.stats.ticks++
  // 1. 时刻表、进站、出站 → 核心命令
  for (const bus of fleet.buses) {
    const line = bus.line
    if (!line.loop) continue
    const avg = line.total / loopSec(line)
    bus.lateSec = signed(line, bus.s, scheduledS(line, bus.slot, epochSec)) / Math.max(2, avg)
    bus.riders = ctx.riders?.(bus) ?? 0
    let v = bus.vehicle
    if (v?.removed) { bus.vehicle = v = null; resync(bus, epochSec) }
    if (!v) v = spawnCore(fleet, bus)
    if (!v) continue
    if (Math.abs(bus.lateSec) > BUS_FLEET.resyncSec && !bus.riders && !(ctx.watched?.(bus)) && bus.mode === 'run') {
      sim.remove(v); bus.vehicle = null
      resync(bus, epochSec); bus.resyncs++; fleet.stats.resyncs++
      spawnCore(fleet, bus)
      continue
    }
    // 看门狗：前面没有路（小路网的断头、数据缺口）停了 45 s 以上、没人看着、车上没人：回到时刻表位置（视野外才做）
    const lost = v.v < 0.3 && bus.mode === 'run' && (v.intent === 'stop' || v.waitKind === 'route') && !v.pullOver
    bus.lostSec = lost ? (bus.lostSec ?? 0) + dt : 0
    if (bus.lostSec > 45 && !bus.riders && !(ctx.watched?.(bus))) {
      sim.remove(v); bus.vehicle = null; bus.lostSec = 0
      resync(bus, epochSec); bus.resyncs++; fleet.stats.resyncs++; fleet.stats.watchdog++
      spawnCore(fleet, bus)
      continue
    }
    // 晚点稍快、早到开慢（与旧车队同一条纠偏），期望车速不超过线路巡航速度
    const lim = v.edge.limit || line.cruise
    v.speedFactor = Math.min(v.baseFactor, line.cruise / lim) * (1 + Math.max(-0.45, Math.min(0.08, bus.lateSec * 0.004)))
    if (bus.mode === 'dwell') {
      dwell(bus, dt, epochSec, ctx)
      if (bus.mode === 'run') { sim.depart(v); bus.mode = 'leaving' }
    } else if (bus.mode === 'leaving') {
      if (!v.pullOver) bus.mode = 'run'
    } else {
      const stop = line.stops[bus.next], at = line.coreStops[bus.next]
      if (!v.pullOver && stop && fwd(line, bus.s, stop.s) < BUS_CORE.dockAheadM) {
        if (at) sim.dock(v, {lane: at.lane, s: at.s, curb: BUS_CORE.curbM})
        else { bus.next = (bus.next + 1) % line.stops.length; bus.missed++; fleet.stats.missedStops++; fleet.stats.unplacedStops = (fleet.stats.unplacedStops ?? 0) + 1 }
      } else if (bus.docking && !v.pullOver) {
        // 没停进站（换不过道 / 改道）：跳过这一站
        if (globalThis.process?.env?.DEBUG_MISS) console.error('miss', bus.id, bus.next, line.stops[bus.next].name, Math.round(bus.x), Math.round(bus.z), bus.vehicle.edge.type, bus.vehicle.edge.id, line.coreStops[bus.next]?.lane.id, bus.vehicle.reroutedAt ? 'rerouted' : '')
        bus.next = (bus.next + 1) % line.stops.length; bus.missed++; fleet.stats.missedStops++
      }
      bus.docking = Boolean(v.pullOver)
      if (v.pullOver?.stage === 'stopped') { arrive(bus, stop, epochSec, avg); bus.docking = false }
    }
  }
  // 2. 推进核心（共享模拟时由宿主推进）
  if (!shared) {
    const obstacles = (ctx.players ?? []).map(p => ({x: p.x, z: p.z, r: 0.5}))
    if (ctx.obstacles) for (const o of ctx.obstacles) obstacles.push(o)
    sim.step(dt, {time: signalTime, obstacles})
  }
  // 3. 核心状态 → 广播字段
  for (const bus of fleet.buses) {
    const v = bus.vehicle
    if (!v) continue
    const line = bus.line
    const p = projectOnLine(line, v.x, v.z, bus.s)
    if (bus.mode !== 'dwell') bus.s = smoothS(line, bus, p.s, v.odo ?? 0)
    bus.odo = v.odo ?? 0
    bus.v = v.v
    bus.x = v.x; bus.z = v.z
    bus.ux = v.hx; bus.uz = v.hz
    bus.seg = segAt(line, bus.s, bus.seg)
    bus.indicator = v.indicator
    bus.brake = v.brake
    bus.side = v.bp?.stage ? v.lateral : 0 // going round a blocker (traffic-core/bypass.mjs), m to the right
    bus.blocked = v.waitKind === 'obstacle' ? 'player' : v.waitKind ?? ''
    bus.waitSec = v.stoppedFor
    bus.motion = bus.mode === 'dwell' ? M_DWELL
      : v.pullOver?.stage === 'approach' && v.intent === 'stop' ? M_APPROACH
      : v.waitKind === 'obstacle' ? M_PLAYER
      : MOTION_OF[v.intent] ?? M_CRUISE
  }
}

/**
 * 线路弧长 s 按核心车实际开过的距离（odo）往前推，再一点点拉向投影位置：核心车道和线路折线在弯道、路口
 * 不完全重合，直接用投影时 0.6 s 一次的广播里 s 会忽快忽慢（同样车速前进 0.5 m 或 12 m），客户端画的车就一顿一顿。
 * 每次修正不超过这一步开过距离的 30%（+ 2 cm），差太多（改道、重新放车）直接对齐。
 */
function smoothS(line, bus, projected, odo) {
  const moved = bus.odo == null ? null : odo - bus.odo
  if (moved == null || moved < 0 || moved > 30) return projected
  const pred = wrapS(line, bus.s + moved)
  const err = signed(line, pred, projected)
  if (Math.abs(err) > 25) return projected
  const cap = moved * 0.3 + 0.02
  return wrapS(line, pred + Math.max(-cap, Math.min(cap, err * 0.25)))
}

// ───────────── 广播编码 ─────────────

const DOOR_CODE = {closed: 0, opening: 1, open: 2, closing: 3}
const INDICATOR_CODE = {none: 0, left: 1, right: 2, hazard: 3}
export const INDICATORS = Object.freeze(['none', 'left', 'right', 'hazard'])
export const DOOR_PHASES = Object.freeze(['closed', 'opening', 'open', 'closing'])

/** 一辆车 → [序号, s(dm), v(cm/s), 运行状态, 车门阶段, 车门开度(%), 停靠站序号(-1), 下一站序号, 晚点(s), 转向灯(0 无 1 左 2 右 3 双闪), 刹车灯(0/1)] */
export function encodeBus(bus) {
  return [bus.index, Math.round(bus.s * 10), Math.round(bus.v * 100), bus.motion, DOOR_CODE[bus.doorPhase] ?? 0,
    Math.round(bus.door * 100), bus.stop, bus.next, Math.round(bus.lateSec), INDICATOR_CODE[bus.indicator] ?? 0, bus.brake ? 1 : 0,
    Math.round((bus.side ?? 0) * 10)]
}

export function decodeBus(row) {
  if (!Array.isArray(row) || row.length < 8) return null
  const [index, s, v, motion, door, open, stop, next, late, ind, brake, side] = row
  if (![index, s, v, motion, door, open, stop, next].every(Number.isFinite)) return null
  return {index, s: s / 10, v: v / 100, motion: BUS_MOTION[motion] ?? 'cruising', doorPhase: DOOR_PHASES[door] ?? 'closed',
    door: Math.max(0, Math.min(1, open / 100)), stop, next, lateSec: Number.isFinite(late) ? late : 0,
    indicator: INDICATORS[ind] ?? 'none', brake: brake === 1, side: Number.isFinite(side) ? side / 10 : 0}
}

/** 运营后台用的实时状态。 */
export function fleetAdminState(fleet, epochSec) {
  return {
    at: Math.round(epochSec * 1000),
    key: fleet.key,
    signalVersion: fleet.signalVersion ?? null,
    core: Boolean(fleet.core),
    stats: {...fleet.stats, uptimeSec: Math.round(epochSec - fleet.stats.startedAt)},
    lines: fleet.lines.map(line => ({
      id: line.id, code: line.code, name: line.name, accent: line.accent,
      lengthM: Math.round(line.total), headwaySec: line.headwaySec, busCount: line.busCount,
      stops: line.stops.map(stop => ({name: stop.name, s: Math.round(stop.s)})),
      buses: fleet.buses.filter(bus => bus.line === line).map(bus => ({
        id: bus.id, slot: bus.slot, s: Math.round(bus.s), x: Math.round(bus.x), z: Math.round(bus.z),
        v: Math.round(bus.v * 10) / 10, motion: BUS_MOTION[bus.motion], door: bus.doorPhase,
        stop: bus.stop >= 0 ? line.stops[bus.stop]?.name ?? null : null,
        next: line.stops[bus.next]?.name ?? null,
        lateSec: Math.round(bus.lateSec), riders: bus.riders,
        waitSec: Math.round(bus.waitSec + bus.stillSec), ghosts: bus.ghosts, resyncs: bus.resyncs, holds: bus.holds,
      })),
    })),
  }
}
