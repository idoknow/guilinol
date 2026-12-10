// biome-ignore-all lint/suspicious/noAssignInExpressions: moved verbatim from main.ts (IDOK-1128)
// 室内场景：小香港、十字街地下街、两江机场 T2 到达厅的挂载与共用宿主桥，被传送 / 上车带走时退出室内（IDOK-610 / 634）。
// IDOK-1128 从 main.ts 拆出，挂载顺序不变。室内每帧推进在 main.ts 的 `gameplay` 槽，`leaveIndoorIfMoved` 由帧胶水在派发前调用。
import type * as THREE from 'three'
import {mountLazyAirportHall} from '../airport-hall/entry'
import {mountLazyHospital} from '../hospital/entry'
import {mountLazyShizijie} from '../shizijie/entry'
import {walkConfig} from '../walk/config'
import {mountLazyXiaoxianggang} from '../xiaoxianggang/entry'
import type {BootLive} from './live'

export function mountIndoor({
  renderer,
  camera,
  scene,
  params,
  live,
}: {
  renderer: THREE.WebGLRenderer
  camera: THREE.PerspectiveCamera
  scene: THREE.Scene
  params: URLSearchParams
  live: BootLive
}) {
  // 小香港、十字街共用一份宿主桥：楼梯井里按深度渐入第一人称，换场同帧 resumeAt 原姿态，不跳。
  let indoorPose: {x: number; z: number} | null = null
  const indoorHost = (tag: 'xxg' | 'szj' | 'apt' | 'hosp', onPoll?: () => void) => {
    let prev: {x: number; z: number} | null = null
    return {
      renderer,
      worldCamera: camera,
      getWalker: () => {
        // IDOK-1214: before the on-foot check. The 十字街 surface stairwells fill the four holes cut in the paving; loaded
        // only for walkers, anyone arriving by car, bike, taxi or in fly mode saw four bare holes beside the trees.
        onPoll?.()
        if (live.switching || live.surfaceTransitCount > 0 || !live.walker?.active || live.walker.vehicle !== 'foot')
          return (prev = null)
        const p = live.walker.position,
          velocity = prev ? {x: p.x - prev.x, z: p.z - prev.z} : {x: 0, z: 0}
        prev = {x: p.x, z: p.z}
        return {
          position: {x: p.x, y: p.y - walkConfig.height * 0.5, z: p.z},
          velocity,
          yaw: live.walker.yaw,
          pitch: live.walker.pitch,
        }
      },
      openVeil: () => {
        const el = document.createElement('div')
        el.className = `${tag}-veil is-active`
        document.body.append(el)
        return {
          async done() {
            el.remove()
          },
        }
      },
      suspendWorld: () => {
        indoorPose = live.walker ? {x: live.walker.position.x, z: live.walker.position.z} : null
        live.walker?.hold(true, 'indoor')
        live.walker?.showFigure(false)
      },
      resumeWorldAt: async (pt: {x: number; z: number; yaw: number; footY?: number; pitch?: number}) => {
        prev = {x: pt.x, z: pt.z}
        if (!live.walker) return false
        if (pt.footY !== undefined && live.walker.resumeAt(pt.x, pt.footY, pt.z, pt.yaw, pt.pitch)) return true
        // Locked World: the lock handler already saved the spot and reloads or shows the pill; a fresh landing would touch Rapier again.
        if (live.walker.physicsLocked) return false
        live.walker.hold(false, 'indoor')
        live.walker.showFigure(true)
        return live.walker.enter(pt.x, pt.z, pt.yaw, `${tag}-exit`, false)
      },
      setWorldViewBlend: (blend: number | null) => live.walker?.setViewBlend(blend),
    }
  }
  const xxg = mountLazyXiaoxianggang(
    {...indoorHost('xxg'), bodyFlag: 'xxgActive'},
    {eager: params.has('xxg'), veilFadeInMs: 80},
  )
  // 十字街四个楼梯井的地面版（与 B1 同一份几何），镜头进入 400m 内再加载（不论步行、开车还是飞行）。
  let szjStairsLoading: Promise<void> | null = null
  const ensureSzjStairs = () => {
    if (szjStairsLoading || Math.hypot(camera.position.x + 879.75, camera.position.z + 169.63) > 400) return
    szjStairsLoading = import('../shizijie/look/surface-stairwells')
      .then(mod => {
        scene.add(mod.createSurfaceStairwells().group)
      })
      .catch(error => {
        szjStairsLoading = null
        console.warn('Shizijie surface stairwells unavailable', error)
      })
  }
  const szj = mountLazyShizijie(
    {...indoorHost('szj', ensureSzjStairs), bodyFlag: 'szjActive'},
    {eager: params.has('szj')},
  )
  // IDOK-902: Liangjiang T2 arrivals hall, entered through doors 1–6 on the kerb or straight from the arrival film.
  const aptHall = mountLazyAirportHall(
    {...indoorHost('apt'), bodyFlag: 'aptActive'},
    {eager: params.has('apt'), worldScene: scene},
  )
  // IDOK-950: 桂林市人民医院 门急诊楼 (walk in through the forecourt doors); the 120 ambulance wakes a downed player here.
  const hospital = mountLazyHospital({...indoorHost('hosp'), bodyFlag: 'hospActive'}, {eager: params.has('hosp')})
  const exitIndoorForSurface = () => {
    if (xxg.isIndoor()) {
      const pt = xxg.abortToSurface()
      live.walker?.hold(false, 'indoor')
      live.walker?.showFigure(true)
      live.walker?.setViewBlend(null)
      return pt
    }
    if (szj.isIndoor()) {
      const pt = szj.abortToSurface()
      live.walker?.hold(false, 'indoor')
      live.walker?.showFigure(true)
      live.walker?.setViewBlend(null)
      return pt
    }
    if (aptHall.isIndoor()) {
      const pt = aptHall.abortToSurface()
      live.walker?.hold(false, 'indoor')
      live.walker?.showFigure(true)
      return pt
    }
    if (hospital.isIndoor()) {
      const pt = hospital.abortToSurface()
      live.walker?.hold(false, 'indoor')
      live.walker?.showFigure(true)
      return pt
    }
    return null
  }
  // 人在地下街时被地图传送、上车或起飞带走：室内画面必须让位并放开行人，否则困在室内画面里动不了（IDOK-610）。
  const leaveIndoorIfMoved = () => {
    if (
      live.switching ||
      live.surfaceTransitCount > 0 ||
      !(xxg.isIndoor() || szj.isIndoor() || aptHall.isIndoor() || hospital.isIndoor())
    )
      return
    if (
      live.walker?.active &&
      live.walker.vehicle === 'foot' &&
      indoorPose &&
      Math.hypot(live.walker.position.x - indoorPose.x, live.walker.position.z - indoorPose.z) < 3
    )
      return
    xxg.abandon()
    szj.abandon()
    aptHall.abandon()
    hospital.abandon()
    if (xxg.isIndoor() || szj.isIndoor() || aptHall.isIndoor() || hospital.isIndoor()) return
    live.walker?.hold(false, 'indoor')
    live.walker?.showFigure(true)
  }
  return {xxg, szj, aptHall, hospital, exitIndoorForSurface, leaveIndoorIfMoved}
}
