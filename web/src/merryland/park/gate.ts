/**
 * 正门迎宾区：城堡钟楼（真拱门洞 + 双面钟 + 实时指针）、两翼城墙与侧门、童话塔楼、彩虹跑马拱、
 * 售票亭、检票花坛、迎宾花坛与景墙、铁艺围栏、返程站台（常驻大巴 · 车门常开）与上车光圈。
 */
import * as THREE from 'three'
import { MLD_PARK, MLD_RETURN_PYLON_DX, returnDoorPoint } from '../contract.ts'
import { createBus, type BusModel } from '../bus.ts'
import { env } from '../../look/time'
import type { Kit } from '../kit.ts'
import { atlasGeo } from './atlas.ts'
import { contactShadow, type ParkBuild } from './build.ts'

const CREAM = 0xf0e4cc
const CREAM2 = 0xe2d2b4
const TERRA = 0xb4553f
const ROOF = 0x3d5f9e
const ROOF2 = 0x34528a
const GOLD = 0xd9a53f
const STONE = 0xa89d8b
const IRON = 0x2b3a33
const WARM = 0xffd08a

const RAINBOW = [0xff3b3b, 0xff8a2a, 0xffd23a, 0x4ade6a, 0x3ad2e8, 0x3a7bff, 0xa05aff] as const

/** 半圆拱上方的拱肩（门洞上沿到 top 之间的实体），沿 z 挤出 depth。 */
function spandrel(w: number, spring: number, top: number, depth: number): THREE.BufferGeometry {
  const r = w / 2
  const s = new THREE.Shape()
  s.moveTo(-r, spring)
  s.absarc(0, spring, r, Math.PI, 0, true)
  s.lineTo(r, top)
  s.lineTo(-r, top)
  s.closePath()
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 16 })
  g.translate(0, 0, -depth / 2)
  return g
}

/** 拱券线脚：截面 6 → 4 边（0.12–0.16 m 细管，截面棱角在 3 m 外看不出）。 */
function halfTorus(r: number, tube: number, seg = 18): THREE.BufferGeometry {
  return new THREE.TorusGeometry(r, tube, 4, seg, Math.PI)
}

// ── 钟楼 ────────────────────────────────────────────────────────────────

function clockTower(b: ParkBuild): THREE.InstancedMesh {
  const g = MLD_PARK.gate
  const k = b.solid.gate.at(g.x, 0, g.z - 2)
  const zf = 4.5
  // 门墩 + 真半圆拱门洞（净宽 6 m，拱顶 6.6 m）
  for (const s of [-1, 1]) {
    k.block(STONE, 2.1, 1.1, 9.4, s * 3.95, 0, 0)
    k.block(CREAM, 1.8, 14, 9, s * 3.9, 0, 0)
    for (const f of [-1, 1]) k.box(TERRA, 0.3, 3.6, 0.3, s * 3.05, 1.8, f * (zf + 0.06))
  }
  k.geo(CREAM, spandrel(6, 3.6, 8, 9), 0, 0, 0)
  for (const f of [-1, 1]) {
    k.geo(TERRA, halfTorus(3.05, 0.16), 0, 3.6, f * (zf + 0.06), f > 0 ? 0 : Math.PI)
    k.box(GOLD, 0.7, 0.9, 0.4, 0, 6.65, f * (zf + 0.1))
  }
  k.block(CREAM, 9.6, 6, 9.2, 0, 8, 0)
  k.box(TERRA, 9.9, 0.35, 9.5, 0, 8.0, 0)
  k.box(CREAM2, 10.4, 0.5, 9.9, 0, 14.1, 0)
  // 牌匾（双面）+ 窗
  for (const f of [-1, 1]) {
    k.box(GOLD, 8.0, 2.75, 0.16, 0, 10, f * 4.68)
    b.sign.at(g.x, 0, g.z - 2).geo(0xffffff, atlasGeo('gate', 7.6), 0, 10, f * 4.78, f > 0 ? 0 : Math.PI)
    for (const x of [-2.6, 0, 2.6]) {
      b.neon.at(g.x, 0, g.z - 2).box(WARM, 0.7, 1.2, 0.08, x, 12.75, f * 4.62)
      k.box(TERRA, 0.95, 0.16, 0.2, x, 13.42, f * 4.64)
    }
  }
  // 门洞吊灯
  for (const z of [-2.2, 2.2]) {
    k.cyl(IRON, 0.02, 0.02, 1.1, 4, 0, 5.9, z)
    b.neon.at(g.x, 0, g.z - 2).ball(WARM, 0.26, 0, 5.75, z, 8, 6)
    b.glows.add(g.x, 5.75, g.z - 2 + z, WARM, 1.6, 0.2)
  }
  // 钟台
  k.block(CREAM2, 8.6, 4.8, 8.6, 0, 14.35, 0)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.block(CREAM, 0.5, 4.8, 0.5, sx * 4.1, 14.35, sz * 4.1)
  k.box(CREAM2, 9.4, 0.45, 9.4, 0, 19.2, 0)
  for (const f of [-1, 1]) {
    b.sign.at(g.x, 0, g.z - 2).geo(0xffffff, atlasGeo('clock', 3.9), 0, 16.75, f * 4.33, f > 0 ? 0 : Math.PI)
    // 钟盘金环 40 × 6 → 32 × 4（480 → 256 三角 / 面）。
    k.geo(GOLD, new THREE.TorusGeometry(2.02, 0.12, 4, 32), 0, 16.75, f * 4.36)
  }
  // 角楼尖塔
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.cyl(CREAM, 0.42, 0.42, 1.2, 8, sx * 4.85, 14.35, sz * 4.6)
      k.cone(ROOF2, 0.52, 2.9, 8, sx * 4.85, 15.55, sz * 4.6)
      k.ball(GOLD, 0.12, sx * 4.85, 18.5, sz * 4.6, 6, 4)
    }
  }
  // 四坡攒尖顶 + 老虎窗 + 金尖
  k.cone(ROOF, 6.6, 8.6, 4, 0, 19.4, 0, Math.PI / 4)
  for (let i = 0; i < 4; i++) {
    const d = k.at(0, 0, 0, (i * Math.PI) / 2)
    d.block(CREAM, 1.4, 1.5, 1.6, 0, 20.4, 3.3)
    d.cone(ROOF2, 1.0, 1.0, 4, 0, 21.9, 3.3, Math.PI / 4, 1, 1.15)
    b.neon.at(g.x, 0, g.z - 2, (i * Math.PI) / 2).box(WARM, 0.62, 0.8, 0.06, 0, 21.0, 4.13)
  }
  k.cyl(GOLD, 0.5, 0.32, 1.5, 8, 0, 27.6, 0)
  k.cone(GOLD, 0.3, 4.6, 8, 0, 29.1, 0)
  k.ball(GOLD, 0.36, 0, 30.1, 0, 8, 6)
  b.glows.add(g.x, 33.9, g.z - 2, 0xff4a3a, 1.4, 0.5)
  // 夜景：攒尖四条垂脊 + 檐口的灯珠
  const tz = g.z - 2
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2
    const cx = Math.cos(a) * 4.67 * Math.SQRT2
    const cz = Math.sin(a) * 4.67 * Math.SQRT2
    for (let j = 0; j <= 9; j++) {
      const t = j / 9
      b.glows.add(g.x + cx * (1 - t), 19.45 + 8.6 * t, tz + cz * (1 - t), 0xffe0a0, 0.55, t)
    }
  }
  for (let j = 0; j < 36; j++) {
    const side = Math.floor(j / 9)
    const t = ((j % 9) + 0.5) / 9 - 0.5
    const a = (side * Math.PI) / 2
    const lx = Math.cos(a) * 4.75 - Math.sin(a) * t * 9.5
    const lz = Math.sin(a) * 4.75 + Math.cos(a) * t * 9.5
    b.glows.add(g.x + lx, 19.45, tz + lz, 0xffe0a0, 0.5, j / 36)
  }
  // 立面泛光（夜间暖色洗墙：两门墩 + 牌匾所在的上檐，不罩住门洞）
  for (const f of [-1, 1]) {
    const ry = f > 0 ? 0 : Math.PI
    for (const s of [-1, 1]) b.pools.plane(0xe8b27e, 2.6, 11, g.x + s * 3.9, 5.5, tz + f * 4.53, ry, 0)
    // 匾额区洗墙压暗：「乐满地」灯箱自发光为主，洗墙只托底色。
    b.pools.plane(0xa48462, 10.5, 6.5, g.x, 11, tz + f * 4.84, ry, 0)
  }
  contactShadow(b.shadows, g.x, tz, 12, 11.5)

  // 实时钟针：南北两面 × 时针 / 分针，一个实例网格。
  const handGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const handMat = new THREE.MeshStandardMaterial({ color: 0x241f1c, metalness: 0.4, roughness: 0.45 })
  const hands = new THREE.InstancedMesh(handGeo, handMat, 4)
  hands.name = 'mld-clock-hands'
  hands.frustumCulled = false
  b.root.add(hands)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler(0, 0, 0, 'YXZ')
  const p = new THREE.Vector3()
  const s = new THREE.Vector3()
  let last = -1
  b.animators.push(() => {
    const h = env.hour
    if (Math.abs(h - last) < 1 / 240) return
    last = h
    const th = ((h % 12) / 12) * Math.PI * 2
    const tm = (h % 1) * Math.PI * 2
    let i = 0
    for (const f of [1, -1]) {
      for (const [ang, len, w, dz] of [[th, 1.15, 0.17, 0.06], [tm, 1.68, 0.1, 0.1]] as const) {
        e.set(0, f > 0 ? 0 : Math.PI, -ang)
        q.setFromEuler(e)
        p.set(g.x, 16.75, tz + f * (4.38 + dz))
        s.set(w, len, 0.04)
        m.compose(p, q, s)
        hands.setMatrixAt(i++, m)
      }
    }
    hands.instanceMatrix.needsUpdate = true
  })
  return hands
}

// ── 城墙、侧门、塔楼、彩虹拱 ─────────────────────────────────────────────

function wallsAndTurrets(b: ParkBuild): void {
  const g = MLD_PARK.gate
  const k = b.solid.gate.at(g.x, 0, g.z)
  for (const s of [-1, 1]) {
    // 内墙 4.8–8、侧门 8–12（拱）、外墙 12–16.2
    for (const [x0, x1] of [[4.8, 8], [12, 16.2]] as const) {
      const cx = s * (x0 + x1) / 2
      const w = x1 - x0
      k.block(STONE, w, 0.8, 2.0, cx, 0, -1)
      k.block(CREAM, w, 7, 1.8, cx, 0, -1)
      k.box(TERRA, w + 0.05, 0.32, 1.9, cx, 6.5, -1)
    }
    k.geo(CREAM, spandrel(4, 2.4, 4.6, 1.8), s * 10, 0, -1)
    k.block(CREAM, 4, 2.4, 1.8, s * 10, 4.6, -1)
    k.box(TERRA, 4.05, 0.32, 1.9, s * 10, 6.5, -1)
    for (const f of [-1, 1]) k.geo(TERRA, halfTorus(2.04, 0.12, 14), s * 10, 2.4, -1 + f * 0.92, f > 0 ? 0 : Math.PI)
    // 雉堞
    for (let x = 5.1; x < 16.1; x += 0.95) k.block(CREAM2, 0.55, 0.75, 1.8, s * x, 7, -1)
    // 侧门灯笼
    b.neon.box(WARM, 0.3, 0.42, 0.3, g.x + s * 10, 3.9, g.z - 1)
    b.glows.add(g.x + s * 10, 3.9, g.z - 1, WARM, 1.2, 0.4)

    // 塔楼
    const tx = s * 19.2
    k.cyl(STONE, 3.62, 3.55, 1.0, 18, tx, 0, 0)
    k.cyl(CREAM, 3.4, 3.25, 10.4, 18, tx, 1.0, 0)
    k.cyl(TERRA, 3.42, 3.4, 0.34, 18, tx, 7.6, 0)
    k.cyl(CREAM2, 3.25, 3.9, 0.85, 18, tx, 10.4, 0)
    k.cone(ROOF, 4.15, 8.2, 18, tx, 11.25, 0)
    k.cyl(GOLD, 0.22, 0.12, 1.0, 6, tx, 19.3, 0)
    k.ball(GOLD, 0.26, tx, 20.4, 0, 8, 6)
    k.cyl(IRON, 0.045, 0.045, 2.4, 5, tx, 20.6, 0)
    b.cloth.plane(s > 0 ? 0xd8433a : 0xf2c14a, 1.6, 1.0, g.x + tx + 0.82, 22.4, g.z, 0)
    for (const [a, y] of [[0, 4.6], [0.75, 4.6], [-0.75, 4.6], [0, 8.6], [Math.PI, 6.4]] as const) {
      const wx = tx + Math.sin(a) * 3.32
      const wz = Math.cos(a) * 3.32
      b.neon.at(g.x, 0, g.z).box(WARM, 0.62, 1.25, 0.08, wx, y, wz, a)
      k.box(TERRA, 0.82, 0.14, 0.24, tx + Math.sin(a) * 3.36, y + 0.7, Math.cos(a) * 3.36, a)
    }
    contactShadow(b.shadows, g.x + tx, g.z, 9, 9)
  }
  contactShadow(b.shadows, g.x - 10, g.z - 1, 12.5, 3.4)
  contactShadow(b.shadows, g.x + 10, g.z - 1, 12.5, 3.4)

  // 彩虹跑马拱：7 道色环 × 32 段，相位沿弧推进（夜里灯带向上「爬」）。
  // 拱面前移到 z = +4.45（塔楼最大半径 4.15 + 灯管 0.17 之外），起拱点抬到塔肩挑檐 y = 10.8，
  // 两端落在塔肩前的金色托台上，不再插进塔身。灯管截面 4 边（无光照材质，截面形状不可见）。
  const RZ = 4.45
  const RY = 10.8
  const SEG = 32
  const dim = new THREE.Color()
  for (let ri = 0; ri < 7; ri++) {
    const R = 19.2 + (3 - ri) * 0.34
    // 夜间跑马灯 gain 2.9 下原色会顶到白：顶点色压到 0.72，入夜仍是饱和彩虹。
    const c = dim.setHex(RAINBOW[ri]).multiplyScalar(0.72).getHex()
    for (let j = 0; j < SEG; j++) {
      b.chase.phase = (j / SEG) * 3 + ri * 0.05
      b.chase.geo(c, new THREE.TorusGeometry(R, 0.17, 4, 1, Math.PI / SEG), g.x, RY, g.z + RZ, 0, 0, (j * Math.PI) / SEG)
    }
  }
  for (const s of [-1, 1]) {
    // 塔肩托台（金色挑台 + 赭石牛腿），彩虹两端坐在台面上。
    k.box(GOLD, 2.7, 0.3, 1.7, s * 19.2, RY - 0.15, 3.75)
    k.box(TERRA, 1.6, 0.55, 1.0, s * 19.2, RY - 0.55, 3.55, 0, 0.35)
  }
  for (let j = 0; j <= 24; j++) {
    const a = (j / 24) * Math.PI
    const c = RAINBOW[j % 7]
    b.glows.add(g.x + Math.cos(a) * 20.4, RY + Math.sin(a) * 20.4, g.z + RZ, c, 0.7, j / 24)
  }
}

// ── 售票亭、检票花坛、迎宾花坛与景墙、围栏 ───────────────────────────────

function ticketBooth(b: ParkBuild, x: number, z: number, ry: number): void {
  const k = b.solid.gate.at(x, 0, z, ry)
  const n = b.neon.at(x, 0, z, ry)
  k.block(STONE, 5.6, 0.25, 4.6, 0, 0, 0)
  k.block(CREAM, 4.8, 2.9, 3.8, 0, 0.25, 0)
  k.block(TERRA, 4.9, 0.9, 3.9, 0, 0.25, 0)
  k.box(0xc9b48e, 4.4, 0.08, 0.5, 0, 1.2, 2.12)
  for (const wx of [-1.05, 1.05]) {
    n.box(0xffe2b0, 1.3, 1.05, 0.06, wx, 1.75, 1.92)
    k.box(IRON, 1.45, 0.07, 0.1, wx, 2.3, 1.94)
  }
  k.box(ROOF, 5.6, 0.32, 4.6, 0, 3.3, 0)
  k.box(GOLD, 5.7, 0.1, 4.7, 0, 3.1, 0)
  k.cone(ROOF2, 1.9, 2.0, 8, 0, 3.46, 0)
  k.ball(GOLD, 0.2, 0, 5.55, 0, 6, 4)
  // 红白条纹遮阳篷（布料，向外下斜）
  for (let i = 0; i < 8; i++) {
    b.cloth.at(x, 0, z, ry).plane(i % 2 ? 0xf4efe2 : 0xc8453a, 4.6 / 8, 0.95, -2.3 + (i + 0.5) * (4.6 / 8), 2.62, 2.35, 0, -0.95)
  }
  b.sign.at(x, 0, z, ry).geo(0xffffff, atlasGeo('tickets', 2.6), 0, 3.3, 2.31)
  b.glows.add(x + Math.sin(ry) * 2.6, 1.9, z + Math.cos(ry) * 2.6, 0xffe2b0, 1.1, 0.7)
  b.pools.at(x, 0, z, ry).plane(0xffd8a8, 6, 4.5, 0, 0.09, 3.4, 0, -Math.PI / 2)
  contactShadow(b.shadows, x, z, 7, 6, ry)
}

function welcomeBeds(b: ParkBuild): void {
  const k = b.solid.gate
  const g = MLD_PARK.gate
  // 检票口两侧长花坛
  for (const s of [-1, 1]) {
    k.block(STONE, 10.2, 0.45, 2.4, g.x + s * 11, 0, g.z + 12)
    k.box(0x4f3c2a, 9.8, 0.04, 2.0, g.x + s * 11, 0.42, g.z + 12)
  }
  // 迎宾花坛：石砌圆台 + 中央低矮金色浑天仪 + 北侧弧前景墙。
  // 浑天仪整体压到视平线（1.6 m）以下：从大道 / 到站点望去，横幅「欢迎光临 · 兴安灵湖乐满地」与正门「乐满地」匾都不被遮挡。
  const w = MLD_PARK.welcomeBed
  k.cyl(STONE, w.r, w.r, 0.5, 36, w.x, 0, w.z)
  k.cyl(0x4f3c2a, w.r - 0.3, w.r - 0.3, 0.02, 36, w.x, 0.46, w.z)
  k.cyl(STONE, 0.6, 0.48, 0.2, 10, w.x, 0.45, w.z)
  // 环心 1.1 m、半径 0.38：顶点 1.48 m < 视平线，底点 0.72 m 落在 0.65 m 的石墩上方。
  const PT = 0.65
  const AY = 1.1
  const AR = 0.38
  k.ball(GOLD, 0.12, w.x, AY, w.z, 8, 6)
  // 浑天仪：两道子午环 + 赤道环 + 黄道斜环（ry, rx）
  for (const [ry, rx] of [[0, 0], [Math.PI / 2, 0], [0, Math.PI / 2], [0.6, Math.PI / 2 + 0.41]] as const) {
    k.geo(GOLD, new THREE.TorusGeometry(AR, 0.03, 4, 18), w.x, AY, w.z, ry, rx)
  }
  k.cyl(GOLD, 0.035, 0.035, AY - AR - PT + 0.03, 5, w.x, PT, w.z)
  const mz = w.z - 4.9
  k.block(STONE, 8.4, 0.5, 0.85, w.x, 0.45, mz)
  k.block(0x5a6a62, 8.0, 2.3, 0.55, w.x, 0.95, mz)
  k.box(CREAM2, 8.4, 0.14, 0.75, w.x, 3.32, mz)
  for (const f of [-1, 1]) {
    b.sign.geo(0xffffff, atlasGeo('welcome', 7.6), w.x, 2.2, mz + f * 0.29, f > 0 ? 0 : Math.PI)
    // 横幅洗墙光减半（灯箱本身已自发光，叠满亮度会过曝）。
    b.pools.plane(0x9a8060, 9, 3.0, w.x, 2.2, mz + f * 0.31, f > 0 ? 0 : Math.PI, 0)
  }
  // 花坛外沿一圈暖色地灯：低矮铸铁灯柱 + 柔边光池（避开南北轴上的步道中线）。
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2
    const x = w.x + Math.cos(a) * (w.r + 0.45)
    const z = w.z + Math.sin(a) * (w.r + 0.45)
    k.cyl(IRON, 0.13, 0.15, 0.36, 6, x, 0, z)
    k.cyl(IRON, 0.16, 0.16, 0.05, 6, x, 0.5, z)
    b.neon.phase = i / 8
    b.neon.cyl(WARM, 0.11, 0.11, 0.14, 6, x, 0.36, z)
    b.glows.add(x, 0.45, z, 0xffc070, 0.55, i / 8)
    b.pools.plane(0xffb874, 4.2, 4.2, x, 0.08, z, 0, -Math.PI / 2)
    b.extra.push({ kind: 'circle', x, z, r: 0.18, label: 'welcome-uplight' })
  }
  contactShadow(b.shadows, w.x, w.z, 15, 15)
}

function fence(b: ParkBuild): void {
  const k: Kit = b.solid.common
  const g = MLD_PARK.gate
  const z = g.z - 1
  for (const s of [-1, 1]) {
    const x0 = 22.7
    const x1 = 217
    // 栅距 3.2 → 4.0、每格竖栅 3 → 2：两翼 190 m 围栏三角数约减三成，远看密度不变。
    const step = 4.0
    let last = x0
    for (let x = x0; x <= x1; x += step) {
      const px = g.x + s * x
      last = x
      const pier = Math.round((x - x0) / step) % 6 === 0
      if (pier) {
        k.block(STONE, 0.6, 2.3, 0.6, px, 0, z)
        k.box(CREAM2, 0.75, 0.14, 0.75, px, 2.37, z)
      } else {
        k.cyl(IRON, 0.07, 0.07, 2.05, 4, px, 0, z, Math.PI / 4, 0, 0, true)
        k.cone(GOLD, 0.11, 0.26, 4, px, 2.05, z, Math.PI / 4)
      }
      if (x + step > x1) break
      for (let i = 1; i <= 2; i++) k.box(IRON, 0.035, 1.5, 0.035, px + s * (i * step) / 3, 1.1, z)
    }
    // 上下横档：每格两根短档 → 每侧一根通长档（穿过石墩，墩身更宽看不见），两翼省约 2.2k 三角。
    for (const y of [1.85, 0.35]) k.box(IRON, last - x0, 0.07, 0.07, g.x + s * (x0 + last) / 2, y, z)
  }
}

// ── 返程站台 ────────────────────────────────────────────────────────────

function returnStop(b: ParkBuild): BusModel {
  const P = MLD_PARK
  const sh = P.returnShelter
  const k = b.solid.gate
  const n = b.neon
  // 候车亭：后墙（北面挂返程牌）、悬挑屋面、前柱、长椅、顶棚灯带
  const backZ = sh.z - 1.35
  k.block(IRON, 9.4, 0.25, 0.44, sh.x, 0, backZ)
  k.block(0x9fbcc0, 9.0, 2.35, 0.08, sh.x, 0.25, backZ)
  k.box(IRON, 9.4, 0.12, 0.46, sh.x, 2.66, backZ)
  for (const x of [-4.6, -1.5, 1.5, 4.6]) k.block(IRON, 0.12, 2.75, 0.44, sh.x + x, 0, backZ)
  k.box(0x1f5e50, 3.9, 2.05, 0.08, sh.x, 1.48, backZ - 0.27)
  b.sign.geo(0xffffff, atlasGeo('returnSign', 3.7), sh.x, 1.48, backZ - 0.32, Math.PI)
  k.box(0x2f6a5a, 10.2, 0.22, 3.9, sh.x, 2.96, sh.z + 0.4)
  k.box(GOLD, 10.3, 0.08, 4.0, sh.x, 2.82, sh.z + 0.4)
  n.box(WARM, 9.9, 0.07, 0.05, sh.x, 2.8, sh.z + 2.38)
  n.box(0xfff0d0, 8.6, 0.04, 0.18, sh.x, 2.76, sh.z + 0.5)
  for (const x of [-4.7, 4.7]) {
    k.cyl(IRON, 0.08, 0.08, 2.85, 8, sh.x + x, 0, sh.z + 1.4)
    b.extra.push({ kind: 'circle', x: sh.x + x, z: sh.z + 1.4, r: 0.12, label: 'return-shelter-post' })
  }
  k.box(0x8a6a48, 6.2, 0.1, 0.6, sh.x, 0.48, sh.z - 0.75)
  k.box(0x8a6a48, 6.2, 0.5, 0.08, sh.x, 0.78, sh.z - 1.02)
  for (const x of [-2.8, 0, 2.8]) k.block(IRON, 0.08, 0.43, 0.5, sh.x + x, 0, sh.z - 0.75)
  for (let i = 0; i < 5; i++) b.glows.add(sh.x - 4 + i * 2, 2.72, sh.z + 0.5, 0xfff0d0, 0.8, i / 5)
  b.pools.plane(0xfff0d0, 11, 5, sh.x, 0.1, sh.z + 0.5, 0, -Math.PI / 2)
  contactShadow(b.shadows, sh.x, sh.z + 0.3, 11, 4.6)
  // 站牌柱（双面返程牌）：放到候车亭东侧、车尾之外，不再挡大巴侧身「乐满地 MERRYLAND」字样。
  const px = sh.x + MLD_RETURN_PYLON_DX
  const pz = sh.z + 1.0
  k.block(0x1f5e50, 0.7, 3.7, 0.5, px, 0, pz)
  k.box(GOLD, 0.78, 0.1, 0.58, px, 3.72, pz)
  for (const f of [-1, 1]) {
    b.sign.geo(0xffffff, atlasGeo('returnSign', 1.5, 0.75), px, 2.95, pz + f * 0.26, f > 0 ? 0 : Math.PI)
    n.box(WARM, 0.05, 3.2, 0.05, px + f * 0.37, 1.85, pz + 0.26)
  }
  b.glows.add(px, 3.85, pz, 0xffc070, 0.9, 0.1)
  // 上车光圈：车门前地面金色呼吸环
  const door = returnDoorPoint()
  b.chase.phase = 0.25
  b.chase.geo(0xffc96a, new THREE.RingGeometry(0.82, 1.0, 40).rotateX(-Math.PI / 2), door.x, 0.11, door.z)
  b.chase.geo(0xffc96a, new THREE.RingGeometry(0.36, 0.44, 28).rotateX(-Math.PI / 2), door.x, 0.11, door.z)
  b.pools.plane(0xffc96a, 3.2, 3.2, door.x, 0.1, door.z, 0, -Math.PI / 2)

  // 常驻返程大巴：车门常开，车灯随昼夜。
  const bus = createBus()
  bus.group.position.set(P.returnBus.x, 0, P.returnBus.z)
  bus.group.rotation.y = P.returnBus.yaw
  bus.group.name = 'mld-return-bus'
  bus.setDoor(1)
  bus.setFade(1)
  bus.setWheelSpin(0)
  b.root.add(bus.group)
  let lastNight = -1
  b.animators.push((_t, _dt, night) => {
    if (Math.abs(night - lastNight) < 0.004) return
    lastNight = night
    bus.setLights(night, false)
  })
  return bus
}

export interface GateHandle {
  bus: BusModel
  hands: THREE.InstancedMesh
}

export function buildGate(b: ParkBuild): GateHandle {
  const hands = clockTower(b)
  wallsAndTurrets(b)
  for (const t of MLD_PARK.ticketBooths) ticketBooth(b, t.x, t.z, t.x < 0 ? Math.PI / 2 : -Math.PI / 2)
  welcomeBeds(b)
  fence(b)
  const bus = returnStop(b)
  return { bus, hands }
}
