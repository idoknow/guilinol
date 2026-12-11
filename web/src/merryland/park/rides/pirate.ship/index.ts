/**
 * 海盗船 `pirate.ship`（海盗村，17 m 摆臂）——12-10 重做。
 *
 * 玩家投诉「劣质简陋」后推倒重来，只做真海盗船上真有的那点事，做足：
 * - 坐上去看得到自己：借出玩家角色坐进分到的那排（rider.ts），手扶压杠；第一视角缩头不缩身，举手时双手入画。
 * - 唯一的玩法 =「敢松手」：荡到最高点前把双手从压杠上拿开举起来（F / 点左下签板），每个大顶点记一格（gameplay.ts）。
 *   顶点失重：人离凳几厘米、手往上飘、镜头抬高放宽；耳边一阵风。
 * - 抓拍：满幅期间自己这一头荡到最高、且举着手的第一个顶点，随船机位回拍一张票根（没举手到 25 s 也补拍一张）。
 * - 停稳结算一次：盖「好胆 / 过顶 / 坐稳」朱印，按举手过顶数发 0–2 张奖券（economy.ts，每日上限）。坐船本身免费。
 * - 满幅 22 s（ride-phase.ts 包络，原 16 s）；码头只留篷、旗、酒桶、缆桩、锚座、枢轴饰盘与杆顶鹦鹉彩蛋。
 *
 * 删掉的（AI 味 / 与海盗船无关 / 付费杂物）：V3 叠画的第二条帆船与战帆、克拉肯触手、漩涡、喷火龙头、空闲炮烟与金币雨、
 * 开炮打怪五键玩法、四档付费航线、六款战帆皮肤、奇珍图鉴、下船自动弹的悬赏令与三 Tab 契约弹窗。
 *
 * 不起动画循环：主循环给 step。乘坐中 hud() 返回 null（签板已说清），keys() 只列 F / C / R。
 */
import * as THREE from 'three'
import type {MldObstacle} from '../../../contract.ts'
import {floorAt, insideObstacle, isWater} from '../../../collision.ts'
import {Bucket, Kit} from '../../../kit.ts'
import {requestTicket} from '../../../photo/ticket-api.ts'
import {getPathQuery} from '../../core/paths.ts'
import {pathEdgeDist} from '../../dress/queue-maze.ts'
import {lampKit, lightLamps} from '../../kits/night-lamp.ts'
import {PIRATE_CYCLE, pirateAngle, rideHeightK} from '../../life/ride-phase.ts'
import type {ModCtx, ModInstance, ModKey, ModToast, ParkMod} from '../../mods/host.ts'
import {createLocalLink} from '../../play/glol-link.ts'
import {browserStampStorage} from '../../play/stamps.ts'
import {createPirateAudio} from './audio.ts'
import {createPirateEconomy, type SettleResult} from './economy.ts'
import flow from './flow.ts'
import {bigApexCount, createDare, floatAt, GRADES, type ApexEvent, type DareSummary} from './gameplay.ts'
import {drawUpgradedDock, drawUpgradedParrot, drawUpgradedWings} from './geometry.ts'
import {createPirateHud, type TickState} from './hud.ts'
import {createPirateRider} from './rider.ts'
import {shipNpcWalk, shipOrbitYaw, shipSeatPose, shipUnseatPath} from './seat.ts'

type XZ = readonly [number, number]

export const RIDE_ID = 'pirate.ship'
const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
const HIDE_M = {desktop: 78, mobile: 44} as const
/** 船位（MLD_SITES.pirateShip 压缩后）与白拱平台面高（lands/pirate/rides.ts place deck = 1.2）。 */
const SHIP_C: XZ = [82, -28]
const DECK = 1.2
/** 出口闸（围合规划实测）：陈设让开出口通道。 */
const EXIT_GATE: XZ = [72.47, -26.11]
const EXIT_OUT: XZ = [71.94, -26.25]

const WOOD = 0x5a3a22
const WOOD_D = 0x3d2314
const BONE = 0xf0e4ca
const LAMP = 0xffbd59

export interface MazeRect {
  readonly o: XZ
  readonly u: XZ
  readonly v: XZ
  readonly depth: number
  readonly width: number
}

type Box = Extract<MldObstacle, {kind: 'box'}>
const isBox = (o: MldObstacle): o is Box => o.kind === 'box'
const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]

/** 碰撞表里本项目迷宫栏 → 外包矩形（u = 最长栏方向）。 */
export function deriveMazeRect(extra: readonly MldObstacle[]): MazeRect | null {
  const pts: XZ[] = []
  let u: XZ = [1, 0]
  let best = 0
  for (const o of extra) {
    if (o.label !== QLABEL || !isBox(o) || Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 0.4) continue
    const r = o.rot ?? 0
    const d: XZ = [Math.cos(r), -Math.sin(r)]
    pts.push([o.x - d[0] * o.hw, o.z - d[1] * o.hw], [o.x + d[0] * o.hw, o.z + d[1] * o.hw])
    if (o.hw > best) {
      best = o.hw
      u = d
    }
  }
  if (pts.length < 6) return null
  const v: XZ = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const p of pts) {
    s0 = Math.min(s0, dot(p, u))
    s1 = Math.max(s1, dot(p, u))
    t0 = Math.min(t0, dot(p, v))
    t1 = Math.max(t1, dot(p, v))
  }
  return {o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0}
}

/** 牌坊：两根 0.5 m 方柱中点。 */
export function deriveArchXZ(extra: readonly MldObstacle[]): XZ | null {
  const ps = extra.filter(
    (o): o is Box => o.label === QLABEL && isBox(o) && Math.abs(o.hw - 0.25) < 1e-3 && Math.abs(o.hd - 0.25) < 1e-3,
  )
  return ps.length >= 2 ? [(ps[0].x + ps[1].x) / 2, (ps[0].z + ps[1].z) / 2] : null
}

const rectAt = (m: MazeRect, s: number, t: number): XZ => [
  m.o[0] + m.u[0] * s + m.v[0] * t,
  m.o[1] + m.u[1] * s + m.v[1] * t,
]

function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L = dx * dx + dz * dz || 1
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L))
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dz * k)
}

export type PropKind = 'flag' | 'barrels' | 'bollard'
export interface PirateLayout {
  readonly maze: MazeRect | null
  readonly props: readonly {readonly at: XZ; readonly kind: PropKind; readonly ry: number}[]
  readonly posts: readonly (XZ | null)[]
  readonly perch: XZ | null
}

/** 纯布局（单测可直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planPirateShip(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  mobile: boolean,
  water: (x: number, z: number) => boolean = isWater,
): PirateLayout {
  const maze = deriveMazeRect(extra)
  const arch = deriveArchXZ(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road = 0.35) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const keepOff = (p: XZ) => {
    const [x, z] = p
    if (arch && Math.hypot(x - arch[0], z - arch[1]) < 2.2) return false
    const L = flow.load ?? SHIP_C
    if (Math.hypot(x - L[0], z - L[1]) < 2) return false
    // 南北两侧上下客台阶与平台外沿
    if (x >= 71.2 && x <= 80.5 && z >= -24.2 && z <= -19.8) return false
    if (x >= 71.2 && x <= 80.5 && z >= -36.0 && z <= -31.6) return false
    // A 字架 4 根底柱、东侧操作亭、三面招牌基座
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        if (Math.hypot(x - (SHIP_C[0] + sx * 8.2 * K_SHIP), z - (SHIP_C[1] + sz * 3.0 * K_SHIP)) < 2.2) return false
      }
    }
    if (Math.hypot(x - 90.9, z - -21.7) < 2.8) return false
    if (
      Math.hypot(x - 69.7, z - -28.0) < 2.4 ||
      Math.hypot(x - 81.5, z - -20.65) < 2.4 ||
      Math.hypot(x - 94.45, z - -28.0) < 2.4
    )
      return false
    return segDist(p, EXIT_GATE, EXIT_OUT) > 1.8 && segDist(p, [77.25, -24.83], EXIT_GATE) > 1.6
  }
  const props: {at: XZ; kind: PropKind; ry: number}[] = []
  const posts: (XZ | null)[] = []
  if (maze) {
    // 遮阳篷立柱：长边两侧各 3 根
    for (const s of [0, maze.depth / 2, maze.depth]) {
      for (const [t, sgn] of [
        [0, -1],
        [maze.width, 1],
      ] as const) {
        let got: XZ | null = null
        for (const off of [0.35, 0.6, 0.18, 0.9]) {
          const p = rectAt(maze, s, t + sgn * off)
          if (free(p, 0.12, 0.08) && (!arch || Math.hypot(p[0] - arch[0], p[1] - arch[1]) >= 1.35)) {
            got = p
            break
          }
        }
        if (!got) got = rectAt(maze, s, t + sgn * 0.22)
        posts.push(got)
        own.push({kind: 'circle', x: got[0], z: got[1], r: 0.12, label: MOD_LABEL})
      }
    }
    // 外沿陈设：绕矩形一圈外推 1.0 m
    const cand: XZ[] = []
    const per = 2 * (maze.depth + maze.width)
    for (let d = 0.8; d < per; d += 2.2) {
      let s: number
      let t: number
      if (d < maze.depth) [s, t] = [d, -1.0]
      else if (d < maze.depth + maze.width) [s, t] = [maze.depth + 1.0, d - maze.depth]
      else if (d < 2 * maze.depth + maze.width) [s, t] = [2 * maze.depth + maze.width - d, maze.width + 1.0]
      else [s, t] = [-1.0, per - d]
      cand.push(rectAt(maze, s, t))
    }
    if (arch)
      cand.sort((a, b) => Math.hypot(a[0] - arch[0], a[1] - arch[1]) - Math.hypot(b[0] - arch[0], b[1] - arch[1]))
    const kinds: PropKind[] = ['flag', 'barrels', 'bollard', 'barrels', 'flag', 'bollard']
    const cap = mobile ? 7 : 13
    for (const p of cand) {
      if (props.length >= cap) break
      const kind = kinds[props.length % kinds.length]
      const r = kind === 'barrels' ? 0.75 : 0.3
      if (!free(p, r) || !keepOff(p)) continue
      props.push({at: p, kind, ry: Math.atan2(maze.u[0], maze.u[1]) + props.length * 0.7})
      own.push({kind: 'circle', x: p[0], z: p[1], r, label: MOD_LABEL})
    }
  }
  const flagProp = props.find(p => p.kind === 'flag')
  return {maze, props, posts, perch: flagProp ? flagProp.at : null}
}

// ── 旗杆（与码头陈设同桶，0 额外 DC；杆顶挂灯 = 本项目唯一夜灯）──────────────────

const FLAG_H = 4.35

function drawFlag(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.cyl(WOOD_D, 0.18, 0.13, 0.34, 6, 0, 0, 0)
  p.cyl(WOOD, 0.075, 0.06, FLAG_H, mobile ? 5 : 6, 0, 0, 0)
  // 燕尾黑旗：金边、红燕尾、金线骷髅冠纹
  p.box(0x1b1a1c, 0.88, 0.74, 0.03, 0.48, FLAG_H - 0.64, 0)
  p.box(0xc9922c, 0.9, 0.06, 0.036, 0.48, FLAG_H - 0.28, 0)
  p.box(0xc9922c, 0.9, 0.06, 0.036, 0.48, FLAG_H - 1.0, 0)
  p.box(0xa8241d, 0.48, 0.26, 0.03, 1.08, FLAG_H - 0.46, 0.015, 0, 0.06, -0.05)
  p.box(0xa8241d, 0.42, 0.26, 0.03, 1.04, FLAG_H - 0.82, -0.015, 0, -0.06, 0.05)
  for (const sz of [-0.025, 0.025]) {
    p.box(0xf4d678, 0.34, 0.08, 0.018, 0.5, FLAG_H - 0.56, sz)
    p.box(0xf4d678, 0.06, 0.14, 0.018, 0.38, FLAG_H - 0.47, sz)
    p.box(0xf4d678, 0.06, 0.18, 0.018, 0.5, FLAG_H - 0.45, sz)
    p.box(0xf4d678, 0.06, 0.14, 0.018, 0.62, FLAG_H - 0.47, sz)
    if (!mobile) {
      for (const e of [-1, 1]) p.box(BONE, 0.46, 0.044, 0.018, 0.5, FLAG_H - 0.76, sz, 0, 0, e * 0.52)
    }
  }
  // 杆顶横档（干净平横木给鹦鹉落脚）+ 铁吊杆连通古铜挂灯
  p.box(WOOD_D, 0.58, 0.065, 0.065, 0, FLAG_H, 0)
  p.cyl(0x252220, 0.022, 0.022, 0.24, 5, -0.22, FLAG_H - 0.24, 0)
  p.cyl(0x252220, 0.13, 0.09, 0.08, 6, -0.22, FLAG_H - 0.25, 0)
  lit.at(x, y, z, ry).box(LAMP, 0.16, 0.22, 0.16, -0.22, FLAG_H - 0.37, 0)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 彩蛋：赤羽金刚鹦鹉（旗杆顶；大顶点时偶尔起飞绕船头一圈）───────────────────────

const K_SHIP = rideHeightK('pirateShip')
const PIVY = 17 * K_SHIP
const KEEL = -(PIVY - 1.0)
/** 船头正前方（船身局部，−x 端）。 */
const BOW_TIP: readonly [number, number] = [-13.8, KEEL + 8.6]
const OUT_S = 6.4
const CROSS_S = 1.4
const BACK_S = 4.0
const FLY_S = OUT_S + CROSS_S + BACK_S
const SPOT_TOAST = '杆顶那只鹦鹉跟着船飞了一圈'

/** 乘坐中底栏键位（举手 / 扶杠两套，按当前状态给）。 */
const KEYS_HOLD: readonly ModKey[] = [
  {k: 'F', label: '举手'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]
const KEYS_UP: readonly ModKey[] = [
  {k: 'F', label: '扶杠'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]
/** 开船 / 停船（周期内 s）：= ride-phase 包络锁杠结束 / 摆停。 */
const C_GO = 2
const C_STOP = 39
/** 补拍：满幅后段（周期内 s）还没拍到，自己这头下一个大顶点不论举没举手都拍。 */
const C_LATE_SHOT = 25
/** 吱呀声最短间隔（s）。 */
const CREAK_GAP = 2.6

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planPirateShip(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 遮阳篷立柱（floorAt 贴 1.2 m 平台面）
  for (const p of L.posts) {
    if (!p) continue
    const y = floorAt(p[0], p[1])
    k.cyl(WOOD_D, 0.12, 0.095, 3.8, mobile ? 5 : 6, p[0], y, p[1])
    own.push({kind: 'circle', x: p[0], z: p[1], r: 0.12, label: MOD_LABEL})
  }
  // 旗杆（自带夜灯：移动档 lampVertexCount > 0）
  for (const pr of L.props) {
    const [x, z] = pr.at
    if (pr.kind === 'flag') drawFlag(k, lit, x, floorAt(x, z), z, pr.ry, mobile)
    own.push({kind: 'circle', x, z, r: pr.kind === 'barrels' ? 0.7 : 0.25, label: MOD_LABEL})
  }
  drawUpgradedDock(k, L, mobile)

  // 鹦鹉（顶点并在静态网格末尾，0 额外 DC）
  const perch = L.perch
  const perchY = perch ? floorAt(perch[0], perch[1]) + FLAG_H + 0.03 : 0
  let pv0 = 0
  let pw0 = 0
  let pv1 = 0
  if (perch) {
    pv0 = vcount(sb)
    const pk = k.at(perch[0], perchY, perch[1])
    drawUpgradedParrot(pk, mobile)
    pw0 = vcount(sb)
    drawUpgradedWings(pk)
    pv1 = vcount(sb)
  }

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  // 桌面 2 DC（cutout + night），移动 1 DC（灯串并进 cutout 的夜灯变体）
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (!mobile) add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  else lightLamps(ctx.toon, stat, 'cutout')
  const tris = meshes.reduce(
    (n, m) => n + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3,
    0,
  )

  ctx.extra.push(...own)
  group.userData.exitHook = null
  group.userData.easterEgg = perch ? {x: perch[0], z: perch[1], kind: 'parrot'} : null

  const storage = typeof localStorage === 'undefined' ? null : browserStampStorage()
  const link = createLocalLink(storage)
  const economy = createPirateEconomy(link, storage)
  const audio = createPirateAudio()
  const toasts: ModToast[] = []
  const rider = createPirateRider({ctx, group, mobile})
  const dare = createDare()
  const APEX_N = bigApexCount()
  const ticks: TickState[] = Array.from({length: APEX_N}, () => 'todo')
  const toggleHands = () => {
    if (!isRiding()) return
    rider.setHands(!rider.handsUp)
  }
  const hud = createPirateHud({onToggle: toggleHands})

  const isRiding = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const myStage = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r.stage : 'idle'
  }

  // ── 鹦鹉起飞 ──
  const geo = stat?.geometry ?? null
  const P = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const parrotBase = P && perch && pv1 > pv0 ? (P.array as Float32Array).slice(pv0 * 3, pv1 * 3) : null
  if (P && parrotBase && stat) {
    P.setUsage(THREE.DynamicDrawUsage)
    stat.frustumCulled = false
  }
  const shipY = DECK + PIVY
  let flyT = -1
  let toastDone = false
  let seed = 0x2f6e2b1
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const from = new THREE.Vector3()
  const p1 = new THREE.Vector3()
  const p2 = new THREE.Vector3()
  const home = new THREE.Vector3(perch?.[0] ?? 0, perchY, perch?.[1] ?? 0)
  const cur = new THREE.Vector3()
  const prevP = new THREE.Vector3()
  const arc = (a: THREE.Vector3, b: THREE.Vector3, u: number, h: number, out: THREE.Vector3) => {
    const s = u * u * (3 - 2 * u)
    out.lerpVectors(a, b, s)
    out.y += h * Math.sin(Math.PI * u)
    return out
  }
  const writeParrot = (pos: THREE.Vector3, yaw: number, pitch: number, flap: number) => {
    if (!P || !parrotBase) return
    const a = P.array as Float32Array
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const cp = Math.cos(pitch)
    const sp = Math.sin(pitch)
    for (let i = 0; i < pv1 - pv0; i++) {
      let lx = parrotBase[i * 3] - home.x
      let ly = parrotBase[i * 3 + 1] - home.y
      const lz = parrotBase[i * 3 + 2] - home.z
      if (pv0 + i >= pw0 && Math.abs(flap) > 1e-3) {
        lx *= 2.1
        ly += 0.08 + Math.abs(lx) * flap
      }
      const py2 = ly * cp - lz * sp
      const pz2 = ly * sp + lz * cp
      a[(pv0 + i) * 3] = pos.x + lx * cy + pz2 * sy
      a[(pv0 + i) * 3 + 1] = pos.y + py2
      a[(pv0 + i) * 3 + 2] = pos.z - lx * sy + pz2 * cy
    }
    P.clearUpdateRanges()
    P.addUpdateRange(pv0 * 3, (pv1 - pv0) * 3)
    P.needsUpdate = true
  }
  const takeOff = (ang: number) => {
    const c = Math.cos(ang)
    const s = Math.sin(ang)
    const tx = ang < 0 ? BOW_TIP[0] : -BOW_TIP[0]
    const x = tx * c - BOW_TIP[1] * s
    const y = tx * s + BOW_TIP[1] * c
    from.copy(home)
    p1.set(SHIP_C[0] + x, shipY + y + 1.5, SHIP_C[1] + 5.8)
    p2.set(SHIP_C[0] + x, shipY + y + 2.1, SHIP_C[1] - 5.8)
    flyT = 0
    toastDone = false
  }

  // ── 乘坐状态 ──
  let prevA = 0
  let prevV = 0
  let prevC = -1
  let creakCool = 0
  let lastStage = 'idle'
  let shot = false
  let shots = 0
  let lastApex: ApexEvent | null = null
  let lastSettle: (SettleResult & {readonly summary: DareSummary}) | null = null
  const seatM = new THREE.Matrix4()

  const startRide = () => {
    dare.reset()
    ticks.fill('todo')
    shot = false
    lastApex = null
    rider.setHands(false)
    toasts.push({text: '荡到最高处前把手举起来：按 F 或点左下「扶杠」', prio: 'self'})
  }
  const settle = () => {
    const sum = dare.summary(APEX_N)
    const res = economy.settle(sum)
    lastSettle = {...res, summary: sum}
    const g = GRADES[sum.grade]
    const tail = res.tickets > 0 ? ` · +${res.tickets} 券` : g.tickets > 0 ? ' · 今日奖券已满' : ''
    hud?.finale(g.seal, `举手过顶 ${sum.dared}/${Math.max(APEX_N, sum.apexes)} · 最高 ${sum.peakDeg}°${tail}`)
    audio.playSeal(sum.grade === 'brave' ? 2 : sum.grade === 'half' ? 1 : 0)
    rider.setHands(false)
  }
  /** 自己这头（座位所在端）此刻是不是荡在高处那边。 */
  const mySideHigh = (side: -1 | 1, t: number): boolean => {
    const r = ctx.ride?.()
    if (!r || r.id !== RIDE_ID) return false
    const info = shipSeatPose(r.slot, t, seatM)
    return !!info && info.ref.sx === side
  }
  const fireShot = (t: number, ev: ApexEvent) => {
    const frame = rider.shotFrame(t + 0.05)
    if (!frame) return
    shot = true
    shots++
    rider.holdVisible(0.9)
    hud?.flash()
    requestTicket({
      source: RIDE_ID,
      title: '海盗船',
      line: `${ev.dared ? '双手离杠' : '扶着压杠'} · 荡到 ${Math.round(ev.deg)}°`,
      stamp: '过顶留影',
      open: false,
      frame,
    })
  }

  // ── 验收探针（仅 ?verify）──
  const verify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()
  const debugState = () => ({
    budget: {meshes: meshes.length, tris: Math.round(tris)},
    profile: economy.profile(),
    balance: link.balance(),
    stage: myStage(),
    riding: isRiding(),
    seated: rider.seated,
    first: rider.first,
    handsUp: rider.handsUp,
    apexes: dare.apexes,
    dared: dare.dared,
    total: APEX_N,
    ticks: [...ticks],
    shots,
    lastApex,
    lastSettle,
    perchAt: L.perch ?? null,
  })
  group.userData.pirateState = debugState
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldPirate = {
      state: debugState,
      setHands: (up: boolean) => rider.setHands(!!up),
      triggerParrot: () => takeOff(-1.05),
    }
  }

  const keyPts: XZ[] = [SHIP_C]
  if (L.maze) keyPts.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    busy: () => isRiding(),
    keys: () => (isRiding() ? (rider.handsUp ? KEYS_UP : KEYS_HOLD) : null),
    // 乘坐中：签板（可点）+ 底栏键位已说清，不叠提示带 / 触屏互动键
    hud: () => null,
    interact(): boolean {
      if (!isRiding()) return false
      toggleHands()
      return true
    },
    clearAt: () => rider.clearAt(),
    step(dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keyPts) d = Math.min(d, Math.hypot(px - x, pz - z))
      const stage = myStage()
      const onShip = stage === 'seating' || stage === 'ride' || stage === 'landed' || stage === 'unseating'
      const riding = stage === 'ride'
      group.visible = d < hideM || onShip

      const safeDt = Math.max(1e-3, Math.min(0.1, dt))
      const a = pirateAngle(t)
      const v = (a - prevA) / safeDt
      const c = ((t % PIRATE_CYCLE.cycle) + PIRATE_CYCLE.cycle) % PIRATE_CYCLE.cycle

      // 乘坐生命周期
      if (riding && lastStage !== 'ride') startRide()
      if (!riding && lastStage === 'ride') settle()
      lastStage = stage

      if (riding) {
        const ev = dare.step(safeDt, a, rider.handsUp)
        if (ev) {
          lastApex = ev
          if (ev.n <= ticks.length) ticks[ev.n - 1] = ev.dared ? 'dared' : 'held'
          audio.playWhoosh(ev.dared ? 1 : 0.45)
          if (!shot && mySideHigh(ev.side, t) && (ev.dared || c >= C_LATE_SHOT)) fireShot(t, ev)
        }
      }
      rider.setFloat(onShip ? floatAt(a, v) : 0)
      rider.step(safeDt, t)
      hud?.sync(riding && rider.seated, rider.handsUp, ticks)

      // 声音：开船两记铃、停船一记；过低点吱呀（乘客贴耳，岸上按距离）
      const dShip = onShip ? 0 : Math.hypot(px - SHIP_C[0], pz - SHIP_C[1])
      if (prevC >= 0 && dShip < 60) {
        if (prevC < C_GO && c >= C_GO) audio.playBell(2, dShip)
        else if (prevC < C_STOP && c >= C_STOP) audio.playBell(1, dShip)
      }
      prevC = c
      creakCool = Math.max(0, creakCool - safeDt)
      if (creakCool <= 0 && prevA * a < 0 && Math.abs(v) > 0.55 && dShip < 60) {
        creakCool = CREAK_GAP
        audio.playWoodCreak(Math.min(1, Math.abs(v) / 1.15), dShip)
      }

      // 鹦鹉：大顶点偶尔起飞（视觉彩蛋，不进模拟）
      if (parrotBase && group.visible) {
        if (flyT < 0 && prevV * v < 0 && Math.abs(a) > 0.9) {
          const near = d < 32
          if (rnd() < (near ? 0.35 : 0.15)) takeOff(a)
        }
        if (flyT >= 0) {
          flyT += safeDt
          prevP.copy(cur)
          if (flyT < OUT_S) arc(from, p1, flyT / OUT_S, 6.2, cur)
          else if (flyT < OUT_S + CROSS_S) {
            arc(p1, p2, (flyT - OUT_S) / CROSS_S, 0.9, cur)
            if (!toastDone && !onShip && d < 34) {
              toastDone = true
              toasts.push({text: SPOT_TOAST, prio: 'npc'})
            }
          } else if (flyT < FLY_S) arc(p2, home, (flyT - OUT_S - CROSS_S) / BACK_S, 4.2, cur)
          else {
            flyT = -1
            writeParrot(home, 0, 0, 0)
          }
          if (flyT >= 0) {
            const dx = cur.x - prevP.x
            const dy = cur.y - prevP.y
            const dz = cur.z - prevP.z
            const horiz = Math.hypot(dx, dz)
            const yaw = horiz > 1e-4 ? Math.atan2(dx, dz) : 0
            const pitch = horiz > 1e-4 ? Math.atan2(-dy, horiz) * 0.6 : 0
            writeParrot(cur, yaw, pitch, 0.95 * Math.sin(flyT * 15))
          }
        }
      }
      prevA = a
      prevV = v
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      flyT = -1
      if (parrotBase) writeParrot(home, 0, 0, 0)
      dare.reset()
      ticks.fill('todo')
      lastStage = 'idle'
      prevC = -1
      shot = false
      rider.setHands(false)
      hud?.sync(false, false, ticks)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      rider.dispose()
      audio.dispose()
      hud?.dispose()
      group.clear()
    },
  }
}

export const PIRATE_SHIP_CYCLE_S = PIRATE_CYCLE.cycle

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {
    ...flow,
    unseatPath: shipUnseatPath,
    npcWalk: shipNpcWalk,
    camera: {
      ...flow.camera,
      eyeY: 0.28,
      orbitM: 13.5,
      orbitYaw: shipOrbitYaw,
    },
  },
  mount,
}
export default mod
