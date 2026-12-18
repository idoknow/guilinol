/** 后期：墨线描边 → 辉光 → 移轴（只 0 档）→ 调色 + 暗角 → 输出。不带辉光的档直接 renderer.render。 */
import * as THREE from 'three'
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js'
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js'
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js'
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js'
import {HorizontalTiltShiftShader} from 'three/examples/jsm/shaders/HorizontalTiltShiftShader.js'
import {VerticalTiltShiftShader} from 'three/examples/jsm/shaders/VerticalTiltShiftShader.js'

export interface Tier {
  ratio: number
  bloom: boolean
  shadow: number
  fx: boolean
  fps: number
  tilt: boolean
  density: number
  /** 画面最多多少百万像素：大屏、高像素比的屏按这个压像素比，不让 2 倍屏把显卡填满 */
  px: number
}

export const TIERS: Tier[] = [
  {ratio: 2, bloom: true, shadow: 2048, fx: true, fps: 60, tilt: true, density: 1, px: 4.4},
  {ratio: 2, bloom: true, shadow: 1024, fx: true, fps: 60, tilt: false, density: 0.85, px: 3.2},
  {ratio: 1.5, bloom: true, shadow: 1024, fx: true, fps: 60, tilt: false, density: 0.65, px: 2.2},
  {ratio: 1.5, bloom: false, shadow: 1024, fx: false, fps: 30, tilt: false, density: 0.4, px: 1.5},
  {ratio: 1.25, bloom: false, shadow: 0, fx: false, fps: 24, tilt: false, density: 0.25, px: 0.9},
]

/** 线性空间里调色：压一点青、抬暖高光、四角压暗。 */
const GradeShader = {
  uniforms: {
    tDiffuse: {value: null as THREE.Texture | null},
    uVig: {value: 0.42},
    uWarm: {value: 0},
    uSat: {value: 1.06},
    uCon: {value: 1},
    uAspect: {value: 1},
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVig, uWarm, uSat, uCon, uAspect;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(.2126, .7152, .0722));
      c.rgb = mix(vec3(l), c.rgb, uSat);
      // 绕中灰拉一点反差（Neutral 色调映射比 ACES 平）
      c.rgb = .18 * pow(max(c.rgb, 0.) / .18, vec3(uCon));
      // 暗部偏青墨，亮部偏暖
      float hi = smoothstep(.15, 1.2, l);
      c.rgb *= mix(vec3(.96, 1., 1.04), vec3(1.04 + uWarm * .04, 1., .94 - uWarm * .04), hi);
      vec2 p = (vUv - .5) * vec2(uAspect, 1.);
      float v = smoothstep(.95, .25, length(p) * 1.05);
      c.rgb *= mix(1. - uVig, 1., v);
      gl_FragColor = c;
    }`,
}

/**
 * 墨线：屏幕空间里 1/z 对平面是线性的，所以 1/z 的拉普拉斯只在前后断开的轮廓上大，坡面、地面不出线。
 * 乘回 z 换成相对量，远处慢慢淡掉，免得满山都是线。
 */
const InkShader = {
  uniforms: {
    tDiffuse: {value: null as THREE.Texture | null},
    tDepth: {value: null as THREE.Texture | null},
    uNear: {value: 1},
    uFar: {value: 1000},
    uPx: {value: new THREE.Vector2(1, 1)},
    uInk: {value: 1},
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse, tDepth;
    uniform float uNear, uFar, uInk;
    uniform vec2 uPx;
    varying vec2 vUv;
    float iz(vec2 uv) { return -1. / perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float m = iz(vUv);
      float l = iz(vUv - vec2(uPx.x, 0.)), r = iz(vUv + vec2(uPx.x, 0.));
      float d = iz(vUv - vec2(0., uPx.y)), u = iz(vUv + vec2(0., uPx.y));
      float z = 1. / max(m, 1e-6);
      float lap = (abs(l + r - 2. * m) + abs(u + d - 2. * m)) * z;
      float e = smoothstep(.035, .12, lap) * (1. - smoothstep(70., 240., z)) * uInk;
      c.rgb = mix(c.rgb, c.rgb * vec3(.26, .22, .2), e);
      gl_FragColor = c;
    }`,
}

/** 描边要读 RenderPass 刚写的那张深度：哪张缓冲是读缓冲每帧在变，所以渲染时现取 */
class InkPass extends ShaderPass {
  override render(
    r: THREE.WebGLRenderer,
    write: THREE.WebGLRenderTarget,
    read: THREE.WebGLRenderTarget,
    dt: number,
    mask: boolean,
  ): void {
    this.uniforms.tDepth.value = read.depthTexture
    super.render(r, write, read, dt, mask)
  }
}

export interface Post {
  render(): void
  setSize(w: number, h: number, ratio: number): void
  setTier(t: Tier): void
  /** 0 白天 … 1 夜：夜里辉光更强；vivid 0 大厅 … 1 棋盘里：提饱和、收暗角 */
  setMood(night: number, warm: number, vivid?: number): void
  /** 移轴力度 0–1：店里看桌上是满的，进了小世界收掉，画面干净 */
  setTilt(k: number): void
  dispose(): void
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  tier: Tier,
): Post {
  let composer: EffectComposer | null = null
  let bloom: UnrealBloomPass | null = null
  let grade: ShaderPass | null = null
  let tiltH: ShaderPass | null = null
  let tiltV: ShaderPass | null = null
  let ink: InkPass | null = null
  const passes: {dispose(): void}[] = []
  let W = 1,
    H = 1,
    R = 1
  let cur = tier
  let tiltK = 1

  function build(): void {
    const target = new THREE.WebGLRenderTarget(W * R, H * R, {
      type: THREE.HalfFloatType,
      // 像素比高了锯齿本来就细，2 倍采样够；1 倍屏才要 4 倍
      samples: R >= 1.4 ? 2 : 4,
      depthTexture: new THREE.DepthTexture(W * R, H * R),
    })
    composer = new EffectComposer(renderer, target)
    composer.setPixelRatio(R)
    composer.setSize(W, H)
    const base = new RenderPass(scene, camera)
    bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.36, 0.5, 0.9)
    ink = new InkPass(InkShader)
    composer.addPass(base)
    composer.addPass(ink)
    composer.addPass(bloom)
    passes.push(base, ink, bloom)
    if (cur.tilt) {
      tiltH = new ShaderPass(HorizontalTiltShiftShader)
      tiltV = new ShaderPass(VerticalTiltShiftShader)
      composer.addPass(tiltH)
      composer.addPass(tiltV)
      passes.push(tiltH, tiltV)
    }
    grade = new ShaderPass(GradeShader)
    composer.addPass(grade)
    const out = new OutputPass()
    composer.addPass(out)
    passes.push(grade, out)
    sizeTilt()
  }

  function drop(): void {
    for (const p of passes) p.dispose()
    passes.length = 0
    composer?.dispose()
    composer = null
    bloom = grade = tiltH = tiltV = ink = null
  }

  function sizeTilt(): void {
    if (grade) grade.uniforms.uAspect.value = W / H
    // 线宽约 1.3 个 CSS 像素，跟设备像素比无关
    ink?.uniforms.uPx.value.set(0.65 / W, 0.65 / H)
    if (!tiltH || !tiltV) return
    // 关到 0 就整段跳过，省两遍全屏模糊
    tiltH.enabled = tiltV.enabled = tiltK > 0
    tiltH.uniforms.h.value = (1.6 * tiltK) / (W * R)
    tiltV.uniforms.v.value = (1.6 * tiltK) / (H * R)
    // 对焦带略低于画面中线（镜头俯视，近处是画面下方）
    tiltH.uniforms.r.value = tiltV.uniforms.r.value = 0.46
  }

  return {
    render() {
      if (ink) {
        ink.uniforms.uNear.value = camera.near
        ink.uniforms.uFar.value = camera.far
      }
      if (composer) composer.render()
      else renderer.render(scene, camera)
    },
    setSize(w, h, ratio) {
      W = Math.max(1, w)
      H = Math.max(1, h)
      R = ratio
      if (!composer) {
        if (cur.bloom) build()
        return
      }
      composer.setPixelRatio(R)
      composer.setSize(W, H)
      bloom?.resolution.set(W, H)
      sizeTilt()
    },
    setTier(t) {
      const rebuild = t.bloom !== cur.bloom || t.tilt !== cur.tilt
      cur = t
      if (rebuild) {
        drop()
        if (t.bloom) build()
      }
    },
    setMood(night, warm, vivid = 0) {
      if (bloom) {
        bloom.strength = 0.3 + night * 0.32
        bloom.threshold = 0.9 - night * 0.18
        bloom.radius = 0.45 + night * 0.15
      }
      if (grade) {
        grade.uniforms.uVig.value = (0.36 + night * 0.18) * (1 - vivid * 0.55)
        grade.uniforms.uWarm.value = warm
        grade.uniforms.uSat.value = 1.06 - night * 0.1 + vivid * 0.14
        grade.uniforms.uCon.value = 1 + vivid * 0.08
      }
    },
    setTilt(k) {
      const nk = k < 0.02 ? 0 : k
      if (Math.abs(nk - tiltK) < 0.01 && (nk === 0) === (tiltK === 0)) return
      tiltK = nk
      sizeTilt()
    },
    dispose: drop,
  }
}
