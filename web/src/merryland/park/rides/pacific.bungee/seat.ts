/**
 * 蹦极跳（pacific.bungee）座位与分座常量：capacity 2，同一班次两人并排。
 *
 * `createBungeeSeat()` 给第一视角眼位与视线：玩家按 run.ts 编排的这一趟（进笼 → 笼爬升 → 走台口 → 玩法五幕 →
 * 落艇靠码头 → 下艇走到岸端），NPC 与未挂编排时走演示 30 s 轨迹。绝不返回 false。
 * 坐标口径：园区 root 局部系（groundHeight / WATER_Y 同系），塔局部 → 世界走 constants.towerToWorld。
 */
import * as THREE from 'three'
import {BUNGEE_CYCLE, BUNGEE_JUMP, BUNGEE_UNHOOK, bungeeDepth} from '../../life/ride-phase.ts'
import type {SeatFn} from '../../life/seats.ts'
import {groundHeight, WATER_Y} from '../../terrain.ts'
import {BG_CAGE_H, BG_RY, BOAT_EYE_M, BOAT_SEAT, BUNGEE_PIER, cageDemoK, cageLocal, computeTowerGeom, dropAnchorWorld, TOWER_FX, TOWER_FZ, towerToWorld} from './constants.ts'
import type {BungeeState} from './gameplay.ts'
import {DECK_S, LAND_S, LIFT_S, type BungeeRun} from './run.ts'
import flow from './flow.ts'

export const BUNGEE_ID = 'pacific.bungee'
/** 同批可坐人数（= spec capacity）。 */
export const BUNGEE_CAPACITY = 2
/** 两座中心离笼中线的横向距离（米，塔局部 x）。 */
export const BUNGEE_SLOT_DX = 0.34
/** 下客码头（与 flow.unload 同源）；座位回调落站时缓降到这里。 */
export const BUNGEE_UNLOAD: readonly [number, number] = flow.unload ?? [100.4, 58.3]
/** 落站缓降时长（秒）。 */
export const BUNGEE_LAND_S = 2.6

/** 槽位 → 塔局部横向偏移：0 左、1 右、之后按 capacity 取模（同批第三人仍落在 0 号座）。 */
export function bungeeSlotDx(slot: number): number {
  const i = Number.isFinite(slot) ? Math.max(0, Math.floor(slot)) : 0
  return (i % BUNGEE_CAPACITY === 0 ? -1 : 1) * BUNGEE_SLOT_DX
}

/** 落站缓降进度 0→1（s 秒，smoothstep，供座位回调与单测）。 */
export function bungeeLandBlend(s: number): number {
  const u = Math.min(1, Math.max(0, s / BUNGEE_LAND_S))
  return u * u * (3 - 2 * u)
}

// ── 玩法实时位姿（宿主逐固定步写入，座位回调只读） ──────────────────────

export interface BungeeLivePose {
  active: boolean
  state: BungeeState | null
  baseY: number
  /** 玩家这一趟的过场编排（index.ts 挂；座位按它进笼 / 爬升 / 落艇，片区按它对位升降笼与回收艇）。 */
  run: BungeeRun | null
}

export const bungeeLive: BungeeLivePose = {active: false, state: null, baseY: 0, run: null}

/** 升降笼此刻的笼位 k（0 底 / 1 顶）：玩家这一趟接管时按编排，否则按演示 30 s 周期（片区 cageT 读它）。 */
export function bungeeCageK(t: number): number {
  const r = bungeeLive.run
  return r && r.cageK === r.cageK ? r.cageK : cageDemoK(t)
}

const COS_RY = Math.cos(BG_RY)
const SIN_RY = Math.sin(BG_RY)
/** 塔局部水平向量 → 世界水平向量（与 towerToWorld 同式）。 */
const rotXZ = (x: number, z: number): readonly [number, number] => [x * COS_RY + z * SIN_RY, -x * SIN_RY + z * COS_RY]
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const smooth = (x: number): number => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}
/** 站姿眼高（m）。 */
const EYE_M = 1.6

/** 段切换时从上一帧眼位缓过去的秒数（0 = 本就连续）。 */
const SEG_BLEND: Readonly<Record<string, number>> = {lift: 0.25, deck: 0, ledge: 0.3, dive: 0.35, kiss: 0, rebound: 0, skiff: 0.4, land: 0}

/**
 * 第一视角座位（玩家）：一趟全程连续眼位 + 视线，不瞬移。
 * - seating：从上座点走进塔底升降笼，转身面朝湖；
 * - ride 开场：笼沿 64° 导轨爬升（看湖面与峰林慢慢展开）→ 出笼沿跳台走到台口；
 * - ledge / dive / kiss / rebound：玩法五幕（近水抬眼，不再满屏贴靶）；
 * - skiff：放绳落进回收艇，随艇靠码头；
 * - landed：下艇上码头，走到岸端下客点（之后框架接出口通道）。
 * NPC（ctx.npc）不读玩家这一趟，走演示 30 s 轨迹。
 */
export function createBungeeSeat(): SeatFn {
  let cachedBase = 0
  let lastT = 0
  let upFactor = 0
  let prevDepth = 0
  const lastEye = new Map<number, THREE.Vector3>()
  const lastFwd = new Map<number, THREE.Vector3>()
  const lastSeg = new Map<number, string>()
  const segAt = new Map<number, number>()
  const segFrom = new Map<number, THREE.Vector3>()
  const segFwd = new Map<number, THREE.Vector3>()
  const aim = new THREE.Vector3()
  const boatEye = new THREE.Vector3()

  const fwdLocal = (x: number, y: number, z: number, out: THREE.Vector3): void => {
    const [fx, fz] = rotXZ(x, z)
    out.set(fx, y, fz)
  }

  return (t, seat, fwd, ctx) => {
    const stage = ctx?.stage ?? 'ride'
    const slot = Math.max(0, Math.floor(ctx?.slot ?? 0))
    const npc = ctx?.npc === true
    const dx = bungeeSlotDx(slot)
    const side = dx > 0 ? 1 : -1
    if (cachedBase === 0) cachedBase = groundHeight(TOWER_FX, TOWER_FZ)
    const baseY = bungeeLive.baseY !== 0 ? bungeeLive.baseY : cachedBase
    const g = computeTowerGeom(baseY)
    const anchor = dropAnchorWorld(baseY).anchor
    const [ux, uz] = BUNGEE_UNLOAD
    const pierY = groundHeight(ux, uz)
    const dt = clamp(t - lastT, 0, 0.1)
    lastT = t
    const run = npc ? null : bungeeLive.run
    const s = !npc && bungeeLive.active ? bungeeLive.state : null
    let seg = ''
    let sit = false

    /** 笼内站位眼位（k 同 cageLocal，dz = 离笼心朝湖的前后位）。 */
    const cageEye = (k: number, dz: number): void => {
      const [cx, cy, cz] = cageLocal(k)
      seat.set(...towerToWorld(baseY, cx + dx, cy - BG_CAGE_H / 2 + 0.06 + EYE_M, cz + dz))
    }
    /** 回收艇座位眼位（艇心 + 艇局部座位偏移）。 */
    const boatSeat = (out: THREE.Vector3): boolean => {
      if (!run || !(run.boatX === run.boatX)) return false
      const c = Math.cos(run.boatYaw)
      const sn = Math.sin(run.boatYaw)
      const [bx, by, bz] = BOAT_SEAT
      const lx = bx * -side
      out.set(run.boatX + lx * c + bz * sn, WATER_Y + 0.02 + by + BOAT_EYE_M, run.boatZ - lx * sn + bz * c)
      return true
    }

    if (run && stage === 'seating') {
      seg = 'seat'
      cageEye(Number.isFinite(run.cageK) ? run.cageK : 0, 0.12)
      fwdLocal(0, -0.12, 1, fwd)
    } else if (run && stage === 'landed') {
      seg = 'land'
      // 下艇：0–0.9 s 跨上码头端（带 0.25 m 抬腿弧），之后沿码头走到岸端下客点
      const lt = run.landT
      const endX = BUNGEE_PIER.x0 + BUNGEE_PIER.len - 0.4
      const deckEye = BUNGEE_PIER.deckY + EYE_M
      const zz = uz + side * 0.35
      if (!boatSeat(boatEye)) boatEye.set(endX + 1.2, deckEye, zz)
      if (lt < 0.9) {
        const u = smooth(lt / 0.9)
        seat.set(boatEye.x + (endX - boatEye.x) * u, boatEye.y + (deckEye - boatEye.y) * u + Math.sin(u * Math.PI) * 0.25, boatEye.z + (zz - boatEye.z) * u)
      } else {
        const u = smooth((lt - 0.9) / (LAND_S - 0.9))
        const shoreEye = Math.max(pierY, BUNGEE_PIER.deckY) + EYE_M
        seat.set(endX + (ux - endX) * u, deckEye + (shoreEye - deckEye) * u, zz)
      }
      fwd.set(-1, -0.12, -0.05)
    } else if (run && stage === 'ride' && !s) {
      // 开场：笼爬升 → 出笼走台口
      const it = run.introT
      if (it < LIFT_S) {
        seg = 'lift'
        const k = Number.isFinite(run.cageK) ? run.cageK : 0
        cageEye(k, 0.12)
        fwdLocal(0, -0.1 - 0.32 * k, 1, fwd)
      } else {
        seg = 'deck'
        const u = smooth((it - LIFT_S) / DECK_S)
        const [, cy, cz] = cageLocal(1)
        const y0 = cy - BG_CAGE_H / 2 + 0.06 + EYE_M
        const y1 = g.deckY + 1.62
        seat.set(...towerToWorld(baseY, dx, y0 + (y1 - y0) * u, cz + 0.12 + (g.hangZ - 0.35 - cz - 0.12) * u))
        fwdLocal(0, -0.42 - 0.12 * u, 1, fwd)
      }
    } else if (s) {
      seg = s.phase
      if (s.phase === 'ledge') {
        seat.set(...towerToWorld(baseY, dx, g.deckY + 1.62, g.hangZ - 0.35 + s.pulsePos * 0.16))
        fwdLocal(0, -0.54, 0.84, fwd)
      } else if (s.phase === 'skiff') {
        sit = true
        const onBoat = boatSeat(boatEye)
        if (s.skiffU > 0 && onBoat) {
          // 随艇靠码头：前 60% 回望塔顶，之后转向码头
          seat.copy(boatEye)
          const top = towerToWorld(baseY, 0, g.ty + 6, g.tz)
          aim.set(top[0] - seat.x, top[1] - seat.y, top[2] - seat.z).normalize()
          const w = smooth((s.skiffU - 0.6) / 0.4)
          fwd.set(aim.x + (-1 - aim.x) * w, aim.y + (-0.1 - aim.y) * w, aim.z + (-0.05 - aim.z) * w)
        } else {
          // 放绳：沿绳落进吊点下的艇座（离艇 3 m 内水平对齐艇座）
          const [ox, oz] = rotXZ(s.latX + dx, s.latZ)
          const y = anchor[1] - s.depthM
          const floor = onBoat ? boatEye.y : WATER_Y + 1.4
          const k = onBoat ? smooth(1 - (y - floor) / 3) : 0
          const hx = anchor[0] + ox
          const hz = anchor[2] + oz
          seat.set(hx + ((onBoat ? boatEye.x : hx) - hx) * k, Math.max(floor, y), hz + ((onBoat ? boatEye.z : hz) - hz) * k)
          fwd.set(0.2, -0.75, 0.1)
          if (onBoat) aim.set(boatEye.x - seat.x, -1.2, boatEye.z - seat.z)
          if (onBoat && aim.lengthSq() > 1e-6) fwd.copy(aim)
        }
      } else {
        // dive / kiss / rebound：挂点正下方，水平操控按 BG_RY 旋到世界
        sit = true
        const [ox, oz] = rotXZ(s.latX + dx, s.latZ)
        seat.set(anchor[0] + ox, Math.max(WATER_Y + 0.55, anchor[1] - s.depthM), anchor[2] + oz)
        if (s.phase === 'rebound') {
          const vUp = dt > 1e-4 ? (prevDepth - s.depthM) / dt : 0
          upFactor += (clamp(0.5 + vUp / 14, 0, 1) - upFactor) * Math.min(1, dt * 4)
          fwdLocal(0, 0.22 * upFactor - 0.35 * (1 - upFactor), 0.9, fwd)
        } else {
          // 离水 6 m 内视线从俯视靶环抬到斜看水面（贴水不满屏糊靶）
          const near = 1 - smooth((seat.y - WATER_Y - 0.6) / 6)
          fwdLocal(clamp(s.rollAngle * 0.3, -0.3, 0.3), -0.92 + 0.58 * near, 0.38 + 0.6 * near, fwd)
        }
        prevDepth = s.depthM
      }
    } else if (stage === 'landed') {
      // NPC / 未挂编排：演示轨迹末端在码头，直接站码头下客点
      seat.set(ux, pierY + EYE_M, uz + side * 0.35)
      fwd.set(-1, -0.08, -0.18)
    } else {
      demoPose(t, baseY, g, anchor, dx, side, ux, uz, pierY, seat, fwd, aim)
    }

    // 段切换：从上一帧眼位平滑接过去（消除瞬移）
    if (!npc && seg) {
      if (seg !== lastSeg.get(slot)) {
        const eye = lastEye.get(slot)
        const dur = SEG_BLEND[seg] ?? 0
        if (eye && dur > 0) {
          segFrom.set(slot, eye.clone())
          const ff = lastFwd.get(slot)
          if (ff) segFwd.set(slot, ff.clone())
          segAt.set(slot, t)
        } else segAt.delete(slot)
        lastSeg.set(slot, seg)
      }
      const at = segAt.get(slot)
      const dur = SEG_BLEND[seg] ?? 0
      if (at !== undefined && dur > 0 && t - at < dur) {
        const from = segFrom.get(slot)
        const w = smooth((t - at) / dur)
        if (from) seat.set(from.x + (seat.x - from.x) * w, from.y + (seat.y - from.y) * w, from.z + (seat.z - from.z) * w)
        const ff = segFwd.get(slot)
        if (ff) fwd.set(ff.x + (fwd.x - ff.x) * w, ff.y + (fwd.y - ff.y) * w, ff.z + (fwd.z - ff.z) * w)
      }
      let eye = lastEye.get(slot)
      if (!eye) {
        eye = new THREE.Vector3()
        lastEye.set(slot, eye)
      }
      eye.copy(seat)
      let fv = lastFwd.get(slot)
      if (!fv) {
        fv = new THREE.Vector3()
        lastFwd.set(slot, fv)
      }
      fv.copy(fwd)
    }
    if (ctx) ctx.pose = sit ? 'sit' : 'stand'
    return true
  }
}

/** 演示 30 s 轨迹（NPC / 未挂编排）：台口 → 倒挂 → 回收艇 → 笼内回塔，段间平滑衔接，全程连续。 */
function demoPose(
  t: number,
  baseY: number,
  g: ReturnType<typeof computeTowerGeom>,
  anchor: readonly [number, number, number],
  dx: number,
  side: number,
  ux: number,
  uz: number,
  pierY: number,
  seat: THREE.Vector3,
  fwd: THREE.Vector3,
  aim: THREE.Vector3,
): void {
  const c = ((t % BUNGEE_CYCLE) + BUNGEE_CYCLE) % BUNGEE_CYCLE
  if (c < BUNGEE_JUMP) {
    seat.set(...towerToWorld(baseY, dx, g.deckY + 1.62, g.hangZ - 0.5))
    const [fx, fz] = rotXZ(0, 0.9)
    fwd.set(fx, -0.42, fz)
  } else if (c < BUNGEE_UNHOOK) {
    const boat = anchor[1] - (WATER_Y + 0.35) - 2.2
    const d = bungeeDepth(t, boat)
    const [ox, oz] = rotXZ(dx, 0)
    seat.set(anchor[0] + ox, Math.max(WATER_Y + 0.25, anchor[1] - d), anchor[2] + oz)
    const [fx, fz] = rotXZ(0, 0.3)
    fwd.set(fx, -0.92, fz)
  } else if (c < 22.5) {
    const u = smooth((c - BUNGEE_UNHOOK) / (22.5 - BUNGEE_UNHOOK))
    const sx = anchor[0]
    const sz = anchor[2]
    const ex = ux
    const ez = uz + side * 0.35
    const ddx = ex - sx
    const ddz = ez - sz
    const len = Math.hypot(ddx, ddz) || 1
    const bow = Math.sin(u * Math.PI) * 1.4
    seat.set(
      sx + ddx * u - (ddz / len) * bow,
      WATER_Y + 1.68 + (pierY + 1.65 - WATER_Y - 1.68) * u + 0.06 * Math.sin(t * 2.4) * (1 - u),
      sz + ddz * u + (ddx / len) * bow,
    )
    const top = towerToWorld(baseY, 0, g.ty + 6, g.tz)
    aim.set(top[0] - seat.x, top[1] - seat.y, top[2] - seat.z).normalize()
    const w = smooth((u - 0.7) / 0.3)
    fwd.set(aim.x + (-1 - aim.x) * w, aim.y + (-0.05 - aim.y) * w, aim.z + (-0.18 - aim.z) * w)
  } else {
    const u = smooth((c - 22.5) / 7.5)
    seat.set(...towerToWorld(baseY, dx, 1.7 + (g.deckY + 1.62 - 1.7) * u, 2.2 + (g.hangZ - 0.5 - 2.2) * u))
    const [fx, fz] = rotXZ(0, 1)
    fwd.set(fx, -0.08, fz)
  }
  // 段间衔接：起跳 0.35 s / 解钩 0.6 s / 码头回塔 2.5 s 平滑过渡
  if (c >= BUNGEE_JUMP && c < BUNGEE_JUMP + 0.35) {
    const w = smooth((c - BUNGEE_JUMP) / 0.35)
    const [ex, ey, ez] = towerToWorld(baseY, dx, g.deckY + 1.62, g.hangZ - 0.5)
    seat.set(ex + (seat.x - ex) * w, ey + (seat.y - ey) * w, ez + (seat.z - ez) * w)
    const [fx, fz] = rotXZ(0, 0.9)
    fwd.set(fx + (fwd.x - fx) * w, -0.42 + (fwd.y + 0.42) * w, fz + (fwd.z - fz) * w)
  } else if (c >= BUNGEE_UNHOOK && c < BUNGEE_UNHOOK + 0.6) {
    const w = smooth((c - BUNGEE_UNHOOK) / 0.6)
    const boat = anchor[1] - (WATER_Y + 0.35) - 2.2
    const [ox, oz] = rotXZ(dx, 0)
    const ex = anchor[0] + ox
    const ey = Math.max(WATER_Y + 0.25, anchor[1] - boat)
    const ez = anchor[2] + oz
    seat.set(ex + (seat.x - ex) * w, ey + (seat.y - ey) * w, ez + (seat.z - ez) * w)
    const [fx, fz] = rotXZ(0, 0.3)
    fwd.set(fx + (fwd.x - fx) * w, -0.92 + (fwd.y + 0.92) * w, fz + (fwd.z - fz) * w)
  } else if (c >= 22.5 && c < 25) {
    const w = smooth((c - 22.5) / 2.5)
    const ex = ux
    const ey = pierY + 1.65
    const ez = uz + side * 0.35
    seat.set(ex + (seat.x - ex) * w, ey + (seat.y - ey) * w, ez + (seat.z - ez) * w)
    fwd.set(-1 + (fwd.x + 1) * w, -0.05 + (fwd.y + 0.05) * w, -0.18 + (fwd.z + 0.18) * w)
  }
}

/** 环绕相机首选偏航：四分之三侧景，避开塔背桁架遮挡。 */
export function bungeeOrbitYaw(_slot: number, _t: number): number | null {
  return BG_RY + Math.PI * 0.72
}
