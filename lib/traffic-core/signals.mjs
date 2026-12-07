// IDOK-1161 — traffic-core signals: the one evaluator for every signal programme in town.
//
// Pure ES module (no three.js, DOM or TypeScript) so the browser, the rt server, the API server
// and node tests all run this exact file. Programmes are baked by `pipeline/traffic_rules.py`
// (world roads `signals`, exported to `lib/signal-plans.json`); see docs/traffic-signals.md.
//
// Time is world time: `signalState(plan, worldTimeMs)` takes epoch milliseconds from the server
// clock; the lane/node helpers take the same clock in seconds. A phase is therefore a pure function
// of (programme, world time): every player sees the same colour and a restart never jumps a phase.

/** Engineering values from the rules doc §2 (GB 14886-2016 practice). */
export const SIGNAL_TIMING = Object.freeze({yellow: 3, allRed: 2, greenFlash: 3, minGreen: 15})
/** Minor junctions flash yellow between these world hours (rules doc §2, regulation art. 42). */
export const NIGHT_FLASH_HOURS = Object.freeze([0, 6])
/** Default all-red clearance for legacy programmes without `allRed`. */
export const DEFAULT_ALL_RED_SEC = 2

// Mirror of lib/world-time.ts (kept import-free so rt can copy this file alone; test-signal-plans checks they match).
export const WORLD_EPOCH_MS = Date.UTC(2026, 0, 1)
export const WORLD_HOUR_MS = 60_000
const DAY_MS = 24 * WORLD_HOUR_MS

const mod = (value, divisor) => {
  const r = value % divisor
  return r < 0 ? r + divisor : r
}

/** World hour [0, 24) at `timeSec` (epoch seconds). */
export function worldHour(timeSec) {
  return mod(timeSec * 1000 - WORLD_EPOCH_MS, DAY_MS) / WORLD_HOUR_MS
}

/** Seconds until the night-flash window starts or ends, and whether it is on, at `timeSec`. */
function nightAt(timeSec) {
  const hour = worldHour(timeSec)
  const [from, to] = NIGHT_FLASH_HOURS
  const on = hour >= from && hour < to
  const next = on ? to : hour < from ? from : from + 24
  return {on, remaining: ((next - hour) * WORLD_HOUR_MS) / 1000}
}

function setStage(out, stage, remaining) {
  out.stage = stage
  out.remaining = remaining
}

function setColor(out, color, remaining) {
  out.color = color
  out.remaining = remaining
}

const COLOR_RANK = {green: 0, greenFlash: 1, yellow: 2, red: 3}

/**
 * Builds the colour timeline of a head over one cycle: [[startSec, colour], ...] sorted by start.
 * `serve(phaseIndex)` returns 'vehicle' | 'ped' | null for that head in that phase.
 */
function timeline(compiled, serve) {
  const segs = []
  const push = (start, color) => {
    while (segs.length && segs[segs.length - 1][0] >= start) segs.pop() // zero-length colour
    if (segs.length && segs[segs.length - 1][1] === color) return
    segs.push([start, color])
  }
  compiled.phases.forEach((phase, index) => {
    const t0 = compiled.starts[index]
    const how = serve(index)
    if (how === 'vehicle') {
      const flash = Math.min(phase.flash, phase.green)
      push(t0, 'green')
      if (flash > 0) push(t0 + phase.green - flash, 'greenFlash')
      if (phase.yellow > 0) push(t0 + phase.green, 'yellow')
      push(t0 + phase.green + phase.yellow, 'red')
    } else if (how === 'ped') {
      const clear = Math.min(phase.pedClear ?? 0, phase.green)
      push(t0, 'green')
      if (clear > 0) push(t0 + phase.green - clear, 'redFlash')
      push(t0 + phase.green, 'red')
    } else {
      push(t0, 'red')
    }
  })
  if (!segs.length || segs[0][0] > 0) segs.unshift([0, segs.length ? segs[segs.length - 1][1] : 'red'])
  return segs
}

function lookup(segs, cycle, local) {
  let lo = 0
  let hi = segs.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (segs[mid][0] <= local) lo = mid
    else hi = mid - 1
  }
  const color = segs[lo][1]
  let end = lo + 1 < segs.length ? segs[lo + 1][0] : cycle
  // A colour that runs through the end of the cycle continues into the next one.
  if (lo + 1 >= segs.length && segs[0][1] === color) end = cycle + (segs.length > 1 ? segs[1][0] : cycle)
  return {color, remaining: end - local}
}

/** Compiles one programme (per-node spec or group plan). Pure; cached per spec object. */
export function compileSignal(spec) {
  const phases = spec.phases.map(phase => ({
    kind: phase.kind ?? 'main',
    lanes: phase.lanes ?? [],
    green: Math.max(0, phase.green),
    yellow: Math.max(0, phase.yellow ?? 0),
    allRed: phase.allRed,
    flash: Math.max(0, phase.flash ?? 0),
    ped: phase.ped ?? [],
    pedClear: phase.pedClear ?? 0,
  }))
  const defaultAllRed = phases.length > 1 ? DEFAULT_ALL_RED_SEC : 0
  const starts = []
  const ends = []
  const lanes = new Map()
  let cycle = 0
  phases.forEach((phase, index) => {
    const active = phase.green + phase.yellow > 0
    phase.allRed = active ? Math.max(0, phase.allRed ?? defaultAllRed) : 0
    starts.push(cycle)
    cycle += phase.green + phase.yellow + phase.allRed
    ends.push(cycle)
    for (const lane of phase.lanes) lanes.set(lane, (lanes.get(lane) ?? 0) | (1 << index))
  })
  const compiled = {spec, phases, starts, ends, cycle, lanes, free: new Set(spec.free ?? []), heads: [], walks: []}
  if (!(cycle > 0)) return compiled
  for (const head of spec.heads ?? []) {
    let serve
    if (head.type === 'ped') serve = index => (phases[index].ped.includes(head.crosswalk) ? 'ped' : null)
    else {
      const set = new Set(head.lanes ?? [])
      serve = index => (phases[index].lanes.some(lane => set.has(lane)) ? 'vehicle' : null)
    }
    compiled.heads.push({head, segs: timeline(compiled, serve)})
  }
  // Crosswalk directions for pedestrians who only know which way they walk (sim compatibility).
  for (const [index, walk] of (spec.crosswalks ?? []).entries()) {
    const dx = walk.b[0] - walk.a[0]
    const dz = walk.b[1] - walk.a[1]
    const length = Math.hypot(dx, dz) || 1
    const phaseIndex = phases.findIndex(phase => phase.ped.includes(index))
    if (phaseIndex >= 0)
      compiled.walks.push({
        dx: dx / length,
        dz: dz / length,
        segs: timeline(compiled, i => (i === phaseIndex ? 'ped' : null)),
      })
  }
  return compiled
}

const cache = new WeakMap()
function compiledOf(plan) {
  if (plan?.phases && plan.starts) return plan
  let compiled = cache.get(plan)
  if (!compiled) {
    compiled = compileSignal(plan)
    cache.set(plan, compiled)
  }
  return compiled
}

function phaseAt(compiled, local) {
  const {ends} = compiled
  let index = 0
  while (index < ends.length - 1 && local >= ends[index]) index++
  return index
}

function localTime(compiled, timeSec) {
  return mod(timeSec + (compiled.spec.offset ?? 0), compiled.cycle)
}

/**
 * Full state of a junction programme at `worldTimeMs` (epoch ms): active phase and stage, and
 * every head's colour with seconds remaining. Vehicle heads: green | greenFlash | yellow | red |
 * yellowFlash (night); pedestrian heads: green | redFlash | red | off (night).
 */
export function signalState(plan, worldTimeMs, out) {
  const compiled = compiledOf(plan)
  const result = out ?? {heads: []}
  const timeSec = worldTimeMs / 1000
  const spec = compiled.spec
  result.version = spec.v ?? null
  result.cycle = compiled.cycle
  result.offset = spec.offset ?? 0
  if (!(compiled.cycle > 0)) {
    result.phase = -1
    result.kind = null
    result.stage = 'off'
    result.remaining = Infinity
    result.night = false
    result.heads.length = 0
    return result
  }
  const local = localTime(compiled, timeSec)
  const index = phaseAt(compiled, local)
  const phase = compiled.phases[index]
  const into = local - compiled.starts[index]
  const night = spec.nightFlash ? nightAt(timeSec) : null
  result.local = local
  result.phase = index
  result.kind = phase.kind
  result.night = !!night?.on
  if (night?.on) {
    result.stage = 'night'
    result.remaining = night.remaining
  } else {
    const flashFrom = phase.green - Math.min(phase.flash, phase.green)
    if (into < flashFrom) setStage(result, 'green', flashFrom - into)
    else if (into < phase.green) setStage(result, 'flash', phase.green - into)
    else if (into < phase.green + phase.yellow) setStage(result, 'yellow', phase.green + phase.yellow - into)
    else setStage(result, 'allRed', phase.green + phase.yellow + phase.allRed - into)
    if (night) result.remaining = Math.min(result.remaining, night.remaining)
  }
  result.heads.length = compiled.heads.length
  compiled.heads.forEach(({head, segs}, i) => {
    if (!result.heads[i]) result.heads[i] = {}
    const entry = result.heads[i]
    entry.type = head.type
    entry.approach = head.approach ?? null
    entry.crosswalk = head.crosswalk ?? null
    if (night?.on) {
      entry.color = head.type === 'ped' ? 'off' : 'yellowFlash'
      entry.remaining = night.remaining
    } else {
      const at = lookup(segs, compiled.cycle, local)
      entry.color = at.color
      entry.remaining = night ? Math.min(at.remaining, night.remaining) : at.remaining
    }
  })
  return result
}

/** Colour a lane arriving at the junction sees, for vehicle logic: green | yellow | red. Night flash reads green (vehicles then yield as at an unsignalised junction). */
export function laneColor(plan, lane, timeSec) {
  const compiled = compiledOf(plan)
  if (compiled.free.has(lane)) return 'green'
  if (!(compiled.cycle > 0)) return 'green'
  if (compiled.spec.nightFlash && nightAt(timeSec).on) return 'green'
  const local = localTime(compiled, timeSec)
  const index = phaseAt(compiled, local)
  if (!((compiled.lanes.get(lane) ?? 0) & (1 << index))) return 'red'
  const phase = compiled.phases[index]
  const into = local - compiled.starts[index]
  return into < phase.green ? 'green' : into < phase.green + phase.yellow ? 'yellow' : 'red'
}

/**
 * Pedestrian light for someone walking along (dx, dz): green | flash (red flash: finish, do not
 * start) | red; `null` when the programme has no crosswalk that way.
 */
export function pedestrianColor(plan, dx, dz, timeSec) {
  const compiled = compiledOf(plan)
  const length = Math.hypot(dx, dz)
  if (!(length > 0) || !(compiled.cycle > 0)) return null
  let best = null
  let bestDot = 0.75
  for (const walk of compiled.walks) {
    const dot = Math.abs((walk.dx * dx + walk.dz * dz) / length)
    if (dot > bestDot) {
      best = walk
      bestDot = dot
    }
  }
  if (!best) return null
  if (compiled.spec.nightFlash && nightAt(timeSec).on) return 'green'
  const {color} = lookup(best.segs, compiled.cycle, localTime(compiled, timeSec))
  return color === 'redFlash' ? 'flash' : color
}

/**
 * Programmes for many nodes. Accepts per-node specs (world roads `signals`) or group plans with
 * `nodes` (`lib/signal-plans.json`). Lookups allocate nothing except `state()` without `out`.
 */
export function createSignalPlan(specs = []) {
  const nodes = new Map()
  const scratch = {phase: 0, color: 'green', remaining: 0, cycle: 0}
  const plan = {
    nodes,
    /** Registers programmes; a node already present keeps its first one. Returns how many were new. */
    add(list) {
      let added = 0
      for (const spec of list) {
        if (!spec?.phases?.length) continue
        const compiled = compileSignal(spec)
        if (!(compiled.cycle > 0)) continue
        for (const node of spec.nodes ?? [spec.node]) {
          if (nodes.has(node)) continue
          nodes.set(node, compiled)
          added++
        }
      }
      return added
    },
    get size() {
      return nodes.size
    },
    has: node => nodes.has(node),
    spec: node => nodes.get(node)?.spec,
    compiled: node => nodes.get(node),
    nodeIds: () => nodes.keys(),
    /** Legacy summary: phase index, colour of that phase's lanes, seconds left, cycle. */
    state(node, timeSec, out = scratch) {
      const compiled = nodes.get(node)
      if (!compiled) return null
      const local = localTime(compiled, timeSec)
      const index = phaseAt(compiled, local)
      const phase = compiled.phases[index]
      const into = local - compiled.starts[index]
      out.phase = index
      out.cycle = compiled.cycle
      if (into < phase.green) setColor(out, 'green', phase.green - into)
      else if (into < phase.green + phase.yellow) setColor(out, 'yellow', phase.green + phase.yellow - into)
      else setColor(out, 'red', phase.green + phase.yellow + phase.allRed - into)
      return out
    },
    color(node, lane, timeSec) {
      const compiled = nodes.get(node)
      return compiled ? laneColor(compiled, lane, timeSec) : null
    },
    pedestrian(node, dx, dz, timeSec) {
      const compiled = nodes.get(node)
      return compiled ? pedestrianColor(compiled, dx, dz, timeSec) : null
    },
    /** Full head state (see `signalState`), time in seconds. */
    heads(node, timeSec, out) {
      const compiled = nodes.get(node)
      return compiled ? signalState(compiled, timeSec * 1000, out) : null
    },
  }
  plan.add(specs)
  return plan
}

/** Rank of a vehicle colour for "most restrictive" merges (green < greenFlash < yellow < red). */
export const signalColorRank = color => COLOR_RANK[color] ?? 3
