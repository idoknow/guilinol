/**
 * 出片着色器预热（12-09）：移动档平时不投影、不画倒影，第一次出片要现编「带太阳投影」与「倒影（线性输出）」
 * 着色器变体（Mac 上实测首拍 2–5 s，真机更久）。进园时趁票根幕还盖着，用 compileAsync 一并发起编译：
 * 有 KHR_parallel_shader_compile 时编译在驱动线程跑，主线程只付拼源码那一下；没有时驱动多半也后台编，最坏不过首拍照旧现编。
 * 桌面档平时就画阴影 + 倒影，变体本来就在，跳过。
 */
import * as THREE from 'three'
import type { ParkScene } from '../park/index.ts'
import { REFLECT_LAYER } from '../park/build.ts'

export interface PhotoWarmStats {
  readonly syncMs: number
  readonly readyMs: number
  readonly mirror: number
}

/** 只给 compile() 用的「子场景」：遍历指定网格，不带灯（灯取目标场景的）。 */
function subset(list: readonly THREE.Object3D[]): THREE.Scene {
  return {
    traverse(cb: (o: THREE.Object3D) => void) {
      for (const o of list) cb(o)
    },
    traverseVisible() {},
  } as unknown as THREE.Scene
}

function dummyTarget(xr: boolean, colorSpace: string): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, colorSpace: colorSpace as THREE.ColorSpace })
  if (xr) {
    rt.texture.internalFormat = 'RGBA8'
    ;(rt as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true
  }
  return rt
}

export function warmPhotoPrograms(renderer: THREE.WebGLRenderer, park: ParkScene): Promise<PhotoWarmStats> | null {
  if (park.tier === 'desktop') return null
  const scene = park.scene
  const sun = scene.getObjectByName('merryland-sun') as THREE.DirectionalLight | undefined
  if (!sun?.isDirectionalLight) return null
  const t0 = performance.now()
  const reflectCam = new THREE.PerspectiveCamera()
  reflectCam.layers.set(REFLECT_LAYER)
  const reflect: THREE.Object3D[] = []
  scene.traverse(o => {
    if (((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) && o.layers.test(reflectCam.layers)) reflect.push(o)
  })
  const sm = renderer.shadowMap
  const prev = { cast: sun.castShadow, enabled: sm.enabled, type: sm.type, target: renderer.getRenderTarget() }
  const xrRt = dummyTarget(true, renderer.outputColorSpace)
  const linRt = dummyTarget(false, THREE.LinearSRGBColorSpace)
  const jobs: Promise<unknown>[] = []
  try {
    sm.enabled = true
    sm.type = THREE.PCFShadowMap
    sun.castShadow = true
    // 出片主画面：离屏 XR 口径 = 屏幕同款输出，带太阳投影
    renderer.setRenderTarget(xrRt)
    jobs.push(renderer.compileAsync(scene, park.camera))
    // 出片倒影：线性输出，白天带投影 / 夜里不带
    renderer.setRenderTarget(linRt)
    jobs.push(renderer.compileAsync(subset(reflect), reflectCam, scene))
    sun.castShadow = false
    jobs.push(renderer.compileAsync(subset(reflect), reflectCam, scene))
  } finally {
    sun.castShadow = prev.cast
    sm.enabled = prev.enabled
    sm.type = prev.type
    renderer.setRenderTarget(prev.target)
    xrRt.dispose()
    linRt.dispose()
  }
  const syncMs = Math.round(performance.now() - t0)
  return Promise.all(jobs).then(() => ({ syncMs, readyMs: Math.round(performance.now() - t0), mirror: reflect.length }))
}

/** 进园时调用一次（不等结果）；DEV 下把耗时挂到 globalThis.__mldPhotoWarm。 */
export function startPhotoWarm(renderer: THREE.WebGLRenderer, park: ParkScene): void {
  let p: Promise<PhotoWarmStats> | null = null
  try {
    p = warmPhotoPrograms(renderer, park)
  } catch (err) {
    console.warn('Merryland photo warm failed', err)
  }
  p?.then(st => {
    if (import.meta.env?.DEV) (globalThis as { __mldPhotoWarm?: PhotoWarmStats }).__mldPhotoWarm = st
  }).catch(err => console.warn('Merryland photo warm failed', err))
}
