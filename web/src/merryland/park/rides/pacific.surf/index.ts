/**
 * 飞艇冲浪 `pacific.surf`（南太平洋）插件 · 12-10 重做（老板：用户玩了一次全在投诉 → 自查见 PLAN.md「12-10 自查」）。
 *
 * 照实拍做回「激流勇进」：橘红敞篷长船、4 排长凳、链条坡慢慢爬上 10 m 坡顶 → 坡沿停一下 → 43° 俯冲 → 两侧炸起白水墙 → 漂回码头。
 * 删掉 V3 跑酷壳（拾珠 / 连击 / 涡流环 / 段位 / 涂装租买 / 抽奖 / 明信片 / 记分牌），不加新花样。
 *
 * - 时间轴（timing.ts）：3 条船共用 60 s 循环、间隔 20 s，有没有人坐都在跑；乘坐一趟 49 s（离港 → 回港）。
 * - 船与座位（boat.ts / seat.ts，片区 lands/pacific 画船、摆位）：玩家 flow.playerMoving、NPC rideMovingHook 都按「船停着 / 在开」上下。
 * - 本插件只管：击水水花（splash.ts，落水 1.9 s 内 2 DC）、玩家坐进船（rider.ts）、拍票根（P 手动 ≤ 3 张 + 坡顶自动抓拍 1 张）、
 *   靠岸朱印 + 奖券、五样音效（sound.ts）。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import {claimKeys} from '../../../keys.ts'
import {requestTicket} from '../../../photo/ticket-api.ts'
import {provideTouchKeys} from '../../../touch/ctx.ts'
import type {ModCtx, ModInstance, ModKey, ModToast, ParkMod} from '../../mods/host.ts'
import {createLocalLink} from '../../play/glol-link.ts'
import {rideMovingHook} from '../../play/ride-flow.ts'
import {SURF_EYE_Y} from './boat.ts'
import flow from './flow.ts'
import {createSurfRideHud} from './ride-hud.ts'
import {createSurfRider} from './rider.ts'
import {surfLive, surfPlayerMoving} from './seat.ts'
import {createSurfSound} from './sound.ts'
import {createSurfSplash} from './splash.ts'
import {SURF_BOATS, SURF_RIDE_S, SURF_T, surfPhase, surfU} from './timing.ts'

const RIDE_ID = 'pacific.surf'
const RIDE_KEYS: readonly ModKey[] = [
  {k: 'P', label: '拍票根'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]
const SHOT_COUNT_S = 3
const SHOTS_PER_RIDE = 3
const TICKETS = 2
/**
 * 坡顶抓拍：船挪到坡沿、全船举手那一刻（u = 坡沿 + 0.5 s，船速 ≈ 0.5 m/s）自动按快门。
 * 不放在击水：出片要等几帧，船以 10 m/s 冲下去，镜头还没出片船就出画了（12-10 实测票根里只剩水槽）。
 */
const AUTO_SHOT_U = SURF_T.brink + 0.5
/** 水花显隐半径（米，离击水池心）。 */
const SPLASH_M = {desktop: 140, mobile: 90} as const
/** 链条坡咔嗒间隔（秒）。 */
const TICK_S = 0.34
const verify = typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`

  const splash = createSurfSplash(ctx.toon, mobile)
  group.add(splash.group)
  const rider = createSurfRider({ctx, group})
  const hud = createSurfRideHud()
  const sound = createSurfSound()
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const toasts: ModToast[] = []
  const pool = MLD_SITES.surfPool

  // NPC 上下船：sim 每帧每座位问一次
  const npcMoving = surfLive.api?.npcMoving ?? null
  if (npcMoving) rideMovingHook.set(RIDE_ID, npcMoving)

  let rideActive = false
  let shots = 0
  let shotT = -1
  let shotAuto = false
  let autoDone = false
  let tickT = 0
  let lastSplash = -1
  let clockT = 0
  const focus = {x: 0, y: 0, z: 0}
  let focusOk = false
  const vEye = new THREE.Vector3()

  const ridingNow = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const seatedNow = () => {
    const r = ctx.ride?.()
    return (
      !!r && r.id === RIDE_ID && (r.stage === 'ride' || r.stage === 'landed' || r.stage === 'seating') && rider.seated
    )
  }

  const shoot = (auto: boolean): void => {
    if (shotT >= 0 || !rider.seated) return
    if (!auto && shots >= SHOTS_PER_RIDE) {
      toasts.push({text: `这一趟已拍 ${SHOTS_PER_RIDE} 张，下一趟再来`, prio: 'self'})
      return
    }
    shotT = auto ? 0 : SHOT_COUNT_S
    shotAuto = auto
    if (!auto) shots++
    rider.holdVisible(auto ? 0.6 : SHOT_COUNT_S + 0.9)
  }

  const fireShot = (t: number) => {
    const frame = rider.shotFrame(t + 0.05)
    if (!frame) return
    hud?.flash()
    sound.shutter()
    requestTicket({
      source: 'surf',
      title: '飞艇冲浪',
      line: shotAuto ? '十米坡顶 · 南太平洋' : '激流勇进 · 南太平洋',
      stamp: shotAuto ? '坡顶抓拍' : '船上留影',
      open: false,
      frame,
    })
  }

  const startRide = () => {
    rideActive = true
    shots = 0
    shotT = -1
    autoDone = false
    tickT = 0
    sound.bell()
  }
  const endRide = () => {
    if (!rideActive) return
    rideActive = false
    shotT = -1
    link.grantTickets(TICKETS, 'merryland.surf.ride')
    sound.reward()
    const line = `靠岸 · 奖券 ×${TICKETS} · 票根在册`
    if (hud) hud.finale(line)
    else toasts.push({text: line, prio: 'self'})
  }

  // P：船上拍票根（乘坐层认领）；触屏只给一枚「拍照」情境键
  const offKeys = claimKeys(RIDE_ID, {
    tier: 'ride',
    codes: ['KeyP'],
    active: () => seatedNow(),
    down: e => {
      if (!e.repeat) shoot(false)
    },
  })
  const offTouch = provideTouchKeys('pacific.surf.photo', () =>
    seatedNow() ? {id: 'surf.photo', label: '拍照', icon: 'photo', run: () => shoot(false)} : null,
  )

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldSurf = {
      state: () => {
        const r = ctx.ride?.()
        const b = surfLive.boat
        const u = b >= 0 ? surfU(clockT, b) : -1
        return {
          stage: r && r.id === RIDE_ID ? r.stage : 'idle',
          slot: r && r.id === RIDE_ID ? r.slot : -1,
          boat: b,
          u: Math.round(u * 10) / 10,
          phase: u >= 0 ? surfPhase(u) : '',
          seated: rider.seated,
          firstPerson: rider.firstPerson,
          shots,
          splash: splash.tau >= 0,
          splashTris: splash.triangles,
          boats: Array.from({length: SURF_BOATS}, (_, i) => Math.round(surfU(clockT, i) * 10) / 10),
        }
      },
      shoot: () => shoot(false),
    }
  }

  return {
    group,
    busy: () => ridingNow(),
    keys: () => (seatedNow() ? RIDE_KEYS : null),
    clearAt: () => (focusOk ? focus : null),
    hud: () => null,
    step(dt, t) {
      clockT = t
      surfLive.t = t
      const api = surfLive.api
      // 片区后于插件建好时补挂 NPC 钩子
      if (api && rideMovingHook.get(RIDE_ID) !== api.npcMoving) rideMovingHook.set(RIDE_ID, api.npcMoving)

      const riding = ridingNow()
      if (riding && !rideActive) startRide()
      else if (!riding && rideActive) endRide()

      rider.step(dt, t)
      focusOk = false
      if (rider.seated && rider.eyeWorld(t, vEye)) {
        focus.x = vEye.x
        focus.y = vEye.y - SURF_EYE_Y
        focus.z = vEye.z
        focusOk = true
      }

      // 击水水花（所有船；离池太远整组藏）
      const near = Math.hypot(ctx.player.x - pool.x, ctx.player.z - pool.z) < SPLASH_M[ctx.tier] || riding
      let hit = -1
      if (api && near) hit = splash.step(t, api.boatPose)
      else splash.group.visible = false
      if (hit >= 0 && hit !== lastSplash) {
        const mine = riding && hit === surfLive.boat
        sound.splash(mine ? undefined : Math.hypot(ctx.player.x - splash.at.x, ctx.player.z - splash.at.z))
      }
      lastSplash = hit

      // 自己这条船：链条坡咔嗒、俯冲抓拍
      const b = surfLive.boat
      if (riding && b >= 0) {
        const u = surfU(t, b)
        const ph = surfPhase(u)
        if (ph === 'lift') {
          tickT -= dt
          if (tickT <= 0) {
            tickT = TICK_S
            sound.tick()
          }
        }
        if (!autoDone && u >= AUTO_SHOT_U && u < SURF_T.tip) {
          autoDone = true
          // 手动倒数撞上抓拍：让给抓拍，这张不算数
          if (shotT >= 0) {
            if (!shotAuto) shots--
            shotT = -1
          }
          shoot(true)
        }
      }

      if (shotT >= 0) {
        shotT -= dt
        if (!rider.seated) shotT = -1
        else if (shotT <= 0) {
          shotT = -1
          fireShot(t)
        }
      }
      hud?.sync(shotT > 0 && !shotAuto ? Math.ceil(shotT) : 0)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      rideActive = false
      shots = 0
      shotT = -1
      autoDone = false
      lastSplash = -1
      surfLive.boat = -1
      hud?.sync(0)
    },
    dispose() {
      const cur = rideMovingHook.get(RIDE_ID)
      if (cur && cur === surfLive.api?.npcMoving) rideMovingHook.delete(RIDE_ID)
      offKeys()
      offTouch()
      rider.dispose()
      hud?.dispose()
      sound.dispose()
      splash.dispose()
      group.clear()
      if (verify) delete (globalThis as Record<string, unknown>).__mldSurf
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {...flow, playerMoving: surfPlayerMoving, autoUnseatS: 1.5, rideS: SURF_RIDE_S},
  mount,
}
export default mod
