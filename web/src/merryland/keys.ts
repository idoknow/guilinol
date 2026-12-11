/**
 * 笑满天按键仲裁：同一时刻一个键只有一个拥有者。
 *
 * 唯一入口是 ui.ts 的窗口捕获 keydown / keyup（它在园区期间吞掉宿主热键并 stopPropagation，
 * 所以项目自己往 window / document 挂的冒泡监听收不到键）。项目一律经 claimKeys 认领：
 *
 *   面板（最上层，开着就吃全部键）> 正在乘坐的项目 > 玩家所在项目区（最近者）> 园区全局（ui.ts）
 *
 * - Esc 一次只做一件事：先关最上层面板；没有面板才轮到宿主（退指针锁 → 退合影 → 返程菜单）。乘坐 / 项目区认领 Esc 无效。
 * - 保留键：Esc、M（地图）、H（攻略）只归宿主，乘坐 / 项目区认领无效；P（合影快门 / 地基问题单）项目区认领无效，
 *   只有正在乘坐的项目可以拿（如秋千「P 定格留影」：人在半空不报地基）。面板开着时照常归面板。
 * - 松键只发给接了按下的那一家（宿主松键另由 ui.ts 无条件转给玩家，不会粘键）。
 * - 乘坐中底栏提示：项目上座时 setRideHints(id, [...])，下车 setRideHints(id, null)。
 *
 * 纯逻辑、无 DOM 依赖：单测直接 createKeyArbiter()。用法见 ARCHITECTURE.md「按键仲裁」。
 */

export type KeyTier = 'panel' | 'ride' | 'zone'

/** 底栏按键提示一条（与 ui.ts HudKey 同形）：键帽多键用空格隔开（「W A S D」），中文键帽 = 鼠标手势。 */
export interface KeyHint {
  readonly k: string
  readonly label: string
}

export interface KeyClaim {
  readonly tier: KeyTier
  /** ride / zone：认领的 KeyboardEvent.code。panel：可省（模态面板开着时吃全部键）。 */
  readonly codes?: readonly string[]
  /** 此刻生效？panel = 开着；ride = 玩家正坐在本项目上；zone = 玩家在本项目区（站台 / 驿站附近）且没在乘坐。 */
  active(): boolean
  /** zone：玩家离本项目锚点的距离（米）；多家同时在场时最近者优先。缺省 = Infinity（排在有距离的后面）。 */
  dist?(): number
  /**
   * 按下（不含 repeat 过滤，自己看 e.repeat）。ride / zone：返回 false = 这一下不接、交下一家，其余视为接了（仲裁代 preventDefault）。
   * 模态面板：键一律归它；返回 true 才 preventDefault（没接的键留浏览器默认：Tab 换焦点、回车点按钮）。
   */
  down?(e: KeyboardEvent): boolean | void
  /** 松开：只发给接了同一键按下的那一家。 */
  up?(e: KeyboardEvent): void
  /** panel：Esc 关闭（面板自己不要再听 Esc）。没给则把 Esc 交 down。 */
  close?(): void
  /** panel：false = 非模态（只接 Esc 与 codes 内的键，其余放行给下一层）。缺省 true。 */
  readonly modal?: boolean
}

export interface KeyArbiter {
  /** 认领；返回释放函数（项目 dispose 时调）。同一 id 可认领多条（如驿站：zone 开面板 + panel 关面板）。 */
  claim(id: string, claim: KeyClaim): () => void
  /** ui.ts 入口：按下。返回接手者 id；null = 没人要，交园区全局。 */
  down(e: KeyboardEvent): string | null
  /** ui.ts 入口：松开。返回接过同键按下的 id（已转给它）；null = 无。 */
  up(e: KeyboardEvent): string | null
  /** 最上层开着的面板 id；null = 无。 */
  topPanel(): string | null
  /** 任一模态面板开着（宿主据此停走、退指针锁、F 不互动）。 */
  panelOpen(): boolean
  /** 乘坐中底栏提示：null = 撤掉。 */
  setRideHints(id: string, hints: readonly KeyHint[] | null): void
  /** id 项目登记的乘坐提示；null = 没登记。 */
  rideHints(id: string | null): readonly KeyHint[] | null
  /** 调试：当前认领快照。 */
  list(): readonly {
    readonly id: string
    readonly tier: KeyTier
    readonly codes: readonly string[]
    readonly active: boolean
  }[]
  /** 离园：清空认领与提示。 */
  reset(): void
}

/** 只归宿主的键：乘坐 / 项目区认领无效。 */
export const HOST_KEYS: ReadonlySet<string> = new Set(['Escape', 'KeyM', 'KeyH'])
/** 项目区认领无效的键（走在园路上 P = 地基问题单 / 合影快门，不许站台抢走）。 */
export const WALK_KEYS: ReadonlySet<string> = new Set(['KeyP'])

interface Entry {
  readonly id: string
  readonly c: KeyClaim
  readonly codes: ReadonlySet<string>
  /** 注册序（同层同距离时后注册者让先注册者）。 */
  readonly order: number
  /** panel：最近一次由关变开的序号（越大越在上）。0 = 关着。 */
  openSeq: number
}

const safe = (f: () => boolean): boolean => {
  try {
    return f()
  } catch {
    return false
  }
}

export function createKeyArbiter(): KeyArbiter {
  let entries: Entry[] = []
  let order = 0
  let seq = 0
  /** code → 接了按下的那一条。 */
  const held = new Map<string, Entry>()
  const hints = new Map<string, readonly KeyHint[]>()

  /** 刷新面板开合序，返回开着的面板（上层在前）。 */
  function openPanels(): Entry[] {
    const out: Entry[] = []
    for (const en of entries) {
      if (en.c.tier !== 'panel') continue
      const on = safe(() => en.c.active())
      if (!on) {
        en.openSeq = 0
        continue
      }
      if (en.openSeq === 0) en.openSeq = ++seq
      out.push(en)
    }
    out.sort((a, b) => b.openSeq - a.openSeq || b.order - a.order)
    return out
  }

  const take = (en: Entry, e: KeyboardEvent): string => {
    held.set(e.code, en)
    return en.id
  }

  return {
    claim(id, c) {
      const codes = new Set(c.codes ?? [])
      if (c.tier !== 'panel') for (const k of HOST_KEYS) codes.delete(k)
      if (c.tier === 'zone') for (const k of WALK_KEYS) codes.delete(k)
      const en: Entry = {id, c, codes, order: ++order, openSeq: 0}
      entries.push(en)
      return () => {
        entries = entries.filter(x => x !== en)
        for (const [k, v] of held) if (v === en) held.delete(k)
      }
    },

    down(e) {
      // 1) 面板：最上层一家说了算
      const panels = openPanels()
      for (const p of panels) {
        if (e.code === 'Escape') {
          if (p.c.close) p.c.close()
          else p.c.down?.(e)
          e.preventDefault()
          return take(p, e)
        }
        if (p.c.modal !== false) {
          // 模态：键归它；它没接的键不做游戏动作，但留浏览器默认（Tab 换焦点、回车 / 空格点按钮）
          if (p.c.down?.(e) === true) e.preventDefault()
          return take(p, e)
        }
        if (p.codes.has(e.code) && p.c.down?.(e) !== false) {
          e.preventDefault()
          return take(p, e)
        }
        // 非模态且不要这个键：看下一层面板
      }
      if (HOST_KEYS.has(e.code)) return null
      // 2) 正在乘坐的项目；3) 项目区（最近者优先）
      const ride: Entry[] = []
      const zone: {en: Entry; d: number}[] = []
      for (const en of entries) {
        if (en.c.tier === 'panel' || !en.codes.has(e.code)) continue
        if (!safe(() => en.c.active())) continue
        if (en.c.tier === 'ride') ride.push(en)
        else {
          let d = Infinity
          try {
            d = en.c.dist?.() ?? Infinity
          } catch {
            /* 距离算不出：排最后 */
          }
          zone.push({en, d: Number.isFinite(d) ? d : Infinity})
        }
      }
      zone.sort((a, b) => a.d - b.d || a.en.order - b.en.order)
      for (const en of [...ride, ...zone.map(z => z.en)]) {
        if (en.c.down?.(e) === false) continue
        e.preventDefault()
        return take(en, e)
      }
      return null
    },

    up(e) {
      const en = held.get(e.code)
      if (!en) return null
      held.delete(e.code)
      if (entries.includes(en)) en.c.up?.(e)
      return en.id
    },

    topPanel() {
      return openPanels()[0]?.id ?? null
    },

    panelOpen() {
      return openPanels().some(p => p.c.modal !== false)
    },

    setRideHints(id, list) {
      if (list && list.length) hints.set(id, list)
      else hints.delete(id)
    },

    rideHints(id) {
      return id === null ? null : (hints.get(id) ?? null)
    },

    list() {
      return entries.map(en => ({id: en.id, tier: en.c.tier, codes: [...en.codes], active: safe(() => en.c.active())}))
    },

    reset() {
      entries = []
      held.clear()
      hints.clear()
      seq = 0
    },
  }
}

/** 园区唯一仲裁实例（同一时刻只有一个园区）。 */
export const mldKeys: KeyArbiter = createKeyArbiter()
// 验收探针（?verify / ?debug）：window.__mldKeys.list() 看谁认领了什么、topPanel() 看最上层面板
if (typeof location !== 'undefined' && /[?&](verify|debug)\b/.test(location.search))
  (globalThis as Record<string, unknown>).__mldKeys = mldKeys

/** 项目认领按键（见 KeyClaim）；返回释放函数，dispose 时调。 */
export const claimKeys = (id: string, claim: KeyClaim): (() => void) => mldKeys.claim(id, claim)

/** 乘坐中底栏按键提示：上座时给、下车给 null。只在该项目是玩家当前乘坐流程时显示。 */
export const setRideHints = (id: string, hints: readonly KeyHint[] | null): void => mldKeys.setRideHints(id, hints)

/** 文本输入框里的按键不归仲裁（ui.ts 已先放行，项目一般不用再判）。 */
export const isTextTarget = (t: EventTarget | null): boolean =>
  typeof Element !== 'undefined' && t instanceof Element && !!t.closest('input,textarea,select,[contenteditable]')

/** 底栏按键提示的输入状态（runtime 每帧给；纯函数便于单测）。 */
export interface BarState {
  /** 乘坐流程（排队 → 出闸）；null = 园路行走。cam 非 null = 已上座（乘坐 / 停稳）。 */
  readonly flow: {readonly act: string | null; readonly cam: 'first' | 'orbit' | null} | null
  /** 插件要轴时的动作词（替换「行走」）；null = 无。 */
  readonly steer: string | null
  /** 当前乘坐项目登记的提示（setRideHints）。 */
  readonly ride: readonly KeyHint[] | null
  /** 插件占用（水枪上炮台等）给的整段提示。 */
  readonly mod: readonly KeyHint[] | null
}

/**
 * 底栏按键提示：null = 园路行走默认段（W A S D 行走 · Shift 跑 · 拖拽 转头 · 双击 锁定视角 · F 互动）；
 * 数组 = 整段换掉（M 地图 / H 攻略 / Esc 返程尾段由 ui.ts 固定追加）。
 * - 插件占用（水枪上炮台、乘坐内互动的 RIDE_KEYS）：插件给的那段。
 * - 排队 / 过闸 / 出站：只在 F 有事可做时放「F 动作词」（离队 / 上座 / 离座）；被动排队信息不放 F。
 * - 乘坐中：项目登记的操作 → 要轴的方向键 → C 换视角 · R 回正 → F 动作词。不再显示走路键。
 */
export function barKeys(s: BarState): readonly KeyHint[] | null {
  if (s.mod) return s.mod
  if (!s.flow) return null
  const out: KeyHint[] = []
  if (s.flow.cam && s.ride) out.push(...s.ride)
  // 去重：项目登记里已有的键 / 同名动作不再追加（F 照样能触发，只是不重复显示）
  const hasKey = (k: string) => out.some(h => h.k === k)
  if (s.steer && !hasKey('W A S D')) out.push({k: 'W A S D', label: s.steer})
  if (s.flow.cam) {
    if (!hasKey('C')) out.push({k: 'C', label: '换视角'})
    if (!hasKey('R')) out.push({k: 'R', label: '回正'})
  }
  const act = s.flow.act
  if (act && !out.some(h => h.label === act)) out.push({k: 'F', label: act})
  return out
}
