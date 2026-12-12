import {decodeSnapshot} from '../../lib/snapshot-v5.mjs'
import type {SnapshotV5, SnapshotV5Player} from '../../lib/snapshot-v5.mjs'

export type AuthorityMode = 'foot' | 'vehicle'
export type AuthorityTier = 'near' | 'far'
export type AuthorityPose = Omit<SnapshotV5Player, 'mode'> & {
  mode: AuthorityMode
  foot: boolean
  gr: number
  bike: string
}
export type AuthoritySelf = SnapshotV5Player & {ackSeq: number; tick: number}
export type AuthorityRosterEntry = {mode?: AuthorityMode; tier?: AuthorityTier}
export type AuthorityRoster = ReadonlyMap<string, AuthorityRosterEntry> | Readonly<Record<string, AuthorityRosterEntry>>
export type AuthorityProtocol = {decode: typeof decodeSnapshot}

type ClockOptions = {
  selfId: string
  tickMs?: number
  historyLimit?: number
  snapDistance?: number
  /** Server-supplied playback metadata; client position is never used for classification. */
  roster?: AuthorityRoster
  /** Alternate snapshot protocol preset. The v5 wire codec itself is not modified. */
  protocol?: AuthorityProtocol
  onSelf?: (state: AuthoritySelf) => void
  /** Observable bounded-starvation transitions: extrapolate for at most 120 ms, then hold. */
  onGap?: (gap: {id: string; phase: 'extrapolating' | 'held' | 'recovered'; tick: number; overMs: number}) => void
}

type GapPhase = 'none' | 'extrapolating' | 'held'

type TimedPose = {tick: number; receivedAt: number; pose: SnapshotV5Player}
type Actor = {
  samples: TimedPose[]
  cadenceTicks: number
  arrivalGapMs: number
  jitterMs: number
  playhead?: number
  drawnAt: number
  gap: GapPhase
  gapStartedAt: number
  gapCount: number
}

const JITTER_FLOOR_MS = 15
const MAX_JITTER_TICKS = 2
const MAX_EXTRAPOLATE_MS = 120
const RESET_TICKS = 20
const RESYNC_AFTER_MS = 1000
const GAP_CLEAR_MS = 800
const FAR_CADENCE_TICKS = 1.75
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const wrap = (value: number) => Math.atan2(Math.sin(value), Math.cos(value))

function rosterEntries(roster: AuthorityRoster): [string, AuthorityRosterEntry][] {
  return roster instanceof Map ? [...roster.entries()] : Object.entries(roster)
}

/** Apply a per-observer full/delta stream and keep independent remote interpolation timelines. */
export function createAuthoritySnapshotBuffer(options: ClockOptions) {
  if (typeof options.selfId !== 'string' || !options.selfId) throw new TypeError('selfId required')
  const tickMs = options.tickMs ?? 50
  const historyLimit = options.historyLimit ?? 16
  const snapDistance = options.snapDistance ?? 4
  const decode = options.protocol?.decode ?? decodeSnapshot
  if (!Number.isFinite(tickMs) || tickMs <= 0) throw new RangeError('snapshot tickMs')
  if (!Number.isSafeInteger(historyLimit) || historyLimit < 1 || historyLimit > 16) throw new RangeError('snapshot historyLimit')
  if (!Number.isFinite(snapDistance) || snapDistance < 0) throw new RangeError('snapshot snapDistance')
  if (typeof decode !== 'function') throw new TypeError('snapshot protocol decoder')

  let latest: SnapshotV5 | undefined
  let latestReceivedAt = 0
  let ownState: AuthoritySelf | undefined
  let resyncRequired = false
  let resyncCount = 0
  const history = new Map<string, Actor>()
  const roster = new Map<string, AuthorityRosterEntry>()

  function mergeRoster(update?: AuthorityRoster) {
    if (!update) return
    for (const [id, entry] of rosterEntries(update)) {
      if (!id || !entry || (entry.mode !== undefined && entry.mode !== 'foot' && entry.mode !== 'vehicle') ||
          (entry.tier !== undefined && entry.tier !== 'near' && entry.tier !== 'far')) {
        throw new TypeError('snapshot roster entry')
      }
      roster.set(id, {...entry})
    }
  }
  mergeRoster(options.roster)

  function newActor(): Actor {
    return {samples: [], cadenceTicks: 0, arrivalGapMs: 0, jitterMs: 0, drawnAt: 0, gap: 'none', gapStartedAt: 0, gapCount: 0}
  }

  function gap(id: string, actor: Actor, phase: GapPhase, now: number, overMs = 0) {
    if (actor.gap === phase) return
    const previous = actor.gap
    actor.gap = phase
    if (phase !== 'none') {
      if (previous === 'none') { actor.gapStartedAt = now; actor.gapCount++ }
      options.onGap?.({id, phase, tick: actor.playhead ?? actor.samples[actor.samples.length - 1]?.tick ?? -1, overMs})
    } else if (previous !== 'none') {
      options.onGap?.({id, phase: 'recovered', tick: actor.playhead ?? actor.samples[actor.samples.length - 1]?.tick ?? -1, overMs: 0})
    }
  }

  function modeFor(id: string, actor: Actor): AuthorityMode {
    return roster.get(id)?.mode ?? actor.samples[actor.samples.length - 1]?.pose.mode ?? 'foot'
  }

  function tierFor(id: string, actor: Actor): AuthorityTier {
    const explicit = roster.get(id)?.tier
    if (explicit) return explicit
    return actor.cadenceTicks >= FAR_CADENCE_TICKS || actor.arrivalGapMs >= FAR_CADENCE_TICKS * tickMs ? 'far' : 'near'
  }

  function jitterTicks(actor: Actor) {
    return clamp((actor.jitterMs - JITTER_FLOOR_MS) / tickMs, 0, MAX_JITTER_TICKS)
  }

  function delayTicks(id: string, actor: Actor) {
    const tier = tierFor(id, actor)
    const base = tier === 'far' ? 11 : modeFor(id, actor) === 'vehicle' ? 5 : 3
    return base + jitterTicks(actor)
  }

  function receive(bytes: Uint8Array | ArrayBuffer | ArrayBufferView, receivedAt: number, rosterUpdate?: AuthorityRoster) {
    if (!Number.isFinite(receivedAt) || receivedAt < 0) throw new RangeError('snapshot receive time')
    let snapshot: SnapshotV5
    try { snapshot = decode(bytes) } catch { return {accepted: false as const, reason: 'decode_failed' as const} }
    if (latest && snapshot.tick <= latest.tick) return {accepted: false as const, reason: 'stale_tick' as const}
    if (!snapshot.full && (!latest || snapshot.base !== latest.tick)) {
      resyncRequired = true
      resyncCount++
      return {accepted: false as const, reason: 'baseline_mismatch' as const}
    }
    if (resyncRequired && !snapshot.full) return {accepted: false as const, reason: 'resync_required' as const}

    mergeRoster(rosterUpdate)
    if (snapshot.full) {
      const retained = new Set(snapshot.players.map(player => player.id))
      for (const id of history.keys()) if (!retained.has(id)) history.delete(id)
    }
    for (const id of snapshot.removed ?? []) history.delete(id)
    for (const player of snapshot.players) {
      if (player.id === options.selfId) continue
      let actor = history.get(player.id)
      if (!actor) { actor = newActor(); history.set(player.id, actor) }
      const previous = actor.samples[actor.samples.length - 1]
      if (previous) {
        const tickGap = snapshot.tick - previous.tick
        const arrivalGap = receivedAt - previous.receivedAt
        if (tickGap * tickMs > Math.max(GAP_CLEAR_MS, actor.cadenceTicks * 2.5 * tickMs)) {
          actor.samples = []
          actor.cadenceTicks = 0
          actor.arrivalGapMs = 0
          actor.jitterMs = 0
          actor.playhead = undefined
          actor.drawnAt = 0
          actor.gap = 'none'
          actor.gapStartedAt = 0
        } else {
          actor.cadenceTicks = actor.cadenceTicks ? actor.cadenceTicks + (tickGap - actor.cadenceTicks) * 0.2 : tickGap
          if (arrivalGap > 0 && arrivalGap < 1500) {
            actor.arrivalGapMs = actor.arrivalGapMs ? actor.arrivalGapMs + (arrivalGap - actor.arrivalGapMs) * 0.2 : arrivalGap
            const jitter = Math.min(120, Math.abs(arrivalGap - tickGap * tickMs))
            actor.jitterMs += (jitter - actor.jitterMs) * 0.125
          }
        }
      }
      actor.samples.push({tick: snapshot.tick, receivedAt, pose: structuredClone(player)})
      if (actor.samples.length > historyLimit) actor.samples.shift()
    }
    const own = snapshot.players.find(player => player.id === options.selfId)
    if (!own && !ownState) throw new Error('initial authoritative snapshot lacks own player')
    // delta 帧会抑制未变化的 self 行，而 ackSeq 仍是最新已模拟的序号。
    // 把新 ack 贴到旧位姿上，reconcile 会按 ack 砍掉“服务端还没反映到这一行”的输入。
    // 因此缺 self 行时只沿用上一次的 ackSeq，等真正携带 self 的帧再前进。
    ownState = own
      ? {...own, ackSeq: snapshot.ackSeq, tick: snapshot.tick}
      : ownState!
    latest = structuredClone(snapshot)
    latestReceivedAt = receivedAt
    resyncRequired = false
    const result = self()
    if (result) options.onSelf?.(structuredClone(result))
    return {accepted: true as const, tick: snapshot.tick, base: snapshot.base, full: snapshot.full}
  }

  function serverTick(now: number) {
    return latest ? latest.tick + Math.max(0, now - latestReceivedAt) / tickMs : 0
  }

  function advance(id: string, actor: Actor, now: number, estimate: number, legacyBufferMs?: number) {
    const target = estimate - (legacyBufferMs === undefined ? delayTicks(id, actor) : legacyBufferMs / tickMs)
    if (legacyBufferMs !== undefined) {
      actor.playhead = target
      actor.drawnAt = now
      return actor.playhead
    }
    const elapsed = actor.drawnAt ? Math.max(0, now - actor.drawnAt) : 0
    if (actor.playhead === undefined || elapsed > RESYNC_AFTER_MS || Math.abs(target - actor.playhead) > RESET_TICKS) {
      actor.playhead = target
      actor.drawnAt = now
      return actor.playhead
    }
    const step = elapsed / tickMs
    const rate = clamp(1 + (target - actor.playhead - step) * 0.05, 0.9, 1.1)
    actor.playhead = Math.max(actor.playhead, actor.playhead + step * rate)
    actor.drawnAt = now
    return actor.playhead
  }

  function outputPose(id: string, actor: Actor, pose: SnapshotV5Player): AuthorityPose {
    const mode = modeFor(id, actor)
    return {...structuredClone(pose), mode, foot: mode === 'foot', gr: pose.grounded ? 1 : 0, bike: ''}
  }

  function at(id: string, actor: Actor, tick: number): AuthorityPose {
    const samples = actor.samples
    const first = samples[0]
    const last = samples[samples.length - 1]
    if (tick <= first.tick || samples.length === 1) return outputPose(id, actor, first.pose)
    if (tick >= last.tick) {
      const previous = samples[samples.length - 2]
      const spanMs = (last.tick - previous.tick) * tickMs
      const distance = Math.hypot(last.pose.x - previous.pose.x, last.pose.y - previous.pose.y, last.pose.z - previous.pose.z)
      if (spanMs <= 0 || distance > snapDistance) return outputPose(id, actor, last.pose)
      const overMs = clamp((tick - last.tick) * tickMs, 0, MAX_EXTRAPOLATE_MS)
      const amount = Math.min(1, overMs / spanMs)
      const pose = {...last.pose}
      for (const field of ['x', 'y', 'z'] as const) pose[field] = last.pose[field] + (last.pose[field] - previous.pose[field]) * amount
      pose.yaw = wrap(last.pose.yaw + wrap(last.pose.yaw - previous.pose.yaw) * amount)
      pose.v = last.pose.v * (1 - amount)
      return outputPose(id, actor, pose)
    }

    let low = first
    let high = last
    for (let index = 1; index < samples.length; index++) {
      if (samples[index].tick >= tick) { low = samples[index - 1]; high = samples[index]; break }
    }
    const alpha = clamp((tick - low.tick) / (high.tick - low.tick), 0, 1)
    const distance = Math.hypot(high.pose.x - low.pose.x, high.pose.y - low.pose.y, high.pose.z - low.pose.z)
    if (distance > snapDistance) return outputPose(id, actor, alpha >= 1 ? high.pose : low.pose)
    const pose = {...high.pose}
    for (const field of ['x', 'y', 'z', 'v'] as const) pose[field] = low.pose[field] + (high.pose[field] - low.pose[field]) * alpha
    pose.yaw = wrap(low.pose.yaw + wrap(high.pose.yaw - low.pose.yaw) * alpha)
    pose.grounded = alpha < 0.5 ? low.pose.grounded : high.pose.grounded
    return outputPose(id, actor, pose)
  }

  function sample(now: number, bufferMs?: number): AuthorityPose[] {
    if (!Number.isFinite(now)) throw new RangeError('snapshot sample time')
    if (bufferMs !== undefined && (!Number.isFinite(bufferMs) || bufferMs < 0 || bufferMs > 2000)) {
      throw new RangeError('snapshot bufferMs')
    }
    if (!latest || resyncRequired) return []
    const estimate = serverTick(now)
    const result: AuthorityPose[] = []
    for (const [id, actor] of history) {
      if (!actor.samples.length) continue
      // An explicit buffer is the production path (100 ms). Omitting it retains
      // the adaptive per-tier calibration API used by older callers.
      const playhead = advance(id, actor, now, estimate, bufferMs)
      const last = actor.samples[actor.samples.length - 1]
      const overMs = Math.max(0, (playhead - last.tick) * tickMs)
      if (overMs > 0) {
        const previous = actor.samples[actor.samples.length - 2]
        const distance = previous ? Math.hypot(last.pose.x - previous.pose.x, last.pose.y - previous.pose.y, last.pose.z - previous.pose.z) : Infinity
        const extrapolating = !!previous && overMs <= MAX_EXTRAPOLATE_MS && distance <= snapDistance &&
          (last.tick - previous.tick) * tickMs > 0
        gap(id, actor, extrapolating ? 'extrapolating' : 'held', now, overMs)
      } else gap(id, actor, 'none', now)
      result.push(at(id, actor, playhead))
    }
    return result
  }

  function self(): AuthoritySelf | undefined { return ownState && structuredClone(ownState) }
  function needsResync(): boolean { return resyncRequired }
  function baseline(): number { return latest?.tick ?? -1 }
  function stats() {
    const actors = [...history].map(([id, actor]) => ({
      id,
      mode: modeFor(id, actor),
      tier: tierFor(id, actor),
      samples: actor.samples.length,
      firstTick: actor.samples[0]?.tick ?? -1,
      latestTick: actor.samples[actor.samples.length - 1]?.tick ?? -1,
      delayTicks: delayTicks(id, actor),
      jitterMs: actor.jitterMs,
      playhead: actor.playhead,
      gap: actor.gap,
      gapStartedAt: actor.gapStartedAt,
      gapCount: actor.gapCount,
    }))
    return {baseline: baseline(), lastReceivedAt: latestReceivedAt, remotes: history.size, resyncCount, resyncRequired, historyLimit, actors}
  }
  function reset() {
    latest = undefined
    ownState = undefined
    history.clear()
    roster.clear()
    mergeRoster(options.roster)
    latestReceivedAt = 0
    resyncRequired = false
  }
  return {receive, sample, self, needsResync, baseline, stats, reset}
}
