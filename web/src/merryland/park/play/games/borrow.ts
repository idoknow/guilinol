/**
 * IDOK-644 V1 借游客当 NPC（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 小游戏空位从人流里借：挑场子附近正在走 / 逛 / 拍照的游客（不借排队、乘坐、坐长椅、离园的），
 * 设成 activity = 'queue'（sim 对 queue 不动、人群跟随也跳过），由小游戏每帧给目标点；画面由 crowd.ts 追过去。
 * 放回：落到最近园路边、activity = 'linger'、until = 0，下一步 sim 自己 startNextLeg 继续逛。
 *
 * 不新增几何、不改 sim / crowd；耦合点见 chase.ts。
 */
import type { GuestAgent, PathQuery } from '../../core/types.ts'
import { chaseStep, simYawFacing, type Pos } from './chase.ts'

const LENDABLE = new Set<GuestAgent['activity']>(['walk', 'linger', 'photo'])

export interface Borrowed {
  readonly id: string
  readonly agent: GuestAgent
  /** 画面位置镜像（chase.ts）。 */
  readonly vis: Pos
}

export interface Borrower {
  /** 借 n 个离 near 不超过 maxDist 的游客（近的优先）；返回实际借到的。 */
  take(n: number, near: readonly [number, number], maxDist: number, taken?: ReadonlySet<string>): Borrowed[]
  get(id: string): Borrowed | null
  /** 让借来的游客走到 (x, z)，到了面朝 face 方向（世界向量）；agentSpeed 决定追位快慢。 */
  steer(id: string, x: number, z: number, faceX: number, faceZ: number, agentSpeed?: number): void
  /** 推进全部画面镜像。 */
  step(dt: number): void
  release(ids: readonly string[]): void
  releaseAll(): void
  readonly count: number
}

export const npcId = (a: GuestAgent) => `npc:${a.id}`

export function createBorrower(agents: readonly GuestAgent[], paths: PathQuery | null): Borrower {
  const held = new Map<string, { b: Borrowed; speed: number; agentSpeed: number }>()
  const giveBack = (id: string) => {
    const h = held.get(id)
    if (!h) return
    held.delete(id)
    const a = h.b.agent
    a.speed = h.speed
    const hit = paths?.nearest(a.x, a.z, 60)
    if (hit) {
      a.edge = hit.edge
      a.s = hit.s
    }
    a.activity = 'linger'
    a.target = undefined
    a.until = 0
  }
  return {
    take(n, near, maxDist, taken) {
      if (n <= 0) return []
      const cands: { a: GuestAgent; d: number }[] = []
      for (const a of agents) {
        if (!LENDABLE.has(a.activity) || held.has(npcId(a)) || taken?.has(npcId(a))) continue
        const d = Math.hypot(a.x - near[0], a.z - near[1])
        if (d <= maxDist) cands.push({ a, d })
      }
      cands.sort((p, q) => p.d - q.d)
      const out: Borrowed[] = []
      for (const { a } of cands.slice(0, n)) {
        const b: Borrowed = { id: npcId(a), agent: a, vis: { x: a.x, z: a.z } }
        held.set(b.id, { b, speed: a.speed, agentSpeed: a.speed })
        a.activity = 'queue'
        a.target = undefined
        a.until = Infinity
        out.push(b)
      }
      return out
    },
    get: id => held.get(id)?.b ?? null,
    steer(id, x, z, faceX, faceZ, agentSpeed) {
      const h = held.get(id)
      if (!h) return
      const a = h.b.agent
      a.x = x
      a.z = z
      if (agentSpeed !== undefined) h.agentSpeed = agentSpeed
      a.speed = h.agentSpeed
      if (faceX !== 0 || faceZ !== 0) a.yaw = simYawFacing(faceX, faceZ)
    },
    step(dt) {
      for (const h of held.values()) chaseStep(h.b.vis, h.b.agent.x, h.b.agent.z, h.agentSpeed, dt)
    },
    release(ids) {
      for (const id of ids) giveBack(id)
    },
    releaseAll() {
      for (const id of [...held.keys()]) giveBack(id)
    },
    get count() {
      return held.size
    },
  }
}
