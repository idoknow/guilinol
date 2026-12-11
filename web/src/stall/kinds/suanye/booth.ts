/**
 * 酸嘢摊道具（docs/stall.md「酸嘢摊」）：玻璃柜里两排鱼缸坛泡着红辣椒水、冷白灯条、柜外鲜果摆盘、
 * 车尾两筐菠萝；摊主一侧是砧板、摇盒、三瓶粉、电子秤和袋子。
 *
 * 静态部分合成少数几件（车辆分层材质一件、玻璃一件、泡水一件、坛里果块一件实例）；
 * 本机工作台要动的东西（刀、摇盒、盒盖、粉瓶、秤显示、袋子、果块池、粉尘）单独成件，联机别人的摊不建。
 * 不加场景灯：夜里灯条、泡水、台面光斑靠自发光和叠加混合，不让全城材质重编译。
 */
import * as T from 'three'
import {vehicleMaterial} from '../../../look/vehicle-material'
import {STALL_UNFOLD, type StallBuildOpts, type StallProps, type StallRig} from '../../contract'
import {kit, M, mergeAll, uvQuad} from '../../geo'
import {BAG_Y, SY} from './layout'
import {FRUITS, SEASONS} from './sim'

/** 果块池容量（板上 + 盒里 + 袋里 + 飞着的）。 */
export const PIECE_CAP = 72
const DUST_CAP = 56
const FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif'

const C = {
  lidRed: 0xd8321e,
  lidWhite: 0xf1f1ec,
  wood: 0xc99a63,
  woodDark: 0x9c7142,
  steel: 0xb9c0c6,
  steelDark: 0x7e868d,
  white: 0xeef0ef,
  dark: 0x26292d,
  blueCrate: 0x2f6fb8,
  pineSkin: 0xb98a2c,
  pineLeaf: 0x3f7a2c,
  mango: 0x8cbc3c,
  papaya: 0xf08a3a,
  seed: 0x231c18,
  cucumber: 0x3f8f2e,
  plum: 0x8e2340,
  pineFlesh: 0xf7d24a,
  bamboo: 0xd8b878,
  green: 0x3f9a52,
} as const

/** 前排四只矮坛：泡水颜色、果块颜色、果块形状（细长的是豆角）。 */
const DECO = [
  {water: 0xf08aa0, chunk: 0xf7d4dc, long: false},
  {water: 0xbdb454, chunk: 0x6f9a2e, long: true},
  {water: 0xe6dbc0, chunk: 0xf1e9d3, long: false},
  {water: 0xe9a63a, chunk: 0xf3cb47, long: false},
]
const CHILI_WATER = 0xd8361e
/** 秤的显示屏：外壳立在秤前沿、朝摊主往上斜。 */
const DISP = {y: 0.052, z: SY.scale.z - SY.scale.d / 2 - 0.026, tilt: 0.6, w: 0.2, h: 0.08, t: 0.03}

export interface SuanyeBooth extends StallProps {
  /** 本机工作台用的件；remote 时为 null。 */
  readonly work: BoothWork | null
}

export interface BoothWork {
  counter: T.Object3D
  /** 可点的隐形碰撞盒，`userData.zone` 是区域名。 */
  hits: T.Object3D[]
  pieces: T.InstancedMesh
  knife: T.Group
  box: T.Group
  lid: T.Group
  bottles: T.Group[]
  bag: T.Group
  bagOpen: T.Mesh
  bagTied: T.Mesh
  picks: T.Mesh
  /** 秤显示：克数、目标、是否刚好。 */
  setScale(grams: number, target: number, exact: boolean): void
  /** 撒一撮粉 / 溅几滴水（counter 局部坐标）。 */
  dust(x: number, y: number, z: number, color: number, n: number): void
}

/** 坛子轮廓：平底、直身、圆肩、短颈。 */
function jarProfile(r: number, h: number): T.Vector2[] {
  return [
    [0.001, 0],
    [r * 0.9, 0],
    [r, h * 0.05],
    [r, h * 0.76],
    [r * 0.9, h * 0.88],
    [r * 0.8, h * 0.92],
    [r * 0.8, h],
  ].map(([x, y]) => new T.Vector2(x, y))
}

function vertexTint(g: T.BufferGeometry, hex: number) {
  const c = new T.Color(hex)
  const n = g.attributes.position.count
  const a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3)
  g.setAttribute('color', new T.BufferAttribute(a, 3))
  return g
}

/** 一张小画布贴图。 */
function canvasTex(w: number, h: number) {
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d') as CanvasRenderingContext2D
  const tex = new T.CanvasTexture(cv)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return {cv, ctx, tex}
}

/** 坛子名牌 + 粉瓶标签的图集（512×128）：上排五个果名红签，下排三个粉名。 */
function labelAtlas() {
  const a = canvasTex(512, 128)
  const {ctx} = a
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  FRUITS.forEach((f, i) => {
    const x = i * 100 + 4
    ctx.fillStyle = '#d8261c'
    roundRect(ctx, x, 6, 92, 52, 10)
    ctx.fill()
    ctx.fillStyle = '#fff8e6'
    ctx.font = `900 36px ${FONT}`
    ctx.fillText(f.name, x + 46, 33)
  })
  SEASONS.forEach((s, i) => {
    const x = i * 120 + 8
    ctx.fillStyle = '#fbf6ea'
    ctx.fillRect(x, 68, 112, 52)
    ctx.fillStyle = i === 2 ? '#3a3a3a' : '#b0241a'
    ctx.font = `900 30px ${FONT}`
    ctx.fillText(s.name.replace('粉', ''), x + 56, 95)
  })
  a.tex.needsUpdate = true
  return a
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** 台面冷光斑（径向渐变 alpha）。 */
function glowTex() {
  const a = canvasTex(64, 64)
  const g = a.ctx.createRadialGradient(32, 32, 2, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.6, 'rgba(255,255,255,0.35)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  a.ctx.fillStyle = g
  a.ctx.fillRect(0, 0, 64, 64)
  a.tex.needsUpdate = true
  return a
}

export function buildSuanyeBooth(rig: StallRig, opts: StallBuildOpts): SuanyeBooth {
  const mat = vehicleMaterial()
  const owned: {dispose(): void}[] = []
  const own = <O extends {dispose(): void}>(o: O) => {
    owned.push(o)
    return o
  }
  const root = new T.Group()
  root.name = 'suanye-booth'
  rig.counter.add(root)
  const seg = opts.lite ? 9 : 14
  // 坛里果块、摆盘的摆放抖动
  const jitter = () => Math.random() - 0.5 // rng:visual

  // ── 车辆材质的静态件：坛盖、砧板、秤身、袋摞、竹签筒、收款码、柜外鲜果、车尾菠萝筐 ──
  const k = kit()
  const {jars, deco} = SY
  jars.xs.forEach(x => {
    k.cyl(jars.r * 0.84, jars.r * 0.84, 0.03, x, jars.h + 0.012, jars.z, C.lidRed, M.PAINT, seg)
    k.cyl(0.018, 0.022, 0.02, x, jars.h + 0.035, jars.z, C.lidRed, M.PAINT, 8)
  })
  deco.xs.forEach(x => {
    k.cyl(deco.r * 0.84, deco.r * 0.84, 0.024, x, deco.h + 0.01, deco.z, C.lidWhite, M.PLAIN, seg)
  })
  {
    const b = SY.board
    k.box(b.w, b.t, b.d, b.x, b.t / 2, b.z, C.wood, M.PLAIN)
    k.box(b.w, 0.006, 0.012, b.x, b.t, b.z + b.d / 2 - 0.006, C.woodDark, M.PLAIN)
    // 夹子：两片不锈钢斜靠在砧板外侧
    for (const s of [-1, 1])
      k.boxY(0.012, 0.006, 0.2, b.x + b.w / 2 + 0.03 + s * 0.008, 0.008, b.z, -0.06, C.steel, M.METAL)
  }
  {
    const s = SY.scale
    k.box(s.w, s.h - 0.01, s.d, s.x, (s.h - 0.01) / 2, s.z, C.white, M.PLAIN)
    k.box(s.w - 0.02, 0.008, s.d - 0.02, s.x, s.h - 0.004, s.z, C.steel, M.METAL)
    // 显示屏外壳：朝摊主往上斜
    k.add(new T.BoxGeometry(DISP.w, DISP.h, DISP.t).rotateX(DISP.tilt), C.dark, M.TRIM, s.x, DISP.y, DISP.z)
  }
  k.box(0.13, 0.03, 0.17, SY.bags.x, 0.015, SY.bags.z, 0xf4f5f3, M.PLAIN)
  k.box(0.13, 0.004, 0.17, SY.bags.x, 0.032, SY.bags.z, 0xd8261c, M.PLAIN)
  k.cyl(0.032, 0.028, 0.08, SY.picks.x, 0.04, SY.picks.z, C.green, M.PLAIN, 10)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    const x = SY.picks.x + Math.cos(a) * 0.016
    const z = SY.picks.z + Math.sin(a) * 0.016
    k.tube(
      0.0025,
      [x, 0.04, z],
      [x + Math.cos(a) * 0.02, 0.17 + jitter() * 0.02, z + Math.sin(a) * 0.02],
      C.bamboo,
      M.PLAIN,
      4,
    )
  }
  // 收款码立牌：白底黑格（不印任何平台的标）
  k.boxY(0.1, 0.13, 0.012, SY.pay.x, 0.075, SY.pay.z, -0.25, C.white, M.PLAIN)
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 5; j++)
      if ((i * 7 + j * 3 + i * j) % 3 !== 0 || (i % 4 === 0 && j % 4 === 0))
        k.boxY(
          0.012,
          0.012,
          0.004,
          SY.pay.x - 0.024 + i * 0.012 + j * 0.003,
          0.06 + j * 0.012,
          SY.pay.z - 0.0075 + i * 0.003,
          -0.25,
          C.dark,
          M.PLAIN,
        )

  // 柜外鲜果摆盘（搁板上）：两只整菠萝、一盘青芒、半边木瓜、一盘菠萝签、一碟李子
  {
    const y = SY.shelf.y
    const z = SY.shelf.z
    const plate = (x: number, w: number) => {
      k.box(w, 0.012, 0.2, x, y + 0.006, z, C.steel, M.METAL)
    }
    const pineapple = (x: number, zz: number, s: number) => {
      k.add(new T.SphereGeometry(0.06 * s, 8, 6).scale(1, 1.5, 1), C.pineSkin, M.PLAIN, x, y + 0.09 * s, zz)
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2
        const g = new T.ConeGeometry(0.014 * s, 0.09 * s, 4).rotateZ(0.35).rotateY(a)
        k.add(g, C.pineLeaf, M.PLAIN, x + Math.cos(a) * 0.01, y + 0.2 * s, zz + Math.sin(a) * 0.01)
      }
    }
    plate(-0.5, 0.36)
    pineapple(-0.6, z, 1)
    pineapple(-0.42, z + 0.02, 0.9)
    plate(-0.1, 0.3)
    for (let i = 0; i < 4; i++)
      k.add(
        new T.SphereGeometry(0.045, 8, 6).scale(0.8, 0.7, 1.4).rotateY(0.4 + i * 0.5),
        C.mango,
        M.PLAIN,
        -0.18 + i * 0.055,
        y + 0.04,
        z + (i % 2 ? 0.04 : -0.03),
      )
    plate(0.25, 0.3)
    // 半边木瓜：橙色半球、切面朝上一圈籽
    k.add(
      new T.SphereGeometry(0.07, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1, 0.7, 1.6),
      C.papaya,
      M.PLAIN,
      0.17,
      y + 0.06,
      z,
    )
    k.add(new T.CylinderGeometry(0.068, 0.068, 0.004, 10).scale(1, 1, 1.6), 0xf6a04a, M.PLAIN, 0.17, y + 0.06, z)
    for (let i = 0; i < 7; i++)
      k.add(new T.SphereGeometry(0.008, 5, 3), C.seed, M.PLAIN, 0.17 + jitter() * 0.03, y + 0.063, z + jitter() * 0.1)
    // 菠萝签：一排黄条插竹签
    for (let i = 0; i < 6; i++) {
      const x = 0.27 + i * 0.026
      k.box(0.018, 0.07, 0.018, x, y + 0.05, z + jitter() * 0.03, C.pineFlesh, M.PLAIN)
      k.tube(0.002, [x, y + 0.08, z], [x, y + 0.13, z], C.bamboo, M.PLAIN, 4)
    }
    plate(0.6, 0.22)
    for (let i = 0; i < 9; i++)
      k.add(
        new T.SphereGeometry(0.022, 7, 5),
        C.plum,
        M.PLAIN,
        0.6 + jitter() * 0.14,
        y + 0.03 + (i > 5 ? 0.03 : 0),
        z + jitter() * 0.12,
      )
  }
  const staticMesh = new T.Mesh(own(k.merge()), mat)
  staticMesh.castShadow = true
  staticMesh.receiveShadow = true
  root.add(staticMesh)

  // 车尾两筐菠萝（挂在摊主一侧，靠车尾）
  const crates = new T.Group()
  crates.position.set(-0.98, 0, 0.25)
  crates.rotation.y = 0.2
  rig.vendor.add(crates)
  {
    const c = kit()
    const crate = (y: number) => {
      c.box(0.44, 0.26, 0.32, 0, y + 0.13, 0, C.blueCrate, M.PLAIN)
      c.box(0.46, 0.03, 0.34, 0, y + 0.25, 0, 0x255c9c, M.PLAIN)
    }
    crate(0)
    crate(0.27)
    for (let i = 0; i < 4; i++) {
      const x = -0.12 + (i % 2) * 0.2
      const z = i < 2 ? -0.07 : 0.07
      c.add(new T.SphereGeometry(0.06, 8, 6).scale(1, 1.4, 1), C.pineSkin, M.PLAIN, x, 0.58, z)
      for (let j = 0; j < 5; j++) {
        const a = (j / 5) * Math.PI * 2 + i
        c.add(new T.ConeGeometry(0.013, 0.08, 4).rotateZ(0.4).rotateY(a), C.pineLeaf, M.PLAIN, x, 0.7, z)
      }
    }
    const m = new T.Mesh(own(c.merge()), mat)
    m.castShadow = true
    crates.add(m)
  }

  // ── 玻璃坛 ──
  const glassMat = own(
    new T.MeshStandardMaterial({
      color: 0xe6f3ff,
      roughness: 0.06,
      metalness: 0,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: T.DoubleSide,
      emissive: new T.Color(0x9fc8e8),
      emissiveIntensity: 0,
    }),
  )
  const glassParts: T.BufferGeometry[] = []
  jars.xs.forEach(x => {
    glassParts.push(new T.LatheGeometry(jarProfile(jars.r, jars.h), seg).translate(x, 0, jars.z))
  })
  deco.xs.forEach(x => {
    glassParts.push(new T.LatheGeometry(jarProfile(deco.r, deco.h), seg).translate(x, 0, deco.z))
  })
  const glass = new T.Mesh(own(mergeAll(glassParts)), glassMat)
  glass.renderOrder = 3
  root.add(glass)

  // ── 泡水（红辣椒水；前排四色） ──
  const waterMat = own(
    new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.18,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      emissive: new T.Color(0xff4a2a),
      emissiveIntensity: 0,
    }),
  )
  const waterParts: T.BufferGeometry[] = []
  jars.xs.forEach(x => {
    waterParts.push(
      vertexTint(
        new T.CylinderGeometry(jars.r * 0.93, jars.r * 0.88, jars.h * 0.7, seg).translate(
          x,
          0.01 + jars.h * 0.35,
          jars.z,
        ),
        CHILI_WATER,
      ),
    )
  })
  deco.xs.forEach((x, i) => {
    waterParts.push(
      vertexTint(
        new T.CylinderGeometry(deco.r * 0.92, deco.r * 0.86, deco.h * 0.68, seg).translate(
          x,
          0.01 + deco.h * 0.34,
          deco.z,
        ),
        DECO[i].water,
      ),
    )
  })
  const water = new T.Mesh(own(mergeAll(waterParts.map(g => g.toNonIndexed()))), waterMat)
  for (const g of waterParts) g.dispose()
  water.renderOrder = 2
  root.add(water)

  // ── 坛里的果块（一件实例）；泡在红水里还能看出各自的颜色 ──
  const chunkGeo = own(new T.IcosahedronGeometry(1, 0))
  const chunkMat = own(new T.MeshStandardMaterial({roughness: 0.45, flatShading: true}))
  const perJar = opts.lite ? 8 : 12
  const perDeco = opts.lite ? 5 : 8
  const jarChunks = new T.InstancedMesh(chunkGeo, chunkMat, jars.xs.length * perJar + deco.xs.length * perDeco)
  {
    const m4 = new T.Matrix4()
    const q = new T.Quaternion()
    const e = new T.Euler()
    const col = new T.Color()
    let n = 0
    const put = (x: number, y: number, z: number, sx: number, sy: number, sz: number, hex: number) => {
      q.setFromEuler(e.set(jitter() * 3, jitter() * 3, jitter() * 3))
      m4.compose(new T.Vector3(x, y, z), q, new T.Vector3(sx, sy, sz))
      jarChunks.setMatrixAt(n, m4)
      jarChunks.setColorAt(n, col.setHex(hex))
      n++
    }
    jars.xs.forEach((x, j) => {
      for (let i = 0; i < perJar; i++) {
        const a = (i / perJar) * Math.PI * 2 * 2.3
        const r = jars.r * (0.25 + 0.45 * ((i * 37) % 10) * 0.1)
        put(
          x + Math.cos(a) * r,
          0.03 + (i / perJar) * jars.h * 0.6,
          jars.z + Math.sin(a) * r,
          0.024,
          0.016,
          0.02,
          i % 4 === 0 ? FRUITS[j].skin : FRUITS[j].flesh,
        )
      }
    })
    deco.xs.forEach((x, j) => {
      for (let i = 0; i < perDeco; i++) {
        const a = (i / perDeco) * Math.PI * 2 * 1.7
        const r = deco.r * 0.45
        const d = DECO[j]
        put(
          x + Math.cos(a) * r,
          0.025 + (i / perDeco) * deco.h * 0.55,
          deco.z + Math.sin(a) * r,
          d.long ? 0.006 : 0.018,
          d.long ? 0.04 : 0.012,
          d.long ? 0.006 : 0.016,
          d.chunk,
        )
      }
    })
    jarChunks.count = n
    jarChunks.instanceMatrix.needsUpdate = true
    if (jarChunks.instanceColor) jarChunks.instanceColor.needsUpdate = true
    jarChunks.computeBoundingSphere()
  }
  root.add(jarChunks)

  // ── 名牌：五只高坛朝摊主一面贴红签（远处顾客看不清也无妨） ──
  const atlas = labelAtlas()
  const labelMat = own(new T.MeshStandardMaterial({map: atlas.tex, roughness: 0.8, transparent: true, alphaTest: 0.1}))
  own(atlas.tex)
  const labelParts: T.BufferGeometry[] = []
  jars.xs.forEach((x, i) => {
    labelParts.push(
      uvQuad(0.1, 0.056, [i * 100 + 4, 6, 92, 52], 512)
        .rotateY(Math.PI)
        .translate(x, jars.h * 0.5, jars.z - jars.r - 0.003),
    )
  })

  // ── 冷白灯条 + 台面光斑 ──
  const ledMat = own(new T.MeshBasicMaterial({color: 0x000000, toneMapped: false}))
  const led = new T.Mesh(own(new T.BoxGeometry(1.36, 0.01, 0.016)), ledMat)
  led.position.set(0, SY.led.y, SY.led.z)
  root.add(led)
  const glow = glowTex()
  own(glow.tex)
  const poolMat = own(
    new T.MeshBasicMaterial({
      map: glow.tex,
      color: 0x000000,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    }),
  )
  const pool = new T.Mesh(own(new T.PlaneGeometry(1.6, 0.9).rotateX(-Math.PI / 2)), poolMat)
  pool.position.set(0, 0.003, 0.12)
  pool.renderOrder = 1
  root.add(pool)

  // ── 本机工作台的活动件 ──
  let work: BoothWork | null = null
  let dustTick: ((dt: number) => void) | null = null
  if (!opts.remote) {
    const hitMat = own(new T.MeshBasicMaterial({visible: false}))
    const hits: T.Object3D[] = []
    const hit = (zone: string, g: T.BufferGeometry, x: number, y: number, z: number, parent: T.Object3D = root) => {
      const m = new T.Mesh(own(g), hitMat)
      m.position.set(x, y, z)
      m.userData.zone = zone
      parent.add(m)
      hits.push(m)
      return m
    }
    jars.xs.forEach((x, i) => {
      hit(
        `jar:${i}`,
        new T.CylinderGeometry(jars.r * 1.15, jars.r * 1.15, jars.h + 0.06, 8),
        x,
        jars.h / 2 + 0.02,
        jars.z,
      )
    })
    hit('board', new T.BoxGeometry(SY.board.w + 0.04, 0.14, SY.board.d + 0.04), SY.board.x, 0.05, SY.board.z)

    // 刀：刀柄一端为转轴，切的时候刀尖往下拍
    const knife = new T.Group()
    {
      const c = kit()
      c.box(0.17, 0.004, 0.05, 0.1, 0, 0, 0xe3e8ec, M.METAL)
      c.box(0.17, 0.006, 0.006, 0.1, 0.002, -0.024, C.steelDark, M.METAL)
      c.add(new T.CylinderGeometry(0.011, 0.012, 0.09, 8).rotateZ(Math.PI / 2), C.dark, M.TRIM, -0.035, 0.004, -0.01)
      knife.add(new T.Mesh(own(c.merge()), mat))
    }
    knife.position.set(SY.board.x + 0.14, SY.board.t + 0.02, SY.board.z - 0.08)
    knife.rotation.y = Math.PI
    root.add(knife)

    // 摇盒：透明塑料碗 + 扣盖
    const plastic = own(
      new T.MeshStandardMaterial({
        color: 0xf2fbff,
        roughness: 0.15,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    const box = new T.Group()
    box.position.set(SY.box.x, 0, SY.box.z)
    root.add(box)
    {
      const b = SY.box
      const bowl = new T.Mesh(
        own(
          new T.LatheGeometry(
            [
              [0.001, 0],
              [b.r * 0.78, 0],
              [b.r * 0.86, b.h * 0.08],
              [b.r, b.h],
              [b.r * 1.04, b.h],
            ].map(([x, y]) => new T.Vector2(x, y)),
            seg,
          ),
        ),
        plastic,
      )
      bowl.renderOrder = 3
      box.add(bowl)
      hit('box', new T.CylinderGeometry(b.r * 1.3, b.r * 1.2, b.h + 0.08, 8), 0, b.h / 2 + 0.02, 0, box)
    }
    const lidMat = own(
      new T.MeshStandardMaterial({
        color: 0xbfe4ff,
        roughness: 0.2,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    const lid = new T.Group()
    root.add(lid)
    {
      const b = SY.box
      const dome = new T.Mesh(
        own(
          new T.LatheGeometry(
            [
              [b.r * 1.07, -0.012],
              [b.r * 1.07, 0],
              [b.r * 0.8, 0.022],
              [0.001, 0.03],
            ].map(([x, y]) => new T.Vector2(x, y)),
            seg,
          ),
        ),
        lidMat,
      )
      dome.renderOrder = 4
      lid.add(dome)
      hit('lid', new T.CylinderGeometry(b.r * 1.25, b.r * 1.25, 0.07, 8), 0, 0.01, 0, lid)
    }

    // 三瓶粉：瓶身是粉的颜色，白盖带孔，正面贴名签
    const bottles: T.Group[] = []
    SEASONS.forEach((s, i) => {
      const g = new T.Group()
      g.position.set(SY.bottles.xs[i], 0, SY.bottles.z)
      const c = kit()
      const {r, h} = SY.bottles
      c.cyl(r, r, h * 0.78, 0, h * 0.39, 0, s.color, M.PLAIN, 10)
      c.cyl(r * 0.86, r, h * 0.08, 0, h * 0.82, 0, 0xf6f6f2, M.TRIM, 10)
      c.cyl(r * 0.5, r * 0.86, h * 0.14, 0, h * 0.93, 0, 0xf6f6f2, M.TRIM, 10)
      g.add(new T.Mesh(own(c.merge()), mat))
      const label = new T.Mesh(own(uvQuad(0.052, 0.024, [i * 120 + 8, 68, 112, 52], 512).rotateY(Math.PI)), labelMat)
      label.position.set(0, h * 0.42, -r - 0.002)
      g.add(label)
      root.add(g)
      bottles.push(g)
      hit(`bottle:${i}`, new T.CylinderGeometry(r * 1.7, r * 1.7, h + 0.04, 8), 0, h / 2, 0, g)
    })

    // 秤显示：红色数码管，刚好时变绿
    const disp = canvasTex(256, 96)
    own(disp.tex)
    const dispMat = own(new T.MeshBasicMaterial({map: disp.tex, toneMapped: false}))
    const screen = new T.Mesh(own(new T.PlaneGeometry(DISP.w - 0.018, DISP.h - 0.014)), dispMat)
    const lift = DISP.t / 2 + 0.001
    screen.position.set(SY.scale.x, DISP.y + Math.sin(DISP.tilt) * lift, DISP.z - Math.cos(DISP.tilt) * lift)
    screen.rotation.set(-DISP.tilt, Math.PI, 0, 'YXZ')
    root.add(screen)
    let dispKey = ''
    const setScale = (grams: number, target: number, exact: boolean) => {
      const g = Math.max(0, Math.round(grams))
      const key = `${g}|${target}|${exact}`
      if (key === dispKey) return
      dispKey = key
      const {ctx, cv} = disp
      ctx.fillStyle = '#140c0b'
      ctx.fillRect(0, 0, cv.width, cv.height)
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'right'
      ctx.fillStyle = exact ? '#5dff7c' : '#ff4a32'
      ctx.font = `700 64px ui-monospace,"SF Mono",Menlo,Consolas,monospace`
      ctx.fillText(String(g).padStart(4, ' '), 196, 40)
      ctx.font = `800 26px ${FONT}`
      ctx.fillText('克', 240, 46)
      ctx.textAlign = 'left'
      ctx.fillStyle = 'rgba(255,214,190,0.8)'
      ctx.font = `700 20px ${FONT}`
      ctx.fillText(target > 0 ? `要 ${target} 克` : '—', 12, 82)
      disp.tex.needsUpdate = true
    }
    setScale(0, 0, false)

    // 袋子：打开的透明袋站在秤盘上；打包后换成扎口的，插两根竹签
    const bagMat = own(
      new T.MeshStandardMaterial({
        color: 0xf6f8f9,
        roughness: 0.32,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    const bag = new T.Group()
    bag.position.set(SY.scale.x, BAG_Y, SY.scale.z)
    root.add(bag)
    const bagOpen = new T.Mesh(
      own(
        new T.LatheGeometry(
          [
            [0.001, 0],
            [0.06, 0],
            [0.074, 0.03],
            [0.075, 0.12],
            [0.08, 0.15],
          ].map(([x, y]) => new T.Vector2(x, y)),
          seg,
        ).scale(1, 1, 0.75),
      ),
      bagMat,
    )
    bagOpen.renderOrder = 4
    const bagTied = new T.Mesh(
      own(
        new T.LatheGeometry(
          [
            [0.001, 0],
            [0.062, 0],
            [0.076, 0.035],
            [0.07, 0.09],
            [0.02, 0.13],
            [0.012, 0.15],
            [0.03, 0.185],
            [0.001, 0.19],
          ].map(([x, y]) => new T.Vector2(x, y)),
          seg,
        ).scale(1, 1, 0.75),
      ),
      bagMat,
    )
    bagTied.renderOrder = 4
    bagTied.visible = false
    const picks = new T.Mesh(
      own(
        (() => {
          const c = kit()
          c.tube(0.0025, [-0.01, 0.05, 0], [-0.02, 0.2, 0.01], C.bamboo, M.PLAIN, 4)
          c.tube(0.0025, [0.012, 0.05, 0.005], [0.03, 0.19, -0.01], C.bamboo, M.PLAIN, 4)
          return c.merge()
        })(),
      ),
      mat,
    )
    picks.visible = false
    bag.add(bagOpen, bagTied, picks)
    hit('bag', new T.CylinderGeometry(0.11, 0.11, 0.22, 8), 0, 0.09, 0, bag)

    // 果块池
    const pieces = new T.InstancedMesh(chunkGeo, chunkMat, PIECE_CAP)
    pieces.count = 0
    pieces.frustumCulled = false
    root.add(pieces)

    // 粉尘：撒粉时落一撮
    const dustPos = new Float32Array(DUST_CAP * 3)
    const dustCol = new Float32Array(DUST_CAP * 3)
    const dustVel = new Float32Array(DUST_CAP * 3)
    const dustLife = new Float32Array(DUST_CAP)
    const dustGeo = own(new T.BufferGeometry())
    dustGeo.setAttribute('position', new T.BufferAttribute(dustPos, 3))
    dustGeo.setAttribute('color', new T.BufferAttribute(dustCol, 3))
    const dustMat = own(
      new T.PointsMaterial({size: 0.007, vertexColors: true, sizeAttenuation: true, depthWrite: false}),
    )
    const dustPts = new T.Points(dustGeo, dustMat)
    dustPts.frustumCulled = false
    root.add(dustPts)
    let dustNext = 0
    const col = new T.Color()
    dustTick = (dt: number) => {
      let live = false
      for (let i = 0; i < DUST_CAP; i++) {
        if (dustLife[i] <= 0) continue
        live = true
        dustLife[i] -= dt
        dustVel[i * 3 + 1] -= 1.6 * dt
        for (let a = 0; a < 3; a++) dustPos[i * 3 + a] += dustVel[i * 3 + a] * dt
        if (dustPos[i * 3 + 1] < 0.01) dustPos[i * 3 + 1] = 0.01
        if (dustLife[i] <= 0) dustPos[i * 3 + 1] = -10
      }
      if (live) dustGeo.attributes.position.needsUpdate = true
    }
    for (let i = 0; i < DUST_CAP; i++) dustPos[i * 3 + 1] = -10
    const dust = (x: number, y: number, z: number, color: number, n: number) => {
      col.setHex(color)
      for (let j = 0; j < n; j++) {
        const i = dustNext
        dustNext = (dustNext + 1) % DUST_CAP
        dustPos.set([x + jitter() * 0.03, y, z + jitter() * 0.03], i * 3)
        dustVel.set([jitter() * 0.2, -0.05 - Math.random() * 0.2, jitter() * 0.2], i * 3) // rng:visual
        dustCol.set([col.r, col.g, col.b], i * 3)
        dustLife[i] = 0.35 + Math.random() * 0.35 // rng:visual
      }
      dustGeo.attributes.color.needsUpdate = true
      dustGeo.attributes.position.needsUpdate = true
    }

    work = {counter: rig.counter, hits, pieces, knife, box, lid, bottles, bag, bagOpen, bagTied, picks, setScale, dust}
  }
  const labels = new T.Mesh(own(mergeAll(labelParts)), labelMat)
  root.add(labels)

  // ── 展开：道具区间里从台面上冒出来；灯条在灯区间里亮 ──
  let shown = -1
  let on = 0
  const setUnfold = (t: number) => {
    const [a, b] = STALL_UNFOLD.props
    const p = Math.min(1, Math.max(0, (t - a) / (b - a)))
    const vis = p > 0
    if (vis !== root.visible) {
      root.visible = vis
      crates.visible = vis
    }
    if (p !== shown) {
      shown = p
      const s = 0.4 + 0.6 * (1 - (1 - p) ** 3)
      root.scale.set(1, s, 1)
      crates.position.y = (1 - p) * -0.4
    }
    const [la, lb] = STALL_UNFOLD.lights
    on = Math.min(1, Math.max(0, (t - la) / (lb - la)))
  }
  setUnfold(0)

  let clock = 0
  return {
    work,
    setUnfold,
    update(dt, night) {
      clock += dt
      const k = on * (0.55 + 0.45 * night)
      // 灯条：冷白，夜里略微呼吸
      const breath = 1 + 0.03 * Math.sin(clock * 2.1)
      ledMat.color.setRGB(0.82 * k * breath, 0.94 * k * breath, 1.0 * k * breath)
      poolMat.color.setRGB(0.32 * on * night, 0.4 * on * night, 0.46 * on * night)
      waterMat.emissiveIntensity = 0.32 * on * night
      glassMat.emissiveIntensity = 0.14 * on * night
      dustTick?.(dt)
    },
    dispose() {
      root.removeFromParent()
      crates.removeFromParent()
      jarChunks.dispose()
      work?.pieces.dispose()
      for (const o of owned) o.dispose()
    },
  }
}
