/**
 * 乐满地旅游专线（IDOK-644）纯数据契约：线路、主城站台、园区坐标、片区、碰撞体与性能预算。
 *
 * 零 THREE / DOM 依赖：schedule.ts、collision.ts 与 Node 单测（merryland.test.mjs）直接导入；
 * 3D 构建（station.ts / park/*.ts）也从这里取同一份坐标，保证「看到的」和「走到的」一致。
 *
 * 坐标约定与宿主一致：x 东、z 南、y 上（米）；Object3D.rotation.y = yaw 时，
 * 局部 (lx, lz) → 父系 (lx·cos + lz·sin, −lx·sin + lz·cos)；相机 / walkTo 的 yaw 朝 (−sin, −cos) 看。
 */

export interface MldXZ {
  readonly x: number
  readonly z: number
}

export const MLD_LINE = {
  name: '乐满地旅游专线',
  short: '乐满地专线',
  city: '兴安',
  from: '桂林中心广场',
  to: '兴安灵湖乐满地',
  en: 'MERRYLAND EXPRESS',
  /** 车身侧标。 */
  livery: '桂林 ⇄ 乐满地 MERRYLAND',
} as const

/** 宿主 F 键仲裁用的固定 id（walk/interact-arbiter.ts 放行 tour + solo）。 */
export const MLD_INTERACT_ID = 'merryland_bus_stop'

// ── 主城站台 ─────────────────────────────────────────────────────────────
// 中心广场北沿（铺装环内，距出生点约 50 m，首屏 130° 视野外）。站台局部系：+x 沿广场 E 轴（= 大巴行进方向），
// +z 指向广场（S 轴，偏南）。大巴走 −z 一侧的落客道，右侧车门朝站台。

const PLAZA_E = { x: 0.938, z: 0.346 } as const

export const MLD_STOP = {
  id: MLD_INTERACT_ID,
  name: '乐满地旅游专线站',
  world: { x: -828.2, z: 175.0 },
  /** 站台局部系 rotation.y：局部 +x → 广场 E 轴。 */
  yaw: Math.atan2(-PLAZA_E.z, PLAZA_E.x),
  /** 采样不到地面时的兜底高程（中心广场铺装面，同 xiaoxianggang/frame.ts surfaceY）。 */
  fallbackGrade: 153.87,
  /** walkTo 落点（站台局部）：候车区，面朝落客道与电子站牌。 */
  land: { x: 0.8, z: 0.4 },
  /** 停靠时前门正对的路缘点（站台局部）。 */
  door: { x: 0.6, z: -1.75 },
  /** 大巴中心线（站台局部 z）。 */
  laneZ: -3.18,
  /** 停靠时车身中心（站台局部 x）。 */
  dockX: -3.7,
  /** 进站前从多远驶来、驶离后开出多远（沿 +x，米）。 */
  approach: 70,
  leave: 85,
  /** 两端各留多少米做淡入淡出，不在视野里硬生生冒出来。 */
  fadeSpan: 9,
  platform: { minX: -6.2, maxX: 6.9, minZ: -1.75, maxZ: 1.95 },
  /** 电子站牌立柱（站台局部）。 */
  pylon: { x: 5.6, z: -0.55 },
  /** F 交互 / 自动弹卡 / 去站台小签隐藏 / 3D 可见的半径（米）。 */
  interactRadius: 7.5,
  cardRadius: 13,
  pillHideRadius: 32,
  visibleRadius: 950,
} as const

export function stopLocalToWorld(lx: number, lz: number): MldXZ {
  const c = Math.cos(MLD_STOP.yaw)
  const s = Math.sin(MLD_STOP.yaw)
  return { x: MLD_STOP.world.x + lx * c + lz * s, z: MLD_STOP.world.z - lx * s + lz * c }
}

export function worldToStopLocal(x: number, z: number): MldXZ {
  const c = Math.cos(MLD_STOP.yaw)
  const s = Math.sin(MLD_STOP.yaw)
  const dx = x - MLD_STOP.world.x
  const dz = z - MLD_STOP.world.z
  return { x: dx * c - dz * s, z: dx * s + dz * c }
}

/** 宿主 walkTo / camera.rotation.y 约定：朝 dir 看的 yaw。 */
export function yawFacing(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

/** 站台落点（世界）与朝向：面朝落客道（站台局部 −z）。 */
export function stopLanding(): { x: number; z: number; yaw: number } {
  const p = stopLocalToWorld(MLD_STOP.land.x, MLD_STOP.land.z)
  const ahead = stopLocalToWorld(MLD_STOP.land.x + 1.2, MLD_STOP.land.z - 3)
  return { x: p.x, z: p.z, yaw: yawFacing(ahead.x - p.x, ahead.z - p.z) }
}

// ── 园区（独立场景，地图外） ──────────────────────────────────────────────

/**
 * 园区地面的世界高度。与主城铺装同一量级（look.heightFogBase = 150），
 * 共享的高度雾公式在园区里读出与桂林市区一致的空气感，而不是整片泡在谷底浓雾里。
 */
export const MLD_PARK_Y = 152

export type MldZoneId = 'gate' | 'avenue' | 'lake' | 'bridge' | 'dream' | 'china' | 'pirate' | 'west' | 'pacific'

export interface MldZone {
  readonly id: MldZoneId
  readonly name: string
  readonly en: string
  readonly x: number
  readonly z: number
  readonly r: number
}

/** 六大主题片区（含正门迎宾广场）的中心与辨识半径。 */
export const MLD_ZONES: readonly MldZone[] = [
  { id: 'gate', name: '迎宾广场', en: 'Welcome Plaza', x: 0, z: 146, r: 62 },
  { id: 'dream', name: '梦幻世界', en: 'Dream World', x: 112, z: -104, r: 58 },
  { id: 'china', name: '欢乐中国城', en: 'Joy China Town', x: -112, z: -106, r: 58 },
  { id: 'pirate', name: '海盗村', en: 'Pirate Village', x: -158, z: -28, r: 44 },
  { id: 'west', name: '美国西部', en: 'Wild West', x: 162, z: 48, r: 56 },
  { id: 'pacific', name: '南太平洋', en: 'South Pacific', x: -122, z: 74, r: 54 },
]

export const MLD_ZONE_LABEL: Record<MldZoneId, { name: string; en: string }> = {
  gate: { name: '迎宾广场', en: 'Welcome Plaza' },
  avenue: { name: '迎宾大道', en: 'Grand Avenue' },
  lake: { name: '灵湖 · 环湖游线', en: 'Lingjing Lake Loop' },
  bridge: { name: '风雨桥', en: 'Wind & Rain Bridge' },
  dream: { name: '梦幻世界', en: 'Dream World' },
  china: { name: '欢乐中国城', en: 'Joy China Town' },
  pirate: { name: '海盗村', en: 'Pirate Village' },
  west: { name: '美国西部', en: 'Wild West' },
  pacific: { name: '南太平洋', en: 'South Pacific' },
}

/** 灵湖：东西长、南北窄，正中收腰（风雨桥跨腰）。 */
export const MLD_LAKE = {
  cx: 0,
  cz: -30,
  rx: 120,
  rz: 48,
  /** 收腰比例：θ = ±90° 处半径缩到 (1 − waist)。 */
  waist: 0.34,
  waterY: -0.55,
  bedY: -2.6,
  /** 岸线起伏（振幅 m, 频次, 相位），桥头附近被收腰掩码压平。 */
  wobble: [
    [3.2, 3, 0.4],
    [2.1, 5, 1.7],
    [1.4, 7, 2.9],
  ] as readonly (readonly [number, number, number])[],
} as const

const TAU = Math.PI * 2

function angleDelta(a: number, b: number): number {
  let d = (a - b) % TAU
  if (d > Math.PI) d -= TAU
  if (d < -Math.PI) d += TAU
  return d
}

function waistMask(theta: number): number {
  return Math.exp(-(angleDelta(theta, Math.PI / 2) ** 2) / 0.16) + Math.exp(-(angleDelta(theta, -Math.PI / 2) ** 2) / 0.16)
}

/** θ = atan2(z − cz, x − cx) 方向上湖岸到湖心的距离。 */
export function lakeRadius(theta: number): number {
  const { rx, rz, waist, wobble } = MLD_LAKE
  const c = Math.cos(theta) / rx
  const s = Math.sin(theta) / rz
  const base = 1 / Math.sqrt(c * c + s * s)
  const w = Math.min(1, waistMask(theta))
  let bumps = 0
  for (const [amp, k, phase] of wobble) bumps += amp * Math.sin(k * theta + phase)
  return base * (1 - waist * w) + bumps * (1 - w)
}

/** 点到湖岸的有符号距离：< 0 在水里，> 0 在岸上（沿径向近似）。 */
export function lakeSignedDistance(x: number, z: number): number {
  const dx = x - MLD_LAKE.cx
  const dz = z - MLD_LAKE.cz
  return Math.hypot(dx, dz) - lakeRadius(Math.atan2(dz, dx))
}

const southShore = MLD_LAKE.cz + lakeRadius(Math.PI / 2)
const northShore = MLD_LAKE.cz - lakeRadius(-Math.PI / 2)

/** 跨湖仿程阳风雨侗桥：南北向，沿 x = 0。 */
export const MLD_BRIDGE = {
  x: 0,
  halfWidth: 2.5,
  deckY: 1.55,
  /** 两端引桥（从地面升到桥面）的长度。 */
  ramp: 7,
  /** 南端（迎宾大道一侧）与北端（鼓楼小广场）的 z。 */
  south: southShore + 5.5,
  north: northShore - 5.5,
  southShore,
  northShore,
} as const

/** 海盗村临水栈桥：东西向，从西岸伸进西湖湾。 */
export const MLD_PIER = {
  minX: -124,
  maxX: -96,
  minZ: -33,
  maxZ: -27,
  deckY: 0.6,
  ramp: 3,
} as const

/** 栈桥栏杆起点（x）：西岸水线约在 x ≈ −116.3，栏杆从水线外 0.5 m 开始。 */
export const MLD_PIER_RAIL_FROM = -116.8

/** 园区步行边界（椭圆）。 */
export const MLD_BOUNDARY = { cx: 0, cz: 15, rx: 245, rz: 200 } as const

/** 地标锚点：构建与碰撞共用。yaw 为 rotation.y。 */
export const MLD_PARK = {
  /** 下车点：返程站台西侧空地，面朝北边的大门。 */
  arrival: { x: -4, z: 186.6, yaw: 0 },
  /** 返程大巴（车身中心，车头朝西，右侧车门朝北边站台）。 */
  returnBus: { x: 3, z: 190.6, yaw: Math.PI / 2 },
  /** 返程站台候车亭中心（大巴北侧，偏东让出车门前空地）。 */
  returnShelter: { x: 8.5, z: 186.4 },
  /** 正门：城堡钟楼 + 彩拱，门洞朝南。 */
  gate: { x: 0, z: 108 },
  ticketBooths: [
    { x: -27, z: 128 },
    { x: 27, z: 128 },
  ],
  welcomeBed: { x: 0, z: 152, r: 6.5 },
  /** 摩天轮：轮面正对大门（局部 +z = 轮轴朝向迎宾广场），A 字支腿沿轮面左右张开。 */
  wheel: { x: 132, z: -122, radius: 33, hubY: 38.5, yaw: Math.atan2(-132, 230), legSpread: 14, axleHalf: 4.6 },
  /** 旋转木马：梦幻广场西北侧，偏离辐射步道轴线约 18 m（不挡入园动线）。 */
  carousel: { x: 100, z: -114, r: 8.5 },
  /** 结构物局部 +z = 正面（牌匾面），这里都朝向灵湖。 */
  /** 牌楼正骑在中国城辐射步道中线上（湖心 → 片区广场连线，x = −86 处 z ≈ −87.85）。 */
  chinaGate: { x: -86, z: -87.85, yaw: Math.atan2(86, 57.85) },
  chinaTower: { x: -136, z: -130, yaw: Math.atan2(136, 100) },
  /** 海盗船：船首朝东（局部 +z → 世界 +x），船尾离西岸水线 ≥ 5 m。 */
  ship: { x: -94, z: -16, yaw: Math.PI / 2 },
  lighthouse: { x: -104, z: -52 },
  saloon: { x: 150, z: 58, yaw: -Math.PI / 2 },
  waterTower: { x: 164, z: 34 },
  mesas: [
    { x: 196, z: 18, r: 16, h: 24 },
    { x: 214, z: 62, r: 14, h: 31 },
    { x: 180, z: 92, r: 12, h: 18 },
  ],
  fountain: { x: 66, z: -32, r: 9 },
  /** 鼓楼小广场：桥北头往北，避开环湖步道（北段 z ≈ −69…−76）。 */
  drumPlaza: { x: 0, z: -86 },
} as const

export interface MldCircleObstacle {
  readonly kind: 'circle'
  readonly x: number
  readonly z: number
  readonly r: number
  readonly label: string
}

export interface MldBoxObstacle {
  readonly kind: 'box'
  readonly x: number
  readonly z: number
  /** 局部半宽（x）与半深（z）。 */
  readonly hw: number
  readonly hd: number
  /** rotation.y。 */
  readonly rot: number
  readonly label: string
}

export type MldObstacle = MldCircleObstacle | MldBoxObstacle

const circle = (x: number, z: number, r: number, label: string): MldCircleObstacle => ({ kind: 'circle', x, z, r, label })
const box = (x: number, z: number, hw: number, hd: number, rot: number, label: string): MldBoxObstacle => ({
  kind: 'box', x, z, hw, hd, rot, label,
})

/** 返程站牌柱相对候车亭中心的 x 偏移：在亭子东侧、车尾之外（原 −6.4 正挡在大巴侧身字样前）。 */
export const MLD_RETURN_PYLON_DX = 6.3

function obstacles(): MldObstacle[] {
  const P = MLD_PARK
  const out: MldObstacle[] = []
  // 返程大巴与候车亭（后墙 + 座椅），车门前空地保持通畅。
  out.push(box(P.returnBus.x, P.returnBus.z, 1.32, 6.1, P.returnBus.yaw, 'return-bus'))
  out.push(box(P.returnShelter.x, P.returnShelter.z - 1.35, 4.6, 0.22, 0, 'return-shelter-back'))
  out.push(box(P.returnShelter.x, P.returnShelter.z - 0.75, 3.2, 0.32, 0, 'return-shelter-bench'))
  out.push(circle(P.returnShelter.x + MLD_RETURN_PYLON_DX, P.returnShelter.z + 1.0, 0.45, 'return-pylon'))
  // 正门：钟楼两侧实体 + 城墙段，留中门洞（|x| < 3）与两侧小门洞（|x| ≈ 10）。
  const g = P.gate
  out.push(box(g.x - 3.9, g.z - 2, 0.9, 4.5, 0, 'gate-tower-w'))
  out.push(box(g.x + 3.9, g.z - 2, 0.9, 4.5, 0, 'gate-tower-e'))
  for (const side of [-1, 1]) {
    out.push(box(g.x + side * 6.4, g.z - 1, 1.6, 0.9, 0, 'gate-wall-inner'))
    out.push(box(g.x + side * 14.1, g.z - 1, 2.1, 0.9, 0, 'gate-wall-outer'))
    out.push(circle(g.x + side * 19.2, g.z, 3.4, 'gate-turret'))
    out.push(box(g.x + side * 11, g.z + 12, 5, 1.1, 0, 'check-flowerbed'))
  }
  // 大门两翼围栏：园区只能从门洞进出。
  for (const side of [-1, 1]) out.push(box(g.x + side * 120, g.z - 1, 97.5, 0.35, 0, 'gate-fence'))
  for (const b of P.ticketBooths) out.push(box(b.x, b.z, 2.7, 2.2, 0, 'ticket-booth'))
  out.push(circle(P.welcomeBed.x, P.welcomeBed.z, P.welcomeBed.r + 0.4, 'welcome-bed'))
  // 梦幻世界：摩天轮基座 + A 字支腿、旋转木马。
  const w = P.wheel
  out.push(circle(w.x, w.z, 7.5, 'wheel-base'))
  for (const [lx, lz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
    const c = Math.cos(w.yaw)
    const s = Math.sin(w.yaw)
    const px = lx * w.legSpread
    const pz = lz * w.axleHalf
    out.push(circle(w.x + px * c + pz * s, w.z - px * s + pz * c, 1.2, 'wheel-leg'))
  }
  out.push(circle(P.carousel.x, P.carousel.z, P.carousel.r + 0.3, 'carousel'))
  // 欢乐中国城：牌楼两侧柱、城楼墙基。
  const cg = P.chinaGate
  for (const side of [-1, 1]) {
    const c = Math.cos(cg.yaw)
    const s = Math.sin(cg.yaw)
    for (const lx of [side * 7.2, side * 2.6]) out.push(circle(cg.x + lx * c, cg.z - lx * s, lx === side * 7.2 ? 0.9 : 0.7, 'china-gate-post'))
  }
  // 风雨桥北头鼓楼。
  out.push(circle(P.drumPlaza.x, P.drumPlaza.z, 4.2, 'drum-tower'))
  out.push(box(P.chinaTower.x, P.chinaTower.z, 19, 5.5, P.chinaTower.yaw, 'china-tower'))
  // 海盗村：灯塔、木屋。
  out.push(circle(P.lighthouse.x, P.lighthouse.z, 5.2, 'lighthouse'))
  out.push(box(-156, -10, 5, 4, 0.2, 'pirate-tavern'))
  out.push(box(-160, -46, 4, 3.5, -0.3, 'pirate-shack'))
  // 美国西部：酒馆、水塔、红砂岩台地。
  out.push(box(P.saloon.x, P.saloon.z, 8, 5.5, P.saloon.yaw, 'saloon'))
  out.push(circle(P.waterTower.x, P.waterTower.z, 3.2, 'water-tower'))
  for (const m of P.mesas) out.push(circle(m.x, m.z, m.r + 1.5, 'mesa'))
  // 南太平洋：图腾柱、茅草屋。
  for (const t of PACIFIC_TOTEMS) out.push(circle(t.x, t.z, 0.8, 'totem'))
  out.push(circle(-152, 58, 4.4, 'tiki-hut'))
  // 风雨桥与栈桥栏杆：只能从桥头上下，不会从引桥侧面跌下。
  const br = MLD_BRIDGE
  const bridgeLen = br.south - br.north
  for (const side of [-1, 1]) {
    out.push(box(br.x + side * (br.halfWidth + 0.15), (br.south + br.north) / 2, 0.15, bridgeLen / 2, 0, 'bridge-rail'))
  }
  const pr = MLD_PIER
  // 栏杆从水线前一点开始：岸上那段栈桥两侧敞开，环湖亲水步道可以横穿。
  const railX0 = MLD_PIER_RAIL_FROM
  out.push(box((railX0 + pr.maxX) / 2, pr.minZ - 0.12, (pr.maxX - railX0) / 2, 0.12, 0, 'pier-rail'))
  out.push(box((railX0 + pr.maxX) / 2, pr.maxZ + 0.12, (pr.maxX - railX0) / 2, 0.12, 0, 'pier-rail'))
  out.push(box(pr.maxX + 0.12, (pr.minZ + pr.maxZ) / 2, 0.12, (pr.maxZ - pr.minZ) / 2, 0, 'pier-rail'))
  return out
}

export const PACIFIC_TOTEMS: readonly MldXZ[] = [
  { x: -140, z: 94 },
  { x: -127, z: 104 },
  { x: -152, z: 82 },
]

export const MLD_OBSTACLES: readonly MldObstacle[] = obstacles()

/** 返程大巴前门（世界 XZ）：F 交互点。 */
export function returnDoorPoint(): MldXZ {
  const b = MLD_PARK.returnBus
  const c = Math.cos(b.yaw)
  const s = Math.sin(b.yaw)
  // 大巴局部：+x = 右侧（车门侧），−z = 车头；门在 (1.9, −5.05)，略向外留出站立位。
  const lx = 1.9
  const lz = -5.05
  return { x: b.x + lx * c + lz * s, z: b.z - lx * s + lz * c }
}

// ── 第一人称游园 ─────────────────────────────────────────────────────────

export const MLD_PLAYER = {
  radius: 0.35,
  eye: 1.62,
  walk: 4.3,
  run: 8.6,
  accel: 12,
  fovDeg: 62,
  pitchMin: -1.15,
  pitchMax: 1.05,
  lookRadPerPx: 0.0032,
  touchLookRadPerPx: 0.0052,
  returnRadius: 6.5,
} as const

// ── 性能预算（园区场景单帧） ──────────────────────────────────────────────

export const MLD_BUDGET = {
  drawCalls: 90,
  triangles: 160_000,
  textureBytes: 16 * 1024 * 1024,
  fpsDesktop: 60,
  fpsMobile: 30,
} as const
