// 载人交通：直升机、拼车、城市公交、出租车，以及接出租车首单的新手引导（IDOK-1128 从 main.ts 拆出，创建顺序不变）。
// 这些系统的每帧推进在 main.ts 的 `player` 槽；室内场景、宿主和行走传送在本模块创建之后才有，故经 ctx 回调按需读取。
import type * as THREE from 'three'
import {createCityBusSystem} from '../bus'
import {createCarpool} from '../carpool'
import {helicopter} from '../helicopter/runtime'
import {airportArrival} from '../intro/arrival'
import {env} from '../look/time'
import {mountNewcomer} from '../onboarding/entry'
import type {Host} from '../play/host'
import type {CinemaRig} from '../main'
import type {Stream} from '../stream'
import {createTaxiRide} from '../taxi-ride'
import {mpEnabled} from '../ui/mp-pref'
import type {AirportHall, Hospital, BootLive, Szj, WalkTo, Xxg} from './live'

export function createTransit(ctx: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  params: URLSearchParams
  stream: Stream
  live: BootLive
  walkTo: WalkTo
  host: () => Host
  /** main.setCinemaRig：打车过场上云时接管镜头 */
  cinema: (rig?: CinemaRig) => void
  xxg: () => Xxg
  szj: () => Szj
  aptHall: () => AirportHall
  hospital: () => Hospital
}) {
  const {scene, camera, params, stream, live} = ctx
  const heli = helicopter(scene, camera, () => live.walker, params.has('verify'))
  const carpool = createCarpool({scene, camera, walker: () => live.walker})
  const cityBus = createCityBusSystem({
    scene,
    camera,
    walker: () => live.walker,
    sampleGround: (x, z, hintY) =>
      live.walker?.carSupportAt(x, z, hintY)?.y ?? live.walker?.supportAt(x, z, hintY)?.y ?? stream.groundAt(x, z),
    // IDOK-984: route heights baked ~2 m under a bridge deck sank the bus into it; busSupportAt reaches up to the deck.
    sampleWheelGround: (x, z, hintY) =>
      live.walker?.busSupportAt(x, z, hintY)?.y ??
      live.walker?.carSupportAt(x, z, hintY)?.y ??
      live.walker?.supportAt(x, z, hintY)?.y ??
      stream.groundAt(x, z),
    // IDOK-1105: query the loaded road cell's surveyed lane profile (`floor`/`heights`) as the grounding elevation hint.
    sampleLaneHeight: (x, z, ux, uz, fallbackY) => live.trafficTick?.laneHeightAt(x, z, ux, uz, fallbackY),
    surfaceAt: (x, z) => stream.surfaceAt(x, z),
    walkTo: (x, z, yaw, reason, name) => ctx.walkTo(x, z, yaw, reason, name),
    verify: params.has('verify'),
  })
  // 联机落定：welcome 之后服务端已把人放回联机存位，状态才报 online 且不再 joining
  let mpPlaced = false
  addEventListener('glol:mp-status', event => {
    const detail = (event as CustomEvent<{state?: string; joining?: boolean}>).detail
    mpPlaced = detail?.state === 'online' && !detail.joining
  })
  // IDOK-903 新手引导：柜台领 Guilin Pass → 门口 → 龟龟打车首单免费（逻辑在 onboarding/，这里只接线）
  const newcomer = mountNewcomer({
    get hall() {
      return ctx.aptHall()
    },
    taxiPhase: () => taxiRide.phase,
    hail: () => window.dispatchEvent(new CustomEvent('taxi:hail')),
    onFoot: () =>
      !!live.walker?.active &&
      live.walker.vehicle === 'foot' &&
      !ctx.aptHall().isIndoor() &&
      !heli.active &&
      !cityBus.active &&
      !taxiRide.active,
    settled: () => !mpEnabled() || mpPlaced,
    atArrivals: () => {
      const pos = live.walker?.position
      return !!pos && Math.hypot(pos.x - airportArrival.x, pos.z - airportArrival.z) < 60
    },
  })
  const taxiRide = createTaxiRide({
    scene,
    camera,
    walker: () => live.walker,
    newcomer: newcomer.taxi,
    map: () => live.tour?.taxiMap,
    ground: (x, z, hintY = 153) =>
      live.walker?.carSupportAt(x, z, hintY)?.y ??
      live.walker?.supportAt(x, z, hintY)?.y ??
      stream.groundAt(x, z) ??
      hintY,
    terrain: (x, z) => stream.groundAt(x, z),
    stand: (x, z, hintY) => live.walker?.supportAt(x, z, hintY)?.y ?? stream.groundAt(x, z) ?? hintY,
    surfaceAt: (x, z) => stream.surfaceAt(x, z),
    travel: (x, z, yaw, name, cover) => ctx.walkTo(x, z, yaw, 'taxi', name, undefined, undefined, cover),
    cinema: ctx.cinema,
    stage: () => ctx.host().renderer.domElement,
    blocked: () =>
      live.switching ||
      live.paused ||
      !!ctx.host().cinema ||
      heli.active ||
      cityBus.active ||
      ctx.xxg().isIndoor() ||
      ctx.szj().isIndoor() ||
      ctx.aptHall().isIndoor() ||
      ctx.hospital().isIndoor(),
    night: () => env.night,
  })
  return {heli, carpool, cityBus, newcomer, taxiRide}
}
