/**
 * 拍票根超高画质出片（12-09）：离屏单独渲染一帧，屏幕上的实时画面不闪、不换档。
 *
 * - 取景 = 实时画面正中按票根照片比例裁的那一块（与旧版居中裁画布同构图），按出片档位 2× → 1.5× → 1× 出
 *   （2× 照片 2070×2738，宽 ≥ 2048）；相机 setViewOffset 分块渲进一张 MSAA 离屏 RT（单块 ≤ 1024²，显存封顶），
 *   逐块读回拼成整张照片；超采样 + MSAA 4× 抗锯齿。
 * - 出片态：园区自适应暂停（像素比 / 特效 / 人群不动）、倒影移动档也画、取景内远看代理换回本体、阴影现画
 *   （移动档临时开太阳投影）、点精灵辉光按出片分辨率换算尺寸；画完逐项还原，RT / 阴影图 / 倒影贴图当场释放。
 * - 显存不够（GL OUT_OF_MEMORY / 画布分配失败）自动降一档重来；三档都不行返回 null（调用方回落旧版截屏）。
 * - 离屏 RT 标成 XR 目标：着色器输出与屏幕同色彩空间、同色调映射 → 复用屏幕那套着色器程序，不触发重编译。
 */
import * as THREE from 'three'
import type { ParkScene } from '../park/index.ts'
import { PHOTO_LEVELS, TILE_MAX, planPhoto, startLevelIndex, type PhotoPlan } from './plan.ts'
import { beginPhotoShadows, type PhotoShadowMode } from './shadow.ts'

export interface PhotoStats {
  readonly level: number
  readonly w: number
  readonly h: number
  readonly tiles: number
  readonly tile: readonly [number, number]
  readonly samples: number
  readonly shadows: PhotoShadowMode
  readonly renderMs: number
  readonly fallbacks: readonly string[]
}

export interface PhotoShot {
  /** 整张照片（2D 画布，用完请 releaseCanvas）。 */
  readonly canvas: HTMLCanvasElement
  readonly plan: PhotoPlan
  readonly stats: PhotoStats
}

class PhotoFail extends Error {}

/** 立即还掉画布位图内存（iOS 上大画布不手动清会拖很久才回收）。 */
export function releaseCanvas(c: HTMLCanvasElement | null | undefined): void {
  if (!c) return
  c.width = 0
  c.height = 0
}

type HeightHost = HTMLCanvasElement & { height: number }

/** 出片期间让读画布高度换算点精灵 / 辉光尺寸的代码（kit.glowScale、festival-mood）按出片分辨率算。 */
function overrideHeight(canvas: HTMLCanvasElement, h: number): () => void {
  const proto = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height')
  if (!proto?.get || !proto.set || Object.prototype.hasOwnProperty.call(canvas, 'height')) return () => {}
  Object.defineProperty(canvas, 'height', {
    configurable: true,
    get: () => h,
    set: (v: number) => proto.set!.call(canvas, v),
  })
  return () => {
    delete (canvas as Partial<HeightHost>).height
  }
}

function renderPlan(renderer: THREE.WebGLRenderer, park: ParkScene, plan: PhotoPlan, view: THREE.Vector2, samples: number): { canvas: HTMLCanvasElement; shadows: PhotoShadowMode } {
  const gl = renderer.getContext()
  const camera = park.camera
  const { crop, outW, outH, grid } = plan
  /** CSS 像素 / 出片像素。 */
  const k = crop.w / outW

  const out = document.createElement('canvas')
  out.width = outW
  out.height = outH
  const c2d = out.getContext('2d')
  if (!c2d || out.width !== outW) {
    releaseCanvas(out)
    throw new PhotoFail('canvas')
  }
  let ok = false
  const rt = new THREE.WebGLRenderTarget(grid.tw, grid.th, {
    samples,
    depthBuffer: true,
    stencilBuffer: false,
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: renderer.outputColorSpace as THREE.ColorSpace,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  })
  rt.texture.name = 'mld-photo'
  // 线性存储、着色器按屏幕口径编码（见文件头）：读回的就是屏幕同款 sRGB 字节
  rt.texture.internalFormat = 'RGBA8'
  ;(rt as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true

  const prevTarget = renderer.getRenderTarget()
  const prevView = camera.view?.enabled ? { ...camera.view } : null
  const restoreHeight = overrideHeight(renderer.domElement, Math.round(view.y / k))
  camera.setViewOffset(view.x, view.y, crop.x, crop.y, crop.w, crop.h)
  const endPhoto = park.beginPhoto({ mirrorPx: [Math.round(grid.tw * 0.6), Math.round(grid.th * 0.6)] })
  const shadows = beginPhotoShadows(park.scene, camera)
  try {
    const buf = new Uint8Array(grid.tw * grid.th * 4)
    const img = c2d.createImageData(grid.tw, grid.th)
    const row = grid.tw * 4
    gl.getError()
    for (const t of grid.tiles) {
      camera.setViewOffset(view.x, view.y, crop.x + t.x * k, crop.y + t.y * k, grid.tw * k, grid.th * k)
      renderer.setRenderTarget(rt)
      shadows.prepass(renderer)
      renderer.clear()
      park.render(renderer)
      const err = gl.getError()
      if (gl.isContextLost()) throw new PhotoFail('context-lost')
      if (err === gl.OUT_OF_MEMORY) throw new PhotoFail('oom')
      renderer.readRenderTargetPixels(rt, 0, 0, grid.tw, grid.th, buf)
      // GL 行序自下而上 → 画布自上而下
      const dst = img.data
      for (let y = 0; y < grid.th; y++) dst.set(buf.subarray((grid.th - 1 - y) * row, (grid.th - y) * row), y * row)
      c2d.putImageData(img, t.x, t.y, 0, 0, t.w, t.h)
    }
    ok = true
    return { canvas: out, shadows: shadows.mode }
  } finally {
    shadows.end()
    if (prevView) camera.setViewOffset(prevView.fullWidth, prevView.fullHeight, prevView.offsetX, prevView.offsetY, prevView.width, prevView.height)
    else camera.clearViewOffset()
    endPhoto()
    restoreHeight()
    renderer.setRenderTarget(prevTarget)
    rt.dispose()
    if (!ok) releaseCanvas(out)
  }
}

/**
 * 同步出一张照片（调用方负责在这之前给出快门反馈、之后合成票根）。
 * 失败（三档都显存不够 / 上下文丢失）返回 null，画面与园区状态照样还原。
 */
export function shootPhoto(renderer: THREE.WebGLRenderer, park: ParkScene): PhotoShot | null {
  const gl = renderer.getContext()
  if (gl.isContextLost()) return null
  const t0 = performance.now()
  const view = renderer.getSize(new THREE.Vector2())
  if (view.x < 2 || view.y < 2) return null
  const caps = renderer.capabilities
  const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 2048
  const tileMax = Math.max(256, Math.min(TILE_MAX, caps.maxTextureSize, maxRb))
  const samples = Math.min(4, caps.maxSamples || 0)
  const mem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined
  const fallbacks: string[] = []
  park.pauseAdaptive()
  try {
    for (let i = startLevelIndex(mem); i < PHOTO_LEVELS.length; i++) {
      const plan = planPhoto(view.x, view.y, PHOTO_LEVELS[i]!, tileMax)
      try {
        const { canvas, shadows } = renderPlan(renderer, park, plan, view, samples)
        return {
          canvas,
          plan,
          stats: {
            level: plan.level,
            w: plan.outW,
            h: plan.outH,
            tiles: plan.grid.tiles.length,
            tile: [plan.grid.tw, plan.grid.th],
            samples,
            shadows,
            renderMs: Math.round(performance.now() - t0),
            fallbacks,
          },
        }
      } catch (err) {
        fallbacks.push(`${plan.level}x:${err instanceof Error ? err.message : String(err)}`)
        if (gl.isContextLost()) return null
      }
    }
    return null
  } finally {
    park.resumeAdaptive()
  }
}
