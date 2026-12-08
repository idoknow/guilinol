// env 系统的天气推进与大气展示（城市时钟、天气混合、日光、半球光、曝光、云与雨）。IDOK-1128 从 main.ts 拆出；
// 开场循环和主循环的 env 槽都调用这里。
import type * as THREE from 'three'
import {worldNow} from '../global-time'
import type {sky} from '../look/atmosphere'
import {windowLight} from '../look/buildings'
import type {CloudFieldWithFollow} from '../look/clouds'
import type {GuilinIbl} from '../look/ibl'
import {syncMaterialOverhaulEnv} from '../look/material-overhaul'
import type {rain} from '../look/rain'
import {isSkyOverhaulEnabled, syncSkyOverhaulEnv} from '../look/sky-overhaul'
import {atmo, env, evaluate} from '../look/time'
import type {skyClock} from '../ui/sky'

export function createAtmosphere({
  clock,
  light,
  hemi,
  renderer,
  clouds3d,
  camera,
  dome,
  drops,
  ibl,
}: {
  clock: ReturnType<typeof skyClock>
  light: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  renderer: THREE.WebGLRenderer
  clouds3d: CloudFieldWithFollow
  camera: THREE.Camera
  dome: ReturnType<typeof sky>
  drops: ReturnType<typeof rain>
  ibl?: GuilinIbl
}) {
  function advanceWeather(elapsed: number) {
    clock.tick(elapsed / 1000)
    evaluate(clock.hour, clock.weather, 1 - Math.exp(-elapsed / clock.blendMs))
  }
  function presentAtmosphere(now: number, elapsed: number) {
    atmo.uTime.value = now / 1000
    light.position.copy(light.target.position).addScaledVector(env.sunDir, 240)
    light.color.copy(env.sunColor)
    light.intensity = env.sunPower
    hemi.color.copy(env.hemiSky)
    hemi.groundColor.copy(env.hemiGround)
    hemi.intensity = env.hemiPower
    renderer.toneMappingExposure = env.exposure
    windowLight.value = env.night
    syncMaterialOverhaulEnv()
    ibl?.update(camera.position.y)
    syncSkyOverhaulEnv(worldNow(), camera.position.y)
    if (clouds3d.visible) {
      clouds3d.update(elapsed / 1000)
      clouds3d.follow(camera)
      dome.update(isSkyOverhaulEnabled() ? 1.0 : 0.28) // AAA 体积云天空满额渲染，原版模式仍让位 3D 云团
    } else dome.update()
    drops.update()
  }
  return {advanceWeather, presentAtmosphere}
}
