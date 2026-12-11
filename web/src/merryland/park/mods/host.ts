// IDOK-644 V1 项目插件宿主（统筹 12-04）。
// 一个项目一个会话：各会话只新建自己的目录，不改共享文件，宿主按目录自动收集。
//   park/rides/<attractionId>/index.ts   —— 23 个乘坐项目各自的围合陈设、彩蛋、出口钩子位
//   park/extras/<key>/index.ts           —— 额外互动项目 / 园区彩蛋
// 每个 index.ts 默认导出一个 ParkMod。宿主统一挂场景、逐帧步进、接 F 键链与 HUD 提示。
import * as THREE from 'three'
import type { GameHostOptions } from '../play/games/host.ts'
import type { StationBox } from '../core/types.ts'
import type { SeatFn } from '../life/seats.ts'
import type { NpcWalk, RideStage } from '../play/ride-flow.ts'
import type { FlowListener } from '../flow-session.ts'

type XZ = readonly [number, number]

/**
 * IDOK-644 V1 乘坐流程开关（框架，V1-RIDE-FLOW.md「给单个项目开框架」）。
 * ParkMod 带了 flow = 这个项目走「牌坊 → 迷宫排队 → 上客闸 → F 上座 → 乘坐（自由视角）→ F 离座 → 出口通道 → 单向出口闸」，
 * 自动生成围合 / 闸 / 出口通道，玩家与 NPC 同一条队；没带 flow 的项目保持旧流程。字段全可选，`flow: {}` 即全自动。
 */
export interface RideFlowConfig {
  /** 运动包络（覆盖 AttractionSpec.stationBox）：摆臂 / 甩出座舱 / 支架脚都要在盒里，围合会罩住它。 */
  readonly stationBox?: StationBox
  /** 额外站台块：可与主站台不连通（蹦极塔脚 + 湖边码头）；下客点在哪块，出口就从哪块出。 */
  readonly stations?: readonly StationBox[]
  /** 上座点（世界 xz）：缺省 = 进站线进入站台 1 m 处。 */
  readonly load?: XZ
  /** 下客点（世界 xz）：缺省 = spec.exit 往占地中心推进站台里。 */
  readonly unload?: XZ
  /** 出口朝这个园路点出（覆盖 spec.exit）。 */
  readonly exit?: XZ
  /** 座位（覆盖片区 registerSeat 登记的）；第 4 参 ctx 见 SeatFn。 */
  readonly seat?: SeatFn
  /**
   * 离座走位（V2 上下客框架 12-06）：本 slot 从座位走到出口通道的折线（世界 xz，可带第 3 分量 = 离地脚高 m）。
   * 离座先原地起身（≤ 0.6 s）再按步行速度沿折线走，末点自动接 exitPath[0]；null / 缺省 = 旧的直线缓到下客点。玩家与 NPC 同一条。
   * t = 此刻乘坐时钟（停站时刻，同座位回调的 t），按它现算座位；缺省 = 项目自记的最近一次读座时刻。
   */
  readonly unseatPath?: (slot: number, t?: number) => readonly (XZ | readonly [number, number, number])[] | null
  /** V2-A NPC 真走上下座走线，见 ride-flow NpcWalk；只给 NPC 用，玩家不读。 */
  readonly npcWalk?: NpcWalk
  /** 站台台面高（米，离地）：上客闸尾段平滑上坡（≤ 1:3）、上座点站在台面、离座在台面起身再下坡。缺省 0 = 平地。 */
  readonly loadY?: number
  /**
   * 玩家这一趟自带时钟（如蹦极：笼载人爬升 → 跳 → 艇靠码头，长短由玩法定）：按玩家此刻的流程段返回
   * true = 设施在动（不能上座、坐着的不下）/ false = 停稳（可上座 / 停站下车）/ null = 照公共周期。只管玩家，NPC 不读。
   */
  readonly playerMoving?: (stage: string) => boolean | null
  /** 玩家停稳（landed）几秒后自动离座；缺省 = 框架 AUTO_UNSEAT_S。 */
  readonly autoUnseatS?: number
  /** 一趟乘坐时长（秒，玩家与 NPC 同一口径）；缺省 = rideDuration(cycleS)（18–40 s）。演出类长节目（魔术城堡）自定。 */
  readonly rideS?: number
  /**
   * 乘坐相机：mode 缺省 first（第一人称，鼠标 / 触屏自由看，R 回正，C 切 orbit）；eyeY 座位眼高补偿（米）；orbitM 环绕半径；
   * orbitYaw(slot, t) = 环绕首选吊臂角（rad，同 player.yaw：相机在座位眼位的 (sin yaw, cos yaw) 方向），切到环绕 / R 回正时落到它，
   * 乘坐中被拖开后松手一会儿缓回（不锁死）；null = 座位后方。
   */
  readonly camera?: {
    readonly mode?: 'first' | 'orbit'
    readonly eyeY?: number
    readonly orbitM?: number
    readonly orbitYaw?: (slot: number, t: number) => number | null
  }
}

/** 玩家此刻在哪个流程项目、哪一段（idle = 不在流程里）；slot = 本班次座位号。 */
export interface RideNow {
  readonly id: string | null
  readonly stage: RideStage
  readonly slot: number
}

/**
 * 插件拿到的上下文：与小游戏宿主同一套（toon、档位、玩家、人流、园路、碰撞表、忙碌闸），外加 ride（乘坐内互动用）。
 * 乘坐内互动（V1-PLAY P05–P17）：ride().id === 本项目 && stage === 'ride' 时 busy() 返回 true，F 先给插件
 * （interact 返回 false 则回落到乘坐流程）；blocked() 在乘坐中恒为 true，本项目乘坐段内不看它。到 landed 必须让出 busy，F 才能离座。
 */
export type ModCtx = Omit<GameHostOptions, 'storage'> & {
  readonly ride?: () => RideNow
  /** 排队接触信号（flow-session onSync / onCrowd，只读订阅，返回退订）；extras/talk 用 cut / shove。 */
  readonly flow?: { listen(l: FlowListener): () => void }
}

export interface ModHud {
  readonly prompt: string
  /** 触屏按钮字；缺省「互动」。 */
  readonly act?: string
}

/** 底栏按键提示一条（同宿主 ui 底栏）：键帽多键用空格隔开（「W A S D」），中文键帽 = 鼠标手势（带鼠标小像）。 */
export interface ModKey {
  readonly k: string
  readonly label: string
}

/** 插件 / 园区提示：字符串或不标 prio = 玩家提示（高优），prio: 'npc' = NPC / 环境播报（低优）。 */
export type ModToast = string | { readonly text: string; readonly prio?: 'self' | 'npc' }

/** 插件挂好后的实例。全部可选：只摆陈设的项目只给 group。 */
export interface ModInstance {
  readonly group?: THREE.Object3D
  /** 本机正被这个插件占用（F 先给它）。 */
  busy?(): boolean
  /** 玩家附近可互动时给提示；不可互动返回 null。 */
  hud?(): ModHud | null
  /** 处理 F；接住返回 true。 */
  interact?(): boolean
  /**
   * 乘坐中操控（V1-RIDE-FLOW「乘坐中操控（输入轴，12-05）」）：本项目乘坐段要 WASD / 触屏摇杆时返回动作词（如「开船」），
   * 不要返回 null。只在 busy() 为 true 时被问；给了词，runtime 每帧把轴经 axis() 交来，按键提示「WASD 行走」换成这个词。
   */
  steer?(): string | null
  /** 输入轴：x 右正、y 前正，各分量 ∈ [-1, 1]，松手回 0；只在 steer() 给词时、step 之前调。 */
  axis?(x: number, y: number): void
  /**
   * 底栏按键提示（V2 小游戏收尾二）：只在 busy() 为 true 时被问；给了就整段换掉「行走 / 跑 / 转头 / 锁定视角 / 互动」几条，
   * 「M 地图」「Esc 返程」宿主保留；不实现或返回 null = 照旧。只管键鼠底栏（触屏布局不显示底栏，触屏提示写在插件自己的触屏件上）。
   */
  keys?(): readonly ModKey[] | null
  step?(dt: number, t: number, night: number): void
  /**
   * 人群步进之后（同帧 crowd.step 之后、渲染之前）：NPC 骨骼 / 烘焙实例本帧已摆定，在这里覆写才不会被 mixer 冲掉（寻宝挖铲）。
   * 改了人群骨骼的插件自己在下一帧 step 里还原（step 在 crowd.step 之前）。
   */
  postCrowd?(dt: number, t: number, night: number): void
  /** 让镜焦点（玩家坐在插件自摆的位置上，如木马鞍上）：同 player.pose() 口径（园区局部 x / z、绝对 y 脚点）；null = 照玩家位姿。 */
  clearAt?(): { readonly x: number; readonly y: number; readonly z: number } | null
  takeToast?(): ModToast | null
  /** 离园复位。 */
  reset?(): void
  dispose?(): void
}

export interface ParkMod {
  /** 乘坐项目用 attraction id（如 `china.carousel`）；额外项目用 `extra.<key>`。 */
  readonly id: string
  /** V1 乘坐流程开关（见 RideFlowConfig）；只对乘坐项目（id = attraction id）有效，kind === 'stall' 一律不接管。 */
  readonly flow?: RideFlowConfig
  mount(ctx: ModCtx): ModInstance
}

export interface ModHost {
  readonly group: THREE.Group
  readonly ids: readonly string[]
  readonly busy: boolean
  hud(): ModHud | null
  interact(): boolean
  /** 占用中的插件要轴时的动作词（null = 没人要轴，乘坐中照旧）。 */
  steer(): string | null
  /** 把合成轴交给要轴的插件（没人要就丢掉）。 */
  axis(x: number, y: number): void
  /** 占用中的插件给的底栏按键提示（null = 照旧）。 */
  keys(): readonly ModKey[] | null
  step(dt: number, t: number, night: number): void
  /** 转发各插件的 postCrowd（park.ts 帧循环 crowd.step 之后调）；没有插件实现时什么都不做。 */
  postCrowd(dt: number, t: number, night: number): void
  /** 第一个给出让镜焦点的插件的焦点（见 ModInstance.clearAt）。 */
  clearAt(): { readonly x: number; readonly y: number; readonly z: number } | null
  takeToast(): ModToast | null
  reset(): void
  dispose(): void
}

/** 自动收集 park/rides/*、park/extras/* 的插件（park.ts 建园前先取一次，flow 开关要先于围合规划）。 */
export function collectMods(): ParkMod[] {
  const found = {
    ...import.meta.glob<{ default: ParkMod }>('../rides/*/index.ts', { eager: true }),
    ...import.meta.glob<{ default: ParkMod }>('../extras/*/index.ts', { eager: true }),
  }
  return Object.keys(found).sort().map(k => found[k]!.default).filter(m => m && typeof m.mount === 'function')
}

/** 带 flow 的乘坐项目：attraction id → 配置。 */
export function flowConfigs(mods: readonly ParkMod[]): Map<string, RideFlowConfig> {
  const out = new Map<string, RideFlowConfig>()
  for (const m of mods) if (m.flow && !m.id.startsWith('extra.')) out.set(m.id, m.flow)
  return out
}

export function createModHost(ctx: ModCtx, mods: readonly ParkMod[] = collectMods()): ModHost {
  const group = new THREE.Group()
  group.name = 'mods'
  const live: { id: string; m: ModInstance }[] = []
  for (const mod of mods) {
    try {
      const m = mod.mount(ctx)
      if (m.group) {
        m.group.name ||= `mod:${mod.id}`
        group.add(m.group)
      }
      live.push({ id: mod.id, m })
    } catch (err) {
      // 一个插件坏了不拖垮整园。
      console.error(`[merryland] mod ${mod.id} mount failed`, err)
    }
  }
  const owner = () => live.find(x => x.m.busy?.())
  const isFast = () => {
    if (typeof location === 'undefined') return false
    const h = location.hostname
    if (h !== '127.0.0.1' && h !== 'localhost') return false
    const qs = new URLSearchParams(location.search)
    const off = (v: string | null) => v === '0' || v === 'false'
    if (off(qs.get('fastFlow'))) return false
    if (qs.has('fastFlow')) return true
    if (typeof navigator !== 'undefined' && navigator.webdriver) return false
    return qs.has('verify') && !off(qs.get('verify'))
  }
  const withSkip = (h: ModHud | null): ModHud | null =>
    h && isFast() && ctx.ride?.().stage === 'ride' && !h.prompt.includes('跳过') ? { ...h, prompt: `${h.prompt} · N 跳过下车` } : h
  return {
    group,
    ids: live.map(x => x.id),
    get busy() { return !!owner() },
    hud() {
      const o = owner()
      if (o) return withSkip(o.m.hud?.() ?? null)
      for (const x of live) {
        const h = x.m.hud?.()
        if (h) return withSkip(h)
      }
      return null
    },
    interact() {
      const o = owner()
      if (o) return o.m.interact?.() ?? false
      for (const x of live) if (x.m.hud?.() && x.m.interact?.()) return true
      return false
    },
    steer() {
      return owner()?.m.steer?.() || null
    },
    axis(x, y) {
      const o = owner()
      if (o?.m.steer?.()) o.m.axis?.(x, y)
    },
    keys() {
      return owner()?.m.keys?.() ?? null
    },
    step(dt, t, night) {
      for (const x of live) x.m.step?.(dt, t, night)
    },
    postCrowd(dt, t, night) {
      for (const x of live) x.m.postCrowd?.(dt, t, night)
    },
    clearAt() {
      for (const x of live) {
        const p = x.m.clearAt?.()
        if (p) return p
      }
      return null
    },
    takeToast() {
      for (const x of live) {
        const s = x.m.takeToast?.()
        if (s) return s
      }
      return null
    },
    reset() { for (const x of live) x.m.reset?.() },
    dispose() {
      for (const x of live) x.m.dispose?.()
      live.length = 0
      group.removeFromParent()
    },
  }
}

export function toastText(t: ModToast): string {
  return typeof t === 'string' ? t : t.text
}

export function toastPrio(t: ModToast): 'self' | 'npc' {
  return typeof t === 'string' ? 'self' : (t.prio ?? 'self')
}

export interface ToastGateOptions {
  selfMs?: number
  npcMs?: number
  npcHold?: number
  npcKeep?: number
  npcStale?: number
}

export interface ToastGate {
  push(t: ModToast, now: number): void
  pull(now: number): { text: string; ms: number } | null
  reset(): void
}

/** 园内提示优先级门控：玩家反馈立即出队并顶掉 NPC 播报，NPC 播报在无玩家提示且满足停留间隔时才出。 */
export function createToastGate(opt?: ToastGateOptions): ToastGate {
  const selfMs = opt?.selfMs ?? 2600
  const npcMs = opt?.npcMs ?? 2200
  const npcHold = opt?.npcHold ?? 1200
  const npcKeep = opt?.npcKeep ?? 2
  const npcStale = opt?.npcStale ?? 4000
  const selfQ: string[] = []
  const npcQ: { text: string; at: number }[] = []
  let selfUntil = -Infinity
  let npcHoldUntil = -Infinity

  return {
    push(t, now) {
      const text = toastText(t)
      if (!text) return
      if (toastPrio(t) === 'self') {
        selfQ.push(text)
        return
      }
      if (npcKeep <= 0) return
      npcQ.push({ text, at: now })
      while (npcQ.length > npcKeep) npcQ.shift()
    },
    pull(now) {
      while (npcQ.length > 0 && now - npcQ[0]!.at > npcStale) npcQ.shift()
      const self = selfQ.shift()
      if (self !== undefined) {
        selfUntil = now + selfMs
        npcHoldUntil = -Infinity
        return { text: self, ms: selfMs }
      }
      if (now < selfUntil || now < npcHoldUntil) return null
      const npc = npcQ.shift()
      if (!npc) return null
      npcHoldUntil = now + npcHold
      return { text: npc.text, ms: npcMs }
    },
    reset() {
      selfQ.length = 0
      npcQ.length = 0
      selfUntil = -Infinity
      npcHoldUntil = -Infinity
    },
  }
}
