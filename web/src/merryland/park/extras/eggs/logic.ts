/**
 * 园区小惊喜合集 · 纯逻辑（L0：无 THREE、无扩展名缺省导入，node --test 直接跑）。
 *
 * 五个全园公共彩蛋的点位、预算、状态机与时刻表都在这里；画法在 view.ts，挂载在 index.ts。
 */

export type EggTier = 'desktop' | 'mobile'

/** 五个彩蛋合计预算（守则：额外项目 桌面 ≤ 3 DC / 10k △，移动 ≤ 2 / 4k）。实际：合批网格 1 DC + 夜场烟花点精灵 1 DC。 */
export const EGG_BUDGET: Readonly<Record<EggTier, { readonly dc: number; readonly tri: number }>> = {
  desktop: { dc: 3, tri: 10000 },
  mobile: { dc: 2, tri: 4000 },
}

/** 场景件显示半径（守则：桌面 70 m / 移动 40 m 外隐藏）。 */
export const EGG_SHOW_M: Readonly<Record<EggTier, number>> = { desktop: 70, mobile: 40 }

// ── 点位（园区局部坐标；全部避开项目围合 / 排队 / 出入口 / 集印 / 合影点 ≥ 4 m，不压园路） ──

export interface EggSpot {
  readonly x: number
  readonly z: number
}

export interface SealSpot extends EggSpot {
  readonly id: string
  readonly name: string
  /** 线索：这枚在哪（别的印盖完后提示它）。 */
  readonly where: string
}

export const EGG_SPOTS = {
  /** 钟楼：大门片区入园主路北侧（门楼 104,255 往东、吉祥物石 124,255 之后）。 */
  clock: { x: 145, z: 241.5 },
  /** 锦鲤投喂点：中华区湖岸，水面在北侧。 */
  koi: { x: 142, z: 121.5 },
  /** 夜场烟花发射点：中央湖心（离岸 ≈ 20 m，离园路 ≈ 30 m）。 */
  fireworks: { x: 136, z: 152.5 },
  /** 隐藏印章：三个角落，顺序找也可乱序找，每枚给下一枚线索。 */
  seals: [
    { id: 'eggs.seal.china', x: 170.5, z: 169.5, name: '竹影印', where: '中华区湖东的竹林角落' },
    { id: 'eggs.seal.mantuoluo', x: -74, z: -78, name: '曼陀罗印', where: '曼陀罗西南最远的角落' },
    { id: 'eggs.seal.dream', x: 167.5, z: -84, name: '梦幻印', where: '梦幻片区东南角' },
  ] as readonly SealSpot[],
} as const

export const SEAL_IDS: readonly string[] = EGG_SPOTS.seals.map(s => s.id)
export const SEAL_STORAGE_KEY = 'mld.eggs.seals.v1'
export const SEAL_REWARD_TICKETS = 6
export const SEAL_DONE_HINT = '三印集齐！奖券 +6 · 悄悄话：钟楼整点会动、湖边能喂锦鲤、夜里中央湖放烟花'

/** F 可互动距离（米）。 */
export const REACH_M = { mascot: 3.2, koi: 2.6, seal: 2.2, clock: 3.6 } as const

// ── 随机（可复现：mulberry32） ─────────────────────────────────────────

export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function wrapAngle(a: number): number {
  const t = Math.PI * 2
  let r = a % t
  if (r <= -Math.PI) r += t
  if (r > Math.PI) r -= t
  return r
}

/** 朝 (dx, dz) 的 rotation.y（局部 +z 朝前）。 */
export function faceYaw(dx: number, dz: number): number {
  return Math.atan2(dx, dz)
}

// ── 彩蛋 1：吉祥物偶遇 ──────────────────────────────────────────────────

export type MascotMode = 'roam' | 'greet' | 'five' | 'ready' | 'photo' | 'bye'

export interface MascotBrain {
  mode: MascotMode
  /** 当前模式已持续（秒）。 */
  t: number
  /** 打招呼冷却（秒）：合影 / 告别后一阵不再黏人。 */
  cool: number
  /** 玩家走开计时（秒）。 */
  away: number
}

export const MASCOT_RULE = {
  speed: 1.05,
  /** 走近多少米开始停下打招呼。 */
  greetM: 3.2,
  /** 打招呼 / 等合影时玩家离开多少米算走了。 */
  leaveM: 5.5,
  leaveS: 1.6,
  /** 停着等太久自己走。 */
  idleS: 40,
  fiveS: 1.3,
  byeS: 2.2,
  coolS: 22,
} as const

export function mascotBrain(): MascotBrain {
  return { mode: 'roam', t: 0, cool: 0, away: 0 }
}

export interface MascotInput {
  readonly dt: number
  /** 玩家到吉祥物的水平距离。 */
  readonly dist: number
  /** 接驳 / 排队 / 乘坐 / 小游戏 / 别处合影中。 */
  readonly blocked: boolean
  /** 本插件发起的合影还在（玩家没退出）。 */
  readonly photo: boolean
}

/** 推进状态机；返回本帧是否切换了模式。 */
export function stepMascot(b: MascotBrain, i: MascotInput): boolean {
  const R = MASCOT_RULE
  const prev = b.mode
  b.t += i.dt
  b.cool = Math.max(0, b.cool - i.dt)
  const gone = i.dist > R.leaveM
  b.away = gone ? b.away + i.dt : 0
  const to = (m: MascotMode) => {
    b.mode = m
    b.t = 0
    b.away = 0
  }
  switch (b.mode) {
    case 'roam':
      if (!i.blocked && b.cool <= 0 && i.dist <= R.greetM) to('greet')
      break
    case 'greet':
    case 'ready':
      if (i.blocked || b.away > R.leaveS || b.t > R.idleS) {
        to('bye')
        // 击过掌没合影就走了：短冷却，免得转身又黏上来。
        if (prev === 'ready') b.cool = R.coolS * 0.5
      }
      break
    case 'five':
      if (b.t >= R.fiveS) to('ready')
      break
    case 'photo':
      if (!i.photo) {
        to('bye')
        b.cool = R.coolS
      }
      break
    case 'bye':
      if (b.t >= R.byeS) to('roam')
      break
  }
  return b.mode !== prev
}

/** F：greet → 击掌；ready → 合影。返回接住后的模式，不接返回 null。 */
export function pressMascot(b: MascotBrain): 'five' | 'photo' | null {
  if (b.mode === 'greet') {
    b.mode = 'five'
    b.t = 0
    return 'five'
  }
  if (b.mode === 'ready') {
    b.mode = 'photo'
    b.t = 0
    return 'photo'
  }
  return null
}

export function mascotPrompt(b: MascotBrain): { prompt: string; act: string } | null {
  if (b.mode === 'greet') return { prompt: '和皮索击个掌', act: '击掌' }
  if (b.mode === 'ready') return { prompt: '和皮索合个影', act: '合影' }
  return null
}

export interface MascotPose {
  /** 腿摆（弧度，右腿 +）。 */
  readonly leg: number
  /** 右臂前后摆。 */
  readonly armR: number
  /** 右臂侧抬（绕 z，负 = 往外抬）。 */
  readonly armRUp: number
  /** 左臂前后摆。 */
  readonly armL: number
  /** 左臂侧抬（绕 z，正 = 往外抬）。 */
  readonly armLUp: number
  /** 身体上下颠。 */
  readonly bob: number
}

/** 各模式的四肢姿态（与 life/mesh.ts 的肢码约定同口径：右手在 −x）。 */
export function mascotPose(mode: MascotMode, t: number, walking: boolean, stride: number): MascotPose {
  const wave = (k: number) => 2.45 + 0.32 * Math.sin(t * 8 + k)
  if (mode === 'roam') {
    const sw = walking ? 0.34 * Math.sin(stride) : 0
    return { leg: sw, armR: -0.8 * sw, armRUp: 0, armL: 0.8 * sw, armLUp: 0, bob: walking ? 0.03 * Math.abs(Math.sin(stride)) : 0 }
  }
  if (mode === 'five') {
    // 右手高举往前拍：前 0.45 s 举起，之后定住轻颤。
    const k = Math.min(1, t / 0.45)
    return { leg: 0, armR: -1.9 * k, armRUp: -0.35 * k, armL: 0, armLUp: 0.4 * k, bob: 0.05 * Math.sin(Math.min(t, 0.9) * 7) }
  }
  if (mode === 'photo') return { leg: 0, armR: 0, armRUp: -0.5, armL: 0, armLUp: wave(0), bob: 0.02 * Math.sin(t * 3) }
  if (mode === 'bye') return { leg: 0, armR: 0, armRUp: 0, armL: 0, armLUp: wave(1), bob: 0 }
  // greet / ready：双手轮流挥。
  return { leg: 0, armR: 0, armRUp: -wave(2) * 0.55, armL: 0, armLUp: wave(0), bob: 0.03 * Math.sin(t * 4) }
}

// ── 彩蛋 2：钟楼整点 ─────────────────────────────────────────────────────

/** prev → now 之间跨过了哪个整点（处理 23 → 0 回绕、跳时）；没跨返回 -1。 */
export function hourCrossed(prev: number, now: number): number {
  if (!Number.isFinite(prev) || !Number.isFinite(now)) return -1
  const p = ((prev % 24) + 24) % 24
  const n = ((now % 24) + 24) % 24
  if (Math.floor(p) === Math.floor(n)) return -1
  // 一帧最多推进几分钟；倒退 / 大跳（调时间）只当新整点报一次。
  return Math.floor(n)
}

/** 敲几下：12 小时制（0 点 / 12 点敲 12 下）。 */
export function chimeCount(hour: number): number {
  const h = Math.floor(((hour % 24) + 24) % 24) % 12
  return h === 0 ? 12 : h
}

export const CHIME = {
  /** 两下钟之间（秒）。 */
  gap: 0.9,
  /** 机关转盘跟着转的秒数（敲完再多转一会儿）。 */
  tail: 2.5,
  /** 报时 toast 的距离。 */
  toastM: 45,
} as const

export interface ChimeState {
  /** 剩余要敲的下数。 */
  left: number
  /** 距下一下（秒）。 */
  next: number
  /** 本轮已持续（秒）；< 0 = 不在报时。 */
  t: number
  /** 本轮总时长。 */
  dur: number
}

export function chimeState(): ChimeState {
  return { left: 0, next: 0, t: -1, dur: 0 }
}

export function startChime(c: ChimeState, strikes: number): void {
  c.left = strikes
  c.next = 0.35
  c.t = 0
  c.dur = 0.35 + strikes * CHIME.gap + CHIME.tail
}

/** 推进；返回本帧是否敲了一下。 */
export function stepChime(c: ChimeState, dt: number): boolean {
  if (c.t < 0) return false
  c.t += dt
  let hit = false
  if (c.left > 0) {
    c.next -= dt
    if (c.next <= 0) {
      c.left--
      c.next += CHIME.gap
      hit = true
    }
  }
  if (c.left <= 0 && c.t >= c.dur) c.t = -1
  return hit
}

/** 钟面指针角度（顺时针为正，12 点 = 0）。 */
export function clockHands(hour: number): { readonly hour: number; readonly minute: number } {
  const h = ((hour % 24) + 24) % 24
  return { hour: ((h % 12) / 12) * Math.PI * 2, minute: (h % 1) * Math.PI * 2 }
}

// ── 彩蛋 3：锦鲤喂食 ─────────────────────────────────────────────────────

export const KOI = {
  count: { desktop: 9, mobile: 5 } as Readonly<Record<EggTier, number>>,
  /** 平时游动：离投喂点 rMin–rMax 米的水面。 */
  rMin: 4.5,
  rMax: 12,
  speed: 0.7,
  feedSpeed: 1.9,
  /** 投喂后聚过来多久（秒）。 */
  feedS: 9,
  /** 饵落水点离岸（米）。 */
  dropM: 3.4,
  cooldownS: 3,
} as const

/** 第 i 条鱼聚食时的落点：围着饵点的小圈（首尾相接不重叠）。 */
export function koiFeedSlot(i: number, n: number, cx: number, cz: number, t: number): EggSpot {
  const a = (i / Math.max(1, n)) * Math.PI * 2 + t * 0.35
  const r = 0.55 + 0.35 * (i % 3)
  return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r }
}

// ── 彩蛋 4：夜场烟花 ─────────────────────────────────────────────────────

export const FIREWORK = {
  /** night 高于此值开场。 */
  night: 0.55,
  /** 一轮几发、轮间隔（秒）。 */
  shells: { desktop: 3, mobile: 2 } as Readonly<Record<EggTier, number>>,
  sparks: { desktop: 56, mobile: 32 } as Readonly<Record<EggTier, number>>,
  volleyS: 14,
  /** 同一轮里相邻两发间隔。 */
  staggerS: 0.8,
  riseS: 1.6,
  burstS: 2.4,
  /** 炸点高度范围（米，相对水面）。 */
  heightMin: 28,
  heightMax: 42,
  /** 初速（米/秒）：带阻力外扩，终半径 ≈ speed / 1.7。 */
  speedMin: 14,
  speedMax: 20,
  gravity: 4.5,
  /** 多远内能看到（米）；点精灵本身便宜，按视线放宽。 */
  viewM: { desktop: 260, mobile: 160 } as Readonly<Record<EggTier, number>>,
  palette: [0xffd35a, 0xff5a5f, 0x7fd6ff, 0xb98cff, 0x9dff8a, 0xffffff] as readonly number[],
} as const

export interface Shell {
  /** 本发开始（秒，相对轮次起点）。 */
  readonly at: number
  readonly x: number
  readonly z: number
  readonly h: number
  readonly color: number
  readonly color2: number
  readonly speed: number
}

/** 一轮的几发：确定性（seed），落在发射点 ±8 m 内。 */
export function volley(seed: number, tier: EggTier, cx: number, cz: number): Shell[] {
  const r = rng(seed)
  const F = FIREWORK
  const out: Shell[] = []
  for (let i = 0; i < F.shells[tier]; i++) {
    const c = F.palette[Math.floor(r() * F.palette.length)]!
    const c2 = F.palette[Math.floor(r() * F.palette.length)]!
    out.push({
      at: i * F.staggerS + r() * 0.3,
      x: cx + (r() - 0.5) * 24,
      z: cz + (r() - 0.5) * 24,
      h: F.heightMin + r() * (F.heightMax - F.heightMin),
      color: c,
      color2: c2,
      speed: F.speedMin + r() * (F.speedMax - F.speedMin),
    })
  }
  return out
}

/** 第 k 颗火星的单位方向（球面斐波那契，均匀铺开）。 */
export function sparkDir(k: number, n: number): readonly [number, number, number] {
  const y = 1 - ((k + 0.5) / n) * 2
  const r = Math.sqrt(Math.max(0, 1 - y * y))
  const a = k * 2.399963229728653
  return [Math.cos(a) * r, y, Math.sin(a) * r]
}

// ── 彩蛋 5：隐藏印章 ─────────────────────────────────────────────────────

/** 盖完 id 后的 toast：第几枚 + 下一枚（按顺序没找过的）在哪；三枚齐了给收尾提示。 */
export function sealToast(id: string, got: readonly string[]): string {
  const all = EGG_SPOTS.seals
  const idx = all.findIndex(s => s.id === id)
  const me = all[idx]
  if (!me) return ''
  const have = all.filter(s => got.includes(s.id)).length
  const head = `${me.name} · 隐藏印章 ${have}/${all.length}`
  if (have >= all.length) return `${head} · ${SEAL_DONE_HINT}`
  for (let k = 1; k < all.length; k++) {
    const nx = all[(idx + k) % all.length]!
    if (!got.includes(nx.id)) return `${head} · 下一枚在${nx.where}`
  }
  return head
}
