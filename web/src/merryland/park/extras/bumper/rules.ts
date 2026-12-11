/**
 * 碰碰车一局（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 阶段：board（大家走进场坐上车，全上齐或 16 s 到点）→ ready（3 s 倒数）→ play（50 s 对撞）→ return（车自己开回车位）→ done。
 * - 车 = 圆（R 0.75），自写圆碰撞：车车等质量冲量（恢复 0.75，切向摩擦给自旋），车墙反弹 0.6；没上人的空车位当不动的圆。
 * - 计分：两车相撞时朝对方冲得更快（> 0.8 m/s）的一方算撞人 +1；撞的是对方侧面 / 车尾再 +1；冲击 > 3.5 m/s 再 +1；同一对 0.6 s 冷却。
 * - 彩蛋：5 s 内连得 3 次撞分 = 三连撞 +2（fx combo：喇叭 + 彩纸）。
 * - NPC：按 pickSkill 手感隔一阵想一次（反应时间 = 想的间隔）：盯一辆车追（常盯真人），被追近了躲，顶墙倒车脱困，对准了偶尔冲刺。
 * - 固定步长 1/60 s，同 seed + 同输入序列 → 同结果。
 */
import type { RoomRules } from '../../play/session-room.ts'
import { createScoreBoard, mulberry32, pickSkill, type BotSkill, type MinigameEvent, type ScoreRow } from '../../play/minigame.ts'
import { BUMP_SITE, laneAt, slotAt } from './site.ts'

export const BUMP = {
  R: 0.75,
  /** 油门 / 倒车加速度（m/s²）、前进 / 倒车最高速（m/s）。 */
  accel: 3.2,
  reverse: 2.0,
  maxV: 4.0,
  maxRev: 2.2,
  /** 侧向抓地、前向阻尼、松油门阻尼（1/s）。 */
  grip: 6,
  drag: 0.6,
  idleDrag: 1.6,
  /** 原地转向（rad/s）。 */
  turn: 2.6,
  eCar: 0.75,
  eWall: 0.6,
  /** 撞人门槛 / 重撞门槛（m/s）、同一对冷却（s）。 */
  scoreV: 0.8,
  hardV: 3.5,
  pairCd: 0.6,
  comboN: 3,
  comboS: 5,
  comboBonus: 2,
  /** 冲刺：瞬时加速、冲刺中最高速、持续、冷却。 */
  boostV: 2.4,
  boostMax: 6,
  boostS: 0.7,
  boostCd: 3,
  boardMaxS: 16,
  readyS: 3,
  durationS: 50,
  returnMaxS: 7,
  returnV: 2.6,
  tick: 1 / 60,
} as const

export const BUMP_ROOM: RoomRules = { min: 2, max: 8, spectators: 10, lobbyS: 8, countdownS: 3, resultS: 9, npcFill: 8, lateJoin: false }

export type BumpPhase = 'board' | 'ready' | 'play' | 'return' | 'done'

export interface BumpInput {
  /** −1 倒车 … 1 油门。 */
  readonly throttle: number
  /** −1 左 … 1 右。 */
  readonly steer: number
  readonly boost?: boolean
}

export type BumpFx =
  | { readonly kind: 'bump'; readonly a: string; readonly b: string; readonly x: number; readonly z: number; readonly power: number; readonly hitter: string | null; readonly victim: string | null; readonly points: number }
  | { readonly kind: 'wall'; readonly id: string; readonly x: number; readonly z: number; readonly power: number }
  | { readonly kind: 'combo'; readonly id: string; readonly x: number; readonly z: number }
  | { readonly kind: 'boost'; readonly id: string }
  | { readonly kind: 'phase'; readonly phase: BumpPhase }

export interface CarView {
  readonly id: string
  readonly slot: number
  readonly bot: boolean
  readonly x: number
  readonly z: number
  readonly h: number
  readonly vx: number
  readonly vz: number
  readonly aboard: boolean
  /** 冲刺剩余（s）/ 冲刺冷却剩余（s）。 */
  readonly boostT: number
  readonly boostCd: number
}

interface Brain {
  readonly skill: BotSkill
  target: string | null
  retarget: number
  think: number
  stuck: number
  escape: number
  escapeSteer: number
  wantBoost: boolean
}

interface Car {
  readonly id: string
  readonly slot: number
  bot: boolean
  x: number
  z: number
  h: number
  vx: number
  vz: number
  w: number
  aboard: boolean
  thr: number
  steer: number
  boostReq: boolean
  boostT: number
  boostCd: number
  wallCd: number
  /** 回车位：0 = 去通道点，1 = 倒进车位，2 = 到位。 */
  ret: number
  hits: number[]
  brain: Brain | null
}

export interface BumpGame {
  readonly ids: readonly string[]
  readonly phase: BumpPhase
  readonly done: boolean
  readonly cars: readonly CarView[]
  /** 没人坐的车位（停着当不动的圆）。 */
  readonly parked: readonly number[]
  carOf(id: string): CarView | null
  /** 某人坐上了车（board 阶段）。 */
  board(id: string): void
  /** 真人的连续操作（每帧给）；冲刺被接住返回 true。 */
  input(id: string, input: BumpInput): boolean
  /** 真人离场：车交给 NPC 开。 */
  drop(id: string): void
  step(dt: number): readonly MinigameEvent<BumpFx>[]
  scores(): readonly ScoreRow[]
  /** 对撞剩余秒（开局前 = 全时长）。 */
  timeLeft(): number
  /** 当前阶段剩余秒（ready 倒数用）。 */
  phaseLeft(): number
  /** 连撞进度（5 s 窗内已得分撞击数）。 */
  streakOf(id: string): number
  /** 探针：把 play 快进到只剩 s 秒。 */
  skipTo(s: number): void
}

export interface BumpOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  /** 每人的车位（与 ids 同序）；缺省 = 下标。宿主按远近派位：走得远的游客坐离入口近的车。 */
  readonly slots?: readonly number[]
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const isHumanId = (bots: ReadonlySet<string>, id: string) => !bots.has(id)

export function createBumpGame(o: BumpOptions): BumpGame {
  const B = BUMP
  const S = BUMP_SITE
  const rng = mulberry32(o.seed)
  const ids = o.ids.slice(0, S.slots)
  const board = createScoreBoard(ids)
  const used = new Set<number>()
  const slotIdx = ids.map((_, i) => {
    let k = o.slots?.[i]
    if (k === undefined || !Number.isInteger(k) || k < 0 || k >= S.slots || used.has(k)) k = [...Array(S.slots).keys()].find(j => !used.has(j))!
    used.add(k)
    return k
  })
  const cars: Car[] = ids.map((id, i) => {
    const s = slotAt(slotIdx[i]!)
    const bot = o.bots.has(id)
    return {
      id,
      slot: slotIdx[i]!,
      bot,
      x: s.x,
      z: s.z,
      h: s.h,
      vx: 0,
      vz: 0,
      w: 0,
      aboard: false,
      thr: 0,
      steer: 0,
      boostReq: false,
      boostT: 0,
      boostCd: 0,
      wallCd: 0,
      ret: 0,
      hits: [],
      brain: bot ? { skill: pickSkill(rng), target: null, retarget: 0, think: rng() * 0.4, stuck: 0, escape: 0, escapeSteer: 1, wantBoost: false } : null,
    }
  })
  const byId = new Map(cars.map(c => [c.id, c]))
  const parked: number[] = []
  for (let i = 0; i < S.slots; i++) if (!used.has(i)) parked.push(i)
  const posts = parked.map(i => slotAt(i))
  const pairCd = new Map<string, number>()

  let phase: BumpPhase = 'board'
  let phaseT = 0
  let playT = 0
  let clock = 0
  let acc = 0
  const out: MinigameEvent<BumpFx>[] = []
  const fx = (f: BumpFx) => out.push({ type: 'fx', fx: f })
  const setPhase = (p: BumpPhase) => {
    phase = p
    phaseT = 0
    fx({ kind: 'phase', phase: p })
  }

  const view = (c: Car): CarView => c

  // ── NPC ──
  const think = (c: Car) => {
    const br = c.brain!
    const sk = br.skill
    if (br.escape > 0) {
      c.thr = -0.9
      c.steer = br.escapeSteer
      return
    }
    const others = cars.filter(x => x !== c)
    if (!others.length) {
      c.thr = 0
      c.steer = 0
      return
    }
    if (br.retarget <= 0 || !br.target || !byId.has(br.target)) {
      const humans = others.filter(x => isHumanId(o.bots, x.id))
      if (humans.length && rng() < 0.4) br.target = humans[Math.floor(rng() * humans.length)]!.id
      else {
        // 近的更容易被盯上
        const w = others.map(x => 1 / (1 + Math.hypot(x.x - c.x, x.z - c.z)))
        let r = rng() * w.reduce((a, b) => a + b, 0)
        br.target = others[others.length - 1]!.id
        for (let i = 0; i < others.length; i++) {
          r -= w[i]!
          if (r <= 0) {
            br.target = others[i]!.id
            break
          }
        }
      }
      br.retarget = 2.5 + rng() * 3
    }
    // 有车冲着自己来：手感好的躲
    let threat: Car | null = null
    for (const x of others) {
      if (x.id === br.target) continue
      const dx = c.x - x.x
      const dz = c.z - x.z
      const d = Math.hypot(dx, dz)
      if (d > 2.8 || d < 1e-6) continue
      const closing = (x.vx * dx + x.vz * dz) / d - (c.vx * dx + c.vz * dz) / d
      if (closing > 2.2) {
        threat = x
        break
      }
    }
    if (threat && rng() < 0.25 + 0.5 * sk.aim) {
      const dx = c.x - threat.x
      const dz = c.z - threat.z
      // 往来车速度的垂直方向躲
      const side = threat.vx * dz - threat.vz * dx > 0 ? 1 : -1
      const want = Math.atan2(dx, dz) + side * 0.9
      c.steer = clamp(-wrap(want - c.h) * 2.4, -1, 1)
      c.thr = 1
      br.wantBoost = false
      return
    }
    const t = byId.get(br.target!)!
    const lead = 0.35
    const tx = t.x + t.vx * lead
    const tz = t.z + t.vz * lead
    const e = wrap(Math.atan2(tx - c.x, tz - c.z) - c.h)
    const noise = (1 - sk.aim) * (rng() - 0.5) * 0.8
    c.steer = clamp(-e * 2.2 + noise, -1, 1)
    c.thr = Math.abs(e) < 1.3 ? 0.75 + 0.25 * sk.aim : 0.3
    const d = Math.hypot(tx - c.x, tz - c.z)
    br.wantBoost = d < 3.5 && Math.abs(e) < 0.25 && rng() < 0.3 * sk.aim
  }

  const stepBrain = (c: Car, dt: number) => {
    const br = c.brain
    if (!br) return
    br.retarget -= dt
    br.think -= dt
    if (br.escape > 0) br.escape -= dt
    const sp = Math.hypot(c.vx, c.vz)
    if (br.escape <= 0 && c.thr > 0.4 && sp < 0.3) br.stuck += dt
    else br.stuck = 0
    if (br.stuck > 0.7) {
      br.stuck = 0
      br.escape = 0.8
      br.escapeSteer = rng() < 0.5 ? 1 : -1
      br.think = 0
    }
    if (br.think <= 0) {
      br.think = br.skill.react
      think(c)
      if (br.wantBoost) {
        c.boostReq = true
        br.wantBoost = false
      }
    }
  }

  // ── 物理 ──
  const drive = (c: Car, dt: number) => {
    const fx_ = Math.sin(c.h)
    const fz = Math.cos(c.h)
    const lx = Math.cos(c.h)
    const lz = -Math.sin(c.h)
    let vf = c.vx * fx_ + c.vz * fz
    let vl = c.vx * lx + c.vz * lz
    if (c.boostReq) {
      c.boostReq = false
      if (c.boostCd <= 0) {
        vf = Math.max(vf, 0) + B.boostV
        c.boostT = B.boostS
        c.boostCd = B.boostCd
        fx({ kind: 'boost', id: c.id })
      }
    }
    const max = c.boostT > 0 ? B.boostMax : B.maxV
    const thr = clamp(c.thr, -1, 1)
    if (thr > 0.05) {
      if (vf < max) vf = Math.min(max, vf + thr * B.accel * (vf < 0 ? 1.6 : 1) * dt)
    } else if (thr < -0.05) {
      if (vf > -B.maxRev) vf = Math.max(-B.maxRev, vf + thr * B.reverse * (vf > 0 ? 1.6 : 1) * dt)
    } else vf *= Math.exp(-B.idleDrag * dt)
    vf *= Math.exp(-B.drag * dt)
    if (vf > max || vf < -max) vf *= Math.exp(-3 * dt)
    vl *= Math.exp(-B.grip * dt)
    c.vx = vf * fx_ + vl * lx
    c.vz = vf * fz + vl * lz
    c.w *= Math.exp(-3.5 * dt)
    c.h = wrap(c.h + (-clamp(c.steer, -1, 1) * B.turn + c.w) * dt)
    c.x += c.vx * dt
    c.z += c.vz * dt
    if (c.boostT > 0) c.boostT -= dt
    if (c.boostCd > 0) c.boostCd -= dt
    if (c.wallCd > 0) c.wallCd -= dt
  }

  const walls = (c: Car) => {
    const X = S.hw - B.R
    const Z = S.hd - B.R
    let hit = 0
    let hx = c.x
    let hz = c.z
    if (c.x > X) {
      c.x = X
      if (c.vx > 0) {
        hit = Math.max(hit, c.vx)
        c.vx = -B.eWall * c.vx
      }
      hx = S.hw
    } else if (c.x < -X) {
      c.x = -X
      if (c.vx < 0) {
        hit = Math.max(hit, -c.vx)
        c.vx = -B.eWall * c.vx
      }
      hx = -S.hw
    }
    if (c.z > Z) {
      c.z = Z
      if (c.vz > 0) {
        hit = Math.max(hit, c.vz)
        c.vz = -B.eWall * c.vz
      }
      hz = S.hd
    } else if (c.z < -Z) {
      c.z = -Z
      if (c.vz < 0) {
        hit = Math.max(hit, -c.vz)
        c.vz = -B.eWall * c.vz
      }
      hz = -S.hd
    }
    // 空车位：不动的圆
    for (const p of posts) {
      const dx = c.x - p.x
      const dz = c.z - p.z
      const d = Math.hypot(dx, dz)
      if (d >= 2 * B.R || d < 1e-6) continue
      const nx = dx / d
      const nz = dz / d
      c.x = p.x + nx * 2 * B.R
      c.z = p.z + nz * 2 * B.R
      const vn = c.vx * nx + c.vz * nz
      if (vn < 0) {
        hit = Math.max(hit, -vn)
        c.vx -= (1 + B.eWall) * vn * nx
        c.vz -= (1 + B.eWall) * vn * nz
        hx = p.x + nx * B.R
        hz = p.z + nz * B.R
      }
    }
    if (hit > 1.2 && c.wallCd <= 0) {
      c.wallCd = 0.4
      c.w += (c.vx * Math.cos(c.h) - c.vz * Math.sin(c.h)) * 0.4
      fx({ kind: 'wall', id: c.id, x: hx, z: hz, power: hit })
    }
  }

  const score = (hitter: Car, victim: Car, power: number, n: readonly [number, number], x: number, z: number) => {
    // n：hitter → victim
    let pts = 1
    const fvx = Math.sin(victim.h)
    const fvz = Math.cos(victim.h)
    // 撞的不是对方车头 60° 锥里 = 侧面 / 车尾
    if (fvx * -n[0] + fvz * -n[1] < 0.5) pts++
    if (power > B.hardV) pts++
    out.push({ type: 'score', id: hitter.id, delta: pts, total: board.add(hitter.id, pts) })
    const now = clock
    hitter.hits = hitter.hits.filter(t => now - t <= B.comboS)
    hitter.hits.push(now)
    fx({ kind: 'bump', a: hitter.id, b: victim.id, x, z, power, hitter: hitter.id, victim: victim.id, points: pts })
    if (hitter.hits.length >= B.comboN) {
      hitter.hits = []
      out.push({ type: 'score', id: hitter.id, delta: B.comboBonus, total: board.add(hitter.id, B.comboBonus) })
      fx({ kind: 'combo', id: hitter.id, x: hitter.x, z: hitter.z })
    }
  }

  const pair = (a: Car, b: Car, scoring: boolean) => {
    const dx = b.x - a.x
    const dz = b.z - a.z
    const d = Math.hypot(dx, dz)
    if (d >= 2 * B.R) return
    const nx = d > 1e-6 ? dx / d : 1
    const nz = d > 1e-6 ? dz / d : 0
    const push = (2 * B.R - d) / 2
    a.x -= nx * push
    a.z -= nz * push
    b.x += nx * push
    b.z += nz * push
    if (!scoring) return
    const rvx = b.vx - a.vx
    const rvz = b.vz - a.vz
    const vn = rvx * nx + rvz * nz
    if (vn >= 0) return
    const sa = a.vx * nx + a.vz * nz
    const sb = -(b.vx * nx + b.vz * nz)
    const j = (-(1 + B.eCar) * vn) / 2
    a.vx -= j * nx
    a.vz -= j * nz
    b.vx += j * nx
    b.vz += j * nz
    // 切向摩擦 + 自旋
    const tx = -nz
    const tz = nx
    const vt = rvx * tx + rvz * tz
    const jt = clamp(-vt * 0.15, -0.6, 0.6)
    a.vx -= jt * tx
    a.vz -= jt * tz
    b.vx += jt * tx
    b.vz += jt * tz
    const spin = clamp(-0.45 * vt, -2.5, 2.5)
    a.w = clamp(a.w + spin, -4, 4)
    b.w = clamp(b.w + spin, -4, 4)
    const closing = -vn
    if (closing < 0.5) return
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
    if ((pairCd.get(key) ?? 0) > 0) return
    pairCd.set(key, B.pairCd)
    const cx = (a.x + b.x) / 2
    const cz = (a.z + b.z) / 2
    if (Math.max(sa, sb) >= B.scoreV) {
      if (sa >= sb) score(a, b, closing, [nx, nz], cx, cz)
      else score(b, a, closing, [-nx, -nz], cx, cz)
    } else fx({ kind: 'bump', a: a.id, b: b.id, x: cx, z: cz, power: closing, hitter: null, victim: null, points: 0 })
  }

  const tick = (dt: number) => {
    clock += dt
    for (const [k, v] of pairCd) {
      if (v - dt <= 0) pairCd.delete(k)
      else pairCd.set(k, v - dt)
    }
    for (const c of cars) {
      stepBrain(c, dt)
      drive(c, dt)
    }
    for (let it = 0; it < 2; it++) {
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) pair(cars[i]!, cars[j]!, it === 0)
      for (const c of cars) walls(c)
    }
  }

  // ── 回车位 ──
  const home = (c: Car, dt: number): boolean => {
    if (c.ret >= 2) return true
    const s = slotAt(c.slot)
    const [lx, lz] = laneAt(c.slot)
    const tx = c.ret === 0 ? lx : s.x
    const tz = c.ret === 0 ? lz : s.z
    const dx = tx - c.x
    const dz = tz - c.z
    const d = Math.hypot(dx, dz)
    const stepM = B.returnV * dt
    // 去通道点车头朝前开；倒进车位时车头朝南（h = 0）
    const want = c.ret === 0 ? (d > 0.3 ? Math.atan2(dx, dz) : s.h) : s.h
    const e = wrap(want - c.h)
    c.h = wrap(c.h + clamp(e, -3.2 * dt, 3.2 * dt))
    if (d <= stepM) {
      c.x = tx
      c.z = tz
      c.ret++
      if (c.ret >= 2) c.h = s.h
    } else {
      c.x += (dx / d) * stepM
      c.z += (dz / d) * stepM
    }
    c.vx = c.ret >= 2 ? 0 : (dx / Math.max(d, 1e-6)) * B.returnV
    c.vz = c.ret >= 2 ? 0 : (dz / Math.max(d, 1e-6)) * B.returnV
    return c.ret >= 2
  }

  const snapHome = () => {
    for (const c of cars) {
      const s = slotAt(c.slot)
      c.x = s.x
      c.z = s.z
      c.h = s.h
      c.vx = c.vz = c.w = 0
      c.ret = 2
    }
  }

  const finish = () => {
    snapHome()
    setPhase('done')
    out.push({ type: 'done', rows: board.rows() })
  }

  const game: BumpGame = {
    ids,
    get phase() {
      return phase
    },
    get done() {
      return phase === 'done'
    },
    cars: cars.map(view),
    parked,
    carOf: id => byId.get(id) ?? null,
    board(id) {
      const c = byId.get(id)
      if (c) c.aboard = true
    },
    input(id, inp) {
      const c = byId.get(id)
      if (!c || c.bot) return false
      c.thr = Number.isFinite(inp.throttle) ? clamp(inp.throttle, -1, 1) : 0
      c.steer = Number.isFinite(inp.steer) ? clamp(inp.steer, -1, 1) : 0
      if (inp.boost && phase === 'play' && c.boostCd <= 0) {
        c.boostReq = true
        return true
      }
      return false
    },
    drop(id) {
      const c = byId.get(id)
      if (!c || c.bot) return
      c.bot = true
      c.brain = { skill: pickSkill(rng), target: null, retarget: 0, think: 0, stuck: 0, escape: 0, escapeSteer: 1, wantBoost: false }
      c.aboard = true
    },
    step(dtIn) {
      const dt = Math.min(0.25, Math.max(0, dtIn))
      if (phase === 'done') return out.splice(0)
      phaseT += dt
      if (phase === 'board') {
        if (cars.every(c => c.aboard) || phaseT >= B.boardMaxS) {
          for (const c of cars) c.aboard = true
          setPhase('ready')
        }
      } else if (phase === 'ready') {
        if (phaseT >= B.readyS) setPhase('play')
      } else if (phase === 'play') {
        acc += dt
        let n = 0
        while (acc >= B.tick && n < 15) {
          acc -= B.tick
          n++
          tick(B.tick)
        }
        if (n >= 15) acc = 0
        playT += dt
        if (playT >= B.durationS) {
          for (const c of cars) {
            c.thr = c.steer = 0
            c.ret = 0
            c.boostT = 0
          }
          setPhase('return')
        }
      } else if (phase === 'return') {
        let all = true
        for (const c of cars) if (!home(c, dt)) all = false
        // 回位途中别叠在一起（只推位置）
        for (let i = 0; i < cars.length; i++) {
          for (let j = i + 1; j < cars.length; j++) {
            const a = cars[i]!
            const b = cars[j]!
            if (a.ret >= 2 && b.ret >= 2) continue
            const before = [a.x, a.z, b.x, b.z]
            pair(a, b, false)
            if (a.ret >= 2) [a.x, a.z] = [before[0]!, before[1]!]
            if (b.ret >= 2) [b.x, b.z] = [before[2]!, before[3]!]
          }
        }
        if (all || phaseT >= B.returnMaxS) finish()
      }
      return out.splice(0)
    },
    scores: () => board.rows(),
    timeLeft: () => Math.max(0, B.durationS - playT),
    phaseLeft() {
      const len = phase === 'board' ? B.boardMaxS : phase === 'ready' ? B.readyS : phase === 'play' ? B.durationS : phase === 'return' ? B.returnMaxS : 0
      return Math.max(0, (phase === 'play' ? len - playT : len - phaseT))
    },
    streakOf(id) {
      const c = byId.get(id)
      if (!c) return 0
      return c.hits.filter(t => clock - t <= B.comboS).length
    },
    skipTo(s) {
      if (phase !== 'play') return
      playT = Math.max(playT, B.durationS - Math.max(0, s))
    },
  }
  return game
}
