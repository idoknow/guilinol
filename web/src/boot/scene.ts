// 主场景、相机、天空、雨、云、日光与半球光、画质档位（IDOK-1128 从 main.ts 拆出，创建顺序不变）。
import * as THREE from 'three'
import {syncCityUpgradeQuality} from '../city-upgrade/state'
import {sky} from '../look/atmosphere'
import {createClouds, type CloudFieldWithFollow} from '../look/clouds'
import {look} from '../look/config'
import {gfxState} from '../look/gfx-state'
import {createGuilinIbl} from '../look/ibl'
import {MAIN_DETAIL_LAYER} from '../look/mirror-layer'
import {rain} from '../look/rain'
import {WATER_LAYER} from '../look/water'
import type {RenderRangeMetrics} from '../render-range'
import {sessionMarkPass} from '../session-mark-pass'
import {freezeStatic} from '../static-freeze'
import {onPrefs, prefs} from '../ui/prefs'

export function createWorldScene(
  renderer: THREE.WebGLRenderer,
  params: URLSearchParams,
  initialMetrics: Pick<RenderRangeMetrics, 'fogHorizonTo'>,
) {
  renderer.toneMapping = THREE.NoToneMapping
  renderer.toneMappingExposure = look.exposure
  document.body.prepend(renderer.domElement)
  const camera = new THREE.PerspectiveCamera(55, 1, 1, Math.max(look.fogHorizonTo, initialMetrics.fogHorizonTo) + 1200)
  const scene = new THREE.Scene()
  scene.matrixAutoUpdate = false
  scene.fog = new THREE.Fog(look.hazeNear, 0, 1)
  const dome = sky(),
    drops = freezeStatic(rain())
  scene.add(dome, drops)
  // IDOK-真实世界：3D 体积感云场（实例化 puff 云团）。默认开启；关掉时用天空球的 2D fbm 云。
  const clouds3d = createClouds() as CloudFieldWithFollow
  scene.add(clouds3d)
  clouds3d.visible = prefs().realWorld.clouds3d
  onPrefs(value => {
    clouds3d.visible = value.realWorld.clouds3d
  })
  camera.layers.enable(WATER_LAYER)
  camera.layers.enable(MAIN_DETAIL_LAYER)
  const light = new THREE.DirectionalLight(look.sunColor, look.sunPower)
  light.position.set(...look.sunDirection)
  scene.add(light)
  const gfx = gfxState(params)
  syncCityUpgradeQuality(gfx.quality)
  if (params.has('debug')) Object.assign(window, {gfx})
  const drawMark = sessionMarkPass(renderer)
  renderer.info.autoReset = false
  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiPower)
  scene.add(hemi)
  const ibl = createGuilinIbl(renderer, scene)
  return {camera, scene, dome, drops, clouds3d, light, gfx, drawMark, hemi, ibl}
}
