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
  /** 钟锤从静止敲下到砸上钟身（秒）：锤贴钟、钟身受击起摆、钟声起，三者同帧。 */
  hitS: 0.08,
  /** 砸上后回到静止（秒）。 */
  backS: 0.35,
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

/** 钟锤 + 报时：stepBell 每帧推进，砸上钟身那一帧返回 1（钟声在这一帧起）。 */
export interface BellState {
  readonly chime: ChimeState
  /** 本下锤已摆了多久（秒）；砸上钟身在 CHIME.hitS。 */
  strikeT: number
  /** 楼脚手动敲的冷却（秒）。 */
  cd: number
}

export function bellState(): BellState {
  return { chime: chimeState(), strikeT: 9, cd: 0 }
}

/** 钟锤位置 0（静止）..1（贴在钟身上）：敲下 hitS 秒砸上，再 backS 秒回位。 */
export function bellHammer(strikeT: number): number {
  if (!(strikeT >= 0)) return 0
  if (strikeT < CHIME.hitS) return strikeT / CHIME.hitS
  return Math.max(0, 1 - (strikeT - CHIME.hitS) / CHIME.backS)
}

/** 推进一帧；返回本帧钟锤砸上钟身几下（0 / 1）。钟声、钟身受击摆动都在这一帧起。 */
export function stepBell(b: BellState, dt: number): number {
  if (stepChime(b.chime, dt)) b.strikeT = 0
  b.cd = Math.max(0, b.cd - dt)
  const t0 = b.strikeT
  b.strikeT += dt
  return t0 < CHIME.hitS && b.strikeT >= CHIME.hitS ? 1 : 0
}

/** 楼脚 F 自己敲一下。冷却中、整点报时还没敲完、锤还在半空都不接（报时下数不被打乱、一下只响一声）。 */
export function ringBell(b: BellState): boolean {
  if (b.cd > 0 || b.chime.left > 0 || b.strikeT < CHIME.hitS) return false
  b.cd = CHIME.gap * 1.6
  b.strikeT = 0
  return true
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

/** 声速（米/秒）：远处烟花先见光、后闻声。 */
export const SOUND_MPS = 343

/** 声音从 distM 米外传到耳边要多久（秒）。 */
export function soundDelay(distM: number): number {
  return Number.isFinite(distM) && distM > 0 ? distM / SOUND_MPS : 0
}

export type ShellFx = 'launch' | 'burst'

/**
 * 一轮里序列时刻 prev → now（左开右闭）发生的升空 / 炸开：
 * 升空 = 尾迹出水那一帧（lt 跨过 0），炸开 = 火星散开那一帧（lt 跨过 riseS，fireworks.ts write 的分支点）。
 */
export function shellEvents(shells: readonly Shell[], prev: number, now: number): { readonly i: number; readonly kind: ShellFx }[] {
  const out: { i: number; kind: ShellFx }[] = []
  shells.forEach((sh, i) => {
    if (prev < sh.at && sh.at <= now) out.push({ i, kind: 'launch' })
    const b = sh.at + FIREWORK.riseS
    if (prev < b && b <= now) out.push({ i, kind: 'burst' })
  })
  return out
}

/** 听者到这一发的直线距离（米）：升空算出水点，炸开算炸点（h 相对水面，听者约在水面高度）。 */
export function shellEar(sh: Shell, kind: ShellFx, px: number, pz: number): number {
  return Math.hypot(px - sh.x, pz - sh.z, kind === 'burst' ? sh.h : 1)
}

/** 第 k 颗火星的单位方向（球面斐波那契，均匀铺开）。 */
export function sparkDir(k: number, n: number): readonly [number, number, number] {
  const y = 1 - ((k + 0.5) / n) * 2
  const r = Math.sqrt(Math.max(0, 1 - y * y))
  const a = k * 2.399963229728653
  return [Math.cos(a) * r, y, Math.sin(a) * r]
}

// ── 彩蛋 5：隐藏印章 ─────────────────────────────────────────────────────

/** 盖印动作（秒）：0–down 抬起挪到纸上，down–hit 压下（hit = 印面贴纸、「咚」同帧），之后抬回印泥，end 收。 */
export const SEAL_PRESS = { downS: 0.3, hitS: 0.45, endS: 0.95 } as const

/** 盖印序列 prev → now（左开右闭）里印面是否刚贴上纸。 */
export function sealHit(prev: number, now: number): boolean {
  return prev < SEAL_PRESS.hitS && now >= SEAL_PRESS.hitS
}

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

// ═══════════════════════════════════════════════════════════════════════
// 第二批（V2）：鸽群 · 糖果灯杆 · 气球小贩 · 绣球砸中 · 套圈大奖
// ═══════════════════════════════════════════════════════════════════════

/**
 * 第二批五个合计预算（任务包：桌面 ≤ 1 DC / 3k △，移动 ≤ 1 DC / 1.5k △）。
 * 实际：场景件全并进第一批那份合批网格（0 DC）；灯杆亮灯的灯球单独一份夜灯槽合批，只在亮灯那几秒 +1 DC。
 */
export const EGG2_BUDGET: Readonly<Record<EggTier, { readonly dc: number; readonly tri: number }>> = {
  desktop: { dc: 1, tri: 3000 },
  mobile: { dc: 1, tri: 1500 },
}

export const EGG2_SPOTS = {
  /** 鸽群：中华城门西侧石板广场北沿（彩旗杆以东、长花坛以南、主路以北的空地）。 */
  pigeons: { x: 114.8, z: 180.3 },
} as const

/** F 可互动距离（米）。 */
export const REACH2_M = { balloon: 1.9, stray: 1.7 } as const

// ── 彩蛋 6：鸽群 ─────────────────────────────────────────────────────────

export const PIGEON = {
  count: { desktop: 8, mobile: 6 } as Readonly<Record<EggTier, number>>,
  /** 鸽子散在家点多大半径内（米）。 */
  spreadM: 1.8,
  /** 惊飞半径（米）。 */
  startleM: 3,
  /** 判「跑」的速度线（米/秒）：步行 1.65 的 1.4 倍；按住 Shift 且在动也算跑。 */
  runSpeed: 2.3,
  /** 起飞 / 盘旋 / 落地（秒）。 */
  upS: 1.1,
  loopS: 5.2,
  downS: 2.1,
  /** 落地后多久内不再惊飞（秒）。 */
  coolS: 5,
  /** 盘旋半径 / 高度（米）：高过彩旗串。 */
  loopR: 5.5,
  loopH: 6.5,
  /** 盘旋角速度（弧度/秒）。 */
  loopW: 0.95,
} as const

export const PIGEON_FLY_S = PIGEON.upS + PIGEON.loopS + PIGEON.downS

/** 玩家跑过来才惊飞；慢慢走过不惊。dist = 离最近一只（米），speed = 玩家水平速度。 */
export function pigeonStartle(dist: number, speed: number, running: boolean): boolean {
  if (dist > PIGEON.startleM) return false
  return speed >= PIGEON.runSpeed || (running && speed > 0.3)
}

export interface Flock {
  flying: boolean
  /** 本次飞行已持续（秒）。 */
  t: number
  cool: number
  /** 第几次起飞（落点抖动种子）。 */
  flights: number
}

export function flock(): Flock {
  return { flying: false, t: 0, cool: 0, flights: 0 }
}

/** 推进鸽群；返回本帧是否刚起飞。 */
export function stepFlock(f: Flock, dt: number, startle: boolean): boolean {
  f.cool = Math.max(0, f.cool - dt)
  if (f.flying) {
    f.t += dt
    if (f.t >= PIGEON_FLY_S) {
      f.flying = false
      f.t = 0
      f.cool = PIGEON.coolS
    }
    return false
  }
  if (startle && f.cool <= 0) {
    f.flying = true
    f.t = 0
    f.flights++
    return true
  }
  return false
}

export type PigeonPhase = 'up' | 'loop' | 'down'

/** 飞行第 t 秒处在哪段、段内进度 u ∈ [0, 1]。 */
export function pigeonPhase(t: number): { readonly phase: PigeonPhase; readonly u: number } {
  const P = PIGEON
  if (t < P.upS) return { phase: 'up', u: Math.max(0, t) / P.upS }
  if (t < P.upS + P.loopS) return { phase: 'loop', u: (t - P.upS) / P.loopS }
  return { phase: 'down', u: Math.min(1, (t - P.upS - P.loopS) / P.downS) }
}

// ── 彩蛋 7：糖果灯杆 ─────────────────────────────────────────────────────

export const LAMP = {
  count: { desktop: 6, mobile: 6 } as Readonly<Record<EggTier, number>>,
  /** 灯杆中心离路中线（米）：半路宽 2.4 + 0.9 + 杆座半径 0.2。 */
  offsetM: 3.5,
  /** 走近哪盏多少米内触发（路中线离杆 3.5 m，走在路上就算路过；对面路沿 5.9 m 不算）。 */
  triggerM: 4.2,
  /** 离开整排多远才能再触发。 */
  rearmM: 6,
  /** env.night 高于此才亮（白天不触发）。 */
  night: 0.55,
  /** 相邻两盏点亮间隔、每盏亮多久（秒）。 */
  stepS: 0.24,
  holdS: 3.2,
  /** 亮灯球自发光强度（× 顶点色 × env.night），同园区夜灯网格的入夜 0.9。 */
  glow: 0.9,
} as const

/** 梦幻主路（像素站前一段，自东向西）中线折线：灯杆排在它南侧（+z，空地一侧）。 */
export const LAMP_LINE: readonly (readonly [number, number])[] = [
  [164.9, -65.0],
  [158.8, -61.8],
  [152.5, -59.6],
  [147.6, -60.5],
]

export interface LampPost {
  readonly x: number
  readonly z: number
  /** rotation.y（局部 +z 朝路）。 */
  readonly ry: number
}

/** 沿折线向 +z 一侧（南）偏 offset 米，在偏移后的线上等距取 n 点（拐弯内外侧间距也一样）。 */
export function lampPosts(line: readonly (readonly [number, number])[], n: number, offset: number): LampPost[] {
  // 先密采样偏移线（每段 0.25 m），再按偏移线弧长等分
  const pts: { x: number; z: number; nx: number; nz: number }[] = []
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!
    const b = line[i]!
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const dx = (b[0] - a[0]) / L
    const dz = (b[1] - a[1]) / L
    let nx = -dz
    let nz = dx
    if (nz < 0) {
      nx = -nx
      nz = -nz
    }
    const steps = Math.max(1, Math.ceil(L / 0.25))
    for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
      const u = k / steps
      pts.push({ x: a[0] + (b[0] - a[0]) * u + nx * offset, z: a[1] + (b[1] - a[1]) * u + nz * offset, nx, nz })
    }
  }
  const acc = [0]
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z))
  const total = acc[acc.length - 1]!
  const out: LampPost[] = []
  let j = 0
  for (let k = 0; k < n; k++) {
    const s = n > 1 ? (k / (n - 1)) * total : total / 2
    while (j < pts.length - 2 && acc[j + 1]! < s) j++
    const p = pts[j]!
    const q = pts[j + 1] ?? p
    const u = acc[j + 1]! > acc[j]! ? Math.min(1, Math.max(0, (s - acc[j]!) / (acc[j + 1]! - acc[j]!))) : 0
    out.push({ x: p.x + (q.x - p.x) * u, z: p.z + (q.z - p.z) * u, ry: faceYaw(-q.nx, -q.nz) })
  }
  return out
}

/** 第 i 盏此刻亮不亮：i0 = 最先亮的那盏（离玩家最近），t = 触发后秒数。由近及远依次亮、亮够 holdS 再按同样顺序熄。 */
export function lampLit(i: number, i0: number, t: number): boolean {
  const on = Math.abs(i - i0) * LAMP.stepS
  return t >= on && t < on + LAMP.holdS
}

/** 一轮从触发到最后一盏熄灭的时长。 */
export function lampSeqS(i0: number, n: number): number {
  return Math.max(i0, n - 1 - i0) * LAMP.stepS + LAMP.holdS
}

export interface LampRun {
  readonly n: number
  /** 触发后秒数；< 0 = 没在亮。 */
  t: number
  i0: number
  armed: boolean
}

export function lampRun(n: number): LampRun {
  return { n, t: -1, i0: 0, armed: true }
}

/**
 * 推进一帧。near = 离玩家最近那盏的序号与距离。返回本帧是否刚触发。
 * 白天（night < 阈值）不触发，亮到一半天亮了也立刻收。
 */
export function stepLamps(s: LampRun, dt: number, night: number, near: { readonly i: number; readonly d: number }): boolean {
  if (s.t >= 0) {
    s.t += dt
    if (night < LAMP.night || s.t >= lampSeqS(s.i0, s.n)) s.t = -1
  }
  if (!s.armed && near.d > LAMP.rearmM) s.armed = true
  if (s.t < 0 && s.armed && night >= LAMP.night && near.d <= LAMP.triggerM) {
    s.t = 0
    s.i0 = near.i
    s.armed = false
    return true
  }
  return false
}

// ── 彩蛋 8：气球小贩 ─────────────────────────────────────────────────────

/** 园里本来就有的气球摊 / 气球小贩（碰撞表标签，dress / festive 落地时写的）。 */
export const BALLOON_SOURCES: readonly string[] = ['dress-balloon-stall', 'festive-vendor']

export const BALLOON = {
  colors: [
    [0xe8443a, '红'],
    [0xf5c242, '黄'],
    [0x4aa8e8, '蓝'],
    [0xf07aa8, '粉'],
    [0x6cc46a, '绿'],
  ] as readonly (readonly [number, string])[],
  /** 气球中心目标：脚下起高、身后、偏右手（米）。 */
  rise: 2.55,
  back: 0.3,
  side: 0.3,
  /** 手的位置（脚下起高）。 */
  handY: 1.0,
  /** 绳长：离手不超过这么远。 */
  stringM: 1.6,
  /** 气球最低高度（脚下起，米）：球底 ≥ 头顶 1.7 + 余量，永远不穿头。 */
  minY: 2.08,
  /** 弹簧刚度 / 阻尼。 */
  k: 24,
  damp: 6.5,
} as const

export interface BalloonState {
  has: boolean
  /** 颜色序号（BALLOON.colors）。 */
  color: number
  /** 累计买过几次（换色种子）。 */
  n: number
}

export function balloonState(): BalloonState {
  return { has: false, color: 0, n: 0 }
}

/** F 买气球：手里没有就买一个（返回 'bought'），已经牵着一个就不叠第二个（'have'）。 */
export function balloonBuy(s: BalloonState, seed = 0x6a11): 'bought' | 'have' {
  if (s.has) return 'have'
  s.has = true
  s.color = Math.floor(rng(seed + s.n * 7919)() * BALLOON.colors.length)
  s.n++
  return 'bought'
}

/** 离园 / 返程：气球清掉。 */
export function balloonClear(s: BalloonState): void {
  s.has = false
}

export interface Float3 {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
}

/**
 * 气球跟随一帧：弹簧拉向 target，再按绳长收回到手 hand 周围，最后保底高度 floorY（球底高过头顶）。
 * 先弹簧后约束，约束顺序保证返回时一定满足「离手 ≤ 绳长、y ≥ floorY」。
 */
export function balloonFollow(b: Float3, target: { readonly x: number; readonly y: number; readonly z: number }, hand: { readonly x: number; readonly y: number; readonly z: number }, floorY: number, dt: number): void {
  const B = BALLOON
  const h = Math.min(dt, 1 / 20)
  b.vx += (B.k * (target.x - b.x) - B.damp * b.vx) * h
  b.vy += (B.k * (target.y - b.y) - B.damp * b.vy) * h
  b.vz += (B.k * (target.z - b.z) - B.damp * b.vz) * h
  b.x += b.vx * h
  b.y += b.vy * h
  b.z += b.vz * h
  // 绳长
  let dx = b.x - hand.x
  let dy = b.y - hand.y
  let dz = b.z - hand.z
  let d = Math.hypot(dx, dy, dz)
  if (d > B.stringM) {
    const k = B.stringM / d
    b.x = hand.x + dx * k
    b.y = hand.y + dy * k
    b.z = hand.z + dz * k
    // 去掉沿绳向外的速度
    const vr = (b.vx * dx + b.vy * dy + b.vz * dz) / d
    if (vr > 0) {
      b.vx -= (vr * dx) / d
      b.vy -= (vr * dy) / d
      b.vz -= (vr * dz) / d
    }
  }
  // 保底高度：压到 floorY 以下就抬回去；抬高后若超绳长，水平收拢（手高 + 绳长 > floorY，总有解）
  if (b.y < floorY) {
    b.y = floorY
    if (b.vy < 0) b.vy = 0
    dx = b.x - hand.x
    dy = b.y - hand.y
    dz = b.z - hand.z
    d = Math.hypot(dx, dz)
    const room = Math.sqrt(Math.max(0, B.stringM * B.stringM - dy * dy))
    if (d > room && d > 0) {
      b.x = hand.x + (dx / d) * room
      b.z = hand.z + (dz / d) * room
    }
  }
}

// ── 彩蛋 9：绣球砸中 ─────────────────────────────────────────────────────

export const STRAY = {
  /** 每多少秒掷一次骰（玩家在附近、场上没开局时）。 */
  windowS: 8,
  /** 每次骰中的概率。 */
  p: 0.12,
  /** 飞出一次后冷却（秒）。 */
  coolS: 40,
  /** 玩家离场心多远内才会发生（米）。 */
  nearM: 32,
  /** 目标离场心：场外 r + ringMin 起、ringMax 内（米）。 */
  ringMin: 0.8,
  ringMax: 11,
  /** 落点离目标（米）。 */
  besideM: 1.0,
  flyS: 1.7,
  /** 抛物线顶点高出两端（米）。 */
  arcM: 3.2,
  /** 落地后等多久没人接就被路人捡走 / 消失（秒）。 */
  waitS: 6,
  /** 路人目标：落地后多久弯腰接起。 */
  pickS: 0.8,
  /** 举过头顶多久（秒）。 */
  heldS: 1.4,
  tickets: 1,
} as const

/** 第 k 次掷骰中没中（种子可复现）。 */
export function xiuqiuStray(seed: number, k: number): boolean {
  return rng((seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0)() < STRAY.p
}

/** 玩家此刻能不能接：落地后 waitS 内、或者快落下（飞行后 40%）时，离球 ≤ 接球距离。 */
export function strayCatchable(phase: 'fly' | 'ground', t: number, dist: number): boolean {
  if (dist > REACH2_M.stray) return false
  return phase === 'ground' ? t <= STRAY.waitS : t >= STRAY.flyS * 0.6
}

// ── 彩蛋 10：套圈大奖 ────────────────────────────────────────────────────

export const JACKPOT = {
  /** 一局里套中最远柱几次触发。 */
  need: 3,
  post: 2,
  /** 第三个圈出手后多久开锣（等圈落定，秒）。 */
  delayS: 0.8,
  /** 敲三下锣的节拍（秒）：每下从小锤后摆起算。 */
  gongS: [0, 0.4, 0.8] as readonly number[],
  /** 每下节拍内小锤砸上锣面的时刻（秒）：锤头到前摆顶点、锣面起闪、锣声起，三者同帧。 */
  strikeS: 0.2,
  /** 三下的力度（略递减）。 */
  gongVel: [1, 0.86, 0.74] as readonly number[],
  /** 熊：晃 → 掉 → 滚到柜台后 → 一蹦坐上台面（秒）。 */
  wobbleS: 0.5,
  fallS: 0.55,
  rollS: 1.5,
  hopS: 0.45,
  /** 玩家走开多远熊回架（米）。 */
  resetM: 15,
} as const

export interface JackpotTally {
  far: number
  fired: boolean
}

export function jackpotTally(): JackpotTally {
  return { far: 0, fired: false }
}

/** 记一投；返回这一投是否触发大奖（一局只触发一次，只算玩家 me 自己的圈）。 */
export function ringJackpot(t: JackpotTally, fx: { readonly id: string; readonly post: number | null }, me: string): boolean {
  if (fx.id !== me || t.fired) return false
  if (fx.post === JACKPOT.post) t.far++
  if (t.far >= JACKPOT.need) {
    t.fired = true
    return true
  }
  return false
}

/** 锣 / 小锤的姿态（序列 tt 秒）：ham = 小锤摆角，sway = 锣面晃角，flash = 锣面闪光 0..1。 */
export function gongPose(tt: number): { ham: number; sway: number; flash: number } {
  // 每一下：锤后摆 → 砸 → 回弹；锣被砸后小晃
  const hit = JACKPOT.strikeS
  let ham = 0
  let sway = 0
  let flash = 0
  for (const at of JACKPOT.gongS) {
    const u = tt - at
    if (u < 0 || u > 0.45) continue
    if (u < 0.12) ham = -0.5 * (u / 0.12)
    else if (u < hit) ham = -0.5 + 1.48 * ((u - 0.12) / (hit - 0.12))
    else ham = 0.98 * Math.max(0, 1 - (u - hit) / 0.25)
    if (u >= hit) {
      const k = u - hit
      sway = Math.sin(k * 30) * 0.12 * Math.exp(-k * 6)
      flash = Math.max(flash, Math.exp(-k * 7))
    }
  }
  // 最后一下之后的余晃 / 余光
  const last = JACKPOT.gongS[JACKPOT.gongS.length - 1]! + hit
  if (tt > last + 0.25) {
    const k = tt - last
    sway = Math.sin(k * 30) * 0.12 * Math.exp(-k * 6)
    flash = Math.exp(-k * 7)
  }
  return { ham, sway, flash }
}

/** 第 i 下锣砸上锣面的序列时刻（秒）。 */
export function gongStrikeAt(i: number): number {
  return (JACKPOT.gongS[i] ?? Infinity) + JACKPOT.strikeS
}

/** 本帧（序列时刻 prev → now，左开右闭）里砸上锣面的那几下（下标）；锣声在同一帧起。 */
export function gongStrikes(prev: number, now: number): number[] {
  const out: number[] = []
  for (let i = 0; i < JACKPOT.gongS.length; i++) {
    const at = gongStrikeAt(i)
    if (prev < at && at <= now) out.push(i)
  }
  return out
}
