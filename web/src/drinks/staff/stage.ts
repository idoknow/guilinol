import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { AvatarRig } from '../../walk/avatar-rig.ts'
import { createDrinkCupModel, type DrinkCupVisual } from '../hold/cup-model.ts'
import { DRINKS_MENU_BY_ID } from '../menu/menu.ts'
import { DEFAULT_MASTER_DRINKS_SKIN } from '../menu/skin.ts'
import type { DrinkId } from '../props/catalog.ts'
import { buildRecruitStandee, type RecruitStandeeController } from '../props/recruit-sign.ts'
import type { DrinksCupSlot } from '../shop/anchors.ts'
import { DRINKS_SHOP_BRAND } from '../shop/brand.ts'
import type { DrinksStaffAnchors } from './anchors.ts'
import type { CraftBenchSnapshot, CraftStage } from './craft.ts'
import type { DrinksStaffSnapshot } from './shift.ts'

export interface DrinksStaffStageOptions {
  readonly parent: THREE.Object3D
  readonly anchors: DrinksStaffAnchors
  readonly sampleLocalGroundY?: (lx: number, lz: number) => number
}

export interface DrinksStaffStageMetrics {
  readonly lightsCount: number
  readonly recruitStandeeMounted: boolean
  readonly cupVisible: boolean
  readonly activeCupDrinkId: string | null
  readonly activeSlotY: number
  /** 员工翻板门目标状态（= `snap.staffGateOpen`，与碰撞开关同源）。 */
  readonly staffGateOpen: boolean
  /** 翻板门当前开角（0 = 与吧台沿对齐关闭；{@link DRINKS_STAFF_GATE_OPEN_RAD} = 全开摆向后场）。 */
  readonly staffGateAngleRad: number
  /** 地面进工位引导箭头是否可见。 */
  readonly staffGuideVisible: boolean
  /** 接单小票是否可见（收银台吐票 / 拿在手里）。 */
  readonly ticketVisible: boolean
  /** 走位目标地环是否可见。 */
  readonly travelRingVisible: boolean
  /** 杯子是否端在人物手里（走位中）。 */
  readonly cupCarried: boolean
}

/** 员工翻板门全开角：东 / 西双扇对开，各自摆向后场（-Z）95°。 */
export const DRINKS_STAFF_GATE_OPEN_RAD = (95 * Math.PI) / 180
/** 回弹下限：关门时轻微越过吧台线外摆后回正。 */
const GATE_MIN_RAD = (-12 * Math.PI) / 180
const GATE_TOP_Y = 0.94
/** 西扇铰轴自吧台东端内收 5cm：全开时扇面与石英台面东沿保持 ≥1cm 净距。 */
const GATE_WEST_AXIS_INSET_M = 0.05
/** 两扇关闭时中缝。 */
const GATE_CENTER_GAP_M = 0.04
const GATE_KNUCKLES: ReadonlyArray<readonly [number, number]> = [
  [0.24, 0.4],
  [0.68, 0.84],
]
const GUIDE_COLOR = '#c84b31'
const GUIDE_MAX_OPACITY = 0.72
const GUIDE_SPACING_M = 0.75

function paintVertexColor(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const c = new THREE.Color(hex)
  const n = geo.getAttribute('position').count
  const arr = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r
    arr[i * 3 + 1] = c.g
    arr[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return geo
}

function mergeOwned(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  if (!merged) throw new Error('drinks staff gate: geometry merge failed')
  return merged
}

interface GatePalette {
  readonly cream: string
  readonly red: string
  readonly steel: string
}

/** 单扇翻板（铰轴为原点、沿 +X 伸出）：奶油面板 + 品牌红顶沿 / 腰线 + 钢踢脚板 + 圆润红端柱 + 双铰 + 两面红底奶油心圆标。 */
function buildGateLeafGeometry(len: number, pal: GatePalette): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const slab = (x0: number, x1: number, y0: number, y1: number, halfT: number, hex: string) => {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, halfT * 2)
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0)
    parts.push(paintVertexColor(g, hex))
  }
  const x0 = 0.025
  const x1 = len - 0.02
  slab(x0, x1, 0.16, 0.86, 0.016, pal.cream)
  slab(x0, x1, 0.86, GATE_TOP_Y, 0.02, pal.red)
  slab(x0, x1, 0.5, 0.56, 0.0185, pal.red)
  slab(x0, x1, 0.12, 0.2, 0.0185, pal.steel)
  const stile = new THREE.CylinderGeometry(0.02, 0.02, GATE_TOP_Y - 0.12, 8)
  stile.translate(len - 0.02, (GATE_TOP_Y + 0.12) / 2, 0)
  parts.push(paintVertexColor(stile, pal.red))
  for (const [y0, y1] of GATE_KNUCKLES) {
    const knuckle = new THREE.CylinderGeometry(0.016, 0.016, y1 - y0, 6)
    knuckle.translate(0, (y0 + y1) / 2, 0)
    parts.push(paintVertexColor(knuckle, pal.steel))
    slab(0, 0.06, y0 + 0.02, y1 - 0.02, 0.019, pal.steel)
  }
  for (const side of [1, -1]) {
    const outer = new THREE.CircleGeometry(0.075, 16)
    const inner = new THREE.CircleGeometry(0.042, 12)
    if (side < 0) {
      outer.rotateY(Math.PI)
      inner.rotateY(Math.PI)
    }
    outer.translate(len * 0.5, 0.71, side * 0.0195)
    inner.translate(len * 0.5, 0.71, side * 0.0215)
    parts.push(paintVertexColor(outer, pal.red), paintVertexColor(inner, pal.cream))
  }
  return mergeOwned(parts)
}

/** 地面 V 形引导箭头（平铺于地面，尖端指向局部 -Z）。 */
function buildChevronGeometry(): THREE.BufferGeometry {
  const w = 0.2
  const h = 0.2
  const t = 0.085
  const s = new THREE.Shape()
  s.moveTo(0, h)
  s.lineTo(w, h - w)
  s.lineTo(w, h - w - t)
  s.lineTo(0, h - t)
  s.lineTo(-w, h - w - t)
  s.lineTo(-w, h - w)
  s.closePath()
  const geo = new THREE.ShapeGeometry(s)
  geo.translate(0, -(h - w - t + h) / 2, 0)
  geo.rotateX(-Math.PI / 2)
  return geo
}

export interface DrinksStaffStageController {
  readonly group: THREE.Group
  readonly recruitStandee: RecruitStandeeController
  sync(snap: DrinksStaffSnapshot, dtSec: number, figure?: THREE.Object3D | null): void
  resetCharacterPose(figure?: THREE.Object3D | null): void
  getMetrics(): DrinksStaffStageMetrics
  dispose(): void
}

function resolveTargetCupSlot(anchors: DrinksStaffAnchors, bench: CraftBenchSnapshot): DrinksCupSlot {
  if (bench.stage === 'prep') return anchors.toppingStation.cupSlot
  if (bench.stage === 'pour') {
    return bench.recipe.pour.mode === 'soft_serve'
      ? anchors.iceCreamStation.cupSlot
      : anchors.teaMilkStation.cupSlot
  }
  if (bench.stage === 'finish') {
    if (bench.recipe.finish.kind === 'shake') return anchors.shakeStation.cupSlot
    if (bench.recipe.finish.icon === 'softserve') return anchors.iceCreamStation.cupSlot
    return anchors.teaMilkStation.cupSlot
  }
  return anchors.sealStation.cupSlot
}

/**
 * 蜜雪打工 3D 舞台层（严守单父节点 `slots.staff`、零 `THREE.Light`）：
 * - 门外真实 A 字金属招聘立牌（对齐 `anchors.recruitStandee` + `sampleLocalGroundY`）；
 * - 复用 `IDOK-317` 精细 3D 饮品杯（`mountMode: 'tabletop'`，杯底严丝合缝贴合 `IDOK-314` 工位 `cupSlot`），
 *   随 ①备料→②注液→③摇杯/点缀→④封口→⑤递出餐台实时切换小料/液位/盖勺、带阻尼弹跳与摇晃动效；
 * - 值班操作时微幅驱动玩家双臂工作手势，离班/收台自动归零。
 */
export function createDrinksStaffStage(opts: DrinksStaffStageOptions): DrinksStaffStageController {
  const { parent, anchors, sampleLocalGroundY } = opts

  const group = new THREE.Group()
  group.name = 'drinks-staff-stage'
  group.position.set(0, 0, 0)
  group.rotation.set(0, 0, 0)
  parent.add(group)

  // 1) 门外双面 A 字招聘立牌
  const recruitStandee = buildRecruitStandee({
    brandName: '蜜雪冰城',
    headline: '招聘',
    rolesLine: '调饮师 · 全/兼职',
    salaryLine: '单班现结 · 多劳多得',
    actionHint: '门店直招 · 入职穿工装',
  })
  const standeeGroundY = sampleLocalGroundY
    ? sampleLocalGroundY(anchors.recruitStandee.x, anchors.recruitStandee.z)
    : 0
  recruitStandee.group.position.set(anchors.recruitStandee.x, standeeGroundY, anchors.recruitStandee.z)
  recruitStandee.group.rotation.y = anchors.recruitStandee.yaw
  group.add(recruitStandee.group)

  // 2) 低调地面环标识（零光源，仅在靠近立牌或吧台内待机时轻显）
  const ringGeos: THREE.BufferGeometry[] = []
  const ringMats: THREE.Material[] = []

  const recruitRingGeo = new THREE.RingGeometry(0.42, 0.5, 28)
  recruitRingGeo.rotateX(-Math.PI / 2)
  ringGeos.push(recruitRingGeo)
  const recruitRingMat = new THREE.MeshBasicMaterial({
    color: '#c84b31',
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  ringMats.push(recruitRingMat)
  const recruitRing = new THREE.Mesh(recruitRingGeo, recruitRingMat)
  recruitRing.name = 'drinks-staff-recruit-ring'
  recruitRing.position.set(anchors.recruitStandee.x, standeeGroundY + 0.018, anchors.recruitStandee.z)
  recruitRing.visible = false
  group.add(recruitRing)

  const benchRingGeo = new THREE.RingGeometry(0.36, 0.44, 28)
  benchRingGeo.rotateX(-Math.PI / 2)
  ringGeos.push(benchRingGeo)
  const benchRingMat = new THREE.MeshBasicMaterial({
    color: '#2e5e50',
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  ringMats.push(benchRingMat)
  const benchRing = new THREE.Mesh(benchRingGeo, benchRingMat)
  benchRing.name = 'drinks-staff-bench-ring'
  benchRing.position.set(anchors.teaMilkStation.x, 0.018, anchors.teaMilkStation.z)
  benchRing.visible = false
  group.add(benchRing)

  // 2.5) 员工通道双扇翻板门（东铰贴东墙门垛、西铰挂吧台东端；与碰撞同源 `onDuty || inBackstage` 驱动，零光源）
  const gate = anchors.staffCounterGate
  const gateAxisZ = gate.pivotZ
  const eastAxisX = gate.minX
  const westAxisX = gate.maxX - GATE_WEST_AXIS_INSET_M
  const leafLen = (westAxisX - eastAxisX - GATE_CENTER_GAP_M) / 2
  const gatePalette: GatePalette = {
    cream: DRINKS_SHOP_BRAND.colors.cream,
    red: DRINKS_SHOP_BRAND.colors.red,
    steel: '#aeb6be',
  }
  const gateLeafGeo = buildGateLeafGeometry(leafLen, gatePalette)
  const gateFrameGeo = (() => {
    const parts: THREE.BufferGeometry[] = []
    const block = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, hex: string) => {
      const g = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ)
      g.translate((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2)
      parts.push(paintVertexColor(g, hex))
    }
    // 东门垛（贴东墙内表面）+ 东 / 西固定铰页（西侧铰页挂在吧台东端红收边上）
    const wallX = anchors.backstageBounds.minX + 0.005
    block(wallX, eastAxisX - 0.025, 0, GATE_TOP_Y + 0.02, gateAxisZ - 0.03, gateAxisZ + 0.03, gatePalette.cream)
    const counterEndX = gate.maxX + 0.03
    for (const [y0, y1] of GATE_KNUCKLES) {
      const ym = (y0 + y1) / 2
      block(eastAxisX - 0.025, eastAxisX, ym - 0.03, ym + 0.03, gateAxisZ - 0.012, gateAxisZ + 0.012, gatePalette.steel)
      block(westAxisX, counterEndX, ym - 0.03, ym + 0.03, gateAxisZ - 0.012, gateAxisZ + 0.012, gatePalette.steel)
    }
    return mergeOwned(parts)
  })()
  const gateMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1 })
  const gateGroup = new THREE.Group()
  gateGroup.name = 'drinks-staff-gate'
  const gateFrame = new THREE.Mesh(gateFrameGeo, gateMat)
  gateFrame.name = 'drinks-staff-gate-frame'
  const eastPivot = new THREE.Group()
  eastPivot.name = 'drinks-staff-gate-east'
  eastPivot.position.set(eastAxisX, 0, gateAxisZ)
  const westPivot = new THREE.Group()
  westPivot.name = 'drinks-staff-gate-west'
  westPivot.position.set(westAxisX, 0, gateAxisZ)
  const eastLeaf = new THREE.Mesh(gateLeafGeo, gateMat)
  eastLeaf.name = 'drinks-staff-gate-leaf-east'
  const westLeaf = new THREE.Mesh(gateLeafGeo, gateMat)
  westLeaf.name = 'drinks-staff-gate-leaf-west'
  eastPivot.add(eastLeaf)
  westPivot.add(westLeaf)
  gateGroup.add(gateFrame, eastPivot, westPivot)
  group.add(gateGroup)
  let gateOpen = false
  let gateAngle = 0
  let gateVel = 0
  const applyGateAngle = () => {
    // 东扇 +X 伸出、绕 Y 正转摆向 -Z；西扇同一几何翻转 180° 后反向转，两扇镜像对开
    eastPivot.rotation.y = gateAngle
    westPivot.rotation.y = Math.PI - gateAngle
  }
  applyGateAngle()
  /** 开门临界阻尼（干脆无回弹）；关门轻欠阻尼（越过吧台线少许后回正）。 */
  const stepGate = (dt: number) => {
    const target = gateOpen ? DRINKS_STAFF_GATE_OPEN_RAD : 0
    const omega = gateOpen ? 9 : 7
    const zeta = gateOpen ? 1 : 0.6
    let rem = dt
    while (rem > 1e-6) {
      const h = Math.min(rem, 1 / 120)
      gateVel += (omega * omega * (target - gateAngle) - 2 * zeta * omega * gateVel) * h
      gateAngle += gateVel * h
      rem -= h
    }
    if (gateAngle > DRINKS_STAFF_GATE_OPEN_RAD) {
      gateAngle = DRINKS_STAFF_GATE_OPEN_RAD
      gateVel = Math.min(0, gateVel)
    } else if (gateAngle < GATE_MIN_RAD) {
      gateAngle = GATE_MIN_RAD
      gateVel = Math.max(0, gateVel)
    }
    if (Math.abs(target - gateAngle) < 1e-4 && Math.abs(gateVel) < 1e-3) {
      gateAngle = target
      gateVel = 0
    }
    applyGateAngle()
  }

  // 2.6) 地面进工位引导：门外 → 翻板门洞 → 奶茶工位，暖色 V 形箭头自门口向工位依次呼吸（零光源）
  const guideGeo = buildChevronGeometry()
  const guideGroup = new THREE.Group()
  guideGroup.name = 'drinks-staff-guide'
  guideGroup.visible = false
  group.add(guideGroup)
  const guideMats: THREE.MeshBasicMaterial[] = []
  {
    const gateMidX = (gate.minX + gate.maxX) / 2
    const pts: Array<[number, number]> = [
      [gateMidX, gate.maxZ + 0.45],
      [gateMidX, gate.minZ - 0.25],
      [anchors.teaMilkStation.x, anchors.teaMilkStation.z],
    ]
    // 末段止于工位环外沿之外，箭头不压工位环
    const [bx, bz] = pts[1]!
    const [cx, cz] = pts[2]!
    const lastLen = Math.hypot(cx - bx, cz - bz)
    const stopLen = Math.max(0, lastLen - 0.75)
    pts[2] = [bx + ((cx - bx) * stopLen) / (lastLen || 1), bz + ((cz - bz) * stopLen) / (lastLen || 1)]
    let carry = 0
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, az] = pts[s]!
      const [ex, ez] = pts[s + 1]!
      const segLen = Math.hypot(ex - ax, ez - az)
      if (segLen < 1e-6) continue
      const yaw = Math.atan2(-(ex - ax), -(ez - az))
      let d = carry
      for (; d <= segLen + 1e-6; d += GUIDE_SPACING_M) {
        const mat = new THREE.MeshBasicMaterial({
          color: GUIDE_COLOR,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
        guideMats.push(mat)
        const chevron = new THREE.Mesh(guideGeo, mat)
        chevron.name = `drinks-staff-guide-${guideMats.length - 1}`
        chevron.position.set(ax + ((ex - ax) * d) / segLen, 0.016, az + ((ez - az) * d) / segLen)
        chevron.rotation.y = yaw
        guideGroup.add(chevron)
      }
      carry = Math.max(0, d - segLen)
    }
  }
  let guideFade = 0
  const stepGuide = (want: boolean, dt: number) => {
    const target = want ? 1 : 0
    guideFade += (target - guideFade) * Math.min(1, dt * 6)
    if (!want && guideFade < 0.01) guideFade = 0
    guideGroup.visible = guideFade > 0
    if (!guideGroup.visible) return
    const n = guideMats.length
    for (let i = 0; i < n; i++) {
      const pulse = 0.5 + 0.5 * Math.sin(animClock * 2.4 - i * 0.75)
      guideMats[i]!.opacity = GUIDE_MAX_OPACITY * guideFade * (0.3 + 0.7 * pulse)
    }
  }

  // 3) 复用 IDOK-317 精细 3D 饮品杯（tabletop 模式：杯底精准贴合 y = 0）
  const cupVisual: DrinkCupVisual = createDrinkCupModel(DEFAULT_MASTER_DRINKS_SKIN, {
    mountMode: 'tabletop',
  })
  cupVisual.group.name = 'drinks-staff-bench-cup'
  cupVisual.group.visible = false
  // 吧台制作特写轻微放大 1.28x，远景/手持仍保持真实比例
  cupVisual.group.scale.setScalar(1.28)
  group.add(cupVisual.group)

  // 4) 走位目标地环（IDOK-947）：走向下一道工序时在工位脚下亮一圈朱红环，到位即收
  const travelRingGeo = new THREE.RingGeometry(0.22, 0.3, 28)
  travelRingGeo.rotateX(-Math.PI / 2)
  ringGeos.push(travelRingGeo)
  const travelRingMat = new THREE.MeshBasicMaterial({
    color: GUIDE_COLOR,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  ringMats.push(travelRingMat)
  const travelRing = new THREE.Mesh(travelRingGeo, travelRingMat)
  travelRing.name = 'drinks-staff-travel-ring'
  travelRing.visible = false
  group.add(travelRing)
  let travelRingFade = 0

  // 5) 热敏小票（接单）：收银台上逐行吐出，撕下后拿在手里走到加料台
  const ticketGeo = new THREE.BoxGeometry(0.07, 0.003, 0.13)
  ticketGeo.translate(0, 0, 0.065)
  const ticketMat = new THREE.MeshBasicMaterial({ color: '#f7f3ea' })
  const ticketStripeGeo = new THREE.BoxGeometry(0.05, 0.0035, 0.012)
  ticketStripeGeo.translate(0, 0, 0.022)
  const ticketStripeMat = new THREE.MeshBasicMaterial({ color: DRINKS_SHOP_BRAND.colors.red })
  const ticket = new THREE.Group()
  ticket.name = 'drinks-staff-ticket'
  ticket.add(new THREE.Mesh(ticketGeo, ticketMat), new THREE.Mesh(ticketStripeGeo, ticketStripeMat))
  ticket.visible = false
  group.add(ticket)

  let curCupDrinkId: DrinkId | null = null
  let cupPosX = anchors.toppingStation.cupSlot.x
  let cupPosY = anchors.toppingStation.cupSlot.y
  let cupPosZ = anchors.toppingStation.cupSlot.z
  let cupSlotInitialized = false
  let animClock = 0
  let poseDirty = false
  let disposed = false
  /** 本张小票的杯子是否已从加料台取出（接单之前 / 拿着小票走路时都还没有杯）。 */
  let cupTakenFor: string | null = null
  let ticketPrintFor: string | null = null
  let ticketPrint = 0
  let lastStage: CraftStage | null = null
  let lastStageTicket: string | null = null
  /** 上一道工序收尾手势（撕票 / 落杯 / 递杯）剩余时间。 */
  let gesture: { kind: 'tear' | 'place' | 'handoff'; t: number } | null = null
  const GESTURE_SEC = 0.42
  let heading = 0
  let headingInit = false
  const tmpWorld = new THREE.Vector3()
  const figureLocal = new THREE.Vector3()
  let figureLocalValid = false
  let cupCarried = false

  function applyDrinkToCup(drinkId: DrinkId): void {
    if (curCupDrinkId === drinkId) return
    const item = DRINKS_MENU_BY_ID[drinkId]
    if (!item) return
    curCupDrinkId = drinkId
    cupVisual.setDrink(item)
  }

  function readFigureLocal(figure?: THREE.Object3D | null): void {
    figureLocalValid = false
    if (!figure) return
    figure.getWorldPosition(tmpWorld)
    group.updateWorldMatrix(true, false)
    figureLocal.copy(tmpWorld)
    group.worldToLocal(figureLocal)
    figureLocalValid = Number.isFinite(figureLocal.x) && Number.isFinite(figureLocal.z)
  }

  type Pose = {
    armLX: number
    armLZ: number
    armRX: number
    armRZ: number
    foreLX: number
    foreRX: number
    headX: number
  }

  function writePose(figure: THREE.Object3D, p: Pose): void {
    poseDirty = true
    const rig = figure.userData.avatarRig as AvatarRig | undefined
    if (rig) {
      // 头像骨架约定：手臂 / 前臂绕 X 正向 = 向前抬（同 walk/car.ts 握方向盘、walk/ride.ts 弯腰扶车）；
      // 本文件按「负值 = 前抬」书写（与旧程序化小人一致），写入骨架时取反。
      rig.joints.ArmL?.rotation.set(-p.armLX, 0, p.armLZ)
      rig.joints.ArmR?.rotation.set(-p.armRX, 0, p.armRZ)
      rig.joints.ForearmL?.rotation.set(-p.foreLX, 0, 0)
      rig.joints.ForearmR?.rotation.set(-p.foreRX, 0, 0)
      rig.joints.Head?.rotation.set(p.headX, 0, 0)
      rig.syncPose()
      return
    }
    figure.getObjectByName('ArmL')?.rotation.set(p.armLX, 0, p.armLZ)
    figure.getObjectByName('ArmR')?.rotation.set(p.armRX, 0, p.armRZ)
    figure.getObjectByName('Head')?.rotation.set(p.headX, 0, 0)
  }

  function resetCharacterPose(figure?: THREE.Object3D | null): void {
    if (!figure || !poseDirty) return
    poseDirty = false
    const rig = figure.userData.avatarRig as AvatarRig | undefined
    if (rig) {
      rig.joints.ArmL?.rotation.set(0, 0, 0)
      rig.joints.ArmR?.rotation.set(0, 0, 0)
      rig.joints.ForearmL?.rotation.set(0, 0, 0)
      rig.joints.ForearmR?.rotation.set(0, 0, 0)
      rig.joints.Head?.rotation.set(0, 0, 0)
      rig.syncPose()
      return
    }
    const armL = figure.getObjectByName('ArmL')
    const armR = figure.getObjectByName('ArmR')
    const head = figure.getObjectByName('Head')
    armL?.rotation.set(0, 0, 0)
    armR?.rotation.set(0, 0, 0)
    head?.rotation.set(0, 0, 0)
  }

  /**
   * 人物工作姿势（叠加在步行器动画之后，只改双臂 / 前臂 / 头）：
   * 走位时双手端杯（或单手捏票），到位后按工序做铲料、提壶、拉冰淇淋机、摇杯、压封口、递杯等动作。
   */
  function syncCharacterPose(snap: DrinksStaffSnapshot, figure: THREE.Object3D | null | undefined, carrying: 'cup' | 'ticket' | null): void {
    if (!figure) return
    const bench = snap.bench
    if (!snap.craftingOpen || !bench) {
      if (snap.handoffCup?.active) {
        // 递杯余韵：双臂前伸后缓缓收回
        const t = Math.max(0, Math.min(1, snap.handoffCup.progress))
        const k = Math.sin((1 - t) * Math.PI * 0.5)
        writePose(figure, { armLX: -1.05 * k, armLZ: 0.06 * k, armRX: -1.05 * k, armRZ: -0.06 * k, foreLX: -0.2 * k, foreRX: -0.2 * k, headX: 0.06 * k })
        return
      }
      resetCharacterPose(figure)
      return
    }
    const p: Pose = { armLX: -0.35, armLZ: 0.08, armRX: -0.42, armRZ: -0.08, foreLX: -0.3, foreRX: -0.3, headX: 0.22 }
    const front = Math.abs(snap.travel?.spot.faceYaw ?? Math.PI) < Math.PI / 2

    if (bench.away) {
      if (carrying === 'cup') {
        // 双手捧杯走路：小臂上抬，步伐带一点上下颠
        const bob = Math.sin(animClock * 9) * 0.05
        p.armLX = -0.55 + bob
        p.armRX = -0.55 - bob
        p.armLZ = 0
        p.armRZ = 0
        p.foreLX = -0.55
        p.foreRX = -0.55
        p.headX = 0.08
      } else if (carrying === 'ticket') {
        p.armLX = 0
        p.armLZ = 0
        p.foreLX = 0
        p.armRX = -0.62
        p.armRZ = -0.05
        p.foreRX = -0.85
        p.headX = 0.16
      } else {
        resetCharacterPose(figure)
        return
      }
    } else if (bench.stage === 'accept') {
      // 收银机吐票：右手捏着票头等撕
      const wait = Math.sin(animClock * 2.2) * 0.04
      p.armRX = -0.92 + wait
      p.foreRX = -0.42
      p.armLX = -0.2
      p.foreLX = -0.2
      p.headX = 0.3
    } else if (bench.stage === 'prep') {
      // 左右手交替铲料：最近点的料格决定哪只手
      const pulse = Math.sin((1 - bench.bounceProgress) * Math.PI)
      const right = (bench.lastAddedSlotIndex ?? 0) % 2 === 0
      const scoop = -0.62 - pulse * 0.42
      const rest = -0.36
      p.armRX = right ? scoop : rest
      p.armLX = right ? rest : scoop
      p.foreRX = right ? -0.55 + pulse * 0.4 : -0.3
      p.foreLX = right ? -0.3 : -0.55 + pulse * 0.4
      p.headX = 0.34
    } else if (bench.stage === 'pour') {
      if (bench.recipe.pour.mode === 'soft_serve') {
        // 左手托杯，右手拉冰淇淋机手柄（按住时下拉）
        p.armLX = -0.72
        p.foreLX = -0.6
        p.armRX = bench.pourHolding ? -1.2 + Math.sin(animClock * 6) * 0.03 : -1.5
        p.foreRX = bench.pourHolding ? -0.15 : -0.45
        p.headX = 0.12
      } else {
        // 右手提壶，按住时前倾倾倒
        p.armRX = bench.pourHolding ? -1.08 : -0.7
        p.foreRX = bench.pourHolding ? -0.2 : -0.7
        p.armRZ = -0.12
        p.armLX = -0.5
        p.foreLX = -0.5
        p.headX = 0.3
      }
    } else if (bench.stage === 'finish') {
      if (bench.recipe.finish.kind === 'shake') {
        const shake = Math.sin(animClock * 16) * (bench.finishBeatsDone > 0 && !bench.finishLocked ? 0.34 : 0.08)
        p.armLX = -0.95 + shake
        p.armRX = -0.95 - shake
        p.armLZ = -0.22
        p.armRZ = 0.22
        p.foreLX = -0.9
        p.foreRX = -0.9
        p.headX = 0.1
      } else if (bench.recipe.finish.kind === 'hold') {
        // 挤奶盖 / 点缀：按住时右手小幅画圈
        const swirl = bench.finishHolding ? Math.sin(animClock * 10) * 0.08 : 0
        p.armRX = (bench.finishHolding ? -0.95 : -0.6) + swirl
        p.armRZ = -0.1 + swirl
        p.foreRX = -0.4
        p.armLX = -0.55
        p.foreLX = -0.6
        p.headX = 0.36
      } else {
        p.armLX = -0.5
        p.armRX = -0.5
      }
    } else if (bench.stage === 'seal') {
      // 双手把杯推进封口机，压杆时整体下压
      const press = bench.sealRunning ? 0.18 + Math.sin(animClock * 14) * 0.03 : 0
      p.armLX = -0.72 + press
      p.armRX = -0.88 + press
      p.foreLX = -0.5
      p.foreRX = -0.3 - press
      p.headX = 0.3
    } else {
      // 交付：双手扶杯放在取餐台上，抬头看顾客
      p.armLX = -0.82
      p.armRX = -0.82
      p.armLZ = -0.1
      p.armRZ = 0.1
      p.foreLX = -0.45
      p.foreRX = -0.45
      p.headX = front ? 0.02 : 0.2
    }

    // 收尾手势叠加：撕票（右臂上扬后下拉）/ 放杯（双臂前送）
    if (gesture) {
      const g = Math.sin((1 - gesture.t / GESTURE_SEC) * Math.PI)
      if (gesture.kind === 'tear') {
        p.armRX = Math.min(p.armRX, -1.1 - g * 0.35)
        p.foreRX = -0.2
      } else if (gesture.kind === 'place') {
        p.armLX -= g * 0.2
        p.armRX -= g * 0.2
        p.headX += g * 0.1
      }
    }
    writePose(figure, p)
  }

  function sync(snap: DrinksStaffSnapshot, dtSec: number, figure?: THREE.Object3D | null): void {
    if (disposed) return
    const dt = Math.max(0, Math.min(0.25, Number.isFinite(dtSec) ? dtSec : 0))
    animClock += dt

    // 1) 立牌高亮 & 地面轻环
    recruitStandee.setHighlighted(snap.nearRecruit, snap.onDuty)
    recruitRing.visible = !snap.onDuty && snap.nearRecruit
    if (recruitRing.visible) {
      const s = 1 + Math.sin(animClock * 3.4) * 0.05
      recruitRing.scale.set(s, s, 1)
    }
    benchRing.visible = snap.onDuty && !snap.craftingOpen && !snap.settlingOpen
    if (benchRing.visible) {
      const s = 1 + Math.sin(animClock * 3.0) * 0.04
      benchRing.scale.set(s, s, 1)
    }
    // 翻板门与碰撞同源开合（含下班出门单向滞回）；地面引导仅在值班且尚未进入后场时显示
    gateOpen = snap.staffGateOpen
    stepGate(dt)
    stepGuide(snap.onDuty && !snap.inBackstage && !snap.craftingOpen && !snap.settlingOpen, dt)

    readFigureLocal(figure)
    const bench = snap.craftingOpen ? snap.bench : null
    const travel = bench ? snap.travel : null

    // 工序切换 → 收尾手势
    if (gesture) {
      gesture.t -= dt
      if (gesture.t <= 0) gesture = null
    }
    const ticketId = bench?.ticketId ?? null
    if (bench && lastStageTicket === ticketId && lastStage && lastStage !== bench.stage) {
      if (lastStage === 'accept') gesture = { kind: 'tear', t: GESTURE_SEC }
      else gesture = { kind: 'place', t: GESTURE_SEC }
    }
    lastStage = bench?.stage ?? null
    lastStageTicket = ticketId

    // 2) 走位地环
    const wantRing = Boolean(bench && travel && !travel.atSpot)
    travelRingFade += ((wantRing ? 1 : 0) - travelRingFade) * Math.min(1, dt * 8)
    if (!wantRing && travelRingFade < 0.01) travelRingFade = 0
    travelRing.visible = travelRingFade > 0 && Boolean(travel)
    if (travel && travelRing.visible) {
      travelRing.position.set(travel.spot.x, 0.02, travel.spot.z)
      const s = 1 + Math.sin(animClock * 5) * 0.08
      travelRing.scale.set(s, s, 1)
      travelRingMat.opacity = 0.6 * travelRingFade
    }

    // 走路朝向（shop-local），用于计算手里杯 / 票的位置
    if (figureLocalValid && travel) {
      const dx = travel.spot.x - figureLocal.x
      const dz = travel.spot.z - figureLocal.z
      const want = travel.atSpot || Math.hypot(dx, dz) < 0.05 ? travel.spot.faceYaw : Math.atan2(dx, dz)
      if (!headingInit) {
        heading = want
        headingInit = true
      }
      const diff = Math.atan2(Math.sin(want - heading), Math.cos(want - heading))
      heading += diff * Math.min(1, dt * 12)
    } else {
      headingInit = false
    }

    // 3) 杯与小票
    if (bench && ticketId && bench.stage !== 'accept' && bench.stage !== 'prep') cupTakenFor = ticketId
    if (bench && ticketId && bench.stage === 'prep' && !bench.away) cupTakenFor = ticketId
    if (!bench) cupTakenFor = snap.handoffCup?.active ? cupTakenFor : null
    const hasCup = Boolean(bench && cupTakenFor === ticketId)
    const holdingTicket = Boolean(bench && bench.stage === 'prep' && !hasCup)
    let carrying: 'cup' | 'ticket' | null = null

    // 小票：接单时在收银台吐出，撕下后拿在手里
    if (bench?.stage === 'accept' && !bench.away) {
      if (ticketPrintFor !== ticketId) {
        ticketPrintFor = ticketId
        ticketPrint = 0
      }
      ticketPrint = Math.min(1, ticketPrint + dt / 0.45)
      const slot = anchors.orderDesk.cupSlot
      ticket.visible = true
      ticket.position.set(slot.x + 0.12, slot.y + 0.004, slot.z - 0.06)
      ticket.rotation.set(0, Math.PI, 0)
      ticket.scale.set(1, 1, Math.max(0.05, ticketPrint))
    } else if (holdingTicket && figureLocalValid) {
      carrying = 'ticket'
      const fx = Math.sin(heading)
      const fz = Math.cos(heading)
      ticket.visible = true
      ticket.position.set(figureLocal.x + fx * 0.3 - fz * 0.16, figureLocal.y + 1.02, figureLocal.z + fz * 0.3 + fx * 0.16)
      ticket.rotation.set(-1.1, heading, 0)
      ticket.scale.set(1, 1, 1)
    } else {
      ticket.visible = false
      if (bench?.stage !== 'accept') ticketPrintFor = null
    }

    if (bench && hasCup) {
      applyDrinkToCup(bench.recipe.drinkId)
      cupVisual.setStageVisual({
        showIce: bench.cupVisual.showIce,
        showToppings: bench.cupVisual.showToppings,
        showLid: bench.cupVisual.showLid,
        showStraw: bench.cupVisual.showStraw,
        showSleeve: bench.cupVisual.showSleeve,
      })
      cupVisual.setFillRatio(bench.cupVisual.fillRatio)

      let tx: number
      let ty: number
      let tz: number
      const carried = bench.away && figureLocalValid
      cupCarried = carried
      if (carried) {
        // 双手端在胸前
        carrying = 'cup'
        tx = figureLocal.x + Math.sin(heading) * 0.32
        ty = figureLocal.y + 0.9
        tz = figureLocal.z + Math.cos(heading) * 0.3
      } else {
        const slot = travel?.spot.cupSlot ?? resolveTargetCupSlot(anchors, bench)
        tx = slot.x
        ty = slot.y
        tz = slot.z
      }
      if (!cupSlotInitialized) {
        cupPosX = tx
        cupPosY = ty
        cupPosZ = tz
        cupSlotInitialized = true
      } else {
        const lerpAlpha = Math.min(1, dt * (carried ? 18 : 10))
        cupPosX += (tx - cupPosX) * lerpAlpha
        cupPosY += (ty - cupPosY) * lerpAlpha
        cupPosZ += (tz - cupPosZ) * lerpAlpha
      }

      // 加料 380ms 阻尼弹跳 + 摇杯左右轻晃 + 软冰淇淋打旋
      let bounceY = 0
      if (!carried && bench.bounceProgress < 1) {
        const p = bench.bounceProgress
        bounceY = Math.sin(p * Math.PI * 2.5) * Math.exp(-p * 3.5) * 0.028
      }
      let shakeX = 0
      let tiltZ = 0
      if (!carried && bench.stage === 'finish' && bench.recipe.finish.kind === 'shake' && bench.finishBeatsDone > 0) {
        shakeX = Math.sin(animClock * 22) * 0.018
        tiltZ = Math.sin(animClock * 22) * 0.14
      }
      // 端杯走路时杯面随步伐轻晃
      if (carried) tiltZ = Math.sin(animClock * 9) * 0.05
      cupVisual.group.visible = true
      cupVisual.group.position.set(cupPosX + shakeX, cupPosY + Math.max(0, bounceY), cupPosZ)
      cupVisual.group.rotation.set(0, bench.cupVisual.swirlSpin, tiltZ)
    } else if (snap.handoffCup?.active) {
      cupCarried = false
      // 交付：杯从取餐台内沿推到顾客一侧
      applyDrinkToCup(snap.handoffCup.drinkId)
      cupVisual.setStageVisual()
      cupVisual.setFillRatio(1)
      const t = Math.max(0, Math.min(1, snap.handoffCup.progress))
      const ease = 1 - Math.pow(1 - t, 3)
      const to = anchors.pickupCupSlot
      const fromZ = to.minZ + 0.02
      const toZ = to.maxZ - 0.02
      cupPosX = to.x
      cupPosY = to.y
      cupPosZ = fromZ + (toZ - fromZ) * ease
      cupSlotInitialized = true
      cupVisual.group.visible = true
      cupVisual.group.position.set(cupPosX, cupPosY, cupPosZ)
      cupVisual.group.rotation.set(0, 0, 0)
    } else {
      cupCarried = false
      cupVisual.group.visible = false
      cupSlotInitialized = false
    }

    syncCharacterPose(snap, figure, carrying)
  }

  function countLights(): number {
    let n = 0
    group.traverse(obj => {
      if ((obj as THREE.Light).isLight) n++
    })
    return n
  }

  return {
    group,
    recruitStandee,
    sync,
    resetCharacterPose,
    getMetrics: () => ({
      lightsCount: countLights(),
      recruitStandeeMounted: recruitStandee.group.parent === group,
      cupVisible: cupVisual.group.visible,
      activeCupDrinkId: curCupDrinkId,
      activeSlotY: Math.round(cupPosY * 1000) / 1000,
      staffGateOpen: gateOpen,
      staffGateAngleRad: gateAngle,
      staffGuideVisible: guideGroup.visible,
      ticketVisible: ticket.visible,
      travelRingVisible: travelRing.visible,
      cupCarried,
    }),
    dispose() {
      if (disposed) return
      disposed = true
      recruitStandee.dispose()
      cupVisual.dispose()
      for (const g of ringGeos) g.dispose()
      for (const m of ringMats) m.dispose()
      gateLeafGeo.dispose()
      gateFrameGeo.dispose()
      gateMat.dispose()
      ticketGeo.dispose()
      ticketMat.dispose()
      ticketStripeGeo.dispose()
      ticketStripeMat.dispose()
      guideGeo.dispose()
      for (const m of guideMats) m.dispose()
      group.removeFromParent()
    },
  }
}
