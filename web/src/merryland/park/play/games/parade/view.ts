/**
 * IDOK-644 V1 跟彩车场景件（L2 · THREE）。
 *
 * 彩车 1 网格（toon 槽，整车跟着 group 变换走）：水鸭蓝糖条裙边 + 鹅黄车台；车尾粉紫城堡（主塔 · 两座小塔 · 城垛），
 *   车头鼓台上坐一只灰蓝小象（象鼻山），鼻子卷着三只气球。
 * 夜灯 1 网格（night 槽，桌面档）：车台一圈灯珠 + 城堡窗；移动档灯珠减半并进彩车网格（2 DC），记夜灯标记、入夜同样亮（kits/night-lamp.ts）。
 * 圈 1 网格（InstancedMesh）：路面队形圈（空 = 冰雪白，C 位 = 明黄，有人 = 粉红，自己 = 天蓝）+ 到站彩纸（同一个圈几何缩小翻飞）。
 * 色值只取 style/palette.ts（dream 色板）；不投影。碰撞不登记（彩车会动，宿主按车身把人推开）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { lampKit, lightLamps } from '../../../kits/night-lamp.ts'
import { PARADE, type ParadeFx } from './rules.ts'

const DR = MLD_LAND_PALETTE.dream
const YELLOW = DR.primary[0]
const LILAC = DR.primary[1]
const SKY = DR.primary[2]
const TEAL = DR.primary[3]
const SCALE = DR.roof[0]
const PLUM = DR.roof[1]
const RED = DR.accent[1]
const GOLD = DR.accent[3]
const PINK = DR.accent[4]
const ELE = DR.accent[5]
const SNOW = DR.accent[6]

/** 圈：内外半径（米）、彩纸片数上限。 */
const RING_IN = 0.56
const RING_OUT = 0.72
const CONFETTI = { desktop: 48, mobile: 24 } as const
/** 彩纸 = 圈缩小到约 0.55 m 直径的小彩环（再小隔 10 m 就看不见）。 */
const CONF_SCALE = 0.38
/** 原地调头角速度（rad/s）。 */
const TURN_RATE = 1.4

export interface ParadeRing {
  readonly x: number
  readonly z: number
  readonly c: boolean
  readonly held: boolean
  readonly mine: boolean
}

export interface ParadeShow {
  /** 彩车车心与朝向（atan2(hx, hz)）。 */
  readonly x: number
  readonly z: number
  readonly yaw: number
  readonly rings: readonly ParadeRing[]
}

export interface ParadeView {
  readonly group: THREE.Group
  readonly triangles: number
  step(dt: number, show: ParadeShow): void
  fx(fx: ParadeFx): void
  /** 清掉彩纸 / 闪光（回大厅）。 */
  clear(): void
  /** verify：彩车实际朝向、可见圈数、空中彩纸数。 */
  probe(): { yaw: number; rings: number; confetti: number }
  dispose(): void
}

/** 车台：糖条裙边 + 车台 + 四轮。 */
function chassis(k: Kit, mobile: boolean): void {
  const L = PARADE.floatHL * 2
  const W = PARADE.floatHW * 2
  const seg = mobile ? 6 : 10
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) k.cyl(PLUM, 0.27, 0.27, 0.16, seg, sx * (W / 2 - 0.12), 0.27, sz * (L / 2 - 0.75), 0, 0, Math.PI / 2)
  k.block(TEAL, W - 0.16, 0.5, L - 0.16, 0, 0.08, 0)
  // 裙边糖条（两侧竖条 + 前后各三条）
  const step = mobile ? 0.9 : 0.6
  for (let z = -L / 2 + 0.4; z <= L / 2 - 0.3; z += step) for (const s of [-1, 1]) k.box(PINK, 0.02, 0.5, 0.2, s * (W / 2 - 0.07), 0.33, z)
  for (const s of [-1, 1]) for (const x of [-0.8, 0, 0.8]) k.box(PINK, 0.2, 0.5, 0.02, x, 0.33, s * (L / 2 - 0.07))
  k.block(YELLOW, W, 0.14, L, 0, 0.58, 0)
  k.block(SNOW, W + 0.04, 0.05, L + 0.04, 0, 0.56, 0)
}

/** 车尾城堡（局部 z < 0）：城门朝后，跟游的人一路看着城门与塔窗。 */
const TOWER_Z = -1.75
const WALL_Z = -2.5
function castle(k: Kit, mobile: boolean): void {
  const seg = mobile ? 8 : 12
  k.block(LILAC, 2.2, 0.32, 2.1, 0, 0.72, TOWER_Z)
  // 主塔 + 鱼鳞蓝尖顶 + 金顶珠 + 旗
  k.cyl(LILAC, 0.5, 0.46, 1.85, seg, 0, 1.04, TOWER_Z)
  k.cyl(SNOW, 0.54, 0.54, 0.1, seg, 0, 2.86, TOWER_Z)
  k.cone(SCALE, 0.62, 1.05, seg, 0, 2.96, TOWER_Z)
  k.ball(GOLD, 0.08, 0, 4.03, TOWER_Z, 6, 4)
  k.box(PLUM, 0.03, 0.5, 0.03, 0, 4.3, TOWER_Z)
  k.box(RED, 0.02, 0.2, 0.36, 0, 4.44, TOWER_Z - 0.19)
  // 两座小塔
  for (const s of [-1, 1]) {
    k.cyl(SNOW, 0.28, 0.26, 1.3, seg, s * 0.82, 1.04, WALL_Z)
    k.cone(PINK, 0.36, 0.72, seg, s * 0.82, 2.34, WALL_Z)
    k.ball(GOLD, 0.05, s * 0.82, 3.08, WALL_Z, 5, 3)
  }
  // 城墙 + 城垛 + 门洞（朝后）
  k.block(SNOW, 1.36, 0.78, 0.3, 0, 1.04, WALL_Z)
  for (const x of [-0.5, -0.17, 0.17, 0.5]) k.block(SNOW, 0.2, 0.16, 0.3, x, 1.82, WALL_Z)
  k.box(PLUM, 0.42, 0.5, 0.04, 0, 1.29, WALL_Z - 0.16)
  k.cyl(PLUM, 0.21, 0.21, 0.04, mobile ? 6 : 10, 0, 1.54, WALL_Z - 0.18, 0, Math.PI / 2)
  // 塔窗窗框（前后各一；亮窗在夜灯桶）
  for (const s of [-1, 1]) k.box(PLUM, 0.24, 0.34, 0.04, 0, 2.3, TOWER_Z + s * 0.5)
}

/** 车头鼓台 + 小象 + 气球（局部 z > 0）。 */
function elephant(k: Kit, mobile: boolean): void {
  const seg = mobile ? 8 : 14
  const bw = mobile ? 9 : 12
  const bh = mobile ? 6 : 9
  const z0 = 1.25
  // 鼓台：红身 + 金箍
  k.cyl(RED, 0.78, 0.78, 0.34, seg, 0, 0.72, z0)
  for (const y of [0.72, 1.02]) k.cyl(GOLD, 0.8, 0.8, 0.04, seg, 0, y, z0)
  // 身子（坐姿，微前倾）+ 鞍毯
  k.ball(ELE, 0.56, 0, 1.56, z0 - 0.08, bw, bh, 0.95, 1, 1.08)
  k.box(PINK, 0.86, 0.06, 0.62, 0, 2.04, z0 - 0.2, 0, -0.12)
  k.box(GOLD, 0.9, 0.04, 0.05, 0, 2.03, z0 + 0.12, 0, -0.12)
  // 前腿 + 脚趾
  for (const s of [-1, 1]) {
    k.cyl(ELE, 0.15, 0.13, 0.52, mobile ? 6 : 8, s * 0.24, 1.06, z0 + 0.38)
    k.ball(SNOW, 0.05, s * 0.24, 1.08, z0 + 0.53, 5, 3)
  }
  // 头 + 耳朵（外灰蓝、里粉）+ 眼睛 + 小金冠
  const hy = 2.22
  const hz = z0 + 0.36
  k.ball(ELE, 0.43, 0, hy, hz, bw, bh)
  for (const s of [-1, 1]) {
    k.ball(ELE, 0.34, s * 0.46, hy + 0.04, hz - 0.12, mobile ? 8 : 10, mobile ? 5 : 7, 1.05, 1, 0.24)
    k.ball(PINK, 0.24, s * 0.48, hy + 0.04, hz - 0.05, mobile ? 6 : 8, mobile ? 4 : 5, 1.05, 1, 0.14)
    k.ball(PLUM, 0.055, s * 0.17, hy + 0.1, hz + 0.37, 5, 3)
  }
  k.cone(GOLD, 0.16, 0.24, mobile ? 5 : 6, 0, hy + 0.38, hz - 0.04)
  // 鼻子：从嘴前往前下垂再卷起（四段渐细）
  const trunk = [
    new THREE.Vector3(0, hy - 0.12, hz + 0.36),
    new THREE.Vector3(0, hy - 0.36, hz + 0.6),
    new THREE.Vector3(0, hy - 0.3, hz + 0.86),
    new THREE.Vector3(0, hy - 0.02, hz + 1.0),
    new THREE.Vector3(0, hy + 0.26, hz + 0.96),
  ]
  const th = [0.19, 0.16, 0.13, 0.11]
  for (let i = 0; i < 4; i++) k.beam(ELE, trunk[i], trunk[i + 1], th[i])
  // 气球：鼻尖卷着三根线
  const tip = trunk[4]
  const balloons: [number, number, number, number][] = [
    [-0.32, 1.05, 0.05, PINK],
    [0.3, 1.2, -0.08, SKY],
    [0.02, 1.45, 0.18, GOLD],
  ]
  for (const [dx, dy, dz, c] of balloons) {
    const top = new THREE.Vector3(tip.x + dx, tip.y + dy, tip.z + dz)
    k.beam(SNOW, tip, top, 0.012)
    k.ball(c, 0.25, top.x, top.y + 0.27, top.z, mobile ? 8 : 10, mobile ? 6 : 7, 1.15)
  }
}

/** 灯珠：沿车台沿一圈 + 城堡亮窗。 */
function bulbs(k: Kit, mobile: boolean): void {
  const L = PARADE.floatHL * 2
  const W = PARADE.floatHW * 2
  const gap = mobile ? 0.9 : 0.45
  const y = 0.6
  const put = (x: number, z: number, i: number) => k.ball(i % 2 ? GOLD : SNOW, 0.05, x, y, z, 5, 3)
  let i = 0
  for (let z = -L / 2; z <= L / 2 + 1e-6; z += gap) for (const s of [-1, 1]) put((s * (W + 0.06)) / 2, z, i++)
  for (let x = -W / 2 + gap; x < W / 2 - 1e-6; x += gap) for (const s of [-1, 1]) put(x, (s * (L + 0.06)) / 2, i++)
  for (const s of [-1, 1]) k.box(GOLD, 0.16, 0.25, 0.03, 0, 2.3, TOWER_Z + s * 0.53)
  k.box(GOLD, 0.32, 0.38, 0.03, 0, 1.26, WALL_Z - 0.19)
}

export function createParadeView(toon: ToonSet, tier: MldTier): ParadeView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'game:parade'

  // ── 彩车（局部 +z = 车头） ──
  const car = new THREE.Group()
  car.name = 'parade:car'
  const fb = new Bucket()
  const fk = new Kit(fb)
  chassis(fk, mobile)
  castle(fk, mobile)
  elephant(fk, mobile)
  if (mobile) bulbs(lampKit(fk), true)
  const fg = fb.build()!
  const body = new THREE.Mesh(fg, toon.slot('toon', fg))
  body.name = 'parade:float'
  const meshes: THREE.Mesh[] = [body]
  if (mobile) lightLamps(toon, body, 'toon')
  else {
    const nb = new Bucket()
    bulbs(new Kit(nb), false)
    const ng = nb.build()!
    const night = new THREE.Mesh(ng, toon.slot('night', ng))
    night.name = 'parade:bulbs'
    meshes.push(night)
  }
  for (const m of meshes) {
    m.matrixAutoUpdate = false
    m.updateMatrix()
    m.castShadow = false
    m.receiveShadow = false
    car.add(m)
  }
  group.add(car)

  // ── 圈 + 彩纸（一个实例网格） ──
  const nConf = CONFETTI[tier]
  const max = PARADE.maxSlots + nConf
  const rb = new Bucket()
  // 正反两面：地上的圈只露正面；彩纸翻飞时背面也看得见（toon 材质单面）
  const seg = mobile ? 12 : 18
  const rk = new Kit(rb)
  rk.geo(SNOW, new THREE.RingGeometry(RING_IN, RING_OUT, seg, 1), 0, 0, 0, 0, -Math.PI / 2)
  rk.geo(SNOW, new THREE.RingGeometry(RING_IN, RING_OUT, seg, 1), 0, 0, 0, 0, Math.PI / 2)
  const rg = rb.build()!
  const rings = new THREE.InstancedMesh(rg, toon.slot('toon', rg), max)
  rings.name = 'parade:rings'
  rings.count = 0
  rings.castShadow = false
  rings.receiveShadow = false
  rings.frustumCulled = false
  rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const col = {
    free: new THREE.Color(SNOW),
    c: new THREE.Color(GOLD),
    held: new THREE.Color(PINK),
    mine: new THREE.Color(SKY),
  }
  const confCol = [PINK, SKY, GOLD, LILAC, RED, SNOW].map(c => new THREE.Color(c))
  for (let i = 0; i < max; i++) rings.setColorAt(i, col.free)
  group.add(rings)
  const ringTri = (rg.index ? rg.index.count : rg.attributes.position.count) / 3
  const triangles = triangleCount(car) + ringTri * max

  /** 每个圈的闪动（入位 / 哨响）。 */
  const pulse = new Float32Array(PARADE.maxSlots)
  const lastHeld: boolean[] = []
  interface Bit {
    x: number
    y: number
    z: number
    vx: number
    vy: number
    vz: number
    rx: number
    rz: number
    spin: number
    life: number
    c: number
  }
  const bits: Bit[] = []
  let seed = 1
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }

  let yaw = NaN
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const p = new THREE.Vector3()
  const s3 = new THREE.Vector3()

  const burst = (n: number) => {
    const cx = car.position.x
    const cy = car.position.y
    const cz = car.position.z
    for (let i = 0; i < n && bits.length < nConf; i++) {
      const a = rnd() * Math.PI * 2
      const sp = 1.2 + rnd() * 2.2
      bits.push({
        x: cx + Math.sin(yaw) * 1.3,
        y: cy + 3.4 + rnd() * 0.6,
        z: cz + Math.cos(yaw) * 1.3,
        vx: Math.sin(a) * sp,
        vy: 2.5 + rnd() * 2.5,
        vz: Math.cos(a) * sp,
        rx: rnd() * 6,
        rz: rnd() * 6,
        spin: 4 + rnd() * 6,
        life: 3.2 + rnd() * 1.2,
        c: Math.floor(rnd() * confCol.length),
      })
    }
  }

  return {
    group,
    triangles,
    step(dt, show) {
      // 彩车：位置直接跟；朝向限速转（到站后原地调头）
      if (Number.isNaN(yaw)) yaw = show.yaw
      const dy = Math.atan2(Math.sin(show.yaw - yaw), Math.cos(show.yaw - yaw))
      const turn = TURN_RATE * dt
      yaw += Math.abs(dy) <= turn ? dy : Math.sign(dy) * turn
      car.position.set(show.x, groundHeight(show.x, show.z), show.z)
      car.rotation.set(0, yaw, 0)

      // 圈
      let n = 0
      show.rings.forEach((r, i) => {
        if (i >= PARADE.maxSlots) return
        if (r.held && !lastHeld[i]) pulse[i] = 1
        lastHeld[i] = r.held
        pulse[i] = Math.max(0, pulse[i] - dt * 2.5)
        const k = 1 + pulse[i] * 0.3
        p.set(r.x, groundHeight(r.x, r.z) + 0.035, r.z)
        q.identity()
        m4.compose(p, q, s3.set(k, 1, k))
        rings.setMatrixAt(n, m4)
        rings.setColorAt(n, r.mine && r.held ? col.mine : r.held ? col.held : r.c ? col.c : col.free)
        n++
      })
      for (let i = show.rings.length; i < PARADE.maxSlots; i++) lastHeld[i] = false
      // 彩纸：抛起、空气阻力、翻飞落地后淡出（缩小）
      for (let i = bits.length - 1; i >= 0; i--) {
        const b = bits[i]
        b.life -= dt
        if (b.life <= 0) {
          bits.splice(i, 1)
          continue
        }
        const g = groundHeight(b.x, b.z) + 0.03
        if (b.y > g) {
          const drag = Math.exp(-2.2 * dt)
          b.vx *= drag
          b.vz *= drag
          b.vy = Math.max(-1.1, b.vy * drag - 9.8 * dt)
          b.x += b.vx * dt
          b.y = Math.max(g, b.y + b.vy * dt)
          b.z += b.vz * dt
          b.rx += b.spin * dt
          b.rz += b.spin * 0.7 * dt
        } else {
          b.rx = 0
          b.rz = 0
        }
        const sc = CONF_SCALE * Math.min(1, b.life / 0.6)
        e.set(b.rx, 0, b.rz)
        q.setFromEuler(e)
        m4.compose(p.set(b.x, b.y, b.z), q, s3.set(sc, sc, sc))
        rings.setMatrixAt(n, m4)
        rings.setColorAt(n, confCol[b.c])
        n++
      }
      rings.count = n
      rings.visible = n > 0
      rings.instanceMatrix.needsUpdate = true
      if (rings.instanceColor) rings.instanceColor.needsUpdate = true
    },
    fx(fx) {
      if (fx.kind === 'whistle') {
        for (let i = 0; i < PARADE.maxSlots; i++) if (lastHeld[i]) pulse[i] = 1
      } else if (fx.kind === 'finale') {
        seed = 1 + Math.floor(fx.heat * 997)
        burst(Math.round(nConf * (0.35 + 0.65 * fx.heat)))
      }
    },
    clear() {
      bits.length = 0
      pulse.fill(0)
    },
    probe: () => ({ yaw, rings: rings.count - bits.length, confetti: bits.length }),
    dispose() {
      group.removeFromParent()
      for (const m of meshes) m.geometry.dispose()
      rg.dispose()
      rings.dispose()
    },
  }
}
