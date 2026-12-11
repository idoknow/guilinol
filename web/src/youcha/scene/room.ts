/**
 * 金龍寨一楼堂屋：地、墙、梁、门（门帘外是夜街）、木格窗、四张矮桌配长凳、
 * 过道上三盏红灯笼、桌上竹编吊灯、梁上腊肉辣椒、左墙瑶绣、右墙价目牌、灶边水缸碗柜。
 * 静物按材质合并：顶点色木作一个、墙一个、护墙板一个、地一个、贴花一个、夜街一个、灯笼一个。
 */
import * as THREE from 'three'
import {atlasPlane, box, cyl, lathe, merge, paint, white} from './kit'
import {BENCH_H, BENCH_OFF, DOOR, ROOM, TABLES, TABLE_H, TABLE_W} from './layout'
import {ATLAS, REGION, decorAtlas, floorTexture, plankTexture, plasterTexture} from './paint'

export interface Room {
  group: THREE.Group
  /** 灯笼（摆动用）和它们的世界坐标 */
  lanterns: THREE.Object3D[]
  lanternSpots: THREE.Vector3[]
  /** 吊灯灯泡位置 */
  bulbSpots: THREE.Vector3[]
  /** 夜街贴图材质：白天调亮 */
  street: THREE.MeshBasicMaterial
  /** 门帘两片（风吹摆动） */
  curtains: THREE.Mesh[]
  dispose(): void
}

const WOOD_DARK = 0x3b2414
const WOOD = 0x5e3b22
const WOOD_LIGHT = 0x8a5a33
const LACQUER = 0x7a1c14

/** 一面墙：x0..x1（或 z0..z1）、开洞列表，拼成若干矩形 */
function wallWithHoles(
  width: number,
  height: number,
  holes: {x0: number; x1: number; y0: number; y1: number}[],
): THREE.BufferGeometry[] {
  // 竖向切条：按洞的左右边把墙切成几列，每列再按洞上下切
  const xs = new Set<number>([0, width])
  for (const h of holes) {
    xs.add(h.x0)
    xs.add(h.x1)
  }
  const cols = [...xs].sort((a, b) => a - b)
  const out: THREE.BufferGeometry[] = []
  for (let i = 0; i < cols.length - 1; i++) {
    const a = cols[i],
      b = cols[i + 1]
    const mid = (a + b) / 2
    const cut = holes.filter(h => mid > h.x0 && mid < h.x1).sort((p, q) => p.y0 - q.y0)
    let y = 0
    const spans: [number, number][] = []
    for (const h of cut) {
      if (h.y0 > y) spans.push([y, h.y0])
      y = Math.max(y, h.y1)
    }
    if (y < height) spans.push([y, height])
    for (const [y0, y1] of spans) {
      const g = new THREE.PlaneGeometry(b - a, y1 - y0)
      g.translate((a + b) / 2, (y0 + y1) / 2, 0)
      out.push(g)
    }
  }
  return out
}

/** 世界坐标 UV：u = 沿墙米数 / s，v = 高 / s */
function worldUv(g: THREE.BufferGeometry, s: number, along: 'x' | 'z'): THREE.BufferGeometry {
  const pos = g.getAttribute('position')
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (along === 'x' ? pos.getX(i) : pos.getZ(i)) / s
    uv[i * 2 + 1] = pos.getY(i) / s
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return g
}

/** 墙面顶点色：下沿略暗、上沿被烟熏黄 */
function wallTint(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position')
  const col = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    const k = 0.82 + 0.18 * Math.min(1, y / 1.4) - Math.max(0, (y - 2.4) / 1.1) * 0.35
    col[i * 3] = k
    col[i * 3 + 1] = k * 0.97
    col[i * 3 + 2] = k * 0.9
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return g
}

export function buildRoom(): Room {
  const group = new THREE.Group()
  group.name = 'youcha-room'
  const disposables: {dispose(): void}[] = []
  const keep = <T extends {dispose(): void}>(x: T) => {
    disposables.push(x)
    return x
  }

  const floorTex = keep(floorTexture())
  const plasterTex = keep(plasterTexture())
  const plankTex = keep(plankTexture())
  const atlas = keep(decorAtlas())

  // ── 地 ──
  const W = ROOM.x1 - ROOM.x0,
    D = ROOM.z1 - ROOM.z0
  const floorGeo = keep(new THREE.PlaneGeometry(W, D))
  floorGeo.rotateX(-Math.PI / 2)
  floorGeo.translate((ROOM.x0 + ROOM.x1) / 2, 0, (ROOM.z0 + ROOM.z1) / 2)
  floorTex.repeat.set(W / 1.2, D / 1.2)
  const floor = new THREE.Mesh(
    floorGeo,
    keep(new THREE.MeshStandardMaterial({map: floorTex, roughness: 0.78, metalness: 0})),
  )
  floor.receiveShadow = true
  group.add(floor)

  // ── 墙：后墙（门 + 两扇窗）、左右墙 ──
  const WAIN = 0.95
  const winY0 = 1.0,
    winY1 = 2.1,
    winW = 1.1
  const backHoles = [
    {x0: W / 2 + DOOR.x - DOOR.w / 2, x1: W / 2 + DOOR.x + DOOR.w / 2, y0: 0, y1: DOOR.h},
    {x0: W / 2 - 2.7 - winW / 2, x1: W / 2 - 2.7 + winW / 2, y0: winY0, y1: winY1},
    {x0: W / 2 + 2.7 - winW / 2, x1: W / 2 + 2.7 + winW / 2, y0: winY0, y1: winY1},
  ]
  const walls: THREE.BufferGeometry[] = []
  const wains: THREE.BufferGeometry[] = []
  for (const g of wallWithHoles(W, ROOM.h, backHoles)) {
    g.translate(ROOM.x0, 0, ROOM.z0)
    walls.push(wallTint(worldUv(g, 1.6, 'x')))
  }
  // 后墙护墙板（门洞两边）
  for (const [a, b] of [
    [ROOM.x0, DOOR.x - DOOR.w / 2 - 0.12],
    [DOOR.x + DOOR.w / 2 + 0.12, ROOM.x1],
  ]) {
    const g = new THREE.PlaneGeometry(b - a, WAIN)
    g.translate((a + b) / 2, WAIN / 2, ROOM.z0 + 0.02)
    wains.push(worldUv(g, 1.2, 'x'))
  }
  for (const side of [-1, 1]) {
    const x = side < 0 ? ROOM.x0 : ROOM.x1
    const g = new THREE.PlaneGeometry(D, ROOM.h)
    g.rotateY(side < 0 ? Math.PI / 2 : -Math.PI / 2)
    g.translate(x, ROOM.h / 2, (ROOM.z0 + ROOM.z1) / 2)
    walls.push(wallTint(worldUv(g, 1.6, 'z')))
    const p = new THREE.PlaneGeometry(D, WAIN)
    p.rotateY(side < 0 ? Math.PI / 2 : -Math.PI / 2)
    p.translate(x - side * 0.02, WAIN / 2, (ROOM.z0 + ROOM.z1) / 2)
    wains.push(worldUv(p, 1.2, 'z'))
  }
  const wallMesh = new THREE.Mesh(
    keep(merge(walls)),
    keep(new THREE.MeshStandardMaterial({map: plasterTex, vertexColors: true, roughness: 0.95})),
  )
  wallMesh.receiveShadow = true
  group.add(wallMesh)
  const wainMesh = new THREE.Mesh(
    keep(merge(wains.map(white))),
    keep(new THREE.MeshStandardMaterial({map: plankTex, vertexColors: true, roughness: 0.62})),
  )
  group.add(wainMesh)

  // ── 顶点色木作：梁、椽、门框、窗框、桌凳、水缸、碗柜、腊肉、竹竿…… ──
  const parts: THREE.BufferGeometry[] = []
  // 天花与梁
  const ceil = new THREE.PlaneGeometry(W, D)
  ceil.rotateX(Math.PI / 2)
  ceil.translate((ROOM.x0 + ROOM.x1) / 2, ROOM.h, (ROOM.z0 + ROOM.z1) / 2)
  parts.push(paint(ceil, 0x2a1a10))
  for (const z of [-7.4, -5.0, -2.6, -0.2, 2.0])
    parts.push(box(W, 0.22, 0.2, 0, ROOM.h - 0.11, z, WOOD_DARK, {shade: 0.12}))
  for (let x = ROOM.x0 + 0.4; x < ROOM.x1; x += 0.8)
    parts.push(box(0.08, 0.07, D, x, ROOM.h - 0.25, (ROOM.z0 + ROOM.z1) / 2, 0x33200f))
  // 护墙板压条
  parts.push(box(W, 0.05, 0.05, 0, WAIN, ROOM.z0 + 0.03, WOOD_DARK))
  for (const x of [ROOM.x0 + 0.03, ROOM.x1 - 0.03])
    parts.push(box(0.05, 0.05, D, x, WAIN, (ROOM.z0 + ROOM.z1) / 2, WOOD_DARK))
  // 门框（红漆）、门槛
  const dz = ROOM.z0
  parts.push(box(0.14, DOOR.h + 0.14, 0.2, DOOR.x - DOOR.w / 2 - 0.07, (DOOR.h + 0.14) / 2, dz, LACQUER, {shade: 0.1}))
  parts.push(box(0.14, DOOR.h + 0.14, 0.2, DOOR.x + DOOR.w / 2 + 0.07, (DOOR.h + 0.14) / 2, dz, LACQUER, {shade: 0.1}))
  parts.push(box(DOOR.w + 0.42, 0.16, 0.24, DOOR.x, DOOR.h + 0.07, dz, LACQUER, {shade: 0.1}))
  parts.push(box(DOOR.w, 0.08, 0.26, DOOR.x, 0.04, dz, 0x4a4844))
  // 窗框
  for (const sx of [-2.7, 2.7]) {
    parts.push(box(winW + 0.16, 0.08, 0.18, sx, winY1 + 0.04, dz, LACQUER))
    parts.push(box(winW + 0.24, 0.07, 0.26, sx, winY0 - 0.035, dz + 0.04, WOOD))
    for (const s of [-1, 1])
      parts.push(box(0.08, winY1 - winY0, 0.18, sx + (s * (winW + 0.08)) / 2, (winY0 + winY1) / 2, dz, LACQUER))
  }
  // 门外的墙厚（门洞侧面）
  for (const s of [-1, 1]) parts.push(box(0.04, DOOR.h, 0.4, DOOR.x + (s * DOOR.w) / 2, DOOR.h / 2, dz - 0.2, 0x8c8172))

  // 矮桌、长凳、筷筒
  for (const [tx, tz] of TABLES) {
    const top = TABLE_W
    parts.push(box(top, 0.05, top, tx, TABLE_H - 0.025, tz, 0x4a2a17, {shade: 0.08}))
    parts.push(box(top - 0.06, 0.07, top - 0.06, tx, TABLE_H - 0.085, tz, 0x2f1a0d))
    for (const [lx, lz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ])
      parts.push(
        box(
          0.06,
          TABLE_H - 0.05,
          0.06,
          tx + lx * (top / 2 - 0.07),
          (TABLE_H - 0.05) / 2,
          tz + lz * (top / 2 - 0.07),
          0x2f1a0d,
        ),
      )
    for (const s of [-1, 1]) {
      const bz = tz + s * BENCH_OFF
      parts.push(box(top + 0.1, 0.05, 0.24, tx, BENCH_H - 0.025, bz, WOOD, {shade: 0.1}))
      for (const lx of [-1, 1])
        parts.push(box(0.05, BENCH_H - 0.05, 0.18, tx + lx * (top / 2 - 0.04), (BENCH_H - 0.05) / 2, bz, 0x3a2312))
    }
    parts.push(cyl(0.035, 0.035, 0.13, tx + 0.34, TABLE_H + 0.065, tz - 0.02, 0x9c7a44, 10, {open: false}))
    for (let k = 0; k < 6; k++)
      parts.push(
        box(
          0.008,
          0.22,
          0.008,
          tx + 0.33 + (k % 3) * 0.012,
          TABLE_H + 0.13,
          tz - 0.03 + Math.floor(k / 3) * 0.015,
          0xd8c08a,
        ),
      )
    // 醋壶 / 辣椒罐
    parts.push(cyl(0.03, 0.038, 0.09, tx + 0.34, TABLE_H + 0.045, tz + 0.14, 0x8e2a1c, 10))
  }

  // 灶台左边的水缸、右边的碗柜（镜头里只露在两角）
  parts.push(
    lathe(
      [
        [0.0, 0],
        [0.26, 0.02],
        [0.34, 0.25],
        [0.36, 0.5],
        [0.3, 0.72],
        [0.31, 0.76],
        [0.0, 0.76],
      ],
      0x5a3a26,
      24,
      0x3a2416,
    ).translate(-2.15, 0, 0.55),
  )
  parts.push(cyl(0.33, 0.33, 0.04, -2.15, 0.78, 0.55, WOOD_LIGHT, 24))
  parts.push(box(0.9, 1.2, 0.42, 2.35, 0.6, 0.45, WOOD_DARK, {shade: 0.1}))
  for (let k = 0; k < 3; k++) {
    parts.push(box(0.84, 0.03, 0.38, 2.35, 0.42 + k * 0.32, 0.47, WOOD))
    for (let b = 0; b < 4; b++)
      parts.push(
        lathe(
          [
            [0.0, 0],
            [0.04, 0],
            [0.09, 0.05],
            [0.1, 0.06],
            [0.0, 0.06],
          ],
          0xe8e4da,
          16,
        ).translate(2.08 + b * 0.18, 0.44 + k * 0.32, 0.47),
      )
  }

  // 梁下竹竿：左边挂在水缸上头，右边挂在碗柜上头；全景镜头里正好在两个上角压边
  for (const side of [-1, 1]) {
    parts.push(cyl(0.022, 0.022, 1.3, side * 2.2, 2.66, -0.5, 0x9b8a52, 8, {rotZ: Math.PI / 2}))
    for (const [dx, len, w, tilt] of [
      [-0.42, 0.44, 0.12, 0.05],
      [-0.1, 0.36, 0.1, -0.04],
      [0.24, 0.48, 0.13, 0.03],
    ] as const) {
      const x = side * 2.2 + dx * side
      parts.push(box(0.004, 0.12, 0.004, x, 2.6, -0.5, 0x6b5a3a))
      // 腊肉：熏得发黑的瘦肉，一边一条肥膘
      parts.push(box(w, len, 0.03, x, 2.54 - len / 2, -0.5, 0x4a1a0e, {bottom: 0x220a04, shade: 0.2, rotZ: tilt}))
      parts.push(
        box(0.022, len * 0.88, 0.032, x + (w / 2 - 0.011) * Math.cos(tilt), 2.54 - len / 2, -0.5, 0xb89868, {
          bottom: 0x8a6a44,
          rotZ: tilt,
        }),
      )
    }
  }
  // 灶台上方的木搁板：坛子、油瓶、竹篓（离墙远，镜头拉远时看得见）
  for (const [x, z, r, h, col] of [
    [-3.9, -0.6, 0.16, 0.42, 0x4a3224],
    [-3.5, -0.4, 0.12, 0.3, 0x6d4a2a],
    [3.9, -1.4, 0.18, 0.46, 0x3e2a1e],
    [3.95, -0.8, 0.13, 0.34, 0x7a3020],
  ] as const)
    parts.push(
      lathe(
        [
          [0, 0],
          [r * 0.7, 0],
          [r, h * 0.45],
          [r * 0.6, h * 0.9],
          [r * 0.62, h],
          [0, h],
        ],
        col,
        16,
      ).translate(x, 0, z),
    )
  // 右墙价目牌下的柜台条凳
  parts.push(box(0.4, 0.42, 1.6, ROOM.x1 - 0.25, 0.21, -4.2, WOOD_DARK, {shade: 0.12}))

  // 竹编吊灯：每桌一盏
  const bulbSpots: THREE.Vector3[] = []
  for (const [tx, tz] of TABLES) {
    const y = 2.05
    parts.push(box(0.006, ROOM.h - y - 0.12, 0.006, tx, (ROOM.h + y) / 2, tz, 0x1a1a1a))
    parts.push(
      lathe(
        [
          [0.02, 0.18],
          [0.06, 0.16],
          [0.2, 0.02],
          [0.21, 0],
          [0.19, 0],
          [0.055, 0.15],
          [0.015, 0.17],
        ],
        0xb08a4e,
        20,
        0x8a6534,
      ).translate(tx, y - 0.16, tz),
    )
    bulbSpots.push(new THREE.Vector3(tx, y - 0.13, tz))
  }

  const woodMesh = new THREE.Mesh(
    keep(merge(parts)),
    keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.72, metalness: 0.02})),
  )
  woodMesh.castShadow = true
  woodMesh.receiveShadow = true
  group.add(woodMesh)

  // 灯泡：自发光
  const bulbGeo = keep(new THREE.SphereGeometry(0.045, 12, 8))
  const bulbMat = keep(new THREE.MeshBasicMaterial({color: new THREE.Color(1.0, 0.78, 0.5).multiplyScalar(2.2)}))
  for (const p of bulbSpots) {
    const b = new THREE.Mesh(bulbGeo, bulbMat)
    b.position.copy(p)
    group.add(b)
  }

  // ── 贴花：瑶绣、价目牌、门帘、木格窗、辣椒串 ──
  const decal = keep(
    new THREE.MeshStandardMaterial({map: atlas, roughness: 0.85, alphaTest: 0.5, side: THREE.DoubleSide}),
  )
  const decals: THREE.BufferGeometry[] = []
  const yao = atlasPlane(REGION.yao, 1.62, 1.08, ATLAS)
  yao.rotateY(Math.PI / 2)
  yao.translate(ROOM.x0 + 0.03, 1.78, -4.1)
  decals.push(yao)
  const menu = atlasPlane(REGION.menu, 0.74, 1.11, ATLAS)
  menu.rotateY(-Math.PI / 2)
  menu.translate(ROOM.x1 - 0.04, 1.72, -2.9)
  decals.push(menu)
  for (const sx of [-2.7, 2.7]) {
    const l = atlasPlane(REGION.lattice, winW, winY1 - winY0, ATLAS)
    l.translate(sx, (winY0 + winY1) / 2, dz - 0.02)
    decals.push(l)
  }
  for (const [x, z, rot] of [
    [ROOM.x0 + 0.06, -1.2, Math.PI / 2],
    [ROOM.x0 + 0.06, -1.6, Math.PI / 2],
    [ROOM.x1 - 0.06, -6.6, -Math.PI / 2],
    [-0.4, -0.62, 0],
    [0.4, -0.62, 0],
  ] as const) {
    const c = atlasPlane(REGION.chili, 0.26, 0.52, ATLAS)
    c.rotateY(rot)
    c.translate(x, z === -0.62 ? 2.33 : 1.95, z)
    decals.push(c)
  }
  const decalMesh = new THREE.Mesh(keep(merge(decals.map(white))), decal)
  group.add(decalMesh)

  // 门帘两片：单独网格，好摆
  const curtains: THREE.Mesh[] = []
  const curtainMat = keep(new THREE.MeshStandardMaterial({map: atlas, roughness: 0.9, side: THREE.DoubleSide}))
  for (const s of [-1, 1]) {
    const half = {...REGION.curtain, x: REGION.curtain.x + (s < 0 ? 0 : REGION.curtain.w / 2), w: REGION.curtain.w / 2}
    const g = keep(atlasPlane(half, DOOR.w / 2, 1.3, ATLAS))
    g.translate(0, -0.65, 0)
    const m = new THREE.Mesh(g, curtainMat)
    m.position.set(DOOR.x + (s * DOOR.w) / 4, DOOR.h, dz + 0.04)
    curtains.push(m)
    group.add(m)
  }

  // 门外夜街：一张大幅自发光画（门洞、两扇窗都看得到它）
  const street = keep(new THREE.MeshBasicMaterial({map: atlas, color: 0xffffff, fog: false}))
  const streetGeo = keep(atlasPlane(REGION.street, 9.6, 3.6, ATLAS))
  const streetMesh = new THREE.Mesh(streetGeo, street)
  streetMesh.position.set(0, 1.4, dz - 2.4)
  group.add(streetMesh)
  // 门外地面
  const outside = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(9.6, 2.4).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshBasicMaterial({color: 0x1a1d24})),
  )
  outside.position.set(0, 0.0, dz - 1.2)
  group.add(outside)

  // ── 灯笼：红纱、金顶、流苏，三盏挂在过道上 ──
  const lanternGeo = keep(
    lathe(
      [
        [0.0, -0.2],
        [0.1, -0.19],
        [0.2, -0.12],
        [0.235, 0],
        [0.2, 0.12],
        [0.1, 0.19],
        [0.0, 0.2],
      ],
      0xffffff,
      28,
    ),
  )
  const capGeo = keep(
    merge([
      cyl(0.08, 0.09, 0.04, 0, 0.21, 0, 0xc9963a, 16),
      cyl(0.09, 0.08, 0.04, 0, -0.21, 0, 0xc9963a, 16),
      cyl(0.012, 0.03, 0.26, 0, -0.36, 0, 0xc0261a, 8),
    ]),
  )
  const lanternMat = keep(
    new THREE.MeshStandardMaterial({
      color: 0xb3241b,
      emissive: new THREE.Color(0.85, 0.12, 0.05),
      emissiveIntensity: 0.75,
      roughness: 0.6,
    }),
  )
  const capMat = keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.45, metalness: 0.4}))
  const lanterns: THREE.Object3D[] = []
  const lanternSpots: THREE.Vector3[] = []
  for (const z of [-1.7, -4.15, -6.9]) {
    const pivot = new THREE.Group()
    pivot.position.set(0, ROOM.h - 0.2, z)
    const string = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.004, 0.004, 0.62, 4)), capMat)
    string.position.y = -0.31
    pivot.add(string)
    const body = new THREE.Mesh(lanternGeo, lanternMat)
    body.position.y = -0.84
    pivot.add(body)
    const cap = new THREE.Mesh(capGeo, capMat)
    cap.position.y = -0.84
    pivot.add(cap)
    group.add(pivot)
    lanterns.push(pivot)
    lanternSpots.push(new THREE.Vector3(0, ROOM.h - 1.04, z))
  }

  return {
    group,
    lanterns,
    lanternSpots,
    bulbSpots,
    street,
    curtains,
    dispose() {
      for (const d of disposables) d.dispose()
    },
  }
}
