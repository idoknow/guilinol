/**
 * 改装台的 3D 反馈（docs/emoto-mod.md）：选件时镜头推到那个部位，装上时一顿（顿帧）→ 火花喷出、地面金圈、
 * 车身一沉一弹、镜头一抖；升档时整套加倍。只动展台相机和展示车的呈现，不碰模拟状态。
 * 每帧由 `walk/shop-hooks.ts` 的展台相机更新调用；粒子用 InstancedMesh + MeshBasic（雾注入会弄坏 Points / Sprite）。
 */
import * as THREE from 'three'
import type {BenchFocus} from '../ui/shop/mod-bench'

/** 展台相机里改装台会改的几个字段（`walk/walker-ctx.ts` 的 shopCam）。 */
export interface BenchCam {
  subjectYaw: number
  orbitYaw: number
  orbitPitch: number
  orbitRadius: number
  targetHeightOffset: number
}

interface Shot {
  /** 相对车头朝向的相机方位（π = 正对车头）。 */
  yaw: number
  pitch: number
  radius: number
  height: number
  /** 看点沿车头方向挪多少米（前轮 +，车尾 −）。 */
  shift: number
}

const SHOTS: Readonly<Record<BenchFocus, Shot>> = {
  side: {yaw: Math.PI / 2 + 0.32, pitch: 0.12, radius: 3.1, height: 0.62, shift: 0},
  front: {yaw: Math.PI - 0.42, pitch: 0.08, radius: 2.35, height: 0.82, shift: 0.35},
  wheel: {yaw: Math.PI / 2 + 0.55, pitch: 0.12, radius: 1.95, height: 0.5, shift: 0.5},
  rear: {yaw: 0.62, pitch: 0.17, radius: 2.5, height: 0.55, shift: -0.45},
  burn: {yaw: Math.PI / 2 + 0.78, pitch: 0.1, radius: 3.7, height: 0.6, shift: -0.6},
}

/** 火花从哪儿喷：车头方向 / 高度（米）。 */
const EMIT: Readonly<Record<BenchFocus, {fwd: number; y: number}>> = {
  side: {fwd: 0, y: 0.55},
  front: {fwd: 0.78, y: 0.92},
  wheel: {fwd: 0.62, y: 0.3},
  rear: {fwd: -0.7, y: 0.42},
  burn: {fwd: -0.7, y: 0.42},
}

const SPARKS = 56
/** 试烧胎：每轮 3.2 s，0.3 s 蓄满、撑到 1.6 s 松开弹射（胎烟在松开时滚出一大团），剩下的时间让烟散开。 */
const BURN_CYCLE = 3.2
const BURN_RAMP = 0.3
const BURN_HOLD = 1.6
/** 第一轮等镜头转到车尾再开始。 */
const BURN_DELAY = 0.35
const WAVES = 8
const WAVE_LIFE = 0.55
const HITSTOP = 0.075
const HITSTOP_UP = 0.13

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export interface BenchFx {
  /** 改装台开着（只在开着时转镜头、出火花）。 */
  active: boolean
  focus(f: BenchFocus): void
  /** 玩家自己拖或缩放了镜头：停掉自动对焦。 */
  release(): void
  /** 装上 / 卸下一件；`tierUp` 时整套加倍。 */
  hit(focus: BenchFocus, gain: number, tierUp: boolean): void
  /** 每帧：推镜头、走粒子。返回这帧的看点偏移（世界坐标，加到看点上）。 */
  step(cam: BenchCam, stage: THREE.Vector3): THREE.Vector3
  /** 相机位置：顿帧时往看点推一下再弹回，加一点抖动（算完相机位置、lookAt 之前调）。 */
  shake(pos: THREE.Vector3, target: THREE.Vector3): void
  /** 展示车这帧往下沉多少（米，负数向下）；烧胎时带一点车身抖。 */
  bikeDy(): number
  /** 选中烧胎烟时展示车原地烧胎循环演示；`null` 停。 */
  demo(kind: 'burnout' | null): void
  /** 这一帧的烧胎强度 0..1（展示车后轮空转、冒胎烟）。 */
  burnout(): number
  /** 新一轮试烧胎开始的那一帧返回这轮撑多久（秒，给音效），其余帧 0。 */
  burnoutBeat(): number
  /** 喇叭试听：车头往外荡声波圈，`offsets` 是每一声相对现在的秒数。 */
  honk(offsets: readonly number[]): void
  /** 这一帧的间隔（秒，`step` 里量的）。 */
  dt(): number
  /**
   * 取景让开改装台面板：面板在右边就把画面主体平移到左边空地正中，底部抽屉就往上移
   * （`setViewOffset`，不动相机世界坐标、不会穿墙）。`panel` 每 0.25 s 读一次。
   */
  frame(camera: THREE.PerspectiveCamera, panel: () => DOMRect | undefined): void
  reset(): void
  dispose(): void
}

export function createBenchFx(scene: THREE.Scene): BenchFx {
  const sparkGeo = new THREE.BoxGeometry(0.014, 0.014, 0.12)
  sparkGeo.translate(0, 0, -0.06)
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  })
  const sparks = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARKS)
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  sparks.count = 0
  sparks.frustumCulled = false
  sparks.renderOrder = 4
  sparks.setColorAt(0, new THREE.Color())
  scene.add(sparks)

  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xf2b53a,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  })
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), ringMat)
  ring.rotation.x = -Math.PI / 2
  ring.visible = false
  ring.renderOrder = 3
  scene.add(ring)

  // 喇叭声波：漫画式「)))」，一段 110° 的细弧朝车头方向从喇叭往外扩，一声两道（一个 draw call）
  const waveGeo = new THREE.RingGeometry(0.9, 1, 24, 1, -0.96, 1.92)
  const waveMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  })
  const waves = new THREE.InstancedMesh(waveGeo, waveMat, WAVES)
  waves.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  waves.count = 0
  waves.visible = false
  waves.frustumCulled = false
  waves.renderOrder = 4
  waves.setColorAt(0, new THREE.Color())
  scene.add(waves)
  let waveAt: number[] = []
  let demoKind: 'burnout' | null = null
  let demoAt = 0
  let beat = -1
  const waveQ = new THREE.Quaternion()
  const camInv = new THREE.Quaternion()
  const spin = new THREE.Quaternion()

  const pos = new Float32Array(SPARKS * 3)
  const vel = new Float32Array(SPARKS * 3)
  const life = new Float32Array(SPARKS)
  const maxLife = new Float32Array(SPARKS)
  let alive = 0

  let shot: Shot | null = null
  let shift = 0
  let punch = 0
  let hitAt = -1e9
  let stopFor = 0
  let shakeAmp = 0
  let bounceAmp = 0
  let ringAt = -1e9
  let ringBig = false
  let pendingRing = false
  const look = new THREE.Vector3()
  const lookTarget = new THREE.Vector3()
  const tmpM = new THREE.Matrix4()
  const tmpQ = new THREE.Quaternion()
  const tmpV = new THREE.Vector3()
  const tmpC = new THREE.Color()
  const zAxis = new THREE.Vector3(0, 0, 1)
  const scaleOne = new THREE.Vector3(1, 1, 1)
  let emitAt = new THREE.Vector3()
  let heading = 0

  const now = () => performance.now() / 1000
  let last = now()
  let frameDt = 0
  let viewX = 0
  let viewY = 0
  let panelAt = -1
  let panelRect: DOMRect | undefined
  let viewCam: THREE.PerspectiveCamera | undefined
  const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  function clearView() {
    if (viewCam?.view?.enabled) {
      viewCam.clearViewOffset()
      viewCam.updateProjectionMatrix()
    }
    viewCam = undefined
    viewX = viewY = 0
    panelAt = -1
    panelRect = undefined
  }

  function spawn(focus: BenchFocus, n: number, power: number) {
    const e = EMIT[focus]
    const fx = -Math.sin(heading),
      fz = -Math.cos(heading)
    // 往相机那一侧喷（右手侧 = 镜头默认那边）
    const rx = Math.cos(heading),
      rz = -Math.sin(heading)
    for (let k = 0; k < n && alive < SPARKS; k++) {
      const i = alive++
      pos[i * 3] = emitAt.x + fx * e.fwd
      pos[i * 3 + 1] = emitAt.y + e.y
      pos[i * 3 + 2] = emitAt.z + fz * e.fwd
      const a = Math.random() * Math.PI * 2 // rng:visual
      const up = 0.35 + Math.random() * 0.9 // rng:visual
      const sp = (1.6 + Math.random() * 2.4) * power // rng:visual
      const side = 0.6 + Math.random() * 0.8 // rng:visual
      vel[i * 3] = (Math.cos(a) * 0.7 + rx * side) * sp
      vel[i * 3 + 1] = up * sp
      vel[i * 3 + 2] = (Math.sin(a) * 0.7 + rz * side) * sp
      maxLife[i] = 0.32 + Math.random() * 0.42 // rng:visual
      life[i] = maxLife[i]
    }
  }

  function drawSparks(dt: number, frozen: boolean) {
    let w = 0
    for (let i = 0; i < alive; i++) {
      if (!frozen) {
        life[i] -= dt
        if (life[i] <= 0) continue
        vel[i * 3 + 1] -= 9.8 * dt
        pos[i * 3] += vel[i * 3] * dt
        pos[i * 3 + 1] += vel[i * 3 + 1] * dt
        pos[i * 3 + 2] += vel[i * 3 + 2] * dt
        // 落地弹一下、贴地滑
        if (pos[i * 3 + 1] < look.y + 0.01 && vel[i * 3 + 1] < 0) {
          pos[i * 3 + 1] = look.y + 0.01
          vel[i * 3 + 1] *= -0.28
          vel[i * 3] *= 0.55
          vel[i * 3 + 2] *= 0.55
        }
      }
      if (w !== i) {
        pos.copyWithin(w * 3, i * 3, i * 3 + 3)
        vel.copyWithin(w * 3, i * 3, i * 3 + 3)
        life[w] = life[i]
        maxLife[w] = maxLife[i]
      }
      const t = life[w] / maxLife[w]
      tmpV.set(vel[w * 3], vel[w * 3 + 1], vel[w * 3 + 2])
      const speed = tmpV.length()
      tmpQ.setFromUnitVectors(zAxis, speed > 1e-4 ? tmpV.multiplyScalar(-1 / speed) : zAxis)
      const stretch = frozen ? 0.5 : 0.6 + Math.min(1.6, speed * 0.28)
      tmpM.compose(tmpV.set(pos[w * 3], pos[w * 3 + 1], pos[w * 3 + 2]), tmpQ, scaleOne.set(1, 1, stretch))
      sparks.setMatrixAt(w, tmpM)
      // 白热 → 金 → 暗红（加色混合，压暗即淡出）
      tmpC.setRGB(1, 0.55 + 0.45 * t, 0.18 + 0.7 * t * t).multiplyScalar(frozen ? 1.6 : 0.25 + 1.1 * t)
      sparks.setColorAt(w, tmpC)
      w++
    }
    alive = w
    sparks.count = alive
    sparks.visible = alive > 0
    sparks.instanceMatrix.needsUpdate = true
    if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true
  }

  function burnoutAt(t: number): number {
    if (demoKind !== 'burnout') return 0
    const u = t - demoAt
    if (u < 0) return 0
    const c = u % BURN_CYCLE
    if (c < BURN_RAMP) return (0.95 * c) / BURN_RAMP
    return c < BURN_HOLD ? 0.95 + 0.05 * Math.sin(c * 31) : 0
  }

  function drawWaves(t: number) {
    waveAt = waveAt.filter(at => t - at < WAVE_LIFE)
    let n = 0
    const fx = -Math.sin(heading),
      fz = -Math.cos(heading)
    // 弧面正对镜头，弧口转到车头在画面里的朝向
    if (!viewCam) {
      waves.count = 0
      waves.visible = false
      return
    }
    camInv.copy(viewCam.quaternion).invert()
    tmpV.set(fx, 0, fz).applyQuaternion(camInv)
    const ang = Math.hypot(tmpV.x, tmpV.y) > 0.2 ? Math.atan2(tmpV.y, tmpV.x) : 0
    waveQ.copy(viewCam.quaternion).multiply(spin.setFromAxisAngle(zAxis, ang))
    const d = EMIT.front.fwd + 0.04
    for (const at of waveAt) {
      const a = t - at
      if (a < 0 || n >= WAVES) continue
      const p = a / WAVE_LIFE
      const r = 0.06 + 0.3 * (1 - (1 - p) * (1 - p))
      tmpV.set(emitAt.x + fx * d, emitAt.y + EMIT.front.y - 0.04, emitAt.z + fz * d)
      tmpM.compose(tmpV, waveQ, scaleOne.set(r, r, r))
      waves.setMatrixAt(n, tmpM)
      waves.setColorAt(n, tmpC.setRGB(1, 0.95, 0.82).multiplyScalar(0.7 * (1 - p) ** 1.6))
      n++
    }
    waves.count = n
    waves.visible = n > 0
    if (!n) return
    waves.instanceMatrix.needsUpdate = true
    if (waves.instanceColor) waves.instanceColor.needsUpdate = true
  }

  const fx: BenchFx = {
    active: false,
    focus(f) {
      shot = SHOTS[f]
    },
    release() {
      shot = null
    },
    hit(focus, gain, tierUp) {
      const t = now()
      const still = calm()
      hitAt = t
      stopFor = tierUp ? HITSTOP_UP : HITSTOP
      shakeAmp = still ? 0 : tierUp ? 0.05 : gain > 0 ? 0.022 : 0.012
      punch = still ? 0 : tierUp ? 0.16 : gain > 0 ? 0.09 : 0.05
      bounceAmp = tierUp ? 0.06 : 0.035
      pendingRing = gain > 0 || tierUp
      ringBig = tierUp
      spawn(focus, tierUp ? SPARKS : gain > 0 ? 18 + Math.min(22, Math.round(gain * 1.2)) : 8, tierUp ? 1.35 : 1)
    },
    step(cam, stage) {
      const t = now()
      const dt = Math.min(0.05, Math.max(0, t - last))
      frameDt = dt
      last = t
      heading = cam.subjectYaw
      emitAt = stage
      look.copy(stage)
      if (shot) {
        const k = 1 - Math.exp(-dt * 4.2)
        const yaw = cam.subjectYaw + shot.yaw
        cam.orbitYaw += wrapPi(yaw - cam.orbitYaw) * k
        cam.orbitPitch += (shot.pitch - cam.orbitPitch) * k
        cam.orbitRadius += (shot.radius - cam.orbitRadius) * k
        cam.targetHeightOffset += (shot.height - cam.targetHeightOffset) * k
        shift += (shot.shift - shift) * k
      }
      // 看点沿车头平移（平滑，切部位不跳）
      lookTarget.set(-Math.sin(cam.subjectYaw) * shift, 0, -Math.cos(cam.subjectYaw) * shift)
      const since = t - hitAt
      const frozen = since < stopFor
      drawSparks(frozen ? 0 : dt, frozen)
      if (pendingRing && !frozen) {
        pendingRing = false
        ringAt = t
        ring.position.set(stage.x, stage.y + 0.03, stage.z)
      }
      const rt = t - ringAt
      const rDur = ringBig ? 0.6 : 0.42
      ring.visible = rt < rDur
      if (ring.visible) {
        const p = rt / rDur
        const s = (ringBig ? 2.6 : 1.5) * (0.25 + 0.75 * (1 - (1 - p) ** 3))
        ring.scale.set(s, s, s)
        ringMat.opacity = 0.85 * (1 - p) ** 1.5
      }
      drawWaves(t)
      return lookTarget
    },
    shake(p, target) {
      const since = now() - hitAt - stopFor
      // 顿帧：镜头猛地往车上一推；放开后弹回原位
      const push = since < 0 ? punch : since < 0.5 ? punch * Math.exp(-since * 9) : 0
      if (push > 0) p.lerp(target, push)
      if (since < 0 || since > 0.35 || shakeAmp <= 0) return
      const a = shakeAmp * Math.exp(-since * 11)
      p.x += Math.sin(since * 93) * a
      p.y += Math.sin(since * 71 + 1.3) * a * 0.8
      p.z += Math.cos(since * 87) * a
    },
    bikeDy() {
      const t = now()
      const burn = burnoutAt(t)
      const shudder = burn > 0 && !calm() ? burn * 0.005 * Math.sin(t * 73) : 0
      const since = t - hitAt
      if (since < 0 || since > 0.9) return shudder
      if (since < stopFor) return -bounceAmp * 0.5
      const u = since - stopFor
      return shudder - bounceAmp * Math.exp(-u * 7) * Math.cos(u * 26)
    },
    demo(kind) {
      if (kind === demoKind) return
      demoKind = kind
      demoAt = now() + BURN_DELAY
      beat = -1
    },
    burnout: () => burnoutAt(now()),
    burnoutBeat() {
      if (demoKind !== 'burnout') return 0
      const u = now() - demoAt
      const i = u < 0 ? -1 : Math.floor(u / BURN_CYCLE)
      if (i < 0 || i === beat) return 0
      beat = i
      // 中途切进来时这轮已经撑了一会儿：只给剩下的
      return Math.max(0, BURN_HOLD - (u - i * BURN_CYCLE))
    },
    honk(offsets) {
      const t = now()
      for (const o of offsets) waveAt.push(t + o, t + o + 0.07)
    },
    dt: () => frameDt,
    frame(camera, panel) {
      const t = now()
      if (t - panelAt > 0.25) {
        panelAt = t
        panelRect = panel()
      }
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      let ox = 0
      let oy = 0
      const r = panelRect
      if (r && r.width > 0 && r.height > 0) {
        if (r.left > w * 0.45) ox = (w - r.left) / 2
        else if (r.top > h * 0.3) oy = (h - r.top) / 2
      }
      const k = calm() ? 1 : 1 - Math.exp(-frameDt * 6)
      viewX += (ox - viewX) * k
      viewY += (oy - viewY) * k
      viewCam = camera
      camera.setViewOffset(w, h, Math.round(viewX), Math.round(viewY), w, h)
    },
    reset() {
      clearView()
      shot = null
      shift = 0
      alive = 0
      sparks.count = 0
      ring.visible = false
      hitAt = -1e9
      pendingRing = false
      demoKind = null
      waveAt = []
      waves.count = 0
      waves.visible = false
    },
    dispose() {
      clearView()
      scene.remove(sparks, ring, waves)
      waves.dispose()
      waveGeo.dispose()
      waveMat.dispose()
      sparks.dispose()
      sparkGeo.dispose()
      sparkMat.dispose()
      ring.geometry.dispose()
      ringMat.dispose()
    },
  }
  return fx
}
