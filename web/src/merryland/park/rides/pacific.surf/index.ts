/**
 * 飞艇冲浪 `pacific.surf`（南太平洋）项目插件。
 *
 * V1：围合由 flow 配置驱动；本插件提供队列陈设、出口取件钩子位与专属浪板彩蛋（合一个 cutout 网格）。
 * V2 拾珠（12-05，./haul.ts 纯逻辑 + ./route.ts 航线 + ./view.ts 场景件）：玩家本班乘坐段接住输入轴，A / D（摇杆横向）
 * 让载客船在水道里横移扫珠，F 捞船边；同船 NPC 按各自命中率捞船边的；船头灯格匾记全船珠数，够数在终点前开水门；
 * landed 起让出 busy 与轴，结算 toast，达标且自己拾够记「满载而归」。偏航经 seat.ts surfHelm 交给 boatPose（船体、座位、乘客同一处读）；
 * 乘坐段玩家机位经 seat.ts surfCam 抬到船头上方、俯看航线前方水道（landed 起缓回座位）；灯格匾挂在该机位画面左下。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { playerBatch } from '../../life/ride-groups.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import flow from './flow.ts'
import { createBoardEgg, drawRack } from './dress.ts'
import { MOD_LABEL, RIDE_ID, chooseRack } from './layout.ts'
import { SURF_HELM_CAM, surfAim, surfCam, surfHelm, surfLive, surfView, type SurfDispatch } from './seat.ts'
import { isWater } from '../../../collision.ts'
import { createHaul, crewRate, layoutPearls, leanOf, SEED, targetOf, type Crew, type Haul, type HaulResult, type Pearl, type Route } from './haul.ts'
import { buildRoute } from './route.ts'
import { createHaulView, plaqueMatrix, type HaulView } from './view.ts'

export const ACH_ID = 'merryland.surf.haul'
/** 乘坐中要轴时按键提示的动作词。 */
export const STEER_WORD = '偏航'

const HIDE_M = { desktop: 70, mobile: 40 } as const
const INTERACT_M = 2.2
/** 拾珠机位缓入 / 缓出（秒）。 */
const CAM_IN_S = 0.9
const CAM_OUT_S = 0.7

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const spot = chooseRack(ctx.extra, [120, 14.5])
  const bucket = new Bucket()
  const kit = new Kit(bucket)
  const rack = drawRack(kit, spot, mobile)
  const own: MldObstacle[] = [rack.obstacle]
  const [photoX, photoZ] = [125, 15] as const
  const photo = kit.at(photoX, groundHeight(photoX, photoZ), photoZ)
  photo.block(0x956037, 0.14, 1.1, 0.14, 0, 0, 0)
  photo.box(0xb78954, 0.72, 0.54, 0.12, 0, 1.22, 0)
  photo.box(0xf8eac6, 0.48, 0.35, 0.03, 0, 1.22, 0.075)
  own.push({ kind: 'circle', x: photoX, z: photoZ, r: 0.36, label: MOD_LABEL })
  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const geometry = bucket.build() ?? new THREE.BufferGeometry()
  const mesh = new THREE.Mesh(geometry, ctx.toon.slot('cutout', geometry))
  mesh.name = `${RIDE_ID}-queue-dress`
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  group.add(mesh)
  ctx.extra.push(...own)

  const egg = createBoardEgg(geometry, rack.egg)
  const toasts: string[] = []
  let flash = 0
  let lit = false
  const nearRack = () => Math.hypot(ctx.player.x - spot.x, ctx.player.z - spot.z) <= INTERACT_M

  // V2 photo pickup position sits outside the one-way exit gate.
  group.userData.exitHook = { x: photoX, z: photoZ, kind: 'photo' }
  group.userData.easterEgg = { x: spot.x, z: spot.z, kind: 'wave-board' }

  // ── V2 拾珠 ──
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  /** 航线、布局、场景件按片区那份 dispatch 缓存（片区重建才重算）；第一次乘坐时才建。 */
  let built: { for: SurfDispatch; route: Route; pearls: Pearl[]; view: HaulView } | null = null
  let haul: Haul | null = null
  let axisX = 0
  let rounds = 0
  let last: HaulResult | null = null
  const M = new THREE.Matrix4()
  const PM = new THREE.Matrix4()
  const EYE = new THREE.Vector3()
  const DIR = new THREE.Vector3()
  /** 探针用：本模块 update 时那一帧的乘坐相机复本（帧末同船 NPC 座位还会调座位函数，事后读 surfView 可能是别的座位）。 */
  const seen = { on: false, eye: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), aim: 0 }
  const riding = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const ensure = (live: SurfDispatch) => {
    if (built?.for === live) return built
    if (built) {
      built.view.mesh?.removeFromParent()
      built.view.dispose()
    }
    const route = buildRoute((u, out) => live.pose(u, 0, out))
    live.aim()
    const pearls = layoutPearls(route, SEED)
    const view = createHaulView(ctx, route, pearls, targetOf(pearls.length))
    if (view.mesh) group.add(view.mesh)
    built = { for: live, route, pearls, view }
    return built
  }
  /** 同船的人：玩家那一班名单里除自己外都算（命中率按班次与座位散列）；没名单 = 只有自己。 */
  const crewOf = (slot: number): Crew[] => {
    const b = playerBatch(RIDE_ID)
    if (!b || !b.seats.some(s => s.kind === 'player')) return []
    return b.seats.filter(s => s.kind !== 'player' && s.seat !== slot).map(s => ({ seat: s.seat, rate: crewRate(b.serial * 131 + SEED, s.seat) }))
  }
  const release = (hard = false) => {
    surfHelm.on = false
    surfHelm.lat = 0
    surfHelm.roll = 0
    if (hard) {
      surfCam.w = 0
      surfCam.slot = -1
    }
    axisX = 0
    built?.view.hide()
  }
  const endHaul = () => {
    if (!haul) return
    const res = haul.result()
    last = res
    if (res.haul) link.achievement(ACH_ID)
    const tail = res.reached ? (res.haul ? ' · 满载而归' : '') : ` · 差 ${res.target - res.total} 颗开水门`
    toasts.push(`全船 ${res.total} 颗 · 你拾 ${res.mine} 颗${tail}`)
    haul = null
    release()
  }
  /** 拾珠状态（验收 / Agent 探针用，只读）。 */
  const haulState = () => {
    const h = haul
    return {
      on: !!h, rounds, slot: h?.slot ?? -1, T: h ? +h.T.toFixed(2) : 0, onRoute: h?.on ?? false,
      s: h && h.on ? +h.s.toFixed(2) : null, lat: h ? +h.helm.lat.toFixed(3) : 0, v: h ? +h.helm.v.toFixed(3) : 0,
      n: built?.pearls.length ?? 0, total: h?.total() ?? 0, mine: h?.mine() ?? 0, target: h?.target ?? 0, mineGoal: h?.mineGoal ?? 0,
      crew: h?.crew.length ?? 0, reached: h?.reached() ?? false, spray: h?.spray() ?? null, axis: axisX, arch: built?.route.arch ?? null,
      next: h && h.on ? h.pearls.map((p, i) => ({ i, s: +p.s.toFixed(2), lat: +p.lat.toFixed(2) })).filter(p => h.owner[p.i] < 0 && p.s > h.s - 3).slice(0, 4) : [],
      helm: { ...surfHelm }, cam: { ...surfCam }, live: !!surfLive.current, last, visible: built?.view.mesh?.visible ?? false,
      budget: { dc: built?.view.mesh ? 1 : 0, tri: built?.view.tri ?? 0 },
      view: viewState(),
    }
  }
  /** 乘坐相机复本的水平朝向（度）、这一帧视线修正（度）、视线中心前方 10 m 是否在水里。 */
  const viewState = () => {
    if (!seen.on) return null
    const d = seen.dir
    const l = Math.hypot(d.x, d.z) || 1
    const r = (v: number) => +((v * 180) / Math.PI).toFixed(1)
    return { yaw: r(Math.atan2(d.x, d.z)), aim: r(seen.aim), aimOn: surfAim.on, wet10: isWater(seen.eye.x + (d.x / l) * 10, seen.eye.z + (d.z / l) * 10) }
  }
  group.userData.haulState = haulState
  const verify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()
  if (verify) {
    (globalThis as Record<string, unknown>).__mldSurf = {
      haulState,
      /** 视线修正开关：aim(false) 关、aim(true) 开、aim() 只读。 */
      aim: (on?: boolean) => {
        if (typeof on === 'boolean') surfAim.on = on
        return surfAim.on
      },
    }
  }

  return {
    group,
    busy: riding,
    steer: () => (riding() ? STEER_WORD : null),
    axis(x) {
      axisX = x
    },
    hud() {
      if (riding()) {
        const h = haul
        if (!h || !h.on) return { prompt: '落水后左右偏航拾珠', act: '捞' }
        if (h.reached()) return { prompt: h.spray() !== null || h.s > h.route.arch ? `全船 ${h.total()} · 你 ${h.mine()}` : '够数了，前面开水门', act: '捞' }
        if (h.total() === 0) return { prompt: '船身扫珠，F 捞船边', act: '捞' }
        return { prompt: `全船 ${h.total()} / ${h.target}`, act: '捞' }
      }
      return nearRack() && !ctx.blocked() ? { prompt: '摸一摸浪板', act: '摸' } : null
    },
    interact() {
      if (riding()) {
        // 乘坐段 F 全归捞珠（没捞着也接住，免得落回乘坐流程）
        haul?.grab()
        return true
      }
      if (!nearRack() || ctx.blocked()) return false
      lit = !lit
      flash = 0.85
      if (lit) {
        egg.paint(0xffcf54)
        toasts.push('浪板翻出一枚金色小浪花')
      } else egg.reset()
      return true
    },
    step(dt, t) {
      const d = Math.hypot(ctx.player.x - spot.x, ctx.player.z - spot.z)
      const ride = riding()
      mesh.visible = d < HIDE_M[ctx.tier]
      group.visible = mesh.visible || ride
      if (flash > 0) {
        flash = Math.max(0, flash - dt)
        if (flash === 0 && lit) { lit = false; egg.reset() }
      }
      const live = surfLive.current
      // 航线采样约 0.15 s：排队起就先建好（隐藏，不占 DC），免得开船那一帧卡顿
      if (live && !ride && built?.for !== live && ctx.ride?.().id === RIDE_ID) ensure(live)
      if (ride && live) {
        const b = ensure(live)
        if (!haul) {
          const slot = Math.max(0, Math.min(15, ctx.ride!().slot | 0))
          haul = createHaul({ route: b.route, pearls: b.pearls, slot, crew: crewOf(slot) })
          rounds++
          surfHelm.on = true
          surfCam.slot = slot
        }
        surfCam.w = Math.min(1, surfCam.w + dt / CAM_IN_S)
        haul.step(dt, live.phaseAt(t), axisX)
        surfHelm.lat = haul.helm.lat
        surfHelm.roll = leanOf(haul.helm)
        // 灯格匾挂在乘坐相机左下（座位函数这一帧算好的相机复本）；没有（探针直调）就按船上拾珠机位、船向摆
        seen.on = surfView.on
        if (surfView.on) {
          plaqueMatrix(surfView.eye, surfView.dir, PM)
          seen.eye.copy(surfView.eye)
          seen.dir.copy(surfView.dir)
          seen.aim = surfView.aim
        } else {
          live.boatPose(t, 0, M)
          plaqueMatrix(EYE.set(0, SURF_HELM_CAM.y, SURF_HELM_CAM.z).applyMatrix4(M), DIR.set(0, -Math.sin(SURF_HELM_CAM.pitch), Math.cos(SURF_HELM_CAM.pitch)).transformDirection(M), PM)
        }
        b.view.update(haul, PM, t)
      } else {
        seen.on = false
        if (haul) endHaul()
        // landed 起机位缓回座位；回到 0 后座位函数与 V1 逐位一致
        if (surfCam.w > 0) {
          surfCam.w = Math.max(0, surfCam.w - dt / CAM_OUT_S)
          if (surfCam.w === 0) surfCam.slot = -1
        }
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      lit = false
      flash = 0
      egg.reset()
      haul = null
      release(true)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      release(true)
      built?.view.dispose()
      built = null
      geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
