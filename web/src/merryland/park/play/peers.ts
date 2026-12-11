/**
 * 联机真人（12-10）：别的玩家（peer）在本机只当实体圆柱 + 队里的虚位。园区现在没接联机：没 set 源 = 空表，行为同改前。
 * - 挡人：本机玩家撞上真人只被挡住（推本机玩家出圈），本机从不改远端位置；真人之间谁也推不动谁。
 * - 队位：sim 按各真人实际弧长排先后（life/sim.ts setQueuePeers），NPC 对每个真人都让路，身后的 NPC 停在该真人弧长 + 0.8 m。
 * - 挤开记录：player.solidPeople 命中 NPC 时记一笔，flow-session 每帧取走发 onCrowd 'shove'（不另起循环）。
 * 联机层接法：`park.flow.peers.set(() => 远端真人表)`（表里每人 = 对方 flow.shared() 快照 + 对方玩家 id；建议复用同一数组，热路径每帧读）。
 */
import type { RideStage } from './ride-flow.ts'

/** 真人实体圆柱半径（米，同本机玩家 solidPeople r）。 */
export const PEER_R = 0.32

/** 可同步的本人流程状态（flow.shared() 快照 / onSync 事件 / 远端真人表共用这一组字段）。 */
export interface FlowPeerState {
  /** 占着哪条队（项目 id）：排队中、放行后还在闸前 = 该项目；其余（idle / 车上 / 出站）= null，收到就清掉他的旧队位。 */
  queue: string | null
  /** 离队首闸的弧长（米）：排队 = 身体弧长，放行后还在闸前 = 离闸剩余；不在队里 = -1。 */
  arc: number
  /** 园区局部系水平位置（米）。 */
  x: number
  z: number
  /** 流程阶段（idle = 不在流程里）。 */
  stage: RideStage
  /** 本人状态版本：每发一个 onSync 事件 +1，单调递增（收端丢弃比已有更旧的）。 */
  seq: number
  /** 发出 / 取快照时的会话时钟（秒）。 */
  t: number
}

/** 远端真人（联机层喂进来；本机只读）。 */
export interface FlowPeer extends Readonly<FlowPeerState> {
  /** 对方玩家 id。 */
  readonly id: string
}

export interface PeerHub {
  /** 当前远端真人表（没接 = 同一个空数组）。 */
  list(): readonly FlowPeer[]
  /** 接 / 断联机源（null = 断开，回到空表）。 */
  set(src: (() => readonly FlowPeer[]) | null): void
  /**
   * 包在 player.solidPeople 外面：npcHit = crowd.pushOutPeople 的结果（命中时 out 已是推离 NPC 后的位置），
   * 再把玩家推出每个站着的真人圆柱（真人不动）；返回是否有推离。零分配。NPC 命中顺带记一笔挤开（takeShove 取）。
   */
  solid(x: number, z: number, r: number, out: { x: number; z: number }, npcHit: boolean): boolean
  /** 取走上次以来的 NPC 挤开记录（玩家推离前位置、被推开的距离 m）；没有 = false。 */
  takeShove(out: { x: number; z: number; push: number }): boolean
}

const NONE: readonly FlowPeer[] = Object.freeze([]) as readonly FlowPeer[]

/** 站在地上的阶段（车上 / 落座过渡中的人不挡地面的人）。 */
export function peerOnFoot(stage: RideStage): boolean {
  return stage === 'idle' || stage === 'queue' || stage === 'gate' || stage === 'load' || stage === 'exit' || stage === 'leaving'
}

/** 真人 p 在项目 id 这条队里占的弧长（排队中 / 放行后还在闸前）；不占 = NaN。 */
export function peerQueueArc(p: Readonly<FlowPeerState>, id: string): number {
  if (p.queue !== id || !(p.arc >= 0) || !Number.isFinite(p.arc)) return NaN
  return p.stage === 'queue' || (p.stage === 'gate' && p.arc > 0) ? p.arc : NaN
}

export function createPeerHub(src: (() => readonly FlowPeer[]) | null = null): PeerHub {
  let from = src
  let shoved = false
  let sx = 0
  let sz = 0
  let sPush = 0
  return {
    list: () => (from ? from() : NONE),
    set(s) {
      from = s
    },
    solid(x, z, r, out, npcHit) {
      let cx = npcHit ? out.x : x
      let cz = npcHit ? out.z : z
      if (npcHit) {
        const push = Math.hypot(cx - x, cz - z)
        if (!shoved || push > sPush) {
          sx = x
          sz = z
          sPush = push
        }
        shoved = true
      }
      let hit = npcHit
      if (from) {
        const ps = from()
        const min = r + PEER_R
        for (let i = 0; i < ps.length; i++) {
          const p = ps[i]
          if (!peerOnFoot(p.stage)) continue
          const dx = cx - p.x
          const dz = cz - p.z
          const d2 = dx * dx + dz * dz
          if (d2 >= min * min) continue
          hit = true
          if (d2 < 1e-8) {
            cx += min
            continue
          }
          const d = Math.sqrt(d2)
          cx = p.x + (dx / d) * min
          cz = p.z + (dz / d) * min
        }
      }
      out.x = cx
      out.z = cz
      return hit
    },
    takeShove(out) {
      if (!shoved) return false
      out.x = sx
      out.z = sz
      out.push = sPush
      shoved = false
      return true
    },
  }
}
