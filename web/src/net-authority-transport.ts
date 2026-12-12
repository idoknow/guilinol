import {decodeInput} from '../../lib/input-v5.mjs'
import {decodeMotion} from '../../lib/motion-v5.mjs'
import {decodeSnapshot} from '../../lib/snapshot-v5.mjs'
import {createAuthoritySnapshotBuffer, type AuthorityPose, type AuthoritySelf} from './net-authority.ts'
import {createInputSequencer, type CommandInputFrame} from './walk/command-input.mjs'

export interface AuthoritySocket {
  binaryType: BinaryType
  readyState: number
  bufferedAmount: number
  onopen: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: ((event: Event) => void) | null
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void
  close(code?: number, reason?: string): void
}

export type AuthoritySocketImpl = new (url: string) => AuthoritySocket
export type AuthorityEpoch = string | number

export type AuthorityBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
}

/** The standalone service supplies spawn/bounds; the legacy-room bridge supplies uid/name. */
export type AuthorityWelcome = {
  t: 'authority_welcome'
  v: 5
  session: string
  epoch: AuthorityEpoch
  id: string
  uid?: number
  name?: string
  model?: string
  worldId?: string
  spawn?: {x: number; y: number; z: number; yaw?: number; model?: string}
  bounds?: AuthorityBounds
}

export type AuthorityInputFrame = {
  seq: number
  tick: number
  input: ReturnType<typeof decodeInput>
}

export type AuthorityProtocolFault = {code: string; reason?: string}

export type AuthorityTransportOptions = {
  WebSocketImpl?: AuthoritySocketImpl
  socket?: AuthoritySocket
  url?: string
  ticket: string
  readIntent: () => CommandInputFrame
  capabilities?: readonly string[]
  tickMs?: number
  now?: () => number
  initialSeq?: number
  maxPending?: number
  maxBufferedAmount?: number
  onOpen?: () => void
  onInput?: (frame: AuthorityInputFrame) => void
  onWelcome?: (welcome: AuthorityWelcome) => void
  onSelf?: (state: AuthoritySelf) => void
  /** Non-authority JSON RPC remains on the same socket. */
  onMessage?: (message: Record<string, unknown>) => void
  /** Non-position binary channels (currently the 0x54 traffic feed). */
  onBinary?: (data: ArrayBuffer | ArrayBufferView) => void
  /** Accepted authoritative snapshot row batch (already validated). */
  onSnapshot?: (snapshot: ReturnType<typeof decodeSnapshot>) => void
  /** Droppable motion samples (0x56); a bad frame never kills the session. */
  onMotion?: (motion: ReturnType<typeof decodeMotion>) => void
  onWarning?: (warning: {code: string}) => void
  onFatal?: (fault: AuthorityProtocolFault) => void
  onClose?: (event: CloseEvent) => void
  maxMessageBytes?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const textEncoder = new TextEncoder()
const RESERVED_CLIENT_TYPES = new Set(['join', 'pos', 'authority_welcome', 'snap_ack', 'input_result'])

function validBounds(value: unknown): value is AuthorityBounds {
  if (!isRecord(value)) return false
  for (const field of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ']) if (!finite(value[field])) return false
  const box = value as unknown as AuthorityBounds
  return box.minX < box.maxX && box.minY < box.maxY && box.minZ < box.maxZ
}

function validWelcome(value: unknown): value is AuthorityWelcome {
  if (!isRecord(value) || value.t !== 'authority_welcome' || value.v !== 5) return false
  if (!nonEmpty(value.session) || !nonEmpty(value.id) || value.session !== value.id) return false
  if (!(nonEmpty(value.epoch) || (Number.isSafeInteger(value.epoch) && (value.epoch as number) >= 0))) return false
  if (value.uid !== undefined && (!Number.isSafeInteger(value.uid) || (value.uid as number) < 0)) return false
  if (value.name !== undefined && typeof value.name !== 'string') return false
  if (value.worldId !== undefined && !nonEmpty(value.worldId)) return false
  if (value.model !== undefined && !nonEmpty(value.model)) return false
  if (value.bounds !== undefined && !validBounds(value.bounds)) return false
  if (value.spawn !== undefined) {
    if (!isRecord(value.spawn) || !finite(value.spawn.x) || !finite(value.spawn.y) || !finite(value.spawn.z)) return false
    if (value.spawn.yaw !== undefined && !finite(value.spawn.yaw)) return false
    if (value.bounds) {
      const b = value.bounds
      if (value.spawn.x < b.minX || value.spawn.x > b.maxX || value.spawn.y < b.minY || value.spawn.y > b.maxY ||
          value.spawn.z < b.minZ || value.spawn.z > b.maxZ) return false
    }
  }
  return true
}

function sanePlayerPositions(snapshot: ReturnType<typeof decodeSnapshot>, bounds?: AuthorityBounds) {
  return snapshot.players.every(player => {
    if (bounds) return player.x >= bounds.minX && player.x <= bounds.maxX && player.y >= bounds.minY && player.y <= bounds.maxY &&
      player.z >= bounds.minZ && player.z <= bounds.maxZ
    return Math.abs(player.x) <= 100_000 && Math.abs(player.z) <= 100_000 && player.y >= -1000 && player.y <= 8000
  })
}

export function createAuthorityTransport(options: AuthorityTransportOptions) {
  if (typeof options.ticket !== 'string' || !options.ticket) throw new TypeError('ticket required')
  if (typeof options.readIntent !== 'function') throw new TypeError('readIntent must be a function')
  const Socket = options.WebSocketImpl ?? (globalThis.WebSocket as unknown as AuthoritySocketImpl)
  if (!options.socket && !Socket) throw new TypeError('WebSocketImpl required')
  if (!options.socket && !options.url) throw new TypeError('url required')
  const socket = options.socket ?? new Socket(options.url!)
  const now = options.now ?? (() => performance.now())
  const maxMessageBytes = options.maxMessageBytes ?? 65_536
  if (!Number.isSafeInteger(maxMessageBytes) || maxMessageBytes < 1024 || maxMessageBytes > 1_048_576) {
    throw new RangeError('maxMessageBytes must be in 1024..1048576')
  }
  function warn(code: string) {
    try { options.onWarning?.({code}) } catch { /* Diagnostics cannot break cleanup. */ }
  }
  const maxPending = options.maxPending ?? 120
  const maxBufferedAmount = options.maxBufferedAmount ?? 65_536
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 4096) throw new RangeError('maxPending must be in 1..4096')
  if (!Number.isSafeInteger(maxBufferedAmount) || maxBufferedAmount < 19 || maxBufferedAmount > 4_194_304) {
    throw new RangeError('maxBufferedAmount must be in 19..4194304')
  }
  const output: Uint8Array[] = []
  let dropped = 0
  let inputTick = 0
  const sequencer = createInputSequencer({
    read: options.readIntent,
    initialSeq: options.initialSeq,
    emit(bytes) {
      if (output.length >= maxPending) {
        // 拒绝这一帧并让 sequencer 不推进 seq：宁可少发一帧，也不能留序号空洞。
        dropped++
        warn('input_overflow')
        return false
      }
      output.push(bytes)
      return true
    },
  })
  let joins = 0
  let welcomed = false
  let closed = false
  let failed: AuthorityProtocolFault | undefined
  let welcome: AuthorityWelcome | undefined
  let selfId = ''
  let bounds: AuthorityBounds | undefined
  let buffer: ReturnType<typeof createAuthoritySnapshotBuffer> | undefined

  socket.binaryType = 'arraybuffer'

  function sendJson(packet: Record<string, unknown>) {
    socket.send(JSON.stringify(packet))
  }

  function fail(code: string, reason = code, closeCode = 4002) {
    if (closed || failed) return false
    failed = {code, reason}
    welcomed = false
    output.length = 0
    warn(code)
    try { options.onFatal?.({...failed}) } catch { /* A diagnostic hook cannot veto disconnect. */ }
    if (socket.readyState < 2) {
      // 浏览器只允许 1000 或 3000–4999；用错码会抛 InvalidAccessError，
      // 结果是 socket 不关、onclose 不触发、也不重连（比断线更糟）。
      try { socket.close(closeCode, reason.slice(0, 120)) } catch {
        warn('socket_close_failed')
        try { socket.close() } catch { /* nothing left to do */ }
      }
    }
    return true
  }

  function opened() {
    if (closed || failed || joins > 0) return
    try {
      sendJson({
        t: 'join',
        ticket: options.ticket,
        protocol: 5,
        input: 'foot',
        caps: [...new Set(['input5', 'snapshot5', 'input-v5', 'snapshot-v5', 'motion5', ...(options.capabilities ?? [])])],
      })
      joins++
      options.onOpen?.()
    } catch {
      fail('join_send_failed', 'join-send-failed', 4002)
    }
  }

  function snapshotAck() {
    if (!welcome || !buffer) return
    sendJson({t: 'snap_ack', session: welcome.session, epoch: welcome.epoch, base: buffer.baseline()})
  }

  function receiveBinary(data: ArrayBuffer | ArrayBufferView) {
    if (closed || failed) return
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data)
    if (bytes.length && bytes[0] === 0x56) {
      // 运动样本：可丢；坏一帧只记录，不影响会话与状态基线。
      let motion: ReturnType<typeof decodeMotion>
      try { motion = decodeMotion(bytes) } catch { warn('invalid_motion'); return }
      options.onMotion?.(motion)
      return
    }
    if (!bytes.length || bytes[0] !== 0x53) {
      // An authority connection never consumes the legacy client-position channel.
      if (bytes[0] === 0x51) { warn('legacy_pose_ignored'); return }
      options.onBinary?.(data)
      return
    }
    // A single bad frame is dropped, never allowed to desync or kill a live session.
    if (!welcomed || !buffer) { warn('snapshot_before_welcome'); return }
    if (bytes.length > 16_384) { warn('oversized_snapshot'); return }
    let snapshot: ReturnType<typeof decodeSnapshot>
    try { snapshot = decodeSnapshot(bytes) } catch { warn('invalid_snapshot'); return }
    if (!sanePlayerPositions(snapshot, bounds)) { warn('out_of_bounds'); return }
    let result: ReturnType<ReturnType<typeof createAuthoritySnapshotBuffer>['receive']>
    try { result = buffer.receive(bytes, now()) } catch { warn('invalid_snapshot'); return }
    if (!result.accepted) {
      warn(`snapshot_${result.reason}`)
      // A missed baseline is recoverable without accepting any legacy position frame.
      if (result.reason === 'baseline_mismatch' || result.reason === 'resync_required') {
        try { snapshotAck() } catch { fail('snapshot_ack_failed', 'snapshot-ack-failed', 4002) }
      }
      return
    }
    try { snapshotAck() } catch { fail('snapshot_ack_failed', 'snapshot-ack-failed', 4002) }
    options.onSnapshot?.(snapshot)
  }

  function receiveText(data: string) {
    if (closed || failed) return
    if (data.length > maxMessageBytes || textEncoder.encode(data).length > maxMessageBytes) {
      warn('oversized_json')
      return
    }
    let message: unknown
    try { message = JSON.parse(data) } catch { warn('malformed_json'); return }
    if (!isRecord(message) || typeof message.t !== 'string') { fail('invalid_message', 'invalid-message'); return }
    if (message.t === 'snap_ack' || message.t === 'input_result') {
      if (message.t === 'input_result' && message.ok === false) warn(`input_${String(message.reason ?? 'rejected')}`)
      return
    }
    if (message.t !== 'authority_welcome') {
      options.onMessage?.(message)
      return
    }
    if (welcomed || welcome) { warn('duplicate_welcome'); return }
    if (!validWelcome(message)) { fail('invalid_welcome', 'invalid-welcome'); return }
    welcome = structuredClone(message)
    selfId = message.id
    bounds = message.bounds ? {...message.bounds} : undefined
    buffer = createAuthoritySnapshotBuffer({
      selfId,
      tickMs: options.tickMs ?? 50,
      onSelf(state) {
        try { options.onSelf?.(state) } catch { fail('self_callback_failed', 'self-callback-failed', 4002) }
      },
    })
    welcomed = true
    try { options.onWelcome?.(structuredClone(message)) } catch { fail('welcome_callback_failed', 'welcome-callback-failed', 4002) }
  }

  function cleanup(closeSocket: boolean) {
    if (closed) return false
    closed = true
    welcomed = false
    output.length = 0
    sequencer.close()
    buffer?.reset()
    buffer = undefined
    bounds = undefined
    selfId = ''
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
    if (closeSocket && socket.readyState < 2) {
      try { socket.close(1000, 'disconnect') } catch { warn('socket_close_failed') }
    }
    return true
  }

  socket.onopen = opened
  socket.onmessage = event => {
    if (typeof event.data === 'string') receiveText(event.data)
    else if (event.data instanceof ArrayBuffer || ArrayBuffer.isView(event.data)) receiveBinary(event.data)
  }
  socket.onclose = event => {
    if (closed) return
    cleanup(false)
    try { options.onClose?.(event) } catch { /* The socket is already cleaned up. */ }
  }
  socket.onerror = () => { if (!closed && !failed) warn('socket_error') }
  if (socket.readyState === 1) opened()

  function flush() {
    let sent = 0
    while (welcomed && !failed && !closed && socket.readyState === 1 && output.length) {
      const bytes = output[0]
      if (socket.bufferedAmount + bytes.byteLength > maxBufferedAmount) break
      try { socket.send(bytes) } catch { warn('input_send_failed'); break }
      output.shift()
      sent++
      const input = decodeInput(bytes)
      const frame = {seq: input.seq, tick: ++inputTick, input}
      try { options.onInput?.(frame) } catch { fail('input_callback_failed', 'input-callback-failed', 4002); break }
    }
    return sent
  }

  return {
    close: () => cleanup(true),
    disconnect: () => cleanup(true),
    fail,
    /** Restart sequence/clock after the first authoritative row (important on session resume). */
    syncInput(ackSeq: number) {
      if (!Number.isInteger(ackSeq) || ackSeq < -1 || ackSeq > 65535) throw new RangeError('ackSeq')
      inputTick = 0
      output.length = 0
      return sequencer.reset((ackSeq + 1) & 0xffff)
    },
    send(packet: Record<string, unknown>) {
      if (closed || failed || socket.readyState !== 1 || !isRecord(packet) || typeof packet.t !== 'string') return false
      if (RESERVED_CLIENT_TYPES.has(packet.t)) return false
      if (packet.t === 'vstate') {
        // Mobility is an intent. Client coordinates are never part of the authority path.
        if (Object.keys(packet).some(key => !['t', 'seq', 'mode', 'id'].includes(key))) return false
      }
      try { sendJson(packet); return true } catch { warn('rpc_send_failed'); return false }
    },
    tick() {
      const previousDrops = dropped
      if (output.length >= maxPending) {
        // 队列满时不再生成新帧：丢掉的是“尚未生成”的输入，序号保持连续。
        // 以前是生成后丢，seq 已经推进 → 服务端看到空洞 → 预测层判 out_of_order_seq 直接断线。
        // 这里不计 dropped：没有任何已排队帧被丢弃（flush 仍会照常发送）。
      } else if (welcomed && !failed && !closed && socket.readyState === 1) {
        try { sequencer.tick(now() / 1000) } catch (error) {
          warn(error instanceof Error && 'code' in error ? String(error.code) : 'input_tick_failed')
        }
      }
      const sent = flush()
      return {sent, dropped: dropped - previousDrops, pending: output.length, bufferedAmount: socket.bufferedAmount}
    },
    remotes: {
      tick(nowMs = now(), bufferMs = 100): AuthorityPose[] {
        return buffer?.sample(nowMs, bufferMs) ?? []
      },
    },
    self(): AuthoritySelf | undefined { return buffer?.self() },
    status() {
      return {
        joins,
        selfId,
        session: welcome?.session ?? '',
        epoch: welcome?.epoch,
        welcomed,
        seq: sequencer.seq,
        resets: sequencer.stats.resets,
        dropped,
        pending: output.length,
        closed: closed || !!failed,
        fault: failed,
      }
    },
  }
}
