/**
 * 商用电动三轮车模（docs/tricycle-rental.md）：车头朝 −Z、轮胎最低点 y = 0，和两轮车同一套骑姿
 * （坐垫顶 0.79 m、车把抓握点 x ±0.264 / y 1.128 / z −0.262），骑手动画直接复用电动车的。
 * 后斗是不锈钢翻盖餐车：柜体台面离地 0.96 m（= STALL_DIMS.counter.y），上面玻璃展柜，顶盖在摊位展开时升起（stall/base/rig.ts）。
 * 车身一张合批几何 + 共享车辆材质（1 次绘制），两组车轮单独成件好转动，玻璃单独一件半透明。
 */
import * as T from 'three'
import {vehicleMaterial} from '../../look/vehicle-material'
import {type Kit, kit, M, mergeAll} from '../geo'

/** 联机广播的涂装号 `vp` ≥ 12 表示商用三轮（服务端 vp 只收 0–15，旧客户端按电动车画）。 */
export const TRIKE_PAINT = 12
export const isTrikePaint = (vp: number | undefined) => (vp ?? 0) >= TRIKE_PAINT

/** 后斗（餐车）中心离车模原点的 z、长（沿 z）、宽（沿 x）、底板顶高、柜台顶高。 */
export const TRIKE_CART = {z: 1.24, length: 1.5, width: 1.05, deck: 0.62, counter: 0.96, glassTop: 1.4} as const
/** 前轮、后轮轴（z）与半径；后轮左右轮距的一半。 */
const FRONT_Z = -0.66
const REAR_Z = 1.0
const R = 0.25
const TRACK = 0.56

const C = {
  frame: 0x2d5b8c,
  frameDark: 0x22476e,
  steel: 0xb8bec4,
  steelDark: 0x8d949b,
  panel: 0xd6dade,
  black: 0x23262a,
  tire: 0x1d1f22,
  rim: 0xb9c0c6,
  seat: 0x2a2c30,
  head: 0xfff3d8,
  tail: 0xc8352b,
  amber: 0xe79a2c,
  plate: 0x2d7a4f,
}
/** 一只车轮（轴沿 x、圆心在原点）：胎、钢圈、花鼓、几根辐条。 */
function wheel(k: Kit, x: number, far: boolean) {
  k.add(new T.TorusGeometry(R - 0.055, 0.055, far ? 5 : 8, far ? 12 : 22).rotateY(Math.PI / 2), C.tire, M.RUBBER, x)
  k.add(new T.CylinderGeometry(R - 0.1, R - 0.1, 0.075, far ? 8 : 16).rotateZ(Math.PI / 2), C.rim, M.METAL, x)
  k.add(new T.CylinderGeometry(0.05, 0.05, 0.12, 8).rotateZ(Math.PI / 2), C.steelDark, M.METAL, x)
  if (far) return
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    k.add(
      new T.BoxGeometry(0.02, R - 0.12, 0.028).rotateX(a).translate(0, Math.cos(a) * 0.08, Math.sin(a) * 0.08),
      C.steelDark,
      M.METAL,
      x,
    )
  }
}

export interface TrikeParts {
  body: T.BufferGeometry
  front: T.BufferGeometry
  rear: T.BufferGeometry
  glass: T.BufferGeometry
}

/** 车身几何。`lid`：把合上的顶盖和招牌箱也烘进车身（远处 / 联机别人的车用；自己的车由摊位 rig 画顶盖）。 */
export function buildTrikeParts(opts: {lid?: boolean; far?: boolean} = {}): TrikeParts {
  const far = !!opts.far
  const k = kit()
  const {z: cz, length: cl, width: cw, deck, counter, glassTop} = TRIKE_CART
  // 车头：前叉、车头管、车把、前护板、大灯
  k.tube(0.022, [-0.06, R, FRONT_Z], [-0.05, 0.95, -0.4], C.frameDark)
  k.tube(0.022, [0.06, R, FRONT_Z], [0.05, 0.95, -0.4], C.frameDark)
  k.tube(0.034, [0, 0.62, -0.47], [0, 1.08, -0.3], C.frame)
  k.tube(0.016, [-0.3, 1.12, -0.27], [0.3, 1.12, -0.27], C.black, M.TRIM)
  for (const s of [-1, 1]) {
    k.add(new T.CylinderGeometry(0.02, 0.02, 0.1, 8).rotateZ(Math.PI / 2), C.black, M.RUBBER, s * 0.264, 1.128, -0.262)
    k.tube(0.006, [s * 0.2, 1.135, -0.3], [s * 0.27, 1.14, -0.34], C.steel, M.METAL, 5)
    k.box(0.06, 0.03, 0.03, s * 0.2, 1.06, -0.47, C.amber, M.LAMP)
  }
  k.box(0.46, 0.56, 0.07, 0, 0.66, -0.5, C.frame)
  k.box(0.4, 0.06, 0.09, 0, 0.95, -0.48, C.frameDark)
  k.add(new T.CylinderGeometry(0.085, 0.07, 0.07, 14).rotateX(Math.PI / 2), C.black, M.TRIM, 0, 0.96, -0.55)
  k.add(new T.CylinderGeometry(0.068, 0.068, 0.02, 14).rotateX(Math.PI / 2), C.head, M.LAMP, 0, 0.96, -0.59)
  k.box(0.2, 0.08, 0.06, 0, 1.13, -0.33, C.black, M.TRIM)
  // 挡泥板（前轮）
  k.box(0.14, 0.035, 0.5, 0, R + 0.08, FRONT_Z + 0.02, C.frame)
  // 脚踏板、坐垫下电池仓、坐垫
  k.box(0.44, 0.05, 0.42, 0, 0.215, -0.2, C.frameDark)
  k.add(new T.PlaneGeometry(0.4, 0.38).rotateX(-Math.PI / 2), C.black, M.TRIM, 0, 0.242, -0.2)
  k.box(0.36, 0.48, 0.42, 0, 0.47, 0.22, C.frame)
  k.box(0.38, 0.04, 0.44, 0, 0.71, 0.22, C.frameDark)
  k.box(0.32, 0.075, 0.4, 0, 0.752, 0.24, C.seat, M.TRIM)
  k.box(0.3, 0.16, 0.05, 0, 0.86, 0.46, C.seat, M.TRIM)
  // 车架：两根主梁从坐垫下伸到车尾，横梁托住后斗
  for (const s of [-1, 1]) {
    k.tube(0.028, [s * 0.16, 0.3, 0.05], [s * 0.42, 0.5, cz - cl / 2], C.frameDark)
    k.tube(0.028, [s * 0.42, 0.5, cz - cl / 2], [s * 0.42, 0.5, cz + cl / 2], C.frameDark)
    // 后挡泥板（半拱）
    k.box(0.15, 0.03, 0.56, s * TRACK, R + 0.2, REAR_Z, C.black, M.TRIM)
    k.box(0.15, 0.2, 0.03, s * TRACK, R + 0.1, REAR_Z + 0.28, C.black, M.TRIM)
  }
  for (const z of [cz - cl / 2 + 0.05, cz, cz + cl / 2 - 0.05])
    k.tube(0.022, [-0.42, 0.5, z], [0.42, 0.5, z], C.frameDark)
  k.tube(0.035, [-TRACK, R, REAR_Z], [TRACK, R, REAR_Z], C.black, M.TRIM)
  k.box(0.26, 0.18, 0.22, 0, R, REAR_Z, C.black, M.TRIM)
  // 后斗底板 + 不锈钢柜体（门缝、把手）+ 台面
  k.box(cw + 0.08, 0.06, cl + 0.06, 0, deck - 0.03, cz, C.steelDark, M.METAL)
  k.box(cw, counter - deck - 0.03, cl, 0, (deck + counter - 0.03) / 2, cz, C.panel, M.PLAIN)
  for (const s of [-1, 1]) {
    for (const dz of [-0.36, 0.36]) {
      k.box(0.006, counter - deck - 0.08, 0.68, s * (cw / 2 + 0.003), (deck + counter) / 2, cz + dz, C.steel, M.METAL)
      k.box(0.012, 0.02, 0.12, s * (cw / 2 + 0.01), counter - 0.08, cz + dz, C.steelDark, M.METAL)
    }
  }
  // 台面板顶面正好在 counter（= STALL_DIMS.counter.y，摊种道具的 y=0）
  k.box(cw + 0.04, 0.03, cl + 0.04, 0, counter - 0.015, cz, C.steel, M.METAL)
  // 玻璃展柜框：四角立柱 + 顶框（玻璃另成一件）
  const gx = cw / 2 - 0.02,
    gz = cl / 2 - 0.02
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      k.box(0.03, glassTop - counter, 0.03, sx * gx, (counter + glassTop) / 2, cz + sz * gz, C.steel, M.METAL)
  // 顶框只有顾客一侧（+x）这根：摊主一侧敞开，做单视线从这里探进柜里，横一根框会正好挡住台面
  k.box(0.03, 0.03, cl - 0.02, gx, glassTop, cz, C.steel, M.METAL)
  for (const sz of [-1, 1]) k.box(cw - 0.02, 0.03, 0.03, 0, glassTop, cz + sz * gz, C.steel, M.METAL)
  // 尾灯、车牌
  for (const s of [-1, 1]) k.box(0.12, 0.06, 0.02, s * 0.4, deck + 0.12, cz + cl / 2 + 0.01, C.tail, M.LAMP)
  k.box(0.22, 0.11, 0.012, 0, deck + 0.1, cz + cl / 2 + 0.012, C.plate, M.PLAIN)
  if (opts.lid) {
    k.box(cw + 0.1, 0.05, cl + 0.1, 0, glassTop + 0.04, cz, C.steel, M.METAL)
    k.box(0.08, 0.32, cl * 0.92, cw / 2 - 0.1, glassTop + 0.22, cz, C.frameDark)
  }
  const body = k.merge()

  const f = kit()
  wheel(f, 0, far)
  const front = f.merge()
  const r = kit()
  wheel(r, -TRACK, far)
  wheel(r, TRACK, far)
  const rear = r.merge()

  const g: T.BufferGeometry[] = []
  const pane = (w: number, h: number, x: number, y: number, z: number, ry = 0) =>
    g.push(new T.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z))
  const gh = glassTop - counter
  // 顾客一侧（+x）和前后两端是玻璃；摊主一侧（−x）敞开好干活
  pane(cl - 0.04, gh, gx, counter + gh / 2, cz, Math.PI / 2)
  pane(cw - 0.04, gh, 0, counter + gh / 2, cz - gz, 0)
  pane(cw - 0.04, gh, 0, counter + gh / 2, cz + gz, 0)
  const glass = mergeAll(g)
  return {body, front, rear, glass}
}

let glassMat: T.MeshStandardMaterial | null = null
const cache = new Map<string, TrikeParts>()

export interface TrikeMesh {
  mesh: T.Mesh
  /** 按车速转车轮（m/s、帧时长 s）。 */
  spin(speed: number, dt: number): void
}

/**
 * 一辆三轮：根 Mesh 名为 `bike`（沿用电动车的上下车、停车与碰撞），`userData.trike = true`、`paint = TRIKE_PAINT`。
 * 几何按 lid/far 缓存共用，不要 dispose 返回的几何。
 */
export function createTrikeMesh(opts: {lid?: boolean; far?: boolean} = {}): TrikeMesh {
  const key = `${opts.lid ? 1 : 0}${opts.far ? 1 : 0}`
  let parts = cache.get(key)
  if (!parts) {
    parts = buildTrikeParts(opts)
    cache.set(key, parts)
  }
  const mat = vehicleMaterial()
  const mesh = new T.Mesh(parts.body, mat)
  mesh.name = 'bike'
  mesh.userData.trike = true
  mesh.userData.paint = TRIKE_PAINT
  mesh.castShadow = true
  const front = new T.Mesh(parts.front, mat)
  front.position.set(0, R, FRONT_Z)
  const rear = new T.Mesh(parts.rear, mat)
  rear.position.set(0, R, REAR_Z)
  glassMat ??= new T.MeshStandardMaterial({
    color: 0xd8eef2,
    transparent: true,
    opacity: 0.26,
    roughness: 0.04,
    metalness: 0.1,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const glass = new T.Mesh(parts.glass, glassMat)
  glass.renderOrder = 2
  mesh.add(front, rear, glass)
  return {
    mesh,
    spin(speed, dt) {
      const a = (speed * dt) / R
      front.rotation.x -= a
      rear.rotation.x -= a
    },
  }
}
