/**
 * 出片阴影（12-09）：移动档平时不投影（太阳 castShadow = false、没有投影代理）。出片这一帧临时按桌面口径
 * （1024² PCF、半宽 60 m、视线前方 44 m 为中心）现画一张阴影图：簇近圈主体 / 桥 / 树直接投影，画完全部还原，
 * 阴影贴图随即释放。桌面档自己有阴影管线（park 出片态现画全量），这里不插手。夜里阴影本就淡出 → 不画。
 */
import * as THREE from 'three'

/** 与 core/park.ts 桌面阴影同口径。 */
const LEAD_M = 44
const SUN_DIST_M = 320
const SUN_MIN_Y = 0.16
const REACH_M = 60 * Math.SQRT2 + 40
/** 移动档直接拿主体投影的网格：簇近圈主体、桥、树（灌木除外）。 */
const CASTER_NAME = /:near:toon$|^mld-bridges:|^mld-trees-(?!bush)/

export type PhotoShadowMode = 'live' | 'photo' | 'off'

export interface PhotoShadows {
  readonly mode: PhotoShadowMode
  /** 每块出片前调用（当前渲染目标须已是离屏 RT）；只在第一次真画阴影图。 */
  prepass(renderer: THREE.WebGLRenderer): void
  end(): void
}

const NONE: PhotoShadows = { mode: 'off', prepass() {}, end() {} }
const LIVE: PhotoShadows = { mode: 'live', prepass() {}, end() {} }

const _fwd = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _c = new THREE.Vector3()
const _s = new THREE.Sphere()

export function beginPhotoShadows(scene: THREE.Scene, camera: THREE.Camera): PhotoShadows {
  const sun = scene.getObjectByName('merryland-sun') as THREE.DirectionalLight | undefined
  if (!sun?.isDirectionalLight || !(sun.shadow.intensity > 0)) return NONE
  if (typeof location !== 'undefined' && /[?&]mldPhotoShadow=0\b/.test(location.search)) return sun.castShadow ? LIVE : NONE
  if (sun.castShadow) return LIVE

  const prevPos = sun.position.clone()
  const prevTarget = sun.target.position.clone()
  _dir.subVectors(sun.position, sun.target.position)
  if (!(_dir.lengthSq() > 1e-8)) _dir.set(0.3, 1, 0.2)
  _dir.normalize()
  if (_dir.y < SUN_MIN_Y) {
    const h = Math.hypot(_dir.x, _dir.z) || 1
    const k = Math.sqrt(1 - SUN_MIN_Y * SUN_MIN_Y) / h
    _dir.set(_dir.x * k, SUN_MIN_Y, _dir.z * k)
  }
  camera.updateMatrixWorld()
  camera.getWorldDirection(_fwd)
  _fwd.y = 0
  if (_fwd.lengthSq() < 1e-8) _fwd.set(0, 0, -1)
  _fwd.normalize()
  camera.getWorldPosition(_c)
  _c.addScaledVector(_fwd, LEAD_M)
  const cx = _c.x
  const cz = _c.z

  const cast: THREE.Object3D[] = []
  scene.traverseVisible(o => {
    const m = o as THREE.Mesh
    if (!m.isMesh || m.castShadow || !CASTER_NAME.test(m.name)) return
    const g = m.geometry
    if (!g.boundingSphere) g.computeBoundingSphere()
    if (!g.boundingSphere) return
    _s.copy(g.boundingSphere).applyMatrix4(m.matrixWorld)
    if ((m as THREE.InstancedMesh).isInstancedMesh) {
      cast.push(m)
      m.castShadow = true
      return
    }
    if (Math.hypot(_s.center.x - cx, _s.center.z - cz) > REACH_M + _s.radius) return
    m.castShadow = true
    cast.push(m)
  })

  sun.target.position.set(cx, _c.y, cz)
  sun.position.copy(sun.target.position).addScaledVector(_dir, SUN_DIST_M)
  sun.target.updateMatrixWorld()
  sun.updateMatrixWorld()
  sun.castShadow = true

  // 阴影专用 pass 相机：远在地下、近远裁面 0.1 m 厚 → 颜色阶段什么都不画，只让 WebGLShadowMap 收集投影体（全图层）。
  const casterCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 0.2)
  casterCam.position.set(0, -1e6, 0)
  casterCam.lookAt(0, -2e6, 0)
  casterCam.layers.enableAll()
  casterCam.updateMatrixWorld()
  let drawn = false

  return {
    mode: 'photo',
    prepass(renderer) {
      if (drawn) return
      drawn = true
      const sm = renderer.shadowMap
      const prev = { enabled: sm.enabled, type: sm.type, autoUpdate: sm.autoUpdate, needsUpdate: sm.needsUpdate }
      sm.enabled = true
      sm.type = THREE.PCFShadowMap
      sm.autoUpdate = false
      sm.needsUpdate = true
      try {
        renderer.render(scene, casterCam)
      } finally {
        sm.enabled = prev.enabled
        sm.type = prev.type
        sm.autoUpdate = prev.autoUpdate
        sm.needsUpdate = prev.needsUpdate
      }
    },
    end() {
      for (const o of cast) o.castShadow = false
      cast.length = 0
      sun.castShadow = false
      sun.position.copy(prevPos)
      sun.target.position.copy(prevTarget)
      sun.target.updateMatrixWorld()
      sun.updateMatrixWorld()
      // 阴影图显存出片后即还（下次出片 WebGLShadowMap 自动重建）
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    },
  }
}
