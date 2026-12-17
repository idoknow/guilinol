/**
 * 洞里的机关与光景：镜石（石墩 + 磨亮的方解石板 + 地上十六格刻度）、光台（天窗下的晶簇）、
 * 三盏灯芯（石花座 + 晶球）、天窗光柱、洞口天光、浮尘。
 */
import * as THREE from 'three'
import {floorY} from '../cave/field'
import {BEAM_H, COLORS, MIRROR_HALF, MIRRORS, SOURCE, TARGETS} from '../cave/layout'
import {seq, vnoise3} from '../cave/noise'
import {RD_HEAD_GLSL, RD_NOISE_GLSL} from './glsl'
import type {LightUniforms} from './lights'
import {rockMaterial} from './rock'

const CRYSTAL_VERT = /* glsl */ `
varying vec3 vW;
varying vec3 vN;
varying vec3 vL;
void main() {
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
#ifdef USE_INSTANCING
  lp = instanceMatrix * lp;
  ln = mat3(instanceMatrix) * ln;
#endif
  vec4 wp = modelMatrix * lp;
  vW = wp.xyz;
  vL = position;
  vN = normalize(mat3(modelMatrix) * ln);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const CRYSTAL_FRAG = /* glsl */ `
${RD_HEAD_GLSL}
uniform vec3 rdTintC;
uniform float rdEmit;
uniform float rdSel;
uniform float rdMirror;
varying vec3 vW;
varying vec3 vN;
varying vec3 vL;
void main() {
  vec3 P = vW;
  vec3 V = normalize(cameraPosition - P);
  vec3 N = normalize(vN);
  float fr = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  if (!gl_FrontFacing) N = -N;
  vec3 alb = mix(rdTintC * 0.25, vec3(0.018, 0.02, 0.024), rdMirror);
  vec3 col = rdLit(P, N, V, alb, 1.0, mix(90.0, 320.0, rdMirror), 1.0);
  // 镜面：反射方向上一层冷银的假环境（上亮下暗），掠射时更亮
  vec3 R = reflect(-V, N);
  vec3 env = mix(vec3(0.006, 0.007, 0.009), vec3(0.05, 0.056, 0.064), smoothstep(-0.2, 0.7, R.y));
  env += vec3(0.02) * smoothstep(0.6, 0.62, rdNoise(R * 3.0));
  col += env * (0.35 + fr * 2.5) * rdMirror;
  float inner = 0.6 + 0.4 * rdNoise(vL * 7.0 + rdTime * 0.3);
  col += rdTintC * rdEmit * inner;
  col += rdTintC * fr * (0.15 + rdEmit * 0.6);
  col += vec3(0.9, 0.95, 1.0) * fr * rdSel * 0.9;
  col = rdAtmos(col, P);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const SHAFT_VERT = /* glsl */ `
varying vec3 vW;
varying vec3 vN;
varying float vH;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vH = uv.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`
const SHAFT_FRAG = /* glsl */ `
${RD_NOISE_GLSL}
uniform float rdTime;
uniform vec3 rdShaftC;
varying vec3 vW;
varying vec3 vN;
varying float vH;
void main() {
  vec3 V = normalize(cameraPosition - vW);
  float thick = pow(abs(dot(normalize(vN), V)), 1.6);
  float dust = 0.65 + 0.7 * rdNoise(vec3(vW.x * 1.8, vW.y * 0.7 + rdTime * 0.25, vW.z * 1.8));
  float k = thick * dust * smoothstep(0.0, 0.25, vH) * smoothstep(1.0, 0.7, vH);
  gl_FragColor = vec4(rdShaftC * k, 1.0);
}
`

const PORTAL_FRAG = /* glsl */ `
${RD_NOISE_GLSL}
uniform float rdTime;
varying vec2 vUv;
void main() {
  // 洞口外：上面天光，下面一片被晒亮的竹叶
  vec3 sky = vec3(2.6, 3.0, 3.4);
  vec3 leaf = vec3(0.9, 1.6, 0.55);
  float n = rdNoise(vec3(vUv * vec2(14.0, 10.0), rdTime * 0.15));
  float leaves = smoothstep(0.62, 0.3, vUv.y + (n - 0.5) * 0.5);
  vec3 c = mix(sky, leaf * (0.6 + n * 0.8), leaves);
  gl_FragColor = vec4(c * 1.0, 1.0);
}
`
const SKY_FRAG = /* glsl */ `
${RD_NOISE_GLSL}
uniform float rdTime;
varying vec2 vUv;
void main() {
  // 天窗：边缘参差的亮口，口上搭着几枝藤叶
  vec2 c = vUv - 0.5;
  float a = atan(c.y, c.x);
  float r = length(c) * 2.0;
  float edge = 0.62 + 0.22 * rdNoise(vec3(cos(a) * 2.0, sin(a) * 2.0, 4.0));
  float open = smoothstep(edge, edge - 0.12, r);
  float n = rdNoise(vec3(vUv * 9.0, rdTime * 0.1));
  float leaves = smoothstep(0.58, 0.66, n) * smoothstep(0.15, 0.6, r);
  vec3 col = mix(vec3(1.3, 1.5, 1.7), vec3(0.08, 0.14, 0.05), leaves);
  gl_FragColor = vec4(col * open, open);
}
`
const PORTAL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const DUST_VERT = /* glsl */ `
${RD_HEAD_GLSL}
attribute float aSeed;
varying vec3 vC;
void main() {
  vec3 p = position;
  float t = rdTime * 0.12 + aSeed * 17.0;
  p += vec3(sin(t * 1.3 + aSeed * 5.0), sin(t * 0.7 + aSeed * 3.0) * 0.6, cos(t * 1.1 + aSeed * 7.0)) * 0.6;
  vec3 c = vec3(0.0);
  for (int i = 0; i < RD_MAX_LIGHTS; i++) {
    if (i >= rdLN) break;
    float d = length(rdL[i].xyz - p);
    c += rdLC[i].rgb * rdWin(d, abs(rdL[i].w)) / (1.0 + d * d * 0.3);
  }
  float dl = length(rdLamp.xyz - p);
  c += rdLampC * rdWin(dl, rdLamp.w) / (1.0 + dl * dl * 0.4);
  vC = c * 0.9;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(26.0 / -mv.z, 1.0, 6.0);
  gl_Position = projectionMatrix * mv;
}
`
const DUST_FRAG = /* glsl */ `
varying vec3 vC;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.0, length(d));
  gl_FragColor = vec4(vC * a, 1.0);
}
`

export interface PropsOpts {
  maxLights: number
  maxBeams: number
  lowPower: boolean
}

function noOBC<M extends THREE.Material>(m: M): M {
  m.onBeforeCompile = () => {}
  return m
}

export function buildProps(lights: LightUniforms, o: PropsOpts) {
  const group = new THREE.Group()
  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.Material[] = []
  const track = <G extends THREE.BufferGeometry>(g: G): G => {
    geos.push(g)
    return g
  }
  const defines = {RD_MAX_LIGHTS: o.maxLights, RD_MAX_BEAMS: o.maxBeams}
  const crystal = (tint: readonly number[], emit: number, mirror = 0): THREE.ShaderMaterial => {
    const m = noOBC(
      new THREE.ShaderMaterial({
        defines,
        uniforms: {
          ...lights,
          rdTintC: {value: new THREE.Color(tint[0], tint[1], tint[2])},
          rdEmit: {value: emit},
          rdSel: {value: 0},
          rdMirror: {value: mirror},
        },
        vertexShader: CRYSTAL_VERT,
        fragmentShader: CRYSTAL_FRAG,
      }),
    )
    mats.push(m)
    return m
  }
  const stone = rockMaterial(lights, {kind: 'stone', maxLights: o.maxLights, maxBeams: o.maxBeams, detail: !o.lowPower})
  mats.push(stone)

  /** 粗石墩：车床 + 噪声 */
  const drum = (r0: number, h: number, seed: number, flare = 1.15): THREE.BufferGeometry => {
    const pts: THREE.Vector2[] = []
    for (let i = 0; i <= 10; i++) {
      const t = i / 10
      const r = r0 * (flare - (flare - 0.82) * Math.sin(t * Math.PI * 0.5)) * (t > 0.92 ? 1 - (t - 0.92) * 4 : 1)
      pts.push(new THREE.Vector2(r, t * h - 0.15))
    }
    pts.push(new THREE.Vector2(0.001, h - 0.12))
    const g = new THREE.LatheGeometry(pts, 14)
    const p = g.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      const k = 1 + vnoise3(p.getX(i) * 3 + seed, p.getY(i) * 3, p.getZ(i) * 3) * 0.12
      p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k)
    }
    g.computeVertexNormals()
    return track(g)
  }

  // ── 镜石 ──
  // 圆镜：双面抛光石片，嵌在一圈粗石环里，石环底下一截石颈接石墩
  const DISC_R = MIRROR_HALF * 0.86
  const slabGeo = track(new THREE.CylinderGeometry(DISC_R, DISC_R, 0.05, 40, 1))
  slabGeo.rotateX(Math.PI / 2)
  const rimGeo = track(new THREE.TorusGeometry(DISC_R + 0.05, 0.085, 12, 64))
  {
    const p = rimGeo.attributes.position as THREE.BufferAttribute
    for (let k = 0; k < p.count; k++) {
      const s = 1 + vnoise3(p.getX(k) * 5, p.getY(k) * 5, p.getZ(k) * 5) * 0.05
      p.setXYZ(k, p.getX(k) * s, p.getY(k) * s, p.getZ(k) * (1 + (s - 1) * 4))
    }
    rimGeo.computeVertexNormals()
  }
  const dotGeo = track(new THREE.SphereGeometry(0.035, 6, 4))
  const ringGeo = track(new THREE.RingGeometry(0.92, 1.0, 48))
  ringGeo.rotateX(-Math.PI / 2)
  const ringMat = noOBC(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  mats.push(ringMat)
  const mirrors = MIRRORS.map((m, i) => {
    const [x, z] = m.p
    const fy = floorY(x, z)
    const root = new THREE.Group()
    root.position.set(x, fy, z)
    // 石墩顶刚好托住石环底
    const ped = new THREE.Mesh(drum(0.42, BEAM_H - DISC_R - 0.1, i * 1.7), stone)
    root.add(ped)
    const pivot = new THREE.Group()
    pivot.position.y = BEAM_H
    root.add(pivot)
    const sm = crystal([0.75, 0.82, 0.9], 0.02, 1)
    const slab = new THREE.Mesh(slabGeo, sm)
    pivot.add(slab)
    const rim = new THREE.Mesh(rimGeo, stone)
    rim.rotation.z = i * 1.3
    pivot.add(rim)
    // 地上十六格刻度：当前朝向那两格亮
    const dm = noOBC(new THREE.MeshBasicMaterial({color: 0xffffff}))
    mats.push(dm)
    const dots = new THREE.InstancedMesh(dotGeo, dm, 16)
    const mx = new THREE.Matrix4()
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8
      mx.makeTranslation(Math.cos(a) * 0.78, 0.06, Math.sin(a) * 0.78)
      dots.setMatrixAt(k, mx)
      dots.setColorAt(k, new THREE.Color(0.05, 0.05, 0.05))
    }
    dots.frustumCulled = false
    root.add(dots)
    const ring = new THREE.Mesh(ringGeo, ringMat.clone())
    mats.push(ring.material as THREE.Material)
    ring.position.y = 0.04
    root.add(ring)
    group.add(root)
    return {root, pivot, slab: sm, dots, ring, angle: 0, step: -1}
  })
  const dotOn = new THREE.Color(1.6, 1.45, 1.2),
    dotOff = new THREE.Color(0.05, 0.045, 0.04)
  /** a：法线角（弧度，xz 平面，0 = +x，朝 +z 为正）；sel：靠近时的高亮 0–1 */
  function setMirror(i: number, a: number, step: number, sel: number): void {
    const m = mirrors[i]
    // 板子正面是本地 +z：绕 y 转 θ 后正面朝 (sin θ, cos θ)，要等于 (cos a, sin a)
    m.pivot.rotation.y = Math.PI / 2 - a
    m.slab.uniforms.rdSel.value = sel
    ;(m.ring.material as THREE.MeshBasicMaterial).opacity = sel * 0.35
    if (m.step !== step) {
      m.step = step
      const s = ((step % 8) + 8) % 8
      for (let k = 0; k < 16; k++) m.dots.setColorAt(k, k % 8 === s ? dotOn : dotOff)
      if (m.dots.instanceColor) m.dots.instanceColor.needsUpdate = true
    }
  }

  // ── 光台：天窗光落在一簇方解石上 ──
  const [sx, sz] = SOURCE.p
  const sfy = floorY(sx, sz)
  const srcRoot = new THREE.Group()
  srcRoot.position.set(sx, sfy, sz)
  srcRoot.add(new THREE.Mesh(drum(0.75, 0.95, 4.2), stone))
  const oct = track(new THREE.OctahedronGeometry(1, 0))
  const srcMat = crystal([1.0, 0.86, 0.66], 1.4)
  const rnd = seq(77)
  const crystals = new THREE.InstancedMesh(oct, srcMat, 9)
  const q = new THREE.Quaternion(),
    e = new THREE.Euler()
  for (let i = 0; i < 9; i++) {
    const big = i === 0
    const a = rnd() * 6.283
    e.set(big ? Math.PI / 2 : (rnd() - 0.5) * 1.1, a, big ? 0 : (rnd() - 0.5) * 1.1)
    q.setFromEuler(e)
    const p = big
      ? new THREE.Vector3(0, BEAM_H, -0.1)
      : new THREE.Vector3(Math.cos(a) * 0.35, 0.95 + rnd() * 0.2, Math.sin(a) * 0.35)
    const s = big
      ? new THREE.Vector3(0.16, 0.55, 0.16)
      : new THREE.Vector3(0.07 + rnd() * 0.05, 0.22 + rnd() * 0.3, 0.07 + rnd() * 0.05)
    crystals.setMatrixAt(i, new THREE.Matrix4().compose(p, q, s))
  }
  srcRoot.add(crystals)
  group.add(srcRoot)

  // ── 灯芯：石花座 + 晶球（球里先透一点要的颜色） ──
  const orbGeo = track(new THREE.IcosahedronGeometry(0.3, 3))
  const targets = TARGETS.map((t, i) => {
    const [x, z] = t.p
    const fy = floorY(x, z)
    const root = new THREE.Group()
    root.position.set(x, fy, z)
    root.add(new THREE.Mesh(drum(0.36, 1.02, 11 + i * 2.3, 1.4), stone))
    const c = COLORS[t.color]
    const om = crystal(c, 0.12)
    const orb = new THREE.Mesh(orbGeo, om)
    orb.position.y = BEAM_H
    root.add(orb)
    const pm = crystal(c, 0.05)
    const petals = new THREE.InstancedMesh(oct, pm, 7)
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * 6.283
      e.set(Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7)
      q.setFromEuler(e)
      petals.setMatrixAt(
        k,
        new THREE.Matrix4().compose(
          new THREE.Vector3(Math.cos(a) * 0.3, 1.04, Math.sin(a) * 0.3),
          q,
          new THREE.Vector3(0.05, 0.2 + (k % 3) * 0.05, 0.05),
        ),
      )
    }
    root.add(petals)
    group.add(root)
    return {root, orb: om, petals: pm}
  })
  function setTarget(i: number, lit: number, hint: number): void {
    const t = targets[i]
    t.orb.uniforms.rdEmit.value = 0.1 + hint * 0.25 + lit * 5.5
    t.petals.uniforms.rdEmit.value = 0.03 + lit * 1.6
  }

  // ── 天窗光柱 ──
  const shaftTop = 30.5
  const shaftH = shaftTop - sfy
  const shaftGeo = track(new THREE.CylinderGeometry(1.25, 2.4, shaftH, 28, 1, true))
  const shaftMat = noOBC(
    new THREE.ShaderMaterial({
      uniforms: {rdTime: lights.rdTime, rdShaftC: {value: new THREE.Color(0.07, 0.075, 0.08)}},
      vertexShader: SHAFT_VERT,
      fragmentShader: SHAFT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  )
  mats.push(shaftMat)
  const shaft = new THREE.Mesh(shaftGeo, shaftMat)
  shaft.position.set(sx + 0.3, sfy + shaftH / 2, sz - 0.25)
  shaft.renderOrder = 4
  group.add(shaft)
  const skyGeo = track(new THREE.CircleGeometry(2.8, 32))
  skyGeo.rotateX(Math.PI / 2)
  const skyMat = noOBC(
    new THREE.ShaderMaterial({
      uniforms: {rdTime: lights.rdTime},
      vertexShader: PORTAL_VERT,
      fragmentShader: SKY_FRAG,
      transparent: true,
      depthWrite: false,
    }),
  )
  mats.push(skyMat)
  const sky = new THREE.Mesh(skyGeo, skyMat)
  sky.position.set(sx + 0.6, 30.8, sz - 0.5)
  group.add(sky)

  // ── 洞口天光 ──
  const portalGeo = track(new THREE.PlaneGeometry(14, 11))
  const portalMat = noOBC(
    new THREE.ShaderMaterial({
      uniforms: {rdTime: lights.rdTime},
      vertexShader: PORTAL_VERT,
      fragmentShader: PORTAL_FRAG,
    }),
  )
  mats.push(portalMat)
  const portal = new THREE.Mesh(portalGeo, portalMat)
  portal.position.set(0, 3.2, -50.3)
  group.add(portal)

  // ── 浮尘 ──
  const nDust = o.lowPower ? 220 : 520
  const dp = new Float32Array(nDust * 3),
    ds = new Float32Array(nDust)
  const dr = seq(4242)
  for (let i = 0; i < nDust; i++) {
    let x: number, y: number, z: number
    const k = dr()
    if (k < 0.35) {
      // 天窗光柱里
      const a = dr() * 6.283,
        r = Math.sqrt(dr()) * 2
      x = sx + Math.cos(a) * r
      z = sz + Math.sin(a) * r
      y = sfy + 0.5 + dr() * 14
    } else if (k < 0.5) {
      x = (dr() - 0.5) * 5
      z = -48 + dr() * 10
      y = 0.8 + dr() * 3.5
    } else {
      x = (dr() - 0.5) * 40
      z = -8 + dr() * 36
      y = 0.4 + dr() * 7
    }
    dp.set([x, y, z], i * 3)
    ds[i] = dr()
  }
  const dustGeo = track(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dp, 3))
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(ds, 1))
  const dustMat = noOBC(
    new THREE.ShaderMaterial({
      defines,
      uniforms: {...lights},
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  )
  mats.push(dustMat)
  const dust = new THREE.Points(dustGeo, dustMat)
  dust.frustumCulled = false
  dust.renderOrder = 7
  group.add(dust)

  return {
    group,
    setMirror,
    setTarget,
    /** 天窗亮度（终章时略降，让彩光当主角） */
    setSky(k: number): void {
      shaftMat.uniforms.rdShaftC.value.setRGB(0.07 * k, 0.075 * k, 0.08 * k)
    },
    materials: mats,
    dispose(): void {
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
      for (const m of mirrors) m.dots.dispose()
      crystals.dispose()
    },
  }
}
