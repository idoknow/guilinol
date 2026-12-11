/**
 * 碰碰车选址与场内局部系（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 位置：欧洲区卡丁车围栏北侧草坪（卡丁车排队迷宫西南），轴对齐；东墙两个口朝园路：北口进、南口出。
 * 选址按运行时碰撞表扫（迷宫 / 围合 / 路边陈设），见 PLAN.md。
 *
 * 局部系 = 园区 xz 平移到场心（不转）：lx = x − c.x，lz = z − c.z；车头朝向 h：前方 (sin h, cos h)。
 */
import type { MldObstacle } from '../../../contract.ts'

type XZ = readonly [number, number]

export const BUMP_SITE = {
  name: '碰碰车',
  /** 场心（园区 xz）。 */
  c: [-13.5, -15] as XZ,
  /** 车场（橡胶护栏内沿）半宽 / 半深。 */
  hw: 6.4,
  hd: 5,
  /** 护栏厚 / 护栏外矮墙外沿（局部）。 */
  rail: 0.22,
  outW: 6.85,
  outD: 5.45,
  /** 东墙两个口（局部 z 区间）：北口进、南口出。 */
  entry: [-3.15, -1.55] as XZ,
  exit: [2.35, 3.95] as XZ,
  /** 车位：沿北墙一排，车头朝南（+z，h = 0）。 */
  slotZ: -4.15,
  slotX0: 5.635,
  slotDx: 1.61,
  slots: 8,
  /** 车位前通道（局部 z）= 入口中线。 */
  laneZ: -2.35,
  /** 售票亭（局部中心 / 半宽 / 半深）。 */
  kiosk: { x: 7.55, z: 0.4, hw: 0.55, hd: 0.75 },
  /** 入口外这么远（米）内可上车。 */
  joinR: 2.4,
} as const

/** 场景件显示半径（米；移动档收近守预算）。 */
export const BUMP_SHOW_M = { desktop: 70, mobile: 40 } as const

const S = BUMP_SITE
const mid = (r: XZ) => (r[0] + r[1]) / 2

/** 入口外 / 入口内 / 出口前拐点 / 出口内 / 出口外 / 出口外远点（放回游客）/ 游客进场集合点（局部）。 */
export const WAY = {
  entryOut: [S.outW + 1.1, S.laneZ] as XZ,
  entryIn: [S.hw - 0.7, S.laneZ] as XZ,
  exitTurn: [S.hw - 2.2, mid(S.exit)] as XZ,
  exitIn: [S.hw - 0.7, mid(S.exit)] as XZ,
  exitOut: [S.outW + 1.1, mid(S.exit)] as XZ,
  exitFar: [S.outW + 5.05, mid(S.exit)] as XZ,
  meet: [S.outW + 4.55, -1.6] as XZ,
} as const

export const toWorld = (lx: number, lz: number): [number, number] => [S.c[0] + lx, S.c[1] + lz]
export const toLocal = (x: number, z: number): [number, number] => [x - S.c[0], z - S.c[1]]

/** 第 i 个车位（局部）：车心与车头朝向。 */
export function slotAt(i: number): { readonly x: number; readonly z: number; readonly h: number } {
  return { x: S.slotX0 - S.slotDx * i, z: S.slotZ, h: 0 }
}

/** 车位前通道点（局部）。 */
export const laneAt = (i: number): XZ => [slotAt(i).x, S.laneZ]

/** 走进场坐上第 i 辆车的航点（局部）；npc = 从集合点出发。 */
export function walkIn(i: number, npc: boolean): XZ[] {
  const s = slotAt(i)
  return [...(npc ? [WAY.meet] : []), WAY.entryOut, WAY.entryIn, laneAt(i), [s.x, s.z]]
}

/** 从第 i 个车位下车走出场的航点（局部）；npc 多走一段到放回点。 */
export function walkOut(i: number, npc: boolean): XZ[] {
  return [laneAt(i), WAY.exitTurn, WAY.exitIn, WAY.exitOut, ...(npc ? [WAY.exitFar] : [])]
}

/** 入口匾两根立柱（局部 x / 中线 z / 半距）。 */
export const ARCH = { x: S.outW + 0.32, z: mid(S.entry), half: (S.entry[1] - S.entry[0]) / 2 + 0.32, r: 0.14 } as const

/** 站在入口外可上车（园区 xz）。 */
export function nearEntry(x: number, z: number): boolean {
  const [lx, lz] = toLocal(x, z)
  return lx >= S.outW + 0.1 && Math.hypot(lx - WAY.entryOut[0], lz - WAY.entryOut[1]) <= S.joinR
}

/** 在场内（护栏内沿以里，园区 xz）。 */
export function insideFloor(x: number, z: number, pad = 0): boolean {
  const [lx, lz] = toLocal(x, z)
  return Math.abs(lx) <= S.hw - pad && Math.abs(lz) <= S.hd - pad
}

const box = (lx: number, lz: number, hw: number, hd: number, label: string): MldObstacle => {
  const [x, z] = toWorld(lx, lz)
  return { kind: 'box', x, z, hw, hd, rot: 0, label }
}

/** 围墙（护栏 + 矮墙，东墙留两个口）、售票亭、入口匾立柱：常驻碰撞。 */
export function wallObstacles(): MldObstacle[] {
  const t = (S.outW - S.hw) / 2
  const wx = S.hw + t
  const wz = S.hd + t
  const seg = (z0: number, z1: number) => box(wx, (z0 + z1) / 2, t, (z1 - z0) / 2, 'bumper-wall')
  const k = S.kiosk
  return [
    box(0, -wz, S.outW, t, 'bumper-wall'),
    box(0, wz, S.outW, t, 'bumper-wall'),
    box(-wx, 0, t, S.outD, 'bumper-wall'),
    seg(-S.outD, S.entry[0]),
    seg(S.entry[1], S.exit[0]),
    seg(S.exit[1], S.outD),
    box(k.x, k.z, k.hw, k.hd, 'bumper-kiosk'),
    ...[-1, 1].map((s): MldObstacle => {
      const [x, z] = toWorld(ARCH.x, ARCH.z + s * ARCH.half)
      return { kind: 'circle', x, z, r: ARCH.r, label: 'bumper-arch' }
    }),
  ]
}

/** 两道闸（关着 = 进碰撞表；本机玩家走进 / 走出时撤掉）。 */
export function gateObstacles(): { readonly entry: MldObstacle; readonly exit: MldObstacle } {
  const t = (S.outW - S.hw) / 2
  const wx = S.hw + t
  return {
    entry: box(wx, mid(S.entry), t, (S.entry[1] - S.entry[0]) / 2, 'bumper-gate-in'),
    exit: box(wx, mid(S.exit), t, (S.exit[1] - S.exit[0]) / 2, 'bumper-gate-out'),
  }
}

/** 占地（围墙外沿 + 东侧门头 / 售票亭 / 入口站人区），给选址与运行时撞车检查用（局部 x0, x1, z0, z1）。 */
export const FOOTPRINT = { x0: -S.outW, x1: S.outW + 1.55, z0: -S.outD, z1: S.outD } as const
