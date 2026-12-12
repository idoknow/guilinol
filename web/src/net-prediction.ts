export type PredictionInput = {seq: number; tick: number; input: unknown}
export type AuthoritativeSnapshot<S> = {session: string; tick: number; ackSeq: number; state: S}

type Hooks<S> = {
  session: string
  tick: number
  state: S
  /** Last locally sent sequence, not an unrequested server ack. */
  lastSeq?: number | null
  lastAckSeq?: number | null
  capacity?: number
  step: (state: S, input: unknown) => S
  restore?: (state: S) => S
}

const copy = <T>(value: T): T => structuredClone(value)
const seqDelta = (from: number, to: number) => (to - from) & 0xffff
const validSeq = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 65535
const validTick = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function createPrediction<S>(options: Hooks<S>) {
  if (typeof options.session !== 'string' || !options.session) throw new TypeError('prediction session required')
  if (!validTick(options.tick)) throw new RangeError('prediction tick must be a non-negative safe integer')
  if (options.lastSeq != null && !validSeq(options.lastSeq)) throw new RangeError('lastSeq must be uint16')
  if (options.lastAckSeq != null && !validSeq(options.lastAckSeq)) throw new RangeError('lastAckSeq must be uint16')
  const capacity = options.capacity ?? 120
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 32768) throw new RangeError('prediction capacity')
  if (typeof options.step !== 'function') throw new TypeError('prediction step must be shared with the simulation')
  if (options.restore !== undefined && typeof options.restore !== 'function') throw new TypeError('prediction restore must be shared with the simulation')
  const restore = options.restore ?? copy
  const session = options.session
  let tick = options.tick
  let state = copy(options.state)
  let lastSeq = options.lastSeq ?? null
  let confirmedTick = options.tick
  let confirmed = {tick: confirmedTick, ackSeq: options.lastAckSeq ?? lastSeq, state: copy(options.state)}
  let queue: PredictionInput[] = []

  function predict(frame: PredictionInput) {
    if (!validSeq(frame.seq)) throw new RangeError('prediction seq must be uint16')
    if (!validTick(frame.tick)) throw new RangeError('prediction tick must be a non-negative safe integer')
    if (lastSeq !== null && frame.seq === lastSeq) return {accepted: false as const, reason: 'duplicate_seq' as const}
    if (lastSeq !== null && seqDelta(lastSeq, frame.seq) !== 1) return {accepted: false as const, reason: 'out_of_order_seq' as const}
    if (frame.tick !== tick + 1) return {accepted: false as const, reason: 'out_of_order_tick' as const}
    if (queue.length >= capacity) return {accepted: false as const, reason: 'history_full' as const}
    try {
      const next = options.step(copy(state), copy(frame.input))
      if (next === undefined) throw new TypeError('simulation returned undefined')
      queue.push(copy(frame))
      state = copy(next)
      tick = frame.tick
      lastSeq = frame.seq
      return {accepted: true as const, state: getState()}
    } catch {
      return {accepted: false as const, reason: 'simulation_failed' as const}
    }
  }

  function reconcile(snapshot: AuthoritativeSnapshot<S>) {
    if (snapshot.session !== session) return {accepted: false as const, reason: 'session_mismatch' as const}
    if (!validSeq(snapshot.ackSeq) && snapshot.ackSeq !== -1) return {accepted: false as const, reason: 'invalid_ack' as const}
    if (!validTick(snapshot.tick) || snapshot.tick < confirmedTick) {
      return {accepted: false as const, reason: 'stale_ack' as const}
    }
    if (snapshot.ackSeq === -1 && confirmed.ackSeq !== null) return {accepted: false as const, reason: 'stale_ack' as const}
    if (confirmed.ackSeq !== null && snapshot.ackSeq !== -1 && seqDelta(confirmed.ackSeq, snapshot.ackSeq) >= 32768) {
      return {accepted: false as const, reason: 'stale_ack' as const}
    }
    const index = snapshot.ackSeq === -1 ? -1 : queue.findIndex(frame => frame.seq === snapshot.ackSeq)
    if (snapshot.ackSeq !== -1 && index < 0 && snapshot.ackSeq !== confirmed.ackSeq) {
      return {accepted: false as const, reason: 'ack_ahead' as const}
    }
    try {
      let next = restore(copy(snapshot.state))
      if (next === undefined) throw new TypeError('simulation restore returned undefined')
      next = copy(next)
      const remaining = index >= 0 ? queue.slice(index + 1) : queue
      for (const frame of remaining) {
        next = options.step(next, copy(frame.input))
        if (next === undefined) throw new TypeError('simulation returned undefined')
      }
      confirmedTick = snapshot.tick
      confirmed = {tick: confirmedTick, ackSeq: snapshot.ackSeq === -1 ? null : snapshot.ackSeq, state: copy(snapshot.state)}
      // Server simulation ticks and local 20 Hz input steps are different clocks. The
      // server tick orders confirmations; it must never renumber local replay history.
      state = next
      queue = remaining
      tick = queue.length ? queue[queue.length - 1].tick : tick
      lastSeq = queue.length ? queue[queue.length - 1].seq : lastSeq
      return {accepted: true as const, state: getState(), replayed: remaining.length}
    } catch {
      return {accepted: false as const, reason: 'restore_failed' as const}
    }
  }

  function getState(): S { return copy(state) }
  function pending(): PredictionInput[] { return copy(queue) }
  function reset(next: {tick: number; state: S; lastSeq?: number | null; lastAckSeq?: number | null}) {
    if (!validTick(next.tick)) throw new RangeError('reset tick')
    if (next.lastSeq != null && !validSeq(next.lastSeq)) throw new RangeError('reset lastSeq')
    if (next.lastAckSeq != null && !validSeq(next.lastAckSeq)) throw new RangeError('reset lastAckSeq')
    tick = next.tick
    confirmedTick = next.tick
    state = copy(next.state)
    confirmed = {tick: confirmedTick, ackSeq: next.lastAckSeq ?? next.lastSeq ?? null, state: copy(next.state)}
    queue = []
    lastSeq = next.lastSeq ?? null
  }
  function stats() {
    return {tick, confirmedTick, ackSeq: confirmed.ackSeq, lastSeq, pending: queue.length}
  }
  return {predict, reconcile, pending, getState, reset, stats}
}
