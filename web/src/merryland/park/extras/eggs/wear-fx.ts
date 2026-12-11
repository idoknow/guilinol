/**
 * 随身特效粒子池（L1）：一个 THREE.Points、一次 draw call，所有人的环绕 / 拖尾粒子共用。
 *
 * - 前段「常驻格」：每人一块 WEAR_SLOT_BLOCK 格，系统每帧直接写位置（萤火绕身、月环、新月、绣球坠子）；
 * - 后段「环形池」：emit 发出、按寿命自己飞（花瓣、水花、金星、泡泡），满了顶掉最老的 → 人再多成本也封顶；
 * - 片元里按形状画：光点 / 四瓣桂花 / 水滴 / 四角星 / 新月 / 绣球 / 泡泡，不用贴图；
 * - 全空时不上传、整组隐藏。
 */
import * as THREE from 'three'

export const WEAR_SHAPE = { glow: 0, flower: 1, drop: 2, star: 3, moon: 4, xiuqiu: 5, bubble: 6 } as const
export type WearShape = (typeof WEAR_SHAPE)[keyof typeof WEAR_SHAPE]

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
attribute float aShape;
attribute float aRot;
uniform float uViewH;
varying vec3 vCol;
varying float vA;
varying float vShape;
varying float vRot;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min( 96.0, aSize * projectionMatrix[1][1] * uViewH * 0.5 / max( 0.2, -mv.z ) );
  vCol = aColor;
  vA = aAlpha;
  vShape = aShape;
  vRot = aRot;
}
`

const FRAG = /* glsl */ `
uniform float uDark;
varying vec3 vCol;
varying float vA;
varying float vShape;
varying float vRot;
void main() {
  if ( vA <= 0.0 ) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  p.y = -p.y;
  float cs = cos( vRot ), sn = sin( vRot );
  vec2 q = vec2( cs * p.x - sn * p.y, sn * p.x + cs * p.y );
  float r = length( q );
  vec3 col = vCol;
  float a = 0.0;
  float glow = 0.0;
  if ( vShape < 0.5 ) {
    // 光点：中心白热、外圈柔
    a = pow( 1.0 - smoothstep( 0.0, 1.0, r ), 1.4 );
    col = mix( vCol * 0.86, vec3( 1.0, 0.98, 0.9 ), smoothstep( 0.4, 0.0, r ) * 0.85 );
    glow = 1.0;
  } else if ( vShape < 1.5 ) {
    // 四瓣桂花：花瓣圆头、花心橙
    float th = atan( q.y, q.x );
    float edge = 0.36 + 0.6 * pow( abs( cos( 2.0 * th ) ), 0.7 );
    a = 1.0 - smoothstep( edge - 0.14, edge, r );
    col = mix( vec3( 0.86, 0.46, 0.1 ), vCol * 1.06, smoothstep( 0.1, 0.26, r ) );
    col *= 0.92 + 0.12 * ( 1.0 - r );
    glow = 0.25;
  } else if ( vShape < 2.5 ) {
    // 水滴：圆底尖顶，左上高光
    float dc = 0.52 - length( q - vec2( 0.0, -0.22 ) );
    float dt = ( q.y > -0.22 && q.y < 0.9 ) ? ( 0.52 * ( 0.9 - q.y ) / 1.12 - abs( q.x ) ) : -1.0;
    a = smoothstep( 0.0, 0.08, max( dc, dt ) );
    col = mix( vCol, vec3( 1.0 ), smoothstep( 0.16, 0.0, length( q - vec2( -0.16, -0.1 ) ) ) * 0.9 );
    glow = 0.35;
  } else if ( vShape < 3.5 ) {
    // 四角星：十字长芒 + 白心
    float k = abs( q.x ) * abs( q.y );
    a = clamp( ( 1.0 - r ) * 0.018 / ( k + 0.018 ) + smoothstep( 0.4, 0.0, r ), 0.0, 1.0 );
    col = mix( vCol, vec3( 1.0, 0.99, 0.94 ), smoothstep( 0.3, 0.0, r ) * 0.8 );
    glow = 1.0;
  } else if ( vShape < 4.5 ) {
    // 新月：大圆减偏心圆，外圈一层淡晕
    float d1 = 0.78 - r;
    float d2 = length( q - vec2( 0.3, 0.2 ) ) - 0.64;
    float body = smoothstep( 0.0, 0.05, min( d1, d2 ) );
    float halo = ( 1.0 - smoothstep( 0.55, 1.0, r ) ) * 0.28;
    a = max( body, halo );
    col = mix( vCol * 1.25, vCol, body );
    glow = 0.8;
  } else if ( vShape < 5.5 ) {
    // 绣球：红球金线、左上高光
    a = 1.0 - smoothstep( 0.86, 0.98, r );
    float ln = min( min( abs( q.x ), abs( q.y ) ), min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071 );
    col = mix( vCol, vec3( 0.95, 0.76, 0.3 ), 1.0 - smoothstep( 0.05, 0.1, ln ) );
    col *= 0.62 + 0.5 * smoothstep( 1.1, 0.0, length( q - vec2( -0.35, 0.38 ) ) );
    glow = 0.2;
  } else {
    // 泡泡：透明心、亮边、高光点
    a = ( 1.0 - smoothstep( 0.88, 1.0, r ) ) * ( 0.18 + 0.82 * smoothstep( 0.55, 0.92, r ) );
    a = max( a, smoothstep( 0.18, 0.0, length( q - vec2( -0.34, 0.34 ) ) ) );
    col = mix( vCol, vec3( 1.0 ), 0.55 );
    glow = 0.4;
  }
  a *= vA;
  if ( a < 0.01 ) discard;
  col *= 1.0 + uDark * glow * 0.85;
  gl_FragColor = vec4( col, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface WearFx {
  readonly points: THREE.Points
  readonly capacity: number
  /** 常驻格数（= 块数 × 每块格数）。 */
  readonly fixedN: number
  /** 写常驻格 i（alpha ≤ 0 = 不画）。 */
  setFixed(i: number, x: number, y: number, z: number, hex: number, size: number, alpha: number, shape: WearShape, rot?: number): void
  /** 清空第 block 块常驻格。 */
  clearBlock(block: number): void
  /** 发一颗：grav 向下加速度（负数 = 上浮），drag 阻尼，spin 自转（弧度/秒），twinkle 闪烁。 */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, hex: number, size: number, life: number, shape: WearShape, grav?: number, drag?: number, spin?: number, twinkle?: boolean): void
  step(dt: number, night: number): void
  /** 环形池里活着的颗数 + 常驻格亮着的格数。 */
  alive(): number
  dispose(): void
}

export function createWearFx(capacity: number, blocks: number, blockSize: number): WearFx {
  const N = capacity
  const F = Math.min(N - 64, blocks * blockSize)
  const pos = new Float32Array(N * 3)
  const vel = new Float32Array(N * 3)
  const col = new Float32Array(N * 3)
  const size = new Float32Array(N)
  const alpha = new Float32Array(N)
  const shape = new Float32Array(N)
  const rot = new Float32Array(N)
  const spin = new Float32Array(N)
  const age = new Float32Array(N)
  const life = new Float32Array(N)
  const grav = new Float32Array(N)
  const drag = new Float32Array(N)
  const tw = new Uint8Array(N)
  const base = new Float32Array(N)
  let cursor = F
  let ringAlive = 0
  let fixedOn = 0

  const g = new THREE.BufferGeometry()
  const attr = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage)
  const pAttr = attr(pos, 3)
  const cAttr = attr(col, 3)
  const sAttr = attr(size, 1)
  const aAttr = attr(alpha, 1)
  const hAttr = attr(shape, 1)
  const rAttr = attr(rot, 1)
  g.setAttribute('position', pAttr)
  g.setAttribute('aColor', cAttr)
  g.setAttribute('aSize', sAttr)
  g.setAttribute('aAlpha', aAttr)
  g.setAttribute('aShape', hAttr)
  g.setAttribute('aRot', rAttr)
  const uniforms = { uViewH: { value: 900 }, uDark: { value: 0 } }
  const m = new THREE.ShaderMaterial({
    name: 'mld-wear-fx',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
  })
  const points = new THREE.Points(g, m)
  points.name = 'mld-wear-fx'
  points.frustumCulled = false
  points.renderOrder = 9
  points.visible = false
  const sz = new THREE.Vector2()
  points.onBeforeRender = renderer => {
    renderer.getDrawingBufferSize(sz)
    uniforms.uViewH.value = sz.y
  }
  const c = new THREE.Color()
  const paint = (i: number, hex: number) => {
    c.setHex(hex)
    const k = i * 3
    col[k] = c.r
    col[k + 1] = c.g
    col[k + 2] = c.b
  }

  return {
    points,
    capacity: N,
    fixedN: F,
    setFixed(i, x, y, z, hex, s, a, sh, r = 0) {
      if (i < 0 || i >= F) return
      const k = i * 3
      pos[k] = x
      pos[k + 1] = y
      pos[k + 2] = z
      paint(i, hex)
      size[i] = s
      alpha[i] = Math.max(0, a)
      shape[i] = sh
      rot[i] = r
    },
    clearBlock(block) {
      const a0 = block * blockSize
      for (let i = a0; i < Math.min(F, a0 + blockSize); i++) alpha[i] = 0
    },
    emit(x, y, z, vx, vy, vz, hex, s, l, sh, gr = 0.6, dr = 0.8, sp = 0, twinkle = false) {
      const i = cursor
      cursor = cursor + 1 >= N ? F : cursor + 1
      if (!(life[i]! > 0 && age[i]! < life[i]!)) ringAlive++
      const k = i * 3
      pos[k] = x
      pos[k + 1] = y
      pos[k + 2] = z
      vel[k] = vx
      vel[k + 1] = vy
      vel[k + 2] = vz
      paint(i, hex)
      base[i] = s
      size[i] = s
      alpha[i] = 1
      shape[i] = sh
      rot[i] = (i * 2.39996) % 6.2832
      spin[i] = sp
      age[i] = 0
      life[i] = Math.max(0.05, l)
      grav[i] = gr
      drag[i] = dr
      tw[i] = twinkle ? 1 : 0
    },
    step(dt, night) {
      uniforms.uDark.value = night
      const h = Math.min(Math.max(dt, 0), 0.05)
      let on = 0
      for (let i = 0; i < F; i++) if (alpha[i]! > 0) on++
      fixedOn = on
      let n = 0
      if (ringAlive > 0) {
        for (let i = F; i < N; i++) {
          if (!(life[i]! > 0) || age[i]! >= life[i]!) continue
          age[i] = age[i]! + h
          const t = age[i]! / life[i]!
          if (t >= 1) {
            alpha[i] = 0
            size[i] = 0
            continue
          }
          n++
          const k = i * 3
          const d = Math.max(0, 1 - drag[i]! * h)
          vel[k] = vel[k]! * d
          vel[k + 1] = vel[k + 1]! * d - grav[i]! * h
          vel[k + 2] = vel[k + 2]! * d
          pos[k] = pos[k]! + vel[k]! * h
          pos[k + 1] = pos[k + 1]! + vel[k + 1]! * h
          pos[k + 2] = pos[k + 2]! + vel[k + 2]! * h
          rot[i] = rot[i]! + spin[i]! * h
          // 前 12% 淡入、后 40% 淡出；闪烁的颗按序号错相位
          const fin = Math.min(1, t / 0.12)
          const fout = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1
          const blink = tw[i] ? 0.55 + 0.45 * Math.sin(age[i]! * 14 + i) : 1
          alpha[i] = fin * fout * blink
          size[i] = base[i]! * (0.7 + 0.3 * fin)
        }
      }
      ringAlive = n
      const any = n + on > 0
      points.visible = any
      if (!any) return
      pAttr.needsUpdate = true
      cAttr.needsUpdate = true
      sAttr.needsUpdate = true
      aAttr.needsUpdate = true
      hAttr.needsUpdate = true
      rAttr.needsUpdate = true
    },
    alive: () => ringAlive + fixedOn,
    dispose() {
      g.dispose()
      m.dispose()
    },
  }
}
