/**
 * 酸嘢摊里要「一眼认得出」的东西（docs/stall.md「酸嘢摊」）：五样整果、三碗粉和它们的样子货、圆菜墩、
 * 中式菜刀、袋摞、竹签筒、收款码立牌。都写进 `kit`（车辆分层材质，顶点色），由 booth.ts 合批。
 * 坐标是 `rig.counter` 局部（米），见 layout.ts。
 */
import * as T from 'three'
import {type Kit, M} from '../../geo'
import {SY} from './layout'
import {SEASONS} from './sim'

const C = {
  mango: 0x86c23a,
  mangoBlush: 0xd6d24a,
  pine: 0xc68a2a,
  pineEye: 0x7a4e1c,
  leaf: 0x3f7a2c,
  leafLight: 0x5f9e3a,
  papayaSkin: 0x8fb840,
  papayaFlesh: 0xf28a3a,
  papayaCore: 0xd9602a,
  seed: 0x1d1714,
  cucumber: 0x3a8a2c,
  cucumberBump: 0x2a6a20,
  cucumberFlesh: 0xdcefb0,
  flower: 0xf0cf3a,
  plum: 0x8e1f3e,
  stem: 0x5a3b22,
  porcelain: 0xf4f2ec,
  blueLine: 0x2c5aa0,
  chiliDry: 0xa81d14,
  plumDry: 0x3e1a1c,
  salt: 0xf8f6f0,
  woodTop: 0xdcb67e,
  woodRing: 0xc59a5c,
  bark: 0x7b4f2c,
  steel: 0xb9c0c6,
  steelBright: 0xe8edf0,
  steelDark: 0x6e767d,
  handle: 0x6a4223,
  bag: 0xf1f3f2,
  bagRed: 0xd8261c,
  bamboo: 0xd8b878,
  green: 0x3f9a52,
  white: 0xeef0ef,
  dark: 0x1f2226,
} as const

/** 一只整果（五样之一，顺序同 FRUITS），底贴 y，`s` 缩放。 */
export function addFruit(k: Kit, i: number, x: number, y: number, z: number, s = 1, ry = 0) {
  const put = (g: T.BufferGeometry, c: number, dx: number, dy: number, dz: number) => {
    g.scale(s, s, s).rotateY(ry)
    const off = new T.Vector3(dx * s, dy * s, dz * s).applyAxisAngle(new T.Vector3(0, 1, 0), ry)
    k.add(g, c, M.PLAIN, x + off.x, y + off.y, z + off.z)
  }
  switch (i) {
    case 0: {
      // 青芒：躺着的腰果形绿芒果，一侧泛黄，头上一截梗两片叶
      put(new T.SphereGeometry(0.045, 14, 10).scale(0.8, 0.62, 1.2), C.mango, 0, 0.028, 0)
      put(new T.SphereGeometry(0.04, 12, 8).scale(0.62, 0.5, 0.9), C.mangoBlush, 0.012, 0.036, 0.006)
      put(new T.CylinderGeometry(0.003, 0.004, 0.016, 5).rotateX(0.5), C.stem, 0, 0.05, -0.052)
      put(new T.SphereGeometry(0.02, 8, 4).scale(0.42, 0.08, 1.3).rotateY(0.6), C.leaf, 0.012, 0.055, -0.07)
      put(new T.SphereGeometry(0.017, 8, 4).scale(0.42, 0.08, 1.3).rotateY(-0.5), C.leafLight, -0.01, 0.054, -0.066)
      return
    }
    case 1: {
      // 菠萝：带鳞眼的金黄果身 + 一大簇冲天叶冠
      put(new T.SphereGeometry(0.04, 12, 10).scale(1, 1.4, 1), C.pine, 0, 0.056, 0)
      for (let r = 0; r < 4; r++)
        for (let j = 0; j < 7; j++) {
          const a = (j / 7) * Math.PI * 2 + r * 0.45
          const yy = 0.022 + r * 0.022
          const rr = 0.04 * Math.sqrt(Math.max(0.1, 1 - ((yy - 0.056) / 0.056) ** 2))
          const g = new T.ConeGeometry(0.0065, 0.008, 4).rotateX(Math.PI / 2).rotateY(-a + Math.PI / 2)
          put(g, C.pineEye, Math.cos(a) * rr, yy, Math.sin(a) * rr)
        }
      for (let j = 0; j < 9; j++) {
        const a = (j / 9) * Math.PI * 2
        const tilt = j % 2 ? 0.45 : 0.22
        const g = new T.ConeGeometry(0.007, j % 2 ? 0.07 : 0.085, 4).translate(0, 0.04, 0).rotateZ(tilt).rotateY(-a)
        put(g, j % 3 ? C.leaf : C.leafLight, 0, 0.106, 0)
      }
      return
    }
    case 2: {
      // 木瓜：半边，切面朝上：绿黄果皮、橙果肉、深橙瓤里一窝黑籽
      put(
        new T.SphereGeometry(0.048, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(0.9, 0.62, 1.45),
        C.papayaSkin,
        0,
        0.03,
        0,
      )
      put(new T.CylinderGeometry(0.046, 0.046, 0.004, 16).scale(0.9, 1, 1.45), C.papayaFlesh, 0, 0.031, 0)
      put(new T.CylinderGeometry(0.022, 0.022, 0.003, 12).scale(0.9, 1, 1.6), C.papayaCore, 0, 0.0335, 0)
      for (let j = 0; j < 14; j++) {
        const a = j * 2.39
        const rr = 0.006 + (j % 4) * 0.0045
        put(new T.SphereGeometry(0.0048, 6, 4), C.seed, Math.cos(a) * rr * 0.9, 0.036, Math.sin(a) * rr * 1.7)
      }
      return
    }
    case 3: {
      // 黄瓜：深绿长条，一身小刺疙瘩，一头顶朵黄花，另一头切开露出浅绿瓤
      put(new T.CapsuleGeometry(0.017, 0.13, 4, 10).rotateZ(Math.PI / 2), C.cucumber, 0, 0.018, 0)
      for (let j = 0; j < 14; j++) {
        const a = j * 2.2
        put(
          new T.SphereGeometry(0.0035, 4, 3),
          C.cucumberBump,
          -0.06 + (j / 13) * 0.12,
          0.018 + Math.sin(a) * 0.0165,
          Math.cos(a) * 0.0165,
        )
      }
      put(new T.SphereGeometry(0.008, 6, 4).scale(0.6, 1, 1), C.flower, 0.085, 0.02, 0)
      put(new T.CylinderGeometry(0.0168, 0.0168, 0.003, 12).rotateZ(Math.PI / 2), C.cucumberFlesh, -0.074, 0.018, 0)
      return
    }
    default: {
      // 李子：三颗紫红圆果挤在一起，最上面那颗带梗和一片叶
      put(new T.SphereGeometry(0.024, 12, 9), C.plum, -0.018, 0.022, 0.006)
      put(new T.SphereGeometry(0.023, 12, 9), C.plum, 0.02, 0.021, -0.008)
      put(new T.SphereGeometry(0.024, 12, 9), C.plum, 0.002, 0.052, 0)
      put(new T.CylinderGeometry(0.0022, 0.0028, 0.02, 5).rotateZ(0.3), C.stem, -0.002, 0.083, 0)
      put(new T.SphereGeometry(0.018, 8, 4).scale(0.45, 0.08, 1.3).rotateY(0.8), C.leaf, 0.012, 0.088, -0.01)
      return
    }
  }
}

/** 粉碗的位置（右边一列，顺序同 SEASONS）。 */
export const bowlAt = (i: number) => [SY.bowls.x, SY.bowls.zs[i]] as const

/** 三碗粉：白瓷浅碗、蓝边、碗里一座粉；碗外各摆样子货（干辣椒 / 一颗乌梅 / 一小撮粗盐粒）。 */
export function addSeasonings(k: Kit, seg: number) {
  const b = SY.bowls
  SEASONS.forEach((sn, i) => {
    const [x, z] = bowlAt(i)
    k.cyl(b.r, b.r * 0.6, b.h, x, b.h / 2, z, C.porcelain, M.PLAIN, seg)
    k.cyl(b.r * 1.02, b.r * 1.02, 0.005, x, b.h - 0.003, z, C.blueLine, M.PLAIN, seg)
    // 粉堆：鼓起一座小山
    k.add(
      new T.SphereGeometry(b.r * 0.92, seg, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 1),
      sn.color,
      M.PLAIN,
      x,
      b.h - 0.006,
      z,
    )
    // 样子货摆在碗外侧（靠车边）
    const ox = x - b.r - 0.03
    if (sn.id === 'chili')
      for (let j = 0; j < 3; j++) {
        const zz = z - 0.03 + j * 0.028
        k.add(
          new T.ConeGeometry(0.0085, 0.06, 7).rotateZ(Math.PI / 2).rotateY(0.25 * (j - 1)),
          C.chiliDry,
          M.PLAIN,
          ox,
          0.009,
          zz,
        )
        k.add(
          new T.CylinderGeometry(0.004, 0.006, 0.012, 5).rotateZ(Math.PI / 2),
          C.leaf,
          M.PLAIN,
          ox + 0.035,
          0.009,
          zz,
        )
      }
    else if (sn.id === 'plum') {
      k.add(new T.IcosahedronGeometry(0.017, 1).scale(1, 0.85, 1), C.plumDry, M.PLAIN, ox, 0.015, z - 0.012)
      k.add(new T.IcosahedronGeometry(0.014, 1).scale(1, 0.85, 1), C.plumDry, M.PLAIN, ox + 0.006, 0.012, z + 0.022)
    } else
      for (let j = 0; j < 9; j++) {
        const a = j * 2.4
        const rr = 0.004 + (j % 3) * 0.007
        k.add(
          new T.BoxGeometry(0.008, 0.008, 0.008).rotateY(a).rotateX(a * 0.7),
          C.salt,
          M.PLAIN,
          ox + Math.cos(a) * rr,
          0.004 + (j > 5 ? 0.006 : 0),
          z + Math.sin(a) * rr,
        )
      }
  })
}

/** 圆菜墩：厚木墩、一圈树皮、面上几道年轮；墩外侧斜靠一把不锈钢夹子。 */
export function addBoard(k: Kit, seg: number) {
  const b = SY.board
  k.cyl(b.r, b.r * 1.02, b.t - 0.002, b.x, (b.t - 0.002) / 2, b.z, C.bark, M.PLAIN, seg + 4)
  const rings = [1, 0.8, 0.58, 0.36, 0.15]
  rings.forEach((f, j) => {
    k.cyl(
      b.r * 0.96 * f,
      b.r * 0.96 * f,
      0.002,
      b.x,
      b.t - 0.001 + j * 0.0002,
      b.z,
      j % 2 ? C.woodRing : C.woodTop,
      M.PLAIN,
      seg + 4,
    )
  })
  for (const s of [-1, 1]) k.boxY(0.012, 0.006, 0.2, b.x + b.r + 0.03 + s * 0.008, 0.008, b.z, -0.06, C.steel, M.METAL)
}

/** 中式菜刀（在自己的 kit 里，原点是刀柄和刀身的交界，刀身平放朝 +x）。 */
export function addCleaver(k: Kit) {
  k.box(0.12, 0.004, 0.072, 0.075, 0, 0.008, C.steel, M.METAL)
  // 刀背一道深色、刀口一道亮
  k.box(0.12, 0.006, 0.008, 0.075, 0.001, -0.028, C.steelDark, M.METAL)
  k.box(0.12, 0.0042, 0.008, 0.075, 0, 0.044, C.steelBright, M.METAL)
  // 刀身上一个挂孔
  k.cyl(0.006, 0.006, 0.0046, 0.122, 0, -0.016, C.dark, M.TRIM, 8)
  k.add(new T.CylinderGeometry(0.0115, 0.0105, 0.09, 8).rotateZ(Math.PI / 2), C.handle, M.PLAIN, -0.045, 0.002, -0.016)
  k.add(new T.CylinderGeometry(0.0125, 0.0125, 0.012, 8).rotateZ(Math.PI / 2), C.steel, M.METAL, 0.006, 0.002, -0.016)
}

/** 袋摞（一叠对折的背心袋，最上面那只看得见提手和红印条）和竹签筒。 */
export function addBagsAndPicks(k: Kit, jitter: () => number) {
  const {x, z} = SY.bags
  for (let j = 0; j < 6; j++)
    k.boxY(0.13, 0.0045, 0.16, x + jitter() * 0.008, 0.0025 + j * 0.0048, z, jitter() * 0.12, C.bag, M.PLAIN)
  const top = 0.03
  k.box(0.13, 0.002, 0.016, x, top, z + 0.02, C.bagRed, M.PLAIN)
  for (const s of [-1, 1])
    k.add(
      new T.TorusGeometry(0.018, 0.003, 4, 10, Math.PI).rotateX(-Math.PI / 2),
      C.bag,
      M.PLAIN,
      x + s * 0.035,
      top,
      z - 0.08,
    )
  const p = SY.picks
  k.cyl(0.03, 0.026, 0.08, p.x, 0.04, p.z, C.green, M.PLAIN, 10)
  k.cyl(0.031, 0.031, 0.006, p.x, 0.078, p.z, C.white, M.PLAIN, 10)
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2
    const r = 0.012 + (i % 2) * 0.006
    const px = p.x + Math.cos(a) * r
    const pz = p.z + Math.sin(a) * r
    k.tube(
      0.0022,
      [px, 0.04, pz],
      [px + Math.cos(a) * 0.022, 0.17 + jitter() * 0.025, pz + Math.sin(a) * 0.022],
      C.bamboo,
      M.PLAIN,
      4,
    )
  }
}

/** 收款码立牌：朝顾客，三个定位角 + 一格格码点（不印任何平台的标）。 */
export function addPayCard(k: Kit) {
  const {x, z} = SY.pay
  const ry = SY.pay.ry
  const face = new T.Vector3(0, 0, 1).applyAxisAngle(new T.Vector3(0, 1, 0), ry)
  const side = new T.Vector3(1, 0, 0).applyAxisAngle(new T.Vector3(0, 1, 0), ry)
  k.boxY(0.11, 0.14, 0.01, x, 0.08, z, ry, C.white, M.PLAIN)
  k.boxY(0.06, 0.012, 0.05, x - face.x * 0.02, 0.006, z - face.z * 0.02, ry, C.white, M.PLAIN)
  const n = 9
  const cell = 0.0085
  const at = (i: number, j: number, w: number, c: number, d = 0.0012) => {
    const u = (i - (n - 1) / 2) * cell
    const v = 0.088 - (j - (n - 1) / 2) * cell
    k.boxY(w, w, 0.002, x + side.x * u + face.x * (0.005 + d), v, z + side.z * u + face.z * (0.005 + d), ry, c, M.PLAIN)
  }
  // 定位角：黑框白圈黑心
  for (const [ci, cj] of [
    [1, 1],
    [n - 2, 1],
    [1, n - 2],
  ] as const) {
    at(ci, cj, cell * 3, C.dark)
    at(ci, cj, cell * 2, C.white, 0.0018)
    at(ci, cj, cell, C.dark, 0.0024)
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const inFinder = (i < 3 && j < 3) || (i > n - 4 && j < 3) || (i < 3 && j > n - 4)
      if (inFinder || (i * 5 + j * 3 + i * j) % 3 === 0) continue
      at(i, j, cell * 0.92, C.dark)
    }
}
