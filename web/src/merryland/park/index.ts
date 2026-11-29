/**
 * 兴安灵湖乐满地园区：独立 Scene + Camera（不挂进主城场景图），上车时由 runtime 懒加载构建，返程即整体释放。
 *
 * 天空、雾、太阳与半球光全部读宿主同一份 env / atmo（宿主 updateAtmosphere 每帧先于 draw() 更新），
 * 园区与桂林市区同一时刻、同一天气、同一色调；夜场灯具按 env.night 渐亮。
 * 宿主渲染器保持 NoToneMapping（曝光由宿主每帧写入），这里不改任何渲染器全局状态。
 */
import * as THREE from 'three'
import { atmo, env } from '../../look/time'
import { sky } from '../../look/atmosphere'
import { MLD_PARK, MLD_PARK_Y, MLD_PLAYER, MLD_ZONE_LABEL, returnDoorPoint, type MldZoneId } from '../contract.ts'
import { zoneAt } from '../collision.ts'
import { disposeTree, glowScale, releaseTemplates, setNight, textureBytes, triangleBreakdown, triangleCount, type DisposeCounts } from '../kit.ts'
import { createBuild, finalize } from './build.ts'
import { buildLandscape, plantTrees } from './landscape.ts'
import { buildGate } from './gate.ts'
import { buildLake } from './lake.ts'
import { buildDream } from './dream.ts'
import { buildZones } from './zones.ts'
import { ParkPlayer, type ParkPose } from './player.ts'

export interface ParkFrameStats {
  calls: number
  triangles: number
}

export interface ParkScene {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly player: ParkPlayer
  /** 构建耗时（ms）。 */
  readonly buildMs: number
  /** 静态三角形总数（含实例），预算核对用。 */
  readonly staticTriangles: number
  /** 分项三角形数（网格名 → 三角形，降序；与 staticTriangles 同口径），预算排查用。 */
  triangleBreakdown(): ReadonlyArray<readonly [string, number]>
  readonly textureBytes: number
  /** 当前片区（4 Hz 刷新）。 */
  zone(): MldZoneId
  zoneName(): string
  /** 到返程大巴车门的水平距离（米）。 */
  returnDistance(): number
  pose(): ParkPose
  teleport(x: number, z: number, yaw?: number): ParkPose
  /** 推进动画与玩家（dt 秒）。 */
  step(dt: number): void
  /** 画一帧，返回本帧 draw call / 三角形。 */
  render(renderer: THREE.WebGLRenderer): ParkFrameStats
  /** 预编译着色器（换场遮罩期间调用，进园第一帧不卡）。 */
  warm(renderer: THREE.WebGLRenderer): Promise<void>
  dispose(): DisposeCounts
}

const SIZE = new THREE.Vector2()

export function createPark(): ParkScene {
  const t0 = performance.now()
  const scene = new THREE.Scene()
  scene.name = 'merryland-park'
  // 只为打开 USE_FOG：雾色、距离全部由共享的 atmo uniform 决定（look/atmosphere.ts）。
  scene.fog = new THREE.Fog(0x000000, 0, 1)

  const camera = new THREE.PerspectiveCamera(MLD_PLAYER.fovDeg, 16 / 9, 0.15, 3200)
  camera.name = 'merryland-camera'

  const dome = sky()
  dome.name = 'merryland-sky'
  scene.add(dome)

  const sun = new THREE.DirectionalLight(env.sunColor, env.sunPower)
  sun.name = 'merryland-sun'
  const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiPower)
  hemi.name = 'merryland-hemi'
  scene.add(sun, sun.target, hemi)

  const root = new THREE.Group()
  root.name = 'merryland-park-root'
  root.position.y = MLD_PARK_Y
  scene.add(root)

  // ── 构建（顺序有讲究：地形 → 片区 → 树最后种，避开所有铺装与建筑）──────
  const internal = createBuild(root)
  const b = internal.build
  const land = buildLandscape(b)
  const gate = buildGate(b)
  buildLake(b)
  buildDream(b)
  buildZones(b)
  plantTrees(b)
  finalize(internal)
  releaseTemplates()

  root.updateMatrixWorld(true)

  const glowMats = b.lit.filter(m => 'uScale' in m.uniforms)
  const staticTriangles = triangleCount(root)
  let texBytes = gate.bus.textureBytes
  for (const tex of b.textures) texBytes += textureBytes(tex)

  const player = new ParkPlayer(camera, b.extra)
  player.place(MLD_PARK.arrival.x, MLD_PARK.arrival.z, MLD_PARK.arrival.yaw)

  const buildMs = performance.now() - t0

  let currentZone: MldZoneId = zoneAt(player.x, player.z)
  let zoneClock = 0
  let lastNight = -1
  let lastGlow = -1
  let disposed = false

  // 夜场半球光保底：宿主夜间 hemi 约 0.85–1.25 且雨天再打折，园区建筑多为深色木构，
  // 这里只做「下限 + 轻微提亮冷蓝天光 / 暖地光」，不改宿主 env，城园色调仍一致。
  const NIGHT_SKY = new THREE.Color(0x66729a)
  const NIGHT_GROUND = new THREE.Color(0x5a4a3c)
  const syncLights = () => {
    sun.position.copy(env.sunDir).multiplyScalar(240)
    sun.target.position.set(0, 0, 0)
    sun.color.copy(env.sunColor)
    sun.intensity = env.sunPower
    const n = Math.min(1, Math.max(0, env.night))
    hemi.color.copy(env.hemiSky).lerp(NIGHT_SKY, n * 0.32)
    hemi.groundColor.copy(env.hemiGround).lerp(NIGHT_GROUND, n * 0.28)
    hemi.intensity = Math.max(env.hemiPower, 1.05 * n + env.hemiPower * (1 - n))
  }

  const syncNight = (night: number) => {
    if (Math.abs(night - lastNight) < 0.002) return
    lastNight = night
    setNight(b.lit, night)
    for (const e of b.emissive) e.mat.emissiveIntensity = e.day + (e.night - e.day) * night
  }

  return {
    scene,
    camera,
    player,
    buildMs,
    staticTriangles,
    triangleBreakdown: () => triangleBreakdown(root),
    textureBytes: texBytes,
    zone: () => currentZone,
    zoneName: () => MLD_ZONE_LABEL[currentZone].name,
    returnDistance() {
      const d = returnDoorPoint()
      return Math.hypot(player.x - d.x, player.z - d.z)
    },
    pose: () => player.pose(),
    teleport(x, z, yaw) {
      const p = player.place(x, z, yaw ?? player.yaw)
      currentZone = zoneAt(p.x, p.z)
      return p
    },
    step(dt) {
      if (disposed) return
      player.update(dt)
      zoneClock -= dt
      if (zoneClock <= 0) {
        zoneClock = 0.25
        currentZone = zoneAt(player.x, player.z)
      }
      const night = Math.min(1, Math.max(0, env.night))
      syncNight(night)
      land.water.update(night)
      const t = atmo.uTime.value as number
      for (const anim of b.animators) anim(t, dt, night)
    },
    render(renderer) {
      if (disposed) return { calls: 0, triangles: 0 }
      renderer.getSize(SIZE)
      const aspect = SIZE.y > 0 ? SIZE.x / SIZE.y : camera.aspect
      if (Math.abs(aspect - camera.aspect) > 1e-4) {
        camera.aspect = aspect
        camera.updateProjectionMatrix()
      }
      syncLights()
      dome.update()
      const gs = glowScale(renderer, camera)
      if (Math.abs(gs - lastGlow) > 0.01) {
        lastGlow = gs
        for (const m of glowMats) m.uniforms.uScale.value = gs
        gate.bus.setGlowScale(gs)
      }
      const info = renderer.info
      info.reset()
      renderer.render(scene, camera)
      return { calls: info.render.calls, triangles: info.render.triangles }
    },
    async warm(renderer) {
      if (disposed) return
      syncLights()
      dome.update()
      syncNight(Math.min(1, Math.max(0, env.night)))
      try {
        await renderer.compileAsync(scene, camera)
      } catch (err) {
        console.warn('Merryland shader warmup unavailable', err)
      }
    },
    dispose() {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      // 返程大巴自带的贴图与材质由它自己释放，先摘出整树，避免重复计数。
      gate.bus.group.removeFromParent()
      const busCounts = gate.bus.dispose()
      const counts = disposeTree(root, b.textures)
      dome.geometry.dispose()
      ;(dome.material as THREE.Material).dispose()
      scene.remove(dome, sun, sun.target, hemi)
      sun.dispose()
      hemi.dispose()
      b.lit.length = 0
      b.emissive.length = 0
      b.animators.length = 0
      b.textures.length = 0
      b.extra.length = 0
      glowMats.length = 0
      return {
        geometries: counts.geometries + busCounts.geometries + 1,
        materials: counts.materials + busCounts.materials + 1,
        textures: counts.textures + busCounts.textures,
      }
    },
  }
}
