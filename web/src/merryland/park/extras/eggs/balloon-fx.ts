/**
 * 气球放飞特效池（L1）：一个 THREE.Points、一次 draw call、固定容量环形缓冲。
 *
 * - 容量 FX_POOL（桌面 640 / 手机 320 颗）：十几个人同时放飞也只是把最老的粒子顶掉，CPU / GPU 成本封顶不随人数涨；
 * - 每颗粒子：位置、速度、颜色、大小、寿命、重力、阻力、是否闪烁；全部在一个 step 里推进；
 * - 全死时不上传缓冲、整组隐藏。
 */
import * as THREE from 'three'
import { FX_POOL } from './balloon-wish.ts'

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
uniform float uViewH;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min( 56.0, aSize * projectionMatrix[1][1] * uViewH * 0.5 / max( 0.2, -mv.z ) );
  vCol = aColor;
  vA = aAlpha;
}
`

const FRAG = /* glsl */ `
uniform float uDark;
varying vec3 vCol;
varying float vA;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot( p, p );
  if ( d > 1.0 || vA <= 0.0 ) discard;
  float a = vA * smoothstep( 1.0, 0.15, d );
  vec3 c = mix( vCol, vec3( 1.0, 0.98, 0.92 ), smoothstep( 0.3, 0.0, d ) * 0.65 ) * ( 1.0 + uDark * 0.7 );
  gl_FragColor = vec4( c, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface BalloonFx {
  readonly points: THREE.Points
  readonly capacity: number
  /** 放一颗粒子。 */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, hex: number, size: number, life: number, grav?: number, drag?: number, twinkle?: boolean): void
  /** 球形炸花：n 颗，速度 speed（米/秒）上下浮动。 */
  burst(x: number, y: number, z: number, hex: number, n: number, speed: number, size?: number, life?: number, seed?: number): void
  /** 水平光环：n 颗沿圆周向外扩（地面金圈 / 空中礼环）。 */
  ring(x: number, y: number, z: number, hex: number, n: number, speed: number, size?: number, life?: number): void
  step(dt: number, night: number): void
  alive(): number
  dispose(): void
}

export function createBalloonFx(lo: boolean): BalloonFx {
  const N = lo ? FX_POOL.mobile : FX_POOL.desktop
  const pos = new Float32Array(N * 3)
  const vel = new Float32Array(N * 3)
  const col = new Float32Array(N * 3)
  const size = new Float32Array(N)
  const alpha = new Float32Array(N)
  const age = new Float32Array(N)
  const life = new Float32Array(N)
  const grav = new Float32Array(N)
  const drag = new Float32Array(N)
  const tw = new Uint8Array(N)
  const baseSize = new Float32Array(N)
  let cursor = 0
  let aliveN = 0
  let dirty = false

  const g = new THREE.BufferGeometry()
  const pAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const cAttr = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage)
  const sAttr = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  const aAttr = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage)
  g.setAttribute('position', pAttr)
  g.setAttribute('aColor', cAttr)
  g.setAttribute('aSize', sAttr)
  g.setAttribute('aAlpha', aAttr)
  const uniforms = { uViewH: { value: 900 }, uDark: { value: 0 } }
  const m = new THREE.ShaderMaterial({
    name: 'mld-balloon-fx',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
  })
  const points = new THREE.Points(g, m)
  points.name = 'mld-balloon-fx'
  points.frustumCulled = false
  points.renderOrder = 9
  points.visible = false
  const sz = new THREE.Vector2()
  points.onBeforeRender = renderer => {
    renderer.getDrawingBufferSize(sz)
    uniforms.uViewH.value = sz.y
  }
  const c = new THREE.Color()

  const emit: BalloonFx['emit'] = (x, y, z, vx, vy, vz, hex, s, l, gr = 1.2, dr = 0.9, twinkle = false) => {
    const i = cursor
    cursor = (cursor + 1) % N
    if (life[i]! <= 0 || age[i]! >= life[i]!) aliveN++
    const k = i * 3
    pos[k] = x
    pos[k + 1] = y
    pos[k + 2] = z
    vel[k] = vx
    vel[k + 1] = vy
    vel[k + 2] = vz
    c.setHex(hex)
    col[k] = c.r
    col[k + 1] = c.g
    col[k + 2] = c.b
    baseSize[i] = s
    size[i] = s
    alpha[i] = 1
    age[i] = 0
    life[i] = Math.max(0.05, l)
    grav[i] = gr
    drag[i] = dr
    tw[i] = twinkle ? 1 : 0
    dirty = true
    points.visible = true
  }

  // 黄金角均布的球面方向（不用 全局随机数：各端同一 seed 画面一致）
  const GA = Math.PI * (3 - Math.sqrt(5))
  return {
    points,
    capacity: N,
    emit,
    burst(x, y, z, hex, n, speed, s = 0.16, l = 1.3, seed = 0) {
      for (let i = 0; i < n; i++) {
        const yy = 1 - ((i + 0.5) / n) * 2
        const r = Math.sqrt(1 - yy * yy)
        const a = i * GA + seed
        const sp = speed * (0.72 + 0.28 * Math.sin(i * 12.9898 + seed * 7.1) ** 2)
        emit(x, y, z, Math.cos(a) * r * sp, yy * sp + speed * 0.15, Math.sin(a) * r * sp, hex, s, l * (0.8 + 0.2 * ((i * 7) % 5) / 4), 1.6, 1.4, i % 3 === 0)
      }
    },
    ring(x, y, z, hex, n, speed, s = 0.14, l = 1.1) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        emit(x, y, z, Math.cos(a) * speed, 0.25, Math.sin(a) * speed, hex, s, l, 0, 1.6, false)
      }
    },
    step(dt, night) {
      uniforms.uDark.value = night
      if (aliveN <= 0) {
        if (points.visible) points.visible = false
        return
      }
      const h = Math.min(Math.max(dt, 0), 0.05)
      let n = 0
      for (let i = 0; i < N; i++) {
        if (alpha[i]! <= 0) continue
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
        const fade = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3
        alpha[i] = tw[i] ? fade * (0.45 + 0.55 * Math.abs(Math.sin(age[i]! * 17 + i))) : fade
        size[i] = baseSize[i]! * (tw[i] ? 1 : 1 - t * 0.35)
      }
      aliveN = n
      if (dirty || n > 0) {
        pAttr.needsUpdate = true
        cAttr.needsUpdate = true
        sAttr.needsUpdate = true
        aAttr.needsUpdate = true
        dirty = false
      }
      if (n === 0) points.visible = false
    },
    alive: () => aliveN,
    dispose() {
      g.dispose()
      m.dispose()
    },
  }
}
