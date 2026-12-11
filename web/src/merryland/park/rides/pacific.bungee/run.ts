/**
 * 蹦极跳玩家自己那一趟的过场编排（L0 纯逻辑，零 THREE / DOM，Node 可单测）。
 *
 * 玩家走到上客闸起，塔上的升降笼与回收艇改按这一趟走，不再跟演示 30 s 周期：
 *   闸前 / 上座点：笼从当前位置以正常速度降到塔底开门（降到底才可进笼）；
 *   ride 开场：笼载人沿 64° 导轨爬升 LIFT_S → 出笼沿跳台走到台口 DECK_S → 交给玩法（ledge…skiff）；
 *   起跳后：空笼回落到底；回收艇先让开落点（standby），回弹后半段开到吊点下接人，skiff 段载人靠码头；
 *   下艇后：笼停底、艇停码头，等演示周期走到同一姿态（c ∈ [21.5, 22.5)：笼在底、艇在码头、演示跳客不在场）再交还。
 * 全程位移有速度上限，不瞬移；hideDemo 期间片区不画演示跳客与演示主绳（玩家自己的绳由 scene.ts 画）。
 */
import { cageDemoK } from './constants.ts'

/** 笼载人爬升秒数。 */
export const LIFT_S = 8
/** 出笼走到台口秒数。 */
export const DECK_S = 2.4
export const INTRO_S = LIFT_S + DECK_S
/** 空笼升降速度（k / s，满程 8 s）。 */
export const CAGE_K_PER_S = 1 / 8
/** 回收艇航速（m/s）。 */
export const BOAT_MPS = 3.2
/** 回弹进行到这一秒起艇开去吊点下接人。 */
export const BOAT_CALL_S = 3.2
/** landed 段：下艇上码头 + 走到岸端的秒数；之后自动离座。 */
export const LAND_S = 3.6
export const UNSEAT_AFTER_S = LAND_S + 0.2

const WRAP = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a))
const sm = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

/** 演示回收艇（同 lands/pacific/boats.ts rescueAt）：u 0 = 吊点下、1 = 码头；out = 去码头方向。 */
export function boatDemoU(t: number): { u: number; out: boolean } {
  const c = ((t % 30) + 30) % 30
  if (c >= 16.5 && c < 21.5) return { u: sm((c - 16.5) / 5), out: true }
  if (c >= 21.5 && c < 23) return { u: 1, out: true }
  if (c >= 23 && c < 29) return { u: 1 - sm((c - 23) / 6), out: false }
  return { u: 0, out: true }
}

/** 演示周期此刻能无缝交还（笼在底、艇在码头、演示跳客不在场）。 */
export const demoHandoff = (t: number): boolean => {
  const c = ((t % 30) + 30) % 30
  return c >= 21.6 && c < 22.4
}

export interface RunInput {
  /** 玩家在蹦极流程里的阶段（不在 = 'idle'）。 */
  readonly stage: string
  /** 玩法幕（session 没开 = null）。 */
  readonly phase: 'ledge' | 'dive' | 'kiss' | 'rebound' | 'skiff' | null
  /** skiff 段载艇进度 0..1（未开船 = 0）。 */
  readonly skiffU: number
  /** 玩法已跑完（done）。 */
  readonly done: boolean
}

export interface RunGeo {
  /** 吊点正下方（艇接人点）、码头停泊点、让开落点的候位（世界 xz）。 */
  readonly wait: readonly [number, number]
  readonly dock: readonly [number, number]
  readonly standby: readonly [number, number]
}

export interface BungeeRun {
  /** 升降笼 k（0 底 / 1 顶）；NaN = 跟演示周期。 */
  readonly cageK: number
  /** 回收艇（世界 xz + yaw，yaw = atan2(dx, dz) 船头朝向）；boatX NaN = 跟演示周期。 */
  readonly boatX: number
  readonly boatZ: number
  readonly boatYaw: number
  /** 片区别画演示跳客 / 演示主绳。 */
  readonly hideDemo: boolean
  /** ride 段开场已过秒数（不在 ride = 0）。 */
  readonly introT: number
  /** 开场（爬升 + 走台口）走完，可以开玩法。 */
  readonly introDone: boolean
  /** 笼已在塔底开门（上座点可进笼）。 */
  readonly cageReady: boolean
  /** landed 段已过秒数。 */
  readonly landT: number
  /** 这一趟玩家的设施时钟：true = 在动、false = 停稳；不归它管 = null。 */
  moving(stage: string): boolean | null
  step(dt: number, t: number, inp: RunInput): void
  reset(): void
}

export function createBungeeRun(geo: RunGeo): BungeeRun {
  let cageK = NaN
  let liftFrom = 0
  let boatX = NaN
  let boatZ = NaN
  let boatYaw = 0
  let hideDemo = false
  let introT = 0
  let landT = 0
  let rode = false
  let lastStage = 'idle'
  let lastPhase: RunInput['phase'] = null
  let phaseT = 0
  let skiffFrom: [number, number] | null = null
  let done = false

  const yawOut = Math.atan2(geo.dock[0] - geo.wait[0], geo.dock[1] - geo.wait[1])

  const cageToward = (goal: number, dt: number): void => {
    const step = CAGE_K_PER_S * dt
    cageK = Math.abs(goal - cageK) <= step ? goal : cageK + Math.sign(goal - cageK) * step
  }

  const boatToward = (tx: number, tz: number, dt: number): boolean => {
    const dx = tx - boatX
    const dz = tz - boatZ
    const d = Math.hypot(dx, dz)
    if (d < 1e-3) return true
    const s = Math.min(d, BOAT_MPS * dt)
    // 起停各 1.2 m 线性缓速，免得急停急起
    const v = d < 1.2 ? Math.max(0.25, d / 1.2) : 1
    boatX += (dx / d) * s * v
    boatZ += (dz / d) * s * v
    boatYaw += WRAP(Math.atan2(dx, dz) - boatYaw) * Math.min(1, dt * 2.5)
    return d - s * v < 1e-3
  }

  const takeBoat = (t: number): void => {
    if (boatX === boatX) return
    const d = boatDemoU(t)
    boatX = geo.wait[0] + (geo.dock[0] - geo.wait[0]) * d.u
    boatZ = geo.wait[1] + (geo.dock[1] - geo.wait[1]) * d.u
    boatYaw = d.out ? yawOut : yawOut + Math.PI
  }

  const run: BungeeRun = {
    get cageK() {
      return cageK
    },
    get boatX() {
      return boatX
    },
    get boatZ() {
      return boatZ
    },
    get boatYaw() {
      return boatYaw
    },
    get hideDemo() {
      return hideDemo
    },
    get introT() {
      return introT
    },
    get introDone() {
      return introT >= INTRO_S
    },
    get cageReady() {
      return cageK === cageK && cageK <= 1e-3
    },
    get landT() {
      return landT
    },
    moving(stage) {
      if (stage === 'gate' || stage === 'load') return !run.cageReady
      if (stage === 'seating') return true
      if (stage === 'ride') return !done
      if (stage === 'landed') return false
      return null
    },
    step(dt, t, inp) {
      const st = inp.stage
      const active = st === 'gate' || st === 'load' || st === 'seating' || st === 'ride' || st === 'landed'
      if (active && cageK !== cageK) cageK = cageDemoK(t)
      if (st === 'seating' || st === 'ride') {
        takeBoat(t)
        hideDemo = true
        rode = true
      }
      if (inp.phase !== lastPhase) {
        lastPhase = inp.phase
        phaseT = 0
        if (inp.phase !== 'skiff') skiffFrom = null
      } else phaseT += dt
      if (st === 'ride' && lastStage !== 'ride') {
        introT = 0
        liftFrom = cageK === cageK ? cageK : 0
        done = false
      }
      if (st === 'landed' && lastStage !== 'landed') landT = 0
      lastStage = st
      if (inp.done) done = true

      // ── 升降笼 ──
      if (cageK === cageK) {
        if (st === 'ride' && introT < LIFT_S) {
          introT = Math.min(INTRO_S, introT + dt)
          cageK = liftFrom + (1 - liftFrom) * sm(introT / LIFT_S)
        } else if (st === 'ride' && (inp.phase === null || inp.phase === 'ledge')) {
          if (introT < INTRO_S) introT = Math.min(INTRO_S, introT + dt)
          cageK = 1
        } else cageToward(0, dt)
      }

      // ── 回收艇 ──
      if (boatX === boatX) {
        if (st === 'ride' && inp.phase === 'skiff' && inp.skiffU > 0) {
          if (!skiffFrom) skiffFrom = [boatX, boatZ]
          const u = Math.min(1, inp.skiffU)
          boatX = skiffFrom[0] + (geo.dock[0] - skiffFrom[0]) * u
          boatZ = skiffFrom[1] + (geo.dock[1] - skiffFrom[1]) * u
          boatYaw += WRAP(yawOut - boatYaw) * Math.min(1, dt * 3)
        } else if (st === 'ride' && (inp.phase === 'skiff' || (inp.phase === 'rebound' && phaseT >= BOAT_CALL_S))) {
          boatToward(geo.wait[0], geo.wait[1], dt)
        } else if (st === 'ride' && !done && inp.phase !== 'skiff') {
          boatToward(geo.standby[0], geo.standby[1], dt)
        } else {
          boatToward(geo.dock[0], geo.dock[1], dt)
        }
      }

      if (st === 'landed') landT += dt

      // ── 交还演示周期 ──
      if (!active) {
        const cageHome = cageK !== cageK || cageK <= 1e-3
        const boatHome = boatX !== boatX || Math.hypot(boatX - geo.dock[0], boatZ - geo.dock[1]) < 0.05
        if (rode) {
          if (cageHome && boatHome && demoHandoff(t)) run.reset()
        } else if (cageK === cageK && cageHome && cageDemoK(t) <= 1e-3) cageK = NaN
      }
    },
    reset() {
      cageK = NaN
      boatX = NaN
      boatZ = NaN
      hideDemo = false
      introT = 0
      landT = 0
      rode = false
      lastStage = 'idle'
      lastPhase = null
      phaseT = 0
      skiffFrom = null
      done = false
    },
  }
  return run
}
