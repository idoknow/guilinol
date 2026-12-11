/**
 * IDOK-644 活体生态粒子与奇遇金桂摇树系统（1 Draw Call 统一合批）：
 * 1. 白天：花坛/茶花谷/正门迎宾道周围翩翩起舞的双翼扑扇彩蝶 + 随风飘洒的金桂花瓣/红枫叶/樱花瓣；
 * 2. 夜晚：草海与灵湖水岸自动升腾的暖金/翠绿柔和流萤（萤火虫呼吸闪烁）；
 * 3. 动态爆发槽：支持任意位置触发花瓣雨爆发（摇奇遇金桂树 / 60s 随身拍照花瓣光环 / 气球浮空星尘尾迹 / 放飞炸星）；
 * 4. 8 棵「奇遇金桂古树」：靠近按 F 轻摇，漫天金桂花雨兜头洒下 + 立即获得 +15 游园券，形成零门槛「赚券→买波波球→浮空放飞」爽感闭环！
 */
import * as THREE from 'three'
import type { MldTier } from '../core/types.ts'
import { groundHeight } from '../terrain.ts'

export interface LuckyTreeSpot {
  readonly id: string
  readonly name: string
  readonly x: number
  readonly z: number
  readonly reward: number
}

/** 全园 8 棵奇遇金桂/花神树（覆盖正门外广场、正门内、中国城、灵湖畔、梦幻区、曼佗罗花谷）。 */
export const LUCKY_TREES: readonly LuckyTreeSpot[] = [
  { id: 'gate-outer-east', name: '迎宾金桂古树', x: 127.0, z: 236.0, reward: 20 },
  { id: 'gate-outer-west', name: '正门迎福桂树', x: 127.0, z: 272.0, reward: 15 },
  { id: 'gate-inner', name: '入园许愿金桂', x: 86.0, z: 271.0, reward: 15 },
  { id: 'china-gate', name: '中国城状元金桂', x: 112.0, z: 185.5, reward: 20 },
  { id: 'china-square', name: '精舍街百花树', x: 154.0, z: 168.0, reward: 15 },
  { id: 'linghu-shore', name: '灵湖听风古柳', x: 96.0, z: 126.0, reward: 18 },
  { id: 'dream-blossom', name: '梦幻星愿奇树', x: 132.0, z: -76.0, reward: 20 },
  { id: 'mantuoluo-camellia', name: '曼佗罗茶花古树', x: -38.0, z: -124.0, reward: 22 },
]

export interface AmbientLifeHandle {
  readonly mesh: THREE.InstancedMesh
  /** 在指定世界点爆发一阵漫天花瓣 / 星尘（摇树、放飞、浮空、特效包均复用）。 */
  burst(x: number, y: number, z: number, hex: number, count?: number, style?: 'petal' | 'spark'): void
  /** 开启随身 60 秒拍照花瓣雨光环（hex 可选金桂/樱粉/彩蝶）。 */
  startAura(seconds: number, hex?: number): void
  /** 离玩家最近且可摇的奇遇古树（≤ 4.2m）。 */
  nearbyLuckyTree(px: number, pz: number): { readonly tree: LuckyTreeSpot; readonly cooled: boolean } | null
  /** 按 F 摇树：返回发放的游园券数（冷却中返回 0）。 */
  shakeLuckyTree(tree: LuckyTreeSpot): number
  step(dt: number, t: number, night: number, px: number, py: number, pz: number): void
  reset(): void
  dispose(): void
}

/** 精细折纸蝴蝶 / 小巧花瓣共用几何（基础宽 6.4 cm，避免贴镜头出现巨型扁片）。 */
function buildWingGeo(): THREE.BufferGeometry {
  const pos = new Float32Array([
    // 左翼 2 △
    0, 0, -0.022,  -0.036, 0.004, -0.028,  -0.032, 0.0, 0.026,
    0, 0, -0.022,  -0.032, 0.0, 0.026,      0, 0, 0.022,
    // 右翼 2 △
    0, 0, -0.022,   0.032, 0.0, 0.026,      0.036, 0.004, -0.028,
    0, 0, -0.022,   0, 0, 0.022,            0.032, 0.0, 0.026,
  ])
  const side = new Float32Array([
    0, -1, -1,  0, -1, 0,
    0,  1,  1,  0,  0, 1,
  ])
  const uv = new Float32Array([
    0.5, 0,  0, 0,  0, 1,
    0.5, 0,  0, 1,  0.5, 1,
    0.5, 0,  1, 1,  1, 0,
    0.5, 0,  0.5, 1, 1, 1,
  ])
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 1))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return g
}

const LIFE_VERT = /* glsl */ `
attribute float aSide;
attribute vec4 aLifeMeta; // x=kind(0=花瓣,1=蝴蝶,2=萤火虫,3=星尘火花), y=phase, z=glow, w=alpha
uniform float uTime;
varying vec4 vMeta;
varying vec2 vUv;
varying vec3 vColor;
varying float vCamDist;

void main() {
  vMeta = aLifeMeta;
  vUv = uv;
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor;
  #else
    vColor = vec3( 1.0 );
  #endif
  vec3 p = position;
  float k = aLifeMeta.x;
  float ph = aLifeMeta.y * 6.2831853;
  if ( k > 0.5 && k < 1.5 ) {
    float flap = sin( uTime * 16.0 + ph ) * 0.92;
    float s = abs( aSide );
    if ( s > 0.5 ) {
      float c = cos( flap ), sn = sin( flap );
      float rx = p.x * c - p.y * sn * sign( aSide );
      float ry = abs( p.x ) * sn + p.y * c;
      p.x = rx;
      p.y = ry;
    }
  } else if ( k < 0.5 ) {
    p.y += abs( aSide ) * 0.008;
    p.z *= 0.78;
  } else {
    p *= 1.15;
  }
  vec4 wp = modelMatrix * instanceMatrix * vec4( p, 1.0 );
  vCamDist = length( cameraPosition - wp.xyz );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const LIFE_FRAG = /* glsl */ `
uniform float uTime;
varying vec4 vMeta;
varying vec2 vUv;
varying vec3 vColor;
varying float vCamDist;

void main() {
  // 贴近镜头 1.35 m 内柔和消隐，杜绝花瓣撞镜头变巨型黄块！
  float nearFade = smoothstep( 1.15, 2.0, vCamDist );
  float alpha = vMeta.w * nearFade;
  if ( alpha < 0.02 ) discard;
  float k = vMeta.x;
  vec2 d = ( vUv - vec2( 0.5 ) ) * 2.0;
  float r = length( d );
  if ( k > 1.5 ) {
    // 萤火虫 / 星尘柔光晕球
    float core = exp( -r * r * 5.2 );
    if ( core < 0.08 ) discard;
    float pulse = 0.7 + 0.3 * sin( uTime * 4.2 + vMeta.y * 12.0 );
    gl_FragColor = vec4( vColor * ( 1.35 + vMeta.z * 0.85 ) * pulse, core * alpha );
    return;
  }
  if ( r > 1.05 ) discard;
  // 蝴蝶翅膀花纹边缘加深 / 花瓣温润半透渐变
  vec3 col = vColor;
  if ( k > 0.5 ) {
    float wingEdge = smoothstep( 0.65, 1.02, r );
    col = mix( col * 1.12, col * 0.55, wingEdge );
  } else {
    col *= 1.05 - r * 0.14;
  }
  gl_FragColor = vec4( col, alpha * ( 1.0 - smoothstep( 0.82, 1.05, r ) ) );
}
`

interface AmbientParticle {
  kind: 0 | 1 | 2 | 3 // 0 petal, 1 butterfly, 2 firefly, 3 spark
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  ax: number; ay: number; az: number // home anchor for butterflies / fireflies
  life: number; maxLife: number
  scale: number; phase: number
  color: number; glow: number
  active: boolean
}

const PETAL_COLORS = [0xffd858, 0xffe88c, 0xffb8d0, 0xffe4ec, 0xf27646, 0xfff8dc] as const
const BUTTERFLY_COLORS = [0xffcf48, 0xff82b2, 0x6cd4ff, 0xc996ff, 0xfff4c8, 0xff9a52] as const
const FIREFLY_COLORS = [0xffe97a, 0xc8ff6e, 0xffc858] as const

export function createAmbientLife(tier: MldTier): AmbientLifeHandle {
  const mobile = tier === 'mobile'
  const nPetals = mobile ? 48 : 110
  const nButterflies = mobile ? 20 : 44
  const nFireflies = mobile ? 26 : 64
  const nBurst = mobile ? 70 : 160
  const total = nPetals + nButterflies + nFireflies + nBurst

  const geo = buildWingGeo()
  const metaArr = new Float32Array(total * 4)
  const metaAttr = new THREE.InstancedBufferAttribute(metaArr, 4)
  metaAttr.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aLifeMeta', metaAttr)

  const uniforms = { uTime: { value: 0 } }
  const mat = new THREE.ShaderMaterial({
    name: `mld-flora-ambient-mat:${tier}`,
    vertexShader: LIFE_VERT,
    fragmentShader: LIFE_FRAG,
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  })

  const mesh = new THREE.InstancedMesh(geo, mat, total)
  mesh.name = 'mld-flora-ambient'
  mesh.count = total
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  let seed = 0x77c10644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }

  const list: AmbientParticle[] = []
  // 0..nPetals: 随玩家与园外迎宾道持续飘落的花瓣雨
  for (let i = 0; i < nPetals; i++) {
    list.push({
      kind: 0,
      x: 130 + (rnd() - 0.5) * 40, y: 1.5 + rnd() * 7, z: 250 + (rnd() - 0.5) * 40,
      vx: 0, vy: -0.45 - rnd() * 0.35, vz: 0,
      ax: 0, ay: 0, az: 0,
      life: rnd() * 10, maxLife: 10,
      scale: 0.72 + rnd() * 0.62, phase: rnd(),
      color: PETAL_COLORS[i % PETAL_COLORS.length], glow: 0.15, active: true,
    })
  }
  // 彩蝶：锚定在奇遇古树与正门/中国城花坛上空，白天翩翩起舞
  const anchors = [
    ...LUCKY_TREES.map(t => [t.x, t.z] as const),
    [135, 250] as const, [118, 252] as const, [96, 254] as const, [115, 191] as const, [145, 192] as const,
  ]
  for (let i = 0; i < nButterflies; i++) {
    const a = anchors[i % anchors.length]
    const ax = a[0] + (rnd() - 0.5) * 8
    const az = a[1] + (rnd() - 0.5) * 8
    const ay = groundHeight(ax, az) + 1.15 + rnd() * 1.65
    list.push({
      kind: 1,
      x: ax, y: ay, z: az,
      vx: 0, vy: 0, vz: 0,
      ax, ay, az,
      life: 0, maxLife: 1,
      scale: 1.25 + rnd() * 0.65, phase: rnd(),
      color: BUTTERFLY_COLORS[i % BUTTERFLY_COLORS.length], glow: 0.25, active: true,
    })
  }
  // 流萤：入夜在玩家周围 26m 草地与水岸缓缓浮升闪烁
  for (let i = 0; i < nFireflies; i++) {
    list.push({
      kind: 2,
      x: 130 + (rnd() - 0.5) * 36, y: 0.8 + rnd() * 3.4, z: 248 + (rnd() - 0.5) * 36,
      vx: 0, vy: 0.15 + rnd() * 0.2, vz: 0,
      ax: 0, ay: 0, az: 0,
      life: rnd() * 6, maxLife: 6,
      scale: 1.1 + rnd() * 0.7, phase: rnd(),
      color: FIREFLY_COLORS[i % FIREFLY_COLORS.length], glow: 1.0, active: true,
    })
  }
  // 动态爆发池（摇树落桂花、拍照花瓣光环、浮空星尘、放飞炸星）
  const burstStart = nPetals + nButterflies + nFireflies
  for (let i = 0; i < nBurst; i++) {
    list.push({
      kind: 0,
      x: 0, y: -999, z: 0,
      vx: 0, vy: 0, vz: 0,
      ax: 0, ay: 0, az: 0,
      life: 0, maxLife: 1,
      scale: 1, phase: rnd(),
      color: 0xffd858, glow: 0.4, active: false,
    })
  }
  let burstCursor = 0

  const shakenAt = new Map<string, number>()
  let auraRemain = 0
  let auraColor = 0xffd858
  let auraClock = 0

  const _m = new THREE.Matrix4()
  const _q = new THREE.Quaternion()
  const _e = new THREE.Euler()
  const _p = new THREE.Vector3()
  const _s = new THREE.Vector3()
  const _c = new THREE.Color()

  const burst = (x: number, y: number, z: number, hex: number, count = 28, style: 'petal' | 'spark' = 'petal') => {
    for (let k = 0; k < count; k++) {
      const idx = burstStart + ((burstCursor++) % nBurst)
      const pt = list[idx]
      const a = rnd() * Math.PI * 2
      const sp = style === 'spark' ? (1.4 + rnd() * 3.4) : (0.6 + rnd() * 2.2)
      pt.kind = style === 'spark' ? 3 : 0
      pt.x = x + (rnd() - 0.5) * 0.9
      pt.y = y + (rnd() - 0.5) * 0.6
      pt.z = z + (rnd() - 0.5) * 0.9
      pt.vx = Math.cos(a) * sp
      pt.vy = style === 'spark' ? (1.2 + rnd() * 2.8) : (0.9 + rnd() * 1.8)
      pt.vz = Math.sin(a) * sp
      pt.life = 0
      pt.maxLife = style === 'spark' ? (1.6 + rnd() * 1.2) : (3.4 + rnd() * 2.2)
      pt.scale = style === 'spark' ? (1.35 + rnd() * 0.9) : (0.95 + rnd() * 0.75)
      pt.phase = rnd()
      pt.color = hex
      pt.glow = style === 'spark' ? 1.0 : 0.35
      pt.active = true
    }
  }

  return {
    mesh,
    burst,
    startAura(seconds, hex = 0xffd858) {
      auraRemain = Math.max(auraRemain, seconds)
      auraColor = hex
    },
    nearbyLuckyTree(px, pz) {
      let best: LuckyTreeSpot | null = null
      let bestD = 4.5
      for (const tr of LUCKY_TREES) {
        const d = Math.hypot(px - tr.x, pz - tr.z)
        if (d < bestD) {
          bestD = d
          best = tr
        }
      }
      if (!best) return null
      const last = shakenAt.get(best.id) ?? -1e9
      return { tree: best, cooled: performance.now() - last > 60_000 }
    },
    shakeLuckyTree(tree) {
      const last = shakenAt.get(tree.id) ?? -1e9
      const gy = groundHeight(tree.x, tree.z)
      // 无论冷却与否都能摇下浪漫金桂雨，有冷却控制领券防刷
      burst(tree.x, gy + 3.8, tree.z, 0xffd44a, 46, 'petal')
      burst(tree.x, gy + 3.4, tree.z, 0xfff2a8, 22, 'spark')
      if (performance.now() - last < 60_000) return 0
      shakenAt.set(tree.id, performance.now())
      auraRemain = Math.max(auraRemain, 25)
      auraColor = 0xffd858
      return tree.reward
    },
    step(dt, t, night, px, py, pz) {
      const h = Math.min(Math.max(dt, 0), 0.05)
      uniforms.uTime.value = t

      // 随身花瓣拍照光环持续洒瓣
      if (auraRemain > 0) {
        auraRemain = Math.max(0, auraRemain - h)
        auraClock -= h
        if (auraClock <= 0) {
          auraClock = 0.09
          const a = t * 2.4 + rnd() * 6.28
          burst(px + Math.cos(a) * 1.15, py + 2.25, pz + Math.sin(a) * 1.15, auraColor, 2, 'petal')
        }
      }

      const span = mobile ? 20 : 28
      for (let i = 0; i < total; i++) {
        const pt = list[i]
        const o = i * 4
        if (!pt.active) {
          metaArr[o + 3] = 0
          _m.makeScale(0, 0, 0)
          mesh.setMatrixAt(i, _m)
          continue
        }
        let alpha = 1
        if (i < nPetals) {
          // 持续飘落花瓣：离开玩家视野盒则重生在头顶上风处
          pt.x += (0.55 + Math.sin(t * 1.3 + pt.phase * 12) * 0.45) * h
          pt.z += (0.35 + Math.cos(t * 1.1 + pt.phase * 9) * 0.4) * h
          pt.y += pt.vy * h
          if (pt.y < py - 0.5 || Math.abs(pt.x - px) > span || Math.abs(pt.z - pz) > span) {
            pt.x = px + (rnd() - 0.5) * span * 1.7
            pt.z = pz + (rnd() - 0.5) * span * 1.7
            pt.y = py + 3.5 + rnd() * 5.5
          }
          _e.set(t * 2.2 + pt.phase * 9, t * 1.7 + pt.phase * 7, Math.sin(t * 3 + pt.phase * 6) * 0.9)
          alpha = 0.88 - night * 0.25
        } else if (i < nPetals + nButterflies) {
          // 白天彩蝶（入夜安静隐去，把舞台让给流萤）
          const ph = pt.phase * 6.283
          const orbitR = 1.4 + (pt.phase * 2.2)
          const ang = t * (0.75 + pt.phase * 0.55) + ph
          // 玩家靠近 5m 内彩蝶轻快绕主角起舞！
          const dPl = Math.hypot(px - pt.ax, pz - pt.az)
          const tx = dPl < 6.0 ? px + Math.cos(ang * 1.4) * (1.25 + pt.phase * 0.8) : pt.ax + Math.cos(ang) * orbitR
          const tz = dPl < 6.0 ? pz + Math.sin(ang * 1.4) * (1.25 + pt.phase * 0.8) : pt.az + Math.sin(ang * 1.2) * orbitR
          const ty = (dPl < 6.0 ? py + 1.35 : pt.ay) + Math.sin(t * 2.6 + ph) * 0.42
          const prevX = pt.x, prevZ = pt.z
          pt.x += (tx - pt.x) * Math.min(1, h * 3.2)
          pt.y += (ty - pt.y) * Math.min(1, h * 3.2)
          pt.z += (tz - pt.z) * Math.min(1, h * 3.2)
          const yaw = Math.atan2(pt.x - prevX, pt.z - prevZ)
          _e.set(0.18, yaw, 0)
          alpha = Math.max(0, 1 - night * 1.35)
        } else if (i < burstStart) {
          // 夜场流萤（傍晚起逐渐点亮，飘浮呼吸）
          const ph = pt.phase * 6.283
          pt.x += Math.sin(t * 0.8 + ph) * 0.55 * h
          pt.z += Math.cos(t * 0.7 + ph * 1.3) * 0.55 * h
          pt.y += Math.sin(t * 1.4 + ph) * 0.28 * h
          if (Math.abs(pt.x - px) > span || Math.abs(pt.z - pz) > span) {
            pt.x = px + (rnd() - 0.5) * span * 1.6
            pt.z = pz + (rnd() - 0.5) * span * 1.6
            pt.y = groundHeight(pt.x, pt.z) + 0.65 + rnd() * 2.8
          }
          _e.set(0, t + ph, 0)
          alpha = Math.max(0, (night - 0.12) * 1.18)
        } else {
          // 动态爆发粒子（摇树落桂花 / 拍照光环 / 星尘炸花）
          pt.life += h
          if (pt.life >= pt.maxLife) {
            pt.active = false
            metaArr[o + 3] = 0
            _m.makeScale(0, 0, 0)
            mesh.setMatrixAt(i, _m)
            continue
          }
          const drag = pt.kind === 3 ? 0.96 : 0.975
          pt.vx *= drag; pt.vz *= drag
          pt.vy -= (pt.kind === 3 ? 2.6 : 1.05) * h
          if (pt.kind === 0 && pt.vy < -0.95) pt.vy = -0.95
          pt.x += (pt.vx + Math.sin(t * 3.2 + pt.phase * 12) * 0.35) * h
          pt.y += pt.vy * h
          pt.z += (pt.vz + Math.cos(t * 2.9 + pt.phase * 10) * 0.35) * h
          _e.set(t * 4 + pt.phase * 9, t * 3 + pt.phase * 7, t * 2)
          alpha = 1 - Math.pow(pt.life / pt.maxLife, 1.8)
        }

        _p.set(pt.x, pt.y, pt.z)
        _q.setFromEuler(_e)
        const sc = pt.scale * (alpha > 0.01 ? 1 : 0)
        _s.setScalar(sc)
        _m.compose(_p, _q, _s)
        mesh.setMatrixAt(i, _m)
        _c.setHex(pt.color)
        mesh.setColorAt(i, _c)
        metaArr[o] = pt.kind
        metaArr[o + 1] = pt.phase
        metaArr[o + 2] = pt.glow
        metaArr[o + 3] = alpha
      }
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      metaAttr.needsUpdate = true
    },
    reset() {
      shakenAt.clear()
      auraRemain = 0
      for (let i = burstStart; i < total; i++) list[i].active = false
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
