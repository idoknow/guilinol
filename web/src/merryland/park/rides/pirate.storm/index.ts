/**
 * 惊涛骇浪 `pirate.storm`（海盗湾）项目插件（12-10 重做）。
 *
 * 照真设备做：六臂浪卷座舱的「海浪」转盘（本体画在 lands/pirate/rides.ts，形状 ./body.ts、姿态 ./rig.ts、时钟 ./clock.ts）。
 * 1. 停稳才上下：rideMovingHook 挂 clock.ts stormMoving —— 一班 60 s，tau 52 → 3 停稳上下客，3 → 52 在开；
 *    乘坐段 = 整趟（关闸 → 起转 → 满浪 21 s → 减速停稳，约 49 s），落地 1.5 s 自动松压杠起身。
 * 2. 骑手本人（./rider.ts）：借玩家角色坐进浪卷座舱随臂起伏；F（触屏互动键）切「握杠 / 举手」，起浪后举手计秒。
 * 3. 浪尖抓拍：满浪段本舱浪尖里挑骑手最平、最高的一个，倒数三声后快门 → 横版票根（photo/ticket-api.ts），
 *    票面写快门那一刻的手、离地高度和本趟举手秒数；只记进票根册，不在转的时候弹窗。
 * 4. 声音（./sound.ts）：船钟、起浪汽笛、压杠落锁、抓拍倒数与快门；全是乐音，不用噪声。
 *
 * 不卖座位、不发券、不打分：没有付费档、浪能条、滑条小游戏、名次榜、战报弹窗（12-10 自查）。
 * 镜头：乘坐默认环绕、吊在骑手正前方回看（看得见自己、整舱和身后起伏的臂），C 切第一视角（只缩头，低头看得见压杠和手）。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import {requestTicket} from '../../../photo/ticket-api.ts'
import type {ModCtx, ModInstance, ModToast, ParkMod} from '../../mods/host.ts'
import {rideMovingHook} from '../../play/ride-flow.ts'
import {
  STORM_BELL_LEAD,
  STORM_BOARD_CLOSE,
  STORM_START,
  STORM_STOP,
  stormArm,
  stormBoardWait,
  stormMoving,
  stormRpm,
  stormTau,
} from './clock.ts'
import flow from './flow.ts'
import {
  RIDE_ID,
  SHOT_TITLE,
  createStormRideTally,
  pickShot,
  rideToast,
  shotCount,
  shotDue,
  shotLine,
  shotPeaks,
  shotStamp,
} from './play.ts'
import {stormRideKeys, stormRidePrompt} from './ride-hud.ts'
import {createStormRider} from './rider.ts'
import {stormNpcWalk, stormOrbitYaw, stormUnseatPath} from './seat.ts'
import {createStormSound} from './sound.ts'

/** 环绕臂长（m）：骑手正前方这么远回看，整舱和身后的臂、转盘同框。 */
const ORBIT_M = 5.5
/** 落地多久自动松压杠起身（s）。 */
const AUTO_UNSEAT_S = 1.5
/** 快门前后强制显示角色（第一视角也拍得到自己）。 */
const SHOT_HOLD_S = 0.9
/** 站台附近才听得到船钟 / 汽笛 / 压杠（m）。 */
const HEAR_M = 80

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** 环绕首选角的现役来源（挂着的实例；flow 配置是模块级，经它取到骑手座位）。 */
let liveOrbit: ((t: number) => number | null) | null = null

/** tau 从 a 走到 b（同一帧前后，可能跨周期）时是否经过 x。 */
function crossed(a: number, b: number, x: number): boolean {
  return a <= b ? a < x && x <= b : a < x || x <= b
}

function mount(ctx: ModCtx): ModInstance {
  const riderRoot = new THREE.Group()
  riderRoot.name = `${RIDE_ID}-rider`
  const rider = createStormRider({ctx, group: riderRoot})
  const root = new THREE.Group()
  root.name = `mod:${RIDE_ID}`
  root.add(riderRoot)
  // 本体在片区静态合批（lands/pirate/rides.ts），插件只挂借来的骑手：0 自有 DC
  root.userData.budget = {dc: 0, tri: 0, static: {dc: 0, tri: 0}}

  const sound = createStormSound()
  const moving = (_slot: number, t: number) => stormMoving(t)
  rideMovingHook.set(RIDE_ID, moving)
  const orbit = (t: number) => rider.orbitYaw(t)
  liveOrbit = orbit

  const site = MLD_SITES.stormWaves
  const toasts: ModToast[] = []
  const tally = createStormRideTally()
  let clock = 0
  let lastTau = NaN
  let lastStage: string | null = null
  let inRide = false
  let shotT = NaN
  let lastCount = -1
  let shotDone = false
  let photos = 0
  let rides = 0

  const stageNow = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r.stage : null
  }
  const riding = () => stageNow() === 'ride'

  const startRide = (t: number) => {
    rides++
    tally.reset()
    shotDone = false
    lastCount = -1
    const seat = rider.seat
    shotT = seat ? pickShot(shotPeaks(t, seat.arm), t, p => rider.shotScoreAt(p)) : NaN
  }
  const endRide = () => {
    shotT = NaN
    lastCount = -1
    const text = rideToast(tally)
    if (text) toasts.push({text, prio: 'self'})
  }
  const shoot = (t: number) => {
    shotDone = true
    tally.snap(rider.handsUp, rider.eyeM)
    rider.holdVisible(SHOT_HOLD_S)
    const frame = rider.shotFrame(t)
    sound.shutter()
    const s = tally.shot
    const ok = requestTicket({
      source: 'pirate-storm',
      title: SHOT_TITLE,
      line: shotLine(tally),
      stamp: shotStamp(tally),
      tag: {m: s?.m ?? 0, hands: s?.hands ?? false, handsS: Math.round(tally.handsS)},
      open: false,
      ...(frame ? {frame} : {}),
    })
    if (ok) photos++
  }

  /** 验收探针（只读）；?verify 下挂 globalThis.__mldStorm。 */
  const probe = () => {
    const seat = rider.seat
    return {
      stage: stageNow(),
      riding: inRide,
      seated: rider.seated,
      seat: seat ? {arm: seat.arm, chair: seat.chair} : null,
      tau: stormTau(clock),
      moving: stormMoving(clock),
      boardWait: stormBoardWait(clock),
      rpm: stormRpm(stormTau(clock)),
      armDeg: seat ? (stormArm(clock, seat.arm) * 180) / Math.PI : null,
      eyeM: rider.eyeM,
      handsUp: rider.handsUp,
      handsS: tally.handsS,
      maxM: tally.maxM,
      shot: tally.shot,
      shotIn: Number.isFinite(shotT) ? shotT - clock : null,
      photos,
      rides,
      budget: root.userData.budget,
    }
  }
  root.userData.stormState = probe
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldStorm = {
      stormState: probe,
      setHandsUp: (up: boolean) => {
        rider.setHandsUp(up)
        return rider.handsUp
      },
    }
  }

  return {
    group: root,
    busy: () => riding(),
    keys: () => (riding() ? stormRideKeys(rider.handsUp) : null),
    hud() {
      if (!riding()) return null
      const tau = stormTau(clock)
      return stormRidePrompt({
        handsUp: rider.handsUp,
        count: shotDone ? -1 : shotCount(clock, shotT),
        waiting: tau >= STORM_BOARD_CLOSE && tau < STORM_START,
      })
    },
    interact() {
      if (!riding()) return false
      if (rider.seated) rider.setHandsUp(!rider.handsUp)
      return true
    },
    clearAt: () => rider.clearAt(),
    step(dt, t) {
      clock = t
      // 乘坐段：起止、举手计时、抓拍倒数
      const st = stageNow()
      const nowRide = st === 'ride'
      if (nowRide && !inRide) startRide(t)
      else if (!nowRide && inRide) endRide()
      inRide = nowRide
      if (st === 'load' && lastStage !== 'load' && stormMoving(t)) {
        toasts.push({text: `正在开 · 约 ${Math.ceil(stormBoardWait(t))} 秒后停稳上客`, prio: 'self'})
      }
      lastStage = st
      rider.step(dt, t)

      if (nowRide) {
        tally.step(dt, t, rider.handsUp, rider.eyeM)
        const c = shotDone ? -1 : shotCount(t, shotT)
        if (c > 0 && c !== lastCount) sound.beep(c === 1)
        if (!shotDone && shotDue(t, shotT)) shoot(t)
        lastCount = c
      }

      // 船钟、汽笛、压杠落锁 / 松开（站台附近都听得到）
      const tau = stormTau(t)
      if (Number.isFinite(lastTau) && dt > 0 && dt < 0.5) {
        const dm = Math.hypot(ctx.player.x - site.x, ctx.player.z - site.z)
        if (dm < HEAR_M) {
          if (crossed(lastTau, tau, STORM_BOARD_CLOSE)) sound.clank(dm)
          if (crossed(lastTau, tau, STORM_START - STORM_BELL_LEAD)) sound.shipBell(3, dm)
          if (crossed(lastTau, tau, STORM_START)) sound.horn(dm)
          if (crossed(lastTau, tau, STORM_STOP)) sound.shipBell(2, dm)
          if (crossed(lastTau, tau, STORM_STOP + 1.2)) sound.clank(dm)
        }
      }
      lastTau = tau
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      inRide = false
      lastStage = null
      shotT = NaN
      lastCount = -1
      shotDone = false
      tally.reset()
      rider.setHandsUp(false)
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldStorm
      if (rideMovingHook.get(RIDE_ID) === moving) rideMovingHook.delete(RIDE_ID)
      if (liveOrbit === orbit) liveOrbit = null
      rider.dispose()
      sound.dispose()
      root.clear()
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {
    ...flow,
    unseatPath: stormUnseatPath,
    npcWalk: stormNpcWalk,
    autoUnseatS: AUTO_UNSEAT_S,
    camera: {
      ...flow.camera,
      mode: 'orbit',
      orbitM: ORBIT_M,
      orbitYaw: (slot: number, t: number) => liveOrbit?.(t) ?? stormOrbitYaw(slot, t),
    },
  },
  mount,
}
export default mod
