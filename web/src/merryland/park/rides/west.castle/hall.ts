// 魔术城堡「三帽藏鸽」：维多利亚皇家秘术剧院。厅壳（只朝厅里的单面板）、巴洛克壁柱拱肋、正弦波浪丝绒幕、
// 鎏金台口与星月徽章、八排五座皇家观众席、扇贝脚灯、台心酒红绒布魔术长桌（三枚黄铜帽位圈 + 台裙 1/2/3 铜钉）；
// 场外：门楼门旁玩法图示牌（三顶礼帽 + 白鸽 + 换位弧线）、出口外留影亭。整厅一个网格，用带自发光的 toon 变体：
// 自发光 = 顶点色 × stageGlow，亮色的台面 / 幕 / 灯自然亮、深色的观众席和墙几乎不发光，不加实时光源。
import { BufferAttribute, BufferGeometry, CircleGeometry, LatheGeometry, Vector2, Vector3 } from 'three'
import type { Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { chair, columns, rows } from './seat.ts'
import { aisleX, hallDoor, hatSize, stageBack, stageFront, stageTop, stairs, table } from './stage.ts'

// 维多利亚皇家秘术色板：黑莓绒壳 / 胡桃木 / 酒红丝绒 / 古董做旧古铜金 / 象牙羊皮 / 暖琥珀灯 / 黑丝绸毡。
const shellA = 0x24161e
const shellB = 0x2f1d27
const walnutA = 0x43271e
const walnutB = 0x5c3728
const stageWood = 0x3a2219
const wineA = 0x7a1c2b
const wineB = 0x58121f
const wineC = 0x992638
const brassA = 0xb5863d
const brassB = 0x8a6128
const ivory = 0xf2e4c6
const amber = 0xf2c572
const felt = 0x1e1a24
const dove = 0xf4f1ea
const beak = 0xe0953a
const lining = 0x3a1018

/** 车削曲面（LatheGeometry，平滑法线）；pts = [半径, 高度] 折线，底在 y。 */
function lathe(k: Kit, c: number, pts: readonly (readonly [number, number])[], seg: number, x = 0, y = 0, z = 0) {
  k.geo(c, new LatheGeometry(pts.map(p => new Vector2(p[0], p[1])), seg), x, y, z)
}

/**
 * 正弦波浪垂坠幕：cols × rows 网格，z 向正弦褶皱，褶谷暗部烘进顶点色（AO），
 * scallop > 0 时底边垂成扇贝幔帐。法线朝局部 +z，computeVertexNormals 平滑。
 */
export function drape(k: Kit, c: number, w: number, h: number, cols: number, rowsN: number, waves: number, amp: number,
  x: number, y: number, z: number, scallop = 0, ry = 0) {
  const g = new BufferGeometry()
  const pos = new Float32Array((cols + 1) * (rowsN + 1) * 3)
  const col = new Float32Array((cols + 1) * (rowsN + 1) * 3)
  const idx: number[] = []
  let o = 0
  for (let r = 0; r <= rowsN; r++) {
    const v = r / rowsN
    for (let i = 0; i <= cols; i++, o++) {
      const u = i / cols
      const ph = u * waves * Math.PI * 2
      pos[o * 3] = (u - 0.5) * w
      pos[o * 3 + 1] = (0.5 - v) * h - v * scallop * (0.5 + 0.5 * Math.cos(ph))
      pos[o * 3 + 2] = amp * Math.sin(ph)
      const shade = (0.7 + 0.3 * (0.5 + 0.5 * Math.sin(ph))) * (1 - 0.16 * v)
      // 剧场中央暖聚光 + 四周暗角（Vignette AO）：消除整屏平涂红幕感，拉出电影级舞台纵深！
      const dx = (u - 0.5) * 2
      const dy = (v - 0.48) * 2
      const spot = 0.52 + 0.58 * Math.exp(-(dx * dx * 1.15 + dy * dy * 1.35))
      const kShade = shade * spot
      col[o * 3] = Math.min(1.12, kShade * (1 + 0.08 * spot))
      col[o * 3 + 1] = Math.min(1.05, kShade * (0.94 + 0.06 * spot))
      col[o * 3 + 2] = Math.min(1.0, kShade * 0.90)
    }
  }
  for (let r = 0; r < rowsN; r++) {
    for (let i = 0; i < cols; i++) {
      const a = r * (cols + 1) + i, b = a + cols + 1
      idx.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('color', new BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  k.geo(c, g, x, y, z, ry)
}

/**
 * 戴着朝向的丝绸高礼帽（帽口朝下扣在桌上，原点 = 帽口中心）：微卷帽檐 + 微喇高筒 + 朱红缎带 + 黄铜小扣，
 * 帽口内一片深色衬里（揭帽时从下面看得到）。尺寸取 stage.ts hatSize；scale 缩放整顶（场外图示牌用小号）。
 * seg 桌面 18 / 移动 10。
 */
export function topHat(k: Kit, seg = 18, scale = 1) {
  const { crown: r, h, brim: b } = hatSize
  const q = (x: number, y: number) => [x * scale, y * scale] as const
  const full: ReadonlyArray<readonly [number, number]> = [
    q(r - 0.02, 0.008), q(b, 0), q(b + 0.014, 0.014), q(b - 0.02, 0.024), q(r, 0.03),
    q(r - 0.004, 0.14), q(r + 0.004, h - 0.07), q(r + 0.008, h - 0.012), q(r, h), q(0.001, h + 0.004),
  ]
  const pts = seg >= 14 ? full : [full[0], full[1], full[2], full[4], full[6], full[8], full[9]]
  lathe(k, felt, pts, seg)
  k.geo(lining, new CircleGeometry((r - 0.02) * scale, seg), 0, 0.01 * scale, 0, 0, Math.PI / 2)
  k.cyl(wineC, (r + 0.002) * scale, (r + 0.003) * scale, 0.06 * scale, seg, 0, 0.034 * scale, 0, 0, 0, 0, true)
  k.box(brassA, 0.05 * scale, 0.04 * scale, 0.012 * scale, 0, 0.064 * scale, (r + 0.006) * scale)
}

/** 台上自发光强度（顶点色 × 此值，叠在 toon 受光上）。 */
export const stageGlow = 0.36
export function stageMaterial(ctx: ModCtx) {
  // clear=false：室内舞台静止建筑都在镜头 1.4 m 外，关掉 4x4 Bayer 抖动丢弃，根除浮空点阵碎渣。
  const m = ctx.toon.make({ key: 'castle-stage-glow', night: true, soffit: true, clear: false })
  m.emissiveIntensity = stageGlow
  return m
}

/** 弧形拱肋：从 (±span, spring) 椭圆弧升到 (0, apex)，seg 段方梁。 */
function rib(k: Kit, c: number, span: number, spring: number, apex: number, z: number, seg: number, thick: number) {
  for (const s of [-1, 1]) {
    let px = s * span, py = spring
    for (let i = 1; i <= seg; i++) {
      const t = (i / seg) * Math.PI / 2
      const nx = s * span * Math.cos(t), ny = spring + (apex - spring) * Math.sin(t)
      k.beam(c, new Vector3(px, py, z), new Vector3(nx, ny, z), thick)
      px = nx
      py = ny
    }
  }
}

/** 星月魔帽鎏金徽章（面向 +z）：黄铜圆盘 + 象牙月牙 + 四芒星 + 小礼帽剪影。 */
function crest(k: Kit, x: number, y: number, z: number, r: number, detail: boolean) {
  const seg = detail ? 10 : 8
  k.geo(brassA, new CircleGeometry(r, seg), x, y, z)
  k.geo(felt, new CircleGeometry(r * 0.86, seg), x, y, z + 0.004)
  k.geo(ivory, new CircleGeometry(r * 0.42, seg), x - r * 0.22, y + r * 0.14, z + 0.008)
  if (detail) k.geo(felt, new CircleGeometry(r * 0.36, seg), x - r * 0.08, y + r * 0.24, z + 0.012)
  k.box(brassA, r * 0.5, r * 0.14, 0.012, x + r * 0.34, y + r * 0.3, z + 0.008, 0, 0, Math.PI / 4)
  // 十字两臂 / 帽身帽檐错开 3 mm：同面同色叠放也会抢深度。
  if (detail) k.box(brassA, r * 0.5, r * 0.14, 0.012, x + r * 0.34, y + r * 0.3, z + 0.011)
  k.box(felt, r * 0.42, r * 0.3, 0.012, x + r * 0.05, y - r * 0.42, z + 0.008)
  k.box(felt, r * 0.62, r * 0.08, 0.012, x + r * 0.05, y - r * 0.56, z + 0.011)
}

/** 大厅静止件（大厅局部系 room）；边界 x±2.42 / y 0..4.64 / z -5.85..4.42，外壳只朝厅里一面。魔术师 / 助手 / 礼帽 / 白鸽在 show.ts。 */
export function buildHall(room: Kit, tier: 'desktop' | 'mobile') {
  const D = tier === 'desktop'
  const H = 4.64, W = 2.42, back = 4.42, mid = (stageFront + stageBack) / 2, len = back - stageBack
  const midZ = (back + stageBack) / 2, sf = stageFront
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z)

  // ── 厅壳：墙、地毯、顶棚单面板朝厅里（环绕镜头退到墙外可透视进厅）。 ──
  room.plane(shellB, W * 2, len, 0, 0.01, midZ, 0, -Math.PI / 2)
  room.plane(shellA, W * 2, len, 0, H, midZ, 0, Math.PI / 2)
  room.plane(shellB, len, H, W, H / 2, midZ, -Math.PI / 2)
  // 左墙开入口门洞（门槛 = 第 4 排台面）：门前后两整片 + 门楣以上 + 门槛以下
  const dz = hallDoor.z, dh = hallDoor.w / 2, sill = hallDoor.sill, dTop = sill + hallDoor.h
  room.plane(shellB, dz - dh - stageBack, H, -W, H / 2, (stageBack + dz - dh) / 2, Math.PI / 2)
  room.plane(shellB, back - dz - dh, H, -W, H / 2, (back + dz + dh) / 2, Math.PI / 2)
  room.plane(shellB, hallDoor.w, H - dTop, -W, (H + dTop) / 2, dz, Math.PI / 2)
  room.plane(shellB, hallDoor.w, sill, -W, sill / 2, dz, Math.PI / 2)
  room.plane(shellB, W * 2, H, 0, H / 2, back, Math.PI)
  room.plane(shellA, W * 2, H, 0, H / 2, stageBack, 0)

  // ── 两侧四对雕花壁柱（柱础 / 凹槽立筋 / 鎏金柱头）+ 跨顶拱肋与纵向脊檩。 ──
  const bays = [-3.6, -1.3, 1.0, 3.3]
  for (const s of [-1, 1]) {
    for (const z of bays) {
      const x = s * 2.31
      if (D) room.block(walnutA, 0.2, 0.28, 0.26, x, 0, z)
      room.box(walnutB, 0.12, D ? 2.9 : 3.18, 0.18, s * 2.35, D ? 1.73 : 1.59, z)
      if (D) room.box(walnutA, 0.03, 2.7, 0.05, s * 2.285, 1.73, z)
      room.box(brassB, 0.2, 0.14, 0.24, x, 3.25, z)
    }
  }
  for (const z of bays) rib(room, brassB, 2.3, 3.32, 4.5, z, D ? 2 : 1, 0.09)
  room.box(brassB, 0.1, 0.08, len, 0, 4.52, midZ)

  // ── 台口：胡桃木立柱 + 黄铜线脚 + 内收弧形拱顶框 + 楣与星月徽章 + 7 颗暖金灯珠。 ──
  for (const s of [-1, 1]) {
    room.block(walnutA, 0.47, H - 0.9, 0.22, s * 2.185, 0, sf - 0.11)
    room.box(brassA, 0.05, H - 0.9 - stageTop, 0.24, s * 1.925, stageTop + (H - 0.9 - stageTop) / 2, sf - 0.11)
  }
  const arch: ReadonlyArray<readonly [number, number]> = D
    ? [[-1.9, 3.3], [-0.6, 3.72], [0.6, 3.72], [1.9, 3.3]]
    : [[-1.9, 3.35], [0, 3.74], [1.9, 3.35]]
  for (let i = 1; i < arch.length; i++) {
    room.beam(brassA, V(arch[i - 1][0], arch[i - 1][1], sf - 0.11), V(arch[i][0], arch[i][1], sf - 0.11), 0.07)
  }
  room.box(walnutA, W * 2 - 0.94, 0.9, 0.22, 0, H - 0.45, sf - 0.11)
  // 楣下黄铜腰线比楣底高 1 cm（不与楣底共面：同面两色抢深度，抬头看台口整条闪）。
  room.box(brassA, W * 2 - 0.94, 0.06, 0.24, 0, H - 0.86, sf - 0.11)
  crest(room, 0, 4.18, sf + 0.005, 0.3, D)
  // 7 颗精致小圆珠紧嵌在古铜拱框里（z 贴拱框不浮空）。
  for (let i = 0; i < 7; i++) {
    const t = i / 3 - 1
    room.ball(amber, 0.032, t * 1.75, 3.7 - 0.4 * t * t, sf - 0.02, 6, D ? 4 : 3)
  }

  // ── 丝绒幕：台背整幅波浪大幕、左右束腰侧幕 + 鎏金束带流苏、台口扇贝幔帐。 ──
  drape(room, wineA, W * 2, H - stageTop, D ? 16 : 8, D ? 2 : 1, 9, 0.09, 0, (H + stageTop) / 2, stageBack + 0.1)
  for (const s of [-1, 1]) {
    drape(room, wineB, 0.66, 2.5, D ? 5 : 4, D ? 3 : 1, 3, 0.07, s * 1.66, stageTop + 1.25, sf - 0.28)
    room.box(brassA, 0.34, 0.08, 0.1, s * 1.72, stageTop + 1.5, sf - 0.27)
    // 平滑古铜束环紧贴丝绒幕面收腰，不再挂悬空低模球。
    room.cyl(brassA, 0.08, 0.09, 0.07, D ? 10 : 6, s * 1.72, stageTop + 1.34, sf - 0.26, 0, 0, 0, true)
  }
  drape(room, wineC, W * 2 - 0.94, 0.62, D ? 14 : 8, D ? 2 : 1, 5, 0.06, 0, H - 0.9 - 0.31, sf - 0.2, 0.18)

  // ── 舞台：台身 / 深润黑胡桃钢琴木台面 / 双道古铜压边 / 正中两级包金木阶 / 六盏扇贝脚灯。 ──
  // 台面不画亮圆盘（防过曝死白黄斑）；视线焦点交给魔术桌与三顶礼帽。
  room.block(walnutA, W * 2, stageTop, stageFront - stageBack, 0, 0, mid)
  room.plane(stageWood, W * 2, stageFront - stageBack, 0, stageTop + 0.003, mid, 0, -Math.PI / 2)
  room.box(brassA, W * 2, 0.035, 0.04, 0, stageTop - 0.02, sf + 0.02)
  room.box(brassB, W * 2, 0.03, 0.04, 0, stageTop - 0.09, sf + 0.02)
  room.block(walnutB, stairs.w, stairs.step, stairs.depth, stairs.x, 0, stairs.front + stairs.depth / 2)
  room.block(walnutB, stairs.w, stairs.step * 2, stairs.depth / 2, stairs.x, 0, stairs.front + stairs.depth / 4)
  room.box(brassA, stairs.w, 0.025, 0.05, stairs.x, stairs.step * 2 - 0.008, stairs.front + 0.025)
  for (const x of [-1.6, -1.15, -0.7, 0.7, 1.15, 1.6]) {
    room.cyl(brassB, 0.09, 0.09, 0.16, D ? 5 : 4, x, stageTop + 0.02, sf - 0.06, 0, -1.1, 0, true)
    if (D) room.plane(amber, 0.14, 0.07, x, stageTop + 0.06, sf - 0.02, 0, -0.5)
  }

  // ── 两侧壁柱间古铜曲臂壁灯（牢牢连在壁柱柱身内侧）+ 对称黄铜大门框（门眉三角山花）。 ──
  const sconceZ = [-2.45, 2.15]
  for (const s of [-1, 1]) {
    for (const z of sconceZ) {
      // 古铜金曲臂：从壁柱柱身 (±2.30) 两段弯到灯位 (±2.22)，暗墙里清晰可见、绝不悬空。
      room.beam(brassB, V(s * 2.3, 2.42, z), V(s * 2.26, 2.52, z), 0.04)
      room.beam(brassB, V(s * 2.26, 2.52, z), V(s * 2.22, 2.58, z), 0.04)
      // 8 段平滑小灯笼：暖白琥珀灯芯 + 古铜顶盖。
      room.cyl(amber, 0.07, 0.085, 0.13, D ? 8 : 6, s * 2.22, 2.58, z, 0, 0, 0, true)
      room.cone(brassB, 0.1, 0.05, D ? 8 : 6, s * 2.22, 2.71, z)
    }
    for (const z of [dz - dh - 0.03, dz + dh + 0.03]) room.box(brassA, 0.06, hallDoor.h + 0.03, 0.07, s * 2.385, sill + (hallDoor.h + 0.03) / 2, z)
    room.box(brassA, 0.06, 0.07, hallDoor.w + 0.13, s * 2.385, dTop + 0.04, dz)
    if (D) {
      room.beam(brassA, V(s * 2.385, dTop + 0.1, dz - dh - 0.05), V(s * 2.385, dTop + 0.36, dz), 0.05)
      room.beam(brassA, V(s * 2.385, dTop + 0.36, dz), V(s * 2.385, dTop + 0.1, dz + dh + 0.05), 0.05)
    } else {
      room.box(brassA, 0.06, 0.12, hallDoor.w - 0.3, s * 2.385, dTop + 0.14, dz)
    }
  }
  room.plane(felt, hallDoor.w, hallDoor.h, W - 0.01, sill + hallDoor.h / 2, dz, -Math.PI / 2)

  // ── 皇家观众席：8 排 × 5 座对齐 chair(row,col)；弧形胡桃木侧板、双层簇绒坐垫、 ──
  // ── 微倾靠背 + 黄铜顶压条；每排走道侧绒毯金边 + 暖琥珀嵌地引导灯。 ──
  for (let row = 0; row < rows; row++) {
    const c0 = chair(row, 0)
    // 台面铺满到两侧墙：外侧就是走道（门口平进、沿台阶上下），人不陷进台阶
    room.block(walnutA, W * 2 - 0.02, c0.y - 0.35, 0.87, 0, 0, c0.z)
    if (D) for (let a = 0; a <= columns; a++) room.box(walnutB, 0.06, 0.5, 0.62, (a - 2.5) * 0.75, c0.y - 0.05, c0.z + 0.05)
    for (let col = 0; col < columns; col++) {
      const c = chair(row, col)
      room.box(wineB, 0.62, 0.16, 0.55, c.x, c.y - 0.08, c.z)
      if (D) {
        room.box(wineA, 0.58, 0.07, 0.5, c.x, c.y + 0.02, c.z)
        room.box(walnutB, 0.62, 0.55, 0.07, c.x, c.y + 0.28, c.z + 0.27, 0, 0.12)
      }
    }
    if (!D) room.box(walnutB, 3.9, 0.55, 0.07, 0, c0.y + 0.28, c0.z + 0.27, 0, 0.12)
    room.box(brassA, 3.9, 0.045, 0.09, 0, c0.y + 0.56, c0.z + 0.3)
    for (const s of [-1, 1]) {
      room.plane(wineB, 0.48, 0.87, s * aisleX, c0.y - 0.35 + 0.004, c0.z, 0, -Math.PI / 2)
      if (D) room.plane(brassB, 0.03, 0.87, s * (aisleX - 0.255), c0.y - 0.35 + 0.006, c0.z, 0, -Math.PI / 2)
      room.plane(amber, 0.09, 0.09, s * aisleX, c0.y - 0.35 + 0.008, c0.z - 0.37, 0, -Math.PI / 2)
    }
  }

  // ── 台心魔术长桌：胡桃木桌面 + 酒红绒布台面与波浪台裙 + 黄铜包边，四角黄铜球脚。 ──
  // ── 帽位金圈随帽数（3 / 4 / 5）挪位，是演出道具（show.ts），不在这里。 ──
  const { x: tx, z: tz, top, w: tw, d: td } = table
  const skirt = top - stageTop - 0.06
  room.box(walnutB, tw, 0.05, td, tx, top - 0.025, tz)
  room.box(wineA, tw - 0.06, 0.012, td - 0.06, tx, top + 0.006, tz)
  for (const s of [-1, 1]) {
    room.box(brassA, tw + 0.02, 0.022, 0.03, tx, top - 0.012, tz + s * (td / 2 + 0.005))
    room.box(brassA, 0.03, 0.022, td + 0.02, tx + s * (tw / 2 + 0.005), top - 0.012, tz)
    room.box(wineB, 0.02, skirt, td - 0.04, tx + s * (tw / 2 - 0.02), stageTop + 0.06 + skirt / 2, tz)
  }
  drape(room, wineA, tw - 0.02, skirt, D ? 14 : 8, 1, 7, 0.025, tx, stageTop + 0.06 + skirt / 2, tz + td / 2 - 0.01)
  room.box(wineB, tw - 0.04, skirt, 0.02, tx, stageTop + 0.06 + skirt / 2, tz - td / 2 + 0.02)
  crest(room, tx, top - 0.32, tz + td / 2 + 0.035, 0.12, D)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) room.ball(brassA, 0.045, tx + sx * (tw / 2 - 0.08), stageTop + 0.04, tz + sz * (td / 2 - 0.08), 6, 4)
}

/** 场外两处摆件（世界系）：门楼门旁玩法图示牌（贴墙，不进碰撞表）、出口闸外留影亭。 */
export interface OutdoorSpots {
  readonly poster: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }
  readonly photo: { readonly x: number; readonly z: number; readonly yaw: number }
}

/** 场外门面（世界系）：玩法图示牌、出口留影亭。不挂共享排队牌坊（牌坊随迷宫规划移动，插件拿不到它的位姿）。 */
export function buildOutdoor(k: Kit, tier: 'desktop' | 'mobile', spots: OutdoorSpots, groundAt: (x: number, z: number) => number) {
  const D = tier === 'desktop'
  const V = (x: number, y: number, z: number) => new Vector3(x, y, z)

  // 玩法图示牌（不写字）：胡桃木框酒红底板上，三顶小礼帽一排、白鸽悬在中间那顶上方、帽下一道黄铜换位弧线带箭头。
  const { poster } = spots
  const g = k.at(poster.x, poster.y, poster.z, poster.yaw)
  const cy = 1.55
  g.box(walnutA, 0.54, 0.78, 0.04, 0, cy, 0.02)
  g.box(wineB, 0.46, 0.7, 0.012, 0, cy, 0.046)
  for (const s of [-1, 1]) {
    g.box(brassA, 0.5, 0.022, 0.02, 0, cy + s * 0.36, 0.05)
    g.box(brassA, 0.022, 0.74, 0.02, s * 0.24, cy, 0.05)
  }
  for (const x of [-0.14, 0, 0.14]) topHat(g.at(x, cy - 0.2, 0.06), D ? 10 : 8, 0.3)
  // 白鸽：椭圆身 + 圆头 + 橙喙 + 两片上扬的翅
  g.ball(dove, 0.034, 0, cy + 0.06, 0.09, D ? 8 : 6, 5, 0.75, 1.25, 0.6)
  g.ball(dove, 0.02, 0.04, cy + 0.085, 0.09, 6, 4)
  g.box(beak, 0.016, 0.008, 0.008, 0.064, cy + 0.083, 0.09)
  for (const s of [-1, 1]) g.box(dove, 0.05, 0.012, 0.03, -0.004 + s * 0.012, cy + 0.1, 0.09 + s * 0.012, 0, 0, 0.9)
  // 换位弧线：左帽下 → 右帽下的半椭圆 + 两端箭头
  const arc = (u: number) => V(-0.14 + 0.28 * u, cy - 0.27 - 0.07 * Math.sin(Math.PI * u), 0.058)
  const n = D ? 8 : 5
  for (let i = 1; i <= n; i++) g.beam(brassA, arc((i - 1) / n), arc(i / n), 0.012)
  for (const [u, s] of [[0, -1], [1, 1]] as const) {
    const e = arc(u)
    g.beam(brassA, e, V(e.x - s * 0.03, e.y - 0.028, e.z), 0.012)
    g.beam(brassA, e, V(e.x + s * 0.012, e.y - 0.04, e.z), 0.012)
  }
  crest(g, 0, cy + 0.27, 0.054, 0.06, D)

  // 出口留影亭：巴洛克弧顶鎏金画框 + 暗红丝绒背板 + 星月王冠徽章 + 黄铜铭牌。
  const { photo } = spots
  const rack = k.at(photo.x, groundAt(photo.x, photo.z), photo.z, photo.yaw)
  rack.block(walnutA, 0.56, 0.5, 0.42)
  rack.box(wineB, 0.62, 0.78, 0.05, 0, 1.0, 0)
  for (const s of [-1, 1]) rack.box(brassA, 0.07, 0.86, 0.08, s * 0.34, 1.0, 0.02)
  const top: ReadonlyArray<readonly [number, number]> = D
    ? [[-0.34, 1.43], [-0.2, 1.56], [0, 1.6], [0.2, 1.56], [0.34, 1.43]]
    : [[-0.34, 1.43], [0, 1.6], [0.34, 1.43]]
  for (let i = 1; i < top.length; i++) rack.beam(brassA, V(top[i - 1][0], top[i - 1][1], 0.02), V(top[i][0], top[i][1], 0.02), 0.06)
  crest(rack, 0, 1.74, 0.03, 0.12, D)
  rack.box(brassA, 0.3, 0.1, 0.03, 0, 0.62, 0.22)
  rack.plane(felt, 0.24, 0.06, 0, 0.62, 0.237)
}
