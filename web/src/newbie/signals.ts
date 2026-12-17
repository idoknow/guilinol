/**
 * 新手带玩的玩法信号：把各玩法已有的事件、body 标记、钱包流水翻译成步骤 id（lib/newbie-tour.ts）。
 *
 * 只读不写：不改任何玩法的状态，不新开循环。事件类信号即时到；标记类信号由主循环 gameplay 段的 `tick` 每 0.25 s 看一次。
 * 每个步骤 id 的来源见 `STEP_SIGNALS`，单测（scripts/test-newbie-tour.mjs）核对它和步骤表一一对应。
 */
import {getState, onEvent, type GameEvent} from '../game/state'
import {spots} from '../play/spots'

export interface SignalHost {
  /** 玩家脚下位置（没在地面上走：飞行 / 载具里等，返回 null） */
  footPos(): {x: number; z: number} | null
  /** 当前载具：'foot' | 'bike' | 'bicycle' | 'car' | 'boat'；不在步行模式 null */
  vehicle(): string | null
  /** 全城地图开着 */
  mapOpen(): boolean
  /** 无人机在空中 */
  droneFlying(): boolean
}

/** 每个步骤靠什么判完成（写给人看，也给单测核对覆盖）。 */
export const STEP_SIGNALS: Readonly<Record<string, string>> = {
  walk: '步行累计 30 m',
  map: '全城地图打开',
  emote: "window 'glol:emote'",
  photo: "window 'glol:photo-saved'",
  szj: 'body[data-szj-indoor=1]',
  drink: "shop:buy itemType 'drink_item'",
  mifen: "window 'glol:noodle-eaten'",
  youcha: "money:change 'mission_errand:youcha_jinlongzhai' 入账",
  share_ebike: 'body[data-ride=bike][data-vehicle-ownership=shared]',
  trike: "money:change 'trike_rent'",
  stall: "window 'glol:stall-sale'",
  mixue_shift: "window 'glol:drink-served'",
  duty: 'body[data-duty=active]',
  car: 'body[data-ride=car]',
  job_noodle: "mission:done id 'noodle-*'",
  job_errand: "mission:done id 'errand-*'",
  job_taxi: "mission:done id 'taxi-*'",
  job_race: "mission:done id 'race-*'",
  outfit: "shop:buy itemType 'outfit_*'",
  snap: "localStorage 'glol.boutique.snap.runs' 增加 / money:change 'mission_errand:lishang_street_snap'",
  testride: 'testride:start',
  garage_peek: "shop:open 'shop_lequn_modgarage'",
  flag: "window 'glol:flag-raise'",
  screen: '走到广场大屏 70 m 内',
  xxg: 'body[data-xxg-indoor=1]',
  cards: "window 'glol:cards-round' code OK",
  hospital: 'body[data-hosp-indoor=1]',
  qixing: "window 'qixing:view'",
  boat: '载具为船',
  fish: "window 'fishing:catch' speciesId 非空（垃圾不算）",
  swim: "window 'walk:swim' phase surface",
  stamp: '景册印记数增加（集齐过的直接算）',
  bus: 'body[data-bus=seated]',
  drone: '无人机起飞',
  heli: 'body[data-helicopter] 起飞后各阶段',
  merryland: 'body[data-merryland-active=1]',
  ebike_buy: "shop:buy itemType 'ebike_model' / 骑上自己的电驴",
  mod: 'garage:mod',
  street_show: 'body[data-street-show=1]',
}

const SCREEN_AT = {x: -784.85, z: 271.77}
const SCREEN_NEAR = 70
const WALK_NEED = 30
const POLL = 0.25
const SNAP_KEY = 'glol.boutique.snap.runs'
const HELI_FLYING = new Set(['ascend', 'cruise', 'descend', 'stop', 'landed', 'exit'])
const JOB_PREFIX: readonly [string, string][] = [
  ['noodle-', 'job_noodle'],
  ['errand-', 'job_errand'],
  ['taxi-', 'job_taxi'],
  ['race-', 'job_race'],
]

const snapRuns = () => {
  try {
    const n = Number(localStorage.getItem(SNAP_KEY) ?? 0)
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

/** 从游戏事件直接能判的步骤 id；判不出返回 null。导出给单测。 */
export function stepFromEvent(e: GameEvent): string | null {
  switch (e.type) {
    case 'shop:buy':
      if (e.itemType === 'drink_item') return 'drink'
      if (e.itemType.startsWith('outfit_')) return 'outfit'
      if (e.itemType === 'ebike_model') return 'ebike_buy'
      return null
    case 'shop:open':
      return e.shopId === 'shop_lequn_modgarage' ? 'garage_peek' : null
    case 'testride:start':
      return 'testride'
    case 'garage:mod':
      return 'mod'
    case 'mission:done':
      return JOB_PREFIX.find(([p]) => e.id.startsWith(p))?.[1] ?? null
    case 'money:change':
      if (e.reason === 'trike_rent') return 'trike'
      if (e.delta > 0 && e.reason.startsWith('mission_errand:youcha_jinlongzhai')) return 'youcha'
      if (e.delta > 0 && e.reason.startsWith('mission_errand:lishang_street_snap')) return 'snap'
      return null
    default:
      return null
  }
}

/** body 标记类信号（每 0.25 s 看一次）。导出给单测。 */
export function stepsFromBody(ds: DOMStringMap): string[] {
  const out: string[] = []
  if (ds.szjIndoor === '1') out.push('szj')
  if (ds.xxgIndoor === '1') out.push('xxg')
  if (ds.hospIndoor === '1') out.push('hospital')
  if (ds.duty === 'active') out.push('duty')
  if (ds.ride === 'car') out.push('car')
  if (ds.ride === 'bike' && ds.vehicleOwnership === 'shared') out.push('share_ebike')
  if (ds.ride === 'bike' && ds.vehicleOwnership === 'personal') out.push('ebike_buy')
  if (ds.bus === 'seated') out.push('bus')
  if (ds.helicopter && HELI_FLYING.has(ds.helicopter)) out.push('heli')
  if (ds.merrylandActive === '1') out.push('merryland')
  if (ds.streetShow === '1') out.push('street_show')
  return out
}

export function createTourSignals(host: SignalHost, hit: (id: string) => void) {
  const offs: (() => void)[] = []
  const on = (type: string, fn: (e: Event) => void) => {
    window.addEventListener(type, fn)
    offs.push(() => window.removeEventListener(type, fn))
  }
  offs.push(
    onEvent(e => {
      const id = stepFromEvent(e)
      if (id) hit(id)
    }),
  )
  on('glol:emote', () => hit('emote'))
  on('glol:photo-saved', () => hit('photo'))
  on('glol:noodle-eaten', () => hit('mifen'))
  on('glol:stall-sale', () => hit('stall'))
  on('glol:drink-served', () => hit('mixue_shift'))
  on('glol:flag-raise', () => hit('flag'))
  on('qixing:view', () => hit('qixing'))
  // 台钓会钓上垃圾（speciesId 空、grade 'junk'），不算钓上鱼
  on('fishing:catch', e => {
    if ((e as CustomEvent<{speciesId?: string}>).detail?.speciesId) hit('fish')
  })
  on('glol:cards-round', e => {
    if ((e as CustomEvent<{code?: string}>).detail?.code === 'OK') hit('cards')
  })
  on('walk:swim', e => {
    if ((e as CustomEvent<{phase?: string}>).detail?.phase === 'surface') hit('swim')
  })

  let clock = 0,
    walked = 0
  let last: {x: number; z: number} | null = null
  const snap0 = snapRuns()
  const stamps0 = getState().spotsFound.length

  function tick(dt: number) {
    clock += dt
    if (clock < POLL) return
    clock = 0
    const pos = host.footPos()
    const vehicle = host.vehicle()
    if (pos && vehicle === 'foot') {
      if (last) {
        const d = Math.hypot(pos.x - last.x, pos.z - last.z)
        // 一次跳太远是传送 / 上下车，不算走路
        if (d < 6) walked += d
      }
      last = pos
      if (walked >= WALK_NEED) hit('walk')
    } else last = null
    if (pos && Math.hypot(pos.x - SCREEN_AT.x, pos.z - SCREEN_AT.z) < SCREEN_NEAR) hit('screen')
    if (vehicle === 'boat') hit('boat')
    if (host.mapOpen()) hit('map')
    if (host.droneFlying()) hit('drone')
    for (const id of stepsFromBody(document.body.dataset)) hit(id)
    if (snapRuns() > snap0) hit('snap')
    // 集齐过的每轮都报：走到这一步（或上次发奖没写上）时照样能记上
    const stamps = getState().spotsFound.length
    if (stamps > stamps0 || stamps >= spots.length) hit('stamp')
  }

  return {
    tick,
    dispose() {
      for (const off of offs.splice(0)) off()
    },
  }
}
