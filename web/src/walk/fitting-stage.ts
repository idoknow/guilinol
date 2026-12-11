import * as THREE from 'three'
import {atmo} from '../look/time'
import {resetCharacterLight, setCharacterLight, type CharacterLightSettings} from './character-light'

export type FittingTabId = 'presets' | 'top' | 'bottom' | 'shoes' | 'hat' | 'bag' | string
export type FittingViewPreset = 'front' | 'back' | 'reset'
export type FittingStageMode = 'shop' | 'wardrobe'

interface FramingPreset {
  readonly focusY: number
  readonly spanY: number
  readonly spanX: number
  readonly pitch: number
  readonly preferredYaw?: number
}

export interface FittingStageOpenOptions {
  readonly soleOffset: number
  readonly mode: FittingStageMode
  readonly initialTab?: FittingTabId
  readonly stageEl?: HTMLElement | null
  readonly reducedMotion?: boolean
  readonly onFacingChange?: (facingBack: boolean) => void
}

export interface FittingStageProbe {
  readonly active: boolean
  readonly mode: FittingStageMode | null
  readonly tab: FittingTabId
  readonly subjectYaw: number
  readonly pitch: number
  readonly zoomScale: number
  readonly focusY: number
  readonly dist: number
  readonly cameraPos: [number, number, number]
  readonly inFittingScene: boolean
  readonly peerCount: number
}

export interface FittingStageHandle {
  open(subject: THREE.Object3D, opts: FittingStageOpenOptions): void
  close(restoreParent: THREE.Object3D): void
  isActive(): boolean
  isFacingBack(): boolean
  setTab(tab: FittingTabId): void
  drag(dx: number, dy: number): void
  zoom(delta: number): void
  turnTo(preset: FittingViewPreset): void
  pulseSwap(): void
  refreshSubject(soleOffset: number): void
  update(dt: number): void
  render(renderer: THREE.WebGLRenderer): boolean
  getProbe(): FittingStageProbe
  /** Backdrop grade for a street-snap brief (`null` = the plain boutique studio); eased over ~0.4 s. */
  setMood(mood: FittingMood | null): void
  /** Camera shake impulse 0..1 (shutter, decays in ~0.25 s). */
  kick(strength: number): void
  /** Hands the canvas to `cb` right after the next studio frame is drawn (same task: the drawing buffer is intact). */
  captureNext(cb: (canvas: HTMLCanvasElement) => void): void
  /** Compiles `object`'s programs for this studio (lights, no fog, no tone mapping) without stalling a frame. */
  precompile(object: THREE.Object3D): Promise<boolean>
  dispose(): void
}

export interface FittingMood {
  /** Multiplies the backdrop (linear). */
  readonly tint: string
  /** Light added where the studio wash falls. */
  readonly wash: string
}

const FRONT_YAW = 0.28
const BACK_YAW = Math.PI - 0.56
const MIN_PITCH = -0.10
const MAX_PITCH = 0.52
const MIN_ZOOM = 0.56
const MAX_ZOOM = 1.38
const FOV_DEG = 30
const TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(FOV_DEG * 0.5))

/** True-color boutique studio lighting: daylight-neutral highlights + crisp pale rim so dark garments and backpacks read cleanly. */
export const FITTING_LIGHT: Readonly<CharacterLightSettings> = Object.freeze({
  keyFrom: [-0.42, 0.78, -0.52] as THREE.Vector3Tuple,
  rim: 0.52,
  rimColor: '#e4f0ec',
  rimFrom: [0.42, 0.44, 0.80] as THREE.Vector3Tuple,
  shade: '#c9d0d2',
  lit: '#fffaf2',
  contrast: 0.23,
  sheen: 0.34,
  level: 1.0,
})

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}
`

const MOOD_GLSL = /* glsl */ `
uniform vec3 uMoodTint, uMoodWash;
uniform float uMoodAmt;
vec3 moodGrade(vec3 col, float glow) {
  // tint 定整体时段（夜里压成藏青），wash 只在灯位附近给一圈光，不铺满整面墙
  return mix(col, col * uMoodTint * 1.15 + uMoodWash * glow * 0.25, uMoodAmt);
}
`

export function resolveFittingFraming(tab: FittingTabId, crownHeight: number): FramingPreset {
  const h = THREE.MathUtils.clamp(Number.isFinite(crownHeight) ? crownHeight : 1.72, 1.45, 2.05)
  switch (tab) {
    case 'hat':
      return {
        focusY: h - 0.28,
        spanY: 0.96,
        spanX: 0.72,
        pitch: 0.05,
        preferredYaw: FRONT_YAW,
      }
    case 'top':
      return {
        focusY: h * 0.50,
        spanY: h + 0.38,
        spanX: 1.04,
        pitch: 0.07,
        preferredYaw: FRONT_YAW,
      }
    case 'bottom':
      return {
        focusY: h * 0.48,
        spanY: h + 0.38,
        spanX: 1.04,
        pitch: 0.09,
      }
    case 'shoes':
      return {
        focusY: 0.36,
        spanY: 1.16,
        spanX: 0.84,
        pitch: 0.15,
      }
    case 'bag':
      return {
        focusY: h * 0.50,
        spanY: h + 0.38,
        spanX: 1.04,
        pitch: 0.08,
        preferredYaw: BACK_YAW,
      }
    default:
      return {
        focusY: h * 0.49,
        spanY: h + 0.48,
        spanX: 1.08,
        pitch: 0.08,
        preferredYaw: FRONT_YAW,
      }
  }
}

export interface SafeViewportRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface FittingCameraSolution {
  readonly dist: number
  readonly offsetX: number
  readonly offsetY: number
  readonly safeW: number
  readonly safeH: number
}

/**
 * Pure framing math: centers the character inside the unobstructed safe rectangle of `.shop-stage`
 * (excluding `.shop-drawer`, `.shop-stage-top`, and `.shop-stage-foot`) on desktop, portrait phone, and landscape phone.
 */
export function solveFittingCameraFrame(
  viewW: number,
  viewH: number,
  safe: SafeViewportRect,
  spanY: number,
  spanX: number,
  zoomScale: number,
): FittingCameraSolution {
  const W = Math.max(1, viewW)
  const H = Math.max(1, viewH)
  const left = THREE.MathUtils.clamp(safe.left, 0, W - 1)
  const right = THREE.MathUtils.clamp(safe.right, left + 1, W)
  const top = THREE.MathUtils.clamp(safe.top, 0, H - 1)
  const bottom = THREE.MathUtils.clamp(safe.bottom, top + 1, H)
  const safeW = Math.max(80, right - left)
  const safeH = Math.max(80, bottom - top)
  const cx = left + (right - left) * 0.5
  const cy = top + (bottom - top) * 0.5
  const fracH = THREE.MathUtils.clamp(safeH / H, 0.18, 1)
  const fracW = THREE.MathUtils.clamp(safeW / W, 0.18, 1)
  const aspect = W / H
  const distH = (spanY * 0.5) / (TAN_HALF_FOV * fracH)
  const distW = (spanX * 0.5) / (TAN_HALF_FOV * aspect * fracW)
  const dist = THREE.MathUtils.clamp(Math.max(distH, distW) * zoomScale, 1.15, 28)
  return {
    dist,
    offsetX: W * 0.5 - cx,
    offsetY: H * 0.5 - cy,
    safeW,
    safeH,
  }
}

function shortestAngleTarget(current: number, target: number): number {
  let delta = ((target - current + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI
  if (delta < -Math.PI) delta += Math.PI * 2
  return current + delta
}

function measureCrownHeight(subject: THREE.Object3D): number {
  subject.updateMatrixWorld(true)
  const hair = subject.getObjectByName('creator-hair')
  if (hair) {
    const hairBox = new THREE.Box3().setFromObject(hair)
    if (!hairBox.isEmpty() && Number.isFinite(hairBox.max.y) && hairBox.max.y > 1.2) {
      return THREE.MathUtils.clamp(hairBox.max.y, 1.45, 2.05)
    }
  }
  const box = new THREE.Box3().setFromObject(subject)
  if (!box.isEmpty() && Number.isFinite(box.max.y) && box.max.y > 1.2) {
    return THREE.MathUtils.clamp(box.max.y, 1.45, 2.05)
  }
  return 1.72
}

/**
 * Isolated per-player 3D boutique fitting room (`web/src/walk/fitting-stage.ts`).
 *
 * Renders on the existing `WebGLRenderer` (zero extra WebGL context, zero extra `requestAnimationFrame`),
 * completely bypassing the shared world scene, multiplayer peers, street guardrails, and outdoor night/fog.
 */
export function createFittingStage(): FittingStageHandle {
  const scene = new THREE.Scene()
  scene.name = 'fitting-room-scene'
  scene.fog = null

  const camera = new THREE.PerspectiveCamera(FOV_DEG, 16 / 9, 0.08, 180)
  camera.name = 'fitting-room-camera'

  // Neutral studio lighting for MeshStandardMaterial accessories (hats/bags/hair) — zero shadows, zero world lights.
  const hemi = new THREE.HemisphereLight(0xfffcf6, 0x9aa9a4, 1.85)
  const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.75)
  keyLight.position.set(-2.6, 4.8, -3.4)
  scene.add(hemi, keyLight)

  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  const keep = <G extends THREE.BufferGeometry, M extends THREE.Material>(g: G, m: M) => {
    geometries.push(g)
    materials.push(m)
    return new THREE.Mesh(g, m)
  }

  const uWarmth = {value: 1}
  const uPulse = {value: 0}
  const uAccent = {value: new THREE.Color('#c49a4a')}
  // Boutique street-snap moods: a grade on the cyclorama / floor / screen only — garments keep true colour.
  const mood = {
    uMoodTint: {value: new THREE.Color(1, 1, 1)},
    uMoodWash: {value: new THREE.Color(0, 0, 0)},
    uMoodAmt: {value: 0},
  }
  const moodTint = new THREE.Color(1, 1, 1)
  const moodWash = new THREE.Color(0, 0, 0)
  let moodTarget = 0

  // 1. Seamless warm ink-celadon boutique cyclorama dome (zero hard horizon line; harmonizes with 山水印 --ui-surface #16211e)
  const backdropMat = new THREE.ShaderMaterial({
    uniforms: {
      uWarmth,
      uAccent,
      ...mood,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader:
      NOISE_GLSL +
      /* glsl */ `
      uniform float uWarmth;
      uniform vec3 uAccent;
`+MOOD_GLSL+/* glsl */`
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        // Warm ink-jade plaster palette matched to 山水印 (#16211e perimeter, warm stone-celadon cyclorama center).
        vec3 topCol = mix(vec3(0.068, 0.106, 0.098), vec3(0.082, 0.114, 0.104), uWarmth);
        vec3 midCol = mix(vec3(0.112, 0.164, 0.152), vec3(0.148, 0.178, 0.162), uWarmth);
        vec3 lowCol = mix(vec3(0.082, 0.122, 0.114), vec3(0.106, 0.132, 0.120), uWarmth);
        float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        // Continuous smooth curve across the horizon (zero sharp break)
        vec3 col = mix(lowCol, midCol, smoothstep(0.18, 0.54, h));
        col = mix(col, topCol, smoothstep(0.56, 0.95, h));

        // Soft warm studio cove spotlight centered behind the fitting plinth (+Z direction)
        vec3 wallCenter = normalize(vec3(0.0, 0.10, 1.0));
        float spot = max(dot(d, wallCenter), 0.0);
        vec3 washCol = mix(vec3(0.56, 0.72, 0.67), vec3(0.96, 0.90, 0.78), uWarmth);
        col += washCol * (pow(spot, 2.6) * 0.11 + pow(spot, 9.0) * 0.075);

        // Subtle plaster micro-grain so gradients never band
        float az = atan(d.x, d.z);
        float grain = vnoise(vec2(az * 20.0, d.y * 30.0)) - 0.5;
        col += grain * 0.006;

        col = moodGrade(col, pow(spot, 2.2) * 0.55 + 0.08);
        gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  })
  const backdrop = keep(new THREE.SphereGeometry(60, 48, 28), backdropMat)
  backdrop.renderOrder = -10
  backdrop.frustumCulled = false
  scene.add(backdrop)

  // 2. Seamless cyclorama floor shadow-catcher & warm studio pool (alpha-fades into backdrop -> ZERO hard horizon seam!)
  const FLOOR_Y = -0.115
  const floorMat = new THREE.ShaderMaterial({
    uniforms: {uWarmth, ...mood},
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader:
      NOISE_GLSL +
      /* glsl */ `
      uniform float uWarmth;
`+MOOD_GLSL+/* glsl */`
      varying vec3 vW;
      void main() {
        float r = length(vW.xz);
        float grain = fbm(vW.xz * 1.5);
        vec3 base = mix(vec3(0.095, 0.136, 0.128), vec3(0.124, 0.150, 0.136), uWarmth);
        vec3 pool = mix(vec3(0.155, 0.212, 0.198), vec3(0.208, 0.232, 0.206), uWarmth);
        vec3 col = mix(base, pool, exp(-r * r * 0.18)) * (0.95 + 0.10 * grain);
        // Rich grounding contact shadow around the circular plinth base (r ≈ 1.0m)
        float plinthRing = max(r - 0.96, 0.0);
        float plinthAO = 0.52 * exp(-plinthRing * 4.2) + 0.16 * exp(-plinthRing * 1.3);
        col *= 1.0 - plinthAO * step(0.85, r);
        // Grounding contact shadow directly beneath the rear folding screen base (z ≈ 2.35m, |x| <= 0.92m)
        vec2 sd = vec2(max(abs(vW.x) - 0.86, 0.0), vW.z - 2.35);
        float screenDist = length(vec2(sd.x, sd.y * 1.6));
        col *= 1.0 - 0.46 * exp(-screenDist * screenDist * 9.5);
        // Seamless radial alpha fade into the cyclorama backdrop (completely eliminates any horizon edge!)
        float alpha = 1.0 - smoothstep(3.6, 13.5, r);
        col = moodGrade(col, exp(-r * r * 0.18) * 0.32);
        gl_FragColor = linearToOutputTexel(vec4(col, alpha));
      }
    `,
    transparent: true,
    depthWrite: false,
  })
  const floor = keep(new THREE.CircleGeometry(16, 72), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = FLOOR_Y
  floor.renderOrder = -5
  scene.add(floor)

  // 3. Grounded Guilin ink-wash boutique folding screen (落地山水屏风: compact 1.68 x 2.12m, full 4-side bronze-wood frame + timber base resting on FLOOR_Y)
  const alcoveGroup = new THREE.Group()
  alcoveGroup.name = 'fitting-alcove'
  alcoveGroup.position.set(0, FLOOR_Y, 2.35)

  const alcovePanelMat = new THREE.ShaderMaterial({
    uniforms: {uWarmth, uAccent, ...mood},
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader:
      NOISE_GLSL +
      /* glsl */ `
      uniform float uWarmth;
      uniform vec3 uAccent;
`+MOOD_GLSL+/* glsl */`
      varying vec2 vUv;
      void main() {
        // Warm Xuan-paper / celadon-silk screen ground (medium luminance so clothes always dominate cleanly)
        vec3 topC = mix(vec3(0.18, 0.255, 0.242), vec3(0.275, 0.295, 0.268), uWarmth);
        vec3 midC = mix(vec3(0.145, 0.21, 0.198), vec3(0.225, 0.245, 0.222), uWarmth);
        vec3 botC = mix(vec3(0.11, 0.16, 0.152), vec3(0.165, 0.185, 0.168), uWarmth);
        vec3 col = mix(botC, midC, smoothstep(0.06, 0.48, vUv.y));
        col = mix(col, topC, smoothstep(0.48, 0.92, vUv.y));

        // Soft warm overhead gallery cove wash inside the top of the screen
        float topWash = exp(-pow(1.0 - vUv.y, 2.0) * 6.0) * (1.0 - abs(vUv.x - 0.5) * 0.65);
        col += mix(vec3(0.55, 0.72, 0.68), vec3(0.96, 0.91, 0.80), uWarmth) * topWash * 0.14;

        // Distinct three-layer Guilin karst ink-wash peaks + mist band along the lower half of the silk screen
        float x = vUv.x;
        float rFar = 0.34
          + 0.13 * exp(-pow((x - 0.18) / 0.10, 2.0))
          + 0.15 * exp(-pow((x - 0.42) / 0.12, 2.0))
          + 0.17 * exp(-pow((x - 0.78) / 0.11, 2.0));
        float rMid = 0.23
          + 0.11 * exp(-pow((x - 0.26) / 0.09, 2.0))
          + 0.12 * exp(-pow((x - 0.64) / 0.10, 2.0))
          + 0.08 * exp(-pow((x - 0.88) / 0.08, 2.0));
        float rNear = 0.13
          + 0.07 * exp(-pow((x - 0.14) / 0.11, 2.0))
          + 0.08 * exp(-pow((x - 0.82) / 0.12, 2.0));

        float mFar = smoothstep(rFar + 0.012, rFar - 0.010, vUv.y);
        float mMid = smoothstep(rMid + 0.010, rMid - 0.008, vUv.y);
        float mNear = smoothstep(rNear + 0.008, rNear - 0.006, vUv.y);

        vec3 inkFar = mix(vec3(0.115, 0.175, 0.165), vec3(0.165, 0.195, 0.180), uWarmth);
        vec3 inkMid = mix(vec3(0.085, 0.135, 0.128), vec3(0.120, 0.148, 0.136), uWarmth);
        vec3 inkNear = mix(vec3(0.062, 0.100, 0.095), vec3(0.085, 0.108, 0.100), uWarmth);
        col = mix(col, inkFar, mFar * 0.68);
        // Mist veil separating far and mid peaks
        float mist = exp(-pow((vUv.y - 0.25) / 0.08, 2.0)) * (0.7 + 0.3 * fbm(vec2(x * 4.5, vUv.y * 6.0)));
        col = mix(col, topC * 1.06, mist * 0.28);
        col = mix(col, inkMid, mMid * 0.78);
        col = mix(col, inkNear, mNear * 0.82);

        // Subtle wooden screen mullion & 山水印 inner hairline border (印框)
        float bx = min(vUv.x, 1.0 - vUv.x);
        float by = min(vUv.y, 1.0 - vUv.y);
        float insetLine = (1.0 - smoothstep(0.0, 0.0045, abs(bx - 0.045))) * step(0.036, by)
                        + (1.0 - smoothstep(0.0, 0.0034, abs(by - 0.036))) * step(0.045, bx);
        col = mix(col, uAccent * 0.65 + vec3(0.24), clamp(insetLine, 0.0, 1.0) * 0.50);

        // Fine silk-paper weave grain
        col += (vnoise(vUv * 54.0) - 0.5) * 0.009;
        col = moodGrade(col, topWash * 0.9 + 0.06);
        gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
      }
    `,
  })
  const alcovePanel = keep(new THREE.PlaneGeometry(1.62, 1.98), alcovePanelMat)
  alcovePanel.rotation.y = Math.PI
  alcovePanel.position.set(0, 1.08, 0)
  alcoveGroup.add(alcovePanel)

  // Grounded 4-sided warm bronze-wood frame + solid floor plinth base resting on FLOOR_Y
  const frameMat = new THREE.MeshStandardMaterial({color: '#342e27', roughness: 0.68, metalness: 0.18})
  const baseMat = new THREE.MeshStandardMaterial({color: '#252320', roughness: 0.78, metalness: 0.12})
  materials.push(frameMat, baseMat)
  const sidePillarGeo = new THREE.BoxGeometry(0.046, 2.04, 0.058)
  const topBeamGeo = new THREE.BoxGeometry(1.71, 0.048, 0.064)
  const botBeamGeo = new THREE.BoxGeometry(1.71, 0.052, 0.068)
  const screenBaseGeo = new THREE.BoxGeometry(1.80, 0.076, 0.18)
  geometries.push(sidePillarGeo, topBeamGeo, botBeamGeo, screenBaseGeo)
  const leftPillar = new THREE.Mesh(sidePillarGeo, frameMat)
  leftPillar.position.set(-0.83, 1.08, 0.012)
  const rightPillar = new THREE.Mesh(sidePillarGeo, frameMat)
  rightPillar.position.set(0.83, 1.08, 0.012)
  const topBeam = new THREE.Mesh(topBeamGeo, frameMat)
  topBeam.position.set(0, 2.10, 0.012)
  const botBeam = new THREE.Mesh(botBeamGeo, frameMat)
  botBeam.position.set(0, 0.088, 0.014)
  const screenBase = new THREE.Mesh(screenBaseGeo, baseMat)
  screenBase.position.set(0, 0.038, 0.01)
  alcoveGroup.add(leftPillar, rightPillar, topBeam, botBeam, screenBase)
  scene.add(alcoveGroup)

  // 4. Two-tier warm travertine / bluestone fitting plinth with strong dual-foot Contact AO & inlay ring
  const plinthMat = new THREE.ShaderMaterial({
    uniforms: {
      uWarmth,
      uPulse,
      uAccent,
    },
    vertexShader: /* glsl */ `
      varying vec3 vW, vN;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader:
      NOISE_GLSL +
      /* glsl */ `
      uniform float uWarmth, uPulse;
      uniform vec3 uAccent;
      varying vec3 vW, vN;
      void main() {
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float r = length(vW.xz);
        bool top = N.y > 0.5;
        vec2 q = top ? vW.xz * 3.4 : vec2(atan(vW.z, vW.x) * 3.0, vW.y * 5.0);
        float n = fbm(q * 1.5);
        float fine = vnoise(q * 20.0);
        // Warm travertine / bluestone surface harmonized with 山水印
        vec3 stoneLo = mix(vec3(0.155, 0.205, 0.195), vec3(0.225, 0.236, 0.214), uWarmth);
        vec3 stoneHi = mix(vec3(0.235, 0.295, 0.278), vec3(0.325, 0.332, 0.300), uWarmth);
        vec3 albedo = mix(stoneLo, stoneHi, n) * (0.90 + 0.18 * fine);
        float key = max(dot(N, normalize(vec3(-0.42, 0.85, -0.52))), 0.0);
        vec3 col = albedo * (0.58 + 0.62 * key);
        if (top) {
          // Strong soft contact AO directly beneath both shoes + broader body shadow grounding the stance
          vec2 fL = vW.xz - vec2(-0.095, 0.0);
          vec2 fR = vW.xz - vec2(0.095, 0.0);
          float shoeL = exp(-dot(fL * vec2(1.0, 0.72), fL * vec2(1.0, 0.72)) / 0.012);
          float shoeR = exp(-dot(fR * vec2(1.0, 0.72), fR * vec2(1.0, 0.72)) / 0.012);
          float footShadow = min(0.62, 0.42 * (shoeL + shoeR) + 0.24 * exp(-r * r / 0.14) + 0.10 * exp(-r * r / 0.36));
          col *= 1.0 - footShadow;
          // Brushed ochre / celadon inlay ring at r = 0.67m
          float ring = exp(-pow((r - 0.67) / 0.0085, 2.0));
          float groove = exp(-pow((r - 0.67) / 0.018, 2.0));
          col *= 1.0 - 0.24 * groove;
          col += uAccent * ring * (0.52 + 0.65 * uPulse);
        } else {
          col *= mix(0.58, 0.92, smoothstep(-0.115, -0.004, vW.y));
        }
        // Subtle studio specular edge
        vec3 H = normalize(normalize(vec3(-0.42, 0.85, -0.52)) + V);
        col += vec3(0.96, 0.94, 0.88) * pow(max(dot(N, H), 0.0), 36.0) * 0.08;
        gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
      }
    `,
  })
  const tierUpperGeo = new THREE.CylinderGeometry(0.76, 0.79, 0.058, 96)
  const tierLowerGeo = new THREE.CylinderGeometry(0.95, 1.00, 0.058, 96)
  geometries.push(tierUpperGeo, tierLowerGeo)
  materials.push(plinthMat)
  const tierUpper = new THREE.Mesh(tierUpperGeo, plinthMat)
  tierUpper.position.y = -0.002 - 0.029
  const tierLower = new THREE.Mesh(tierLowerGeo, plinthMat)
  tierLower.position.y = -0.060 - 0.029
  scene.add(tierUpper, tierLower)

  // Subject turntable pivot
  const subjectPivot = new THREE.Group()
  subjectPivot.name = 'fitting-subject-pivot'
  scene.add(subjectPivot)

  // Runtime state
  let active = false
  let mode: FittingStageMode | null = null
  let currentTab: FittingTabId = 'presets'
  let mountedSubject: THREE.Object3D | null = null
  let stageEl: HTMLElement | null = null
  let onFacingChange: ((facingBack: boolean) => void) | null = null
  let facingBackReported = false
  let reducedMotion = false
  let crownHeight = 1.72
  let currentSoleOffset = 0

  let subjectYaw = FRONT_YAW
  let targetYaw = FRONT_YAW
  let yawVelocity = 0
  let userRotated = false

  let pitch = 0.08
  let targetPitch = 0.08
  let focusY = 0.86
  let targetFocusY = 0.86
  let spanY = 2.10
  let targetSpanY = 2.10
  let spanX = 1.06
  let targetSpanX = 1.06
  let zoomScale = 1
  let targetZoomScale = 1

  let popT = 1
  let swapPulse = 0
  let lastDist = 4.2
  let shake = 0
  let shakeT = 0
  let lastRenderer: THREE.WebGLRenderer | null = null
  const captures: ((canvas: HTMLCanvasElement) => void)[] = []

  const tmpSize = new THREE.Vector2()
  const savedClearColor = new THREE.Color()

  function reportFacing(nextBack: boolean, force = false): void {
    if (!force && nextBack === facingBackReported) return
    facingBackReported = nextBack
    onFacingChange?.(nextBack)
  }

  function syncFacingFromYaw(yaw: number): void {
    const c = Math.cos(yaw)
    if (c < -0.15) reportFacing(true)
    else if (c > 0.15) reportFacing(false)
  }

  function applyTabFraming(tab: FittingTabId, immediate: boolean): void {
    currentTab = tab
    const preset = resolveFittingFraming(tab, crownHeight)
    targetFocusY = preset.focusY
    targetSpanY = preset.spanY
    targetSpanX = preset.spanX
    targetPitch = preset.pitch
    if (preset.preferredYaw !== undefined) {
      targetYaw = shortestAngleTarget(subjectYaw, preset.preferredYaw)
      yawVelocity = 0
      userRotated = false
      reportFacing(Math.cos(preset.preferredYaw) < 0)
    }
    if (immediate || reducedMotion) {
      focusY = targetFocusY
      spanY = targetSpanY
      spanX = targetSpanX
      pitch = targetPitch
      subjectYaw = targetYaw
    }
  }

  function readSafeRect(viewW: number, viewH: number): SafeViewportRect {
    if (!stageEl || typeof stageEl.getBoundingClientRect !== 'function') {
      return {left: 0, top: 48, right: viewW * 0.68, bottom: viewH - 72}
    }
    const r = stageEl.getBoundingClientRect()
    if (r.width < 20 || r.height < 20) {
      return {left: 0, top: 48, right: viewW * 0.68, bottom: viewH - 72}
    }
    let top = r.top + 8
    let bottom = r.bottom - 8
    const topBar = stageEl.querySelector<HTMLElement>('.shop-stage-top,[data-stage-top]')
    if (topBar) {
      const tr = topBar.getBoundingClientRect()
      if (tr.height > 0) top = Math.max(top, tr.bottom + 10)
    }
    const footBar = stageEl.querySelector<HTMLElement>('.shop-stage-foot,[data-stage-foot]')
    if (footBar) {
      const fr = footBar.getBoundingClientRect()
      if (fr.height > 0) bottom = Math.min(bottom, fr.top - 14)
    }
    return {left: r.left, top, right: r.right, bottom}
  }

  function syncCamera(viewW: number, viewH: number): void {
    const safe = readSafeRect(viewW, viewH)
    const solved = solveFittingCameraFrame(viewW, viewH, safe, spanY, spanX, zoomScale)
    lastDist = solved.dist
    camera.fov = FOV_DEG
    camera.aspect = viewW / Math.max(1, viewH)
    camera.setViewOffset(viewW, viewH, solved.offsetX, solved.offsetY, viewW, viewH)
    camera.updateProjectionMatrix()

    const cosP = Math.cos(pitch)
    camera.position.set(0, focusY + Math.sin(pitch) * solved.dist, -cosP * solved.dist)
    camera.lookAt(0, focusY, 0)
    if (shake > 0.002) {
      // Deterministic jitter, replay-safe: two detuned sines per axis.
      const a = shake * shake * 0.022 * solved.dist
      camera.translateX(a * (Math.sin(shakeT * 91) + 0.5 * Math.sin(shakeT * 157)))
      camera.translateY(a * (Math.sin(shakeT * 113 + 1.7) + 0.5 * Math.sin(shakeT * 199)))
    }
    camera.updateMatrixWorld(true)
  }

  return {
    open(subject, opts) {
      if (mountedSubject && mountedSubject !== subject) {
        subjectPivot.remove(mountedSubject)
      }
      mountedSubject = subject
      currentSoleOffset = opts.soleOffset
      mode = opts.mode
      stageEl = opts.stageEl ?? null
      onFacingChange = opts.onFacingChange ?? null
      reducedMotion = Boolean(
        opts.reducedMotion ??
          (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
      )

      subject.removeFromParent()
      subject.position.set(0, opts.soleOffset, 0)
      subject.rotation.set(0, 0, 0)
      subject.scale.setScalar(1)
      subject.visible = true
      subjectPivot.add(subject)

      crownHeight = measureCrownHeight(subject)
      userRotated = false
      yawVelocity = 0
      zoomScale = 1
      targetZoomScale = 1
      popT = 1
      swapPulse = 0

      // Clothing shop gets warm ivory-ochre boutique warmth; pocket wardrobe gets calm jade-ink gallery tone.
      uWarmth.value = opts.mode === 'shop' ? 1 : 0.35
      uAccent.value.set(opts.mode === 'shop' ? '#c49a4a' : '#8fc1b5')

      subjectYaw = FRONT_YAW
      targetYaw = FRONT_YAW
      applyTabFraming(opts.initialTab ?? 'presets', true)
      reportFacing(Math.cos(targetYaw) < 0, true)
      subjectPivot.rotation.set(0, subjectYaw, 0)
      subjectPivot.scale.setScalar(1)

      setCharacterLight(FITTING_LIGHT)
      active = true
    },

    close(restoreParent) {
      if (!active && !mountedSubject) return
      active = false
      mode = null
      stageEl = null
      onFacingChange = null
      facingBackReported = false
      if (mountedSubject) {
        subjectPivot.remove(mountedSubject)
        mountedSubject.scale.setScalar(1)
        restoreParent.add(mountedSubject)
        mountedSubject = null
      }
      subjectPivot.scale.setScalar(1)
      subjectPivot.rotation.set(0, 0, 0)
      moodTarget = 0
      mood.uMoodAmt.value = 0
      shake = 0
      captures.length = 0
      resetCharacterLight()
    },

    isActive() {
      return active
    },

    isFacingBack() {
      return facingBackReported
    },

    setTab(tab) {
      if (!active) return
      applyTabFraming(tab, false)
    },

    drag(dx, dy) {
      if (!active) return
      userRotated = true
      const dYaw = dx * 0.011
      subjectYaw += dYaw
      targetYaw = subjectYaw
      yawVelocity = reducedMotion ? 0 : THREE.MathUtils.clamp(dYaw * 14, -6, 6)
      syncFacingFromYaw(subjectYaw)
      targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.0045, MIN_PITCH, MAX_PITCH)
      if (reducedMotion) pitch = targetPitch
    },

    zoom(delta) {
      if (!active) return
      targetZoomScale = THREE.MathUtils.clamp(targetZoomScale + delta * 0.0012, MIN_ZOOM, MAX_ZOOM)
      if (reducedMotion) zoomScale = targetZoomScale
    },

    turnTo(preset) {
      if (!active) return
      yawVelocity = 0
      if (preset === 'front') {
        userRotated = false
        targetYaw = shortestAngleTarget(subjectYaw, FRONT_YAW)
        reportFacing(false)
      } else if (preset === 'back') {
        userRotated = true
        targetYaw = shortestAngleTarget(subjectYaw, BACK_YAW)
        reportFacing(true)
      } else {
        userRotated = false
        targetZoomScale = 1
        const framing = resolveFittingFraming(currentTab, crownHeight)
        targetPitch = framing.pitch
        targetFocusY = framing.focusY
        targetSpanY = framing.spanY
        targetSpanX = framing.spanX
        const resetBack = currentTab === 'bag'
        targetYaw = shortestAngleTarget(subjectYaw, resetBack ? BACK_YAW : FRONT_YAW)
        reportFacing(resetBack)
      }
      if (reducedMotion) {
        subjectYaw = targetYaw
        pitch = targetPitch
        zoomScale = targetZoomScale
        focusY = targetFocusY
        spanY = targetSpanY
        spanX = targetSpanX
      }
    },

    pulseSwap() {
      if (!active) return
      if (!reducedMotion) {
        popT = 0
        swapPulse = 1
      }
    },

    refreshSubject(soleOffset) {
      if (!active || !mountedSubject) return
      currentSoleOffset = soleOffset
      mountedSubject.position.set(0, currentSoleOffset, 0)
      crownHeight = measureCrownHeight(mountedSubject)
      const framing = resolveFittingFraming(currentTab, crownHeight)
      targetFocusY = framing.focusY
      targetSpanY = framing.spanY
      targetSpanX = framing.spanX
    },

    update(dt) {
      if (!active) return
      const step = Math.min(0.08, Math.max(0, dt))
      if (reducedMotion) {
        subjectYaw = targetYaw
        pitch = targetPitch
        focusY = targetFocusY
        spanY = targetSpanY
        spanX = targetSpanX
        zoomScale = targetZoomScale
        popT = 1
        swapPulse = 0
      } else {
        const k = 1 - Math.exp(-step * 9)
        if (Math.abs(yawVelocity) > 0.001) {
          subjectYaw += yawVelocity * step
          targetYaw = subjectYaw
          yawVelocity *= Math.exp(-step * 7)
          syncFacingFromYaw(subjectYaw)
        } else {
          yawVelocity = 0
          subjectYaw += (targetYaw - subjectYaw) * k
        }
        pitch += (targetPitch - pitch) * k
        focusY += (targetFocusY - focusY) * k
        spanY += (targetSpanY - spanY) * k
        spanX += (targetSpanX - spanX) * k
        zoomScale += (targetZoomScale - zoomScale) * k
        popT = Math.min(1, popT + step / 0.16)
        swapPulse = Math.max(0, swapPulse - step * 2.2)
      }

      const km = reducedMotion ? 1 : 1 - Math.exp(-step * 6)
      mood.uMoodAmt.value += (moodTarget - mood.uMoodAmt.value) * km
      mood.uMoodTint.value.lerp(moodTint, km)
      mood.uMoodWash.value.lerp(moodWash, km)
      shakeT += step
      shake = reducedMotion ? 0 : shake * Math.exp(-step * 16)
      uPulse.value = swapPulse
      subjectPivot.rotation.set(0, subjectYaw, 0)
      const popScale =
        popT >= 1
          ? 1
          : popT < 0.55
            ? 0.985 + (0.027 * popT) / 0.55
            : 1.012 - (0.012 * (popT - 0.55)) / 0.45
      subjectPivot.scale.setScalar(popScale)
    },

    render(renderer) {
      if (!active) return false
      renderer.getSize(tmpSize)
      syncCamera(Math.max(1, tmpSize.x), Math.max(1, tmpSize.y))

      const prevTarget = renderer.getRenderTarget()
      const prevTone = renderer.toneMapping
      const prevExp = renderer.toneMappingExposure
      const prevAutoClear = renderer.autoClear
      const prevAlpha = renderer.getClearAlpha()
      renderer.getClearColor(savedClearColor)
      const prevNight = atmo.uNight.value

      atmo.uNight.value = 0
      renderer.info.reset()
      renderer.setRenderTarget(null)
      renderer.autoClear = true
      renderer.toneMapping = THREE.NoToneMapping
      renderer.toneMappingExposure = 1
      renderer.setClearColor(0x16211e, 1)
      lastRenderer = renderer
      try {
        renderer.render(scene, camera)
        if (captures.length) for (const cb of captures.splice(0)) cb(renderer.domElement)
      } finally {
        atmo.uNight.value = prevNight
        renderer.toneMapping = prevTone
        renderer.toneMappingExposure = prevExp
        renderer.autoClear = prevAutoClear
        renderer.setClearColor(savedClearColor, prevAlpha)
        try {
          renderer.setRenderTarget(prevTarget)
        } catch {
          // Ignore if WebGL context lost mid-frame
        }
      }
      return true
    },

    setMood(next) {
      moodTarget = next ? 1 : 0
      if (next) {
        moodTint.set(next.tint)
        moodWash.set(next.wash)
      }
    },

    kick(strength) {
      if (!active || reducedMotion) return
      shake = Math.min(1, Math.max(shake, strength))
    },

    captureNext(cb) {
      captures.push(cb)
    },

    async precompile(object) {
      const r = lastRenderer
      if (!r) return false
      const prevTone = r.toneMapping
      r.toneMapping = THREE.NoToneMapping
      let pending: Promise<unknown>
      try {
        pending = r.compileAsync(object, camera, scene)
      } finally {
        r.toneMapping = prevTone
      }
      await pending
      return true
    },

    getProbe() {
      return {
        active,
        mode,
        tab: currentTab,
        subjectYaw: +subjectYaw.toFixed(4),
        pitch: +pitch.toFixed(4),
        zoomScale: +zoomScale.toFixed(4),
        focusY: +focusY.toFixed(4),
        dist: +lastDist.toFixed(4),
        cameraPos: [+camera.position.x.toFixed(4), +camera.position.y.toFixed(4), +camera.position.z.toFixed(4)],
        inFittingScene: Boolean(mountedSubject && mountedSubject.parent === subjectPivot),
        peerCount: 0,
      }
    },

    dispose() {
      if (mountedSubject) {
        subjectPivot.remove(mountedSubject)
        mountedSubject = null
      }
      if (active) {
        active = false
        resetCharacterLight()
      }
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
    },
  }
}
