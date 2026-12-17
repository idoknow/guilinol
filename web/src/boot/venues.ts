// 城里的店和景点：田园米粉、七星公园、饮品店的挂载与宿主接线（IDOK-1128 从 main.ts 拆出，挂载顺序不变）。
// 它们的每帧推进在 main.ts 的 `gameplay` 槽。
import type * as THREE from 'three'
import {getActiveFineTerminalSession} from '../traffic-duty'
import {shouldMountDrinksShop} from '../drinks/site'
import {env} from '../look/time'
import {mountLazyTianyuanMifen} from '../mifen/entry'
import {mountQixingPark} from '../qixing'
import {yawToTarget} from '../qixing/sites'
import type {Stream} from '../stream'
import type {skyClock} from '../ui/sky'
import {isModalOrOverlayOpen} from '../walk/input-guard'
import {enterIndoorFirstPerson, isFirstPerson, leaveIndoorFirstPerson, setViewMode} from '../walk/view-mode'
import type {Manifest} from '../world'
import type {AirportHall, Hospital, BootLive, ShowToast, Szj, WalkTo, Xxg} from './live'
import type {createTransit} from './transit'

export function mountVenues(ctx: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  clock: ReturnType<typeof skyClock>
  params: URLSearchParams
  manifest: Manifest
  stream: Stream
  live: BootLive
  transit: ReturnType<typeof createTransit>
  walkTo: WalkTo
  showToast: ShowToast
  sampleMissionGroundY: (x: number, z: number) => number
  xxg: () => Xxg
  szj: () => Szj
  aptHall: () => AirportHall
  hospital: () => Hospital
}) {
  const {scene, camera, clock, params, manifest, stream, live, walkTo, showToast, sampleMissionGroundY} = ctx
  const {heli, cityBus, taxiRide, carpool} = ctx.transit
  const mifen = mountLazyTianyuanMifen(
    {
      scene,
      camera,
      clock,
      getPlayerPos: () => live.cinemaRig?.npc ?? (live.walker?.active ? live.walker.position : null),
      walkTo,
      showToast,
      sampleGroundY: sampleMissionGroundY,
      getNightFactor: () => env.night,
    },
    {eagerVerify: params.has('mifen')},
  )
  const qixingPark = mountQixingPark({
    getPlayerPos: () => (live.walker?.active ? (live.walker.footPosition ?? live.walker.position) : null),
    isWalkingOnFoot: () =>
      Boolean(
        live.walker?.active &&
          live.walker.vehicle === 'foot' &&
          !heli.active &&
          !cityBus.active &&
          !taxiRide.active &&
          !carpool.active,
      ),
    isUiBlocked: () => {
      const ft = getActiveFineTerminalSession()
      return (
        live.paused ||
        Boolean(live.tour?.map?.active) ||
        isModalOrOverlayOpen() ||
        document.body.dataset.photo === 'on' ||
        Boolean(ft) ||
        ctx.xxg().isIndoor() ||
        ctx.szj().isIndoor() ||
        ctx.aptHall().isIndoor() ||
        ctx.hospital().isIndoor()
      )
    },
    canRescue: () => Boolean(live.walker?.canRescue?.()),
    faceWalker: (yaw, pitch = 0.1) => {
      live.walker?.face(yaw, pitch)
    },
    recoverStamina: () => {
      if (!live.walker?.active) return false
      live.walker.stamina.recover()
      return true
    },
    openPhoto: () => {
      document.querySelector<HTMLButtonElement>('.dock-photo')?.click()
    },
    walkToSite: async site => {
      const yaw = yawToTarget(site.x, site.z, site.lookAt[0], site.lookAt[2])
      const ok = await walkTo(site.x, site.z, yaw, `qixing:${site.id}`, site.name)
      if (ok) live.walker?.face(yaw, site.pitch)
      return ok
    },
    showToast,
  })
  // 解放西路金龍寨打油茶（docs/youcha.md）：门面和门口按需加载，进店再加载玩法
  void import('../youcha/door')
    .then(m =>
      m.mountYouchaDoor({
        scene,
        walker: () => live.walker,
        groundAt: (x, z) => stream.groundAt(x, z),
        hour: () => clock.hour,
        toast: showToast,
      }),
    )
    .catch(error => console.warn('Youcha shop unavailable', error))
  // 普陀山西壁脚七彩溶洞（docs/rongdong.md）：洞口按需加载，进洞再加载小世界
  void import('../rongdong/door')
    .then(m =>
      m.mountRongdongDoor({
        scene,
        walker: () => live.walker,
        toast: showToast,
      }),
    )
    .catch(error => console.warn('Rongdong cave unavailable', error))
  if (shouldMountDrinksShop({isDev: import.meta.env.DEV, search: location.search})) {
    const sampleDrinksGroundY = (x: number, z: number): number => stream.groundAt(x, z) ?? NaN
    const wangchengLandmark = manifest.landmarks?.find(l => l.id === 'wangcheng_mall')
    const wangchengCanopyWorldY =
      wangchengLandmark && Number.isFinite(wangchengLandmark.position?.[1])
        ? wangchengLandmark.position[1] + 8.87
        : 160.95
    void Promise.all([import('../drinks'), import('../drinks/hold/payment')])
      .then(([mod, pay]) => {
        const mounted = mod.mountDrinksShop({
          scene,
          camera,
          getPlayerPos: () => live.cinemaRig?.npc ?? (live.walker?.active ? live.walker.position : null),
          getWalker: () => live.walker,
          getHour: () => clock.hour,
          getNightFactor: () => env.night,
          sampleGroundY: sampleDrinksGroundY,
          canopyClearWorldY: wangchengCanopyWorldY,
          viewMode: {
            isFirstPerson,
            setViewMode,
            enterIndoorFirstPerson,
            leaveIndoorFirstPerson,
          },
          walkTo,
          wallet: pay.mainGameDrinkWallet,
          staffCreditor: pay.mainGameStaffCreditor,
        })
        live.drinks = mounted
        live.walker?.setDrinksBridge?.({
          getCandidate: () => mounted.getInteractCandidate(),
          interact: () => mounted.interact(),
        })
      })
      .catch(error => console.warn('Drinks shop unavailable', error))
  }
  return {mifen, qixingPark}
}
