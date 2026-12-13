import * as THREE from 'three'
import type {StallBuildOpts, StallProps, StallRig} from '../../contract'
import {createGlowPool, createLamps, setGlowPoolStrength, stallMaterial, type StallLamps} from '../luosifen/kit/lit'
import {Mesher, hash01, type Vec3} from '../luosifen/kit/mesher'
import {STOOL_COLORS, beerCrates, bulbString, foldTable, stool, trashBin} from '../luosifen/kit/props'
import {Puffs} from '../luosifen/kit/puffs'
import {easeOutBack, localWind, seg, smooth01} from '../luosifen/kit/types'
import {BBQ, ITEMS, type ItemId, rackCell, slotX} from './layout'
import {type Skewer, createSkewer, skewerGeometry} from './skewer'

/**
 * 烧烤摊道具：台面上一条长炭槽（炭块夜里发红、会被扇旺）、顾客侧的生串冷柜、手边的油刷和调料罐，
 * 雨棚下的灯，地上的桌凳和啤酒箱，后斗里的炭袋和泡沫箱；会动的是炭火、烟、火星和滴油窜起的火苗。
 */
const STEEL = 0xa9b2b6
const IRON = 0x2b2b2d
const COAL = 0x2a2522

export interface BbqBooth extends StallProps {
  readonly lamps: StallLamps
  readonly counter: THREE.Object3D
  readonly material: THREE.MeshStandardMaterial
  /** 手扇（工作台扇火时拿起来摆），原点在扇柄末端，扇面沿 +z。 */
  readonly fan: THREE.Object3D
  /** 手扇静置的位置和朝向。 */
  readonly fanRest: THREE.Object3D
  /** 油刷（原点在刷毛根，静止时斜插在油碗里）。 */
  readonly brush: THREE.Object3D
  readonly brushRest: THREE.Vector3
  /** 炭火热度 0.45..1.5：工作台按扇火算好写进来（别人的摊保持 1），烟、火光、炭色都跟着它。 */
  heat: number
  /** 架上串数（烟量跟着它）。 */
  load: number
  /** 某个 x 处滴油窜火：火苗 + 火星 + 炭光闪一下。 */
  flare(x: number, strength?: number): void
  /** 某个 x 处烤焦冒一股黑烟。 */
  scorch(x: number): void
  /** 生成一串（几何按品种共用）。 */
  skewer(id: ItemId): Skewer
  readonly unfold: number
  setUnfold(t: number): void
  update(dt: number, night: number): void
}

export function buildBbqBooth(rig: StallRig, opts: StallBuildOpts): BbqBooth {
  const lite = opts.lite
  const lamps = createLamps()
  const mat = stallMaterial(lamps, {roughness: 0.66})
  const matSteel = stallMaterial(lamps, {roughness: 0.32, metalness: 0.45})
  const glass = stallMaterial(lamps, {roughness: 0.06, transparent: true, opacity: 0.18, side: THREE.DoubleSide})
  glass.depthWrite = false
  const coalGlow = {value: 1}
  const coalMat = stallMaterial(lamps, {roughness: 0.95, glowGain: coalGlow})
  const owned: THREE.Object3D[] = []
  const geos: THREE.BufferGeometry[] = []
  const mesh = (geo: THREE.BufferGeometry, material: THREE.Material, name: string): THREE.Mesh => {
    const me = new THREE.Mesh(geo, material)
    me.name = `bbq-${name}`
    geos.push(geo)
    return me
  }
  const group = (parent: THREE.Object3D, name: string): THREE.Group => {
    const g = new THREE.Group()
    g.name = `bbq-${name}`
    parent.add(g)
    owned.push(g)
    return g
  }
  const {grill} = BBQ
  const gx0 = grill.x0 - 0.03,
    gx1 = grill.x1 + 0.03,
    gz0 = grill.z - grill.d / 2,
    gz1 = grill.z + grill.d / 2

  // ── 炭槽 ──
  const gGrill = group(rig.counter, 'grill')
  {
    const ms = new Mesher()
    const len = gx1 - gx0,
      cx = (gx0 + gx1) / 2
    // 槽体：底、四壁（铁皮，外面熏黑），沿口两根圆钢搁签子
    ms.boxOn(len, 0.012, grill.d, IRON, [cx, 0.03, grill.z])
    ms.boxOn(len, grill.y - 0.03, 0.01, IRON, [cx, 0.03, gz0])
    ms.boxOn(len, grill.y - 0.03, 0.01, IRON, [cx, 0.03, gz1])
    ms.boxOn(0.01, grill.y - 0.03, grill.d, IRON, [gx0, 0.03, grill.z])
    ms.boxOn(0.01, grill.y - 0.03, grill.d, IRON, [gx1, 0.03, grill.z])
    for (const z of [gz0, gz1]) ms.rod([gx0 - 0.01, grill.y, z], [gx1 + 0.01, grill.y, z], 0.007, 0x5a5856, 6)
    // 四只短脚、正面一排进风孔
    for (const x of [gx0 + 0.04, gx1 - 0.04])
      for (const z of [gz0 + 0.03, gz1 - 0.03]) ms.boxOn(0.02, 0.03, 0.02, IRON, [x, 0, z])
    for (let i = 0; i < 12; i++)
      ms.box(0.035, 0.014, 0.004, 0x0c0b0b, [gx0 + 0.06 + i * ((len - 0.12) / 11), 0.07, gz0 - 0.004])
    gGrill.add(mesh(ms.build(), matSteel, 'grill'))
  }
  // 炭：机制炭（六角空心炭棒）横码两层，外皮烧出白灰，棒心和棒缝透橙红；槽底一层暗红炭床
  const coals = new Mesher()
  {
    const cx = (gx0 + gx1) / 2
    coals.boxOn(gx1 - gx0 - 0.02, 0.006, grill.d - 0.02, 0x5a1404, [cx, 0.045, grill.z], {
      glow: [0.25, 0.9],
      flat: true,
    })
    const R = 0.019
    const L = grill.d - 0.05
    // 棒间留一道缝：从上往下看，灰白的炭棒一根根码齐，缝里透出炭床的橙红
    const step = R * 2.3
    const cols = Math.floor((gx1 - gx0 - 0.05) / step)
    const hole = new THREE.CircleGeometry(R * 0.42, 8)
    const rim = new THREE.RingGeometry(R * 0.42, R * 0.86, 6)
    for (let layer = 0; layer < 2; layer++) {
      for (let c = 0; c < cols - layer; c++) {
        const k = layer * 97 + c
        // 上层只零星架几根（新添的炭），大多是一层平码
        if (layer && hash01(k * 1.3) < (lite ? 0.85 : 0.7)) continue
        const x = gx0 + 0.025 + R + c * step + (layer ? step / 2 : 0)
        const y = 0.048 + R * 0.87 + layer * R * 1.6
        const z = grill.z + (hash01(k * 2.9) - 0.5) * 0.016
        const t = hash01(k * 5.7)
        // 烧透的一层白灰、半透的灰、新添的黑：颜色收在一档里，不花
        // 暖灯底下会被照亮一大截，底色要压得比实物还暗才像炭
        const body = layer ? (t < 0.5 ? 0x1f2022 : 0x333436) : t < 0.6 ? 0x5e6064 : t < 0.9 ? 0x484a4e : 0x2a2b2d
        // 只绕棒子自己的轴转（Euler XYZ：先 Y 自转，再 X 放平），六角面朝向各不相同但棒身不歪
        coals.add(new THREE.CylinderGeometry(R, R, L, 6), body, [x, y, z], {
          rot: [Math.PI / 2, hash01(k * 6.3) * 1.04, 0],
        })
        // 下层一半的棒子顶上裂一道缝，缝里通红
        if (!layer && hash01(k * 7.7) < 0.55) {
          const len = L * (0.3 + hash01(k * 8.3) * 0.4)
          const off = (hash01(k * 9.1) - 0.5) * (L - len)
          coals.box(0.0035, 0.002, len, 0xff5a14, [x, y + R + 0.0015, z + off], {glow: [0.5, 1.5], flat: true})
        }
        // 两头：空心眼烧得通红，外圈一道橙边
        for (const end of [-1, 1]) {
          const at: [number, number, number] = [x, y, z + end * (L / 2 + 0.001)]
          const rot: [number, number, number] = [0, end > 0 ? 0 : Math.PI, 0]
          coals.add(hole.clone(), 0xff6a1c, at, {rot, glow: [0.6, 1.7], flat: true})
          coals.add(rim.clone(), 0xa8360e, at, {rot, glow: [0.25, 0.8]})
        }
      }
    }
    hole.dispose()
    rim.dispose()
  }
  const coalMesh = mesh(coals.build(), coalMat, 'coals')
  gGrill.add(coalMesh)

  // ── 生串冷柜：碎冰上码着八样生串，玻璃罩 ──
  const gRack = group(rig.counter, 'rack')
  {
    const m = new Mesher()
    const ms = new Mesher()
    const {rack} = BBQ
    const cx = (rack.x0 + rack.x1) / 2,
      w = rack.x1 - rack.x0
    ms.boxOn(w + 0.04, 0.05, rack.d + 0.03, STEEL, [cx, 0, rack.z])
    m.boxOn(w, 0.008, rack.d, 0xdfe9ec, [cx, 0.05, rack.z])
    for (let i = 0; i < (lite ? 30 : 70); i++)
      m.box(
        0.014,
        0.01,
        0.014,
        0xeef6f8,
        [rack.x0 + hash01(i * 3.3) * w, 0.058, rack.z - rack.d / 2 + hash01(i * 5.7) * rack.d],
        {rot: [hash01(i) * 2, hash01(i + 1) * 2, 0], flat: true},
      )
    ITEMS.forEach((id, k) => {
      const c = rackCell(k)
      ms.boxOn(0.004, 0.012, c.d, STEEL_DIV, [c.x - c.w / 2, 0.058, c.z])
      const rows = id === 'qiezi' || id === 'yumi' ? 2 : 4
      for (let j = 0; j < rows; j++) {
        const geo = skewerGeometry(id, k * 10 + j, 0.82)
        const zz = c.z - c.d / 2 + ((j + 0.5) / rows) * c.d
        m.add(geo, 0, [c.x + (hash01(k + j) - 0.5) * 0.02, 0.068 + j * 0.002, zz], {
          rot: [0, Math.PI / 2 + (hash01(k * 3 + j) - 0.5) * 0.1, 0],
          scale: [1, 1, 0.72],
          keepColor: true,
        })
        geo.dispose()
      }
    })
    // 玻璃罩：前板竖、顶板平，钢框
    const fz = rack.z + rack.d / 2 + 0.03,
      bz = rack.z - rack.d / 2 - 0.01,
      top = 0.22
    for (const x of [rack.x0 - 0.02, rack.x1 + 0.02]) {
      ms.rod([x, 0.05, fz], [x, top, fz], 0.006, STEEL)
      ms.rod([x, top, fz], [x, top, bz], 0.006, STEEL)
      ms.rod([x, 0.05, bz], [x, top, bz], 0.006, STEEL)
    }
    ms.rod([rack.x0 - 0.02, top, fz], [rack.x1 + 0.02, top, fz], 0.006, STEEL)
    ms.rod([rack.x0 - 0.02, top, bz], [rack.x1 + 0.02, top, bz], 0.006, STEEL)
    gRack.add(mesh(m.build(), mat, 'rack'), mesh(ms.build(), matSteel, 'rack-steel'))
    const gm = new Mesher()
    gm.add(new THREE.PlaneGeometry(w + 0.04, top - 0.05), 0xd9eef0, [cx, 0.05 + (top - 0.05) / 2, fz], {flat: true})
    gm.add(new THREE.PlaneGeometry(w + 0.04, fz - bz).rotateX(-Math.PI / 2), 0xd9eef0, [cx, top, (fz + bz) / 2], {
      flat: true,
    })
    gm.add(new THREE.PlaneGeometry(w + 0.04, 0.01), 0xffffff, [cx, top * 0.8, fz + 0.001], {
      flat: true,
      glow: [0.25, 0.25],
    })
    const g = mesh(gm.build(), glass, 'glass')
    g.renderOrder = 3
    gRack.add(g)
  }

  // ── 调料、油刷、盘子 ──
  const gSide = group(rig.counter, 'side')
  {
    const m = new Mesher()
    const ms = new Mesher()
    const {oil, cumin, chili, plate, plates} = BBQ
    // 油碗 + 刷子斜靠
    ms.lathe(
      [
        [0, 0],
        [0.04, 0.002],
        [0.055, 0.04],
        [0.05, 0.042],
        [0.036, 0.006],
        [0, 0.006],
      ],
      STEEL,
      [oil.x, 0, oil.z],
      12,
    )
    m.disc(0.047, 0xc98a1e, [oil.x, 0.03, oil.z], 12, {glow: [0.02, 0.08]})
    // 孜然、辣椒面：敞口铁皮杯，冒尖一堆料（从上往下看一眼分得清：褐色带籽 / 红色带辣椒籽），插一只小铁勺
    for (const [p, heap, fleck, fleck2] of [
      [cumin, 0x8a6a34, 0x5a4220, 0xb89a5a],
      [chili, 0xb8260f, 0x6a1006, 0xf0c060],
    ] as const) {
      ms.cyl(0.036, 0.031, 0.085, STEEL, [p.x, 0, p.z], 14, {open: true})
      ms.disc(0.031, STEEL, [p.x, 0.002, p.z], 14)
      m.cyl(0.034, 0.034, 0.002, heap, [p.x, 0.078, p.z], 14)
      m.ball(0.033, heap, [p.x, 0.08, p.z], 1, {scale: [1, 0.42, 1]})
      for (let i = 0; i < 16; i++) {
        const a = hash01(i * 3.7 + p.x * 9) * Math.PI * 2,
          rr = Math.sqrt(hash01(i * 5.1 + p.z * 7)) * 0.027
        const h = 0.08 + 0.012 * (1 - (rr / 0.03) ** 2)
        m.box(0.005, 0.003, 0.0026, i % 3 ? fleck : fleck2, [p.x + Math.cos(a) * rr, h, p.z + Math.sin(a) * rr], {
          rot: [0, a * 2, 0],
        })
      }
      ms.rod([p.x + 0.006, 0.086, p.z - 0.004], [p.x + 0.03, 0.15, p.z - 0.02], 0.0028, STEEL, 4)
      ms.ball(0.009, STEEL, [p.x + 0.004, 0.088, p.z - 0.002], 0, {scale: [1, 0.4, 1.3]})
    }
    // 装盘处：一只椭圆铁盘
    ms.add(new THREE.CylinderGeometry(0.1, 0.095, 0.012, 16).scale(1, 1, 0.62), STEEL, [plate.x, 0.006, plate.z])
    // 盘摞
    for (let i = 0; i < 6; i++)
      ms.add(new THREE.CylinderGeometry(0.1, 0.095, 0.008, 16).scale(1, 1, 0.62), STEEL, [
        plates.x,
        0.004 + i * 0.009,
        plates.z,
      ])
    gSide.add(mesh(m.build(), mat, 'side'), mesh(ms.build(), matSteel, 'side-steel'))
  }

  // ── 手扇（蒲扇） ──
  // 油刷（工作台刷油时拿起来），原点在刷毛根
  const brushGeo = (() => {
    const m = new Mesher()
    m.box(0.024, 0.042, 0.012, 0xe9d3a0, [0, -0.02, 0])
    m.box(0.026, 0.01, 0.014, 0x6b6b6b, [0, 0.004, 0])
    m.rod([0, 0.008, 0], [0, 0.19, 0.035], 0.006, 0x8a5a2a, 5)
    return m.build()
  })()
  geos.push(brushGeo)
  const brush = new THREE.Mesh(brushGeo, mat)
  brush.name = 'bbq-brush'
  const brushRest = new THREE.Vector3(BBQ.oil.x + 0.012, 0.045, BBQ.oil.z + 0.004)
  brush.position.copy(brushRest)
  brush.rotation.set(0.3, 0, 0.27)
  rig.counter.add(brush)
  owned.push(brush)

  const fan = new THREE.Group()
  fan.name = 'bbq-fan'
  // 立在炭槽右头外侧，略往外仰，扇面朝摊主（站位在 -z、偏 +x），一眼看得见
  const fanRest = new THREE.Object3D()
  fanRest.position.set(BBQ.fan.x, 0.004, BBQ.fan.z)
  {
    const face = new THREE.Vector3(0.82, 0, -0.57)
    const lean = 0.26
    const up = new THREE.Vector3(0, 1, 0)
    const F = face.clone().multiplyScalar(-Math.sin(lean)).addScaledVector(up, Math.cos(lean)).normalize()
    const N = face.clone().multiplyScalar(Math.cos(lean)).addScaledVector(up, Math.sin(lean)).normalize()
    const X = new THREE.Vector3().crossVectors(N, F).normalize()
    fanRest.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, N, F))
  }
  {
    const m = new Mesher()
    m.ball(0.11, 0xd8bf86, [0, 0, 0.16], 1, {scale: [1, 0.06, 1.1]})
    for (let i = 0; i < 7; i++) {
      const a = (i / 6 - 0.5) * 1.6
      m.rod([0, 0.006, 0.06], [Math.sin(a) * 0.1, 0.006, 0.16 + Math.cos(a) * 0.1], 0.0025, 0xb8995a, 3)
    }
    m.rod([0, 0, 0], [0, 0, 0.07], 0.008, 0x8a5a2a, 5)
    m.cyl(0.118, 0.118, 0.008, 0x8a5a2a, [0, -0.004, 0.16], 14, {open: true, scale: [1, 1, 1.1]})
    fan.add(mesh(m.build(), mat, 'fan'))
    fan.position.copy(fanRest.position)
    fan.quaternion.copy(fanRest.quaternion)
    gSide.add(fan)
  }

  // ── 雨棚下的灯 ──
  const gCanopy = group(rig.canopy, 'canopy')
  const lampAnchors: THREE.Object3D[] = []
  const anchor = (parent: THREE.Object3D, at: Vec3): THREE.Object3D => {
    const o = new THREE.Object3D()
    o.position.set(...at)
    parent.add(o)
    lampAnchors.push(o)
    return o
  }
  {
    const m = new Mesher()
    // 炭槽和冷柜之间吊一只裸灯泡带铁丝罩（短吊，高过做单机位的视线），前沿一串小灯泡
    const bz = 0.05
    m.rod([-0.1, 0, bz], [-0.1, -0.14, bz], 0.004, 0x1a1a1a, 3)
    m.cyl(0.03, 0.03, 0.04, 0x1a1a1a, [-0.1, -0.18, bz], 8)
    m.ball(0.05, 0xfff0d0, [-0.1, -0.23, bz], 1, {glow: [0.6, 3.0], flat: true})
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      m.rod([-0.1, -0.18, bz], [-0.1 + Math.cos(a) * 0.06, -0.28, bz + Math.sin(a) * 0.06], 0.002, 0x333333, 3)
    }
    bulbString(
      m,
      [
        [-1.12, -0.02, 0.96],
        [0, -0.03, 0.97],
        [1.12, -0.02, 0.96],
      ],
      lite ? 3 : 4,
      0.12,
      0xffb35c,
    )
    anchor(gCanopy, [-0.1, -0.27, bz])
    anchor(gCanopy, [0, -0.2, 0.96])
    anchor(rig.counter, [(grill.x0 + grill.x1) / 2, 0.24, grill.z])
    gCanopy.add(mesh(m.build(), mat, 'canopy'))
  }
  const lampSpec: [number, number, number][] = [
    [0xfff0d6, 2.8, 3.4],
    [0xffb46a, 2.4, 4.8],
    [0xff5a1a, 1.4, 1.5],
  ]

  // ── 顾客侧：桌凳、啤酒箱、签子桶 ──
  const gTable1 = group(rig.ground, 'table1')
  const gTable2 = group(rig.ground, 'table2')
  const gGround = group(rig.ground, 'ground')
  {
    const mk = (g: THREE.Group, x: number, z: number, yaw: number, seed: number) => {
      const m = new Mesher()
      const top = 0.72
      foldTable(m, [0, 0, 0], 0)
      stool(m, [-0.58, 0, 0.05], STOOL_COLORS[(seed + 1) % 4], 0.2)
      stool(m, [0.6, 0, -0.04], STOOL_COLORS[(seed + 2) % 4], -0.15)
      stool(m, [0.05, 0, 0.55], STOOL_COLORS[(seed + 3) % 4], 0.5)
      // 一盘吃剩的签子、两只绿啤酒瓶（不带任何牌子）、一只杯
      m.add(new THREE.CylinderGeometry(0.1, 0.095, 0.01, 14).scale(1, 1, 0.62), 0xb9c0c3, [-0.05, top + 0.005, -0.05])
      for (let i = 0; i < 7; i++)
        m.rod(
          [-0.12 + i * 0.006, top + 0.014, -0.08 + hash01(seed + i) * 0.04],
          [0.04 + i * 0.004, top + 0.016, -0.03 - hash01(seed * 3 + i) * 0.05],
          0.0025,
          0xd9bf8a,
          3,
        )
      for (const [bx, bz] of [
        [0.2, 0.12],
        [0.27, 0.05],
      ] as const) {
        m.cyl(0.032, 0.032, 0.17, 0x2c6b3a, [bx, top, bz], 8)
        m.cyl(0.012, 0.03, 0.07, 0x2c6b3a, [bx, top + 0.17, bz], 8)
      }
      m.cyl(0.03, 0.026, 0.09, 0xf0e2a6, [-0.22, top, 0.14], 8)
      g.add(mesh(m.build(), mat, 'table'))
      g.position.set(x, 0, z)
      g.rotation.y = yaw
    }
    mk(gTable1, -0.75, 0.35, 0.1, 0)
    mk(gTable2, 0.95, 0.6, -0.22, 1)
    const m = new Mesher()
    beerCrates(m, [1.95, 0, -0.45], 2, 0.2, 0x2f8a4a)
    beerCrates(m, [1.6, 0, -0.75], 1, -0.1, 0x2f8a4a)
    trashBin(m, [-1.95, 0, -0.5])
    // 签子桶
    m.cyl(0.08, 0.07, 0.22, 0x9aa3a6, [1.55, 0, -0.35], 10, {open: true})
    for (let i = 0; i < 14; i++)
      m.rod(
        [1.55 + (hash01(i) - 0.5) * 0.08, 0.05, -0.35 + (hash01(i + 3) - 0.5) * 0.08],
        [1.55 + (hash01(i + 5) - 0.5) * 0.18, 0.32, -0.35 + (hash01(i + 9) - 0.5) * 0.18],
        0.0025,
        0xd9bf8a,
        3,
      )
    gGround.add(mesh(m.build(), mat, 'ground'))
  }

  // ── 后斗：炭袋、泡沫箱 ──
  const gBed = group(rig.bed, 'bed')
  {
    const m = new Mesher()
    m.ball(0.2, 0xe8e4d8, [-0.42, 0.14, -0.05], 1, {scale: [1, 0.75, 0.8]})
    for (let i = 0; i < 6; i++)
      m.box(0.04, 0.03, 0.04, COAL, [-0.42 + (hash01(i) - 0.5) * 0.12, 0.29, -0.05 + (hash01(i + 4) - 0.5) * 0.08], {
        rot: [hash01(i) * 2, 0, 0],
      })
    m.boxOn(0.44, 0.26, 0.32, 0xf2f2ee, [0.15, 0, 0])
    m.boxOn(0.46, 0.04, 0.34, 0xe6e6e0, [0.15, 0.26, 0])
    m.cyl(0.13, 0.11, 0.28, 0x2d6ab0, [0.58, 0, -0.1], 12)
    gBed.add(mesh(m.build(), mat, 'bed'))
  }

  // ── 地面光斑、烟、火星、火苗 ──
  const pool = createGlowPool(lamps, 3.3, 0xffa060)
  pool.position.set(0, 0.03, -0.45)
  rig.ground.add(pool)
  owned.push(pool)
  const smoke = new Puffs(lite ? 34 : 80, 'soft', {seed: 7, name: 'bbq-smoke'})
  const sparks = new Puffs(lite ? 30 : 70, 'spark', {additive: true, seed: 13, name: 'bbq-sparks'})
  const flames = new Puffs(lite ? 14 : 30, 'soft', {additive: true, seed: 29, name: 'bbq-flames'})
  rig.counter.add(smoke.mesh, sparks.mesh, flames.mesh)
  owned.push(smoke.mesh, sparks.mesh, flames.mesh)

  const groups: [THREE.Object3D, number, number][] = [
    [gBed, 0.5, 0.6],
    [gGrill, 0.52, 0.64],
    [gRack, 0.57, 0.7],
    [gSide, 0.62, 0.74],
    [gTable1, 0.64, 0.8],
    [gTable2, 0.7, 0.84],
    [gGround, 0.72, 0.84],
    [gCanopy, 0.26, 0.42],
  ]
  for (const [g] of groups) g.visible = false

  const skewerGeos = new Map<ItemId, THREE.BufferGeometry>()
  const wind = new THREE.Vector3()
  const smokeCol0 = new THREE.Color()
  const smokeCol1 = new THREE.Color()
  const scorchCol0 = new THREE.Color(0x2a2522)
  const scorchCol1 = new THREE.Color(0x4a4a4e)
  const sparkCol = new THREE.Color(1, 0.52, 0.16)
  const flameCol0 = new THREE.Color(1, 0.78, 0.32)
  const flameCol1 = new THREE.Color(1, 0.22, 0.04)
  const tmpV = new THREE.Vector3()
  let unfold = 0
  let time = 0
  let accSmoke = 0
  let accSpark = 0
  let flareGlow = 0

  const booth: BbqBooth = {
    lamps,
    counter: rig.counter,
    material: mat,
    fan,
    fanRest,
    brush,
    brushRest,
    heat: 1,
    load: 0,
    get unfold() {
      return unfold
    },
    flare(x, strength = 1) {
      const n = Math.round((lite ? 4 : 8) * strength)
      for (let i = 0; i < n; i++) {
        flames.spawn({
          pos: {x: x + flames.sym() * 0.05, y: grill.y - 0.02, z: grill.z + flames.sym() * 0.08},
          vel: {x: flames.sym() * 0.05, y: 0.55 + flames.rnd() * 0.5, z: flames.sym() * 0.05},
          life: 0.22 + flames.rnd() * 0.25,
          size0: 0.05,
          size1: 0.15 * strength,
          color: flameCol0,
          color1: flameCol1,
          alpha: 0.85,
          drag: 0.5,
          buoy: 0.6,
          windy: 0.3,
        })
      }
      for (let i = 0; i < n * 2; i++) spark(x, 1.4)
      flareGlow = Math.min(1.6, flareGlow + 0.8 * strength)
    },
    scorch(x) {
      for (let i = 0; i < 2; i++) {
        smoke.spawn({
          pos: {x: x + smoke.sym() * 0.03, y: grill.y + 0.04, z: grill.z + smoke.sym() * 0.05},
          vel: {x: smoke.sym() * 0.03, y: 0.3 + smoke.rnd() * 0.2, z: smoke.sym() * 0.03},
          life: 1.6 + smoke.rnd() * 0.8,
          size0: 0.06,
          size1: 0.45,
          color: scorchCol0,
          color1: scorchCol1,
          alpha: 0.5,
          drag: 0.4,
          buoy: 0.12,
          windy: 0.7,
          spin: 0.6,
        })
      }
    },
    skewer(id) {
      let geo = skewerGeos.get(id)
      if (!geo) {
        geo = skewerGeometry(id, ITEMS.indexOf(id) * 7 + 1)
        skewerGeos.set(id, geo)
      }
      return createSkewer(id, geo, lamps)
    },
    setUnfold(t) {
      unfold = t
      for (const [g, a, b] of groups) {
        const p = seg(t, a, b)
        g.visible = p > 0
        const e = easeOutBack(p)
        g.scale.setScalar(Math.max(0.001, 0.55 + 0.45 * e))
        g.position.y = (1 - Math.min(1, e)) * -0.06
      }
      lamps.uStallOn.value = smooth01(seg(t, 0.8, 1))
      smoke.mesh.visible = sparks.mesh.visible = flames.mesh.visible = t > 0.6
    },
    update(dt, night) {
      time += dt
      const heat = booth.heat
      flareGlow = Math.max(0, flareGlow - dt * 2.2)
      // 炭火呼吸：慢起伏 + 快抖，扇火时整体更亮
      const breathe =
        0.82 +
        0.12 * Math.sin(time * 1.3) * Math.sin(time * 0.71 + 1) +
        0.06 * Math.sin(time * 9.7) * Math.sin(time * 5.3)
      lamps.uFlicker.value = 0.05 * (0.5 + 0.5 * Math.sin(time * 23.0) * Math.sin(time * 7.3))
      for (let i = 0; i < lampSpec.length; i++) {
        const [hex, power, radius] = lampSpec[i]
        lampAnchors[i].getWorldPosition(tmpV)
        lamps.uLampPos.value[i].set(tmpV.x, tmpV.y, tmpV.z, i === 2 ? radius * (0.85 + 0.25 * heat) : radius)
        const p = i === 2 ? power * breathe * (0.55 + 0.45 * heat) + flareGlow * 1.6 : power * (0.25 + 0.75 * night)
        lamps.uLampCol.value[i].setHex(hex).multiplyScalar(p)
      }
      // 炭块自发光随热度（不分昼夜都看得见红）
      coalGlow.value = 0.55 + 0.45 * heat * breathe + flareGlow * 0.5
      setGlowPoolStrength(pool, night)

      if (unfold > 0.6) {
        const live = smooth01(seg(unfold, 0.6, 0.9))
        // 烟：空炭也冒一点，架上串越多越大
        accSmoke += dt * (lite ? 4 : 8) * live * (0.35 + Math.min(1.6, booth.load * 0.18)) * (0.7 + 0.3 * heat)
        while (accSmoke >= 1) {
          accSmoke -= 1
          const x = grill.x0 + smoke.rnd() * (grill.x1 - grill.x0)
          smoke.spawn({
            pos: {x, y: grill.y + 0.03, z: grill.z + smoke.sym() * 0.1},
            vel: {x: smoke.sym() * 0.04, y: 0.38 + smoke.rnd() * 0.25, z: smoke.sym() * 0.04},
            life: 2.2 + smoke.rnd() * 1.4,
            size0: 0.08,
            size1: 0.7 + smoke.rnd() * 0.3,
            color: smokeCol0,
            color1: smokeCol1,
            alpha: 0.26 + Math.min(0.12, booth.load * 0.015),
            drag: 0.35,
            buoy: 0.1,
            windy: 0.8,
            spin: 0.5,
          })
        }
        accSpark += dt * (lite ? 2 : 4) * live * heat * heat
        while (accSpark >= 1) {
          accSpark -= 1
          spark(grill.x0 + sparks.rnd() * (grill.x1 - grill.x0), 1)
        }
      }
      // 白天烟是浅灰；夜里出炉那一截被炭火映成橙，往上变成灰蓝
      smokeCol0.setRGB(0.78, 0.76, 0.72).lerp(tmpCol.setRGB(1.0, 0.56, 0.3), night * 0.85)
      smokeCol1.setRGB(0.62, 0.62, 0.62).lerp(tmpCol.setRGB(0.32, 0.33, 0.38), night)
      localWind(rig.counter, wind)
      smoke.update(dt, wind, time)
      sparks.update(dt, wind, time)
      flames.update(dt, wind, time)
    },
    dispose() {
      for (const o of owned) o.removeFromParent()
      for (const g of geos) g.dispose()
      for (const g of skewerGeos.values()) g.dispose()
      smoke.dispose()
      sparks.dispose()
      flames.dispose()
      ;(pool.material as THREE.Material).dispose()
      pool.geometry.dispose()
      mat.dispose()
      matSteel.dispose()
      glass.dispose()
      coalMat.dispose()
    },
  }

  function spark(x: number, power: number): void {
    sparks.spawn({
      pos: {x: x + sparks.sym() * 0.03, y: grill.y - 0.04, z: grill.z + sparks.sym() * 0.1},
      vel: {x: sparks.sym() * 0.25 * power, y: (0.7 + sparks.rnd() * 0.9) * power, z: sparks.sym() * 0.25 * power},
      life: 0.5 + sparks.rnd() * 0.8,
      size0: 0.014,
      size1: 0.006,
      color: sparkCol,
      alpha: 1,
      drag: 0.9,
      buoy: 0.25,
      windy: 0.5,
      stretch: 4,
    })
  }

  booth.setUnfold(0)
  return booth
}

const STEEL_DIV = 0x8f989c
const tmpCol = new THREE.Color()

/** 调试页摆拍用：架上摆一排不同火候的串、盘里放几串烤好的。 */
export function dressBbqDemo(b: BbqBooth): void {
  const plan: [ItemId, number, number, number, number][] = [
    ['yangrou', 1.0, 0.9, 0.6, 1],
    ['yangrou', 0.95, 1.1, 0.6, 1],
    ['yangrou', 0.4, 0.2, 0, 0],
    ['jichi', 0.7, 0.5, 0.4, 0.3],
    ['jiucai', 1.0, 0.8, 0.5, 0],
    ['yumi', 0.6, 0.6, 0.3, 0],
    ['xiangchang', 1.1, 0.9, 0.2, 0],
    ['mantou', 1.2, 1.0, 0.3, 0],
    ['youyu', 0.3, 0.1, 0, 0],
    ['qiezi', 0.9, 0.9, 0.4, 0.15],
    ['yangrou', 1.8, 1.2, 0.5, 1],
  ]
  plan.forEach(([id, a, bb, oil, spice], i) => {
    const s = b.skewer(id)
    s.set({cookA: a, cookB: bb, oil, cumin: spice, chili: spice * 0.8})
    s.mesh.position.set(slotX(i), BBQ.grill.y + 0.012, BBQ.grill.z)
    b.counter.add(s.mesh)
  })
  b.load = plan.length
  for (let i = 0; i < 4; i++) {
    const s = b.skewer(i < 3 ? 'yangrou' : 'jichi')
    s.set({cookA: 1, cookB: 1, oil: 0.7, cumin: 1, chili: 0.9})
    s.mesh.position.set(BBQ.plate.x - 0.03 + i * 0.02, 0.025 + i * 0.006, BBQ.plate.z)
    s.mesh.rotation.y = Math.PI / 2 + (i - 1.5) * 0.12
    s.mesh.scale.setScalar(0.85)
    b.counter.add(s.mesh)
  }
}
