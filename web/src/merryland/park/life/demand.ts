/**
 * 乐满地排队需求（L0 纯逻辑，零 THREE / DOM）：项目分档 → 白天 / 夜间目标占满区间 → 选目的地增益与远近衰减。
 *
 * sim.ts 用它把已有游客从闲逛 / 拍照 / 逗留转去排队（总人数不变），让玩家看得到的队像真乐园：
 * - 热门（过山车、海盗船、镭射战船、卡丁车、极限旋转、大摆这类）迷宫占满 50–80%；
 * - 一般项目 30–50%；小项目 / 观演 / 步行游览 / 售票处 2–4 人；
 * - 夜里整体降一档（热门 → 30–50%、一般 → 15–30%、小项目 1–2 人），黄昏按 night 线性过渡。
 *
 * 口径：队位数 slots = 迷宫折线长 / 0.7 m（截断活门后真正用到的那几道，sim 的 NPC 排队上限同口径），占满率 = 排队游客 / slots。
 * 小车项目（卡丁车 6 座、镭射战船 8 座）排满迷宫要好几轮：玩家入队插在第 rounds 批末尾（sim.playerSlot），只等 0–rounds 轮不变。
 * 全园迷宫约 1000 个队位，桌面只模拟 400 人：全园同时占满做不到，区间按玩家显示半径内的项目验收（人群跟随把人带到玩家附近）；
 * 移动档 200 人连身边的队都供不起时，由近到远分人（QUEUE_BUDGET），远处的队先放空。
 */

export type DemandTier = 'hot' | 'normal' | 'small'

/**
 * 项目 id → 需求档。新项目在这里登记一行（demand.test 校验园区每个带队的项目都登记了）；改档只动这张表。
 * 没登记的 id（测试夹具、临时项目）不做需求调控：选点不加增益、满座放行，同旧行为。
 */
export const DEMAND_TIER: Readonly<Record<string, DemandTier>> = {
  // 热门：老板点名的过山车 / 海盗船 / 镭射战船 / 卡丁车 / 极限旋转 / 大摆，加同类刺激项目
  'pacific.coaster': 'hot',
  'pirate.ship': 'hot',
  'pacific.laser': 'hot',
  'europe.kart': 'hot',
  'china.spin': 'hot',
  'dream.scream': 'hot',
  'west.htl': 'hot',
  'pacific.bungee': 'normal',
  // 一般
  'china.carousel': 'normal',
  'china.swing': 'normal',
  'west.journey': 'normal',
  'dream.flying': 'normal',
  'dream.water': 'normal',
  'pirate.storm': 'normal',
  'pacific.surf': 'normal',
  // 小项目 / 观演 / 步行游览 / 交通 / 售票处
  'china.shenma': 'small',
  'west.castle': 'small',
  'dream.castle': 'small',
  'europe.panda': 'small',
  'europe.venice': 'small',
  'mantuoluo.yuelao': 'small',
  'mantuoluo.fuman': 'small',
  'mantuoluo.cruise': 'small',
  'gate.queue-n': 'small',
  'gate.queue-s': 'small',
}

export function demandTierOf(id: string): DemandTier | null {
  return DEMAND_TIER[id] ?? null
}

/** 目标区间：hot / normal 按队位比例，small 按人数。 */
interface BandSpec {
  readonly lo: number
  readonly hi: number
}

export const DEMAND_BAND: Readonly<Record<'day' | 'night', Readonly<Record<DemandTier, BandSpec>>>> = {
  day: { hot: { lo: 0.5, hi: 0.8 }, normal: { lo: 0.3, hi: 0.5 }, small: { lo: 2, hi: 4 } },
  night: { hot: { lo: 0.3, hi: 0.5 }, normal: { lo: 0.15, hi: 0.3 }, small: { lo: 1, hi: 2 } },
}

export interface QueueBand {
  /** 目标下沿 / 上沿（人数）。 */
  lo: number
  hi: number
}

/**
 * 看得见的队才要满：项目离玩家 ≤ fullM 用全额目标，往外线性降到 farM 处的 FAR_SCALE 倍。
 * 画人半径桌面 190 m / 移动 130 m（近景细节 60 / 42 m），再远的队根本不画；把那边的人放出来，
 * 玩家身边的队才排得满（总人数不变：桌面 400、移动 200）。
 */
export const LOCAL: Readonly<Record<'desktop' | 'mobile', { readonly fullM: number; readonly farM: number }>> = {
  desktop: { fullM: 60, farM: 110 },
  mobile: { fullM: 40, farM: 100 },
}
export const FAR_SCALE = 0.1

export function localScale(distM: number, tier: 'desktop' | 'mobile' = 'desktop'): number {
  const { fullM, farM } = LOCAL[tier]
  if (!(distM > fullM)) return 1
  if (distM >= farM) return FAR_SCALE
  return 1 + ((FAR_SCALE - 1) * (distM - fullM)) / (farM - fullM)
}

/** 队位 slots、night 0–1（黄昏线性过渡）、离玩家远近系数 scale（localScale）→ 目标人数区间（写进 out，零分配）。 */
export function queueBand(tier: DemandTier, slots: number, night: number, out: QueueBand = { lo: 0, hi: 0 }, scale = 1): QueueBand {
  const n = night <= 0 ? 0 : night >= 1 ? 1 : night
  const d = DEMAND_BAND.day[tier]
  const k = DEMAND_BAND.night[tier]
  const lo = d.lo + (k.lo - d.lo) * n
  const hi = d.hi + (k.hi - d.hi) * n
  const s = Math.max(0, slots)
  const f = scale >= 1 ? 1 : scale > 0 ? scale : 0
  if (tier === 'small') {
    out.hi = Math.min(s, hi) * f
    out.lo = Math.min(Math.min(s, hi), lo) * f
  } else {
    out.hi = s * hi * f
    out.lo = s * lo * f
  }
  return out
}

/**
 * 选目的地增益（乘在项目基础权重上）：已排 + 在路上的人数 q 到上沿 hi 就是 0（排满的项目没人再往那走），
 * 往下线性加大；q = lo 时 = DEMAND_GAIN × TIER_GAIN，空队约 hi / (hi − lo) 倍于此。
 * 在路上的人按 ENROUTE_WEIGHT 折算进 q：全算（= 1）。只算一半会一窝蜂冲过去，蹦极这种 2 座项目放不走多出的人；
 * 路远卡在下沿以下的，由 sim 跟随补队（附近游客改道、远处游客走进去）补上。
 */
export const DEMAND_GAIN = 4
/** 热门更抢人、小项目队短更要人补；一般项目基准。 */
export const TIER_GAIN: Readonly<Record<DemandTier, number>> = { hot: 1.5, normal: 1, small: 2 }
export const ENROUTE_WEIGHT = 1

/**
 * 补队缺口（sim 跟随补队）只算近处在途：园路剩余 ≤ ENROUTE_NEAR_M（步速 0.9–1.5 m/s，约 1.5 分钟内到）的人才算已补上。
 * 远处在途的不占缺口：种子 66 夜里熊猫城堡两人从 210 / 370 m 外走来，旧口径把缺口算成 0，近处没人补，队空 4 分钟。
 * 跟随派去补队的人不论远近都算（不然路远的补队人每 0.5 s 又被当成缺口再派，队伍暴涨）。
 * 选点增益（demandGain）照旧全算：已排 + 全部在途到上沿就没人再选；远客与补队的人都到齐超了上沿，由 npcBatch 多放回区间。
 */
export const ENROUTE_NEAR_M = 120

/**
 * 跟随补队还要派几人（整人）：已排 + 近处在途 have 补到设定点（npcBatch 同一个 SETPOINT，往上取整），且不超上沿（往下取整）。
 * 只补到下沿不够：夜里 small 下沿 1 人，队里那 1 人一放就空，补的人还在路上；补到设定点（夜里 2 人）放一个还剩一个。
 * 远处折算后上沿不到整人（如 1.8）时按上沿截，不往外溢。
 */
export function fillNeed(have: number, band: QueueBand): number {
  return Math.max(0, Math.min(Math.ceil(setpoint(band) - have - 1e-6), Math.floor(band.hi - have + 1e-6)))
}

/** 队伍守的设定点（人数）：下沿 + SETPOINT × 区间宽。补队补到这、放行放掉超出这的、人数预算按这分。 */
export function setpoint(band: QueueBand): number {
  return band.lo + SETPOINT * (band.hi - band.lo)
}

/**
 * 人数预算：带需求档的队由近到远分设定点名额，合计至多 QUEUE_BUDGET × 模拟人数；分不到的远处队按比例降目标（乘在 localScale 上，分不到 = 0，队放空）。
 * 为什么要：移动档只有 200 人，白天站在旋转木马 / 梦幻城堡，全园各队设定点合计 235–245 人，比全园人数还多——
 * 人全卡在稍远的队里（走路、乘坐的只剩十几个），身边的过山车反倒排不满（41–49%，下沿 49%），种子 66 梦幻城堡小城堡平均 1 人（下沿 2）。
 * 先满足近处，玩家看得清的队才排得满；移动档白天这 4 个机位 70–100 m 外的队放空。
 * 0.9：梦幻城堡 50 m 内 5 条队设定点就要 189 人，0.8 分到尖叫地带只剩 31%（下沿 45%）。桌面 400 人：10 个验收机位合计最多 286（飞艇冲浪白天）< 360，不触发。
 */
export const QUEUE_BUDGET = 0.9

/** 远队保底半径（米）= crowd.ts LIFE_DRAW[tier].midR（低模圈半径：这圈里的远队画得出来，就不清空；改 LIFE_DRAW.midR 时同步，单测比对）。 */
export const FAR_FLOOR_M: Readonly<Record<'desktop' | 'mobile', number>> = { desktop: 190, mobile: 130 }
/** 远队保底至少几人（低模占位：远处看得出这条队有人在排）。 */
export const FAR_FLOOR_PEOPLE = 2
/** 第 i 条队的保底人数：低模圈内 = min(全额设定点, max(FAR_FLOOR_PEOPLE, FAR_SCALE × 全额设定点))；圈外 0。full = 不按远近折算的设定点人数。 */
export function farFloor(full: number, distM: number, tier: 'desktop' | 'mobile'): number {
  if (!(full > 0) || !(distM <= FAR_FLOOR_M[tier])) return 0
  return Math.min(full, Math.max(FAR_FLOOR_PEOPLE, FAR_SCALE * full))
}

/**
 * 由近到远分名额（零分配）：order[0..n) 是按离玩家远近排好的队下标，need[i] = 第 i 条队（已按远近折算）的设定点人数。
 * 传 floor 时先发保底名额（保底合计超 budget 按比例缩），余下预算再由近到远分；不传 floor 时全部由近到远分。
 * 写 out[i]：分够 = 1，分到一部分 = 分到 / need，分不到 = 0。
 */
export function budgetShare(
  order: ArrayLike<number>,
  n: number,
  need: ArrayLike<number>,
  budget: number,
  out: { [i: number]: number },
  floor?: ArrayLike<number>,
): void {
  if (!floor) {
    let left = budget
    for (let k = 0; k < n; k++) {
      const i = order[k]
      const w = need[i]
      const f = !(w > 0) || left >= w ? 1 : left > 0 ? left / w : 0
      out[i] = f
      left -= w > 0 ? w * f : 0
    }
    return
  }
  let fsum = 0
  for (let k = 0; k < n; k++) {
    const i = order[k]
    const w = need[i]
    const fl = floor[i]
    if (w > 0 && fl > 0) fsum += fl < w ? fl : w
  }
  const fk = fsum > budget ? (budget > 0 ? budget / fsum : 0) : 1
  let left = Math.max(0, budget - fsum * fk)
  for (let k = 0; k < n; k++) {
    const i = order[k]
    const w = need[i]
    if (!(w > 0)) {
      out[i] = 1
      continue
    }
    const fl = floor[i]
    const f0 = (fl > 0 ? (fl < w ? fl : w) : 0) * fk
    const rest = w - f0
    const g = rest <= 0 ? 0 : left >= rest ? rest : left > 0 ? left : 0
    left -= g
    out[i] = (f0 + g) / w
  }
}

export function demandGain(q: number, band: QueueBand, tier: DemandTier = 'normal'): number {
  if (q >= band.hi) return 0
  return (DEMAND_GAIN * TIER_GAIN[tier] * (band.hi - q)) / Math.max(1, band.hi - band.lo)
}

/**
 * 远近衰减：游客挑下一站偏近处（真游客不会为了一个拍照点横穿全园）。
 * f(d) = 1 / (1 + (d / REACH_M)²)；90 m 处减半，300 m 外 < 10%。
 */
export const REACH_M = 60

export function reach(distM: number): number {
  const u = distM / REACH_M
  return 1 / (1 + u * u)
}

/**
 * NPC 每班上座上限（玩家不在这条队里时；玩家在队里照旧满座放行，「排到队尾只等 0–rounds 轮」不变）。
 *
 * 为什么要限：23 个项目满座放行合计约 8 人 / 秒，桌面 400 人（移动 200）怎么排都喂不饱，队伍一放就空。
 * 改成「队伍守在目标区间」：每班放走超出设定点（下沿 + SETPOINT × 区间宽）的人；
 * 没超设定点时攒人：离上次放行不到 HOLD_S 秒这班不放，到点至少放 1 人（整组；队伍至少每 HOLD_S 秒往前挪一次，像真乐园的慢队）。
 * 只按下沿攒会把小项目放空：small 下沿 2 人，到 2 人就放 1 组（多是 2 人一组），一班清零，到人又慢，平均掉到 1 人上下。
 * 放一人就掉到下沿以下（q < lo + 1）时攒到 HOLD_LOW_S：夜里 small 下沿 1 人、5 分钟只到 2–5 人，按 HOLD_S 放
 * 队长 ≈ 到人率 × 100 s，本来就贴着下沿，远处走来的人早到晚到几个就掉出区间（地形前后都这样，换随机种子 8 个里 1–3 个 < 0.5 人）。
 * 放行人数 ≈ 到队人数，队伍长度稳在区间里（车上 NPC 显隐 V2-A 按此坐）。
 */
export const SETPOINT = 0.4
export const HOLD_S = 100
export const HOLD_LOW_S = 240

export function npcBatch(q: number, capacity: number, band: QueueBand, sinceLastS = Infinity): number {
  if (q <= 0 || capacity <= 0) return 0
  const over = Math.ceil(q - setpoint(band))
  if (over > 0) return Math.min(q, capacity, over)
  return sinceLastS < (q < band.lo + 1 ? HOLD_LOW_S : HOLD_S) ? 0 : 1
}
