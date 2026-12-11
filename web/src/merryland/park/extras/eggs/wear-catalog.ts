/**
 * 笑满天「随身特效」目录与纯逻辑（L0 · 无 THREE）：环绕 / 拖尾 / 宠物 / 路标 四栏，每栏小件 · 精品 · 传世三档。
 *
 * - 由气球花车上的「金桂花瓣雨」衍生：买断即永久收藏，每栏同时戴一件，四栏可叠；
 * - 路标：走过的路两边冒出标识（小苗 / 花灯 / 小山），停一阵再收回去，别人也看得见你走过的路；
 * - 档位越高层次越多：小件 = 单层粒子；精品 = 两层 + 夜里发光；传世 = 网格本体 + 多层粒子 + 定时大动作；
 * - 收藏 / 佩戴只存本机 localStorage `mld.wear.v1`（不进 glol.save.v1）；扣券走 GlolPlayLink.spendTickets，不发奖励；
 * - 多人：佩戴是「大家看得见」的公开状态 → WearPublic（可同步数据，收到先校验）；人多时按距离降频 / 封顶（WEAR_CAP）。
 */

export type WearSlot = 'aura' | 'trail' | 'pet' | 'path'
/** 1 小件 / 2 精品 / 3 传世。 */
export type WearRank = 1 | 2 | 3

export interface WearItem {
  readonly id: string
  readonly slot: WearSlot
  readonly rank: WearRank
  readonly name: string
  readonly price: number
  readonly story: string
  readonly color: number
  readonly accent: number
}

export const WEAR_SLOTS: readonly WearSlot[] = ['aura', 'trail', 'pet', 'path']
export const WEAR_SLOT_NAME: Readonly<Record<WearSlot, string>> = { aura: '环绕', trail: '拖尾', pet: '宠物', path: '路标' }
export const WEAR_RANK_NAME: Readonly<Record<WearRank, string>> = { 1: '小件', 2: '精品', 3: '传世' }

export const WEAR_CATALOG: readonly WearItem[] = [
  // ── 环绕 ──
  { id: 'aura-osmanthus', slot: 'aura', rank: 1, name: '金桂花瓣雨', price: 15, story: '头顶一直落金桂小花，走到哪香到哪。', color: 0xf2b324, accent: 0xffe08a },
  { id: 'aura-firefly', slot: 'aura', rank: 2, name: '漓江流萤', price: 30, story: '一群萤火虫绕着你转，天越黑越亮。', color: 0xd8f06a, accent: 0xffe97a },
  { id: 'aura-moon', slot: 'aura', rank: 3, name: '象山水月', price: 62, story: '头顶悬一弯新月，双层月环绕身，脚下一圈圈水纹。', color: 0xf4e7c2, accent: 0x9fd4ff },
  // ── 拖尾 ──
  { id: 'trail-petal', slot: 'trail', rank: 1, name: '桂花脚印', price: 12, story: '每一步都踩出一朵小桂花。', color: 0xf2b324, accent: 0xfff0b0 },
  { id: 'trail-splash', slot: 'trail', rank: 2, name: '漓江水花', price: 26, story: '跑起来脚边溅水花，一步一圈涟漪。', color: 0x7cc4ec, accent: 0xe8f6ff },
  { id: 'trail-silk', slot: 'trail', rank: 3, name: '绣球彩绸', price: 48, story: '腰间一条红绸跟着飘，尾梢坠个绣球，沿路洒金。', color: 0xc8282e, accent: 0xf2c14e },
  // ── 宠物 ──
  { id: 'pet-luohan', slot: 'pet', rank: 1, name: '罗汉果仔', price: 18, story: '圆滚滚的罗汉果，蹦蹦跳跳跟在脚边。', color: 0x8a6a2e, accent: 0x6f9a36 },
  { id: 'pet-cormorant', slot: 'pet', rank: 2, name: '漓江小鸬鹚', price: 36, story: '渔翁家的小鸬鹚，扑着翅膀守在肩头。', color: 0x23272e, accent: 0xf2b630 },
  { id: 'pet-koi', slot: 'pet', rank: 3, name: '空游锦鲤', price: 66, story: '一尾锦鲤在空中绕你游，吐泡泡，时不时跃一下。', color: 0xfff8ee, accent: 0xf44632 },
  // ── 路标（走过的路边冒标识）──
  { id: 'path-sprout', slot: 'path', rank: 1, name: '桂花小苗', price: 14, story: '走过的路边冒出一棵棵开花的小桂树苗。', color: 0x6f9a36, accent: 0xf2b324 },
  { id: 'path-lantern', slot: 'path', rank: 2, name: '一路花灯', price: 32, story: '路两边各亮一盏红灯笼，天黑连成一条灯路。', color: 0xd8282e, accent: 0xf2c14e },
  { id: 'path-karst', slot: 'path', rank: 3, name: '一步一山', price: 64, story: '路边长出小桂林山，峰顶红旗，脚下漓江。', color: 0x4f8a5e, accent: 0x63b2a6 },
]

export const WEAR_BY_ID: ReadonlyMap<string, WearItem> = new Map(WEAR_CATALOG.map(w => [w.id, w]))

export function wearOfSlot(slot: WearSlot): WearItem[] {
  return WEAR_CATALOG.filter(w => w.slot === slot)
}

/** 栏页签上的价钱区间（「12–48 券」）。 */
export function slotPriceHint(slot: WearSlot): string {
  const ps = wearOfSlot(slot).map(w => w.price)
  return `${Math.min(...ps)}–${Math.max(...ps)} 券`
}

// ── 路标落点（纯逻辑，渲染在 wear-path.ts）──

/** 每款：gap 间距（米）、side 离路中线（米）、life 停留（秒）、both 两边同出（否则左右交替）。 */
export const WEAR_PATH_SPEC: Readonly<Record<string, { gap: number; side: number; life: number; both: boolean }>> = {
  'path-sprout': { gap: 1.1, side: 0.65, life: 8, both: false },
  'path-lantern': { gap: 1.6, side: 0.85, life: 12, both: true },
  'path-karst': { gap: 2.1, side: 1.15, life: 15, both: false },
}

/**
 * 走了 moved 米，累计到 gap 落一座。一次最多落 2 座（瞬移 / 传送 / 下车不会一下冒一排），超出的路程丢掉。
 * 返回新累计 acc 和这一步要落几座 n。
 */
export function pathDrops(acc: number, moved: number, gap: number): { acc: number; n: number } {
  if (!(moved > 0) || !(gap > 0)) return { acc, n: 0 }
  let a = acc + moved
  let n = 0
  while (a >= gap && n < 2) {
    a -= gap
    n++
  }
  if (a >= gap) a = 0
  return { acc: a, n }
}

// ── 本机收藏 / 佩戴 ──

export const WEAR_KEY = 'mld.wear.v1'

export interface WearState {
  owned: string[]
  on: Record<WearSlot, string | null>
}

export const freshWear = (): WearState => ({ owned: [], on: { aura: null, trail: null, pet: null, path: null } })

/** 读本机存档：丢掉不认识 / 栏位不对的 id；戴着的必须已拥有。 */
export function parseWear(raw: string | null): WearState {
  const s = freshWear()
  if (!raw) return s
  try {
    const p = JSON.parse(raw) as { owned?: unknown; on?: Record<string, unknown> }
    if (Array.isArray(p.owned)) for (const x of p.owned) if (typeof x === 'string' && WEAR_BY_ID.has(x) && !s.owned.includes(x)) s.owned.push(x)
    for (const slot of WEAR_SLOTS) {
      const id = p.on?.[slot]
      if (typeof id === 'string' && s.owned.includes(id) && WEAR_BY_ID.get(id)!.slot === slot) s.on[slot] = id
    }
  } catch {
    return freshWear()
  }
  return s
}

export function serializeWear(s: WearState): string {
  return JSON.stringify({ v: 1, owned: s.owned, on: s.on })
}

export interface WearStore {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
}

const defaultStore = (): WearStore | null => (typeof localStorage !== 'undefined' ? localStorage : null)

export function loadWear(store: WearStore | null = defaultStore()): WearState {
  try {
    return parseWear(store?.getItem(WEAR_KEY) ?? null)
  } catch {
    return freshWear()
  }
}

export function saveWear(s: WearState, store: WearStore | null = defaultStore()): void {
  try {
    store?.setItem(WEAR_KEY, serializeWear(s))
  } catch {
    /* 隐私模式 / 配额满：本次会话仍有效 */
  }
}

export interface WearResult {
  readonly ok: boolean
  readonly msg: string
  /** 'buy' 新买并戴上；'on' 戴上；'off' 卸下；'none' 没变。 */
  readonly act: 'buy' | 'on' | 'off' | 'none'
}

/**
 * 点一张卡：没有 → 扣券买下并戴上（同栏旧的自动卸下）；有、没戴 → 戴上；戴着 → 卸下。
 * spend(n) 返回扣后余额，余额不够返回 null（不扣）。就地改 state。
 */
export function tapWear(state: WearState, id: string, spend: (n: number, reason: string) => number | null, balance: () => number): WearResult {
  const item = WEAR_BY_ID.get(id)
  if (!item) return { ok: false, msg: '没有这件随身特效', act: 'none' }
  if (!state.owned.includes(id)) {
    if (spend(item.price, `eggs.wear.${id}`) === null) return { ok: false, msg: `游园券不足（需 ${item.price} 券，当前 ${balance()} 券；去摇金桂树可领券）`, act: 'none' }
    state.owned.push(id)
    state.on[item.slot] = id
    return { ok: true, msg: `入手「${item.name}」(-${item.price}券)，已戴上`, act: 'buy' }
  }
  if (state.on[item.slot] === id) {
    state.on[item.slot] = null
    return { ok: true, msg: `已卸下「${item.name}」`, act: 'off' }
  }
  state.on[item.slot] = id
  return { ok: true, msg: `已戴上「${item.name}」`, act: 'on' }
}

// ── 多人：公开佩戴状态（可同步数据）──

export interface WearPublic {
  readonly who: string
  readonly aura: string | null
  readonly trail: string | null
  readonly pet: string | null
  readonly path: string | null
  /** 单调递增版本号：旧包不覆盖新包。 */
  readonly rev: number
}

export function wearPublic(who: string, s: WearState, rev: number): WearPublic {
  return { who, aura: s.on.aura, trail: s.on.trail, pet: s.on.pet, path: s.on.path, rev }
}

/** 收到别人的佩戴包先校验：字段类型对、id 在目录里且栏位对得上；不认识的栏位按「没戴」处理。 */
export function sanitizeWearPublic(x: unknown): WearPublic | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  if (typeof o.who !== 'string' || !o.who || o.who.length > 64) return null
  if (typeof o.rev !== 'number' || !Number.isFinite(o.rev)) return null
  const pick = (slot: WearSlot): string | null => {
    const id = o[slot]
    return typeof id === 'string' && WEAR_BY_ID.get(id)?.slot === slot ? id : null
  }
  return { who: o.who, aura: pick('aura'), trail: pick('trail'), pet: pick('pet'), path: pick('path'), rev: o.rev }
}

/** 新包才收（同人 rev 更大）。 */
export function acceptWearPublic(prev: WearPublic | undefined, next: WearPublic): boolean {
  return !prev || next.rev > prev.rev
}

// ── 预算（十几人同屏都戴满也封顶）──

/** 粒子池容量：桌面 / 手机。一个 THREE.Points = 1 次 DC。 */
export const WEAR_POOL = { desktop: 1400, mobile: 600 } as const
/** 每人常驻粒子格（萤火 / 月环 / 绣球）。 */
export const WEAR_SLOT_BLOCK = 32

/** 同时画的上限（就近优先，本机永远第一）：宠物 / 彩绸各占 1 次 DC；常驻环绕占粒子格。 */
export const WEAR_CAP = {
  pets: { desktop: 8, mobile: 4 },
  ribbons: { desktop: 8, mobile: 3 },
  orbits: { desktop: 10, mobile: 5 },
} as const

/** 距离分档（米）：≤ full 全速发粒子，≤ half 半速，再远不发；宠物 / 彩绸 pets 米外不画。 */
export const WEAR_LOD = { full: 24, half: 55, pets: { desktop: 45, mobile: 30 } } as const

/** 别人身上的粒子发射倍率（本机恒 1）。 */
export function wearRate(dist: number, local: boolean): number {
  if (local) return 1
  if (dist <= WEAR_LOD.full) return 1
  if (dist <= WEAR_LOD.half) return 0.5
  return 0
}

/**
 * 就近挑 cap 个：dists[i] = 第 i 人到镜头的距离，local[i] 本机。本机永远入选，其余按距离，maxM 米外不选。
 * 返回入选下标（升序距离，本机在前）。
 */
export function pickNearest(dists: readonly number[], local: readonly boolean[], cap: number, maxM = Infinity): number[] {
  const idx = dists.map((_, i) => i).filter(i => local[i] || dists[i]! <= maxM)
  idx.sort((a, b) => (local[a] === local[b] ? dists[a]! - dists[b]! : local[a] ? -1 : 1))
  return idx.slice(0, Math.max(0, cap))
}
