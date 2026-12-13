/**
 * 翻盖餐车摊位（docs/stall.md「展开」）：挂在租来的三轮后斗上，约 2.4 s 一气呵成——
 * 四根气撑把不锈钢顶盖平升成雨棚 → 前沿拉出红白条纹遮阳布 → 灯箱招牌从顶盖上立起 → 顾客侧的侧板放平成搁板 → 招牌一圈灯泡逐颗亮。
 * 收摊倒放。骑车时（t = 0）顶盖合着、招牌平躺、布卷在滚筒里、灯全灭。
 * 挂点坐标约定见 contract.ts `StallRig`：x 沿摊位长边，y 向上（离地），z 指向顾客。
 */
import * as T from 'three'
import {vehicleMaterial} from '../../look/vehicle-material'
import {STALL_DIMS, STALL_UNFOLD, type StallMenuItem, type StallRig} from '../contract'
import {kit, M} from '../geo'
import {TRIKE_CART} from '../trike/model'

/** 摊位半深（顾客方向）、半长、玻璃柜顶高、顶盖升起的高度。 */
const HZ = TRIKE_CART.width / 2
const HX = TRIKE_CART.length / 2
const GT = TRIKE_CART.glassTop
const LIFT = STALL_DIMS.canopyY + 0.03 - GT
/** 顶盖（合着时）中心高、尺寸。 */
const LID = {y: GT + 0.04, w: HX * 2 + 0.12, d: HZ * 2 + 0.12, t: 0.045}
/** 条纹布：宽（沿 x）、从滚筒往外拉出的长、外沿下垂。 */
const AWN = {w: STALL_DIMS.canopy.w, out: 0.6, drop: 0.07, stripes: 10, frill: 0.1}
const SIGN = STALL_DIMS.sign
const BULB_STEP = 0.12

const C = {
  steel: 0xc9ced3,
  steelDark: 0x8f969d,
  rim: 0x2b4f78,
  red: 0xd2352a,
  white: 0xf4f1ea,
  frame: 0x2a2d31,
  strut: 0x23262a,
  chrome: 0xe3e7ea,
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const sub = (t: number, [a, b]: readonly [number, number]) => clamp01((t - a) / (b - a))
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)
const easeOut = (x: number) => 1 - (1 - x) ** 3
/** 立起来时略过头再回正，像弹簧撑住。 */
const easeBack = (x: number) => {
  const c = 1.7
  return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
}

export interface RigHandle {
  /** 加到三轮车模（`createTrikeMesh().mesh`）上；位置与朝向已按后斗摆好。 */
  readonly root: T.Group
  readonly rig: StallRig
  /** 展开进度 0（合着）… 1（全开）。 */
  setUnfold(t: number): void
  /** 换摊种：重画招牌与玻璃上的价目表。传 null 回到空白（骑车时）。 */
  setKind(
    kind: {
      name: string
      accent: string
      menu: readonly StallMenuItem[]
      paintSign?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
    } | null,
  ): void
  /** 每帧：夜色 0–1 调招牌和灯泡亮度，开着时灯泡轻轻跑马。 */
  update(dt: number, night: number): void
  dispose(): void
}

function canvasTex(w: number, h: number) {
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const tex = new T.CanvasTexture(cv)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return {cv, ctx: cv.getContext('2d') as CanvasRenderingContext2D, tex}
}

const SANS = '"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif'

function defaultSign(ctx: CanvasRenderingContext2D, w: number, h: number, name: string, accent: string) {
  ctx.fillStyle = '#fbf7ee'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = accent
  ctx.fillRect(0, h - 16, w, 16)
  ctx.fillStyle = '#c8261d'
  ctx.font = `900 92px ${SANS}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(name, w / 2, h / 2 - 6, w - 40)
}

function paintMenu(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  menu: readonly StallMenuItem[],
  accent: string,
) {
  ctx.fillStyle = '#fffdf6'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = accent
  ctx.fillRect(0, 0, w, 54)
  ctx.fillStyle = '#1d1d1b'
  ctx.font = `900 34px ${SANS}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('价 目', w / 2, 29)
  const rows = menu.slice(0, 6)
  const step = Math.min(52, (h - 74) / Math.max(1, rows.length))
  rows.forEach((m, i) => {
    const y = 84 + i * step
    ctx.textAlign = 'left'
    ctx.fillStyle = '#26241f'
    ctx.font = `700 26px ${SANS}`
    ctx.fillText(m.name, 16, y, w * 0.56)
    ctx.textAlign = 'right'
    ctx.fillStyle = '#c8261d'
    ctx.font = `800 28px ${SANS}`
    ctx.fillText(`${m.price}元/${m.unit}`, w - 14, y)
    ctx.fillStyle = 'rgba(0,0,0,.12)'
    ctx.fillRect(16, y + step / 2, w - 30, 2)
  })
}

export function createStallRig(opts: {lite: boolean}): RigHandle {
  const mat = vehicleMaterial()
  const owned: {dispose(): void}[] = []
  const root = new T.Group()
  root.name = 'stall-rig'
  // 后斗中心；摊位 +z（顾客）= 车模 +x（玻璃一侧），摊位 +x = 车头方向
  root.position.set(0, 0, TRIKE_CART.z)
  root.rotation.y = Math.PI / 2

  // ── 顶盖 + 四根气撑（一起升） ──
  const lid = new T.Group()
  lid.name = 'stall-lid'
  root.add(lid)
  {
    const k = kit()
    k.box(LID.w, LID.t, LID.d, 0, LID.y, 0, C.steel, M.METAL)
    k.box(LID.w + 0.02, 0.07, 0.02, 0, LID.y - 0.01, LID.d / 2, C.rim)
    k.box(LID.w + 0.02, 0.07, 0.02, 0, LID.y - 0.01, -LID.d / 2, C.rim)
    for (const s of [-1, 1]) k.box(0.02, 0.07, LID.d, (s * LID.w) / 2, LID.y - 0.01, 0, C.rim)
    // 前沿滚筒（条纹布卷在里面）
    k.add(
      new T.CylinderGeometry(0.042, 0.042, LID.w, 14).rotateZ(Math.PI / 2),
      C.rim,
      M.PAINT,
      0,
      LID.y - 0.03,
      LID.d / 2 + 0.03,
    )
    for (const s of [-1, 1]) k.box(0.03, 0.1, 0.06, (s * LID.w) / 2, LID.y - 0.03, LID.d / 2 + 0.03, C.frame, M.TRIM)
    // 气撑：合着时缩在四角立柱里，顶盖升起时露出来（缸筒 + 镀铬活塞杆）
    const gx = HX - 0.02
    const gz = HZ - 0.02
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        k.add(new T.CylinderGeometry(0.011, 0.011, LIFT, 8), C.chrome, M.METAL, sx * gx, LID.y - LIFT / 2, sz * gz)
        k.add(new T.CylinderGeometry(0.019, 0.019, 0.16, 8), C.strut, M.TRIM, sx * gx, LID.y - 0.1, sz * gz)
      }
    const lidMesh = new T.Mesh(k.merge(), mat)
    lidMesh.castShadow = true
    owned.push(lidMesh.geometry)
    lid.add(lidMesh)
  }

  // ── 条纹遮阳布（铰在滚筒上，往顾客方向拉出） ──
  const awn = new T.Group()
  awn.position.set(0, LID.y - 0.03, LID.d / 2 + 0.03)
  lid.add(awn)
  let awnMesh: T.Mesh
  {
    const k = kit()
    const sw = AWN.w / AWN.stripes
    const slope = Math.atan2(AWN.drop, AWN.out)
    const len = Math.hypot(AWN.out, AWN.drop)
    for (let i = 0; i < AWN.stripes; i++) {
      const x = -AWN.w / 2 + sw * (i + 0.5)
      k.add(
        new T.BoxGeometry(sw, 0.012, len).rotateX(slope).translate(0, -AWN.drop / 2, AWN.out / 2),
        i % 2 ? C.white : C.red,
        M.PLAIN,
        x,
      )
      // 外沿荷叶边：一条一个半圆，正反两面
      const half = new T.CircleGeometry(sw / 2, opts.lite ? 6 : 10, Math.PI, Math.PI).scale(1, AWN.frill / (sw / 2), 1)
      k.add(half.clone().translate(0, 0, 0.004), i % 2 ? C.red : C.white, M.PLAIN, x, -AWN.drop, AWN.out)
      k.add(half.rotateY(Math.PI).translate(0, 0, -0.004), i % 2 ? C.red : C.white, M.PLAIN, x, -AWN.drop, AWN.out)
    }
    k.tube(0.016, [-AWN.w / 2, -AWN.drop, AWN.out], [AWN.w / 2, -AWN.drop, AWN.out], C.chrome, M.METAL)
    for (const s of [-1, 1])
      k.tube(0.012, [(s * AWN.w) / 2, 0, 0], [(s * AWN.w) / 2, -AWN.drop, AWN.out], C.chrome, M.METAL)
    awnMesh = new T.Mesh(k.merge(), mat)
    awnMesh.castShadow = true
    owned.push(awnMesh.geometry)
    awn.add(awnMesh)
  }

  // ── 灯箱招牌（铰在顶盖上，平躺 → 立起），一圈跑马灯泡 ──
  const sign = new T.Group()
  sign.position.set(0, LID.y + LID.t / 2 + 0.045, -0.04)
  lid.add(sign)
  const signFace = canvasTex(512, 144)
  const signMat = new T.MeshBasicMaterial({map: signFace.tex, toneMapped: false})
  owned.push(signMat, signFace.tex)
  const bulbPos: [number, number][] = []
  {
    const k = kit()
    const d = 0.08
    k.box(SIGN.w + 0.06, SIGN.h + 0.06, d, 0, SIGN.h / 2 + 0.03, 0, C.frame, M.TRIM)
    for (const s of [-1, 1]) k.box(0.05, 0.09, 0.12, s * (SIGN.w / 2 - 0.1), 0, 0, C.frame, M.TRIM)
    const frame = new T.Mesh(k.merge(), mat)
    frame.castShadow = true
    owned.push(frame.geometry)
    const faceGeo = new T.PlaneGeometry(SIGN.w, SIGN.h).translate(0, SIGN.h / 2 + 0.03, d / 2 + 0.002)
    owned.push(faceGeo)
    const face = new T.Mesh(faceGeo, signMat)
    sign.add(frame, face)
    // 沿招牌外框一圈等距摆灯泡，从左上角顺时针
    const x0 = -SIGN.w / 2 - 0.005
    const x1 = SIGN.w / 2 + 0.005
    const y0 = 0.025
    const y1 = SIGN.h + 0.035
    const corners: [number, number][] = [
      [x0, y1],
      [x1, y1],
      [x1, y0],
      [x0, y0],
    ]
    const per = 2 * (x1 - x0 + y1 - y0)
    const n = Math.round(per / BULB_STEP)
    for (let i = 0; i < n; i++) {
      let d = (i / n) * per
      for (let c = 0; c < 4; c++) {
        const [ax, ay] = corners[c]
        const [bx, by] = corners[(c + 1) % 4]
        const len = Math.abs(bx - ax) + Math.abs(by - ay)
        if (d <= len) {
          bulbPos.push([ax + Math.sign(bx - ax) * d, ay + Math.sign(by - ay) * d])
          break
        }
        d -= len
      }
    }
  }
  const bulbGeo = new T.SphereGeometry(0.022, opts.lite ? 6 : 8, opts.lite ? 4 : 6)
  const bulbMat = new T.MeshBasicMaterial({toneMapped: false})
  owned.push(bulbGeo, bulbMat)
  const bulbs = new T.InstancedMesh(bulbGeo, bulbMat, bulbPos.length)
  {
    const m4 = new T.Matrix4()
    bulbPos.forEach(([x, y], i) => {
      bulbs.setMatrixAt(i, m4.makeTranslation(x, y, 0.06))
      bulbs.setColorAt(i, new T.Color(0x3a2e1c))
    })
    bulbs.frustumCulled = false
    sign.add(bulbs)
  }

  // ── 价目表（贴在顾客侧玻璃里面，靠一端） ──
  const menuFace = canvasTex(256, 320)
  const menuMat = new T.MeshStandardMaterial({map: menuFace.tex, roughness: 0.9})
  const menuGeo = new T.PlaneGeometry(0.3, 0.375)
  owned.push(menuMat, menuFace.tex, menuGeo)
  const menu = new T.Mesh(menuGeo, menuMat)
  menu.position.set(-HX + 0.25, TRIKE_CART.counter + 0.22, HZ - 0.032)
  menu.visible = false
  root.add(menu)

  // ── 侧板：合着时垂在顾客侧柜门外，展开放平成一条搁板 ──
  const shelf = new T.Group()
  shelf.position.set(0, TRIKE_CART.counter - 0.01, HZ + 0.025)
  root.add(shelf)
  {
    const k = kit()
    const sd = 0.26
    k.box(HX * 2 - 0.04, 0.018, sd, 0, 0, sd / 2, C.steel, M.METAL)
    k.box(HX * 2 - 0.04, 0.035, 0.012, 0, 0.01, sd, C.steelDark, M.METAL)
    for (const s of [-1, 1]) k.boxY(0.012, 0.012, 0.2, s * (HX - 0.12), -0.06, 0.09, 0, C.steelDark, M.METAL)
    const m = new T.Mesh(k.merge(), mat)
    owned.push(m.geometry)
    shelf.add(m)
  }

  // ── 挂点 ──
  const mount = (parent: T.Object3D, name: string, x: number, y: number, z: number) => {
    const o = new T.Object3D()
    o.name = `stall-${name}`
    o.position.set(x, y, z)
    parent.add(o)
    return o
  }
  const rig: StallRig = {
    counter: mount(root, 'counter', 0, STALL_DIMS.counter.y, 0),
    // 顶盖升满时，挂点离地 canopyY；跟着顶盖一起升降
    canopy: mount(lid, 'canopy', 0, STALL_DIMS.canopyY - LIFT, 0.15),
    sign: mount(sign, 'sign', 0, SIGN.h / 2 + 0.03, 0.045),
    ground: mount(root, 'ground', 0, 0, HZ + STALL_DIMS.groundGap),
    vendor: mount(root, 'vendor', 0, 0, -HZ - 0.45),
    bed: mount(root, 'bed', 0, STALL_DIMS.bed.y, 0),
  }

  // ── 展开 ──
  let unfold = -1
  let lit = 0
  let night = 0
  let clock = 0
  let hasKind = false
  const bulbColor = new T.Color()
  const paintBulbs = () => {
    const n = bulbPos.length
    const on = sub(unfold, STALL_UNFOLD.lights)
    const k = 1 + night * 0.9
    for (let i = 0; i < n; i++) {
      const lightAt = i / n
      if (on <= lightAt || on === 0) bulbColor.setHex(0x3a2e1c)
      else {
        const pulse = on >= 1 ? 0.82 + 0.18 * Math.sin(clock * 5 - i * 0.7) : 1
        bulbColor.setRGB(1.0 * k * pulse, 0.78 * k * pulse, 0.42 * k * pulse)
      }
      bulbs.setColorAt(i, bulbColor)
    }
    if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true
    lit = on
  }

  const setUnfold = (t: number) => {
    t = clamp01(t)
    if (t === unfold) return
    unfold = t
    const canopy = sub(t, STALL_UNFOLD.canopy)
    lid.position.y = easeInOut(clamp01(canopy / 0.6)) * LIFT
    const roll = easeOut(clamp01((canopy - 0.42) / 0.58))
    awn.scale.set(LID.w / AWN.w + (1 - LID.w / AWN.w) * roll, 1, Math.max(0.001, roll))
    awnMesh.visible = roll > 0.01
    sign.rotation.x = -Math.PI / 2 + easeBack(sub(t, STALL_UNFOLD.sign)) * (Math.PI / 2)
    const props = sub(t, STALL_UNFOLD.props)
    shelf.rotation.x = (1 - easeOut(clamp01(props / 0.5))) * (Math.PI / 2)
    menu.visible = hasKind && t > 0
    paintBulbs()
  }
  setUnfold(0)

  let dayKey = -1
  return {
    root,
    rig,
    setUnfold,
    setKind(kind) {
      const {ctx, cv, tex} = signFace
      if (kind?.paintSign) {
        ctx.save()
        kind.paintSign(ctx, cv.width, cv.height)
        ctx.restore()
      } else if (kind) defaultSign(ctx, cv.width, cv.height, kind.name, kind.accent)
      else {
        ctx.fillStyle = '#dfe3e6'
        ctx.fillRect(0, 0, cv.width, cv.height)
      }
      tex.needsUpdate = true
      if (kind) {
        paintMenu(menuFace.ctx, menuFace.cv.width, menuFace.cv.height, kind.menu, kind.accent)
        menuFace.tex.needsUpdate = true
      }
      hasKind = !!kind
      menu.visible = hasKind && unfold > 0
    },
    update(dt, n) {
      clock += dt
      const key = Math.round(n * 20)
      if (key !== dayKey) {
        dayKey = key
        night = key / 20
        signMat.color.setScalar(0.92 + night * 0.5)
      }
      if (lit > 0) paintBulbs()
    },
    dispose() {
      root.removeFromParent()
      for (const o of owned) o.dispose()
      bulbs.dispose()
    },
  }
}
