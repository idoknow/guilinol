import * as THREE from 'three'
import type {OwnedPersonalEbike} from '../../game/state'
import {atmo} from '../../look/time'
import {resetCharacterLight, setCharacterLight} from '../../walk/character-light'
import {FITTING_LIGHT, type FittingTabId, resolveFittingFraming} from '../../walk/fitting-stage'
import {twoWheelModelFor} from '../../walk/two-wheel-models'
import type {TwoWheelModelId} from '../../walk/two-wheel-catalog'
import {createDynamicEbike, ebikeBodyStyleFor} from '../../walk/vehicle-model'

// 专属 3D「我的资产」展示台（服装 / 车辆共用一间孤立展厅）：
// - 独立 THREE.Scene + PerspectiveCamera，经 walker.renderFittingStage 在主循环渲染槽绘制（不另起 rAF）。
// - 切「服装」时借入玩家 3D 角色（关闭时原样归还主场景），按子部位自动构图；切「车辆」时在展台上渲染实车。
// - 首次购入电动车进来时播 1.45 s 提车入场运镜 + 展台光环脉冲 + 暖金星尘 + 车灯点亮，支持 360° 拖动旋转与滚轮/双指缩放。

export type AssetsCategory = 'clothing' | 'vehicle'
export type AssetsViewPreset = 'front' | 'back' | 'reset'

export interface AssetsStageHandle {
  open(opts: {stageEl?: HTMLElement | null; reducedMotion?: boolean}): void
  showClothing(figure: THREE.Object3D, soleOffset: number, tab: FittingTabId): void
  showVehicle(vehicle: OwnedPersonalEbike | null, celebrate: boolean, showroomModelId?: TwoWheelModelId): void
  refreshVehicleVisual(vehicle: OwnedPersonalEbike | null, showroomModelId?: TwoWheelModelId): void
  setClothingTab(tab: FittingTabId): void
  setCelebrateLayout(celebrating: boolean): void
  setHeadlight(on: boolean): void
  isHeadlightOn(): boolean
  drag(dx: number, dy: number): void
  zoom(delta: number): void
  turnTo(preset: AssetsViewPreset): void
  pulseSwap(): void
  refreshClothing(soleOffset: number): void
  update(dt: number): void
  render(renderer: THREE.WebGLRenderer): boolean
  close(restoreParent: THREE.Object3D): void
  isActive(): boolean
  getCategory(): AssetsCategory
  dispose(): void
}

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
`

const CLOTHING_FRONT_YAW = 0.28
const CLOTHING_BACK_YAW = Math.PI - 0.56
const VEHICLE_FRONT_YAW = 0.62
const VEHICLE_CELEBRATE_START_YAW = -0.68
const FOV_DEG = 34
const TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(FOV_DEG * 0.5))
const FLOOR_Y = -0.11

function shortestAngleTarget(current: number, desired: number): number {
  const diff = Math.atan2(Math.sin(desired - current), Math.cos(desired - current))
  return current + diff
}

function easeOutCubic(t: number): number {
  const u = 1 - THREE.MathUtils.clamp(t, 0, 1)
  return 1 - u * u * u
}

function paintIndexFor(modelId: OwnedPersonalEbike['modelId']): number {
  return modelId === 'lijiang_light' ? 0 : modelId === 'city_range' ? 2 : 3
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

export function createAssetsStage(): AssetsStageHandle {
  const scene = new THREE.Scene()
  scene.name = 'assets-showcase-scene'
  scene.fog = null

  const camera = new THREE.PerspectiveCamera(FOV_DEG, 16 / 9, 0.08, 120)
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  const keep = <T extends THREE.BufferGeometry, M extends THREE.Material>(g: T, m: M) => {
    geometries.push(g)
    materials.push(m)
    return new THREE.Mesh(g, m)
  }

  const uMoteTime = {value: 0}
  const uPulse = {value: 0}
  const uWarmth = {value: 0.65}
  const uCelebrate = {value: 0}

  // 1. 墨青曜石无接缝影棚穹顶（带暖金背光洗墙）
  const backdropMat = new THREE.ShaderMaterial({
    uniforms: {uWarmth, uCelebrate, uPulse},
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
      uniform float uCelebrate;
      uniform float uPulse;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 topCol = mix(vec3(0.048, 0.072, 0.070), vec3(0.068, 0.080, 0.074), uWarmth);
        vec3 midCol = mix(vec3(0.095, 0.136, 0.132), vec3(0.138, 0.152, 0.138), uWarmth);
        vec3 lowCol = mix(vec3(0.056, 0.082, 0.080), vec3(0.076, 0.090, 0.084), uWarmth);
        float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(lowCol, midCol, smoothstep(0.18, 0.54, h));
        col = mix(col, topCol, smoothstep(0.56, 0.95, h));

        vec3 cove = normalize(vec3(0.0, 0.08, 1.0));
        float spot = max(dot(d, cove), 0.0);
        vec3 wash = mix(vec3(0.45, 0.72, 0.66), vec3(0.95, 0.78, 0.46), clamp(uCelebrate * 0.72 + uWarmth * 0.25, 0.0, 1.0));
        col += wash * (pow(spot, 2.4) * (0.11 + 0.08 * uCelebrate) + pow(spot, 8.0) * (0.07 + 0.09 * uPulse));

        float az = atan(d.x, d.z);
        col += (vnoise(vec2(az * 20.0, d.y * 28.0)) - 0.5) * 0.005;
        gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  })
  const backdrop = keep(new THREE.SphereGeometry(56, 44, 24), backdropMat)
  backdrop.renderOrder = -10
  backdrop.frustumCulled = false
  scene.add(backdrop)

  // 2. 柔光无边界地面（带转台投影与脉冲光晕）
  const floorMat = new THREE.ShaderMaterial({
    uniforms: {uCelebrate, uPulse},
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCelebrate;
      uniform float uPulse;
      varying vec3 vW;
      void main() {
        float r = length(vW.xz);
        vec3 base = vec3(0.068, 0.096, 0.092);
        vec3 pool = mix(vec3(0.135, 0.185, 0.175), vec3(0.185, 0.175, 0.140), uCelebrate * 0.7);
        vec3 col = mix(base, pool, exp(-r * r * 0.16));
        float plinthDist = max(r - 1.44, 0.0);
        float ao = 0.55 * exp(-plinthDist * 3.8) + 0.16 * exp(-plinthDist * 1.2);
        col *= 1.0 - ao * step(1.25, r);
        // 购车入场与切换时的外扩光环
        float waveR = 1.45 + (1.0 - uPulse) * 2.8;
        float wave = exp(-pow((r - waveR) / 0.28, 2.0)) * uPulse;
        col += mix(vec3(0.32, 0.85, 0.76), vec3(0.98, 0.79, 0.42), uCelebrate) * wave * 0.42;
        float alpha = 1.0 - smoothstep(3.8, 13.0, r);
        gl_FragColor = linearToOutputTexel(vec4(col, alpha));
      }
    `,
    transparent: true,
    depthWrite: false,
  })
  const floor = keep(new THREE.CircleGeometry(15, 72), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = FLOOR_Y
  floor.renderOrder = -5
  scene.add(floor)

  // 3. 展台圆形转盘（深石板台面 + 拉丝暖金边圈 + 发光内环）
  const plinthGroup = new THREE.Group()
  const plinthSideMat = new THREE.MeshStandardMaterial({color: 0x1e2528, roughness: 0.72, metalness: 0.18})
  const plinthTopMat = new THREE.ShaderMaterial({
    uniforms: {uCelebrate, uPulse},
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCelebrate;
      uniform float uPulse;
      varying vec2 vP;
      void main() {
        float r = length(vP);
        vec3 center = vec3(0.165, 0.205, 0.200);
        vec3 edge = vec3(0.088, 0.114, 0.114);
        vec3 col = mix(center, edge, smoothstep(0.08, 1.42, r));
        // 中心接触柔影
        col *= 1.0 - 0.32 * exp(-r * r * 2.6);
        // 内嵌呼吸光环
        float ring = exp(-pow((r - 1.24) / 0.026, 2.0));
        vec3 accent = mix(vec3(0.28, 0.86, 0.76), vec3(0.98, 0.78, 0.38), uCelebrate);
        col += accent * ring * (0.45 + 0.65 * uPulse);
        // 精致细刻线
        float innerLine = exp(-pow((r - 0.72) / 0.008, 2.0));
        col += vec3(0.45, 0.52, 0.50) * innerLine * 0.24;
        gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
      }
    `,
  })
  const plinthBody = keep(new THREE.CylinderGeometry(1.42, 1.48, 0.11, 72), plinthSideMat)
  plinthBody.position.y = FLOOR_Y + 0.055
  const plinthTop = keep(new THREE.CircleGeometry(1.41, 72), plinthTopMat)
  plinthTop.rotation.x = -Math.PI / 2
  plinthTop.position.y = -0.002
  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xc9a35a,
    roughness: 0.35,
    metalness: 0.72,
    emissive: 0x3b2a10,
    emissiveIntensity: 0.35,
  })
  const goldTrim = keep(new THREE.TorusGeometry(1.42, 0.016, 12, 84), goldTrimMat)
  goldTrim.rotation.x = Math.PI / 2
  goldTrim.position.y = -0.002
  plinthGroup.add(plinthBody, plinthTop, goldTrim)
  scene.add(plinthGroup)

  // 4. 喜提新车暖金轻盈星尘（44 颗柔和上升微光粒子，无性能压力）
  const MOTE_COUNT = 44
  const moteGeo = new THREE.BufferGeometry()
  const motePos = new Float32Array(MOTE_COUNT * 3)
  const moteSeed = new Float32Array(MOTE_COUNT)
  for (let i = 0; i < MOTE_COUNT; i++) {
    // 确定性黄金角分布，保证每次进入展厅光尘分布均匀稳定
    const a = i * 2.39996323
    const rad = 0.65 + ((i * 37) % 100) * 0.0145
    motePos[i * 3] = Math.cos(a) * rad
    motePos[i * 3 + 1] = ((i * 53) % 100) * 0.024
    motePos[i * 3 + 2] = Math.sin(a) * rad
    moteSeed[i] = (i % 17) / 17
  }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3))
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 1))
  geometries.push(moteGeo)
  const moteMat = new THREE.ShaderMaterial({
    uniforms: {uMoteTime, uCelebrate},
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uMoteTime;
      uniform float uCelebrate;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float h = fract(p.y * 0.42 + uMoteTime * (0.11 + aSeed * 0.07) + aSeed);
        p.y = h * 2.45;
        float sway = uMoteTime * (0.55 + aSeed * 0.45) + aSeed * 6.283;
        p.x += sin(sway) * 0.09;
        p.z += cos(sway * 0.8) * 0.09;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((16.0 + aSeed * 14.0) / max(1.0, -mv.z), 2.5, 9.5);
        float fade = smoothstep(0.0, 0.18, h) * (1.0 - smoothstep(0.68, 1.0, h));
        vAlpha = fade * (0.14 + 0.72 * uCelebrate);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float glow = smoothstep(0.5, 0.04, d);
        vec3 col = mix(vec3(0.62, 0.94, 0.86), vec3(1.0, 0.86, 0.50), glow);
        gl_FragColor = vec4(col, glow * glow * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  materials.push(moteMat)
  const motes = new THREE.Points(moteGeo, moteMat)
  motes.frustumCulled = false
  scene.add(motes)

  // 5. 三点影棚布光（匹配 -Z 镜头正面：主光前左 + 冷青轮廓背光 + 柔和前右补光）
  const hemi = new THREE.HemisphereLight(0xfffcf6, 0x3b4d4a, 1.55)
  const key = new THREE.DirectionalLight(0xfff4e0, 1.85)
  key.position.set(-2.6, 4.8, -3.4)
  const rim = new THREE.DirectionalLight(0x88e6d8, 1.35)
  rim.position.set(3.2, 2.6, 3.4)
  const fill = new THREE.DirectionalLight(0xffe1b8, 0.72)
  fill.position.set(2.4, 1.5, -2.4)
  scene.add(hemi, key, rim, fill)

  // 展品挂点
  const subjectPivot = new THREE.Group()
  subjectPivot.name = 'assets-subject-pivot'
  scene.add(subjectPivot)

  const bikeRig = createDynamicEbike(0)
  bikeRig.root.visible = false
  subjectPivot.add(bikeRig.root)

  const zeroPos = new THREE.Vector3(0, 0, 0)
  const savedClearColor = new THREE.Color()
  const tmpSize = new THREE.Vector2()

  let active = false
  let category: AssetsCategory = 'clothing'
  let stageEl: HTMLElement | null = null
  let reducedMotion = false
  let celebrating = false
  let celebrateElapsed = 0
  let userDragged = false
  let headlightOn = true

  let mountedFigure: THREE.Object3D | null = null
  let currentClothingTab: FittingTabId = 'presets'
  let crownHeight = 1.72

  let subjectYaw = VEHICLE_FRONT_YAW
  let targetYaw = VEHICLE_FRONT_YAW
  let yawVelocity = 0
  let pitch = 0.16
  let targetPitch = 0.16
  let zoomScale = 1
  let targetZoomScale = 1
  let focusY = 0.78
  let targetFocusY = 0.78
  let spanY = 1.65
  let targetSpanY = 1.65
  let spanX = 2.05
  let targetSpanX = 2.05
  let pulse = 0
  let popT = 1
  let revealLift = 0
  let hasVehicle = false

  function detachFigure(restoreParent?: THREE.Object3D) {
    if (!mountedFigure) return
    subjectPivot.remove(mountedFigure)
    if (restoreParent) restoreParent.add(mountedFigure)
    mountedFigure = null
    resetCharacterLight()
  }

  function applyVehicleFraming(snap: boolean) {
    targetFocusY = 0.68
    targetSpanY = 1.55
    targetSpanX = 2.15
    targetPitch = 0.17
    targetZoomScale = 1
    if (snap) {
      focusY = targetFocusY
      spanY = targetSpanY
      spanX = targetSpanX
      pitch = targetPitch
      zoomScale = targetZoomScale
    }
  }

  function applyClothingFraming(tab: FittingTabId, snap: boolean) {
    currentClothingTab = tab
    const framing = resolveFittingFraming(tab, crownHeight)
    targetFocusY = framing.focusY
    targetSpanY = framing.spanY
    targetSpanX = framing.spanX
    targetPitch = framing.pitch
    if (framing.preferredYaw !== undefined) {
      targetYaw = shortestAngleTarget(subjectYaw, framing.preferredYaw)
    }
    if (snap) {
      focusY = targetFocusY
      spanY = targetSpanY
      spanX = targetSpanX
      pitch = targetPitch
      subjectYaw = targetYaw
    }
  }

  function computeSafeRect(viewW: number, viewH: number) {
    if (stageEl) {
      const r = stageEl.getBoundingClientRect()
      if (r.width > 80 && r.height > 80) {
        let top = Math.max(0, r.top) + 8
        let bottom = Math.min(viewH, r.bottom) - 8
        if (celebrating) {
          const celHead = stageEl.querySelector<HTMLElement>('[data-av-cel-head]')
          if (celHead && !celHead.hidden) {
            const tr = celHead.getBoundingClientRect()
            if (tr.height > 0) top = Math.max(top, tr.bottom + 8)
          }
          const celFoot = stageEl.querySelector<HTMLElement>('[data-av-cel-foot]')
          if (celFoot && !celFoot.hidden) {
            const fr = celFoot.getBoundingClientRect()
            if (fr.height > 0) bottom = Math.min(bottom, fr.top - 10)
          }
        } else {
          const topBar = stageEl.querySelector<HTMLElement>('[data-av-browse-top]')
          if (topBar && !topBar.hidden) {
            const tr = topBar.getBoundingClientRect()
            if (tr.height > 0) top = Math.max(top, tr.bottom + 10)
          }
          const hintBar = stageEl.querySelector<HTMLElement>('.av-stage-hint')
          if (hintBar) {
            const fr = hintBar.getBoundingClientRect()
            if (fr.height > 0) bottom = Math.min(bottom, fr.top - 12)
          }
        }
        return {
          left: Math.max(0, r.left),
          top,
          right: Math.min(viewW, r.right),
          bottom: Math.max(top + 120, bottom),
        }
      }
    }
    if (celebrating) {
      return {
        left: 16,
        top: Math.round(viewH * 0.18),
        right: viewW - 16,
        bottom: Math.round(viewH * 0.76),
      }
    }
    return {left: 0, top: 48, right: viewW, bottom: viewH - 56}
  }

  function syncCamera(viewW: number, viewH: number) {
    const W = Math.max(1, viewW)
    const H = Math.max(1, viewH)
    const safe = computeSafeRect(W, H)
    const safeW = Math.max(100, safe.right - safe.left)
    const safeH = Math.max(100, safe.bottom - safe.top)
    const fracW = THREE.MathUtils.clamp(safeW / W, 0.22, 1)
    const fracH = THREE.MathUtils.clamp(safeH / H, 0.22, 1)
    const aspect = W / H
    const distH = (spanY * 0.5) / (TAN_HALF_FOV * fracH)
    const distW = (spanX * 0.5) / (TAN_HALF_FOV * aspect * fracW)
    // 提车开场运镜拉远再推进
    const introExtra =
      celebrating && !reducedMotion && celebrateElapsed < 1.45 ? (1 - easeOutCubic(celebrateElapsed / 1.45)) * 1.9 : 0
    const dist = THREE.MathUtils.clamp(Math.max(distH, distW) * zoomScale + introExtra, 1.35, 16)

    camera.aspect = aspect
    camera.fov = FOV_DEG
    const cx = safe.left + safeW * 0.5
    const cy = safe.top + safeH * 0.5
    const offsetX = W * 0.5 - cx
    const offsetY = H * 0.5 - cy
    camera.setViewOffset(W, H, offsetX, offsetY, W, H)
    camera.updateProjectionMatrix()

    // 角色与电动车模型均以 -Z 为正前方，镜头置于 -Z 朝原点观察，匹配 FITTING_LIGHT 主光方向
    const cosP = Math.cos(pitch)
    camera.position.set(0, focusY + Math.sin(pitch) * dist, -cosP * dist)
    camera.lookAt(0, focusY, 0)
    camera.updateMatrixWorld(true)
  }

  function updateBikeVisual(dt: number) {
    if (!hasVehicle || !bikeRig.root.visible) return
    // 提车入场动画 0.45 s 点亮车灯，增强仪式感
    const lit = headlightOn && (!celebrating || reducedMotion || celebrateElapsed >= 0.45)
    bikeRig.update({
      pos: zeroPos,
      heading: 0,
      groundPitch: 0,
      lean: 0,
      wheelie: 0,
      steerInput: 0,
      speed: 0,
      kickstandDown: true,
      headlight: lit ? 'high' : 'off',
      night: lit ? 0.58 : 0.2,
      dt,
    })
  }

  return {
    open(opts) {
      active = true
      stageEl = opts.stageEl ?? null
      reducedMotion = Boolean(opts.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches)
      yawVelocity = 0
      userDragged = false
    },

    showClothing(figure, soleOffset, tab) {
      category = 'clothing'
      celebrating = false
      hasVehicle = false
      bikeRig.root.visible = false
      if (mountedFigure && mountedFigure !== figure) {
        subjectPivot.remove(mountedFigure)
      }
      mountedFigure = figure
      figure.removeFromParent()
      figure.position.set(0, soleOffset, 0)
      figure.rotation.set(0, 0, 0)
      figure.scale.setScalar(1)
      figure.visible = true
      subjectPivot.add(figure)
      subjectPivot.position.set(0, 0, 0)
      subjectPivot.scale.setScalar(1)
      revealLift = 0
      // 测量角色头顶高度（先刷新矩阵与骨骼），确保所有体型都能稳稳构图
      crownHeight = measureCrownHeight(figure)
      setCharacterLight(FITTING_LIGHT)
      uWarmth.value = 0.72
      uCelebrate.value = 0
      yawVelocity = 0
      userDragged = false
      targetZoomScale = 1
      zoomScale = 1
      subjectYaw = CLOTHING_FRONT_YAW
      targetYaw = CLOTHING_FRONT_YAW
      applyClothingFraming(tab, true)
      subjectPivot.rotation.set(0, subjectYaw, 0)
      subjectPivot.updateMatrixWorld(true)
      if (!reducedMotion) {
        pulse = 0.7
        popT = 0
      } else {
        pulse = 0
        popT = 1
      }
    },

    showVehicle(vehicle, celebrate, showroomModelId) {
      category = 'vehicle'
      if (mountedFigure) {
        mountedFigure.visible = false
      }
      resetCharacterLight()
      celebrating = celebrate
      celebrateElapsed = 0
      userDragged = false
      yawVelocity = 0
      headlightOn = true
      hasVehicle = Boolean(vehicle)
      bikeRig.root.visible = hasVehicle
      if (vehicle) {
        const paintIdx = paintIndexFor(vehicle.modelId)
        bikeRig.setVehicleType('normal', paintIdx)
        bikeRig.applyMods(vehicle.visual, paintIdx)
        const style = ebikeBodyStyleFor(paintIdx, false, vehicle.modelId)
        bikeRig.setBodyStyle(style, twoWheelModelFor(style, false, showroomModelId))
      }
      uWarmth.value = celebrate ? 0.88 : 0.62
      uCelebrate.value = celebrate ? 1 : 0.25
      if (celebrate && !reducedMotion) {
        subjectYaw = VEHICLE_CELEBRATE_START_YAW
        targetYaw = VEHICLE_FRONT_YAW
        pitch = 0.34
        targetPitch = 0.16
        zoomScale = 1.05
        targetZoomScale = 1
        focusY = 0.68
        targetFocusY = 0.68
        spanY = 1.55
        targetSpanY = 1.55
        spanX = 2.15
        targetSpanX = 2.15
        pulse = 1
        popT = 0
        revealLift = -0.18
      } else {
        subjectYaw = VEHICLE_FRONT_YAW
        targetYaw = VEHICLE_FRONT_YAW
        applyVehicleFraming(true)
        pulse = reducedMotion ? 0 : 0.75
        popT = reducedMotion ? 1 : 0.2
        revealLift = 0
      }
      updateBikeVisual(0)
    },

    refreshVehicleVisual(vehicle, showroomModelId) {
      if (!active || category !== 'vehicle') return
      hasVehicle = Boolean(vehicle)
      bikeRig.root.visible = hasVehicle
      if (vehicle) {
        const paintIdx = paintIndexFor(vehicle.modelId)
        bikeRig.setVehicleType('normal', paintIdx)
        bikeRig.applyMods(vehicle.visual, paintIdx)
        const style = ebikeBodyStyleFor(paintIdx, false, vehicle.modelId)
        bikeRig.setBodyStyle(style, twoWheelModelFor(style, false, showroomModelId))
        updateBikeVisual(0)
        if (!reducedMotion) {
          popT = 0
          pulse = Math.max(pulse, 0.72)
        }
      }
    },

    setClothingTab(tab) {
      if (category !== 'clothing') return
      applyClothingFraming(tab, reducedMotion)
    },

    setCelebrateLayout(next) {
      celebrating = next
      if (!next) uCelebrate.value = 0.25
    },

    setHeadlight(on) {
      headlightOn = on
      updateBikeVisual(0)
    },

    isHeadlightOn: () => headlightOn,

    drag(dx, dy) {
      if (!active) return
      userDragged = true
      const yawStep = dx * 0.0105
      subjectYaw += yawStep
      targetYaw = subjectYaw
      yawVelocity = THREE.MathUtils.clamp(yawStep * 36, -6.5, 6.5)
      targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.006, 0.02, 0.62)
      if (reducedMotion) pitch = targetPitch
    },

    zoom(delta) {
      if (!active) return
      targetZoomScale = THREE.MathUtils.clamp(targetZoomScale + delta * 0.0012, 0.58, 1.45)
      if (reducedMotion) zoomScale = targetZoomScale
    },

    turnTo(preset) {
      if (!active) return
      yawVelocity = 0
      userDragged = false
      if (category === 'clothing') {
        if (preset === 'front') targetYaw = shortestAngleTarget(subjectYaw, CLOTHING_FRONT_YAW)
        else if (preset === 'back') targetYaw = shortestAngleTarget(subjectYaw, CLOTHING_BACK_YAW)
        else {
          targetZoomScale = 1
          applyClothingFraming(currentClothingTab, false)
          targetYaw = shortestAngleTarget(
            subjectYaw,
            currentClothingTab === 'bag' ? CLOTHING_BACK_YAW : CLOTHING_FRONT_YAW,
          )
        }
      } else {
        targetZoomScale = 1
        applyVehicleFraming(false)
        targetYaw = shortestAngleTarget(subjectYaw, VEHICLE_FRONT_YAW)
      }
      if (reducedMotion) {
        subjectYaw = targetYaw
        pitch = targetPitch
        zoomScale = targetZoomScale
      }
    },

    pulseSwap() {
      if (!active || reducedMotion) return
      popT = 0
      pulse = Math.max(pulse, 0.78)
    },

    refreshClothing(soleOffset) {
      if (!active || category !== 'clothing' || !mountedFigure) return
      mountedFigure.position.set(0, soleOffset, 0)
      crownHeight = measureCrownHeight(mountedFigure)
      applyClothingFraming(currentClothingTab, reducedMotion)
    },

    update(dt) {
      if (!active) return
      const step = Math.min(0.08, Math.max(0, dt))
      uMoteTime.value += step
      if (celebrating) celebrateElapsed += step

      if (reducedMotion) {
        subjectYaw = targetYaw
        pitch = targetPitch
        focusY = targetFocusY
        spanY = targetSpanY
        spanX = targetSpanX
        zoomScale = targetZoomScale
        pulse = 0
        popT = 1
        revealLift = 0
      } else {
        const k = 1 - Math.exp(-step * 8.5)
        if (Math.abs(yawVelocity) > 0.002) {
          subjectYaw += yawVelocity * step
          targetYaw = subjectYaw
          yawVelocity *= Math.exp(-step * 6.5)
        } else {
          yawVelocity = 0
          // 车辆模式下未拖动时缓慢自转，方便 360° 欣赏
          if (category === 'vehicle' && !userDragged && (!celebrating || celebrateElapsed > 1.25)) {
            targetYaw += step * 0.28
          }
          const yawK = celebrating && celebrateElapsed < 1.45 ? 1 - Math.exp(-step * 4.2) : k
          subjectYaw += (targetYaw - subjectYaw) * yawK
        }
        pitch += (targetPitch - pitch) * k
        focusY += (targetFocusY - focusY) * k
        spanY += (targetSpanY - spanY) * k
        spanX += (targetSpanX - spanX) * k
        zoomScale += (targetZoomScale - zoomScale) * k
        popT = Math.min(1, popT + step / 0.24)
        pulse = Math.max(0, pulse - step * 0.95)
        revealLift += (0 - revealLift) * (1 - Math.exp(-step * 6.5))
      }

      uPulse.value = pulse
      subjectPivot.rotation.set(0, subjectYaw, 0)
      subjectPivot.position.y = revealLift
      const popScale =
        popT >= 1 ? 1 : popT < 0.55 ? 0.965 + (0.047 * popT) / 0.55 : 1.012 - (0.012 * (popT - 0.55)) / 0.45
      subjectPivot.scale.setScalar(popScale)
      updateBikeVisual(step)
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

      atmo.uNight.value = category === 'vehicle' && headlightOn ? 0.52 : 0
      renderer.info.reset()
      renderer.setRenderTarget(null)
      renderer.autoClear = true
      if (category === 'clothing') {
        renderer.toneMapping = THREE.NoToneMapping
        renderer.toneMappingExposure = 1
      } else {
        renderer.toneMapping = THREE.ACESFilmicToneMapping
        renderer.toneMappingExposure = 1.08
      }
      renderer.setClearColor(0x0f1716, 1)
      try {
        renderer.render(scene, camera)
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

    close(restoreParent) {
      if (!active) return
      active = false
      celebrating = false
      stageEl = null
      detachFigure(restoreParent)
      bikeRig.root.visible = false
    },

    isActive: () => active,
    getCategory: () => category,

    dispose() {
      active = false
      detachFigure()
      bikeRig.dispose()
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
    },
  }
}
