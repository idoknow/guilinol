/**
 * IDOK-644 吉卜力活体 6 大树种几何构造器（彻底告别球体塑料树）。
 *
 * 每种树均输出单 BufferGeometry（含 position / normal / uv / color / aWind），
 * 树干采实心树皮格（aWind.x = 0 稳扎地面）、树冠采 32–48 片错落交错的 Alpha-Cutout 手绘叶簇卡片
 * （法线沿冠心球化过渡，零卡面硬折线；单棵仅 ~170–260 △，比旧版 7 球塑料树反而省 3× 三角形！）。
 */
import * as THREE from 'three'
import type { TreeKind } from '../build.ts'
import { FLORA_TILES, type AtlasTile } from './atlas.ts'

export class FloraGeoBuilder {
  readonly pos: number[] = []
  readonly norm: number[] = []
  readonly uv: number[] = []
  readonly col: number[] = []
  readonly wind: number[] = []
  private readonly _c = new THREE.Color()
  private readonly _v = new THREE.Vector3()
  private readonly _n = new THREE.Vector3()
  private readonly _m = new THREE.Matrix4()
  private readonly _q = new THREE.Quaternion()
  private readonly _e = new THREE.Euler()
  private readonly _s = new THREE.Vector3(1, 1, 1)

  /** 压入一个实心树干/树枝圆台（采 bark 贴图格，aWind.x = 0）。 */
  addTrunkSeg(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    r0: number, r1: number, segs: number, hex: number,
  ): void {
    const t = FLORA_TILES.bark
    this._c.setHex(hex)
    const dir = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0)
    const len = dir.length()
    if (len < 1e-4) return
    dir.divideScalar(len)
    const ref = Math.abs(dir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
    const sideA = new THREE.Vector3().crossVectors(ref, dir).normalize()
    const sideB = new THREE.Vector3().crossVectors(dir, sideA).normalize()

    const ring = (cx: number, cy: number, cz: number, r: number, i: number): [number, number, number, number, number, number] => {
      const a = (i / segs) * Math.PI * 2
      const ca = Math.cos(a), sa = Math.sin(a)
      const nx = sideA.x * ca + sideB.x * sa
      const ny = sideA.y * ca + sideB.y * sa
      const nz = sideA.z * ca + sideB.z * sa
      return [cx + nx * r, cy + ny * r, cz + nz * r, nx, ny, nz]
    }

    for (let i = 0; i < segs; i++) {
      const a0 = ring(x0, y0, z0, r0, i)
      const a1 = ring(x0, y0, z0, r0, (i + 1) % segs)
      const b0 = ring(x1, y1, z1, r1, i)
      const b1 = ring(x1, y1, z1, r1, (i + 1) % segs)
      const u0 = t.u0 + (t.u1 - t.u0) * (i / segs)
      const u1 = t.u0 + (t.u1 - t.u0) * ((i + 1) / segs)
      // 底部略暗（树根接地 AO）
      const botShade = y0 < 0.35 ? 0.78 : 0.92
      this.pushVert(a0[0], a0[1], a0[2], a0[3], a0[4], a0[5], u0, t.v0, this._c.r * botShade, this._c.g * botShade, this._c.b * botShade, 0, 0, 0)
      this.pushVert(a1[0], a1[1], a1[2], a1[3], a1[4], a1[5], u1, t.v0, this._c.r * botShade, this._c.g * botShade, this._c.b * botShade, 0, 0, 0)
      this.pushVert(b0[0], b0[1], b0[2], b0[3], b0[4], b0[5], u0, t.v1, this._c.r, this._c.g, this._c.b, 0, 0, 0)

      this.pushVert(a1[0], a1[1], a1[2], a1[3], a1[4], a1[5], u1, t.v0, this._c.r * botShade, this._c.g * botShade, this._c.b * botShade, 0, 0, 0)
      this.pushVert(b1[0], b1[1], b1[2], b1[3], b1[4], b1[5], u1, t.v1, this._c.r, this._c.g, this._c.b, 0, 0, 0)
      this.pushVert(b0[0], b0[1], b0[2], b0[3], b0[4], b0[5], u0, t.v1, this._c.r, this._c.g, this._c.b, 0, 0, 0)
    }
  }

  /**
   * 压入一片带球化法线的叶簇/花簇卡片（可选双面十字交错，任意视角饱满无扁片感）。
   * crownCenter: 球化法线参考冠心；windAmp: 风摆幅值；glow: 入夜发光权重（0–1）。
   */
  addCard(
    cx: number, cy: number, cz: number,
    w: number, h: number,
    rx: number, ry: number, rz: number,
    tile: AtlasTile,
    hex: number,
    crownCenter: readonly [number, number, number],
    windAmp: number,
    windPhase: number,
    glow = 0,
    bend = 0.16,
  ): void {
    this._c.setHex(hex)
    this._e.set(rx, ry, rz, 'YXZ')
    this._q.setFromEuler(this._e)
    this._m.compose(new THREE.Vector3(cx, cy, cz), this._q, this._s)
    const hw = w * 0.5
    const hh = h * 0.5
    const bz = bend * Math.min(w, h)
    // 微凹微翘 4 顶点，避免卡片完全平面反光僵硬
    const corners: readonly (readonly [number, number, number, number, number])[] = [
      [-hw, -hh, bz, tile.u0, tile.v0],
      [hw, -hh, bz, tile.u1, tile.v0],
      [hw, hh, -bz * 0.6, tile.u1, tile.v1],
      [-hw, hh, -bz * 0.6, tile.u0, tile.v1],
    ]
    const transformed: [number, number, number, number, number, number, number, number][] = []
    for (const [lx, ly, lz, u, v] of corners) {
      this._v.set(lx, ly, lz).applyMatrix4(this._m)
      // 法线朝冠心外放射并略微偏上（吉卜力蓬松体积光感核心！）
      this._n.set(this._v.x - crownCenter[0], (this._v.y - crownCenter[1]) * 1.15 + 0.55, this._v.z - crownCenter[2])
      if (this._n.lengthSq() < 1e-4) this._n.set(0, 1, 0)
      else this._n.normalize()
      // 卡片下沿略压暗、上沿略提亮
      const shade = ly > 0 ? 1.07 : 0.86
      transformed.push([this._v.x, this._v.y, this._v.z, this._n.x, this._n.y, this._n.z, u, v])
      void shade
    }
    const emit = (idx: number, topBoost: number) => {
      const p = transformed[idx]
      const r = Math.min(1.15, this._c.r * topBoost)
      const g = Math.min(1.15, this._c.g * topBoost)
      const b = Math.min(1.15, this._c.b * topBoost)
      this.pushVert(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], r, g, b, windAmp, windPhase, glow)
    }
    emit(0, 0.88); emit(1, 0.88); emit(2, 1.08)
    emit(0, 0.88); emit(2, 1.08); emit(3, 1.08)
  }

  /** 压入一束星形交错蓬松叶团（2 片 65° 交叉卡片 = 4 △，从仰视/平视/俯视都像云团树叶！）。 */
  addFluffCluster(
    cx: number, cy: number, cz: number,
    size: number,
    yaw: number,
    tilt: number,
    tile: AtlasTile,
    hex: number,
    crownCenter: readonly [number, number, number],
    windAmp: number,
    phase: number,
    glow = 0,
  ): void {
    this.addCard(cx, cy, cz, size, size * 0.92, tilt, yaw, 0.12, tile, hex, crownCenter, windAmp, phase, glow, 0.14)
    this.addCard(cx, cy, cz, size * 0.94, size * 0.88, -tilt * 0.7 + 0.25, yaw + 1.18, -0.14, tile, hex, crownCenter, windAmp, (phase + 0.37) % 1, glow, 0.14)
  }

  /** 挂垂片（垂柳丝帘 / 弯曲椰叶）：顶锚在 (ax, ay, az)，向下/外弧垂，底端风摆最大。 */
  addArchSheet(
    pts: readonly (readonly [number, number, number])[],
    width: number,
    sideAxis: THREE.Vector3,
    tile: AtlasTile,
    hexTop: number,
    hexBot: number,
    crownCenter: readonly [number, number, number],
    windBase: number,
    windTip: number,
    phase: number,
  ): void {
    const cTop = new THREE.Color(hexTop)
    const cBot = new THREE.Color(hexBot)
    const nSeg = pts.length - 1
    for (let i = 0; i < nSeg; i++) {
      const t0 = i / nSeg
      const t1 = (i + 1) / nSeg
      const p0 = pts[i], p1 = pts[i + 1]
      const w0 = width * 0.5 * (1 - t0 * 0.22)
      const w1 = width * 0.5 * (1 - t1 * 0.22)
      const v0 = tile.v1 - (tile.v1 - tile.v0) * t0
      const v1 = tile.v1 - (tile.v1 - tile.v0) * t1
      const c0r = cTop.r + (cBot.r - cTop.r) * t0
      const c0g = cTop.g + (cBot.g - cTop.g) * t0
      const c0b = cTop.b + (cBot.b - cTop.b) * t0
      const c1r = cTop.r + (cBot.r - cTop.r) * t1
      const c1g = cTop.g + (cBot.g - cTop.g) * t1
      const c1b = cTop.b + (cBot.b - cTop.b) * t1
      const wa0 = windBase + (windTip - windBase) * t0 * t0
      const wa1 = windBase + (windTip - windBase) * t1 * t1

      const n0 = new THREE.Vector3(p0[0] - crownCenter[0], (p0[1] - crownCenter[1]) * 0.6 + 0.6, p0[2] - crownCenter[2]).normalize()
      const n1 = new THREE.Vector3(p1[0] - crownCenter[0], (p1[1] - crownCenter[1]) * 0.6 + 0.6, p1[2] - crownCenter[2]).normalize()

      const aL = [p0[0] - sideAxis.x * w0, p0[1] - sideAxis.y * w0, p0[2] - sideAxis.z * w0]
      const aR = [p0[0] + sideAxis.x * w0, p0[1] + sideAxis.y * w0, p0[2] + sideAxis.z * w0]
      const bL = [p1[0] - sideAxis.x * w1, p1[1] - sideAxis.y * w1, p1[2] - sideAxis.z * w1]
      const bR = [p1[0] + sideAxis.x * w1, p1[1] + sideAxis.y * w1, p1[2] + sideAxis.z * w1]

      this.pushVert(aL[0], aL[1], aL[2], n0.x, n0.y, n0.z, tile.u0, v0, c0r, c0g, c0b, wa0, phase, 0)
      this.pushVert(aR[0], aR[1], aR[2], n0.x, n0.y, n0.z, tile.u1, v0, c0r, c0g, c0b, wa0, phase, 0)
      this.pushVert(bR[0], bR[1], bR[2], n1.x, n1.y, n1.z, tile.u1, v1, c1r, c1g, c1b, wa1, phase, 0)

      this.pushVert(aL[0], aL[1], aL[2], n0.x, n0.y, n0.z, tile.u0, v0, c0r, c0g, c0b, wa0, phase, 0)
      this.pushVert(bR[0], bR[1], bR[2], n1.x, n1.y, n1.z, tile.u1, v1, c1r, c1g, c1b, wa1, phase, 0)
      this.pushVert(bL[0], bL[1], bL[2], n1.x, n1.y, n1.z, tile.u0, v1, c1r, c1g, c1b, wa1, phase, 0)
    }
  }

  private pushVert(
    x: number, y: number, z: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    r: number, g: number, b: number,
    wx: number, wy: number, wz: number,
  ): void {
    this.pos.push(x, y, z)
    this.norm.push(nx, ny, nz)
    this.uv.push(u, v)
    this.col.push(r, g, b)
    this.wind.push(wx, wy, wz)
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.wind, 3))
    g.computeBoundingSphere()
    return g
  }
}

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 构造 6 大英雄树种的吉卜力叶簇几何（每棵均带弯曲分叉树干、蓬松叶簇剪影与风场权重）。 */
export function buildFloraTreeGeometry(kind: TreeKind): THREE.BufferGeometry {
  const b = new FloraGeoBuilder()

  switch (kind) {
    case 'round':
    case 'maple': {
      const maple = kind === 'maple'
      const rnd = seeded(maple ? 9201 : 7104)
      const bark = maple ? 0x5c3c2c : 0x6c4c34
      // 抓地粗根基 + 2 段微曲主干 + 4 根斜展主枝
      b.addTrunkSeg(0, -0.08, 0, 0.04, 0.58, 0.02, 0.42, 0.24, 7, bark)
      b.addTrunkSeg(0.04, 0.52, 0.02, -0.05, 1.85, 0.06, 0.24, 0.17, 6, bark)
      b.addTrunkSeg(-0.05, 1.78, 0.06, 0.03, 2.95, -0.04, 0.17, 0.1, 6, bark)
      const branches: readonly (readonly [number, number, number, number, number, number])[] = [
        [-0.02, 2.05, 0.04, 1.05, 3.25, 0.42],
        [-0.04, 2.18, 0.02, -1.02, 3.18, -0.35],
        [0.01, 2.32, 0.0, 0.28, 3.42, -0.98],
        [0.02, 2.25, 0.04, -0.35, 3.35, 0.96],
      ]
      for (const [x0, y0, z0, x1, y1, z1] of branches) {
        b.addTrunkSeg(x0, y0, z0, x1, y1, z1, 0.095, 0.04, 5, bark)
      }

      const cc: readonly [number, number, number] = [0, 3.85, 0]
      // 19 组交错蓬松叶簇（38 片卡 = 76 △！），内外分层形成丰满云团轮廓
      const clusters: readonly (readonly [number, number, number, number, number])[] = [
        // 内腔深色托底（防止仰视透空）
        [0.0, 3.15, 0.0, 2.1, 0],
        [0.82, 3.18, 0.35, 1.75, 0],
        [-0.85, 3.12, -0.3, 1.8, 0],
        [0.2, 3.22, -0.82, 1.7, 0],
        [-0.25, 3.18, 0.85, 1.7, 0],
        // 中层外展舒展冠缘
        [1.48, 3.65, 0.42, 1.72, 1],
        [-1.46, 3.58, -0.4, 1.76, 1],
        [0.45, 3.72, -1.42, 1.68, 1],
        [-0.5, 3.68, 1.4, 1.68, 1],
        [1.08, 3.82, -1.02, 1.62, 1],
        [-1.08, 3.75, 1.02, 1.65, 1],
        [1.05, 3.75, 1.05, 1.58, 1],
        [-1.05, 3.78, -1.04, 1.6, 1],
        // 顶部向阳高光云冠
        [0.0, 4.78, 0.0, 1.95, 2],
        [0.78, 4.48, 0.38, 1.62, 2],
        [-0.76, 4.52, -0.32, 1.58, 2],
        [0.25, 4.58, -0.78, 1.52, 2],
        [-0.3, 4.52, 0.76, 1.52, 2],
        [0.12, 5.22, -0.08, 1.42, 2],
      ]
      const palette = maple
        ? [0x9e3222, 0xc84828, 0xe87a34] // 红枫：深绯内腔 / 烈焰红中层 / 落日琥珀顶梢
        : [0x3b7634, 0x569644, 0x7bc056] // 金桂/阔叶：深翠内腔 / 鲜润翠绿 / 阳光嫩黄绿
      const mainTile = maple ? FLORA_TILES.maple : FLORA_TILES.broadleaf
      const accentTile = maple ? FLORA_TILES.maple : FLORA_TILES.osmanthus

      clusters.forEach(([cx, cy, cz, sz, tier], i) => {
        const useOsmanthus = !maple && (tier === 2 || i % 3 === 0)
        const hex = palette[tier]
        const wAmp = 0.055 + tier * 0.032 + rnd() * 0.02
        const glow = useOsmanthus ? 0.52 : (maple && tier === 2 ? 0.22 : 0)
        b.addFluffCluster(
          cx + (rnd() - 0.5) * 0.18,
          cy + (rnd() - 0.5) * 0.14,
          cz + (rnd() - 0.5) * 0.18,
          sz,
          rnd() * Math.PI * 2,
          (rnd() - 0.5) * 0.45,
          useOsmanthus ? accentTile : mainTile,
          useOsmanthus ? 0x90be66 : hex,
          cc,
          wAmp,
          rnd(),
          glow,
        )
      })
      break
    }

    case 'conifer': {
      const rnd = seeded(3305)
      b.addTrunkSeg(0, -0.08, 0, 0, 0.7, 0, 0.34, 0.2, 6, 0x5c3e2b)
      b.addTrunkSeg(0, 0.65, 0, 0, 4.9, 0, 0.2, 0.06, 6, 0x5c3e2b)
      const cc: readonly [number, number, number] = [0, 3.5, 0]
      // 5 层错落苍翠松针辐射扇，彻底取代生硬棱锥
      const tiers: readonly (readonly [number, number, number, number, number])[] = [
        [1.45, 1.38, 1.65, 6, 0x2a5436],
        [2.38, 1.16, 1.52, 6, 0x34643f],
        [3.32, 0.92, 1.38, 5, 0x3e7448],
        [4.22, 0.66, 1.2, 5, 0x4b8552],
        [5.05, 0.36, 0.98, 4, 0x5c9a5e],
      ]
      tiers.forEach(([y, rad, sz, cnt, hex], ti) => {
        for (let i = 0; i < cnt; i++) {
          const a = (i / cnt) * Math.PI * 2 + ti * 0.55 + (rnd() - 0.5) * 0.15
          const px = Math.cos(a) * rad
          const pz = Math.sin(a) * rad
          // 略向下垂的羽扇卡 + 交叉斜卡
          b.addCard(px, y, pz, sz, sz * 0.95, -0.48, -a + Math.PI / 2, 0, FLORA_TILES.pine, hex, cc, 0.03 + ti * 0.018, rnd(), 0, 0.18)
          b.addCard(px * 0.72, y + 0.22, pz * 0.72, sz * 0.85, sz * 0.85, 0.22, -a + Math.PI / 2 + 0.5, 0, FLORA_TILES.pine, hex, cc, 0.03 + ti * 0.018, rnd(), 0, 0.14)
        }
      })
      // 树顶尖簇
      b.addFluffCluster(0, 5.75, 0, 1.08, 0.4, 0.15, FLORA_TILES.pine, 0x6aae66, cc, 0.1, 0.2, 0)
      break
    }

    case 'palm': {
      // 6 段优雅环纹弯曲棕榈干 + 3 颗椰果 + 11 片柔弧羽状大复叶（带尖端风浪）
      const pts: [number, number][] = [[0, -0.06]]
      let lean = 0.045
      for (let i = 1; i <= 6; i++) {
        lean += 0.032
        const [px, py] = pts[i - 1]
        pts.push([px + Math.sin(lean) * 1.14, py + Math.cos(lean) * 1.14])
      }
      for (let i = 0; i < 6; i++) {
        const [x0, y0] = pts[i]
        const [x1, y1] = pts[i + 1]
        const ri = 0.25 - i * 0.017
        b.addTrunkSeg(x0, y0, 0, x1, y1, 0, ri * 1.08, ri * 0.9, 6, i % 2 ? 0x7e6042 : 0x8e6e4c)
      }
      const [cx, cy] = pts[6]
      const cc: readonly [number, number, number] = [cx, cy + 0.3, 0]
      // 3 颗椰果簇（用紧凑 6 边段）
      for (const [dx, dz] of [[0.2, 0.12], [-0.17, 0.18], [0.02, -0.22]] as const) {
        b.addTrunkSeg(cx + dx, cy - 0.38, dz, cx + dx, cy - 0.12, dz, 0.12, 0.11, 5, 0x5c4026)
      }
      // 7 片外层大垂羽叶 + 4 片内层上扬嫩叶（3 段优雅抛物弧线！）
      const addFrond = (ang: number, len: number, lift: number, droop: number, wid: number, hexTop: number, hexBot: number, ph: number) => {
        const dx = Math.cos(ang), dz = Math.sin(ang)
        const side = new THREE.Vector3(-dz, 0, dx)
        const fpts: [number, number, number][] = [
          [cx + dx * 0.12, cy + 0.05, dz * 0.12],
          [cx + dx * (len * 0.36), cy + lift * 0.9, dz * (len * 0.36)],
          [cx + dx * (len * 0.72), cy + lift * 0.65 - droop * 0.45, dz * (len * 0.72)],
          [cx + dx * len, cy + lift * 0.1 - droop, dz * len],
        ]
        b.addArchSheet(fpts, wid, side, FLORA_TILES.palm, hexTop, hexBot, cc, 0.02, 0.24, ph)
      }
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.2
        addFrond(a, 2.75 + (i % 2) * 0.25, 0.62, 1.38 + (i % 2) * 0.2, 1.18, 0x62b44e, 0x3b8434, i / 7)
      }
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.85
        addFrond(a, 2.05, 1.15, 0.45, 0.96, 0x82ce62, 0x52a244, (i + 0.5) / 4)
      }
      break
    }

    case 'willow': {
      const rnd = seeded(6610)
      // 柔美倾斜水岸古柳干
      b.addTrunkSeg(0, -0.08, 0, 0.06, 0.6, 0, 0.44, 0.24, 7, 0x5e4632)
      b.addTrunkSeg(0.06, 0.55, 0, 0.28, 2.55, 0.05, 0.24, 0.17, 6, 0x5e4632)
      b.addTrunkSeg(0.28, 2.48, 0.05, 0.65, 4.05, -0.04, 0.17, 0.1, 6, 0x5e4632)
      b.addTrunkSeg(0.26, 2.4, 0.04, -0.55, 3.65, 0.35, 0.11, 0.05, 5, 0x5e4632)
      b.addTrunkSeg(0.45, 3.25, 0.0, 1.45, 3.95, -0.35, 0.09, 0.04, 5, 0x5e4632)

      const cc: readonly [number, number, number] = [0.55, 4.3, 0]
      // 蓬松嫩绿顶冠（8 组叶簇）
      const topPts: readonly (readonly [number, number, number, number])[] = [
        [0.55, 4.45, 0.0, 2.2],
        [-0.45, 4.15, 0.48, 1.75],
        [1.45, 4.2, -0.42, 1.8],
        [0.65, 4.35, -1.05, 1.65],
        [0.45, 4.3, 1.05, 1.65],
        [0.55, 5.05, 0.05, 1.55],
      ]
      for (const [tx, ty, tz, sz] of topPts) {
        b.addFluffCluster(tx, ty, tz, sz, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.3, FLORA_TILES.broadleaf, 0x86ba5e, cc, 0.08, rnd(), 0)
      }
      // 14 条随风轻曳的双层轻盈柳丝叶帘（3 段下垂弧，底端风摆最飘逸！）
      for (let i = 0; i < 14; i++) {
        const outer = i < 9
        const a = ((outer ? i : i - 9) / (outer ? 9 : 5)) * Math.PI * 2 + (outer ? 0.15 : 0.62)
        const r = outer ? 1.72 : 1.05
        const drop = outer ? 3.25 + (i % 3) * 0.32 : 2.35 + (i % 2) * 0.25
        const ox = 0.55 + Math.cos(a) * r
        const oy = outer ? 4.05 : 4.25
        const oz = Math.sin(a) * r
        const outX = Math.cos(a), outZ = Math.sin(a)
        const side = new THREE.Vector3(-outZ, 0, outX)
        const pts: [number, number, number][] = [
          [ox, oy, oz],
          [ox + outX * 0.24, oy - drop * 0.38, oz + outZ * 0.24],
          [ox + outX * 0.36, oy - drop * 0.72, oz + outZ * 0.36],
          [ox + outX * 0.42, oy - drop, oz + outZ * 0.42],
        ]
        b.addArchSheet(pts, outer ? 0.92 : 0.78, side, FLORA_TILES.willow, 0xa2d072, 0x76a84c, cc, 0.04, 0.34, i / 14)
      }
      break
    }

    case 'bush': {
      const rnd = seeded(8842)
      const cc: readonly [number, number, number] = [0, 0.62, 0]
      // 保留纯白/近白叶色以便实例 tint（花丛 / 绿篱 / 茶花）上色，再叠加 3 朵精致绣球/玫瑰盛开花团！
      const clusters: readonly (readonly [number, number, number, number])[] = [
        [0, 0.56, 0, 1.32],
        [0.54, 0.48, 0.26, 0.98],
        [-0.5, 0.5, -0.24, 0.96],
        [0.14, 0.5, -0.48, 0.92],
        [-0.18, 0.52, 0.48, 0.9],
        [0.05, 0.88, -0.04, 0.95],
      ]
      clusters.forEach(([cx, cy, cz, sz], i) => {
        const useFlower = i >= 3
        b.addFluffCluster(
          cx, cy, cz, sz,
          rnd() * Math.PI * 2,
          (rnd() - 0.5) * 0.35,
          useFlower ? (i % 2 ? FLORA_TILES.rose : FLORA_TILES.hydrangea) : FLORA_TILES.bush,
          useFlower ? 0xffffff : 0xebefe6,
          cc,
          0.032 + (cy * 0.025),
          rnd(),
          useFlower ? 0.16 : 0,
        )
      })
      break
    }
  }

  return b.build()
}
