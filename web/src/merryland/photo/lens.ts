/**
 * 票根人像镜头景深（12-09 v2）：对焦在人，背景与前景按「与焦平面的距离 / 距离」渐虚，像长焦大光圈人像。
 *
 * - 弥散图（CoC）：出片同一机位、同一取景，低分辨率再画一遍场景只为深度（深度贴图，材质照旧 → 与正片同一套着色器程序），
 *   一个全屏片元按透视深度算弥散 0..1 读回（照片宽 1/6 左右，几毫秒）。
 * - 合成全在 2D 画布（GPU 合成，不逐像素跑 JS）：照片按弥散做透明度 → 逐级缩小再放大成两档模糊（中 / 强），
 *   各自按弥散分段做蒙版叠回原片。模糊源按弥散加权，焦内的人不会晕进背景（不起光边）。
 * - 模糊半径按照片内容宽度定（与出片档位无关）：电脑 2.25× 与手机 1× 同一张景深。
 */
import * as THREE from 'three'
import type {ParkScene} from '../park/index.ts'
import type {PhotoPlan} from './plan.ts'

/** 景深参数：弥散 = clamp(K·|z − f| / z)；中档 / 强档模糊缩到的宽度（像素，越小越虚）。 */
export const LENS = {k: 1, cocW: 480, midW: 420, farW: 150} as const

/** 透视深度 → 弥散（与片元同一公式，单测用）。 */
export function cocAt(dist: number, focus: number, k: number = LENS.k): number {
  if (!(dist > 0) || !(focus > 0)) return 1
  return Math.min(1, Math.max(0, (k * Math.abs(dist - focus)) / dist))
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uK;
varying vec2 vUv;
void main() {
  float d = texture2D(tDepth, vUv).x;
  float coc = 1.0;
  if (d < 1.0) {
    float z = -perspectiveDepthToViewZ(d, uNear, uFar);
    coc = clamp(uK * abs(z - uFocus) / max(z, 1e-3), 0.0, 1.0);
  }
  gl_FragColor = vec4(coc, coc, coc, 1.0);
}`

/**
 * 弥散图（同步，须在人像机位还原前调用）：返回低分辨率单通道（0..255，自上而下行序），失败返回 null。
 * 相机按出片取景（crop）设 setViewOffset，画完原样还原。
 */
export function cocMap(
  renderer: THREE.WebGLRenderer,
  park: ParkScene,
  plan: PhotoPlan,
  view: THREE.Vector2,
  focus: number,
): {readonly w: number; readonly h: number; readonly data: Uint8Array} | null {
  const camera = park.camera
  const {crop} = plan
  const w = Math.max(32, Math.min(LENS.cocW, Math.round(crop.w)))
  const h = Math.max(16, Math.round((w * crop.h) / crop.w))
  const depth = new THREE.DepthTexture(w, h)
  const rt = new THREE.WebGLRenderTarget(w, h, {
    depthBuffer: true,
    stencilBuffer: false,
    depthTexture: depth,
    colorSpace: renderer.outputColorSpace as THREE.ColorSpace,
    generateMipmaps: false,
  })
  rt.texture.internalFormat = 'RGBA8'
  // 与 shoot.ts 同口径：标成 XR 目标 → 复用屏幕那套着色器程序，不触发重编译
  ;(rt as unknown as {isXRRenderTarget: boolean}).isXRRenderTarget = true
  const out = new THREE.WebGLRenderTarget(w, h, {depthBuffer: false, stencilBuffer: false, generateMipmaps: false})
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      tDepth: {value: depth},
      uNear: {value: camera.near},
      uFar: {value: camera.far},
      uFocus: {value: focus},
      uK: {value: LENS.k},
    },
    depthTest: false,
    depthWrite: false,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
  quad.frustumCulled = false
  const qScene = new THREE.Scene()
  qScene.add(quad)
  const qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const prevTarget = renderer.getRenderTarget()
  const prevView = camera.view?.enabled ? {...camera.view} : null
  const prevAuto = renderer.shadowMap.autoUpdate
  try {
    camera.setViewOffset(view.x, view.y, crop.x, crop.y, crop.w, crop.h)
    renderer.shadowMap.autoUpdate = false
    renderer.setRenderTarget(rt)
    renderer.clear()
    renderer.render(park.scene, camera)
    renderer.setRenderTarget(out)
    renderer.render(qScene, qCam)
    const buf = new Uint8Array(w * h * 4)
    renderer.readRenderTargetPixels(out, 0, 0, w, h, buf)
    const data = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4
      const dst = y * w
      for (let x = 0; x < w; x++) data[dst + x] = buf[src + x * 4]!
    }
    return {w, h, data}
  } catch {
    return null
  } finally {
    renderer.shadowMap.autoUpdate = prevAuto
    if (prevView)
      camera.setViewOffset(
        prevView.fullWidth,
        prevView.fullHeight,
        prevView.offsetX,
        prevView.offsetY,
        prevView.width,
        prevView.height,
      )
    else camera.clearViewOffset()
    renderer.setRenderTarget(prevTarget)
    rt.dispose()
    depth.dispose()
    out.dispose()
    mat.dispose()
    quad.geometry.dispose()
  }
}

function canvas2d(w: number, h: number): {c: HTMLCanvasElement; x: CanvasRenderingContext2D} | null {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  const x = c.getContext('2d')
  if (!x) return null
  x.imageSmoothingEnabled = true
  x.imageSmoothingQuality = 'high'
  return {c, x}
}

const drop = (...cs: (HTMLCanvasElement | null | undefined)[]) => {
  for (const c of cs) {
    if (!c) continue
    c.width = 0
    c.height = 0
  }
}

/** 蒙版小画布：alpha = f(弥散)。 */
function maskOf(coc: {w: number; h: number; data: Uint8Array}, f: (c: number) => number): HTMLCanvasElement | null {
  const m = canvas2d(coc.w, coc.h)
  if (!m) return null
  const img = m.x.createImageData(coc.w, coc.h)
  const d = img.data
  for (let i = 0; i < coc.data.length; i++) {
    const a = Math.round(255 * Math.min(1, Math.max(0, f(coc.data[i]! / 255))))
    const j = i * 4
    d[j] = 255
    d[j + 1] = 255
    d[j + 2] = 255
    d[j + 3] = a
  }
  m.x.putImageData(img, 0, 0)
  return m.c
}

/** 逐级减半缩到 ≤ toW 宽，再逐级放大回 (w, h)：级联双线性 ≈ 平滑高斯。 */
function blurTo(src: HTMLCanvasElement, toW: number, w: number, h: number): HTMLCanvasElement | null {
  const chain: HTMLCanvasElement[] = []
  let cur = src
  let cw = src.width
  let ch = src.height
  while (cw > toW) {
    cw = Math.max(toW, Math.round(cw / 2))
    ch = Math.max(2, Math.round((cw * src.height) / src.width))
    const n = canvas2d(cw, ch)
    if (!n) break
    n.x.drawImage(cur, 0, 0, cw, ch)
    chain.push(n.c)
    cur = n.c
  }
  for (let i = chain.length - 2; i >= -1; i--) {
    const tw = i >= 0 ? chain[i]!.width : w
    const th = i >= 0 ? chain[i]!.height : h
    if (i < 0) {
      const n = canvas2d(tw, th)
      if (!n) break
      n.x.drawImage(cur, 0, 0, tw, th)
      drop(...chain)
      return n.c
    }
    const t = chain[i]!.getContext('2d')
    if (!t) break
    t.clearRect(0, 0, tw, th)
    t.drawImage(cur, 0, 0, tw, th)
    cur = chain[i]!
  }
  drop(...chain)
  return null
}

/** 照片就地加景深；失败返回 false（原片不动）。 */
export function applyLens(photo: HTMLCanvasElement, coc: {w: number; h: number; data: Uint8Array}): boolean {
  const W = photo.width
  const H = photo.height
  const ctx = photo.getContext('2d')
  if (!ctx || W < 8 || H < 8) return false
  // 在半分辨率上做加权模糊与蒙版（模糊层本就软，省一半显存 / 时间），最后放大叠回
  const hw = Math.round(W / 2)
  const hh = Math.round(H / 2)
  const weight = maskOf(coc, c => c)
  const midMask = maskOf(coc, c => c * 2.2)
  const farMask = maskOf(coc, c => (c - 0.42) * 2)
  let src: ReturnType<typeof canvas2d> = null
  let mid: HTMLCanvasElement | null = null
  let far: HTMLCanvasElement | null = null
  try {
    if (!weight || !midMask || !farMask) return false
    src = canvas2d(hw, hh)
    if (!src) return false
    src.x.drawImage(photo, 0, 0, hw, hh)
    src.x.globalCompositeOperation = 'destination-in'
    src.x.drawImage(weight, 0, 0, hw, hh)
    mid = blurTo(src.c, LENS.midW, hw, hh)
    far = blurTo(src.c, LENS.farW, hw, hh)
    if (!mid || !far) return false
    for (const [layer, mask] of [
      [mid, midMask],
      [far, farMask],
    ] as const) {
      const lx = layer.getContext('2d')
      if (!lx) return false
      lx.globalCompositeOperation = 'destination-in'
      lx.imageSmoothingQuality = 'high'
      lx.drawImage(mask, 0, 0, hw, hh)
      ctx.save()
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(layer, 0, 0, W, H)
      ctx.restore()
    }
    return true
  } catch {
    return false
  } finally {
    drop(weight, midMask, farMask, src?.c, mid, far)
  }
}
