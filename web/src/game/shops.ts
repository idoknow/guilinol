/**
 * Universal Shop Trigger Registry (`web/src/game/shops.ts`).
 *
 * Declarative registry for Guilin commercial venues (IDOK-121 / IDOK-122 / IDOK-126 / IDOK-127):
 *  - `shop_nikoniko_apparel`: 漓尚服饰 · 微笑堂店 (Weixiaotang Plaza east/NE apron, clear of canopies & camphor trees)
 *  - `shop_shizijie_ebike`: 漓行电驴行 · 十字街总店 (Shizijie NE_ANNEX Jiefang East apron, clear of camphor trees at (88,6.5)/(108,11.2))
 *  - `shop_shizijie_smoke`: 桂香烟酒 · 十字街店 (Nanfang Mansion Zhongshan Rd bay 0 at the NW corner; docs/smoking.md)
 *  - 21 city branches (7 per brand) + 8 桂柳棋牌室 parlors from `shop-branches.ts`, registered after the three flagships; each gets a runtime storefront (`play/branch-storefronts.ts`).
 *
 * Enforces `quietCheck: true` on both registration and runtime proximity queries.
 * Stage 2B/2C can fine-tune coordinates via `updateShopTrigger()` without touching interaction or transaction logic.
 */

import type {PersonalEbikeModelId} from './catalog'
import {isPointInQuietZone} from './quiet-zones'
import {BRANCH_SHOPS} from './shop-branches'

export type ShopKind = 'clothing' | 'ebike' | 'smoke' | 'cards'

export interface ShopCameraRig {
  /** Showcase center point (world meters). */
  stagePos: [number, number, number]
  /** Initial subject facing yaw (radians). */
  stageYaw: number
  /** Default spherical orbit radius (meters). */
  orbitRadius: number
  minRadius: number
  maxRadius: number
  /** Camera elevation pitch (radians, default 0.14..0.24). */
  pitchRad: number
  /** Vertical focus offset above stagePos.y (avatar ~1.05m, e-bike ~0.72m). */
  targetHeightOffset: number
  fovDeg: number
}

export interface ShopDisplayStand {
  readonly id: string
  readonly modelId: PersonalEbikeModelId
  /** World showcase plinth center [x, y, z]; runtime Y snaps dynamically to loaded landmark plinth top. */
  readonly pos: [number, number, number]
  /** Subject facing yaw (Three.js -Z forward convention). */
  readonly yaw: number
  /** Plinth elevation above local apron surface (meters). */
  readonly plinthHeight: number
}

export interface ShopTriggerDef {
  shopId: string
  kind: ShopKind
  displayName: string
  brandName: string
  landmarkId: string
  triggerPos: [number, number, number]
  triggerRadius: number
  hintRadius: number
  facingYaw: number
  cameraRig: ShopCameraRig
  displayStands?: readonly ShopDisplayStand[]
  deliveryBay?: {x: number; y: number; z: number; yaw: number}
  testRideSpawn?: {x: number; y: number; z: number; yaw: number}
  serviceBay?: {x: number; y: number; z: number; radius: number}
  /**
   * Runtime storefront dressing (smoke shop only): the bay's facade frame at the landmark base height (origin on the bay
   * centre line, z = 0 on the pipeline strip pose line) and the Three.js `rotation.y` that turns storefront-local +Z out
   * of the wall (+X runs along the facade).
   */
  frontage?: {x: number; y: number; z: number; yaw: number}
  quietCheck: true
  mapMarker: {
    label: string
    badge: string
    keywords: string
  }
}

export interface NearbyShopHit {
  shop: ShopTriggerDef
  distance: number
  dy: number
  inReach: boolean
}

export interface NearbyServiceBayHit {
  shop: ShopTriggerDef
  distance: number
  dy: number
  bay: NonNullable<ShopTriggerDef['serviceBay']>
}

const DEFAULT_SHOPS: readonly ShopTriggerDef[] = [
  {
    shopId: 'shop_nikoniko_apparel',
    kind: 'clothing',
    displayName: '漓尚服饰 · 微笑堂店',
    brandName: '漓尚服饰',
    landmarkId: 'nikoniko',
    // nikoniko anchor (-974.905, 151.5, -121.586) + EastWing_Main bay 5+6 wall center (48.713, 16.147).
    // triggerPos (+1.95 m) & stagePos (+2.15 m) sit squarely on +0.247 m Zhongshan M. Rd sidewalk inside apron:
    // ~1.0 m inside sidewalk curb, >5.7 m from carriageway, >=7.5 m from Lamp_N, >=17 m from Pylon_E.
    triggerPos: [-924.31, 151.75, -104.93],
    triggerRadius: 3.2,
    hintRadius: 18,
    facingYaw: -1.8348,
    cameraRig: {
      stagePos: [-924.12, 151.75, -104.88],
      stageYaw: 1.3068,
      orbitRadius: 2.4,
      minRadius: 1.8,
      maxRadius: 3.6,
      pitchRad: 0.14,
      targetHeightOffset: 1.05,
      fovDeg: 44,
    },
    quietCheck: true,
    mapMarker: {
      label: '微笑堂服装店',
      badge: '服饰',
      keywords: '微笑堂服装店漓尚服饰买衣服换装衣橱nikoniko',
    },
  },
  {
    shopId: 'shop_shizijie_ebike',
    kind: 'ebike',
    displayName: '漓行电驴行 · 十字街总店',
    brandName: '漓行电驴行',
    landmarkId: 'shizijie',
    // Post-#90 shizijie anchor (-879.750, 151.300, -169.626), NE_ANNEX bays 3+4 wall center local (100.35, 6.82):
    // outward normal n = (-0.2296, +0.9733), tangent u = (+0.9733, +0.2296), cleanly between camphor trees
    // Tree_M (88.0, 6.5) and Tree_E (108.0, 11.2). Runtime Y resolves dynamically via ground/supportAt.
    triggerPos: [-780.05, 151.99, -160.08], // u=0.0, d=+2.8m
    // Keep triggerRadius (2.2 m) cleanly clear of deliveryBay (2.83 m away) so standing beside a newly delivered
    // personal e-bike mounts it ('骑我的电摩') instead of accidentally re-opening the shop.
    triggerRadius: 2.2,
    hintRadius: 18,
    facingYaw: 2.91, // Three.js -Z facing +n (south-southwest toward Jiefang East Rd)
    cameraRig: {
      // Forward on open sidewalk at d=+4.2m so full 360° orbit never clips NE_ANNEX wall/piers.
      stagePos: [-780.37, 151.99, -158.71],
      // Camera azimuth on street side (-0.92 rad -> classic 3/4 front-side showcase framing with storefront behind).
      stageYaw: -0.92,
      orbitRadius: 3.35,
      minRadius: 2.2,
      maxRadius: 4.5,
      pitchRad: 0.16,
      targetHeightOffset: 0.72,
      fovDeg: 42,
    },
    // Three raised granite exhibition plinths on expanded ne_apron (u = -3.0 / 0.0 / +3.0, d = +1.75m, 3/4 dealership display stance)
    displayStands: [
      {id: 'stand_lijiang_light', modelId: 'lijiang_light', pos: [-782.72, 151.99, -161.79], yaw: 2.18, plinthHeight: 0.16},
      {id: 'stand_city_range', modelId: 'city_range', pos: [-779.80, 151.99, -161.10], yaw: 2.38, plinthHeight: 0.16},
      {id: 'stand_xiangshan_gt', modelId: 'xiangshan_gt', pos: [-776.88, 151.99, -160.41], yaw: 3.64, plinthHeight: 0.16},
    ],
    // u=+1.5, d=+5.2m on open sidewalk next to non-motorized lane; -Z yaw=+1.3391 faces west along Jiefang East Rd
    deliveryBay: {x: -779.14, y: 151.99, z: -157.40, yaw: 1.3391},
    // u=0.0, d=+12.4m on Jiefang East Rd carriageway (vehicles.bin pavement=True), -Z yaw=+1.3391 faces west
    testRideSpawn: {x: -782.25, y: 151.84, z: -150.73, yaw: 1.3391},
    // u=-6.2, d=+3.2m directly in front of dual-gun fast charger at (u=-6.2, d=+1.70), non-overlapping with triggerPos
    serviceBay: {x: -786.17, y: 151.87, z: -161.11, radius: 2.6},
    quietCheck: true,
    mapMarker: {
      label: '漓行电驴行',
      badge: '电摩',
      keywords: '十字街电动车行漓行电驴行买车试驾改装充电维修',
    },
  },
  {
    shopId: 'shop_shizijie_smoke',
    kind: 'smoke',
    displayName: '桂香烟酒 · 十字街店',
    brandName: '桂香烟酒',
    landmarkId: 'shizijie',
    // shizijie anchor (-879.750, 151.5, -169.626) + Nanfang Mansion's Zhongshan Rd strip (-11.67,-51.43)->(1.66,-98.94),
    // 8 bays of 6.168 m (pipeline/landmarks/shizijie.py `_commercial_strip`, seed 3): bay 0 is the one next to the NW
    // corner, 54 m from the crossing centre. Its generic 「济康本草堂」 sign is covered by the runtime storefront
    // (web/src/smoke/storefront.ts). Outward normal n = (+0.9627, +0.2701) toward Zhongshan Middle Rd; triggerPos sits at
    // d = +2.1 m on the apron, ~124 m from 漓尚服饰 and ~125 m from 漓行电驴行. The shared e-bikes parked in front of bay 1
    // and the streetlamp between bays 1/2 stay > 5 m off the trigger.
    triggerPos: [-888.26, 151.75, -223.37],
    triggerRadius: 2.2,
    hintRadius: 18,
    facingYaw: -1.8443,
    cameraRig: {
      stagePos: [-888.26, 151.75, -223.37],
      stageYaw: 1.2973,
      orbitRadius: 2.4,
      minRadius: 1.8,
      maxRadius: 3.6,
      pitchRad: 0.14,
      targetHeightOffset: 1.05,
      fovDeg: 44,
    },
    frontage: {x: -890.279, y: 151.5, z: -223.939, yaw: 1.2973},
    quietCheck: true,
    mapMarker: {
      label: '桂香烟酒',
      badge: '香烟',
      keywords: '香烟铺烟铺买烟烟酒店桂香烟酒十字街南方大厦中山中路',
    },
  },
  {
    // 桂火改装 · 乐群路旗舰店（docs/emoto-mod.md）：乐群路南侧 x≈-872 那排三层临街楼。路中线方向 t = (0.9643, 0.2647)，
    // 楼面在路中线南 13.7 m，店门朝路（外法向 o = (+0.2647, -0.9643)）。门面和触发点开局按估算放，走近时
    // mod-garage/storefront.ts 用楼体射线量实际楼面再挪（同分店铺面）。只开改装台，不卖车（nearestShopOf 跳过它）。
    shopId: 'shop_lequn_modgarage',
    kind: 'ebike',
    displayName: '桂火改装 · 乐群路旗舰店',
    brandName: '桂火改装',
    landmarkId: 'lequn_road',
    triggerPos: [-874.81, 155.5, -394.52],
    triggerRadius: 2.4,
    hintRadius: 20,
    facingYaw: -0.2679,
    cameraRig: {
      stagePos: [-872.99, 155.5, -396.61],
      stageYaw: 2.2537,
      orbitRadius: 3.2,
      minRadius: 2.2,
      maxRadius: 4.6,
      pitchRad: 0.15,
      targetHeightOffset: 0.7,
      fovDeg: 42,
    },
    quietCheck: true,
    mapMarker: {
      label: '桂火改装',
      badge: '改装',
      keywords: '乐群路桂火改装电摩改装店电动车改装轮毂灯光喇叭烧胎炸街',
    },
  },
]

const registry = new Map<string, ShopTriggerDef>()

function assertShopOutsideQuietZones(def: ShopTriggerDef): void {
  if (!def.quietCheck) throw new Error(`Shop ${def.shopId} must enable quietCheck: true`)
  if (isPointInQuietZone(def.triggerPos[0], def.triggerPos[2])) {
    throw new Error(`Shop trigger ${def.shopId} falls inside a campus quiet zone`)
  }
  if (def.deliveryBay && isPointInQuietZone(def.deliveryBay.x, def.deliveryBay.z)) {
    throw new Error(`Shop deliveryBay ${def.shopId} falls inside a campus quiet zone`)
  }
  if (def.testRideSpawn && isPointInQuietZone(def.testRideSpawn.x, def.testRideSpawn.z)) {
    throw new Error(`Shop testRideSpawn ${def.shopId} falls inside a campus quiet zone`)
  }
  if (def.serviceBay && isPointInQuietZone(def.serviceBay.x, def.serviceBay.z)) {
    throw new Error(`Shop serviceBay ${def.shopId} falls inside a campus quiet zone`)
  }
}

export function registerShop(def: ShopTriggerDef): ShopTriggerDef {
  assertShopOutsideQuietZones(def)
  const frozen: ShopTriggerDef = {
    ...def,
    triggerPos: [...def.triggerPos] as [number, number, number],
    cameraRig: {
      ...def.cameraRig,
      stagePos: [...def.cameraRig.stagePos] as [number, number, number],
    },
    ...(def.displayStands ? {displayStands: def.displayStands.map(st => ({...st, pos: [...st.pos] as [number, number, number]}))} : {}),
    ...(def.deliveryBay ? {deliveryBay: {...def.deliveryBay}} : {}),
    ...(def.testRideSpawn ? {testRideSpawn: {...def.testRideSpawn}} : {}),
    ...(def.serviceBay ? {serviceBay: {...def.serviceBay}} : {}),
    ...(def.frontage ? {frontage: {...def.frontage}} : {}),
    mapMarker: {...def.mapMarker},
  }
  registry.set(def.shopId, frozen)
  return frozen
}

for (const shop of [...DEFAULT_SHOPS, ...BRANCH_SHOPS]) registerShop(shop)

export function getShop(shopId: string): ShopTriggerDef | undefined {
  return registry.get(shopId)
}

export function listShops(): readonly ShopTriggerDef[] {
  return [...registry.values()]
}

/** The flagship cigarette shop at 十字街 (its storefront is dressed at runtime in smoke/storefront.ts; 分店铺面见 play/branch-storefronts.ts). */
export const SMOKE_SHOP_ID = 'shop_shizijie_smoke'

/** 乐群路桂火改装（改装台 + 炸街起点，docs/emoto-mod.md）。登记成电摩店，但不卖车。 */
export const MOD_GARAGE_SHOP_ID = 'shop_lequn_modgarage'

/** Shops whose door works in every play mode (tour included), not only on the solo / multiplayer layer. */
export function shopOpensInAnyMode(shop: Pick<ShopTriggerDef, 'kind'>): boolean {
  return shop.kind === 'smoke' || shop.kind === 'cards'
}

/** Allows Stage 2B/2C landmarks to update exact coordinates without changing core registry keys. */
export function updateShopTrigger(
  shopId: string,
  patch: Partial<Pick<ShopTriggerDef, 'triggerPos' | 'triggerRadius' | 'hintRadius' | 'facingYaw' | 'cameraRig' | 'deliveryBay' | 'testRideSpawn' | 'serviceBay'>>,
): ShopTriggerDef | null {
  const existing = registry.get(shopId)
  if (!existing) return null
  return registerShop({
    ...existing,
    ...patch,
    cameraRig: patch.cameraRig ? {...existing.cameraRig, ...patch.cameraRig} : existing.cameraRig,
    quietCheck: true,
  })
}

export const SHOP_REGISTRY: ReadonlyMap<string, ShopTriggerDef> = registry

// 「去哪家店」的提示都指向玩家附近的那一家（总店和分店一视同仁），不写死十字街。位置由步行器登记（只读），
// 没有位置时（主界面、游览飞行）提示去地图搜。
type XZ = {x: number; z: number}
let locate: (() => XZ | null) | null = null

/** 步行器登记玩家位置的只读来源；传 null 注销。 */
export function setShopLocator(fn: (() => XZ | null) | null): void {
  locate = fn
}

/** 离 `at`（缺省为玩家当前位置）最近的某类店，按触发点水平距离。 */
export function nearestShopOf(kind: ShopKind, at: XZ | null = locate?.() ?? null): {shop: ShopTriggerDef; distance: number} | null {
  if (!at) return null
  let best: {shop: ShopTriggerDef; distance: number} | null = null
  for (const shop of registry.values()) {
    if (shop.kind !== kind || shop.shopId === MOD_GARAGE_SHOP_ID) continue
    const distance = Math.hypot(shop.triggerPos[0] - at.x, shop.triggerPos[2] - at.z)
    if (!best || distance < best.distance) best = {shop, distance}
  }
  return best
}

const SEARCH_WORD: Record<ShopKind, string> = {clothing: '服饰', ebike: '电驴', smoke: '香烟', cards: '棋牌'}

export function formatShopDistance(m: number): string {
  return m < 950 ? `约 ${Math.max(10, Math.round(m / 10) * 10)} m` : `约 ${(m / 1000).toFixed(1)} km`
}

/** 提示语里的去处：「附近的「漓行电驴行 · 南环路店」（约 1.2 km）」；不知道玩家在哪时给品牌名和地图搜索词。 */
export function nearestShopPhrase(kind: ShopKind, at?: XZ | null): string {
  const hit = nearestShopOf(kind, at === undefined ? (locate?.() ?? null) : at)
  if (hit) return `附近的「${hit.shop.displayName}」（${formatShopDistance(hit.distance)}）`
  const brand = [...registry.values()].find(s => s.kind === kind && s.shopId !== MOD_GARAGE_SHOP_ID)?.brandName ?? ''
  return `最近的「${brand}」（地图搜「${SEARCH_WORD[kind]}」）`
}

const MAX_SHOP_VERTICAL_DY = 1.6

/**
 * Finds the nearest reachable shop trigger at world position `(x, y, z)`.
 * Automatically blocks triggers if the player is inside a campus quiet zone.
 */
export function findNearbyShopTrigger(
  x: number,
  z: number,
  footY?: number,
  opts?: {includeHintOnly?: boolean; playerInQuietZone?: boolean; filter?: (shop: ShopTriggerDef) => boolean},
): NearbyShopHit | null {
  if (opts?.playerInQuietZone || isPointInQuietZone(x, z)) return null
  let best: NearbyShopHit | null = null
  for (const shop of registry.values()) {
    if (opts?.filter && !opts.filter(shop)) continue
    const dx = shop.triggerPos[0] - x
    const dz = shop.triggerPos[2] - z
    const dist = Math.hypot(dx, dz)
    const dy = footY !== undefined ? Math.abs(shop.triggerPos[1] - footY) : 0
    if (footY !== undefined && dy > MAX_SHOP_VERTICAL_DY) continue
    const inReach = dist <= shop.triggerRadius
    const limit = opts?.includeHintOnly ? shop.hintRadius : shop.triggerRadius
    if (dist > limit) continue
    if (!best || (inReach && !best.inReach) || (inReach === best.inReach && dist < best.distance)) {
      best = {shop, distance: dist, dy, inReach}
    }
  }
  return best
}

/**
 * Finds the nearest reachable shop charging / repair service bay at world position `(x, y, z)`.
 */
export function findNearbyServiceBay(
  x: number,
  z: number,
  footY?: number,
  opts?: {playerInQuietZone?: boolean},
): NearbyServiceBayHit | null {
  if (opts?.playerInQuietZone || isPointInQuietZone(x, z)) return null
  let best: NearbyServiceBayHit | null = null
  for (const shop of registry.values()) {
    const bay = shop.serviceBay
    if (!bay) continue
    const dist = Math.hypot(bay.x - x, bay.z - z)
    const dy = footY !== undefined ? Math.abs(bay.y - footY) : 0
    if (footY !== undefined && dy > MAX_SHOP_VERTICAL_DY) continue
    if (dist > bay.radius) continue
    if (!best || dist < best.distance) {
      best = {shop, distance: dist, dy, bay}
    }
  }
  return best
}
