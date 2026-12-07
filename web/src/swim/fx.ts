/**
 * Pooled, zero-allocation 3D swimming water FX (IDOK-951):
 * - Expanding concentric surface foam rings & V-wake ripples (1 InstancedMesh, 24 slots)
 * - Ballistic water splash droplets & plunge spray crown (1 InstancedMesh, 48 slots)
 * - Rising underwater air bubbles (1 InstancedMesh, 32 slots)
 *
 * Total GPU footprint: <= 3 draw calls while swimming, 0 draw calls (group hidden) on dry land.
 * Night-aware tinting adapts automatically to `env.night` so foam never glows neon at night.
 */

import * as THREE from 'three'
import {env} from '../look/time'
import {setSwimWaterRipple} from '../look/water'
import type {SwimFxEvent, SwimSnapshot} from './types'

const RING_POOL = 24
const DROP_POOL = 48
const BUBBLE_POOL = 32

interface RingSlot {
  active: boolean
  x: number
  y: number
  z: number
  age: number
  dur: number
  startScale: number
  endScale: number
  opacity: number
}

interface DropSlot {
  active: boolean
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  waterY: number
  age: number
  dur: number
  scale: number
}

interface BubbleSlot {
  active: boolean
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  waterY: number
  age: number
  dur: number
  scale: number
  phase: number
}

export interface SwimFxHandle {
  emit(event: SwimFxEvent): void
  update(dt: number, snap: SwimSnapshot, x: number, z: number, cameraPos?: THREE.Vector3): void
  clear(): void
  dispose(): void
  getActiveCounts(): {rings: number; drops: number; bubbles: number; visible: boolean}
}

export function createSwimFx(scene: THREE.Scene): SwimFxHandle {
  const group = new THREE.Group()
  group.name = 'swim-fx'
  group.visible = false
  scene.add(group)

  // Deterministic lightweight LCG for natural splash/bubble variation without polluting sim RNG.
  let seed = 0x51a7c3
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  // 1) Organic noise-broken surface foam wisps with per-instance fade & angular variation (zero bullseye rings).
  const ringGeo = new THREE.PlaneGeometry(2, 2)
  ringGeo.rotateX(-Math.PI / 2)
  const ringAlphas = new Float32Array(RING_POOL)
  const ringAlphaAttr = new THREE.InstancedBufferAttribute(ringAlphas, 1)
  ringAlphaAttr.setUsage(THREE.DynamicDrawUsage)
  ringGeo.setAttribute('aAlpha', ringAlphaAttr)
  const ringSeeds = new Float32Array(RING_POOL)
  const ringSeedAttr = new THREE.InstancedBufferAttribute(ringSeeds, 1)
  ringSeedAttr.setUsage(THREE.DynamicDrawUsage)
  ringGeo.setAttribute('aSeed', ringSeedAttr)
  const ringColorUniform = {value: new THREE.Color(0xeef8f5)}
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {uColor: ringColorUniform},
    vertexShader: `attribute float aAlpha; attribute float aSeed; varying vec2 vUv; varying float vAlpha; varying float vSeed;
      void main() {
        vUv = uv;
        vAlpha = aAlpha;
        vSeed = aSeed;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `uniform vec3 uColor; varying vec2 vUv; varying float vAlpha; varying float vSeed;
      void main() {
        if (vAlpha <= 0.004) discard;
        vec2 d = vUv * 2.0 - 1.0;
        float r = length(d);
        if (r >= 1.0) discard;
        float ang = atan(d.y, d.x);
        float wob = sin(ang * 4.0 + vSeed * 6.283) * 0.065 + sin(ang * 7.0 - vSeed * 11.3) * 0.04;
        float gap = 0.58 + 0.42 * sin(ang * 3.0 + vSeed * 9.4) * cos(ang * 5.0 - vSeed * 5.2);
        float rw = r + wob;
        float crest = exp(-pow((rw - 0.78) / 0.12, 2.0));
        float edge = smoothstep(1.0, 0.84, r);
        float a = clamp(crest * gap * edge * vAlpha * 0.30, 0.0, 0.34);
        if (a <= 0.004) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
  })
  const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, RING_POOL)
  ringMesh.frustumCulled = false
  ringMesh.renderOrder = 6
  group.add(ringMesh)

  // 2) Soft camera-facing feathered water mist & spray particles with per-instance alpha fade (zero hard dot stickers).
  const dropGeo = new THREE.PlaneGeometry(0.16, 0.16)
  const dropAlphas = new Float32Array(DROP_POOL)
  const dropAlphaAttr = new THREE.InstancedBufferAttribute(dropAlphas, 1)
  dropAlphaAttr.setUsage(THREE.DynamicDrawUsage)
  dropGeo.setAttribute('aAlpha', dropAlphaAttr)
  const dropSeeds = new Float32Array(DROP_POOL)
  const dropSeedAttr = new THREE.InstancedBufferAttribute(dropSeeds, 1)
  dropSeedAttr.setUsage(THREE.DynamicDrawUsage)
  dropGeo.setAttribute('aSeed', dropSeedAttr)
  const dropColorUniform = {value: new THREE.Color(0xf4fbf9)}
  const dropMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {uColor: dropColorUniform},
    vertexShader: `attribute float aAlpha; attribute float aSeed; varying vec2 vUv; varying float vAlpha; varying float vSeed;
      void main() {
        vUv = uv;
        vAlpha = aAlpha;
        vSeed = aSeed;
        vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(instanceMatrix[0].xyz);
        float sy = length(instanceMatrix[1].xyz);
        mvCenter.xy += position.xy * vec2(sx, sy);
        gl_Position = projectionMatrix * mvCenter;
      }`,
    fragmentShader: `uniform vec3 uColor; varying vec2 vUv; varying float vAlpha; varying float vSeed;
      void main() {
        if (vAlpha <= 0.004) discard;
        vec2 d = vUv * 2.0 - 1.0;
        float r = length(d);
        if (r >= 1.0) discard;
        float ang = atan(d.y, d.x);
        float wisp = 0.82 + 0.18 * sin(ang * 3.0 + vSeed * 6.283) * cos(ang * 2.0 - vSeed * 4.1);
        float core = exp(-r * r * 5.2 / max(wisp, 0.45));
        float mist = exp(-r * r * 2.2) * 0.40;
        float edge = smoothstep(1.0, 0.24, r);
        float a = clamp((core * 0.72 + mist) * edge * vAlpha * 0.72, 0.0, 0.68);
        if (a <= 0.004) discard;
        vec3 col = mix(uColor * 0.90, vec3(1.0), core * 0.34);
        gl_FragColor = vec4(col, a);
      }`,
  })
  const dropMesh = new THREE.InstancedMesh(dropGeo, dropMat, DROP_POOL)
  dropMesh.frustumCulled = false
  dropMesh.renderOrder = 7
  group.add(dropMesh)

  // 3) Translucent Fresnel rim-lit underwater air bubbles (hollow crystal center, bright aqua rim + specular pearl).
  const bubbleGeo = new THREE.SphereGeometry(0.062, 14, 12)
  const bubbleAlphas = new Float32Array(BUBBLE_POOL)
  const bubbleAlphaAttr = new THREE.InstancedBufferAttribute(bubbleAlphas, 1)
  bubbleAlphaAttr.setUsage(THREE.DynamicDrawUsage)
  bubbleGeo.setAttribute('aAlpha', bubbleAlphaAttr)
  const bubbleColorUniform = {value: new THREE.Color(0xeafcf9)}
  const bubbleMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {uColor: bubbleColorUniform},
    vertexShader: `attribute float aAlpha; varying vec3 vNormalV; varying vec3 vViewPos; varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vec3 nV = mat3(modelViewMatrix) * (mat3(instanceMatrix) * normal);
        vNormalV = length(nV) > 1e-5 ? normalize(nV) : vec3(0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }`,
    fragmentShader: `uniform vec3 uColor; varying vec3 vNormalV; varying vec3 vViewPos; varying float vAlpha;
      void main() {
        if (vAlpha <= 0.004) discard;
        vec3 n = normalize(vNormalV);
        vec3 v = normalize(vViewPos);
        float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.95);
        vec3 lDir = normalize(vec3(0.32, 0.84, 0.44));
        vec3 h = normalize(lDir + v);
        float spec = pow(max(dot(n, h), 0.0), 32.0);
        vec3 rimCol = mix(vec3(0.32, 0.84, 0.82), vec3(0.95, 1.0, 0.99), 0.38 + 0.62 * fresnel);
        vec3 col = mix(rimCol, uColor, 0.25) + vec3(1.0) * spec * 1.05;
        float a = clamp((0.04 + fresnel * 0.74 + spec * 0.88) * vAlpha, 0.0, 0.92);
        if (a <= 0.004) discard;
        gl_FragColor = vec4(col, a);
      }`,
  })
  const bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, BUBBLE_POOL)
  bubbleMesh.frustumCulled = false
  bubbleMesh.renderOrder = 7
  group.add(bubbleMesh)

  // 4) Cohesive underwater emerald-jade backdrop dome + 6-shell distance-fog mist volume (only visible when submerged):
  // exact same `uwFogCol` as `water.ts` underside fuses water ceiling, riverbed, and horizon seamlessly with zero hard line.
  const uwDomeWaterY = {value: 0}
  const uwDomeNight = {value: 0}
  const uwDomeGeo = new THREE.SphereGeometry(34, 18, 12)
  const uwDomeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: false,
    fog: false,
    uniforms: {uWaterY: uwDomeWaterY, uNight: uwDomeNight},
    vertexShader: `varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `uniform float uWaterY; uniform float uNight; varying vec3 vWorldPos;
      void main() {
        if (vWorldPos.y > uWaterY + 0.30) discard;
        float depthFrac = clamp((uWaterY - vWorldPos.y) / 18.0, 0.0, 1.0);
        vec3 uwFogCol = mix(vec3(0.08, 0.31, 0.31), vec3(0.025, 0.085, 0.105), uNight);
        vec3 deepCol  = mix(vec3(0.055, 0.22, 0.23), vec3(0.018, 0.065, 0.085), uNight);
        gl_FragColor = vec4(mix(uwFogCol, deepCol, smoothstep(0.0, 1.0, depthFrac) * 0.65), 1.0);
      }`,
  })
  const uwDomeMesh = new THREE.Mesh(uwDomeGeo, uwDomeMat)
  uwDomeMesh.frustumCulled = false
  uwDomeMesh.visible = false
  uwDomeMesh.renderOrder = 1
  scene.add(uwDomeMesh)

  // Merged 6-shell underwater distance-fog volume (r = 4.8..29 m -> 1 draw call only when camera is submerged):
  // keeps diver (<4 m) crystal-clear while smoothly absorbing coarse riverbed mosaic & eliminating any horizon seam.
  const fogShellRadii = [4.8, 7.6, 11.2, 16.0, 22.0, 29.0] as const
  const fogBaseGeo = new THREE.SphereGeometry(1, 16, 10)
  const basePos = fogBaseGeo.getAttribute('position')
  const baseIdx = fogBaseGeo.getIndex()!
  const vPerShell = basePos.count
  const iPerShell = baseIdx.count
  const fogPositions = new Float32Array(vPerShell * fogShellRadii.length * 3)
  const fogIndices = new Uint16Array(iPerShell * fogShellRadii.length)
  for (let s = 0; s < fogShellRadii.length; s++) {
    const rad = fogShellRadii[s]
    const vOff = s * vPerShell
    for (let i = 0; i < vPerShell; i++) {
      fogPositions[(vOff + i) * 3] = basePos.getX(i) * rad
      fogPositions[(vOff + i) * 3 + 1] = basePos.getY(i) * rad
      fogPositions[(vOff + i) * 3 + 2] = basePos.getZ(i) * rad
    }
    const iOff = s * iPerShell
    for (let i = 0; i < iPerShell; i++) {
      fogIndices[iOff + i] = baseIdx.getX(i) + vOff
    }
  }
  fogBaseGeo.dispose()
  const uwFogGeo = new THREE.BufferGeometry()
  uwFogGeo.setAttribute('position', new THREE.BufferAttribute(fogPositions, 3))
  uwFogGeo.setIndex(new THREE.BufferAttribute(fogIndices, 1))
  const uwFogMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    uniforms: {uWaterY: uwDomeWaterY, uNight: uwDomeNight},
    vertexShader: `varying vec3 vWorldPos; varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `uniform float uWaterY; uniform float uNight; varying vec3 vWorldPos; varying vec3 vDir;
      void main() {
        // Apply progressive absorption mist to horizontal/downward riverbed & banks; fade cleanly before Snell's window.
        float belowSurf = smoothstep(0.08, -0.03, vDir.y);
        if (belowSurf <= 0.005) discard;
        float depthFrac = clamp((uWaterY - vWorldPos.y) / 18.0, 0.0, 1.0);
        vec3 uwFogCol = mix(vec3(0.08, 0.31, 0.31), vec3(0.025, 0.085, 0.105), uNight);
        vec3 deepCol  = mix(vec3(0.055, 0.22, 0.23), vec3(0.018, 0.065, 0.085), uNight);
        vec3 col = mix(uwFogCol, deepCol, depthFrac * 0.40);
        // Extra horizon mist concentration fuses distant riverbed 100% into uwFogCol before the horizon edge.
        float horizonBand = exp(-pow(vDir.y / 0.14, 2.0)) * 0.26;
        gl_FragColor = vec4(col, clamp((0.35 + horizonBand) * belowSurf, 0.0, 0.72));
      }`,
  })
  const uwFogMesh = new THREE.Mesh(uwFogGeo, uwFogMat)
  uwFogMesh.frustumCulled = false
  uwFogMesh.visible = false
  uwFogMesh.renderOrder = 2
  scene.add(uwFogMesh)

  const rings: RingSlot[] = Array.from({length: RING_POOL}, () => ({
    active: false, x: 0, y: 0, z: 0, age: 0, dur: 1, startScale: 0.3, endScale: 2, opacity: 0,
  }))
  const drops: DropSlot[] = Array.from({length: DROP_POOL}, () => ({
    active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, waterY: 0, age: 0, dur: 0.6, scale: 1,
  }))
  const bubbles: BubbleSlot[] = Array.from({length: BUBBLE_POOL}, () => ({
    active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, waterY: 0, age: 0, dur: 1, scale: 1, phase: 0,
  }))

  let ringCursor = 0
  let dropCursor = 0
  let bubbleCursor = 0

  const _mat = new THREE.Matrix4()
  const _pos = new THREE.Vector3()
  const _quat = new THREE.Quaternion()
  const _scl = new THREE.Vector3()
  const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0)
  const _dayColor = new THREE.Color(0xf0faf6)
  const _nightColor = new THREE.Color(0x52706d)
  const _tmpColor = new THREE.Color()

  for (let i = 0; i < RING_POOL; i++) ringMesh.setMatrixAt(i, _zeroMat)
  for (let i = 0; i < DROP_POOL; i++) dropMesh.setMatrixAt(i, _zeroMat)
  for (let i = 0; i < BUBBLE_POOL; i++) bubbleMesh.setMatrixAt(i, _zeroMat)

  function spawnRing(x: number, y: number, z: number, startScale: number, endScale: number, dur: number): void {
    const idx = ringCursor
    const slot = rings[idx]
    ringCursor = (ringCursor + 1) % RING_POOL
    slot.active = true
    slot.x = x
    slot.y = y + 0.036
    slot.z = z
    slot.age = 0
    slot.dur = dur
    slot.startScale = startScale
    slot.endScale = endScale
    slot.opacity = 1
    ringSeeds[idx] = nextRand()
    ringSeedAttr.needsUpdate = true
  }

  function spawnDrop(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    waterY: number,
    scale: number,
    dur: number,
  ): void {
    const idx = dropCursor
    const slot = drops[idx]
    dropCursor = (dropCursor + 1) % DROP_POOL
    slot.active = true
    slot.x = x
    slot.y = y
    slot.z = z
    slot.vx = vx
    slot.vy = vy
    slot.vz = vz
    slot.waterY = waterY
    slot.age = 0
    slot.dur = dur
    slot.scale = scale
    dropSeeds[idx] = nextRand()
    dropSeedAttr.needsUpdate = true
  }

  function spawnBubble(x: number, y: number, z: number, waterY: number, scale: number): void {
    const slot = bubbles[bubbleCursor]
    bubbleCursor = (bubbleCursor + 1) % BUBBLE_POOL
    slot.active = true
    slot.x = x + (nextRand() - 0.5) * 0.24
    slot.y = y
    slot.z = z + (nextRand() - 0.5) * 0.24
    slot.vx = (nextRand() - 0.5) * 0.16
    slot.vy = 0.55 + nextRand() * 0.55
    slot.vz = (nextRand() - 0.5) * 0.16
    slot.waterY = waterY
    slot.age = 0
    slot.dur = 0.9 + nextRand() * 0.9
    slot.scale = scale
    slot.phase = nextRand() * Math.PI * 2
  }

  function emit(ev: SwimFxEvent): void {
    const p = Math.max(0.25, Math.min(2.0, ev.power))
    if (ev.kind === 'plunge') {
      // Compact double foam ring + lively radial splash crown.
      spawnRing(ev.x, ev.y, ev.z, 0.28, 1.38 * Math.min(1.3, p), 1.05)
      spawnRing(ev.x, ev.y, ev.z, 0.16, 0.92 * Math.min(1.3, p), 0.74)
      const count = Math.min(22, Math.round(12 + 7 * p))
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + (nextRand() - 0.5) * 0.35
        const spd = (0.85 + nextRand() * 1.35) * p
        spawnDrop(
          ev.x + Math.cos(angle) * 0.20,
          ev.y + 0.08,
          ev.z + Math.sin(angle) * 0.20,
          Math.cos(angle) * spd,
          (2.1 + nextRand() * 2.0) * Math.min(1.4, p),
          Math.sin(angle) * spd,
          ev.y,
          0.75 + nextRand() * 0.8 * Math.min(1.3, p),
          0.52 + nextRand() * 0.34,
        )
      }
      return
    }

    if (ev.kind === 'stroke' || ev.kind === 'kick') {
      const dirLen = Math.hypot(ev.dirX ?? 0, ev.dirZ ?? 0)
      const ux = dirLen > 0.05 ? (ev.dirX ?? 0) / dirLen : 0
      const uz = dirLen > 0.05 ? (ev.dirZ ?? 0) / dirLen : 0
      const perpX = -uz
      const perpZ = ux
      const shift = ev.kind === 'kick' ? -0.52 : 0.28
      const rx = ev.x + ux * shift
      const rz = ev.z + uz * shift
      spawnRing(rx, ev.y, rz, 0.22, 0.78 + 0.26 * Math.min(1.2, p), 0.78)
      const count = ev.kind === 'kick' ? 8 : Math.round(7 + 5 * p)
      for (let i = 0; i < count; i++) {
        const side = (i % 2 === 0 ? 1 : -1) * (0.18 + nextRand() * 0.22)
        const ang = nextRand() * Math.PI * 2
        const spd = (0.48 + nextRand() * 0.95) * p
        spawnDrop(
          rx + perpX * side + (nextRand() - 0.5) * 0.20,
          ev.y + 0.07,
          rz + perpZ * side + (nextRand() - 0.5) * 0.20,
          Math.cos(ang) * spd - ux * 0.35,
          (1.25 + nextRand() * 1.35) * p,
          Math.sin(ang) * spd - uz * 0.35,
          ev.y,
          0.62 + nextRand() * 0.65,
          0.38 + nextRand() * 0.24,
        )
      }
      return
    }

    if (ev.kind === 'wade') {
      spawnRing(ev.x, ev.y, ev.z, 0.18, 0.76 + 0.22 * p, 0.72)
      const count = 4
      for (let i = 0; i < count; i++) {
        const ang = nextRand() * Math.PI * 2
        const spd = (0.35 + nextRand() * 0.55) * p
        spawnDrop(
          ev.x + (nextRand() - 0.5) * 0.22,
          ev.y + 0.05,
          ev.z + (nextRand() - 0.5) * 0.22,
          Math.cos(ang) * spd,
          (0.85 + nextRand() * 0.8) * p,
          Math.sin(ang) * spd,
          ev.y,
          0.42 + nextRand() * 0.35,
          0.34 + nextRand() * 0.2,
        )
      }
      return
    }

    if (ev.kind === 'dive' || ev.kind === 'breach' || ev.kind === 'climb') {
      spawnRing(ev.x, ev.y, ev.z, 0.26, 1.8 * p, 1.15)
      const count = ev.kind === 'breach' ? 12 : 8
      for (let i = 0; i < count; i++) {
        const ang = nextRand() * Math.PI * 2
        const spd = (0.65 + nextRand() * 1.0) * p
        spawnDrop(
          ev.x + Math.cos(ang) * 0.18,
          ev.y + 0.06,
          ev.z + Math.sin(ang) * 0.18,
          Math.cos(ang) * spd,
          (1.4 + nextRand() * 1.5) * p,
          Math.sin(ang) * spd,
          ev.y,
          0.55 + nextRand() * 0.55,
          0.42 + nextRand() * 0.25,
        )
      }
      if (ev.kind === 'dive') {
        for (let i = 0; i < 6; i++) spawnBubble(ev.x, ev.y - 0.35 - nextRand() * 0.3, ev.z, ev.y, 0.7 + nextRand() * 0.6)
      }
      return
    }

    if (ev.kind === 'bubble') {
      const count = p > 1.0 ? 8 : 6
      for (let i = 0; i < count; i++) {
        // Clear hierarchy: 1-2 larger translucent lead pearl bubbles near mouth + fine trailing bubbles.
        const sz = i === 0 ? 1.05 + nextRand() * 0.42 : i === 1 ? 0.72 + nextRand() * 0.32 : 0.34 + nextRand() * 0.36
        spawnBubble(ev.x, ev.y, ev.z, ev.y + 4.0, sz)
      }
    }
  }

  let wakeRingTimer = 0
  let activeRings = 0
  let activeDrops = 0
  let activeBubbles = 0
  let uwDomeActive = false

  function update(rawDt: number, snap: SwimSnapshot, x: number, z: number, cameraPos?: THREE.Vector3): void {
    const dt = Math.min(0.1, Math.max(0, rawDt))

    // Feed real-time interactive swimmer ripple into the planar river shader (`look/water.ts`).
    if (snap.inWater && Number.isFinite(snap.waterY)) {
      const rippleStrength =
        snap.phase === 'diving'
          ? Math.max(0.15, 0.65 - snap.submersion * 0.18)
          : snap.phase === 'wading'
            ? Math.min(0.75, 0.22 + snap.swimSpeed * 0.25)
            : Math.min(1.0, 0.45 + snap.swimSpeed * 0.22)
      setSwimWaterRipple(x, snap.waterY, z, rippleStrength, snap.flowX, snap.flowZ, snap.vx, snap.vz, snap.strokePhase)

      // Ambient continuous surface wake wisp centered around torso (subtle & compact).
      if (snap.phase === 'surface' || (snap.phase === 'wading' && snap.swimSpeed > 0.25)) {
        wakeRingTimer += dt
        const interval = snap.swimSpeed > 2.2 ? 0.36 : snap.swimSpeed > 0.4 ? 0.56 : 1.05
        if (wakeRingTimer >= interval) {
          wakeRingTimer = 0
          spawnRing(x, snap.waterY, z, 0.18, 0.62 + Math.min(0.36, snap.swimSpeed * 0.12), 0.70)
        }
      }
    } else {
      setSwimWaterRipple(0, 0, 0, 0, 0, 0, 0, 0, 0)
      wakeRingTimer = 0
    }

    // Adapt foam & droplet luminance cleanly to day/night so water spray stays realistic at night.
    const night = Math.max(0, Math.min(1, env.night))
    _tmpColor.copy(_dayColor).lerp(_nightColor, night * 0.82)
    ringColorUniform.value.copy(_tmpColor)
    dropColorUniform.value.copy(_tmpColor)
    bubbleColorUniform.value.copy(_tmpColor)

    // Toggle underwater horizon dome + distance-fog shells with Schmitt hysteresis so surface strokes never flicker.
    if (snap.inWater && Number.isFinite(snap.waterY) && cameraPos) {
      const sub = snap.waterY - cameraPos.y
      const enterThr = snap.phase === 'diving' ? 0.05 : 0.14
      const exitThr = snap.phase === 'diving' ? 0.01 : 0.04
      uwDomeActive = uwDomeActive ? sub > exitThr : sub > enterThr
    } else {
      uwDomeActive = false
    }
    if (uwDomeActive && cameraPos) {
      uwDomeMesh.visible = true
      uwDomeMesh.position.copy(cameraPos)
      uwFogMesh.visible = true
      uwFogMesh.position.copy(cameraPos)
      uwDomeWaterY.value = snap.waterY
      uwDomeNight.value = night
    } else {
      uwDomeMesh.visible = false
      uwFogMesh.visible = false
    }

    let rCount = 0
    let ringDirty = false
    for (let i = 0; i < RING_POOL; i++) {
      const r = rings[i]
      if (!r.active) {
        if (ringAlphas[i] !== 0) {
          ringAlphas[i] = 0
          ringDirty = true
        }
        continue
      }
      r.age += dt
      if (r.age >= r.dur) {
        r.active = false
        ringAlphas[i] = 0
        ringMesh.setMatrixAt(i, _zeroMat)
        ringDirty = true
        continue
      }
      const u = r.age / r.dur
      const easeOut = 1 - (1 - u) * (1 - u)
      const s = r.startScale + (r.endScale - r.startScale) * easeOut
      const fadeIn = Math.min(1, u * 6)
      const fadeOut = (1 - u) * (1 - u)
      ringAlphas[i] = fadeIn * fadeOut
      _pos.set(r.x, r.y, r.z)
      _scl.set(s, 1, s)
      _mat.compose(_pos, _quat, _scl)
      ringMesh.setMatrixAt(i, _mat)
      ringDirty = true
      rCount++
    }
    if (ringDirty) {
      ringMesh.instanceMatrix.needsUpdate = true
      ringAlphaAttr.needsUpdate = true
    }

    let dCount = 0
    let dropDirty = false
    for (let i = 0; i < DROP_POOL; i++) {
      const d = drops[i]
      if (!d.active) {
        if (dropAlphas[i] !== 0) {
          dropAlphas[i] = 0
          dropDirty = true
        }
        continue
      }
      d.age += dt
      d.vy -= 9.8 * dt
      d.x += d.vx * dt
      d.y += d.vy * dt
      d.z += d.vz * dt
      if (d.age >= d.dur || d.y < d.waterY - 0.05) {
        d.active = false
        dropAlphas[i] = 0
        dropMesh.setMatrixAt(i, _zeroMat)
        dropDirty = true
        continue
      }
      const u = d.age / d.dur
      const fadeIn = Math.min(1, u * 8)
      const fadeOut = Math.pow(1 - u, 1.55)
      dropAlphas[i] = fadeIn * fadeOut
      const s = d.scale * (0.72 + u * 0.55)
      _pos.set(d.x, d.y, d.z)
      _scl.set(s, s * (1 + Math.abs(d.vy) * 0.12), s)
      _mat.compose(_pos, _quat, _scl)
      dropMesh.setMatrixAt(i, _mat)
      dropDirty = true
      dCount++
    }
    if (dropDirty) {
      dropMesh.instanceMatrix.needsUpdate = true
      dropAlphaAttr.needsUpdate = true
    }

    let bCount = 0
    let bubbleDirty = false
    const surfaceCap = Number.isFinite(snap.waterY) ? snap.waterY - 0.04 : Infinity
    for (let i = 0; i < BUBBLE_POOL; i++) {
      const b = bubbles[i]
      if (!b.active) {
        if (bubbleAlphas[i] !== 0) {
          bubbleAlphas[i] = 0
          bubbleDirty = true
        }
        continue
      }
      b.age += dt
      const capY = Math.min(b.waterY, surfaceCap)
      b.x += (b.vx + Math.sin(b.age * 7 + b.phase) * 0.14) * dt
      b.y += b.vy * dt
      b.z += (b.vz + Math.cos(b.age * 6.3 + b.phase) * 0.14) * dt
      if (b.age >= b.dur || b.y >= capY) {
        b.active = false
        bubbleAlphas[i] = 0
        bubbleMesh.setMatrixAt(i, _zeroMat)
        bubbleDirty = true
        continue
      }
      const u = b.age / b.dur
      const fadeIn = Math.min(1, u * 6)
      const fadeOut = Math.min(1, (1 - u) * 3.5)
      const surfFade = Math.min(1, Math.max(0, (capY - b.y) / 0.22))
      bubbleAlphas[i] = fadeIn * fadeOut * surfFade
      const s = b.scale * (0.68 + 0.42 * Math.sin(Math.min(1, u * 1.35) * Math.PI * 0.5))
      _pos.set(b.x, b.y, b.z)
      _scl.setScalar(s)
      _mat.compose(_pos, _quat, _scl)
      bubbleMesh.setMatrixAt(i, _mat)
      bubbleDirty = true
      bCount++
    }
    if (bubbleDirty) {
      bubbleMesh.instanceMatrix.needsUpdate = true
      bubbleAlphaAttr.needsUpdate = true
    }

    activeRings = rCount
    activeDrops = dCount
    activeBubbles = bCount
    group.visible = rCount > 0 || dCount > 0 || bCount > 0
  }

  function clear(): void {
    for (let i = 0; i < RING_POOL; i++) {
      rings[i].active = false
      ringAlphas[i] = 0
      ringMesh.setMatrixAt(i, _zeroMat)
    }
    for (let i = 0; i < DROP_POOL; i++) {
      drops[i].active = false
      dropAlphas[i] = 0
      dropMesh.setMatrixAt(i, _zeroMat)
    }
    for (let i = 0; i < BUBBLE_POOL; i++) {
      bubbles[i].active = false
      bubbleAlphas[i] = 0
      bubbleMesh.setMatrixAt(i, _zeroMat)
    }
    ringMesh.instanceMatrix.needsUpdate = true
    ringAlphaAttr.needsUpdate = true
    dropMesh.instanceMatrix.needsUpdate = true
    dropAlphaAttr.needsUpdate = true
    bubbleMesh.instanceMatrix.needsUpdate = true
    bubbleAlphaAttr.needsUpdate = true
    activeRings = activeDrops = activeBubbles = 0
    group.visible = false
    uwDomeActive = false
    uwDomeMesh.visible = false
    uwFogMesh.visible = false
    setSwimWaterRipple(0, 0, 0, 0, 0, 0, 0, 0, 0)
  }

  function dispose(): void {
    clear()
    group.removeFromParent()
    uwDomeMesh.removeFromParent()
    uwFogMesh.removeFromParent()
    ringGeo.dispose()
    ringMat.dispose()
    dropGeo.dispose()
    dropMat.dispose()
    bubbleGeo.dispose()
    bubbleMat.dispose()
    uwDomeGeo.dispose()
    uwDomeMat.dispose()
    uwFogGeo.dispose()
    uwFogMat.dispose()
  }

  return {
    emit,
    update,
    clear,
    dispose,
    getActiveCounts: () => ({
      rings: activeRings,
      drops: activeDrops,
      bubbles: activeBubbles,
      visible: group.visible,
    }),
  }
}
