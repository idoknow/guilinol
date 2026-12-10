/**
 * 全城分店与棋牌室（`web/src/game/shop-branches.ts`）：服饰、电驴行、烟铺在十字街以外各开 7 家，另设 8 家桂柳棋牌室，
 * 按城区均匀摊开（同类店相距 ≥ 2.2 km，临桂和城北四个品牌都有）。点位是烘焙路网里核验过的人行道中线（`lanes[].npcWalks`），
 * 身后 2.5–5.5 m 有连续临街楼面、朝路 6 m 内无楼、2.6 m 内无树，离路口 ≥ 30 m，避开学校安静区 40 m。
 * `n` 是朝车行道的单位法向；店门朝向、镜头、提车位都由它推出。电驴行分店的试驾点 `ride` 在同侧车道上，朝行车方向。
 * 每家分店有一间贴着临街楼面的门店（`play/branch-storefronts.ts`），店门触发圈在店门外 1 m；电驴行分店的面板里一样能改装、
 * 充电维修（总店多一个门口充修工位和展车）。
 */
import type {ShopKind, ShopTriggerDef} from './shops'

export interface BranchSite {
  id: string
  kind: ShopKind
  /** 门店所在街道，店名用「<品牌> · <街道>店」。 */
  street: string
  district: string
  x: number
  /** 人行道铺装面高度（路面 + 0.15 m）；镜头和提车位运行时再贴地。 */
  y: number
  z: number
  /** 朝车行道的单位法向 (x, z)。 */
  n: readonly [number, number]
  /** 身后临街楼面离点位的距离（m），铺面贴着它往外凸 `STOREFRONT_FRONT`。 */
  facade: number
  ride?: {x: number; y: number; z: number; yaw: number}
}

export const BRANCH_SITES: readonly BranchSite[] = [
  {
    id: 'shop_fengbei_apparel',
    kind: 'clothing',
    street: '凤北路',
    district: '中区',
    x: -221.71,
    y: 150.81,
    z: -699.88,
    n: [0.3746, -0.9272],
    facade: 2.5,
  },
  {
    id: 'shop_nanhuan_ebike',
    kind: 'ebike',
    street: '南环路',
    district: '中区',
    x: -1244.82,
    y: 152.32,
    z: 987.3,
    n: [0.0265, 0.9996],
    facade: 4.5,
    ride: {x: -1244.62, y: 152.17, z: 994.8, yaw: 1.5973},
  },
  {
    id: 'shop_huanchengbei_smoke',
    kind: 'smoke',
    street: '环城北一路',
    district: '城北',
    x: -562.06,
    y: 157.3,
    z: -2820.2,
    n: [-0.2273, 0.9738],
    facade: 4.5,
  },
  {
    id: 'shop_xierhuan_ebike',
    kind: 'ebike',
    street: '西二环路',
    district: '城北',
    x: 26.72,
    y: 160.71,
    z: -5062.93,
    n: [-0.1759, 0.9844],
    facade: 2.5,
    ride: {x: 24.43, y: 160.56, z: -5050.13, yaw: 1.394},
  },
  {
    id: 'shop_baliwu_apparel',
    kind: 'clothing',
    street: '八里五路',
    district: '城北',
    x: 474.3,
    y: 160.31,
    z: -7675.5,
    n: [0.1995, -0.9799],
    facade: 4.5,
  },
  {
    id: 'shop_fuxing_smoke',
    kind: 'smoke',
    street: '辅星路',
    district: '城南',
    x: 600.14,
    y: 162.31,
    z: 1498.89,
    n: [-1, 0.0025],
    facade: 5.5,
  },
  {
    id: 'shop_jianan_apparel',
    kind: 'clothing',
    street: '建安路',
    district: '城南',
    x: -1618.72,
    y: 152.75,
    z: 2421.37,
    n: [0.0004, 1],
    facade: 5.5,
  },
  {
    id: 'shop_wayao_ebike',
    kind: 'ebike',
    street: '瓦窑路',
    district: '城南',
    x: -1109.63,
    y: 155.47,
    z: 4720.46,
    n: [-0.6454, 0.7639],
    facade: 2.5,
    ride: {x: -1117.05, y: 155.32, z: 4729.24, yaw: 0.8693},
  },
  {
    id: 'shop_jiangan_ebike',
    kind: 'ebike',
    street: '建干路',
    district: '城东',
    x: 854.71,
    y: 154.11,
    z: -65.67,
    n: [-0.9602, -0.2794],
    facade: 5.5,
    ride: {x: 849.43, y: 153.96, z: -67.21, yaw: -0.2832},
  },
  {
    id: 'shop_liuhe_apparel',
    kind: 'clothing',
    street: '六合路',
    district: '城东',
    x: 2443.61,
    y: 156.77,
    z: -205.4,
    n: [-0.0528, -0.9986],
    facade: 4.5,
  },
  {
    id: 'shop_zhongyin_smoke',
    kind: 'smoke',
    street: '中隐路',
    district: '城西',
    x: -3388.22,
    y: 152.7,
    z: 94.01,
    n: [0.7715, 0.6363],
    facade: 5.5,
  },
  {
    id: 'shop_zhongyin_ebike',
    kind: 'ebike',
    street: '中隐路',
    district: '城西',
    x: -4950.84,
    y: 151.39,
    z: 385.81,
    n: [0.3412, -0.94],
    facade: 5.5,
    ride: {x: -4946.75, y: 151.24, z: 374.53, yaw: -1.919},
  },
  {
    id: 'shop_xinlong_smoke',
    kind: 'smoke',
    street: '新龙路',
    district: '临桂',
    x: -12576.18,
    y: 158.46,
    z: 4067.58,
    n: [0.0808, -0.9967],
    facade: 3.5,
  },
  {
    id: 'shop_jinshan_apparel',
    kind: 'clothing',
    street: '金山路',
    district: '临桂',
    x: -9276.07,
    y: 162.52,
    z: 3925.52,
    n: [0.9477, -0.3192],
    facade: 5.5,
  },
  {
    id: 'shop_jinji_smoke',
    kind: 'smoke',
    street: '金鸡路',
    district: '东拓',
    x: 4892.2,
    y: 159.2,
    z: -946.07,
    n: [0.0282, 0.9996],
    facade: 3.5,
  },
  {
    id: 'shop_pinggui_ebike',
    kind: 'ebike',
    street: '平桂路',
    district: '临桂',
    x: -14096.55,
    y: 157.68,
    z: 3238.04,
    n: [-0.9994, -0.035],
    facade: 2.5,
    ride: {x: -14104.04, y: 157.53, z: 3237.78, yaw: -0.035},
  },
  {
    id: 'shop_wanping_smoke',
    kind: 'smoke',
    street: '万平路',
    district: '临桂',
    x: -15041.19,
    y: 159.42,
    z: 4930.06,
    n: [-0.5651, 0.825],
    facade: 3.5,
  },
  {
    id: 'shop_feihu_apparel',
    kind: 'clothing',
    street: '飞虎路',
    district: '临桂',
    x: -14539.83,
    y: 155.9,
    z: 6568.77,
    n: [0.9183, -0.3959],
    facade: 5.5,
  },
  {
    id: 'shop_ludi_apparel',
    kind: 'clothing',
    street: '芦笛路',
    district: '城北',
    x: -2626.76,
    y: 151,
    z: -2646.88,
    n: [-0.3574, -0.934],
    facade: 2.5,
  },
  {
    id: 'shop_fuli_ebike',
    kind: 'ebike',
    street: '福利路',
    district: '城北',
    x: -1458.61,
    y: 156.5,
    z: -8518.28,
    n: [-0.9864, 0.1642],
    facade: 3.5,
    ride: {x: -1470.94, y: 156.35, z: -8516.23, yaw: 0.1649},
  },
  {
    id: 'shop_jinhe_smoke',
    kind: 'smoke',
    street: '金河路',
    district: '城北',
    x: 490.59,
    y: 158.74,
    z: -5892.67,
    n: [-0.0557, -0.9984],
    facade: 5.5,
  },
  // 8 家桂柳棋牌室：按城区均匀分布（中区 1、城北 2、城南 1、城东 1、城西 1、临桂 2，两两相距 ≥ 2.24 km）。
  {
    id: 'shop_binjiang_cards',
    kind: 'cards',
    street: '滨江路',
    district: '中区',
    x: -202.98,
    y: 153.4,
    z: -291.75,
    n: [0.9505, 0.3109],
    facade: 2.5,
  },
  {
    id: 'shop_shengli_cards',
    kind: 'cards',
    street: '胜利路',
    district: '城北',
    x: -870.51,
    y: 156.86,
    z: -3217.83,
    n: [0.9894, 0.145],
    facade: 2.6,
  },
  {
    id: 'shop_balisi_cards',
    kind: 'cards',
    street: '八里四路',
    district: '城北',
    x: 284.39,
    y: 161.48,
    z: -7447.2,
    n: [-0.195, 0.9808],
    facade: 3.7,
  },
  {
    id: 'shop_shanghainan_cards',
    kind: 'cards',
    street: '上海南路',
    district: '城南',
    x: -1578.49,
    y: 153.87,
    z: 2071.41,
    n: [-0.9998, -0.0223],
    facade: 5.4,
  },
  {
    id: 'shop_putuo_cards',
    kind: 'cards',
    street: '普陀路',
    district: '城东',
    x: 2004.07,
    y: 155.95,
    z: 129.67,
    n: [-0.9919, 0.1268],
    facade: 2.7,
  },
  {
    id: 'shop_xishan_cards',
    kind: 'cards',
    street: '西山路',
    district: '城西',
    x: -2917.95,
    y: 157.14,
    z: -112.52,
    n: [-0.0754, -0.9972],
    facade: 4.2,
  },
  {
    id: 'shop_renmin_cards',
    kind: 'cards',
    street: '人民路',
    district: '临桂',
    x: -10627.36,
    y: 161.64,
    z: 4287.96,
    n: [0.5743, 0.8187],
    facade: 3.7,
  },
  {
    id: 'shop_gongyuanbei_cards',
    kind: 'cards',
    street: '公园北路',
    district: '临桂',
    x: -13412.18,
    y: 156.45,
    z: 3623.53,
    n: [-0.2042, 0.9789],
    facade: 4.3,
  },
]

export const BRAND_OF: Record<ShopKind, {brand: string; badge: string; words: string}> = {
  clothing: {brand: '漓尚服饰', badge: '服饰', words: '服装店买衣服换装衣橱'},
  ebike: {brand: '漓行电驴行', badge: '电摩', words: '电动车行电驴行买车试驾'},
  smoke: {brand: '桂香烟酒', badge: '香烟', words: '香烟铺烟铺买烟烟酒店'},
  cards: {brand: '桂柳棋牌室', badge: '棋牌', words: '棋牌室打牌麻将字牌斗地主桂柳牌局茶馆'},
}

/** 分店铺面前表面离楼面的距离（m），见 `play/branch-storefronts.ts`。 */
export const STOREFRONT_FRONT = 1.45
/** 进店触发点在店门外这么远（m）。 */
export const DOOR_GAP = 1.0

/** 进店触发点：从人行道点位往楼面退到店门外 `DOOR_GAP`（点位本来就离楼近时不动）。 */
export function branchDoorPoint(s: Pick<BranchSite, 'x' | 'z' | 'n' | 'facade'>): {
  x: number
  z: number
  shift: number
} {
  const shift = Math.max(0, s.facade - STOREFRONT_FRONT - DOOR_GAP)
  return {x: r2(s.x - s.n[0] * shift), z: r2(s.z - s.n[1] * shift), shift}
}

/**
 * 点 (x, z) 是否在某家分店门前：沿街离店中线 4.6 m 以内（店身半宽 3.2 m + 1.4 m），法向从楼面后 1 m 到人行道点位外 1.5 m。
 * 路边停放的共享电驴 / 单车不摆在这里，免得挡店门、在门口抢走「进店」的互动键。
 */
export function inBranchFrontage(x: number, z: number): boolean {
  for (const s of BRANCH_SITES) {
    const dx = x - s.x,
      dz = z - s.z
    if (dx * dx + dz * dz > 100) continue
    const across = dx * s.n[0] + dz * s.n[1],
      along = -dx * s.n[1] + dz * s.n[0]
    if (Math.abs(along) < 4.6 && across > -s.facade - 1 && across < 1.5) return true
  }
  return false
}

const r2 = (v: number) => Math.round(v * 100) / 100
const r4 = (v: number) => Math.round(v * 10000) / 10000

/** 沿街方向（站在店门口面朝马路时的右手边）。 */
export const alongOf = (s: Pick<BranchSite, 'n'>): [number, number] => [-s.n[1], s.n[0]]

export function branchShop(s: BranchSite): ShopTriggerDef {
  const [nx, nz] = s.n
  const [ax, az] = alongOf(s)
  const {brand, badge, words} = BRAND_OF[s.kind]
  // 店门 -Z 朝马路；镜头站在马路一侧回看人/车，店面在背景里。电驴取 3/4 侧面。
  const outYaw = Math.atan2(nx, nz)
  const bike = s.kind === 'ebike'
  const stage = bike ? 0.6 : 0.3
  const door = branchDoorPoint(s)
  const def: ShopTriggerDef = {
    shopId: s.id,
    kind: s.kind,
    displayName: `${brand} · ${s.street}店`,
    brandName: brand,
    landmarkId: `branch:${s.district}`,
    triggerPos: [door.x, s.y, door.z],
    triggerRadius: 2.2,
    hintRadius: 18,
    facingYaw: r4(Math.atan2(-nx, -nz)),
    cameraRig: {
      stagePos: [r2(door.x + nx * stage), s.y, r2(door.z + nz * stage)],
      stageYaw: r4(bike ? outYaw - 0.6 : outYaw),
      orbitRadius: bike ? 3.2 : 2.4,
      minRadius: bike ? 2.2 : 1.8,
      maxRadius: bike ? 4.2 : 3.4,
      pitchRad: bike ? 0.16 : 0.14,
      targetHeightOffset: bike ? 0.72 : 1.05,
      fovDeg: bike ? 42 : 44,
    },
    quietCheck: true,
    mapMarker: {
      label: `${brand}·${s.street}店`,
      badge,
      keywords: `${brand}${s.street}${s.district}${words}分店`,
    },
  }
  if (bike) {
    // 提车位在店门右手边 3.4 m、往路沿挪 0.5 m：离触发圈心 > 2.8 m，站在车旁按键是骑车而不是再进店。
    def.deliveryBay = {
      x: r2(s.x + ax * 3.4 + nx * 0.5),
      y: s.y,
      z: r2(s.z + az * 3.4 + nz * 0.5),
      yaw: r4(Math.atan2(-ax, -az)),
    }
    if (s.ride) def.testRideSpawn = {...s.ride}
  }
  return def
}

export const BRANCH_SHOPS: readonly ShopTriggerDef[] = BRANCH_SITES.map(branchShop)
