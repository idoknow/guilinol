/** 桂林山水：满盘喀斯特孤峰、树、城区街坊、各格地标、江上竹筏渔翁与游船。 */
import * as THREE from 'three'
import type {Shared} from './board'
import {seeThrough} from './cutaway'
import {Parts, circle, glowMaterial, paintRock, peakGeometry, silhouette} from './kit'
import {
  ANCHORS,
  CITY,
  LAKES,
  LOT_POS,
  STREAM_CURVE,
  TILE_POS,
  WATER_Y,
  anchorOf,
  hamlet,
  heightAt,
  inCity,
  insideOutline,
  isWaterAt,
  peakDensity,
  riverCurve,
  routeDist,
  S,
} from './layout'
import {type Bin, clamp, must, rng} from './util'
import {type HouseKind, townHouse} from './townhouse'

export interface Scenery {
  group: THREE.Group
  /** 地标亮灯（level 4 / 胜利）：每格一个 0–1 */
  lit: {value: number}[]
  /** 日月双塔的位置，胜利放光用 */
  pagodas: THREE.Vector3[]
  /** 冒烟点（米粉厂、酒坊） */
  smoke: THREE.Vector3[]
  /** 夜里会亮的灯点（萤火、灯笼光晕用） */
  lamps: THREE.Vector3[]
  update(dt: number, night: number): void
}

const WHITE = '#e9e5da',
  TILE_GREY = '#5f676a',
  WOOD = '#7a4a2c',
  DARK_WOOD = '#4a2d1c',
  RED = '#a8392b'
const WALL2 = '#ddd6c6'

export function buildScenery(shared: Shared, bin: Bin, peakCount: number, treeCount: number): Scenery {
  const group = new THREE.Group()
  group.name = 'scenery'
  const r = rng(7)
  /** 街坊房子的花样单独一条流：改房子不挪荷塘、地标 */
  const hr = rng(71)
  const H = (x: number, z: number) => heightAt(x, z)
  const lamps: THREE.Vector3[] = []
  const smoke: THREE.Vector3[] = []
  const pagodas: THREE.Vector3[] = []
  const lit = Array.from({length: 32}, () => ({value: 0}))

  const town = new Parts()
  const rocks = new Parts()
  /** 每格地标单独一份几何，亮灯时单独控制 */
  const landmarkParts = new Map<number, Parts>()
  const lm = (tile: number) => {
    let p = landmarkParts.get(tile)
    if (!p) {
      p = new Parts()
      landmarkParts.set(tile, p)
    }
    return p
  }

  // ── 喀斯特峰（实例化） ──
  const peakGeos = [0, 1, 2, 3].map(t => bin.add(peakGeometry(t, t * 13 + 5)))
  const peakMat = bin.add(seeThrough(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.92})))
  {
    const placed: {x: number; z: number; r: number}[] = []
    const want = peakCount
    const buckets: THREE.Matrix4[][] = [[], [], [], []]
    const colors: THREE.Color[][] = [[], [], [], []]
    const m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      s = new THREE.Vector3(),
      p = new THREE.Vector3(),
      e = new THREE.Euler()
    let tries = 0
    while (placed.length < want && tries++ < want * 40) {
      const x = (r() * 2 - 1) * 50 * S,
        z = (r() * 2 - 1) * 84 * S
      const d = peakDensity(x, z)
      if (d <= 0 || r() > d) continue
      let base = (1.6 + r() * 2.8 * (z > 0 ? 1 : 0.8)) * (1 + 0.35 * clamp((routeDist(x, z) - 6) / 8))
      if (placed.some(o => Math.hypot(o.x - x, o.z - z) < (o.r + base) * 0.62)) continue
      if (!insideOutline(x, z, base + 1.5)) continue
      const type = r() < 0.45 ? 0 : r() < 0.5 ? 1 : r() < 0.6 ? 2 : 3
      let tall = Math.min(19, base * (type === 1 ? 1.5 + r() * 0.7 : 2.1 + r() * 1.4))
      // 游线两边压矮：跟拍镜头在路边，近处是矮峰和田，远处才是高耸的峰林
      tall = Math.min(tall, 3.4 + Math.max(0, routeDist(x, z) - 6.5) * 1.05)
      // 别挡住北边的格子：镜头从南往北看
      for (const tp of TILE_POS) {
        const dz = z - tp.z
        if (dz > 0 && Math.abs(x - tp.x) < base + 3.5) tall = Math.min(tall, Math.max(2.6, dz * 1.05))
      }
      // 压矮的峰同时收窄，保持桂林峰林的瘦高；收到太小就不放，免得变成一坨圆包
      const slim = type === 1 ? 0.8 : 1.15
      if (tall < base * 2 * slim) base = tall / (2 * slim)
      if (base < 0.75) continue
      // 地块四周留空：房子弹出来时不能被山挡住
      if (LOT_POS.some(l => Math.hypot(l.x - x, l.z - z) < base * 1.25 + 3.2)) continue
      placed.push({x, z, r: base})
      e.set(0, r() * Math.PI * 2, 0)
      m.compose(p.set(x, H(x, z) - 0.35, z), q.setFromEuler(e), s.set(base * 2, tall, base * 2 * (0.8 + r() * 0.4)))
      buckets[type].push(m.clone())
      colors[type].push(
        new THREE.Color().setHSL(0.25 + r() * 0.05, 0.1 + r() * 0.15, 0.45 + r() * 0.1).multiplyScalar(2),
      )
    }
    buckets.forEach((list, t) => {
      if (!list.length) return
      const mesh = new THREE.InstancedMesh(peakGeos[t], peakMat, list.length)
      list.forEach((mm, k) => {
        mesh.setMatrixAt(k, mm)
        mesh.setColorAt(k, colors[t][k])
      })
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.name = `peaks${t}`
      group.add(mesh)
    })
  }

  // ── 树：桂花圆冠、竹丛 ──
  {
    const crown = bin.add(new THREE.IcosahedronGeometry(1, 0))
    crown.translate(0, 1.3, 0)
    const bamboo = bin.add(new THREE.ConeGeometry(0.55, 2.8, 5))
    bamboo.translate(0, 1.4, 0)
    const trunk = bin.add(new THREE.CylinderGeometry(0.08, 0.12, 1, 4))
    trunk.translate(0, 0.5, 0)
    const leafMat = bin.add(seeThrough(new THREE.MeshStandardMaterial({flatShading: true, roughness: 0.9})))
    const trunkMat = bin.add(seeThrough(new THREE.MeshStandardMaterial({color: 0x4a3626, roughness: 0.9})))
    const a: THREE.Matrix4[] = [],
      b: THREE.Matrix4[] = [],
      ac: THREE.Color[] = [],
      bc: THREE.Color[] = []
    const m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      s = new THREE.Vector3(),
      p = new THREE.Vector3(),
      e = new THREE.Euler()
    let tries = 0
    while (a.length + b.length < treeCount && tries++ < treeCount * 30) {
      const x = (r() * 2 - 1) * 48 * S,
        z = (r() * 2 - 1) * 82 * S
      if (!insideOutline(x, z, 2) || isWaterAt(x, z) || routeDist(x, z) < 2.8) continue
      if (ANCHORS.some(an => Math.hypot(an.x - x, an.z - z) < an.r + 0.8)) continue
      if (LOT_POS.some(l => Math.hypot(l.x - x, l.z - z) < 3.2)) continue
      const city = inCity(x, z),
        garden = city && hamlet(x, z) < 0.45
      if (city && r() < (garden ? 0.25 : 0.88)) continue
      const nearWater = isWaterAt(x + 2, z) || isWaterAt(x - 2, z) || isWaterAt(x, z + 2) || isWaterAt(x, z - 2)
      const sc = (0.3 + r() * 0.38) * (routeDist(x, z) < 5 ? 0.75 : 1)
      e.set(0, r() * 6, (r() - 0.5) * 0.12)
      m.compose(p.set(x, H(x, z) - 0.05, z), q.setFromEuler(e), s.set(sc, sc * (0.8 + r() * 0.5), sc))
      if (nearWater || r() < 0.3) {
        b.push(m.clone())
        bc.push(new THREE.Color().setHSL(0.24 + r() * 0.06, 0.45, 0.3 + r() * 0.1))
      } else {
        a.push(m.clone())
        // 城边园子里四成是开花的桂花：深绿里透一点金
        if (garden && r() < 0.4) ac.push(new THREE.Color().setHSL(0.15 + r() * 0.02, 0.5, 0.31 + r() * 0.05))
        else ac.push(new THREE.Color().setHSL(0.2 + r() * 0.1, 0.4 + r() * 0.15, 0.26 + r() * 0.12))
      }
    }
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], cs?: THREE.Color[]) => {
      const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length))
      mesh.count = list.length
      list.forEach((mm, k) => {
        mesh.setMatrixAt(k, mm)
        if (cs) mesh.setColorAt(k, cs[k])
      })
      mesh.castShadow = true
      group.add(mesh)
    }
    inst(crown, leafMat, a, ac)
    inst(bamboo, leafMat, b, bc)
    inst(trunk, trunkMat, a)
  }

  // ── 城区街坊：白墙灰瓦，越近中心越高；只盖在老城中心和几簇小街坊里 ──
  for (let gx = -20; gx <= 40; gx++)
    for (let gz = -20; gz <= 30; gz++) {
      const x0 = -97.4 + gx * 5.2,
        z0 = -96.85 + gz * 6.3
      if (!inCity(x0, z0)) continue
      for (let k = 0; k < 2; k++) {
        const x = x0 + (k ? 1.1 : -1.1) + (r() - 0.5) * 0.4,
          z = z0 + (r() - 0.5) * 2.6
        if (
          hamlet(x, z) < 0.5 ||
          isWaterAt(x, z) ||
          routeDist(x, z) < 3.2 ||
          ANCHORS.some(a => Math.hypot(a.x - x, a.z - z) < a.r + 1.4) ||
          LOT_POS.some(l => Math.hypot(l.x - x, l.z - z) < 3.4)
        )
          continue
        const core = 1 - Math.min(1, Math.hypot((x - CITY.x) / CITY.rx, (z - CITY.z) / CITY.rz))
        // 这几个 r() 照旧消耗，后面荷塘、地标的随机序列不变；房子自己的花样走 hr
        r()
        const w = 1.6 + r() * 0.5,
          d = 1.8 + r() * 1.2
        r()
        r()
        const y = H(x, z) - 0.05
        const road = routeDist(x, z)
        const water = [2, -2].some(o => isWaterAt(x + o, z) || isWaterAt(x, z + o))
        const roll = hr()
        const kind: HouseKind = water
          ? roll < 0.75
            ? 'wood'
            : 'horse'
          : road < 5.2 && core > 0.1
            ? roll < 0.75
              ? 'qilou'
              : roll < 0.88
                ? 'horse'
                : 'modern'
            : core > 0.5
              ? roll < 0.5
                ? 'qilou'
                : roll < 0.8
                  ? 'modern'
                  : 'horse'
              : roll < 0.42
                ? 'horse'
                : roll < 0.74
                  ? 'wood'
                  : roll < 0.95
                    ? 'modern'
                    : 'temple'
        // 门脸冲着最近的游线：顺着离路远近的梯度挑四个正方向之一；侧着放时进深收一点，免得顶到同格邻居
        const gx = routeDist(x + 0.6, z) - routeDist(x - 0.6, z),
          gz = routeDist(x, z + 0.6) - routeDist(x, z - 0.6)
        const side = Math.abs(gx) > Math.abs(gz) * 1.3
        const ry = side ? (gx < 0 ? Math.PI / 2 : -Math.PI / 2) : gz < 0 ? 0 : Math.PI
        townHouse(town, {x, y, z, ry, w, d: side ? Math.min(d, 1.9) : d, kind, water, r: hr})
      }
    }

  // ── 城边园子：荷塘、塘边小亭 ──
  {
    const ponds: {x: number; z: number; r: number}[] = []
    for (let tries = 0; ponds.length < 7 && tries < 400; tries++) {
      const x = CITY.x + (r() * 2 - 1) * CITY.rx,
        z = CITY.z + (r() * 2 - 1) * CITY.rz,
        R = 1.3 + r() * 0.9
      if (!inCity(x, z) || hamlet(x, z) > 0.2 || routeDist(x, z) < R + 3.2 || isWaterAt(x, z)) continue
      if (ANCHORS.some(a => Math.hypot(a.x - x, a.z - z) < a.r + R + 2)) continue
      if (LOT_POS.some(l => Math.hypot(l.x - x, l.z - z) < R + 3.5)) continue
      if (ponds.some(p => Math.hypot(p.x - x, p.z - z) < p.r + R + 7)) continue
      let lo = Infinity,
        hi = -Infinity
      for (let k = 0; k < 8; k++) {
        const h = H(x + Math.cos(k * 0.785) * (R + 0.4), z + Math.sin(k * 0.785) * (R + 0.4))
        lo = Math.min(lo, h)
        hi = Math.max(hi, h)
      }
      if (hi - lo > 0.25) continue
      ponds.push({x, z, r: R})
      const y = hi + 0.02
      town.cyl(R + 0.42, R + 0.55, y - lo + 0.1, '#b8ab86', x, lo - 0.08, z, 18)
      town.cyl(R, R, 0.03, '#4c7c76', x, y, z, 18)
      const pads = 4 + Math.floor(r() * 4)
      for (let k = 0; k < pads; k++) {
        const t = r() * 6.28,
          d = R * (0.25 + r() * 0.6),
          px = x + Math.cos(t) * d,
          pz = z + Math.sin(t) * d
        town.cyl(0.2 + r() * 0.12, 0.2, 0.02, k % 2 ? '#6f9d47' : '#5d8c3f', px, y + 0.03, pz, 7)
        if (r() < 0.45) town.ball(0.09, '#eb9db2', px, y + 0.1, pz, 0, 0.8)
      }
      // 一半的塘边有座小亭
      if (r() < 0.55) {
        const t = r() * 6.28,
          ax = x + Math.cos(t) * (R + 1.2),
          az = z + Math.sin(t) * (R + 1.2),
          ay = H(ax, az) - 0.05
        town.box(1.2, 0.14, 1.2, '#cfc4aa', ax, ay, az)
        for (const [sx, sz] of [
          [-0.45, -0.45],
          [0.45, -0.45],
          [-0.45, 0.45],
          [0.45, 0.45],
        ])
          town.cyl(0.05, 0.05, 0.8, RED, ax + sx, ay + 0.14, az + sz, 5)
        town.eave(1, 0.22, TILE_GREY, ax, ay + 0.94, az, 4)
        town.cyl(0, 0.56, 0.36, TILE_GREY, ax, ay + 1.16, az, 4, 0, Math.PI / 4)
        town.ball(0.07, '#c9962f', ax, ay + 1.54, az)
      }
    }
  }

  // ── 地标 ──
  const at = (tile: number) => {
    const a = must(anchorOf(tile), `anchor ${tile}`)
    return {x: a.x, z: a.z, y: H(a.x, a.z), r: a.r}
  }

  // 0 十字街：桌游馆骑楼，二楼挂匾
  {
    const {x, z, y} = at(0),
      P = lm(0)
    P.box(3.6, 1.1, 2.6, '#d9cdb5', x, y, z, 0, 1)
    for (let k = -1; k <= 1; k++) P.box(0.22, 1.1, 0.22, '#cfc1a6', x + k * 1.2, y, z + 1.45)
    P.box(3.6, 1.2, 3, WALL2, x, y + 1.1, z + 0.2, 0, 1)
    P.box(1.8, 0.42, 0.08, RED, x, y + 1.55, z + 1.74, 0, 2)
    P.gable(3.6, 3, 0.7, TILE_GREY, x, y + 2.3, z + 0.2)
    P.ball(0.2, '#e0452e', x - 1.5, y + 1.9, z + 1.85, 2, 1.3)
    P.ball(0.2, '#e0452e', x + 1.5, y + 1.9, z + 1.85, 2, 1.3)
    lamps.push(new THREE.Vector3(x, y + 1.9, z + 1.85))
  }
  // 1 正阳步行街：牌坊 + 两排骑楼
  {
    const {x, z, y} = at(1),
      P = lm(1)
    for (const sx of [-1, 1]) P.box(0.3, 1.8, 0.3, RED, x + sx * 1.3, y, z + 2)
    P.box(3.2, 0.3, 0.4, RED, x, y + 1.6, z + 2, 0, 2)
    P.gable(3.4, 0.6, 0.4, '#2f3a3a', x, y + 1.9, z + 2)
    for (let k = 0; k < 3; k++)
      for (const sx of [-1, 1]) {
        // 中间那栋高一截：相邻两栋的出檐互相压着，一样高时两片坡面共面会抢深度
        const hh = k === 1 ? 1.9 : 1.6
        P.box(1.4, hh, 1.4, k % 2 ? '#e3d6bd' : '#d4c3a3', x + sx * 1.6, y, z - k * 1.5 + 0.6, 0, 1)
        P.gable(1.4, 1.4, 0.45, TILE_GREY, x + sx * 1.6, y + hh, z - k * 1.5 + 0.6, Math.PI / 2)
      }
  }
  // 3 东西巷：青砖灰瓦合院
  {
    const {x, z, y} = at(3),
      P = lm(3)
    for (let k = 0; k < 4; k++) {
      const ox = k % 2 ? 1.4 : -1.4,
        oz = k < 2 ? -1.2 : 1.2
      P.box(2.2, 0.9, 1.8, '#8d8f8a', x + ox, y, z + oz, 0, 1)
      P.gable(2.2, 1.8, 0.55, '#3e4648', x + ox, y + 0.9, z + oz)
    }
    P.ball(0.16, '#e0452e', x, y + 1, z + 2.2, 2, 1.3)
  }
  // 4 桂林站：站房、雨棚、铁轨、绿皮车
  {
    const {x, z, y} = at(4),
      P = lm(4)
    P.box(3.4, 1.4, 2, '#d7d2c4', x + 1, y, z, 0, 1)
    P.box(1.2, 2.2, 1.2, '#cfc8b6', x + 1, y, z, 0, 1)
    P.gable(3.6, 2.2, 0.5, '#4d6f7a', x + 1, y + 1.4, z)
    P.box(0.5, 0.08, 14, '#3a332d', x - 1.6, y, z)
    P.box(0.5, 0.08, 14, '#3a332d', x - 2.6, y, z)
    for (let k = 0; k < 3; k++) P.box(0.8, 0.7, 2.6, '#2f6b4f', x - 1.6, y + 0.1, z - 3 + k * 2.8, 0, 1)
  }
  // 5 叠彩山：层层叠叠的石
  {
    const {x, z, y} = at(5),
      P = lm(5)
    for (let k = 0; k < 5; k++) {
      const g = new THREE.CylinderGeometry(3.6 - k * 0.6, 4 - k * 0.62, 1.4, 7)
      g.translate(0, 0.7, 0)
      const gg = g.toNonIndexed()
      g.dispose()
      gg.computeVertexNormals()
      paintRock(gg, 30 + k, k % 2 ? 1.2 : 0.2)
      P.add(gg, 0, 0, x + Math.sin(k * 1.7) * 0.6, y - 0.2 + k * 1.25, z + Math.cos(k * 2.1) * 0.5, k * 0.4)
    }
    P.eave(0.8, 0.5, RED, x, y + 6.4, z, 6)
  }
  // 6 伏波山：一面陡崖插江
  rocks.add(
    silhouette(
      [
        [-3.5, 0],
        [-3.2, 3],
        [-2, 6.2],
        [-0.4, 7.6],
        [1.2, 7],
        [2.6, 5],
        [3.4, 2],
        [3.6, 0],
      ],
      [],
      3.6,
      61,
    ),
    0,
    0,
    at(6).x,
    at(6).y - 0.3,
    at(6).z,
    0.4,
  )
  // 8 芦笛岩：洞口泛彩光
  caveHill(lm(8), at(8), '#c450b8', 81)
  // 9 七星岩：七个小峰排成北斗
  {
    const {x, z, y} = at(9)
    const stars: [number, number][] = [
      [-3, -1.6],
      [-1.6, -1.2],
      [-0.4, -0.6],
      [0.6, 0.2],
      [1, 1.6],
      [2.6, 1.9],
      [2.9, 0.4],
    ]
    stars.forEach(([sx, sz], k) => {
      const g = peakGeometry(k % 3, 90 + k)
      rocks.add(g, 0, 0, x + sx, y - 0.3, z + sz, k, 1.4, 2.6 + (k % 3) * 0.7, 1.4)
    })
  }
  // 10 骆驼峰：双峰驼背
  {
    const {x, z, y} = at(10)
    rocks.add(
      silhouette(
        [
          [-4, 0],
          [-3.8, 2.5],
          [-3, 4.6],
          [-1.8, 5.2],
          [-0.8, 4.2],
          [0, 3.6],
          [0.9, 4.6],
          [2.1, 5],
          [3, 3.6],
          [3.8, 1.6],
          [4, 0],
        ],
        [],
        3.4,
        101,
      ),
      0,
      0,
      x,
      y - 0.3,
      z,
      -0.5,
    )
  }
  // 11 米粉厂：厂棚、烟囱冒蒸汽
  {
    const {x, z, y} = at(11),
      P = lm(11)
    P.box(3, 1.1, 2, '#cfc6b3', x, y, z, 0.2, 1)
    P.gable(3, 2, 0.6, '#7d4c33', x, y + 1.1, z, 0.2)
    P.cyl(0.22, 0.3, 2.6, '#9a8f80', x + 1.2, y, z - 0.7)
    smoke.push(new THREE.Vector3(x + 1.2, y + 2.7, z - 0.7))
  }
  // 12 象鼻山：象身 + 水月洞，鼻子插江
  {
    const {x, z} = at(12),
      P = lm(12)
    const g = silhouette(
      [
        [-4.2, 0],
        [-4.1, 1.6],
        [-3.3, 3.3],
        [-2, 4.4],
        [-0.2, 4.9],
        [1.6, 4.6],
        [3, 3.8],
        [4, 2.7],
        [4.6, 1.4],
        [4.9, -1.2],
        [3.8, -1.2],
        [3.7, 0.6],
        [3.4, 1.7],
        [2.7, 2.4],
        [1.8, 2.6],
        [1, 2.2],
        [0.6, 1.3],
        [0.5, -1.2],
        [-4.2, -1.2],
      ],
      [],
      3.4,
      121,
      0.9,
    )
    P.add(g, 0, 0, x, WATER_Y - 0.1, z, 0.25)
    // 普贤塔
    P.cyl(0.18, 0.3, 0.9, '#d8d0bd', x - 0.4, WATER_Y + 4.7, z + 0.3, 6, 2)
    P.cyl(0, 0.25, 0.5, '#b9ae95', x - 0.4, WATER_Y + 5.6, z + 0.3, 6, 2)
  }
  // 13 日月双塔：杉湖中，日塔金 9 层、月塔银 7 层
  {
    const l = LAKES[0],
      P = lm(13)
    const pag = (px: number, pz: number, floors: number, body: string, roof: string, step: number) => {
      P.cyl(1.4, 1.6, 0.5, '#bdb6a5', px, WATER_Y - 0.3, pz, 10)
      let yy = WATER_Y + 0.2,
        rr = 0.62
      for (let k = 0; k < floors; k++) {
        P.cyl(rr * 0.82, rr * 0.86, step, body, px, yy, pz, 8, 2)
        P.eave(rr * 1.25, 0.16, roof, px, yy + step, pz, 8, 0, 2)
        yy += step + 0.16
        rr *= 0.93
      }
      P.cyl(0, 0.2, 1, roof, px, yy, pz, 8, 2)
      pagodas.push(new THREE.Vector3(px, yy * 0.6, pz))
    }
    pag(l.x - 1.6, l.z + 0.2, 9, '#d9a548', '#8c5a22', 0.62)
    pag(l.x + 1.9, l.z - 0.3, 7, '#e5e3dc', '#7d8a8c', 0.6)
  }
  // 15 榕杉湖：大榕树 + 亭
  {
    const {x, z, y} = at(15),
      P = lm(15)
    P.cyl(0.35, 0.55, 1.6, '#5b4636', x, y, z, 6)
    for (let k = 0; k < 6; k++)
      P.ball(
        1.2 + (k % 2) * 0.4,
        k % 2 ? '#3f6b3a' : '#4c7a40',
        x + Math.cos(k) * 1.4,
        y + 2 + (k % 3) * 0.4,
        z + Math.sin(k) * 1.2,
        0,
        0.7,
      )
    P.box(1.4, 0.1, 1.4, '#cdbf9e', x + 2.4, y + 0.05, z + 1)
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ])
      P.box(0.1, 1, 0.1, RED, x + 2.4 + sx * 0.55, y, z + 1 + sz * 0.55)
    P.eave(1.1, 0.5, '#3b4b4c', x + 2.4, y + 1, z + 1, 6)
  }
  // 16 两江四湖夜游：码头 + 彩灯拱门
  {
    const {x, z, y} = at(16),
      P = lm(16)
    P.box(3, 0.14, 1.2, '#7a5a3c', x, Math.max(y, WATER_Y) + 0.1, z)
    for (const sx of [-1, 1]) P.box(0.2, 1.8, 0.2, RED, x + sx * 1.3, Math.max(y, WATER_Y), z + 0.45)
    P.box(2.9, 0.25, 0.25, '#e04a3a', x, Math.max(y, WATER_Y) + 1.7, z + 0.45, 0, 2)
  }
  // 17 磨盘山码头：栈桥 + 两条漓江游船（泊着）
  {
    const {x, z, y} = at(17),
      P = lm(17)
    const bank = Math.max(y, WATER_Y)
    P.box(4, 0.15, 1.2, '#6d4c31', x + 2, bank + 0.15, z, Math.PI / 2 - 0.2)
    for (let k = 0; k < 2; k++) cruiseBoat(P, x + 3.2 + k * 0.5, WATER_Y, z - 1.2 + k * 2.6, 0.1)
  }
  // 18 冠岩：江边崖洞
  caveHill(lm(18), at(18), '#4fb5c8', 181)
  // 19 杨堤：吊脚楼、竹
  {
    const {x, z, y} = at(19),
      P = lm(19)
    for (let k = 0; k < 3; k++) stilt(P, x + (k - 1) * 1.8, y, z + (k % 2) * 1.2, k * 0.5)
  }
  // 21 九马画山：江岸大崖，崖面九马斑纹
  {
    const {x, z, y} = at(21),
      P = lm(21)
    const g = silhouette(
      [
        [-6, 0],
        [-5.8, 4],
        [-4.6, 7.2],
        [-3, 8.8],
        [-1.2, 9.6],
        [0.8, 9.1],
        [2.4, 10],
        [4, 8.6],
        [5.3, 6],
        [6, 3],
        [6.2, 0],
      ],
      [],
      3.6,
      211,
      2.2,
    )
    const c = g.attributes.color,
      p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      const v = Math.sin(p.getX(i) * 1.7 + Math.sin(p.getY(i) * 1.3) * 2) * Math.cos(p.getY(i) * 1.1)
      if (p.getY(i) > 1 && v > 0.45) c.setXYZ(i, 0.78, 0.6, 0.42)
      else if (p.getY(i) > 1 && v < -0.55) c.setXYZ(i, 0.55, 0.52, 0.48)
    }
    P.add(g, 0, 0, x, Math.min(y, WATER_Y) - 0.2, z, -Math.PI / 2 + 0.5)
  }
  // 22 兴坪：二十元背景那组峰 + 古镇
  {
    const {x, z, y} = at(22)
    for (let k = 0; k < 3; k++)
      rocks.add(
        peakGeometry(k === 1 ? 0 : 1, 220 + k),
        0,
        0,
        x + (k - 1) * 3,
        y - 0.3,
        z + (k % 2) * 1.5,
        k,
        3.6,
        6 + k * 1.6,
        3.2,
      )
    const P = lm(22),
      tx = LOT_POS[22].x - 4,
      tz = LOT_POS[22].z + 3
    for (let k = 0; k < 3; k++) {
      P.box(1.4, 0.9, 1.2, WHITE, tx + k * 1.5, H(tx + k * 1.5, tz), tz, 0, 1)
      P.gable(1.4, 1.2, 0.45, TILE_GREY, tx + k * 1.5, H(tx + k * 1.5, tz) + 0.9, tz)
    }
  }
  // 23 三花酒坊：作坊 + 酒坛 + 酒旗
  {
    const {x, z, y} = at(23),
      P = lm(23)
    P.box(2.6, 1, 1.8, '#d9cdb3', x, y, z, 0.3, 1)
    P.gable(2.6, 1.8, 0.55, TILE_GREY, x, y + 1, z, 0.3)
    for (let k = 0; k < 6; k++)
      P.ball(0.32, '#6a3b22', x - 1.2 + (k % 3) * 0.7, y + 0.3, z + 1.5 + Math.floor(k / 3) * 0.7, 0, 1.2, 1)
    P.box(0.06, 2.2, 0.06, DARK_WOOD, x + 1.6, y, z + 1.3)
    P.box(0.7, 0.9, 0.03, RED, x + 1.95, y + 1.2, z + 1.3, 0, 2)
    smoke.push(new THREE.Vector3(x - 0.5, y + 1.6, z))
  }
  // 24 银子岩：洞口银白光
  caveHill(lm(24), at(24), '#d6e2f0', 241)
  // 25 阳朔西街：两排老房 + 红灯笼
  {
    const {x, z, y} = at(25),
      P = lm(25)
    for (let k = 0; k < 4; k++)
      for (const sx of [-1, 1]) {
        const hx = x + sx * 1.5,
          hz = z - 2.4 + k * 1.6
        P.box(1.6, 1.5, 1.4, k % 2 ? WHITE : '#e2d6bf', hx, y, hz, 0, 1)
        P.box(1.62, 0.5, 1.42, WOOD, hx, y, hz)
        P.gable(1.6, 1.4, 0.5, TILE_GREY, hx, y + 1.5, hz, Math.PI / 2)
        P.ball(0.13, '#e0452e', hx - sx * 0.85, y + 1.2, hz, 2, 1.3)
        lamps.push(new THREE.Vector3(hx - sx * 0.85, y + 1.2, hz))
      }
  }
  // 26 遇龙河：岸边小亭 + 竹排（动的在下面）
  {
    const {x, z, y} = at(26),
      P = lm(26)
    P.box(1.2, 0.1, 1.2, '#cdbf9e', x, y + 0.05, z)
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ])
      P.box(0.09, 0.9, 0.09, DARK_WOOD, x + sx * 0.5, y, z + sz * 0.5)
    P.eave(1, 0.45, '#55462f', x, y + 0.9, z, 4)
  }
  // 28 月亮山：顶上一轮圆洞
  rocks.add(
    silhouette(
      [
        [-4.2, 0],
        [-3.9, 3],
        [-3.1, 5.6],
        [-1.8, 7.4],
        [0, 8],
        [1.8, 7.3],
        [3, 5.4],
        [3.7, 2.8],
        [4.1, 0],
      ],
      [circle(0.1, 5.5, 1.45)],
      3.2,
      281,
      0.8,
    ),
    0,
    0,
    at(28).x,
    at(28).y - 0.3,
    at(28).z,
    0.15,
  )
  // 29 两江机场：跑道、航站楼、一架小飞机
  {
    const {x, z, y} = at(29),
      P = lm(29)
    P.box(11, 0.05, 2, '#3b3d3e', x, y, z, 0.1)
    for (let k = -4; k <= 4; k++)
      P.box(0.6, 0.06, 0.12, '#eeeae0', x + k * 1.2 * Math.cos(0.1), y, z - k * 1.2 * Math.sin(0.1), 0.1)
    P.box(3.6, 0.9, 1.4, '#e8e6e0', x + 0.5, y, z + 2.6, 0.1, 1)
    P.box(3.4, 0.5, 1.3, '#7da3b8', x + 0.5, y + 0.2, z + 2.62, 0.1)
    const ax = x - 2.5,
      az = z - 0.1
    P.box(2.4, 0.32, 0.32, '#f2f0ea', ax, y + 0.3, az, 0.1)
    P.box(0.5, 0.06, 2.6, '#f2f0ea', ax + 0.1, y + 0.42, az, 0.1)
    P.box(0.3, 0.5, 0.06, '#c0392b', ax - 1.05, y + 0.5, az, 0.1)
  }
  // 30 龙脊梯田：顶上几栋壮家木楼
  {
    const {x, z} = at(30),
      P = lm(30)
    for (let k = 0; k < 3; k++) {
      const hx = x + Math.cos(k * 2.1) * 1.6,
        hz = z + Math.sin(k * 2.1) * 1.6
      stilt(P, hx, H(hx, hz), hz, k)
    }
  }
  // 31 靖江王城：红墙、承运门、独秀峰
  {
    const {x, z, y} = at(31),
      P = lm(31)
    const w = 7.6,
      d = 6.4
    P.box(w, 1.2, 0.5, '#a3412f', x, y, z + d / 2)
    P.box(w, 1.2, 0.5, '#a3412f', x, y, z - d / 2)
    P.box(0.5, 1.2, d, '#a3412f', x - w / 2, y, z)
    P.box(0.5, 1.2, d, '#a3412f', x + w / 2, y, z)
    P.box(2.2, 1, 1, '#b54a34', x, y + 1.2, z + d / 2, 0, 1)
    P.gable(2.4, 1.2, 0.6, '#c9962f', x, y + 2.2, z + d / 2)
    P.box(3, 1.1, 1.6, '#b54a34', x, y, z + 0.4, 0, 1)
    P.gable(3.2, 1.8, 0.7, '#c9962f', x, y + 1.1, z + 0.4)
    rocks.add(peakGeometry(0, 311), 0, 0, x + 0.6, y - 0.2, z - 1.8, 0, 3.2, 7.5, 3)
  }

  // ── 合并静态几何 ──
  const townGeo = town.build()
  if (townGeo) {
    const mesh = new THREE.Mesh(bin.add(townGeo), bin.add(seeThrough(glowMaterial(shared))))
    mesh.castShadow = mesh.receiveShadow = true
    mesh.name = 'town'
    group.add(mesh)
  }
  const rockGeo = rocks.build()
  if (rockGeo) {
    const mesh = new THREE.Mesh(bin.add(rockGeo), peakMat)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.name = 'rocks'
    group.add(mesh)
  }
  for (const [tile, P] of landmarkParts) {
    const geo = P.build()
    if (!geo) continue
    const mesh = new THREE.Mesh(bin.add(geo), bin.add(seeThrough(glowMaterial(shared, {lit: lit[tile]}))))
    mesh.castShadow = mesh.receiveShadow = true
    mesh.name = `landmark-${tile}`
    group.add(mesh)
  }

  // ── 江上的活物：渔翁竹筏、游船、遇龙河竹排、夜游画舫 ──
  const movers: {
    obj: THREE.Object3D
    t: number
    speed: number
    path: 'river' | 'stream' | 'lake'
    off: number
    lamp?: THREE.Mesh
  }[] = []
  const lampMat = bin.add(new THREE.MeshStandardMaterial({color: 0xffa040, emissive: 0xff8a2a, emissiveIntensity: 0}))
  const lampGeo = bin.add(new THREE.SphereGeometry(0.14, 6, 5))
  const moverMat = bin.add(glowMaterial(shared))
  const mkRaft = (fisher: boolean) => {
    const P = new Parts()
    for (let k = 0; k < 6; k++) P.cyl(0.13, 0.13, 3.2, '#c9b273', -0.65 + k * 0.26, 0.1, 0, 6, 0)
    const g0 = must(P.build(), 'parts')
    g0.rotateX(Math.PI / 2)
    g0.translate(0, 0.14, -1.7)
    const P2 = new Parts()
    P2.add(g0, 0)
    if (fisher) {
      P2.cyl(0.14, 0.26, 0.7, '#3b4a5c', 0, 0.2, 0.4, 6)
      P2.ball(0.14, '#d9b38c', 0, 0.98, 0.4)
      P2.cyl(0, 0.42, 0.2, '#c9a865', 0, 1.06, 0.4, 8)
      P2.ball(0.14, '#1b1d20', -0.4, 0.35, -0.9, 0, 1.4)
      P2.ball(0.14, '#1b1d20', 0.4, 0.35, -1.1, 0, 1.4)
      P2.box(0.04, 0.04, 3, '#6b5532', 0.3, 0.9, 0.2, 0)
    }
    const mesh = new THREE.Mesh(bin.add(must(P2.build(), 'parts')), moverMat)
    mesh.castShadow = true
    const lamp = new THREE.Mesh(lampGeo, lampMat)
    lamp.position.set(-0.3, 1.3, 1.2)
    if (fisher) mesh.add(lamp)
    return {mesh, lamp: fisher ? lamp : undefined}
  }
  for (let k = 0; k < 5; k++) {
    const {mesh, lamp} = mkRaft(k % 2 === 0)
    group.add(mesh)
    movers.push({
      obj: mesh,
      t: 0.05 + k * 0.19,
      speed: 0.004 + r() * 0.003,
      path: 'river',
      off: (r() - 0.5) * 2.4,
      lamp,
    })
  }
  {
    const P = new Parts()
    cruiseBoat(P, 0, 0, 0, 0)
    const geo = bin.add(must(P.build(), 'parts'))
    for (let k = 0; k < 2; k++) {
      const mesh = new THREE.Mesh(geo, moverMat)
      mesh.castShadow = true
      group.add(mesh)
      movers.push({obj: mesh, t: 0.3 + k * 0.35, speed: 0.006, path: 'river', off: k ? 0.9 : -0.9})
    }
  }
  for (let k = 0; k < 2; k++) {
    const {mesh} = mkRaft(false)
    mesh.scale.setScalar(0.7)
    group.add(mesh)
    movers.push({obj: mesh, t: k * 0.5, speed: 0.02, path: 'stream', off: 0})
  }
  {
    const P = new Parts()
    P.box(1, 0.35, 2.8, '#6a3a24', 0, 0, 0)
    P.box(0.9, 0.7, 1.6, '#b0402e', 0, 0.35, 0, 0, 1)
    P.gable(1, 1.8, 0.35, '#c9962f', 0, 1.05, 0, Math.PI / 2)
    for (const sz of [-0.8, 0, 0.8]) for (const sx of [-0.55, 0.55]) P.ball(0.12, '#ff6a3a', sx, 0.95, sz, 2, 1.3)
    const mesh = new THREE.Mesh(bin.add(must(P.build(), 'parts')), moverMat)
    group.add(mesh)
    movers.push({obj: mesh, t: 0, speed: 0.03, path: 'lake', off: 0})
  }

  const v = new THREE.Vector3(),
    v2 = new THREE.Vector3()
  return {
    group,
    lit,
    pagodas,
    smoke,
    lamps,
    update(dt, night) {
      lampMat.emissiveIntensity = night * 4
      for (const m of movers) {
        m.t = (m.t + m.speed * dt) % 1
        if (m.path === 'river') {
          const t = 0.04 + m.t * 0.92
          riverCurve.getPointAt(t, v)
          riverCurve.getPointAt(Math.min(1, t + 0.01), v2)
          // 水路格附近让开石板中线
          v.x += m.off + (Math.abs(v.z - 32) < 20 ? (m.off >= 0 ? 1.5 : -1.5) : 0)
          if (!insideOutline(v.x, v.z, 2)) {
            m.obj.visible = false
            continue
          }
          m.obj.visible = true
          m.obj.position.set(v.x, WATER_Y - 0.05 + Math.sin(m.t * 400) * 0.03, v.z)
          m.obj.rotation.y = Math.atan2(v2.x - v.x, v2.z - v.z)
        } else if (m.path === 'stream') {
          STREAM_CURVE.getPointAt(m.t, v)
          STREAM_CURVE.getPointAt(Math.min(1, m.t + 0.02), v2)
          m.obj.position.set(v.x, WATER_Y - 0.05, v.z)
          m.obj.rotation.y = Math.atan2(v2.x - v.x, v2.z - v.z)
        } else {
          const l = LAKES[1],
            a = m.t * Math.PI * 2
          m.obj.position.set(l.x + Math.cos(a) * l.rx * 0.55, WATER_Y - 0.05, l.z + Math.sin(a) * l.rz * 0.5)
          m.obj.rotation.y = -a
        }
      }
    },
  }
}

/** 江边山 + 拱形洞口，夜里洞里透彩光 */
function caveHill(P: Parts, at: {x: number; y: number; z: number; r: number}, glowColor: string, seed: number): void {
  const g = silhouette(
    [
      [-4, 0],
      [-3.7, 3],
      [-2.6, 5.6],
      [-0.8, 6.8],
      [1, 6.4],
      [2.6, 4.8],
      [3.6, 2.4],
      [4, 0],
      [1.2, 0],
      [1.2, 1.1],
      [0.8, 1.9],
      [0, 2.2],
      [-0.8, 1.9],
      [-1.2, 1.1],
      [-1.2, 0],
    ],
    [],
    3.6,
    seed,
    0.9,
  )
  P.add(g, 0, 0, at.x, at.y - 0.3, at.z, 0)
  const disc = new THREE.CircleGeometry(1.2, 12, 0, Math.PI)
  P.add(disc, glowColor, 2.4, at.x, at.y - 0.3, at.z + 0.2)
  P.box(2.4, 0.02, 1.6, '#3a3632', at.x, at.y - 0.28, at.z + 0.6)
}

/** 吊脚楼：木柱撑起的小楼 */
function stilt(P: Parts, x: number, y: number, z: number, ry: number): void {
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ])
    P.box(0.1, 0.7, 0.1, DARK_WOOD, x + sx * 0.55, y, z + sz * 0.45, ry)
  P.box(1.4, 0.9, 1.2, WOOD, x, y + 0.7, z, ry, 1)
  P.gable(1.4, 1.2, 0.5, '#3e3a36', x, y + 1.6, z, ry)
}

/** 漓江游船：白色双层 */
function cruiseBoat(P: Parts, x: number, y: number, z: number, ry: number): void {
  P.box(1.4, 0.5, 4.4, '#eceae4', x, y - 0.1, z, ry)
  P.box(1.2, 0.55, 3.2, '#f6f4ef', x, y + 0.4, z, ry, 1)
  P.box(1.24, 0.2, 3.3, '#2f5f74', x, y + 0.95, z, ry)
  P.box(1, 0.4, 1.6, '#f6f4ef', x, y + 1.15, z + 0.2, ry, 1)
}
