/**
 * IDOK-644 V1 合影打卡场景件（L2 · THREE）。
 *
 * 整摊 1 网格（toon 槽）：老照相馆木箱相机（三脚架 + 皮腔 + 铜镜头 + 红罩布）、旁边举着的镁光灯盘、
 *   排头排尾两根红灯笼竿框住画面、地上一排六个站位圆片。
 *   站位圆片：自己金、别人粉、笑着时更亮；快门时镁光盘连同有人的圆片一闪——都改顶点色，不加网格。
 * 色值只取 style/palette.ts（mantuoluo 色板）；不投影。1 DC（桌面 / 移动同）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { PHOTO, camAt, photoT, spotAt, type PhotoSite } from './rules.ts'

const MT = MLD_LAND_PALETTE.mantuoluo
const PAPER = MT.primary[0]
const STONE = MT.primary[1]
const WOOD = MT.primary[2]
const GOLD = MT.roof[2]
const RED = MT.accent[0]
const PINK = MT.accent[3]
const DARK = 0x2a2420

/** 闪光衰减（秒）。 */
const FLASH_S = 0.35

export interface PhotoSpotShow {
  readonly spot: number
  readonly mine: boolean
  readonly smile: boolean
}

export interface PhotoView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 每帧：本张有人的站位（没列出的站位回石色）。 */
  step(dt: number, spots: readonly PhotoSpotShow[]): void
  /** 快门：镁光盘一闪。 */
  shutter(): void
  clear(): void
  probe(): { lit: number; flash: number }
  dispose(): void
}

/** 单件几何的顶点数（算顶点色区间用）。 */
function vertsOf(draw: (k: Kit) => void): number {
  const b = new Bucket()
  draw(new Kit(b))
  const g = b.build()!
  const n = g.attributes.position.count
  g.dispose()
  return n
}

export function createPhotoView(toon: ToonSet, tier: MldTier, s: PhotoSite): PhotoView {
  const mobile = tier === 'mobile'
  const seg = mobile ? 8 : 14
  const group = new THREE.Group()
  group.name = 'game:photo'
  const [nx, nz] = s.n
  const [tx, tz] = photoT(s)
  const cam = camAt(s)
  const gc = groundHeight(cam.x, cam.z)
  const sb = new Bucket()
  const sk = new Kit(sb)

  // ── 木箱相机（局部 +z 朝站位） ──
  const ck = sk.at(cam.x, gc, cam.z, Math.atan2(-nx, -nz))
  const TOP = 1.18
  const FOOT = 0.36
  const leg = Math.hypot(FOOT, TOP)
  for (const th of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
    const a = th + Math.PI / 3
    ck.cyl(WOOD, 0.024, 0.018, leg, 5, Math.sin(a) * FOOT, 0, Math.cos(a) * FOOT, a + Math.PI, Math.atan2(FOOT, TOP))
  }
  ck.cyl(DARK, 0.06, 0.06, 0.05, 6, 0, TOP - 0.03, 0)
  ck.box(WOOD, 0.36, 0.32, 0.38, 0, TOP + 0.18, 0)
  ck.box(GOLD, 0.37, 0.03, 0.39, 0, TOP + 0.355, 0)
  // 皮腔 + 铜镜头
  ck.box(DARK, 0.27, 0.27, 0.16, 0, TOP + 0.18, 0.27)
  ck.cyl(GOLD, 0.075, 0.065, 0.12, seg, 0, TOP + 0.18, 0.35, 0, Math.PI / 2)
  ck.cyl(DARK, 0.05, 0.05, 0.01, seg, 0, TOP + 0.18, 0.47, 0, Math.PI / 2)
  // 红罩布搭在后背、垂下来
  ck.box(RED, 0.42, 0.03, 0.3, 0, TOP + 0.38, -0.08)
  ck.box(RED, 0.44, 0.52, 0.03, 0, TOP + 0.12, -0.24)
  // 镁光灯竿（相机右手边）
  const FX = 0.5
  ck.cyl(DARK, 0.022, 0.02, 1.78, 5, FX, 0, -0.05)
  ck.box(WOOD, 0.22, 0.08, 0.22, FX, 0.04, -0.05)

  // ── 排头排尾红灯笼竿 ──
  const lamps: { x: number; z: number }[] = []
  for (const side of [-1, 1]) {
    const e = spotAt(s, side < 0 ? 0 : PHOTO.spots - 1)
    const x = e.x + tx * side * 0.75 - nx * 0.25
    const z = e.z + tz * side * 0.75 - nz * 0.25
    lamps.push({ x, z })
    const lk = sk.at(x, groundHeight(x, z), z, Math.atan2(-tx * side, -tz * side))
    lk.block(STONE, 0.3, 0.12, 0.3, 0, 0, 0)
    lk.cyl(WOOD, 0.05, 0.045, 2.3, 6, 0, 0.12, 0)
    lk.box(WOOD, 0.05, 0.05, 0.46, 0, 2.28, 0.2)
    lk.box(DARK, 0.015, 0.1, 0.015, 0, 2.21, 0.4)
    lk.cyl(GOLD, 0.06, 0.06, 0.05, 6, 0, 2.12, 0.4)
    lk.ball(RED, 0.2, 0, 1.92, 0.4, mobile ? 8 : 12, mobile ? 6 : 8, 1.2)
    lk.cyl(GOLD, 0.07, 0.07, 0.04, 6, 0, 1.66, 0.4)
    lk.box(RED, 0.04, 0.22, 0.04, 0, 1.53, 0.4)
  }

  // ── 会变色的件最后加：镁光盘，再六个站位圆片 ──
  const pan = (k: Kit) => k.box(PAPER, 0.46, 0.04, 0.2, 0, 0, 0, 0, 0.55)
  const disc = (k: Kit) => k.cyl(STONE, 0.3, 0.3, 0.02, seg, 0, 0, 0)
  const panV = vertsOf(pan)
  const discV = vertsOf(disc)
  // 圆片底下压一圈深边，石板路上也认得出
  const spots = Array.from({ length: PHOTO.spots }, (_, j) => spotAt(s, j))
  for (const p of spots) sk.cyl(DARK, 0.34, 0.34, 0.012, seg, p.x, groundHeight(p.x, p.z) + 0.004, p.z)
  pan(ck.at(FX, 1.84, -0.05))
  for (const p of spots) disc(sk.at(p.x, groundHeight(p.x, p.z) + 0.012, p.z))

  const geo = sb.build()!
  const mesh = new THREE.Mesh(geo, toon.slot('toon', geo))
  mesh.name = 'photo:stand'
  mesh.castShadow = false
  mesh.receiveShadow = false
  group.add(mesh)
  const triangles = triangleCount(mesh)

  const col = geo.attributes.color as THREE.BufferAttribute
  const disc0 = col.count - PHOTO.spots * discV
  const pan0 = disc0 - panV
  const paint = (i0: number, n: number, c: THREE.Color) => {
    for (let i = i0; i < i0 + n; i++) col.setXYZ(i, c.r, c.g, c.b)
    col.needsUpdate = true
  }
  const cStone = new THREE.Color(STONE)
  const cMine = new THREE.Color(GOLD).multiplyScalar(1.25)
  const cOther = new THREE.Color(PINK)
  const cPan = new THREE.Color(PAPER)
  const cBurst = new THREE.Color(0xffffff).multiplyScalar(2.4)
  const tmp = new THREE.Color()
  /** 每个站位当前上的色（key 去重，免得每帧刷顶点）。 */
  const keyOf = new Array<string>(PHOTO.spots).fill('')
  let flash = 0
  let panKey = -1
  let lit = 0

  return {
    group,
    triangles,
    obstacles: [
      { kind: 'circle', x: cam.x, z: cam.z, r: 0.5, label: 'photo-camera' },
      ...lamps.map((l, i) => ({ kind: 'circle', x: l.x, z: l.z, r: 0.2, label: `photo-lamp-${i}` }) as MldObstacle),
    ],
    step(dt, on) {
      flash = Math.max(0, flash - dt / FLASH_S)
      const k = Math.round(flash * 20)
      if (k !== panKey) {
        panKey = k
        paint(pan0, panV, tmp.copy(cPan).lerp(cBurst, k / 20))
      }
      lit = 0
      for (let j = 0; j < PHOTO.spots; j++) {
        const o = on.find(x => x.spot === j)
        const key = o ? `${o.mine ? 'm' : 'o'}${o.smile ? 1 : 0}${k}` : ''
        if (o) lit++
        if (key === keyOf[j]) continue
        keyOf[j] = key
        const c = o ? tmp.copy(o.mine ? cMine : cOther).multiplyScalar(o.smile ? 1.6 : 1).lerp(cBurst, (k / 20) * 0.7) : cStone
        paint(disc0 + j * discV, discV, c)
      }
    },
    shutter() {
      flash = 1
    },
    clear() {
      flash = 0
      for (let j = 0; j < PHOTO.spots; j++) {
        if (keyOf[j]) paint(disc0 + j * discV, discV, cStone)
        keyOf[j] = ''
      }
      lit = 0
    },
    probe: () => ({ lit, flash: Math.round(flash * 100) / 100 }),
    dispose() {
      geo.dispose()
    },
  }
}
