/**
 * 主城里的七彩溶洞洞口：普陀山西壁脚下，从崖壁里拱出来的一圈石灰岩，围着一道往山肚子里黑下去的洞。
 * 洞里地坪顺着山脚坡往上走，尽头隐约透出一点彩光（红、绿、紫慢慢换）。拱沿垂几根短钟乳石，坡上三块踏石接到门口。
 * 不挂牌匾、不写字：走近了交互提示会说是哪儿。
 *
 * 做法：沿洞口轮廓（两条腿 + 半椭圆拱）扫一条剖面。剖面从洞里（往里收窄、越深越黑）翻过洞沿，再往外、往后卷进崖壁，
 * 扫出来就是一整块连着崖的岩罩。按噪声沿法线鼓包，再拉竖向溶沟。颜色按朝向、深度、离地高度上：浅灰岩面、竖向水痕、朝上的青苔、洞里转黑。
 *
 * 局部坐标：原点在洞口地面中心（site.ts 的 RONGDONG_FRONT），+Z 朝洞外，+X 沿崖壁（世界 +Z）。
 * 两个 draw call：岩石（受光）和彩光（加色）。160 m 外整个不画。
 */
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {vnoise3} from './cave/noise'
import {RONGDONG_FRONT, RONGDONG_SLOPE} from './site'

const SHOW = 160
/** 洞口：半宽、腿高、拱顶高 */
const MOUTH_W = 1.55
const LEG_H = 1.1
const MOUTH_H = 3.0
/** 洞深：到这里封底（再往里就进了峰体网格，崖面会从洞里露出来） */
const DEPTH = 2.0
const FOOT = -0.9

/** 剖面：[沿轮廓外法线偏多少, 往外多少]。负偏移是洞里，最后几点卷回崖里 */
const PROFILE: readonly (readonly [number, number])[] = [
  [-0.45, -DEPTH],
  [-0.32, -1.35],
  [-0.17, -0.65],
  [-0.04, -0.12],
  [0.18, 0.26],
  [0.52, 0.44],
  [1.0, 0.4],
  [1.6, 0.16],
  [2.3, -0.28],
  [2.95, -0.95],
  [3.5, -1.8],
  [3.9, -2.8],
]
/** 剖面里洞沿那一点（往前是洞里） */
const LIP = 3

/** 峰体坡面离原点的高（局部 z）：门外 0.42，进洞 0.2 m 后变陡到 0.5（峰体 LOD0 实测） */
const floorAt = (z: number): number => (z > -0.2 ? -RONGDONG_SLOPE * z : RONGDONG_SLOPE * 0.2 + 0.5 * (-z - 0.2))

/** 洞口轮廓：左腿往上、半椭圆拱、右腿往下；给点和外法线 */
function outline(n: number): {p: [number, number]; n: [number, number]}[] {
  const out: {p: [number, number]; n: [number, number]}[] = []
  const legN = 4
  for (let i = 0; i < legN; i++) {
    const y = FOOT + ((LEG_H - FOOT) * i) / legN
    out.push({p: [-MOUTH_W, y], n: [-1, 0]})
  }
  const b = MOUTH_H - LEG_H
  for (let i = 0; i <= n; i++) {
    const a = Math.PI * (1 - i / n)
    const p: [number, number] = [Math.cos(a) * MOUTH_W, LEG_H + Math.sin(a) * b]
    const nx = Math.cos(a) / MOUTH_W,
      ny = Math.sin(a) / b
    const l = Math.hypot(nx, ny)
    out.push({p, n: [nx / l, ny / l]})
  }
  for (let i = legN - 1; i >= 0; i--) {
    const y = FOOT + ((LEG_H - FOOT) * i) / legN
    out.push({p: [MOUTH_W, y], n: [1, 0]})
  }
  // 洞沿不是规整的拱：沿外法线按噪声进出一点
  out.forEach((o, i) => {
    const w = vnoise3(i * 0.35, 4.1, 0) * 0.22
    o.p = [o.p[0] + o.n[0] * w, o.p[1] + o.n[1] * w]
  })
  return out
}

const ROCK_PALE = new THREE.Color(0xbab3a2)
const ROCK_DARK = new THREE.Color(0x4f4c45)
const MOSS = new THREE.Color(0x4f6534)
const ALGAE = new THREE.Color(0x3c4a2e)
const WET = new THREE.Color(0x34332e)

function hoodGeometry(): THREE.BufferGeometry {
  const ring = outline(28)
  const nu = ring.length,
    nv = PROFILE.length
  const pos = new Float32Array(nu * nv * 3)
  const prof = new Float32Array(nu * nv)
  for (let i = 0; i < nu; i++) {
    const {p, n} = ring[i]
    // 拱顶上方的岩罩薄一点，两腿往外铺得开
    const spread = 0.8 + 0.2 * Math.abs(n[0])
    for (let j = 0; j < nv; j++) {
      const [d, z] = PROFILE[j]
      const k = d > 0 ? d * spread : d
      const o = (i * nv + j) * 3
      pos[o] = p[0] + n[0] * k
      pos[o + 1] = p[1] + n[1] * k
      pos[o + 2] = z
      prof[i * nv + j] = j
    }
  }
  const idx: number[] = []
  for (let i = 0; i < nu - 1; i++)
    for (let j = 0; j < nv - 1; j++) {
      const a = i * nv + j,
        b = (i + 1) * nv + j
      idx.push(a, a + 1, b, b, a + 1, b + 1)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  // 沿法线鼓包 + 竖向溶沟；洞底一圈不动，免得和封底错开
  const P = g.attributes.position as THREE.BufferAttribute
  const N = g.attributes.normal as THREE.BufferAttribute
  for (let v = 0; v < P.count; v++) {
    const x = P.getX(v),
      y = P.getY(v),
      z = P.getZ(v)
    const j = prof[v]
    if (j === 0) continue
    const ridge = 0.5 - Math.abs(vnoise3(x * 0.9 + 11, y * 0.9, z * 0.9))
    const lump =
      vnoise3(x * 0.55 + 3, y * 0.55, z * 0.55) * 0.42 + vnoise3(x * 1.6, y * 1.6 + 7, z * 1.6) * 0.15 + ridge * 0.22
    const flute = vnoise3(x * 2.4, y * 0.22, z * 2.4) * 0.09
    const fine = vnoise3(x * 5, y * 5, z * 5) * 0.035
    // 洞沿一圈少鼓一点，洞口轮廓保持清楚
    const lipK = j === LIP || j === LIP + 1 ? 0.45 : 1
    const s = (lump + flute + fine) * lipK
    P.setXYZ(v, x + N.getX(v) * s, y + N.getY(v) * s, z + N.getZ(v) * s)
  }
  g.computeVertexNormals()
  const col = new Float32Array(P.count * 3)
  const c = new THREE.Color()
  for (let v = 0; v < P.count; v++) {
    const x = P.getX(v),
      y = P.getY(v),
      z = P.getZ(v)
    const j = prof[v]
    // 竖向水痕：沿 y 拉长的噪声，深浅对比拉开
    const streak = (vnoise3(x * 1.1, y * 0.12, z * 1.1) * 0.5 + 0.5) ** 1.6
    c.copy(ROCK_DARK).lerp(ROCK_PALE, 0.18 + 0.82 * streak)
    // 朝上的面长青苔（拱顶上最厚），竖面上一片片暗绿藻斑，和峰体的绿接得上
    const up = N.getY(v)
    const patch = vnoise3(x * 0.8 + 5, y * 0.8, z * 0.8) * 0.5 + 0.5
    const mossK = Math.min(1, Math.max(0, (up + 0.05) * 1.6)) * (0.4 + 0.6 * patch)
    c.lerp(MOSS, Math.min(1, mossK) * 0.9)
    c.lerp(ALGAE, Math.max(0, patch - 0.45) * 0.9 * (1 - mossK))
    // 贴地一圈湿暗
    const ground = floorAt(z)
    c.lerp(WET, Math.min(1, Math.max(0, 1 - (y - ground) / 0.7)) * 0.55)
    // 洞里：过了洞沿越往里越黑
    if (j <= LIP) {
      const t = Math.min(1, Math.max(0, -z / 1.5))
      c.multiplyScalar(0.55 * (1 - t) ** 2.4 + 0.02)
    } else if (j === LIP + 1) c.multiplyScalar(0.72)
    col[v * 3] = c.r
    col[v * 3 + 1] = c.g
    col[v * 3 + 2] = c.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return g
}

/** 洞里的地坪（顺坡往里升）和封底：都是黑的 */
function innerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const floor = new THREE.PlaneGeometry(MOUTH_W * 2 + 0.6, DEPTH + 0.35, 4, 6)
  floor.rotateX(-Math.PI / 2)
  floor.translate(0, 0, -(DEPTH + 0.35) / 2 + 0.35)
  {
    const P = floor.attributes.position as THREE.BufferAttribute
    const col = new Float32Array(P.count * 3)
    for (let v = 0; v < P.count; v++) {
      const z = P.getZ(v)
      P.setY(v, floorAt(z) + 0.12)
      const t = Math.min(1, Math.max(0, (0.35 - z) / 1.6))
      const k = 0.1 * (1 - t) ** 2 + 0.012
      col.set([k, k * 0.97, k * 0.92], v * 3)
    }
    floor.setAttribute('color', new THREE.BufferAttribute(col, 3))
  }
  parts.push(floor)
  const cap = new THREE.CircleGeometry(1, 20)
  cap.scale(MOUTH_W + 0.2, (MOUTH_H - FOOT) / 2 + 0.2, 1)
  cap.translate(0, (MOUTH_H + FOOT) / 2, -DEPTH + 0.02)
  cap.setAttribute(
    'color',
    new THREE.BufferAttribute(new Float32Array(cap.attributes.position.count * 3).fill(0.006), 3),
  )
  parts.push(cap)
  for (const p of parts) {
    p.deleteAttribute('uv')
    p.computeVertexNormals()
  }
  const out = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  return out
}

/** 拱沿垂下的短钟乳石 */
function dripstones(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  for (const [x, len, r] of [
    [-0.62, 0.55, 0.11],
    [-0.18, 0.85, 0.14],
    [0.42, 0.4, 0.09],
    [0.9, 0.3, 0.08],
  ] as const) {
    const g = new THREE.ConeGeometry(r, len, 7, 3)
    g.rotateX(Math.PI)
    const top = Math.sqrt(Math.max(0, 1 - (x / MOUTH_W) ** 2)) * (MOUTH_H - LEG_H) + LEG_H
    g.translate(x, top + 0.05 - len / 2, 0.12)
    g.deleteAttribute('uv')
    const col = new Float32Array(g.attributes.position.count * 3)
    for (let v = 0; v < col.length; v += 3) col.set([0.42, 0.4, 0.36], v)
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    parts.push(g)
  }
  const out = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  return out
}

/** 坡上三块踏石：贴着坡面，往门口走 */
function steppingStones(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  for (const [x, z, r, seed] of [
    [0.15, 1.35, 0.55, 5],
    [-0.3, 2.45, 0.5, 9],
    [0.2, 3.55, 0.46, 13],
  ] as const) {
    const g = new THREE.CylinderGeometry(r, r * 1.05, 0.16, 12, 1)
    const P = g.attributes.position as THREE.BufferAttribute
    for (let v = 0; v < P.count; v++) {
      const a = Math.atan2(P.getZ(v), P.getX(v))
      const k = 1 + vnoise3(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3, 0) * 0.18
      P.setX(v, P.getX(v) * k)
      P.setZ(v, P.getZ(v) * k * 0.85)
    }
    // 顺坡斜放
    g.rotateX(Math.atan(RONGDONG_SLOPE))
    g.translate(x, floorAt(z) + 0.03, z)
    g.deleteAttribute('uv')
    g.computeVertexNormals()
    const col = new Float32Array(P.count * 3)
    for (let v = 0; v < col.length; v += 3) col.set([0.3, 0.29, 0.26], v)
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    parts.push(g)
  }
  const out = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  return out
}

/** 彩光：一张柔光斑贴图 */
function glowTexture(): THREE.Texture {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 128
  const g = cv.getContext('2d')
  if (!g) return new THREE.Texture()
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.3, 'rgba(255,255,255,0.42)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

const HUES = [new THREE.Color(1.0, 0.3, 0.2), new THREE.Color(0.28, 1.0, 0.52), new THREE.Color(0.6, 0.36, 1.0)]

export function createRongdongGate(scene: THREE.Scene) {
  const F = RONGDONG_FRONT
  // 各块都带索引（岩罩、地坪封底、钟乳石、踏石），并成一个 draw call
  const parts = [hoodGeometry(), innerGeometry(), dripstones(), steppingStones()]
  const rockGeo = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0,
    side: THREE.DoubleSide,
  })
  const rock = new THREE.Mesh(rockGeo, rockMat)
  rock.receiveShadow = true

  const map = glowTexture()
  const glowMat = new THREE.MeshBasicMaterial({
    map,
    color: HUES[0].clone(),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const glowGeo = new THREE.PlaneGeometry(2.4, 2.0)
  const glow = new THREE.Mesh(glowGeo, glowMat)
  glow.position.set(0, floorAt(-DEPTH) + 0.75, -DEPTH + 0.25)
  glow.renderOrder = 3
  // 彩光慢慢换色：每种颜色停 3 s、换 1.5 s（只是看的，不进模拟）
  glow.onBeforeRender = () => {
    const t = performance.now() / 4500
    const i = Math.floor(t) % 3
    const f = Math.min(1, Math.max(0, (t - Math.floor(t) - 0.66) / 0.34))
    glowMat.color
      .copy(HUES[i])
      .lerp(HUES[(i + 1) % 3], f * f * (3 - 2 * f))
      .multiplyScalar(0.5)
  }

  const root = new THREE.Group()
  root.name = 'rongdong-gate'
  root.add(rock, glow)
  for (const m of [rock, glow]) {
    m.updateMatrix()
    m.matrixAutoUpdate = false
  }
  const lod = new THREE.LOD()
  lod.position.set(F.x, F.y, F.z)
  lod.rotation.y = F.yaw
  lod.addLevel(root, 0)
  lod.addLevel(new THREE.Object3D(), SHOW)
  lod.updateMatrixWorld(true)
  scene.add(lod)

  /** 两边岩脚挡人；洞口往里 0.3 m 起是实心的（进洞走 [F]） */
  const collider: ObstacleVolumeSpec = {
    id: 'rongdong-gate',
    origin: [F.x, F.y, F.z],
    rotationY: F.yaw,
    boxes: [
      {minX: -MOUTH_W - 3.6, maxX: -MOUTH_W + 0.05, minZ: -3, maxZ: 0.5, minY: -1.5, maxY: 5, label: 'rongdong-rock'},
      {minX: MOUTH_W - 0.05, maxX: MOUTH_W + 3.6, minZ: -3, maxZ: 0.5, minY: -1.5, maxY: 5, label: 'rongdong-rock'},
      {minX: -MOUTH_W, maxX: MOUTH_W, minZ: -3, maxZ: -0.3, minY: -1.5, maxY: 5, label: 'rongdong-mouth'},
    ],
  }

  return {
    collider,
    dispose(): void {
      scene.remove(lod)
      rockGeo.dispose()
      glowGeo.dispose()
      map.dispose()
      rockMat.dispose()
      glowMat.dispose()
    },
  }
}
