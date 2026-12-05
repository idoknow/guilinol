/**
 * IDOK-644 V1 借游客当 NPC（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 小游戏空位从人流里借：挑场子附近正在走 / 逛 / 拍照的游客（不借排队、乘坐、坐长椅、离园的），
 * 设成 activity = 'queue'（sim 对 queue 不动、人群跟随也跳过），由小游戏每帧给目标点；画面由 crowd.ts 追过去。
 * 放回：落到最近园路边、activity = 'linger'、until = 0，下一步 sim 自己 startNextLeg 继续逛。
 *
 * 远处补人：附近借不满时，在更大半径里找走得过来的游客（近的优先）：有园路图就沿园路走（路线 ≤ 1.5 × reach），
 *   没有园路图才退回「直线全程可走」（不穿水、不穿房）。
 * 防瞬移：目标点只领先画面镜像 ≤ LEAD_M（< crowd 的 30 m 落位阈值），每帧往前挪，远处借来的人一路走过来。
 *
 * 不新增几何、不改 sim / crowd；耦合点见 chase.ts。
 */
import type { GuestAgent, PathQuery } from '../../core/types.ts'
import { CROWD_SNAP_M, chaseStep, simYawFacing, type Pos } from './chase.ts'

/** agent 目标点最多领先画面镜像多少米（须 < CROWD_SNAP_M，否则 crowd 直接落位 = 瞬移）。 */
export const LEAD_M = Math.min(20, CROWD_SNAP_M - 5)
/** 远处补人沿直线采样间距（米）；终点前这么远不查（场子中心常压着自家道具）；最多试几个候选。 */
const FAR_STEP_M = 1.5
const FAR_END_M = 4
const FAR_TRIES = 24
/** 沿园路走：离路点这么近就换下一个。 */
const WAY_HIT_M = 1.5

const LENDABLE = new Set<GuestAgent['activity']>(['walk', 'linger', 'photo'])

export interface Borrowed {
  readonly id: string
  readonly agent: GuestAgent
  /** 画面位置镜像（chase.ts）。 */
  readonly vis: Pos
}

/** 附近借不满时的远处补人：reach 内、沿园路（或直线每 1.5 m 都 clear）走得到 near 的游客。 */
export interface BorrowFar {
  readonly reach: number
  readonly clear: (x: number, z: number) => boolean
}

export interface Borrower {
  /** 借 n 个离 near 不超过 maxDist 的游客（近的优先）；不够且给了 far 时再从远处补；返回实际借到的。 */
  take(n: number, near: readonly [number, number], maxDist: number, taken?: ReadonlySet<string>, far?: BorrowFar): Borrowed[]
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
  interface Held {
    b: Borrowed
    speed: number
    agentSpeed: number
    gx: number
    gz: number
    /** 远处借来的：先沿这些园路点走，走完再奔目标。 */
    way: [number, number][]
  }
  const held = new Map<string, Held>()
  /** agent 目标点 = 从画面镜像朝下一路点（或终点）最多领先 LEAD_M。 */
  const lead = (h: Held) => {
    const { agent: a, vis } = h.b
    while (h.way.length && Math.hypot(h.way[0][0] - vis.x, h.way[0][1] - vis.z) < WAY_HIT_M) h.way.shift()
    const [tx, tz] = h.way.length ? h.way[0] : [h.gx, h.gz]
    const dx = tx - vis.x
    const dz = tz - vis.z
    const d = Math.hypot(dx, dz)
    const k = d > LEAD_M ? LEAD_M / d : 1
    a.x = vis.x + dx * k
    a.z = vis.z + dz * k
  }
  const lineClear = (x0: number, z0: number, x1: number, z1: number, clear: (x: number, z: number) => boolean) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    const n = Math.max(1, Math.ceil(len / FAR_STEP_M))
    for (let i = 0; i <= n && len * (1 - i / n) > FAR_END_M; i++) if (!clear(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n)) return false
    return true
  }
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
    take(n, near, maxDist, taken, far) {
      if (n <= 0) return []
      const cands: { a: GuestAgent; d: number }[] = []
      const farCands: { a: GuestAgent; d: number }[] = []
      for (const a of agents) {
        if (!LENDABLE.has(a.activity) || held.has(npcId(a)) || taken?.has(npcId(a))) continue
        const d = Math.hypot(a.x - near[0], a.z - near[1])
        if (d <= maxDist) cands.push({ a, d })
        else if (far && d <= far.reach) farCands.push({ a, d })
      }
      cands.sort((p, q) => p.d - q.d)
      const pick: { a: GuestAgent; way: [number, number][] }[] = cands.slice(0, n).map(c => ({ a: c.a, way: [] }))
      if (far && pick.length < n) {
        farCands.sort((p, q) => p.d - q.d)
        for (const c of farCands.slice(0, FAR_TRIES)) {
          if (pick.length >= n) break
          const r = paths?.route([c.a.x, c.a.z], near)
          if (r && r.points.length && r.lengthM <= far.reach * 1.5) pick.push({ a: c.a, way: r.points.map(p => [p[0], p[1]]) })
          else if (!paths && lineClear(c.a.x, c.a.z, near[0], near[1], far.clear)) pick.push({ a: c.a, way: [] })
        }
      }
      const out: Borrowed[] = []
      for (const { a, way } of pick) {
        const b: Borrowed = { id: npcId(a), agent: a, vis: { x: a.x, z: a.z } }
        held.set(b.id, { b, speed: a.speed, agentSpeed: a.speed, gx: a.x, gz: a.z, way })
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
      h.gx = x
      h.gz = z
      lead(h)
      if (agentSpeed !== undefined) h.agentSpeed = agentSpeed
      a.speed = h.agentSpeed
      if (faceX !== 0 || faceZ !== 0) a.yaw = simYawFacing(faceX, faceZ)
    },
    step(dt) {
      for (const h of held.values()) {
        lead(h)
        chaseStep(h.b.vis, h.b.agent.x, h.b.agent.z, h.agentSpeed, dt)
      }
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
