/**
 * IDOK-644 V1 抢绣球场景件（L2 · THREE）。
 *
 * 静态 1 网格（cutout 槽，绸带要双面）：彩楼（石台 · 朱红四柱 · 琉璃绿歇山顶 · 翘角 · 檐底橘红 · 栏杆 · 绣球花篮 · 垂绸）、
 * 鼓架、场地朱红虚线圈。动态 2 网格：飞行中的绣球、落点圈（收拢圈 → 进窗口变粗实圈）。
 * 色值只取 style/palette.ts（china 色板 + 正门金 / 闸机黄）；不投影、不进倒影层。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldCircleObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { XIUQIU, type XiuqiuCourt, type XiuqiuFx, type XiuqiuGame } from './rules.ts'

const CN = MLD_LAND_PALETTE.china
const GOLD = MLD_LAND_PALETTE.gate.accent[1]
const BRIGHT = MLD_LAND_PALETTE.gate.accent[2]
const RED = CN.primary[0]
const STONE = CN.primary[1]
const WHITE = CN.primary[3]
const GLAZE = CN.roof[0]
const RIDGE = CN.roof[2]
const EAVE = CN.accent[0]
const SILK = CN.accent[2]
const BALL = CN.accent[3]
const WOOD = CN.roof[1]

/** 旁听口（园区彩蛋只读）：场上此刻有没有开局。只写不读，不影响本游戏任何行为。 */
export const xiuqiuTap = { live: false }

export interface XiuqiuView {
  readonly group: THREE.Group
  readonly triangles: number
  /** 彩楼 / 鼓架碰撞（世界坐标）。 */
  readonly obstacles: readonly MldCircleObstacle[]
  /** 每帧：绣球、落点圈跟着本局走；game = null 时只剩静物。 */
  step(game: XiuqiuGame | null, dt: number): void
  fx(fx: XiuqiuFx, game: XiuqiuGame): void
  dispose(): void
}

/** 绣球：彩球 + 两条金绸带 + 坠穗（单独网格，原点在球心）。 */
function ballGeo(k: Kit, mobile: boolean): void {
  k.ball(BALL, 0.2, 0, 0, 0, mobile ? 8 : 10, mobile ? 6 : 7)
  k.box(GOLD, 0.42, 0.05, 0.05, 0, 0, 0)
  k.box(GOLD, 0.05, 0.05, 0.42, 0, 0, 0)
  k.box(SILK, 0.05, 0.5, 0.02, 0.06, -0.42, 0, 0, 0, 0.2)
  k.box(GOLD, 0.05, 0.42, 0.02, -0.06, -0.38, 0, 0, 0, -0.25)
}

/** 彩楼：局部 +z 朝场心，原点在石台前沿中点下方地面。 */
function rack(k: Kit, mobile: boolean): void {
  const seg = mobile ? 6 : 8
  k.block(STONE, 2.8, 0.36, 1.8, 0, 0, 0)
  k.block(WHITE, 2.9, 0.06, 1.9, 0, 0.36, 0)
  // 四柱 + 柱础
  for (const x of [-1.1, 1.1]) {
    for (const z of [-0.6, 0.6]) {
      k.cyl(STONE, 0.2, 0.18, 0.18, seg, x, 0.42, z)
      k.cyl(RED, 0.12, 0.12, 3.6, seg, x, 0.6, z)
    }
  }
  // 额枋（檐底橘红）+ 雀替金
  for (const z of [-0.6, 0.6]) {
    k.box(EAVE, 2.6, 0.24, 0.2, 0, 4.0, z)
    k.box(GOLD, 2.3, 0.06, 0.22, 0, 3.84, z)
  }
  for (const x of [-1.1, 1.1]) k.box(EAVE, 0.2, 0.24, 1.4, x, 4.0, 0)
  // 歇山顶：两坡琉璃绿 + 青灰正脊 + 四角翘
  const pitch = 0.5
  for (const s of [-1, 1]) k.box(GLAZE, 3.4, 0.12, 1.25, 0, 4.48, s * 0.52, 0, s * pitch)
  k.box(RIDGE, 3.3, 0.16, 0.16, 0, 4.78, 0)
  for (const x of [-1.6, 1.6]) k.box(RIDGE, 0.14, 0.3, 0.14, x, 4.86, 0)
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) k.cone(EAVE, 0.09, 0.42, 4, x * 1.68, 4.12, z * 0.95, 0, 1, 1)
  }
  // 绣楼栏杆（前沿 2.6 m 高处）+ 栏板
  k.box(RED, 2.2, 0.08, 0.08, 0, 2.7, 0.75)
  k.box(EAVE, 2.2, 0.06, 0.06, 0, 2.3, 0.75)
  for (let i = 0; i < 7; i++) k.box(RED, 0.05, 0.4, 0.05, -0.96 + i * 0.32, 2.3, 0.75)
  k.block(WOOD, 2.2, 0.12, 1.4, 0, 2.18, 0.05)
  // 花篮 + 待抛的三只绣球
  k.cyl(WOOD, 0.26, 0.36, 0.34, seg, 0.55, 2.3, 0.45)
  for (const [x, z] of [[0.45, 0.4], [0.66, 0.5], [0.55, 0.3]] as const) k.ball(BALL, 0.17, x, 2.72, z, 8, 6)
  k.box(GOLD, 0.3, 0.05, 0.05, 0.55, 2.86, 0.42)
  // 额枋下垂绸（双面）
  const silks = [-0.8, -0.3, 0.3, 0.8]
  silks.forEach((x, i) => k.plane(i % 2 ? SILK : BALL, 0.16, 1.1, x, 3.33, 0.71))
  if (!mobile) {
    for (const x of [-1.25, 1.25]) k.plane(GOLD, 0.12, 0.9, x, 3.43, 0.71)
  }
}

/** 鼓架：三脚木架 + 朱红鼓身 + 白鼓面。 */
function drum(k: Kit, mobile: boolean): void {
  const seg = mobile ? 8 : 12
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    k.beam(WOOD, new THREE.Vector3(Math.sin(a) * 0.42, 0, Math.cos(a) * 0.42), new THREE.Vector3(Math.sin(a) * 0.22, 0.72, Math.cos(a) * 0.22), 0.06)
  }
  k.cyl(RED, 0.42, 0.42, 0.42, seg, 0, 0.7, 0)
  k.cyl(WHITE, 0.4, 0.4, 0.02, seg, 0, 1.12, 0)
  k.cyl(GOLD, 0.43, 0.43, 0.04, seg, 0, 0.72, 0)
  k.cyl(GOLD, 0.43, 0.43, 0.04, seg, 0, 1.06, 0)
  k.beam(WOOD, new THREE.Vector3(0.1, 1.16, 0), new THREE.Vector3(0.45, 1.3, 0.12), 0.04)
}

/** 场地虚线圈：mobile 少几段。 */
function courtRing(k: Kit, court: XiuqiuCourt, y: number, mobile: boolean): void {
  const n = mobile ? 12 : 18
  const arc = ((Math.PI * 2) / n) * 0.6
  for (let i = 0; i < n; i++) {
    const g = new THREE.RingGeometry(court.r - 0.09, court.r + 0.09, 3, 1, (i / n) * Math.PI * 2, arc)
    k.geo(RED, g, court.at[0], y, court.at[1], 0, -Math.PI / 2)
  }
}

export function createXiuqiuView(toon: ToonSet, tier: MldTier, court: XiuqiuCourt): XiuqiuView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'game:xiuqiu'

  const sb = new Bucket()
  const k = new Kit(sb)
  const gy = groundHeight(court.at[0], court.at[1])
  const rx = court.rack[0]
  const rz = court.rack[1]
  const ry = Math.atan2(court.at[0] - rx, court.at[1] - rz)
  rack(k.at(rx, groundHeight(rx, rz), rz, ry), mobile)
  // 鼓架在彩楼右前侧
  const side = ry + Math.PI / 2
  const dx = rx + Math.sin(ry) * 0.9 + Math.sin(side) * 2.4
  const dz = rz + Math.cos(ry) * 0.9 + Math.cos(side) * 2.4
  drum(k.at(dx, groundHeight(dx, dz), dz, ry), mobile)
  courtRing(k, court, gy + 0.035, mobile)
  const sg = sb.build()!
  const stat = new THREE.Mesh(sg, toon.slot('cutout', sg))
  stat.name = 'xiuqiu:static'
  stat.matrixAutoUpdate = false
  stat.updateMatrix()
  group.add(stat)

  const bb = new Bucket()
  ballGeo(new Kit(bb), mobile)
  const bg = bb.build()!
  const ball = new THREE.Mesh(bg, toon.slot('toon', bg))
  ball.name = 'xiuqiu:ball'
  ball.visible = false
  group.add(ball)

  // 落点圈：thin = 收拢中，hot = 进可接窗口（粗实圈）。单位半径，按 catchR 缩放。
  const mb = new Bucket()
  const mk = new Kit(mb)
  mk.geo(BRIGHT, new THREE.RingGeometry(0.9, 1, mobile ? 24 : 32, 1), 0, 0, 0, 0, -Math.PI / 2)
  const mg = mb.build()!
  const mark = new THREE.Mesh(mg, toon.slot('toon', mg))
  mark.name = 'xiuqiu:mark'
  mark.visible = false
  group.add(mark)
  const hb = new Bucket()
  const hk = new Kit(hb)
  hk.geo(BRIGHT, new THREE.RingGeometry(0.55, 1, mobile ? 24 : 32, 1), 0, 0, 0, 0, -Math.PI / 2)
  const hg = hb.build()!
  const hot = new THREE.Mesh(hg, toon.slot('toon', hg))
  hot.name = 'xiuqiu:hot'
  hot.visible = false
  group.add(hot)

  for (const m of [stat, ball, mark, hot]) {
    m.castShadow = false
    m.receiveShadow = false
  }

  /** 接住后绣球举在接球人头顶一会儿。 */
  let held: { id: string; left: number } | null = null
  let spin = 0

  const obstacles: MldCircleObstacle[] = [
    { kind: 'circle', x: rx, z: rz, r: 1.6, label: 'xiuqiu-rack' },
    { kind: 'circle', x: dx, z: dz, r: 0.5, label: 'xiuqiu-drum' },
  ]

  return {
    group,
    triangles: triangleCount(group),
    obstacles,
    step(game, dt) {
      xiuqiuTap.live = !!game
      spin += dt * 7
      const b = game?.ball() ?? null
      const m = game?.mark() ?? null
      if (held && game) {
        held.left -= dt
        const p = game.pos(held.id)
        if (held.left <= 0 || !p) held = null
        else {
          ball.visible = true
          ball.position.set(p.x, groundHeight(p.x, p.z) + 2.05 + Math.sin(spin) * 0.04, p.z)
          ball.rotation.set(0, spin * 0.3, 0)
        }
      }
      if (!held) {
        ball.visible = !!b
        if (b) {
          ball.position.set(b.x, b.y + groundHeight(b.x, b.z), b.z)
          ball.rotation.set(spin * 0.6, spin, 0)
        }
      }
      if (m) {
        const y = groundHeight(m.x, m.z) + 0.05
        const r = XIUQIU.catchR * (1 + 1.6 * (1 - m.k))
        mark.visible = !m.hot
        hot.visible = m.hot
        mark.position.set(m.x, y, m.z)
        mark.scale.set(r, 1, r)
        hot.position.set(m.x, y + 0.005, m.z)
        hot.scale.set(XIUQIU.catchR, 1, XIUQIU.catchR)
      } else {
        mark.visible = false
        hot.visible = false
      }
      if (!game) held = null
    },
    fx(fx) {
      if (fx.kind === 'catch') held = { id: fx.id, left: 1.1 }
    },
    dispose() {
      group.removeFromParent()
    },
  }
}
