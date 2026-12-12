/**
 * 酸嘢摊道具（docs/stall.md「酸嘢摊」）：玻璃柜里五只高坛各泡一样果（泡水颜色、果块形状都不同，漂着辣椒圈）、
 * 矮坛、冷白灯条、柜外鲜果摆盘、车尾两筐菠萝；摊主一侧是砧板、摇盒（绿盖）、三碗粉带小勺、电子秤和袋子。
 *
 * 静态部分合成少数几件（车辆分层材质一件、玻璃一件、泡水一件、坛里果块按形状几件实例）；
 * 本机工作台要动的东西（刀、摇盒、盒盖、小勺、秤显示、袋子、果块池、粉尘）单独成件，联机别人的摊不建。
 * 不加场景灯：夜里灯条、泡水、台面光斑靠自发光和叠加混合，不让全城材质重编译。
 */
import * as T from 'three'
import {vehicleMaterial} from '../../../look/vehicle-material'
import {STALL_UNFOLD, type StallBuildOpts, type StallProps, type StallRig} from '../../contract'
import {kit, M, mergeAll, uvQuad} from '../../geo'
import {BAG_Y, FRUIT_SHAPE, PIECE_SHAPES, type PieceShape, SHAPE_HALF, SY, TUB_LIDS} from './layout'
import {addBagsAndPicks, addBoard, addCleaver, addFruit, addPayCard, addSeasonings, bowlAt} from './models'
import {FRUITS, SEASONS} from './sim'

/** 果块池容量（板上 + 盒里 + 袋里 + 飞着的）。 */
export const PIECE_CAP = 120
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
/** 五只高坛的泡水色（同 FRUITS 顺序）：一眼分得出哪坛是哪样。 */
export const JAR_WATER = [0xc9d34a, 0xf0b02c, 0xee7a2c, 0x9cd27c, 0x9a1f45]
/** 漂在泡水里的辣椒圈。 */
const CHILI_RING = 0xe0281a
/** 摇盒盒盖（酸嘢摊的青柠绿）。 */

/** 单位尺寸（边长 / 直径 2）的果块几何体，按 `SHAPE_HALF` 缩放。 */
function shapeGeo(shape: PieceShape): T.BufferGeometry {
  switch (shape) {
    case 'strip':
    case 'cube':
      return vertexTint(new T.BoxGeometry(2, 2, 2), 0xffffff)
    case 'wedge':
      return vertexTint(new T.CylinderGeometry(1, 1, 2, 3), 0xffffff)
    case 'disc': {
      // 黄瓜片：外圈一道深绿皮，两个切面是浅色果肉
      const g = vertexTint(new T.CylinderGeometry(1, 1, 2, 12), 0xffffff)
      const rim = (12 + 1) * 2
      const c = g.attributes.color as T.BufferAttribute
      for (let i = 0; i < rim; i++) c.setXYZ(i, 0.34, 0.58, 0.3)
      return g
    }
    case 'ball':
      return vertexTint(new T.IcosahedronGeometry(1, 1), 0xffffff)
  }
}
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
  /** 果块池，按 `PIECE_SHAPES` 顺序一种形状一件。 */
  pieces: T.InstancedMesh[]
  knife: T.Group
  /** 整果：`wholes[果][0..2]`（顺序同 FRUITS），夹到菜墩上、还没下刀时显示，第一刀后换成果块；菜墩最多排三只。 */
  wholes: T.Object3D[][]
  /** 三只摇盒（顺序同 `SY.tubs.xs`），碰撞区 `tub:i`。 */
  tubs: T.Group[]
  /** 三只盒盖，碰撞区 `lid:i`。 */
  lids: T.Group[]
  /** 正在用的那只盒子脚下的一圈青柠细环。 */
  ring: T.Object3D
  /** 三碗粉里的小勺（撒粉时飞到摇盒上方倒）。 */
  spoons: T.Group[]
  /** 五只高坛（标注挂在这上面）。 */
  jars: T.Object3D[]
  /** 三碗粉（标注用）。 */
  bowls: T.Object3D[]
  /** 秤（标注用）。 */
  scale: T.Object3D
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

/** 坛子名牌 + 粉碗名签的图集（512×256）：上排五张果名红纸（带键号），下排三张粉名白签。 */
const JAR_LABEL = (i: number) => [i * 102 + 2, 4, 98, 120] as const
const BOWL_LABEL = (i: number) => [i * 170 + 4, 140, 162, 72] as const
function labelAtlas() {
  const a = canvasTex(512, 256)
  const {ctx} = a
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  FRUITS.forEach((f, i) => {
    const [x, y, w, h] = JAR_LABEL(i)
    // 红纸：四角略圆、下沿撕口
    ctx.fillStyle = '#d42a1e'
    roundRect(ctx, x, y, w, h, 8)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,230,170,0.85)'
    ctx.lineWidth = 3
    roundRect(ctx, x + 6, y + 6, w - 12, h - 12, 5)
    ctx.stroke()
    ctx.fillStyle = '#fff6dc'
    ctx.font = `900 40px ${FONT}`
    ctx.fillText(f.name, x + w / 2, y + 48)
    ctx.fillStyle = '#ffd34a'
    ctx.font = `800 30px ui-monospace,"SF Mono",Menlo,Consolas,monospace`
    ctx.fillText(String(i + 1), x + w / 2, y + 92)
  })
  SEASONS.forEach((s, i) => {
    const [x, y, w, h] = BOWL_LABEL(i)
    ctx.fillStyle = '#fbf3e0'
    roundRect(ctx, x, y, w, h, 10)
    ctx.fill()
    ctx.fillStyle = `#${s.color.toString(16).padStart(6, '0')}`
    ctx.fillRect(x + 10, y + 14, 14, h - 28)
    ctx.fillStyle = i === 2 ? '#2f3a44' : '#9c1e14'
    ctx.font = `900 40px ${FONT}`
    ctx.fillText(s.name, x + w / 2 + 10, y + h / 2 + 2)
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
  jars.xs.forEach((x, i) => {
    k.cyl(jars.r * 0.84, jars.r * 0.84, 0.03, x, jars.h + 0.012, jars.z, C.lidRed, M.PAINT, seg)
    // 坛盖上顶一只整果当招牌：隔着街也认得出哪坛是什么
    addFruit(k, i, x, jars.h + 0.027, jars.z, 0.82, i === 3 ? 0.35 : 0)
  })
  deco.xs.forEach(x => {
    k.cyl(deco.r * 0.84, deco.r * 0.84, 0.024, x, deco.h + 0.01, deco.z, C.lidWhite, M.PLAIN, seg)
  })
  addSeasonings(k, seg)
  addBoard(k, seg)
  {
    const s = SY.scale
    k.box(s.w, s.h - 0.01, s.d, s.x, (s.h - 0.01) / 2, s.z, C.white, M.PLAIN)
    k.box(s.w - 0.02, 0.008, s.d - 0.02, s.x, s.h - 0.004, s.z, C.steel, M.METAL)
    // 显示屏外壳：朝摊主往上斜
    k.add(new T.BoxGeometry(DISP.w, DISP.h, DISP.t).rotateX(DISP.tilt), C.dark, M.TRIM, s.x, DISP.y, DISP.z)
  }
  addBagsAndPicks(k, jitter)
  addPayCard(k)

  // 柜外鲜果摆盘（搁板上）：整菠萝、青芒、半边木瓜、黄瓜、一盘菠萝签、一碟李子（同坛盖上的整果）
  {
    const y = SY.shelf.y
    const z = SY.shelf.z
    const plate = (x: number, w: number) => {
      k.box(w, 0.012, 0.2, x, y + 0.006, z, C.steel, M.METAL)
    }
    plate(-0.52, 0.36)
    addFruit(k, 1, -0.6, y + 0.012, z, 1.35)
    addFruit(k, 1, -0.44, y + 0.012, z + 0.03, 1.2, 0.7)
    plate(-0.12, 0.32)
    addFruit(k, 0, -0.2, y + 0.012, z - 0.03, 1.1, 0.5)
    addFruit(k, 0, -0.08, y + 0.012, z + 0.04, 1.1, -0.4)
    addFruit(k, 3, -0.12, y + 0.012, z - 0.06, 1, 0.15)
    plate(0.24, 0.3)
    addFruit(k, 2, 0.19, y + 0.012, z, 1.25, 0.2)
    // 菠萝签：一排黄条插竹签
    for (let i = 0; i < 5; i++) {
      const x = 0.29 + i * 0.024
      k.box(0.018, 0.07, 0.018, x, y + 0.05, z + jitter() * 0.03, C.pineFlesh, M.PLAIN)
      k.tube(0.002, [x, y + 0.08, z], [x, y + 0.13, z], C.bamboo, M.PLAIN, 4)
    }
    plate(0.6, 0.22)
    addFruit(k, 4, 0.57, y + 0.012, z - 0.03, 1.2)
    addFruit(k, 4, 0.64, y + 0.012, z + 0.05, 1.1, 1.4)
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

  // ── 泡水：五坛五种水色（青芒黄绿、菠萝琥珀、木瓜橙、黄瓜青绿、李子紫红），夜里按各自水色透光 ──
  const waterMat = own(
    new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.18,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      emissive: new T.Color(0xffffff),
      emissiveIntensity: 0,
    }),
  )
  {
    // 自发光乘顶点色：灯箱透光时每坛还是自己的颜色，不被统一的红光糊成一片
    const base = waterMat.onBeforeCompile.bind(waterMat)
    waterMat.onBeforeCompile = (shader, renderer) => {
      base(shader, renderer)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n\ttotalEmissiveRadiance *= vColor.rgb;\n#endif',
      )
    }
    waterMat.customProgramCacheKey = () => 'sy-water-tint'
  }
  const waterParts: T.BufferGeometry[] = []
  jars.xs.forEach(x => {
    waterParts.push(
      vertexTint(
        new T.CylinderGeometry(jars.r * 0.93, jars.r * 0.88, jars.h * 0.7, seg).translate(
          x,
          0.01 + jars.h * 0.35,
          jars.z,
        ),
        JAR_WATER[jars.xs.indexOf(x)],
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

  // ── 坛里的果块：按形状一种一件实例（青芒长条、菠萝三角块、木瓜方块、黄瓜圆片、李子整颗），每坛漂几个辣椒圈 ──
  const shapeGeos = PIECE_SHAPES.map(sh => own(shapeGeo(sh)))
  const chunkMat = own(new T.MeshStandardMaterial({roughness: 0.45, flatShading: true, vertexColors: true}))
  const perJar = opts.lite ? 8 : 12
  const perDeco = opts.lite ? 5 : 8
  const rings = opts.lite ? 2 : 4
  const want = new Map<PieceShape, number>(PIECE_SHAPES.map(sh => [sh, 0]))
  for (const sh of FRUIT_SHAPE) want.set(sh, (want.get(sh) ?? 0) + perJar)
  want.set('disc', (want.get('disc') ?? 0) + rings * jars.xs.length)
  want.set('cube', (want.get('cube') ?? 0) + deco.xs.length * perDeco)
  const jarChunks = PIECE_SHAPES.map(
    (sh, i) => new T.InstancedMesh(shapeGeos[i], chunkMat, Math.max(1, want.get(sh) ?? 1)),
  )
  {
    const m4 = new T.Matrix4()
    const q = new T.Quaternion()
    const e = new T.Euler()
    const col = new T.Color()
    const used = PIECE_SHAPES.map(() => 0)
    const put = (sh: PieceShape, x: number, y: number, z: number, sx: number, sy: number, sz: number, hex: number) => {
      const si = PIECE_SHAPES.indexOf(sh)
      const mesh = jarChunks[si]
      q.setFromEuler(e.set(jitter() * 3, jitter() * 3, jitter() * 3))
      m4.compose(new T.Vector3(x, y, z), q, new T.Vector3(sx, sy, sz))
      mesh.setMatrixAt(used[si], m4)
      mesh.setColorAt(used[si], col.setHex(hex))
      used[si]++
    }
    jars.xs.forEach((x, j) => {
      const sh = FRUIT_SHAPE[j]
      const [hx, hy, hz] = SHAPE_HALF[sh]
      for (let i = 0; i < perJar; i++) {
        const a = (i / perJar) * Math.PI * 2 * 2.3
        const r = jars.r * (0.22 + 0.42 * ((i * 37) % 10) * 0.1)
        const big = sh === 'ball' ? 1.15 : 1.3
        put(
          sh,
          x + Math.cos(a) * r,
          0.03 + (i / perJar) * jars.h * 0.6,
          jars.z + Math.sin(a) * r,
          hx * big,
          hy * big,
          hz * big,
          // 整颗李子看到的是紫红果皮，黄瓜片一半带深绿皮；其余以果肉色为主
          sh === 'ball'
            ? i % 3 === 0
              ? FRUITS[j].flesh
              : FRUITS[j].skin
            : sh === 'disc'
              ? i % 2 === 0
                ? FRUITS[j].skin
                : FRUITS[j].flesh
              : i % 4 === 0
                ? FRUITS[j].skin
                : FRUITS[j].flesh,
        )
      }
      for (let i = 0; i < rings; i++) {
        const a = i * 2.1 + j
        put(
          'disc',
          x + Math.cos(a) * jars.r * 0.55,
          jars.h * (0.3 + 0.12 * i),
          jars.z + Math.sin(a) * jars.r * 0.55,
          0.011,
          0.003,
          0.011,
          CHILI_RING,
        )
      }
    })
    deco.xs.forEach((x, j) => {
      for (let i = 0; i < perDeco; i++) {
        const a = (i / perDeco) * Math.PI * 2 * 1.7
        const r = deco.r * 0.45
        const d = DECO[j]
        put(
          'cube',
          x + Math.cos(a) * r,
          0.025 + (i / perDeco) * deco.h * 0.55,
          deco.z + Math.sin(a) * r,
          d.long ? 0.003 : 0.009,
          d.long ? 0.02 : 0.006,
          d.long ? 0.003 : 0.008,
          d.chunk,
        )
      }
    })
    jarChunks.forEach((mesh, i) => {
      mesh.count = used[i]
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
      root.add(mesh)
    })
  }

  // ── 名牌：五只高坛朝摊主一面贴大红纸（果名 + 键号），三碗粉前立白签 ──
  const atlas = labelAtlas()
  const labelMat = own(new T.MeshStandardMaterial({map: atlas.tex, roughness: 0.8, transparent: true, alphaTest: 0.1}))
  own(atlas.tex)
  const labelParts: T.BufferGeometry[] = []
  jars.xs.forEach((x, i) => {
    labelParts.push(
      uvQuad(0.1, 0.122, JAR_LABEL(i), 512, 256)
        .rotateY(Math.PI)
        .translate(x, jars.h * 0.46, jars.z - jars.r - 0.004),
    )
  })
  SEASONS.forEach((_, i) => {
    const [x, z] = bowlAt(i)
    // 白签立在碗朝摊主那边，略往里（+x）错开，不挡下一只碗
    labelParts.push(
      uvQuad(0.085, 0.038, BOWL_LABEL(i), 512, 256)
        .rotateX(-0.5)
        .rotateY(Math.PI)
        .translate(x + 0.02, 0.02, z - SY.bowls.r - 0.012),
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
    const jarAnchors = jars.xs.map((x, i) =>
      hit(
        `jar:${i}`,
        new T.CylinderGeometry(jars.r * 1.15, jars.r * 1.15, jars.h + 0.06, 8),
        x,
        jars.h / 2 + 0.02,
        jars.z,
      ),
    )
    hit('board', new T.BoxGeometry(SY.board.w + 0.04, 0.16, SY.board.d + 0.04), SY.board.x, 0.07, SY.board.z)

    // 刀：刀柄一端为转轴，切的时候刀尖往下拍
    const knife = new T.Group()
    {
      const c = kit()
      addCleaver(c)
      knife.add(new T.Mesh(own(c.merge()), mat))
    }
    knife.position.set(SY.board.x + 0.14, SY.board.t + 0.02, SY.board.z - 0.08)
    knife.rotation.y = Math.PI
    root.add(knife)

    // 菜墩上最多排三只整果：每样果三只（同一份几何）
    const wholes = FRUITS.map((_, i) => {
      const c = kit()
      addFruit(c, i, 0, 0, 0, 1.15)
      const g = own(c.merge())
      return [0, 1, 2].map(() => {
        const m = new T.Mesh(g, mat)
        m.visible = false
        m.castShadow = true
        root.add(m)
        return m
      })
    })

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
    const tubs: T.Group[] = []
    const lids: T.Group[] = []
    const b = SY.tubs
    const seg = opts.lite ? 12 : 20
    const tubGeo = own(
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
    )
    // 盒沿一圈白边：透明盒子也看得出轮廓
    const rimGeo = own(vertexTint(new T.TorusGeometry(b.r * 1.02, 0.0035, 5, seg * 2).rotateX(Math.PI / 2), 0xf4f6f7))
    const domeGeo = own(
      new T.LatheGeometry(
        [
          [b.r * 1.07, -0.012],
          [b.r * 1.07, 0],
          [b.r * 0.8, 0.022],
          [0.001, 0.03],
        ].map(([x, y]) => new T.Vector2(x, y)),
        seg,
      ),
    )
    const knobGeo = own(new T.CylinderGeometry(0.012, 0.014, 0.014, 8))
    TUB_LIDS.forEach((look, i) => {
      const tub = new T.Group()
      tub.position.set(b.xs[i], 0, b.z)
      root.add(tub)
      const bowl = new T.Mesh(tubGeo, plastic)
      bowl.renderOrder = 3
      const rim = new T.Mesh(rimGeo, mat)
      rim.position.y = b.h
      tub.add(bowl, rim)
      // 碰撞区压矮：准星越过盒子还能点到后面搁着的盒盖
      hit(`tub:${i}`, new T.CylinderGeometry(b.r * 1.15, b.r * 1.1, b.h + 0.04, 8), 0, b.h / 2 + 0.02, 0, tub)
      tubs.push(tub)
      const lidMat = own(new T.MeshStandardMaterial({color: look.color, roughness: 0.35, side: T.DoubleSide}))
      const lid = new T.Group()
      root.add(lid)
      const knob = new T.Mesh(knobGeo, lidMat)
      knob.position.y = 0.034
      lid.add(new T.Mesh(domeGeo, lidMat), knob)
      hit(`lid:${i}`, new T.CylinderGeometry(b.r * 1.25, b.r * 1.25, 0.07, 8), 0, 0.01, 0, lid)
      lids.push(lid)
    })
    // 正在用的盒子：脚下一圈青柠细环
    const ring = new T.Mesh(
      own(new T.RingGeometry(b.r * 1.12, b.r * 1.3, seg * 2).rotateX(-Math.PI / 2)),
      own(new T.MeshBasicMaterial({color: 0xb6ec2a, transparent: true, opacity: 0.85, depthWrite: false})),
    )
    ring.position.set(b.xs[0], 0.002, b.z)
    ring.renderOrder = 2
    root.add(ring)

    // 三把小勺：斜插在粉碗里，勺里盛着一勺粉；撒粉时勺子飞到摇盒上方翻过来
    const spoons: T.Group[] = []
    const bowls: T.Object3D[] = []
    SEASONS.forEach((sn, i) => {
      const b = SY.bowls
      const [bx, bz] = bowlAt(i)
      const g = new T.Group()
      g.position.set(bx, b.h, bz)
      const c = kit()
      c.add(
        new T.SphereGeometry(0.016, 8, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1, 0.5, 1.3),
        C.steel,
        M.METAL,
        0,
        0.006,
        0,
      )
      c.add(
        new T.SphereGeometry(0.0135, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1.25),
        sn.color,
        M.PLAIN,
        0,
        0.004,
        0,
      )
      c.tube(0.0028, [0, 0.008, -0.02], [0, 0.07, -0.085], C.steel, M.METAL, 5)
      g.add(new T.Mesh(own(c.merge()), mat))
      root.add(g)
      spoons.push(g)
      const anchor = hit(`bowl:${i}`, new T.CylinderGeometry(b.r * 1.25, b.r * 1.25, b.h + 0.08, 8), bx, b.h / 2, bz)
      bowls.push(anchor)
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
    const scaleAnchor = new T.Object3D()
    scaleAnchor.position.set(SY.scale.x, SY.scale.h, SY.scale.z)
    root.add(scaleAnchor)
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
        roughness: 0.28,
        transparent: true,
        opacity: 0.5,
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
    // 袋口一圈白边、袋身一道红印条：透明袋站在秤上也认得出
    const bagMark = kit()
    bagMark.add(
      new T.TorusGeometry(0.079, 0.003, 4, seg * 2).rotateX(Math.PI / 2).scale(1, 1, 0.75),
      0xffffff,
      M.PLAIN,
      0,
      0.15,
      0,
    )
    const bagRim = new T.Mesh(own(bagMark.merge()), mat)
    const bandMat = own(
      new T.MeshStandardMaterial({
        color: 0xd8261c,
        roughness: 0.5,
        transparent: true,
        opacity: 0.75,
        side: T.DoubleSide,
      }),
    )
    const band = new T.Mesh(own(new T.CylinderGeometry(0.0752, 0.0745, 0.018, seg, 1, true).scale(1, 1, 0.75)), bandMat)
    band.position.y = 0.085
    band.renderOrder = 5
    bagOpen.add(bagRim, band)
    bag.add(bagOpen, bagTied, picks)
    hit('bag', new T.CylinderGeometry(0.11, 0.11, 0.22, 8), 0, 0.09, 0, bag)

    // 果块池：一种形状一件
    const pieces = shapeGeos.map(g => {
      const m = new T.InstancedMesh(g, chunkMat, PIECE_CAP)
      m.count = 0
      m.frustumCulled = false
      root.add(m)
      return m
    })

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

    work = {
      counter: rig.counter,
      hits,
      pieces,
      knife,
      wholes,
      tubs,
      lids,
      ring,
      spoons,
      jars: jarAnchors,
      bowls,
      scale: scaleAnchor,
      bag,
      bagOpen,
      bagTied,
      picks,
      setScale,
      dust,
    }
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
      waterMat.emissiveIntensity = 0.42 * on * night
      glassMat.emissiveIntensity = 0.14 * on * night
      dustTick?.(dt)
    },
    dispose() {
      root.removeFromParent()
      crates.removeFromParent()
      for (const m of jarChunks) m.dispose()
      for (const m of work?.pieces ?? []) m.dispose()
      for (const o of owned) o.dispose()
    },
  }
}
