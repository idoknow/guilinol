import type {InputV5Frame} from '../../lib/input-v5.mjs'
import type {CommandInputFrame} from './walk/command-input.mjs'
import type {AuthorityPose, AuthoritySelf} from './net-authority.ts'
import {
  createAuthorityTransport,
  type AuthorityProtocolFault,
  type AuthoritySocket,
  type AuthoritySocketImpl,
  type AuthorityWelcome,
} from './net-authority-transport.ts'
import {createMotionTracks} from './net-motion.ts'
import {createPrediction} from './net-prediction.ts'

/** Minimum state projected by snapshot-v5. Adapters may carry richer real vehicle/physics state. */
export interface AuthoritySimulationState {
  id: string
  x: number
  y: number
  z: number
  yaw: number
  v: number
  grounded: boolean
  mode: string
  vehicle?: unknown
}

export interface AuthorityPresentationCorrection<S extends AuthoritySimulationState> {
  /** Predicted target after rollback/replay. This is the state the real Walker must own. */
  target: S
  /** Pre-reconciliation prediction, retained for discrete grounded/mode/vehicle correction. */
  from: S
  /** Last server row, before unacknowledged inputs were replayed. */
  authoritative: AuthoritySelf
  /** render = target + offset; offsets decay independently of the physical simulation. */
  position: {x: number; y: number; z: number}
  yaw: number
  velocity: number
  grounded: {from: boolean; to: boolean; changed: boolean}
  mode: {from: string; to: string; changed: boolean}
  vehicle: {from: unknown; to: unknown; changed: boolean}
  replayed: number
  /** True for initial placement or a teleport-sized correction; offsets are then exactly zero. */
  hard: boolean
}

/**
 * Boundary supplied by walk/index.ts. restore/step are the same deterministic Walker
 * simulation used by the server, not a second network-only physics implementation.
 * present is the only method allowed to mutate the live Walker and its visual pose.
 */
export interface WalkerAuthorityAdapter<S extends AuthoritySimulationState = AuthoritySimulationState> {
  readIntent: () => CommandInputFrame
  restore: (state: AuthoritySelf | S) => S
  step: (state: S, input: InputV5Frame) => S
  present: (state: S, correction: AuthorityPresentationCorrection<S>) => void
  begin?: (welcome: AuthorityWelcome) => void
  end?: () => void
}

export type AuthorityClientOptions<S extends AuthoritySimulationState = AuthoritySimulationState> = {
  socket?: AuthoritySocket
  WebSocketImpl?: AuthoritySocketImpl
  url?: string
  ticket: string
  adapter: WalkerAuthorityAdapter<S>
  capabilities?: readonly string[]
  now?: () => number
  onOpen?: () => void
  onReady?: () => void
  onMessage?: (message: Record<string, unknown>) => void
  onBinary?: (data: ArrayBuffer | ArrayBufferView) => void
  onClose?: (event: CloseEvent) => void
  onWarning?: (warning: {code: string}) => void
  onFatal?: (fault: AuthorityProtocolFault) => void
}

const wrap = (value: number) => Math.atan2(Math.sin(value), Math.cos(value))
const copy = <T>(value: T): T => structuredClone(value)

/**
 * Owns one negotiated socket, raw sent-input history, rollback/replay and presentation
 * residuals. It never invents a local physics state: the first state is the server's row.
 */
export function createAuthorityClient<S extends AuthoritySimulationState>(options: AuthorityClientOptions<S>) {
  const {adapter} = options
  if (!adapter || typeof adapter.readIntent !== 'function' || typeof adapter.restore !== 'function' ||
      typeof adapter.step !== 'function' || typeof adapter.present !== 'function') {
    throw new TypeError('A real Walker authority adapter is required')
  }
  const now = options.now ?? (() => performance.now())
  let prediction: ReturnType<typeof createPrediction<S>> | undefined
  let welcome: AuthorityWelcome | undefined
  let ready = false
  let ended = false
  let lastFrom: S | undefined
  let lastAuthoritative: AuthoritySelf | undefined
  let replayed = 0
  let hard = true
  // 连续多少次不可恢复的 restore 才真正断线（避免一次载具行就掉线，也不能无限沉默）。
  const RESTORE_FAULT_LIMIT = 120
  let restoreFaults = 0
  // 载具/游泳阶段只跟随权威位姿，不跑预测（没有可重放的控制器检查点）。
  let displayOnly = false
  const residual = {x: 0, y: 0, z: 0, yaw: 0, velocity: 0}
  // 逐实体运动样本：基准来自快照，样本可丢；渲染层用它插值。
  const motion = createMotionTracks({tickMs: 50})

  function present() {
    if (!prediction || !lastFrom || !lastAuthoritative) return
    const target = prediction.getState()
    const from = lastFrom
    adapter.present(target, {
      target: copy(target),
      from: copy(from),
      authoritative: copy(lastAuthoritative),
      position: {x: residual.x, y: residual.y, z: residual.z},
      yaw: residual.yaw,
      velocity: residual.velocity,
      grounded: {from: from.grounded, to: target.grounded, changed: from.grounded !== target.grounded},
      mode: {from: from.mode, to: target.mode, changed: from.mode !== target.mode},
      vehicle: {from: copy(from.vehicle), to: copy(target.vehicle), changed: from.vehicle !== target.vehicle},
      replayed,
      hard,
    })
    hard = false
    replayed = 0
  }

  function reconcileResidual(from: S, target: S) {
    const distance = Math.hypot(target.x - from.x, target.y - from.y, target.z - from.z)
    const limit = Math.max(5, Math.abs(target.v) * 0.5)
    hard = distance > limit
    if (hard) {
      residual.x = residual.y = residual.z = residual.yaw = residual.velocity = 0
      return
    }
    // Include the still-visible old residual: from is the physical target, not necessarily
    // what the previous frame drew. Recomputing from target alone would cancel the decay.
    residual.x += from.x - target.x
    residual.y += from.y - target.y
    residual.z += from.z - target.z
    residual.yaw = wrap(residual.yaw + wrap(from.yaw - target.yaw))
    residual.velocity += from.v - target.v
  }

  function finish() {
    if (ended) return
    ended = true
    ready = false
    prediction = undefined
    adapter.end?.()
  }

  const transport = createAuthorityTransport({
    socket: options.socket,
    WebSocketImpl: options.WebSocketImpl,
    url: options.url,
    ticket: options.ticket,
    capabilities: options.capabilities,
    now,
    readIntent: adapter.readIntent,
    onOpen: options.onOpen,
    onMessage: options.onMessage,
    onBinary: options.onBinary,
    onSnapshot(snapshot) {
      // 快照即基准：合并实体行（不换版本，样本继续用），离场实体由 applyState 删除。
      motion.applyState({
        tick: snapshot.tick,
        bases: snapshot.players as unknown as Array<{id: string} & Record<string, unknown>>,
        full: snapshot.full,
        removed: snapshot.removed,
      })
    },
    onMotion(frame) {
      // 样本可丢；TTL/播放头都基于服务端 tick 估计，不看客户端本地钟。
      motion.applySamples(frame.rows)
    },
    onWarning: options.onWarning,
    onFatal: options.onFatal,
    onWelcome(value) {
      welcome = value
      adapter.begin?.(copy(value))
    },
    onInput(frame) {
      // 载具/游泳阶段没有可重放的控制器基线：不预测，等回到步行再重建。
      if (displayOnly) return
      if (!prediction) { transport.fail('input_before_snapshot', 'input-before-snapshot', 4002); return }
      const accepted = prediction.predict(frame)
      if (!accepted.accepted) {
        transport.fail(`prediction_${accepted.reason}`, `prediction-${accepted.reason}`, 4002)
      }
      // present() runs once after all inputs flushed by this render tick.
    },
    onSelf(state) {
      if (!welcome || state.id !== welcome.id) { transport.fail('self_session_mismatch', 'self-session-mismatch'); return }
      // 载具/游泳等状态没有完整控制器检查点：restore 会抛错。
      // 以前这里直接 fail → 上车 6 秒内必然断线；现在改成退出预测、只跟随权威位姿，
      // 回到步行（能 restore 的那一行）再重建预测并清空队列。
      if (!prediction || displayOnly) {
        let restored: S | undefined
        try { restored = adapter.restore(copy(state)) } catch { restored = undefined }
        if (!restored) {
          displayOnly = true
          lastAuthoritative = copy(state)
          ready = true
          options.onReady?.()
          present()
          return
        }
        displayOnly = false
        const ack = state.ackSeq === -1 ? null : state.ackSeq
        transport.syncInput(state.ackSeq)
        if (!prediction) {
          prediction = createPrediction<S>({
            session: welcome.session,
            tick: 0,
            state: restored,
            lastSeq: ack,
            lastAckSeq: ack,
            restore: adapter.restore,
            step: (state, input) => adapter.step(state, input as InputV5Frame),
          })
        } else {
          prediction.reset({tick: 0, state: restored, lastSeq: ack, lastAckSeq: ack})
        }
        lastFrom = copy(restored)
        lastAuthoritative = copy(state)
        residual.x = residual.y = residual.z = residual.yaw = residual.velocity = 0
        hard = true
        present()
        ready = true
        options.onReady?.()
        return
      }
      const from = prediction.getState()
      const result = prediction.reconcile({
        session: welcome.session,
        tick: state.tick,
        ackSeq: state.ackSeq,
        // restore() converts the wire row into the richer real Walker state.
        state: state as unknown as S,
      })
      if (!result.accepted) {
        if (result.reason === 'restore_failed') {
          // 载具/游泳等尚无完整控制器检查点的状态：保留上一个 checkpoint 并等下一帧，
          // 不能因为一次不可表示的权威行就把整条连接判死刑（上车/下水即断线）。
          restoreFaults += 1
          options.onWarning?.({code: 'prediction_restore_failed'})
          if (restoreFaults > RESTORE_FAULT_LIMIT) {
            transport.fail('prediction_restore_failed', 'prediction-restore-failed')
          }
          return
        }
        transport.fail(`prediction_${result.reason}`, `prediction-${result.reason}`)
        return
      }
      restoreFaults = 0
      lastFrom = from
      lastAuthoritative = copy(state)
      replayed = result.replayed
      reconcileResidual(from, result.state)
      present()
    },
    onClose(event) {
      finish()
      options.onClose?.(event)
    },
  })

  return {
    send: (packet: object) => transport.send(packet as Record<string, unknown>),
    tick(dt = 0) {
      if (ready && prediction) {
        transport.tick()
        const keep = Math.exp(-Math.max(0, Math.min(0.25, dt)) * 12)
        residual.x *= keep
        residual.y *= keep
        residual.z *= keep
        residual.yaw = wrap(residual.yaw * keep)
        residual.velocity *= keep
        present()
        return transport.status()
      }
      return transport.status()
    },
    remotes: {
      tick(nowMs = now(), bufferMs = 100): AuthorityPose[] { return transport.remotes.tick(nowMs, bufferMs) },
    },
    self: transport.self,
    /** 逐实体运动样本（渲染层插值入口）：延迟按角色由调用方给，默认步行 150ms。 */
    motion: {
      sample: (id: string, delayMs = 150) => motion.sample(id, delayMs),
      base: (id: string) => motion.base(id),
      stats: () => motion.stats(),
    },
    ready: () => ready && !ended && !transport.status().closed,
    status() {
      return {
        ...transport.status(),
        ready: this.ready(),
        prediction: prediction?.stats(),
        motion: motion.stats(),
        residual: {x: residual.x, y: residual.y, z: residual.z, yaw: residual.yaw, velocity: residual.velocity},
      }
    },
    close() {
      transport.disconnect()
      finish()
    },
    disconnect() {
      transport.disconnect()
      finish()
    },
  }
}
