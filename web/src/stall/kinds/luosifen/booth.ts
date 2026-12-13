import * as THREE from 'three'
import type {StallBuildOpts, StallProps, StallRig} from '../../contract'
import {bowlShell, buildBowlGeometry, pieceOf} from './bowl'
import {createGlowPool, createLamps, setGlowPoolStrength, stallMaterial, type StallLamps} from './kit/lit'
import {Mesher, hash01, type Vec3} from './kit/mesher'
import {STOOL_COLORS, bulbString, darken, foldTable, gasTank, stool, trashBin} from './kit/props'
import {Puffs} from './kit/puffs'
import {easeOutBack, localWind, seg, smooth01} from './kit/types'
import {LSF, TOPPINGS, TOPPING_COLOR, type ToppingId} from './layout'

/**
 * 螺蛳粉摊的道具（挂在底座三轮车的挂点上）：台面上的汤桶、烫粉锅、玻璃料柜、碗摞、粉筐、辣油罐，
 * 雨棚下的灯，顾客侧的折叠桌凳，后斗里的小气罐和水桶；再加上两样会动的：锅口的白汽和飘远的「味」。
 *
 * 所有道具共用一张 `stallMaterial`（顶点色 + 自发光 + 本摊三盏假灯），合计十来个 draw call。
 */
const STEEL = 0xa9b2b6
const STEEL_DARK = 0x5f676a
const STOVE = 0x26272a
const BAMBOO = 0xc9a86a

export interface LuosifenBooth extends StallProps {
  readonly lamps: StallLamps
  /** 两只漏勺（工作台抬起、放下），原点在勺底中心，静止位在烫粉锅里。 */
  readonly baskets: THREE.Object3D[]
  /** 漏勺静止位（台面坐标）。 */
  readonly basketRest: THREE.Vector3[]
  /** 汤勺（原点在勺碗底，静止时斜插在汤桶里）和辣油勺。 */
  readonly ladle: THREE.Object3D
  readonly ladleRest: THREE.Vector3
  readonly chiliSpoon: THREE.Object3D
  readonly chiliSpoonRest: THREE.Vector3
  /** 冒一团白汽 / 味（台面坐标），抬漏勺、舀汤、搅汤时用。 */
  burst(kind: 'steam' | 'smell', x: number, y: number, z: number, n: number): void
  /** 台面根节点（工作台在它下面放碗、做命中盒）。 */
  readonly counter: THREE.Object3D
  readonly material: THREE.MeshStandardMaterial
  /** 味的浓度倍率（舀汤、出餐时工作台拉高一下）。 */
  smellBoost: number
  /** 当前展开进度。 */
  readonly unfold: number
  setUnfold(t: number): void
  update(dt: number, night: number): void
}

export function buildLuosifenBooth(rig: StallRig, opts: StallBuildOpts): LuosifenBooth {
  const lite = opts.lite
  const lamps = createLamps()
  const mat = stallMaterial(lamps, {roughness: 0.62})
  const matSteel = stallMaterial(lamps, {roughness: 0.3, metalness: 0.45})
  const glass = stallMaterial(lamps, {roughness: 0.06, transparent: true, opacity: 0.2, side: THREE.DoubleSide})
  glass.depthWrite = false
  const owned: THREE.Object3D[] = []
  const geos: THREE.BufferGeometry[] = []
  const mesh = (geo: THREE.BufferGeometry, material: THREE.Material, name: string): THREE.Mesh => {
    const me = new THREE.Mesh(geo, material)
    me.name = `lsf-${name}`
    geos.push(geo)
    return me
  }
  const group = (parent: THREE.Object3D, name: string): THREE.Group => {
    const g = new THREE.Group()
    g.name = `lsf-${name}`
    parent.add(g)
    owned.push(g)
    return g
  }

  // ── 台面：锅具一组（汤桶、烫粉锅、炉头、辣油罐、扫码牌） ──
  const gBack = group(rig.counter, 'back')
  {
    const m = new Mesher()
    const ms = new Mesher()
    const {soup, boil, chili} = LSF
    for (const p of [soup, boil]) {
      m.boxOn(p.r * 2 + 0.04, p.stove, p.r * 2 + 0.04, STOVE, [p.x, 0, p.z])
      m.box(0.03, 0.022, 0.014, 0xc8322b, [p.x + p.r * 0.6, p.stove * 0.5, p.z - p.r - 0.027])
      m.cyl(p.r * 0.55, p.r * 0.6, 0.012, 0x3a6bd6, [p.x, p.stove, p.z], 12, {glow: [0.6, 1.4], flat: true})
    }
    // 大汤桶：厚壁回转体，汤面红油
    const sy = soup.stove
    potShell(ms, [soup.x, sy, soup.z], soup.r, soup.h, STEEL)
    // 汤面：深红褐的骨汤压一层红油，油花一圈圈；一边堆着熬汤的螺蛳（尖尾螺壳）和两截筒骨
    const sTop = sy + soup.h - 0.05
    m.disc(soup.r - 0.012, 0x5e1e0c, [soup.x, sTop, soup.z], 18)
    for (let i = 0; i < (lite ? 6 : 14); i++) {
      const a = hash01(i * 3.1) * Math.PI * 2,
        rr = Math.sqrt(hash01(i * 5.3)) * (soup.r - 0.035)
      const r0 = 0.006 + hash01(i * 7.7) * 0.012
      const at: Vec3 = [soup.x + Math.cos(a) * rr, sTop + 0.002, soup.z + Math.sin(a) * rr]
      m.add(new THREE.RingGeometry(r0 * 0.55, r0, 10).rotateX(-Math.PI / 2), 0xc23a10, at, {flat: true})
      m.disc(r0 * 0.55, 0x8a2a0e, [at[0], at[1] + 0.0005, at[2]], 8, {flat: true})
    }
    for (let i = 0; i < (lite ? 8 : 18); i++) {
      const a = 2.2 + (hash01(i * 2.7) - 0.5) * 1.4,
        rr = soup.r * (0.45 + hash01(i * 4.9) * 0.4)
      const yaw = hash01(i * 8.3) * Math.PI * 2
      const at: Vec3 = [soup.x + Math.cos(a) * rr, sTop + 0.004 + (i % 3) * 0.004, soup.z + Math.sin(a) * rr]
      m.add(new THREE.ConeGeometry(0.011, 0.028, 6), i % 4 ? 0x3b3424 : 0x55482e, at, {
        rot: [Math.PI / 2 - 0.3, yaw, 0.2],
      })
      m.disc(0.007, 0x1e1a12, [at[0], at[1] + 0.008, at[2]], 6)
    }
    for (const [dx, dz, yaw] of [
      [0.05, -0.06, 0.6],
      [-0.07, 0.03, 2.1],
    ] as const) {
      // 筒骨竖着半截露出汤面：米黄骨壁 + 深褐骨髓芯
      m.cyl(0.017, 0.019, 0.022, 0xd9c7a2, [soup.x + dx, sTop - 0.008, soup.z + dz], 9, {rot: [yaw * 0.08, 0, 0.12]})
      m.disc(0.0095, 0x6a3a22, [soup.x + dx, sTop + 0.0145, soup.z + dz], 9)
    }
    // 烫粉锅：宽口浅锅，滚着的开水（灰白带米汤）+ 一圈圈翻起的水泡，一看就是在烧开
    const by = boil.stove
    potShell(ms, [boil.x, by, boil.z], boil.r, boil.h, STEEL)
    const wy = by + boil.h - 0.045
    m.disc(boil.r - 0.012, 0x9ea397, [boil.x, wy, boil.z], 18)
    for (let i = 0; i < (lite ? 7 : 16); i++) {
      const a = hash01(i * 6.7 + 1) * Math.PI * 2,
        rr = Math.sqrt(hash01(i * 3.9 + 2)) * (boil.r - 0.03)
      const r0 = 0.005 + hash01(i * 9.1) * 0.01
      const at: Vec3 = [boil.x + Math.cos(a) * rr, wy + 0.002, boil.z + Math.sin(a) * rr]
      m.add(new THREE.RingGeometry(r0 * 0.6, r0, 10).rotateX(-Math.PI / 2), 0xeef0e8, at, {flat: true})
      if (i % 3 === 0) m.ball(r0 * 0.55, 0xdfe3da, [at[0], at[1] + 0.001, at[2]], 0, {scale: [1, 0.5, 1]})
    }
    // 辣油罐：粗陶罐 + 红油面 + 小勺
    m.lathe(
      [
        [0, 0],
        [chili.r - 0.006, 0],
        [chili.r, 0.03],
        [chili.r - 0.004, 0.085],
        [chili.r - 0.012, 0.095],
      ],
      0x6b3a22,
      [chili.x, 0, chili.z],
      12,
    )
    m.cyl(chili.r + 0.002, chili.r + 0.002, 0.008, 0x3a2216, [chili.x, 0.088, chili.z], 14)
    m.disc(chili.r - 0.013, 0xc4200a, [chili.x, 0.09, chili.z], 14, {glow: [0.05, 0.16]})
    // 油底沉着的辣椒碎和白芝麻：一眼看得出是油泼辣子
    for (let i = 0; i < (lite ? 10 : 22); i++) {
      const a = hash01(i * 4.3) * Math.PI * 2,
        rr = Math.sqrt(hash01(i * 6.1)) * (chili.r - 0.018)
      const at: Vec3 = [chili.x + Math.cos(a) * rr, 0.0905, chili.z + Math.sin(a) * rr]
      if (i % 4 === 0) m.ball(0.0022, 0xf2e6c4, at, 0, {scale: [1.4, 0.4, 0.9], rot: [0, a, 0]})
      else m.box(0.006, 0.0015, 0.004, i % 3 ? 0x6e0c04 : 0x9a1a08, at, {rot: [0, a * 3, 0]})
    }
    // 扫码牌（不带任何品牌）：白底黑方块，立在汤桶和料柜之间
    qrPlate(m, [-0.69, 0, 0.07], 0.35)
    gBack.add(mesh(m.build(), mat, 'back'), mesh(ms.build(), matSteel, 'back-steel'))
  }

  // ── 两只漏勺（会被工作台抬起） ──
  const baskets: THREE.Object3D[] = []
  const basketRest: THREE.Vector3[] = []
  {
    const geo = basketGeometry()
    for (const p of LSF.baskets) {
      const b = new THREE.Mesh(geo, matSteel)
      b.name = 'lsf-basket'
      const rest = new THREE.Vector3(p.x, LSF.boil.stove + LSF.boil.h - 0.1, p.z)
      b.position.copy(rest)
      gBack.add(b)
      baskets.push(b)
      basketRest.push(rest)
    }
    geos.push(geo)
  }

  // ── 汤勺、辣油勺（工作台舀汤、淋辣油时拿起来） ──
  const ladleGeo = ladleGeometry()
  const ladle = new THREE.Mesh(ladleGeo, matSteel)
  ladle.name = 'lsf-ladle'
  const ladleRest = new THREE.Vector3(LSF.soup.x + 0.04, LSF.soup.stove + LSF.soup.h - 0.1, LSF.soup.z + 0.04)
  ladle.position.copy(ladleRest)
  gBack.add(ladle)
  const spoonGeo = chiliSpoonGeometry()
  const chiliSpoon = new THREE.Mesh(spoonGeo, matSteel)
  chiliSpoon.name = 'lsf-chili-spoon'
  const chiliSpoonRest = new THREE.Vector3(LSF.chili.x + 0.008, 0.062, LSF.chili.z + 0.004)
  chiliSpoon.position.copy(chiliSpoonRest)
  gBack.add(chiliSpoon)
  geos.push(ladleGeo, spoonGeo)

  // ── 玻璃料柜：六个斗盆 ──
  const gFront = group(rig.counter, 'front')
  {
    const m = new Mesher()
    const ms = new Mesher()
    const z = LSF.trayZ
    m.boxOn(1.42, 0.02, LSF.trayD + 0.04, 0xe2e0d8, [0, 0, z])
    TOPPINGS.forEach((id, i) => {
      const x = LSF.trayX[i]
      trayWithFood(ms, m, id, [x, 0.02, z], i, lite)
    })
    const gx = 0.705,
      fz = LSF.glassZ,
      top = LSF.glassH,
      bz = LSF.trayZ - LSF.trayD / 2 - 0.02
    for (const sx of [-1, 1]) {
      ms.rod([sx * gx, 0, fz], [sx * gx, top, fz], 0.006, STEEL)
      ms.rod([sx * gx, top, fz], [sx * gx, top + 0.05, bz], 0.006, STEEL)
      ms.rod([sx * gx, 0, bz], [sx * gx, top + 0.05, bz], 0.006, STEEL)
    }
    ms.rod([-gx, top, fz], [gx, top, fz], 0.006, STEEL)
    ms.rod([-gx, top + 0.05, bz], [gx, top + 0.05, bz], 0.006, STEEL)
    ms.rod([-gx, 0.012, fz], [gx, 0.012, fz], 0.006, STEEL)
    gFront.add(mesh(m.build(), mat, 'front'), mesh(ms.build(), matSteel, 'front-steel'))
    // 玻璃：前板竖、顶板斜，加一道高光条让人看得出是玻璃
    const gm = new Mesher()
    gm.add(new THREE.PlaneGeometry(gx * 2, top), 0xd9eef0, [0, top / 2, fz], {flat: true})
    const slant = Math.hypot(fz - bz, 0.05)
    gm.add(new THREE.PlaneGeometry(gx * 2, slant), 0xd9eef0, [0, top + 0.025, (fz + bz) / 2], {
      rot: [-Math.PI / 2 + Math.atan2(0.05, fz - bz), 0, 0],
      flat: true,
    })
    gm.add(new THREE.PlaneGeometry(gx * 2, 0.012), 0xffffff, [0, top * 0.78, fz + 0.001], {
      flat: true,
      glow: [0.25, 0.25],
    })
    const g = mesh(gm.build(), glass, 'glass')
    g.renderOrder = 3
    gFront.add(g)
  }

  // ── 碗摞、粉筐 ──
  const gSide = group(rig.counter, 'side')
  {
    const m = new Mesher()
    const {bowlStack: bs, noodles: nd} = LSF
    for (let i = 0; i < 5; i++) bowlShell(m, [bs.x, i * 0.016, bs.z])
    // 粉筐：竹编圆箩，里面一团团盘好的白米粉（圆粉条盘成窝），筐沿搭出几根
    m.lathe(
      [
        [0, 0],
        [0.068, 0],
        [0.086, 0.062],
        [0.09, 0.07],
        [0.084, 0.071],
        [0.064, 0.01],
        [0, 0.01],
      ],
      BAMBOO,
      [nd.x, 0, nd.z],
      18,
    )
    for (let i = 1; i <= 3; i++)
      m.add(new THREE.TorusGeometry(0.068 + i * 0.0055, 0.0022, 3, 18).rotateX(Math.PI / 2), 0x8a6a30, [
        nd.x,
        i * 0.017,
        nd.z,
      ])
    m.add(new THREE.TorusGeometry(0.088, 0.005, 4, 20).rotateX(Math.PI / 2), 0x9a7638, [nd.x, 0.07, nd.z])
    const nests = lite ? 4 : 7
    for (let i = 0; i < nests; i++) {
      const a = (i / nests) * Math.PI * 2 + 0.4,
        rr = i === 0 ? 0 : 0.042
      const at: Vec3 = [
        nd.x + Math.cos(a) * rr,
        0.05 + (i === 0 ? 0.022 : hash01(i * 3.3) * 0.01),
        nd.z + Math.sin(a) * rr,
      ]
      const tilt: Vec3 = [Math.PI / 2 + (hash01(i * 5.1) - 0.5) * 0.4, 0, (hash01(i * 7.3) - 0.5) * 0.4]
      m.add(new THREE.TorusGeometry(0.026, 0.0075, 5, 14), 0xf4efe2, at, {rot: tilt})
      m.add(new THREE.TorusGeometry(0.014, 0.006, 4, 10), 0xebe4d2, [at[0], at[1] + 0.003, at[2]], {rot: tilt})
    }
    for (let i = 0; i < (lite ? 2 : 4); i++) {
      const a = 0.8 + i * 0.5
      m.rod(
        [nd.x + Math.cos(a) * 0.06, 0.075, nd.z + Math.sin(a) * 0.06],
        [nd.x + Math.cos(a) * 0.1, 0.03, nd.z + Math.sin(a) * 0.1],
        0.0028,
        0xf4efe2,
        4,
      )
    }
    gSide.add(mesh(m.build(), mat, 'side'))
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
    // 一根暖白灯管照台面，前沿一串灯泡照桌凳
    m.rod([-0.55, -0.04, -0.15], [0.55, -0.04, -0.15], 0.017, 0xfff4e2, 8, {glow: [0.5, 2.8], flat: true})
    for (const x of [-0.5, 0, 0.5]) m.box(0.03, 0.04, 0.03, 0x2b2b2b, [x, -0.02, -0.15])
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
    anchor(gCanopy, [0, -0.1, -0.15])
    anchor(gCanopy, [0, -0.2, 0.96])
    anchor(rig.counter, [-0.3, 0.45, -0.05])
    gCanopy.add(mesh(m.build(), mat, 'canopy'))
  }
  const lampSpec: [number, number, number][] = [
    [0xfff0d6, 3.0, 3.4],
    [0xffb46a, 2.6, 4.8],
    [0xff9a50, 0.8, 1.4],
  ]

  // ── 顾客侧地面：两张桌、凳、垃圾桶 ──
  const gTable1 = group(rig.ground, 'table1')
  const gTable2 = group(rig.ground, 'table2')
  const gGround = group(rig.ground, 'ground')
  {
    const mk = (g: THREE.Group, x: number, z: number, yaw: number, seed: number) => {
      const m = new Mesher()
      foldTable(m, [0, 0, 0], 0)
      stool(m, [-0.58, 0, 0.05], STOOL_COLORS[seed % 4], 0.2)
      stool(m, [0.6, 0, -0.04], STOOL_COLORS[(seed + 1) % 4], -0.15)
      stool(m, [0.05, 0, 0.55], STOOL_COLORS[(seed + 2) % 4], 0.5)
      m.cyl(0.05, 0.05, 0.1, 0xf4c6cf, [0.22, 0.72, -0.12], 10)
      m.cyl(0.035, 0.03, 0.12, 0x2f8a4a, [-0.25, 0.72, 0.15], 8)
      for (let i = 0; i < 5; i++)
        m.rod([-0.25 + (i - 2) * 0.008, 0.76, 0.15], [-0.25 + (i - 2) * 0.012, 0.92, 0.14], 0.003, 0xd8c08a, 3)
      // 一碗吃了一半的放桌上，热闹
      const bowl = buildBowlGeometry(
        {noodles: 1, soup: 0.6, toppings: {suansun: 1, huasheng: 1, qingcai: 1}, chili: 2},
        seed + 7,
        true,
      )
      m.add(bowl, 0, [0.05, 0.72, 0], {keepColor: true})
      const me = mesh(m.build(), mat, 'table')
      g.add(me)
      g.position.set(x, 0, z)
      g.rotation.y = yaw
    }
    mk(gTable1, -0.75, 0.35, 0.12, 0)
    mk(gTable2, 0.95, 0.55, -0.2, 1)
    const m = new Mesher()
    trashBin(m, [1.95, 0, -0.55])
    gGround.add(mesh(m.build(), mat, 'ground'))
  }

  // ── 后斗：小气罐、水桶、纸箱 ──
  const gBed = group(rig.bed, 'bed')
  {
    const m = new Mesher()
    const tank = new Mesher()
    gasTank(tank, [0, 0, 0])
    m.add(tank.build(), 0, [-0.45, 0, -0.1], {scale: [0.62, 0.6, 0.62], keepColor: true})
    m.cyl(0.13, 0.11, 0.28, 0xf1f1ec, [0.05, 0, 0.05], 12)
    m.disc(0.12, 0x9fb7c0, [0.05, 0.25, 0.05], 12)
    m.boxOn(0.36, 0.26, 0.3, 0xb48a58, [0.48, 0, -0.08])
    m.boxOn(0.37, 0.01, 0.31, darken(0xb48a58, 0.86), [0.48, 0.26, -0.08])
    gBed.add(mesh(m.build(), mat, 'bed'))
  }

  // ── 地面光斑、白汽、味 ──
  const pool = createGlowPool(lamps, 3.3, 0xffb066)
  pool.position.set(0, 0.03, -0.45)
  rig.ground.add(pool)
  owned.push(pool)
  const steam = new Puffs(lite ? 26 : 52, 'soft', {seed: 11, name: 'lsf-steam'})
  const smell = new Puffs(lite ? 18 : 40, 'wisp', {seed: 23, name: 'lsf-smell'})
  rig.counter.add(steam.mesh, smell.mesh)
  owned.push(steam.mesh, smell.mesh)

  const groups: [THREE.Object3D, number, number][] = [
    [gBed, 0.5, 0.6],
    [gBack, 0.52, 0.64],
    [gFront, 0.57, 0.7],
    [gSide, 0.62, 0.74],
    [gTable1, 0.64, 0.8],
    [gTable2, 0.7, 0.84],
    [gGround, 0.72, 0.84],
    [gCanopy, 0.26, 0.42],
  ]
  for (const [g] of groups) g.visible = false

  const wind = new THREE.Vector3()
  const steamCol = new THREE.Color()
  const smellCol = new THREE.Color()
  const tmpV = new THREE.Vector3()
  let unfold = 0
  let time = 0
  let accSteam = 0
  let accSmell = 0
  let k = 0

  const booth: LuosifenBooth = {
    lamps,
    baskets,
    basketRest,
    ladle,
    ladleRest,
    chiliSpoon,
    chiliSpoonRest,
    counter: rig.counter,
    material: mat,
    smellBoost: 1,
    get unfold() {
      return unfold
    },
    burst(kind, x, y, z, n) {
      for (let i = 0; i < n; i++) {
        k++
        if (kind === 'steam')
          steam.spawn({
            pos: {x: x + (hash01(k * 1.3) - 0.5) * 0.08, y, z: z + (hash01(k * 2.1) - 0.5) * 0.08},
            vel: {
              x: (hash01(k * 3.7) - 0.5) * 0.15,
              y: 0.45 + hash01(k * 4.9) * 0.3,
              z: (hash01(k * 5.3) - 0.5) * 0.15,
            },
            life: 1.2 + hash01(k * 6.1) * 0.8,
            size0: 0.06,
            size1: 0.4,
            color: steamCol,
            alpha: 0.38,
            drag: 0.6,
            buoy: 0.15,
            windy: 0.6,
            spin: 0.8,
          })
        else {
          const a = hash01(k * 5.1) * Math.PI * 2
          smell.spawn({
            pos: {x, y, z},
            vel: {x: Math.cos(a) * 0.3, y: 0.12 + hash01(k * 6.3) * 0.1, z: Math.abs(Math.sin(a)) * 0.4 + 0.1},
            life: 6 + hash01(k * 7.7) * 3,
            size0: 0.25,
            size1: 1.9,
            color: smellCol,
            alpha: 0.17,
            drag: 0.25,
            buoy: 0.015,
            windy: 1,
            spin: 0.35,
          })
        }
      }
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
      steam.mesh.visible = smell.mesh.visible = t > 0.6
    },
    update(dt, night) {
      time += dt
      const on = lamps.uStallOn.value
      // 钨丝轻微抖
      lamps.uFlicker.value = 0.06 * (0.5 + 0.5 * Math.sin(time * 23.0) * Math.sin(time * 7.3))
      for (let i = 0; i < lampSpec.length; i++) {
        const [hex, power, radius] = lampSpec[i]
        lampAnchors[i].getWorldPosition(tmpV)
        lamps.uLampPos.value[i].set(tmpV.x, tmpV.y, tmpV.z, radius)
        // 白天灯光淡下去（仍有一点，摊子开着灯显得有人气）
        lamps.uLampCol.value[i].setHex(hex).multiplyScalar(power * (0.25 + 0.75 * night))
      }
      setGlowPoolStrength(pool, night)

      if (unfold > 0.6) {
        const live = smooth01(seg(unfold, 0.6, 0.9))
        accSteam += dt * (lite ? 5 : 10) * live
        while (accSteam >= 1) {
          accSteam -= 1
          const fromSoup = (k & 1) === 0
          const src = fromSoup ? LSF.soup : LSF.boil
          const top = src.stove + src.h
          k++
          steam.spawn({
            pos: {
              x: src.x + (hash01(k * 1.7) - 0.5) * src.r,
              y: top + 0.01,
              z: src.z + (hash01(k * 2.9) - 0.5) * src.r,
            },
            vel: {x: 0, y: 0.32 + hash01(k * 3.3) * 0.18, z: 0},
            life: 1.8 + hash01(k * 4.1) * 1.0,
            size0: 0.07,
            size1: 0.48,
            color: steamCol,
            alpha: 0.3,
            drag: 0.4,
            buoy: 0.12,
            windy: 0.7,
            spin: 0.6,
          })
        }
        accSmell += dt * (lite ? 1.4 : 2.6) * live * booth.smellBoost
        while (accSmell >= 1) {
          accSmell -= 1
          k++
          const a = hash01(k * 5.1) * Math.PI * 2
          smell.spawn({
            pos: {x: LSF.soup.x + 0.1, y: LSF.soup.stove + LSF.soup.h + 0.12, z: LSF.soup.z + 0.1},
            vel: {x: Math.cos(a) * 0.22, y: 0.1 + hash01(k * 6.3) * 0.08, z: Math.abs(Math.sin(a)) * 0.3 + 0.08},
            life: 6 + hash01(k * 7.7) * 2.5,
            size0: 0.22,
            size1: 1.6,
            color: smellCol,
            alpha: 0.15,
            drag: 0.25,
            buoy: 0.015,
            windy: 1,
            spin: 0.35,
          })
        }
      }
      booth.smellBoost += (1 - booth.smellBoost) * Math.min(1, dt * 0.5)
      // 夜里白汽被灯映成暖色；味是带黄的橄榄绿，夜里压暗一点免得发光
      steamCol.setRGB(0.95, 0.95, 0.93).lerp(tmpCol.setRGB(1.0, 0.82, 0.6), night * on * 0.8)
      smellCol.setRGB(0.72, 0.68, 0.24).multiplyScalar(1 - night * 0.35)
      localWind(rig.counter, wind)
      steam.update(dt, wind, time)
      smell.update(dt, wind, time)
    },
    dispose() {
      for (const o of owned) o.removeFromParent()
      for (const g of geos) g.dispose()
      steam.dispose()
      smell.dispose()
      ;(pool.material as THREE.Material).dispose()
      pool.geometry.dispose()
      mat.dispose()
      matSteel.dispose()
      glass.dispose()
    },
  }
  booth.setUnfold(0)
  return booth
}

const tmpCol = new THREE.Color()

// ───────────────────────── 零件 ─────────────────────────

/** 厚壁锅：外壁、卷边、内壁一体（从上往里看是空心的）。 */
function potShell(m: Mesher, at: Vec3, r: number, h: number, color: number): void {
  m.lathe(
    [
      [0, 0],
      [r - 0.012, 0],
      [r, 0.012],
      [r, h - 0.01],
      [r + 0.01, h],
      [r - 0.01, h + 0.004],
      [r - 0.012, h - 0.012],
      [r - 0.012, 0.02],
      [0, 0.02],
    ],
    color,
    at,
    18,
  )
  // 两只耳
  for (const s of [-1, 1])
    m.box(0.035, 0.012, 0.03, darken(color, 0.8), [at[0] + s * (r + 0.015), at[1] + h - 0.04, at[2]])
}

function basketGeometry(): THREE.BufferGeometry {
  const m = new Mesher()
  // 钢丝网兜：开口圆筒 + 横向几道箍，看得出是网
  m.cyl(0.062, 0.05, 0.1, STEEL_DARK, [0, 0, 0], 10, {open: true})
  for (let i = 1; i <= 3; i++)
    m.cyl(0.05 + i * 0.004, 0.05 + i * 0.004, 0.004, STEEL, [0, i * 0.025, 0], 10, {open: true})
  m.cyl(0.066, 0.066, 0.006, STEEL, [0, 0.098, 0], 12, {open: true})
  m.disc(0.05, STEEL_DARK, [0, 0.002, 0], 10)
  // 竹柄朝摊主
  m.rod([0, 0.1, -0.06], [0, 0.24, -0.33], 0.009, BAMBOO, 6)
  m.rod([0, 0.235, -0.32], [0, 0.25, -0.35], 0.011, 0x8a5a2a, 6)
  return m.build()
}

function ladleGeometry(): THREE.BufferGeometry {
  const m = new Mesher()
  m.lathe(
    [
      [0, 0],
      [0.038, 0.004],
      [0.044, 0.028],
    ],
    STEEL,
    [0, 0, 0],
    10,
  )
  m.rod([0.03, 0.022, -0.012], [0.075, 0.3, -0.14], 0.007, STEEL, 6)
  return m.build()
}

function chiliSpoonGeometry(): THREE.BufferGeometry {
  const m = new Mesher()
  m.lathe(
    [
      [0, 0],
      [0.014, 0.002],
      [0.017, 0.012],
    ],
    STEEL,
    [0, 0, 0],
    8,
  )
  m.rod([0.01, 0.01, -0.002], [0.044, 0.11, -0.042], 0.0035, STEEL, 5)
  return m.build()
}

function trayWithFood(ms: Mesher, m: Mesher, id: ToppingId, at: Vec3, idx: number, lite: boolean): void {
  const [x, y, z] = at
  const w = LSF.trayW,
    d = LSF.trayD
  ms.boxOn(w, 0.006, d, STEEL, [x, y, z])
  for (const [sx, sz, bw, bd] of [
    [0, d / 2, w, 0.006],
    [0, -d / 2, w, 0.006],
    [w / 2, 0, 0.006, d],
    [-w / 2, 0, 0.006, d],
  ] as const)
    ms.boxOn(bw, 0.055, bd, STEEL, [x + sx, y, z + sz])
  // 料堆：一个压扁的底堆 + 表面散块
  m.ball(0.075, darken(TOPPING_COLOR[id], 0.62), [x, y + 0.018, z], 1, {scale: [1.15, 0.3, 1.25]})
  const n = lite ? 16 : 34
  for (let i = 0; i < n; i++) {
    const a = hash01(idx * 97 + i * 1.3) * Math.PI * 2
    const rr = Math.sqrt(hash01(idx * 61 + i * 2.1)) * 0.07
    const px = x + Math.cos(a) * rr * 1.05,
      pz = z + Math.sin(a) * rr * 1.15
    const py = y + 0.04 - (rr / 0.07) * 0.014 + (i / n) * 0.008
    pieceOf(m, id, [px, py, pz], hash01(idx * 13 + i) * Math.PI, hash01(idx * 17 + i * 3), 1.35)
  }
}

/** 收款码立牌：白底 9×9 黑块（只是图案，不带任何品牌）。 */
function qrPlate(m: Mesher, at: Vec3, tilt: number): void {
  const [x, y, z] = at
  const rot: Vec3 = [-tilt, Math.PI * 0.12, 0]
  const plate = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y + 0.08, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(1, 1, 1),
  )
  const part = (geo: THREE.BufferGeometry, color: number, lx: number, ly: number, lz: number) => {
    const mm = new THREE.Matrix4().makeTranslation(lx, ly, lz).premultiply(plate)
    m.add(geo, color, [0, 0, 0], {matrix: mm, flat: true})
  }
  part(new THREE.BoxGeometry(0.11, 0.15, 0.006), 0xf6f4ee, 0, 0, 0)
  part(new THREE.BoxGeometry(0.11, 0.025, 0.007), 0x2f8a4a, 0, 0.062, 0)
  const cell = 0.0085
  for (let i = 0; i < 9; i++)
    for (let j = 0; j < 9; j++) {
      const finder = (i < 3 && j < 3) || (i > 5 && j < 3) || (i < 3 && j > 5)
      if (!finder && hash01(i * 17 + j * 31) < 0.5) continue
      part(new THREE.BoxGeometry(cell, cell, 0.002), 0x161616, (i - 4) * cell, (j - 4) * cell - 0.012, 0.004)
    }
}
