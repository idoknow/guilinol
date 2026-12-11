/**
 * 梦幻旅程 V3 动态机械奇观 & 15 处交互秘宝靶标网格（1 DC，自定义金属自发光 Shader）。
 *
 * 合批以下全部动态 3D 机关为单个高帧率 Draw Call（仅在玩家进馆时显示）：
 * 1. 星渊巨型三轴反向旋转鎏金浑天仪 + 中心脉动星核（东墙银心前方 (11.15, 3.05, -0.65)）；
 * 2. 蒸汽巨兽双侧飞转鎏金大铜轮（西墙车头两侧）；
 * 3. 传奇宝箱升腾秘宝：五尖鎏金圣冠 + 悬浮龙脉宝石（随宝箱掀盖旋转升起，龙脉觉醒时绽放扩大）；
 * 4. 沿途 15 处动态旋转浮空秘宝靶标（严格按 hunt.ts HUNT_TARGETS 精确挂点，捕获窗内脉动放大，命中瞬爆收起）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { CHEST } from './acts.ts'
import { HUNT_TARGETS, type HuntKind } from './hunt.ts'

export interface DynamicPropsState {
  readonly t: number
  readonly levels: ArrayLike<number>
  readonly lid: number
  readonly dragon: number
  readonly fever: number
  readonly steamSurge: number
  /** 长度为 15，0=未出 / 1=活跃 / 2=命中 / 3=错过 / 4=隐藏未解锁 */
  readonly targetStates: ArrayLike<number>
  /** 当前最靠近光束锁定的靶标索引（-1=无）。 */
  readonly lockedIndex: number
}

export interface DynamicPropsView {
  readonly mesh: THREE.Mesh
  readonly budget: { readonly dc: number; readonly tri: number }
  place(site: THREE.Matrix4): void
  setVisible(on: boolean): void
  update(st: DynamicPropsState): void
  dispose(): void
}

interface Seg {
  readonly a: number
  readonly b: number
}

// 浑天仪悬于 x=10.75, y=3.42（外环 r=0.90 -> 最低 y=2.52 远超回站车顶 +0.72m，且第一人称完整入画不切顶！）
const GAL_CENTER: readonly [number, number, number] = [10.75, 3.42, -0.65]
// 双侧大铜轮收紧贴合蒸汽巨兽锅炉侧翼，远离 C→D 西 U 弯 (-10,-3.5) 扫掠包络
const WHEEL_L: readonly [number, number, number] = [-11.96, 1.04, -2.92]
const WHEEL_R: readonly [number, number, number] = [-11.96, 1.04, -1.64]

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

function drawRing(k: Kit, radius: number, tube: number, color: number, segR: number, segT: number, withSpokes = false): void {
  k.geo(color, new THREE.TorusGeometry(radius, tube, segT, segR), 0, 0, 0)
  if (withSpokes) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 4
      k.box(color, radius * 1.94, tube * 1.1, tube * 1.1, 0, 0, 0, 0, 0, a)
    }
  }
}

function drawTargetKind(k: Kit, kind: HuntKind, hidden: boolean, mobile: boolean): void {
  const seg = mobile ? 5 : 8
  if (hidden) {
    // 隐藏龙脉双棱金晶（极具稀缺与高价值辨识度）
    k.geo(0xffd24a, new THREE.DodecahedronGeometry(0.28, 0), 0, 0, 0)
    k.geo(0x2ae8cf, new THREE.TorusGeometry(0.36, 0.035, 5, seg), 0, 0, 0, Math.PI / 3, 0, 0)
    return
  }
  switch (kind) {
    case 'crystal':
      k.cone(0x28f0e0, 0.16, 0.42, 5, 0, 0, 0)
      k.cone(0x9ffcf4, 0.16, 0.36, 5, 0, 0, 0, 0, 1, 1)
      k.geo(0x52fff2, new THREE.DodecahedronGeometry(0.22, 0), 0, 0.05, 0)
      break
    case 'ember':
      k.geo(0xff7d2a, new THREE.DodecahedronGeometry(0.24, 0), 0, 0, 0)
      k.geo(0xffe082, new THREE.TorusGeometry(0.32, 0.032, 5, seg), 0, 0, 0, 0.6, 0.4, 0)
      break
    case 'star':
      k.geo(0x9ec8ff, new THREE.DodecahedronGeometry(0.24, 0), 0, 0, 0)
      k.geo(0xf4cf6a, new THREE.TorusGeometry(0.35, 0.03, 5, seg), 0, 0, 0)
      break
    case 'valve':
      k.geo(0xe8b442, new THREE.TorusGeometry(0.26, 0.045, 6, seg), 0, 0, 0)
      k.box(0xffd978, 0.48, 0.05, 0.05, 0, 0, 0)
      k.box(0xffd978, 0.05, 0.48, 0.05, 0, 0, 0)
      break
    case 'chalice':
      k.cyl(0xf2c242, 0.12, 0.22, 0.32, seg, 0, -0.1, 0)
      k.ball(0xffea94, 0.14, 0, 0.24, 0, 6, 4)
      break
    default:
      k.geo(0xffd24a, new THREE.DodecahedronGeometry(0.25, 0), 0, 0, 0)
      break
  }
}

export function createDynamicProps(mobile: boolean): DynamicPropsView {
  const b = new Bucket()
  const k = new Kit(b)
  const mark = (fn: () => void): Seg => {
    const a = vcount(b)
    fn()
    return { a, b: vcount(b) }
  }

  const rSeg = mobile ? 14 : 24
  const tSeg = mobile ? 5 : 8

  // 1. 星渊巨型三轴旋转鎏金浑天仪（原点构建，外环 r=0.90 高悬于回站廊上方且完整入画不切顶！）
  const ringOuter = mark(() => {
    drawRing(k, 0.90, 0.052, 0xe4b242, rSeg, tSeg)
    if (!mobile) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        k.box(0xfff0b2, 0.055, 0.14, 0.055, Math.cos(a) * 0.90, Math.sin(a) * 0.90, 0, 0, 0, a)
      }
    }
  })
  const ringMid = mark(() => {
    drawRing(k, 0.66, 0.042, 0xb8d4ff, rSeg, tSeg)
    if (!mobile) drawRing(k, 0.61, 0.022, 0xf2ca62, rSeg, 5)
  })
  const ringInner = mark(() => {
    drawRing(k, 0.42, 0.036, 0xf4cf6a, mobile ? 10 : 18, tSeg)
    k.geo(0xeef6ff, new THREE.DodecahedronGeometry(0.2, mobile ? 0 : 1), 0, 0, 0)
  })

  // 2. 蒸汽巨兽双侧飞转鎏金大铜轮（原点构建，r=0.38 严守西 U 弯净空）
  const wheelL = mark(() => drawRing(k, 0.38, 0.06, 0xd8a034, mobile ? 10 : 14, 5, true))
  const wheelR = mark(() => drawRing(k, 0.38, 0.06, 0xd8a034, mobile ? 10 : 14, 5, true))

  // 3. 传奇宝箱升腾黄金圣冠 + 龙脉宝珠（原点构建）
  const crown = mark(() => {
    k.geo(0xf6c844, new THREE.TorusGeometry(0.32, 0.055, 6, mobile ? 10 : 16), 0, 0, 0, Math.PI / 2, 0, 0)
    const spikes = mobile ? 5 : 7
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2
      k.cone(0xffdf72, 0.085, 0.28, 4, Math.cos(a) * 0.3, 0.04, Math.sin(a) * 0.3)
    }
    // 皇冠中央龙脉翠金宝石
    k.geo(0x36f0d4, new THREE.DodecahedronGeometry(0.18, 0), 0, 0.24, 0)
  })

  // 4. 沿途 15 处交互秘宝靶标（各自原点构建，每帧落位 + 自转 + 脉动缩放）
  const targets: Seg[] = []
  for (const t of HUNT_TARGETS) {
    targets.push(mark(() => drawTargetKind(k, t.kind, t.hidden === true, mobile)))
  }

  const geo = b.build()!
  const count = geo.attributes.position.count
  const P = geo.attributes.position as THREE.BufferAttribute
  const N = geo.attributes.normal as THREE.BufferAttribute
  const baseP = (P.array as Float32Array).slice()
  const baseN = (N.array as Float32Array).slice()
  P.setUsage(THREE.DynamicDrawUsage)
  N.setUsage(THREE.DynamicDrawUsage)

  // 每个顶点的通道高亮倍增因子（写进 aGlow 属性，无需每帧重算颜色）
  const glowArr = new Float32Array(count).fill(1.0)
  const G = new THREE.BufferAttribute(glowArr, 1)
  G.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aGlow', G)

  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uDragon: { value: 0 },
      uFever: { value: 0 },
      uSiteInv: { value: new THREE.Matrix4() },
    },
    vertexShader: /* glsl */ `
      attribute float aGlow;
      varying vec3 vColor;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying float vGlow;
      varying vec3 vCamLoc;
      uniform mat4 uSiteInv;
      void main() {
        vColor = color;
        vLoc = position;
        vNor = normalize(normal);
        vGlow = aGlow;
        vCamLoc = (uSiteInv * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uDragon;
      uniform float uFever;
      varying vec3 vColor;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying float vGlow;
      varying vec3 vCamLoc;
      void main() {
        if (vGlow <= 0.01) discard;
        vec3 N = normalize(vNor);
        vec3 V = normalize(vCamLoc - vLoc);
        vec3 L = normalize(vec3(0.45, 0.85, 0.35));
        vec3 L2 = normalize(vec3(-0.6, 0.35, -0.5));
        // 博物馆级锻打古金/暗铜立体质感（深暗面 + 锐利高光 + 双侧轮廓光，杜绝平涂黄圈）
        float ndl = max(0.0, dot(N, L));
        float ndl2 = max(0.0, dot(N, L2));
        float diff = 0.22 + 0.78 * ndl + 0.28 * ndl2;
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0, dot(N, H)), 56.0) * 1.65;
        vec3 H2 = normalize(L2 + V);
        float spec2 = pow(max(0.0, dot(N, H2)), 24.0) * 0.55;
        float fres = pow(1.0 - max(0.0, dot(N, V)), 2.6);
        vec3 envTint = mix(vec3(0.32, 0.24, 0.16), vec3(1.12, 0.96, 0.72), N.y * 0.5 + 0.5);
        vec3 col = vColor * envTint * (diff * 0.92 + 0.16 * vGlow) + vec3(1.0, 0.94, 0.76) * (spec + spec2) + vColor * fres * (0.42 * vGlow);
        if (uFever > 0.05) col += vec3(1.0, 0.84, 0.38) * fres * 0.32 * uFever;
        if (uDragon > 0.05) col += vec3(0.18, 0.90, 0.76) * fres * 0.35 * uDragon;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  mat.name = 'west.journey-dynprops'

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'west.journey-dynprops'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 2

  const siteInv = new THREE.Matrix4()
  let boundSite: THREE.Matrix4 | null = null
  // 按含 root.position.y (MLD_PARK_Y=152) 的真实 matrixWorld 求逆，保证金属高光与菲涅尔 100% 精准！
  mesh.onBeforeRender = () => {
    siteInv.copy(mesh.matrixWorld).invert()
    mat.uniforms.uSiteInv.value.copy(siteInv)
  }

  // 热路径零分配矩阵/向量
  const M = new THREE.Matrix4()
  const NM = new THREE.Matrix3()
  const E = new THREE.Euler()
  const Q = new THREE.Quaternion()
  const Pos = new THREE.Vector3()
  const Scl = new THREE.Vector3()
  const V = new THREE.Vector3()

  const applySeg = (seg: Seg, px: number, py: number, pz: number, rx: number, ry: number, rz: number, scale: number, glow: number) => {
    const pa = P.array as Float32Array
    const na = N.array as Float32Array
    const ga = G.array as Float32Array
    if (scale <= 1e-4 || glow <= 1e-3) {
      for (let i = seg.a; i < seg.b; i++) {
        pa[i * 3] = 0; pa[i * 3 + 1] = -20; pa[i * 3 + 2] = 0
        ga[i] = 0
      }
      return
    }
    E.set(rx, ry, rz, 'YXZ')
    Q.setFromEuler(E)
    M.compose(Pos.set(px, py, pz), Q, Scl.set(scale, scale, scale))
    NM.getNormalMatrix(M)
    for (let i = seg.a; i < seg.b; i++) {
      V.fromArray(baseP, i * 3).applyMatrix4(M).toArray(pa, i * 3)
      V.fromArray(baseN, i * 3).applyMatrix3(NM).normalize().toArray(na, i * 3)
      ga[i] = glow
    }
  }

  return {
    mesh,
    budget: { dc: 1, tri: Math.round(count / 3) },
    place(site) {
      if (boundSite === site) return
      boundSite = site
      mesh.matrix.copy(site)
      mesh.matrixWorldNeedsUpdate = true
      siteInv.copy(site).invert()
      mat.uniforms.uSiteInv.value.copy(siteInv)
    },
    setVisible(on) {
      mesh.visible = on
    },
    update(st) {
      const t = st.t
      mat.uniforms.uTime.value = t
      mat.uniforms.uDragon.value = st.dragon
      mat.uniforms.uFever.value = st.fever

      // 1. 星渊三轴浑天仪：星渊幕越亮转得越优雅有神
      const starBoost = 0.5 + 1.2 * (st.levels[2] ?? 0.45)
      const gStar = 0.65 + 0.95 * (st.levels[2] ?? 0.45)
      applySeg(ringOuter, GAL_CENTER[0], GAL_CENTER[1], GAL_CENTER[2], Math.sin(t * 0.4) * 0.25, Math.PI / 2 + t * 0.28 * starBoost, t * 0.18, 1.0, gStar)
      applySeg(ringMid, GAL_CENTER[0], GAL_CENTER[1], GAL_CENTER[2], t * 0.55 * starBoost, Math.PI / 2 - t * 0.42 * starBoost, 0.4, 1.0, gStar * 1.1)
      applySeg(ringInner, GAL_CENTER[0], GAL_CENTER[1], GAL_CENTER[2], -t * 0.85 * starBoost, t * 0.72 * starBoost, t * 0.5, 1.0 + 0.08 * Math.sin(t * 4.0), gStar * 1.35)

      // 2. 蒸汽巨兽双侧飞转鎏金大铜轮
      const wSpin = t * (2.6 + 3.2 * (st.levels[3] ?? 0.45) + 4.0 * st.steamSurge)
      const gTrain = 0.55 + 0.7 * (st.levels[3] ?? 0.45)
      applySeg(wheelL, WHEEL_L[0], WHEEL_L[1], WHEEL_L[2], 0, 0, -wSpin, 1.0, gTrain)
      applySeg(wheelR, WHEEL_R[0], WHEEL_R[1], WHEEL_R[2], 0, 0, -wSpin, 1.0, gTrain)

      // 3. 传奇宝箱升腾黄金圣冠 + 龙脉宝石（lid > 0.05 时缓升旋转绽放！）
      if (st.lid > 0.04) {
        const rise = Math.pow(st.lid, 0.7)
        const crownS = (0.35 + 0.75 * rise) * (1.0 + 0.35 * st.dragon)
        const cy = CHEST.at[1] + 0.35 + rise * 1.25 + Math.sin(t * 3.5) * 0.08
        applySeg(crown, CHEST.at[0], cy, CHEST.at[2], Math.sin(t * 1.8) * 0.12, t * 1.9, 0, crownS, 1.25 + 0.9 * st.dragon)
      } else {
        applySeg(crown, 0, -20, 0, 0, 0, 0, 0, 0)
      }

      // 4. 沿途 15 处秘宝靶标
      for (let i = 0; i < HUNT_TARGETS.length; i++) {
        const tgt = HUNT_TARGETS[i]!
        const s = st.targetStates[i] ?? 0
        // 2=已命中, 4=隐藏未解锁 -> 完全隐藏
        if (s === 2 || s === 4) {
          applySeg(targets[i]!, 0, -20, 0, 0, 0, 0, 0, 0)
          continue
        }
        const active = s === 1
        const missed = s === 3
        const locked = i === st.lockedIndex && active
        const bob = Math.sin(t * (active ? 5.2 : 2.2) + i * 1.3) * (active ? 0.14 : 0.06)
        const scl = missed ? 0.42 : locked ? 1.42 + 0.14 * Math.sin(t * 12.0) : active ? 1.18 + 0.08 * Math.sin(t * 7.5) : 0.72
        const glw = missed ? 0.22 : locked ? 1.95 : active ? 1.35 : 0.45
        applySeg(
          targets[i]!,
          tgt.pos[0], tgt.pos[1] + bob, tgt.pos[2],
          t * (active ? 1.4 : 0.45),
          t * (active ? 2.8 : 0.9) + i,
          Math.sin(t * 1.7 + i) * 0.25,
          scl,
          glw,
        )
      }

      P.needsUpdate = true
      N.needsUpdate = true
      G.needsUpdate = true
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
