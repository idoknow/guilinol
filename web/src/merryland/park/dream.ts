/**
 * 梦幻世界：72 m 摩天轮（A 字白钢支腿、双轮辋桁架、24 只直立吊舱、夜间彩虹辐条跑马 + 轮辋灯珠）、
 * 双层旋转木马（条纹伞顶、16 匹上下起伏的木马、灯珠檐口）、梦幻门牌。
 */
import * as THREE from 'three'
import { MLD_PARK } from '../contract.ts'
import { Bucket, GlowSet, Kit, glowMaterial, neonMaterial, solidMaterial } from '../kit.ts'
import { atlasGeo } from './atlas.ts'
import { contactShadow, type ParkBuild } from './build.ts'
import { ZONE_PLAZAS } from './landscape.ts'

const TAU = Math.PI * 2
const WHITE = 0xf3f1ea
const STEEL = 0xd8dde2
const GOLD = 0xd9a53f
const STONE = 0xb7ad9c
const RAINBOW = [0xff3b5c, 0xff8a2a, 0xffd23a, 0x4ade6a, 0x3ad2e8, 0x3a7bff, 0xb05aff] as const
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

// ── 摩天轮 ──────────────────────────────────────────────────────────────

function wheel(b: ParkBuild): void {
  const W = MLD_PARK.wheel
  const R = W.radius
  const group = new THREE.Group()
  group.name = 'mld-wheel'
  group.position.set(W.x, 0, W.z)
  group.rotation.y = W.yaw
  b.root.add(group)

  // 静态：A 字支腿、横撑、轴、基础、登舱台（进 dream 合批）
  const k = b.solid.dream.at(W.x, 0, W.z, W.yaw)
  const hubTop = W.hubY - 0.4
  const legAt = (t: number) => ({ x: W.legSpread + (1.0 - W.legSpread) * t, z: W.axleHalf + (2.4 - W.axleHalf) * t })
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.beam(WHITE, v(sx * W.legSpread, 0, sz * W.axleHalf), v(sx * 1.0, hubTop, sz * 2.4), 0.95, 0.95)
      k.block(STONE, 2.6, 0.6, 2.6, sx * W.legSpread, 0, sz * W.axleHalf)
    }
  }
  for (const sz of [-1, 1]) {
    for (const y of [11, 23]) {
      const p = legAt(y / hubTop)
      k.beam(WHITE, v(-p.x, y, sz * p.z), v(p.x, y, sz * p.z), 0.5, 0.5)
    }
    // X 形斜撑
    const p0 = legAt(11 / hubTop)
    const p1 = legAt(23 / hubTop)
    for (const sx of [-1, 1]) k.beam(STEEL, v(sx * p0.x, 11, sz * p0.z), v(-sx * p1.x, 23, sz * p1.z), 0.32, 0.32)
  }
  for (const sx of [-1, 1]) {
    for (const y of [11, 23]) {
      const p = legAt(y / hubTop)
      k.beam(STEEL, v(sx * p.x, y, -p.z), v(sx * p.x, y, p.z), 0.36, 0.36)
    }
  }
  k.cyl(0x9aa3ab, 0.6, 0.6, 5.6, 14, 0, W.hubY, -2.8, 0, Math.PI / 2)
  // 登舱台：底部吊舱地板约 2.4 m
  k.block(0xe9e2d4, 9.4, 2.3, 6.2, 0, 0, 0)
  k.box(0xc8b48a, 9.6, 0.12, 6.4, 0, 2.36, 0)
  for (let i = 0; i < 7; i++) k.block(0xe9e2d4, 3.2, 0.33 * (i + 1), 0.42, 0, 0, 6.2 / 2 + 3.0 - i * 0.42)
  for (const sx of [-1, 1]) {
    k.box(GOLD, 0.06, 0.06, 6.2, sx * 4.7, 3.3, 0)
    for (let i = 0; i < 5; i++) k.cyl(GOLD, 0.04, 0.04, 1.0, 4, sx * 4.7, 2.36, -2.8 + i * 1.4)
  }
  // 台阶两侧各一块站名牌（台阶挡住正中）
  for (const sx of [-1, 1]) b.sign.at(W.x, 0, W.z, W.yaw).geo(0xffffff, atlasGeo('wheel', 2.7), sx * 3.2, 1.25, 3.13)
  b.pools.at(W.x, 0, W.z, W.yaw).plane(0xffc9e8, 16, 12, 0, 0.1, 2, 0, -Math.PI / 2)
  contactShadow(b.shadows.at(W.x, 0, W.z, W.yaw), 0, 0, 34, 14)

  // 转子：双轮辋、辐条、桁架、轮毂（一份几何随 rotor 转）
  const rotor = new THREE.Group()
  rotor.position.y = W.hubY
  group.add(rotor)
  const rb = new Bucket()
  const rk = new Kit(rb)
  const nb = new Bucket()
  const nk = new Kit(nb)
  // 外轮辋 6×72 → 5×48（48 边形弦高仅 R·(1−cos(π/48)) ≈ 3 cm，地面仰视看不出棱）。
  for (const z of [-1.6, 1.6]) {
    rk.geo(WHITE, new THREE.TorusGeometry(R, 0.3, 5, 48), 0, 0, z)
    rk.geo(STEEL, new THREE.TorusGeometry(R - 3.2, 0.17, 4, 48), 0, 0, z)
  }
  const glows = new GlowSet()
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const a2 = a + TAU / 48
    for (const z of [-1.6, 1.6]) {
      rk.beam(WHITE, v(ca * 1.5, sa * 1.5, z * 0.75), v(ca * R, sa * R, z), 0.15, 0.15)
      // 内外轮辋之间的三角桁架
      rk.beam(STEEL, v(ca * (R - 3.2), sa * (R - 3.2), z), v(Math.cos(a2) * R, Math.sin(a2) * R, z), 0.1, 0.1)
      rk.beam(STEEL, v(Math.cos(a2) * R, Math.sin(a2) * R, z), v(Math.cos(a + TAU / 24) * (R - 3.2), Math.sin(a + TAU / 24) * (R - 3.2), z), 0.1, 0.1)
      // 灯带贴着辐条外侧走（辐条 z 从 0.75z 线性张到 z）
      nk.phase = i / 24
      const zr = (r: number) => z * (0.75 + (0.25 * (r - 1.5)) / (R - 1.5)) + Math.sign(z) * 0.11
      nk.beam(RAINBOW[i % 7], v(ca * 2.4, sa * 2.4, zr(2.4)), v(ca * (R - 0.6), sa * (R - 0.6), zr(R - 0.6)), 0.075, 0.075)
    }
    rk.beam(STEEL, v(ca * R, sa * R, -1.6), v(ca * R, sa * R, 1.6), 0.2, 0.2)
  }
  for (const z of [-1.6, 1.6]) {
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU
      glows.add(Math.cos(a) * (R + 0.38), Math.sin(a) * (R + 0.38), z, RAINBOW[Math.floor(i / 3) % 7], 0.7, i / 72)
    }
  }
  rk.cyl(0xb8c0c8, 1.7, 1.7, 3.6, 12, 0, 0, -1.8, 0, Math.PI / 2)
  for (const z of [-2.0, 1.8]) rk.cyl(GOLD, 2.3, 2.3, 0.22, 16, 0, 0, z, 0, Math.PI / 2)
  nk.phase = 0
  nk.geo(0xfff2c8, new THREE.TorusGeometry(2.6, 0.09, 4, 28), 0, 0, 2.06)
  nk.geo(0xfff2c8, new THREE.TorusGeometry(2.6, 0.09, 4, 28), 0, 0, -2.26)
  glows.add(0, 0, 2.3, 0xfff0c0, 3.4, 0)
  glows.add(0, 0, -2.5, 0xfff0c0, 3.4, 0.5)

  const rotorSolid = new THREE.Mesh(rb.build() ?? new THREE.BufferGeometry(), solidMaterial({ roughness: 0.45, metalness: 0.35 }))
  rotorSolid.name = 'mld-wheel-rotor'
  rotor.add(rotorSolid)
  const rotorNeon = neonMaterial({ speed: 0.55, chase: 0.75, day: 0.55, gain: 3.0 })
  b.lit.push(rotorNeon)
  const neonMesh = new THREE.Mesh(nb.build() ?? new THREE.BufferGeometry(), rotorNeon)
  neonMesh.name = 'mld-wheel-neon'
  rotor.add(neonMesh)
  const glowMat = glowMaterial()
  b.lit.push(glowMat)
  const pts = glows.build(glowMat)
  if (pts) {
    pts.name = 'mld-wheel-glows'
    rotor.add(pts)
  }

  // 吊舱：始终直立，实例化（舱体 + 夜间发光窗带两份）
  const cb = new Bucket()
  const ck = new Kit(cb)
  // 吊舱 12 → 10 段（×24 实例），舱窗同步 10 段。
  // 吊杆 / 下舱体 / 上腰带的端盖全被舱顶、舱窗（不透明）或底圈盖住 → open；
  // 舱顶由整球（下半球全埋在舱里）改为 0.64π 的穹顶：下沿半径 1.2·sin(0.64π) ≈ 1.085，
  // 小于腰带 10 边形的边心距 1.15·cos(18°) ≈ 1.094，下沿始终藏在腰带内。每舱省约 80 三角。
  ck.cyl(0x4a4f55, 0.07, 0.07, 1.05, 5, 0, -1.05, 0, 0, 0, 0, true)
  ck.cyl(0xffffff, 1.15, 1.15, 0.55, 10, 0, -2.95, 0, 0, 0, 0, true)
  ck.cyl(0xffffff, 1.15, 1.15, 0.35, 10, 0, -1.6, 0, 0, 0, 0, true)
  ck.geo(0xffffff, new THREE.SphereGeometry(1.2, 10, 2, 0, TAU, 0, Math.PI * 0.64).scale(1, 0.42, 1), 0, -1.25, 0)
  ck.cyl(0x4a4f55, 1.22, 1.22, 0.14, 10, 0, -3.06, 0)
  const cabins = new THREE.InstancedMesh(cb.build() ?? new THREE.BufferGeometry(), solidMaterial({ roughness: 0.4, metalness: 0.1 }), 24)
  cabins.name = 'mld-wheel-cabins'
  cabins.frustumCulled = false
  const wb = new Bucket()
  new Kit(wb).cyl(0xffffff, 1.13, 1.13, 0.86, 10, 0, -2.42, 0, 0, 0, 0, true)
  const winMat = new THREE.MeshStandardMaterial({ color: 0x2c3846, roughness: 0.12, metalness: 0.5, emissive: 0xffe2b8, emissiveIntensity: 0, side: THREE.DoubleSide })
  b.emissive.push({ mat: winMat, day: 0, night: 1.5 })
  const windows = new THREE.InstancedMesh(wb.build() ?? new THREE.BufferGeometry(), winMat, 24)
  windows.name = 'mld-wheel-windows'
  windows.frustumCulled = false
  const col = new THREE.Color()
  for (let i = 0; i < 24; i++) {
    col.setHSL(i / 24, 0.62, 0.72)
    cabins.setColorAt(i, col)
  }
  group.add(cabins, windows)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const p = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  const omega = TAU / 240
  b.animators.push(t => {
    const th = t * omega
    rotor.rotation.z = th
    for (let i = 0; i < 24; i++) {
      const a = th + (i / 24) * TAU
      p.set(Math.cos(a) * R, W.hubY + Math.sin(a) * R, 0)
      e.set(0, 0, 0.035 * Math.sin(t * 0.9 + i))
      q.setFromEuler(e)
      m.compose(p, q, one)
      cabins.setMatrixAt(i, m)
      windows.setMatrixAt(i, m)
    }
    cabins.instanceMatrix.needsUpdate = true
    windows.instanceMatrix.needsUpdate = true
  })
}

// ── 旋转木马 ────────────────────────────────────────────────────────────

function horseGeometry(): THREE.BufferGeometry {
  const hb = new Bucket()
  const k = new Kit(hb)
  // ×16 实例：身 9×6 → 8×5、头 8×6 → 7×5。
  k.ball(0xffffff, 0.55, 0, 0, 0, 8, 5, 0.55, 1, 0.42)
  k.beam(0xffffff, v(0.42, 0.12, 0), v(0.72, 0.62, 0), 0.26, 0.24)
  k.ball(0xffffff, 0.22, 0.86, 0.66, 0, 7, 5, 0.75, 1.3, 0.8)
  k.beam(0xc8506a, v(0.38, 0.25, 0), v(0.66, 0.72, 0), 0.08, 0.28)
  for (const [x, z, fx] of [[0.32, 0.12, 0.5], [0.32, -0.12, 0.22], [-0.34, 0.12, -0.2], [-0.34, -0.12, -0.5]] as const) {
    k.beam(0xffffff, v(x, -0.15, z), v(x + fx * 0.25, -0.62, z), 0.09, 0.09)
  }
  k.beam(0xe0c070, v(-0.5, 0.05, 0), v(-0.85, -0.35, 0), 0.08, 0.14)
  k.box(0xd9a53f, 0.42, 0.06, 0.48, 0, 0.3, 0)
  return hb.build() ?? new THREE.BufferGeometry()
}

function carousel(b: ParkBuild): void {
  const C = MLD_PARK.carousel
  const k = b.solid.dream.at(C.x, 0, C.z)
  // 静态：石台、台阶、檐口灯环
  // 转盘一族圆周 40 → 32 段（石台 / 台面 / 裙板 / 檐圈 / 内顶棚同步，棱线对齐）。
  k.cyl(STONE, C.r + 0.2, C.r + 0.35, 0.35, 32, 0, 0, 0)
  disc(b, C.x, C.z, C.r + 3.2)
  // 转盘
  const spin = new THREE.Group()
  spin.position.set(C.x, 0, C.z)
  spin.name = 'mld-carousel'
  b.root.add(spin)
  const sb = new Bucket()
  const sk = new Kit(sb)
  sk.cyl(0xc9a06a, C.r, C.r, 0.14, 32, 0, 0.35, 0)
  sk.cyl(0xa83a4a, C.r + 0.05, C.r + 0.05, 0.22, 32, 0, 0.26, 0, 0, 0, 0, true)
  sk.cyl(0xe9dcc0, 1.1, 1.0, 5.0, 16, 0, 0.49, 0)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU
    sk.box(0xc8a24a, 0.5, 4.2, 0.06, Math.sin(a) * 1.08, 2.8, Math.cos(a) * 1.08, a)
  }
  // 条纹伞顶：16 瓣交替色
  const roofH = 2.9
  for (let i = 0; i < 16; i++) {
    const g = new THREE.ConeGeometry(C.r + 0.6, roofH, 2, 1, true, (i / 16) * TAU, TAU / 16).translate(0, roofH / 2, 0)
    sk.geo(i % 2 ? 0xfff3e0 : 0xe2506e, g, 0, 5.45, 0)
  }
  sk.cyl(0xe9dcc0, C.r + 0.6, C.r + 0.6, 0.12, 32, 0, 5.38, 0)
  // 垂幔（扇贝檐；扁片 6×4 → 6×3）
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * TAU
    sk.ball(i % 2 ? 0xffd23a : 0x6ac8e8, 0.36, Math.sin(a) * (C.r + 0.55), 5.2, Math.cos(a) * (C.r + 0.55), 6, 3, 0.7, 1, 0.35)
  }
  // 顶塔
  sk.cyl(0xe2506e, 0.9, 0.7, 0.9, 12, 0, 8.3, 0)
  sk.cone(0xfff3e0, 0.95, 1.2, 12, 0, 9.2, 0)
  sk.ball(GOLD, 0.25, 0, 10.55, 0, 8, 6)
  // 内顶棚（朝下的圆盘：伞顶是单面锥，从下面看要有天花）
  sk.geo(0x6a3a6a, new THREE.CircleGeometry(C.r + 0.4, 32).rotateX(Math.PI / 2), 0, 5.36, 0)
  // 铜杆（木马沿杆上下滑动）
  for (let i = 0; i < 16; i++) {
    const ring = i % 2
    const a = (Math.floor(i / 2) / 8) * TAU + ring * (TAU / 16)
    const rr = ring ? 4.2 : 6.6
    sk.cyl(GOLD, 0.04, 0.04, 4.9, 6, Math.sin(a) * rr, 0.49, Math.cos(a) * rr)
  }
  const spinMesh = new THREE.Mesh(sb.build() ?? new THREE.BufferGeometry(), solidMaterial({ roughness: 0.6 }))
  spinMesh.name = 'mld-carousel-spin'
  spin.add(spinMesh)
  // 16 匹木马，两圈
  const horses = new THREE.InstancedMesh(horseGeometry(), solidMaterial({ roughness: 0.35, metalness: 0.05 }), 16)
  horses.name = 'mld-carousel-horses'
  horses.frustumCulled = false
  const hc = new THREE.Color()
  const tints = [0xffffff, 0xf8e6c8, 0xf5c8d8, 0xc8e4f8]
  for (let i = 0; i < 16; i++) horses.setColorAt(i, hc.setHex(tints[i % 4]))
  spin.add(horses)
  // 檐口灯环 + 灯珠 + 内部暖光（转动对称，留在静态桶里）
  b.chase.phase = 0
  b.chase.geo(0xffe6a0, new THREE.TorusGeometry(C.r + 0.68, 0.06, 4, 40).rotateX(Math.PI / 2), C.x, 5.44, C.z)
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU
    b.glows.add(C.x + Math.sin(a) * (C.r + 0.68), 5.44, C.z + Math.cos(a) * (C.r + 0.68), i % 2 ? 0xffe6a0 : 0xffb0c8, 0.55, i / 40)
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU
    b.glows.add(C.x + Math.sin(a) * (C.r - 0.5), 5.1, C.z + Math.cos(a) * (C.r - 0.5), 0xfff0d0, 0.45, i / 16)
  }
  b.pools.plane(0xffd8b8, 22, 22, C.x, 0.5, C.z, 0, -Math.PI / 2)
  contactShadow(b.shadows, C.x, C.z, 21, 21)

  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const p = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  const up = new THREE.Vector3(0, 1, 0)
  b.animators.push(t => {
    spin.rotation.y = -t * (TAU / 28)
    for (let i = 0; i < 16; i++) {
      const ring = i % 2
      const a = (Math.floor(i / 2) / 8) * TAU + ring * (TAU / 16)
      const rr = ring ? 4.2 : 6.6
      const bob = 1.45 + 0.32 * Math.sin(t * 2.2 + i * 1.3)
      p.set(Math.sin(a) * rr, bob, Math.cos(a) * rr)
      // 马头朝切向（逆时针前进方向）
      q.setFromAxisAngle(up, a + Math.PI)
      m.compose(p, q, one)
      horses.setMatrixAt(i, m)
    }
    horses.instanceMatrix.needsUpdate = true
  })
}

function disc(b: ParkBuild, x: number, z: number, r: number): void {
  const g = new THREE.CircleGeometry(r, 48)
  g.rotateX(-Math.PI / 2)
  b.pave.geo(0xe8d8cc, g, x, 0.075, z)
}

// ── 门牌、小品 ──────────────────────────────────────────────────────────

function dreamGate(b: ParkBuild): void {
  const P = ZONE_PLAZAS.dream
  if (!P) return
  const W = MLD_PARK.wheel
  disc(b, W.x, W.z, 12)
  // 广场入口（朝灵湖一侧）彩色双柱门牌
  const th = Math.atan2(P.z - -30, P.x)
  const gx = P.x - Math.cos(th) * (P.r - 1.5)
  const gz = P.z - Math.sin(th) * (P.r - 1.5)
  const ry = Math.atan2(-Math.cos(th), -Math.sin(th))
  const k = b.solid.dream.at(gx, 0, gz, ry)
  for (const s of [-1, 1]) {
    k.cyl(0xfbe9ff, 0.32, 0.28, 5.2, 12, s * 3.2, 0, 0)
    k.ball(0xffc9e8, 0.5, s * 3.2, 5.5, 0, 8, 6)
    b.extra.push({ kind: 'circle', x: gx + s * 3.2 * Math.cos(ry), z: gz - s * 3.2 * Math.sin(ry), r: 0.4, label: 'dream-gate-post' })
  }
  k.box(0x5b3f8c, 6.8, 1.6, 0.2, 0, 4.4, 0)
  for (const f of [-1, 1]) b.sign.at(gx, 0, gz, ry).geo(0xffffff, atlasGeo('dream', 6.4, 1.6), 0, 4.4, f * 0.11, f > 0 ? 0 : Math.PI)
  // 门拱灯带：跑马桶（增益 2.9）里的浅粉会削顶成刺眼白弧 → 改走常亮桶、暖金色、48 段圆滑弧；
  // 沿弧光点改暖金 / 柔粉交替，尺寸收小。
  b.neon.phase = 0.4
  b.neon.geo(0xc89a52, new THREE.TorusGeometry(3.5, 0.08, 4, 48, Math.PI), gx, 4.4, gz, ry)
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI
    b.glows.add(gx + Math.cos(a) * 3.5 * Math.cos(ry), 4.4 + Math.sin(a) * 3.5, gz - Math.cos(a) * 3.5 * Math.sin(ry), i % 2 ? 0xffb8d8 : 0xffc878, 0.5, i / 10)
  }
  // 广场彩色气球摊 + 路灯
  for (let i = 0; i < 3; i++) {
    const a = th + Math.PI * 0.6 + i * 0.5
    const x = P.x + Math.cos(a) * (P.r - 4)
    const z = P.z + Math.sin(a) * (P.r - 4)
    const bk = b.solid.dream.at(x, 0, z)
    bk.cyl(0x8a6a48, 0.05, 0.05, 2.2, 5, 0, 0, 0)
    for (let j = 0; j < 7; j++) {
      const ba = (j / 7) * TAU
      // 21 只气球 8×6 → 6×4（Ø0.64 的小球，省约 0.9k 三角）
      bk.ball(RAINBOW[(i * 2 + j) % 7], 0.32, Math.cos(ba) * 0.4, 2.6 + (j % 3) * 0.28, Math.sin(ba) * 0.4, 6, 4, 1.2)
    }
    b.extra.push({ kind: 'circle', x, z, r: 0.5, label: 'balloons' })
  }
}

export function buildDream(b: ParkBuild): void {
  wheel(b)
  carousel(b)
  dreamGate(b)
}
