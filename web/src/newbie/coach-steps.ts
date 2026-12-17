/**
 * 新手带玩的双端操作指引表：每个要动手的步骤，电脑给键帽、手机圈出真实按钮。
 *
 * - `sub`：任务卡第二行按端换的说法（电脑说按键，手机说点哪个按钮）；没写就用 lib/newbie-tour.ts 的 hint。
 *   `{动作名}` 换成该动作当前绑定的键（改过键跟着变），`{wasd}` 是前左后右四个键连写。
 * - `desk` / `touch`：一步里的几个阶段，从上往下取第一个成立的（when 在场、near 够近、ring 看得见）；
 *   都不成立就只显示任务卡，一般是还在跟着导航走。
 * 渲染与提醒在 ./coach.ts，文档：docs/newbie-tour.md「操作指引」。
 */
import {ACTIONS, binding, keyLabel, type Action} from '../input/keymap'

/** 键帽：'wasd' 画成倒 T；keymap 动作跟着改键走；`code:` 是写死的键（M / P / L / E / 5 / 6） */
export type KeyRef = 'wasd' | Action | `code:${string}`
export interface Cap {
  keys: KeyRef
  label: string
}
export interface CoachStage {
  /** 前提：这个选择器在文档里（用 :not([hidden]) 表示开着） */
  when?: string
  /** 离这一步的地点多近才算（m），步骤没有地点时不看 */
  near?: number
  /** 圈出的真实控件（逗号分开的候选，取第一个看得见的） */
  ring?: string
  /** 圈的控件里必须有这段字（L 菜单的某一项） */
  has?: string
  /** 圈旁边的小气泡 */
  say?: string
  /** 电脑：任务卡下面浮出的键帽 */
  caps?: Cap[]
}
export interface StepCoach {
  sub?: {desk: string; touch: string}
  desk: CoachStage[]
  touch: CoachStage[]
}

/** 倒 T 的四个键：动作 + 在倒 T 里的位置 */
export const WASD: readonly [Action, 'w' | 'a' | 's' | 'd'][] = [
  ['forward', 'w'],
  ['left', 'a'],
  ['back', 's'],
  ['right', 'd'],
]
const KNOWN = new Set<string>(ACTIONS.map(a => a.id))
export const keyOf = (a: Action) => keyLabel(binding(a)[0] ?? '')

/** 文案里的 `{动作}` 换成当前绑定的键，`{wasd}` 是前左后右四个键连写；不认识的原样留着。 */
export function fillKeys(text: string): string {
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    if (name === 'wasd') return WASD.map(([a]) => keyOf(a)).join('')
    return KNOWN.has(name) ? keyOf(name as Action) : all
  })
}

/** 任务卡第二行某一端的说法；这一步没写就返回 undefined。 */
export function coachText(id: string, touch: boolean): string | undefined {
  const sub = STEP_COACH[id]?.sub
  return sub ? fillKeys(touch ? sub.touch : sub.desk) : undefined
}

const MENU = '.im-menu:not([hidden])'
const MENU_ITEM = `${MENU} .im-item`
const ACT = '.vehicle-action'
/** 走到这么近才亮交互键的圈（m）：店门、站台、旗杆这类固定地点 */
const NEAR = 30

const L_KEY: Cap = {keys: 'code:KeyL', label: '互动菜单'}
const menuPick = (label: string): CoachStage => ({when: MENU, ring: MENU_ITEM, has: label, say: `选「${label}」`})
const openMenuTouch: CoachStage = {ring: '.btn-interact-menu', say: '点「互动」'}

/** 走近按 F（手机点交互键）的一步。ring 可收窄到某一类交互（上车 / 上船 / 找交警），near 只对有地点的步骤生效。 */
function press(what: string, opt: {ring?: string; near?: number} = {}): Pick<StepCoach, 'desk' | 'touch'> {
  const ring = opt.ring ?? ACT
  const cap: Cap = {keys: 'interact', label: what}
  return {
    desk: [{ring, near: opt.near, caps: [cap]}, ...(opt.near ? [{near: Math.min(opt.near, 15), caps: [cap]}] : [])],
    touch: [{ring, near: opt.near, say: `点这里${what}`}],
  }
}

/** L 菜单 → 接取任务 → 选某一类单。 */
function job(kind: string, extra = ''): StepCoach {
  return {
    sub: {desk: `按 L → 接取任务，选${kind}${extra}`, touch: `点左上「互动」→ 接取任务，选${kind}${extra}`},
    desk: [menuPick('接取任务'), {caps: [L_KEY]}],
    touch: [menuPick('接取任务'), openMenuTouch],
  }
}

export const STEP_COACH: Readonly<Record<string, StepCoach>> = {
  walk: {
    sub: {desk: '{wasd} 走 30 米，按住 {run} 跑', touch: '按住左下摇杆推着走 30 米，推到底是跑'},
    desk: [
      {
        caps: [
          {keys: 'wasd', label: '走路'},
          {keys: 'run', label: '按住跑'},
        ],
      },
    ],
    touch: [{ring: '.joystick', say: '按住往前推'}],
  },
  map: {
    sub: {desk: '按 M 打开全城地图，能玩的地方都标着', touch: '点小地图打开全城地图，能玩的地方都标着'},
    desk: [
      {ring: '.minimap', caps: [{keys: 'code:KeyM', label: '全城地图'}]},
      {caps: [{keys: 'code:KeyM', label: '全城地图'}]},
    ],
    touch: [{ring: '.minimap', say: '点小地图'}],
  },
  emote: {
    sub: {desk: '按一下 {emote} 做表情，按住 {emote} 挑别的', touch: '点扇子样的「表情」键，挑一个动作'},
    desk: [
      {when: '.emote-overlay:not([hidden])', ring: '.emote-disc', say: '鼠标划向一个动作，松开 {emote}'},
      {caps: [{keys: 'emote', label: '点按做表情 · 按住挑'}]},
    ],
    touch: [
      {when: '.emote-overlay:not([hidden])', ring: '.emote-disc', say: '点一个动作'},
      {ring: '.emote-toggle', say: '点这里做表情'},
    ],
  },
  photo: {
    sub: {desk: '按 P 进拍照，调好角度点快门', touch: '点左上「互动」→ 进入拍照模式，再点快门'},
    desk: [
      {when: 'body[data-photo="on"]', ring: '.photo-shutter', say: '调好角度，点快门'},
      menuPick('进入拍照模式'),
      {caps: [{keys: 'code:KeyP', label: '进拍照'}]},
    ],
    touch: [
      {when: 'body[data-photo="on"]', ring: '.photo-shutter', say: '点快门'},
      menuPick('进入拍照模式'),
      openMenuTouch,
    ],
  },
  drink: {
    sub: {desk: '王城商业街店里按 {interact} 点单', touch: '王城商业街店里点交互键点单'},
    ...press('点单', {near: NEAR}),
  },
  mifen: {
    sub: {desk: '找表叔按 E 聊聊，再到工位按 E 煮粉', touch: '找表叔聊聊，再到工位点屏幕上的按钮煮粉'},
    desk: [{ring: '.mifen-prompt', caps: [{keys: 'code:KeyE', label: '聊天 / 煮粉'}]}],
    touch: [{ring: '.mifen-prompt', say: '点这里'}],
  },
  youcha: {
    sub: {desk: '进店按 {interact}，给客人捶一碗，收到钱就算', touch: '进店点交互键，给客人捶一碗，收到钱就算'},
    ...press('进店', {near: NEAR}),
  },
  share_ebike: {
    sub: {desk: '路边的共享电驴走近按 {interact} 扫码，骑一段', touch: '走近路边的共享电驴，点交互键扫码，骑一段'},
    // 只圈能骑的共享车；坏车也标 shared，但动作是 damaged_vehicle（「已损坏 · 无法骑行」）
    ...press('扫码骑车', {ring: `${ACT}[data-interact-action="mount_vehicle"][data-ebike-tier="shared"]`}),
  },
  trike: press('租车', {near: NEAR}),
  stall: {
    sub: {desk: '停稳后在后斗旁按 {interact} 出摊，做好一单', touch: '停稳后在后斗旁点交互键出摊，做好一单'},
    ...press('出摊'),
  },
  mixue_shift: {
    sub: {desk: '门口立牌按 {interact} 上班，做出一杯', touch: '门口立牌点交互键上班，做出一杯'},
    ...press('上班', {near: NEAR}),
  },
  duty: {
    sub: {desk: '走近交警按 {interact}，听完简报上岗', touch: '走近交警点交互键，听完简报上岗'},
    ...press('上岗', {ring: `${ACT}[data-interact-action="talk_officer"]`}),
  },
  job_noodle: job('米粉外卖'),
  job_errand: job('同城跑腿'),
  car: {
    sub: {desk: '路边停着的车走近按 {interact}，租金 ¥8', touch: '走近路边停着的车，点交互键上车，租金 ¥8'},
    ...press('上车', {ring: `${ACT}[data-interact-action="mount_vehicle"]:not([data-ebike-tier])`}),
  },
  job_taxi: job('专车接单', '（要开车）'),
  job_race: job('街道竞速', '（要开车）'),
  outfit: press('进店', {near: NEAR}),
  snap: press('进店', {near: NEAR}),
  testride: press('进店', {near: NEAR}),
  garage_peek: press('进店', {near: NEAR}),
  flag: {
    sub: {desk: '走到旗杆下按 {interact}', touch: '走到旗杆下点交互键'},
    ...press('升旗', {near: NEAR}),
  },
  cards: {
    sub: {desk: '找家棋牌室，门口按 {interact} 进去打一局', touch: '找家棋牌室，门口点交互键进去打一局'},
    ...press('进棋牌室'),
  },
  qixing: {
    sub: {desk: '走到景点牌前按 E', touch: '走到景点牌前，点屏幕上的景点按钮'},
    desk: [{ring: '.qx-prompt', caps: [{keys: 'code:KeyE', label: '看景点'}]}],
    touch: [{ring: '.qx-prompt', say: '点这里看景点'}],
  },
  boat: {
    sub: {desk: '码头的空船走近按 {interact}', touch: '走近码头的空船，点交互键上船'},
    ...press('上船', {ring: `${ACT}[data-interact-action="board_boat"]`}),
  },
  fish: {
    sub: {desk: '岸边亮圈里按 5 拿出鱼竿，照提示出竿', touch: '岸边亮圈里点「物品」→ 鱼竿，照提示出竿'},
    desk: [
      {when: '.fishing-ui:not([hidden])', ring: '.fx-main', say: '照按钮上的字做：蓄力、提竿、收线'},
      {when: '.hotbar-rod:not([hidden])', caps: [{keys: 'code:Digit5', label: '拿出鱼竿'}]},
    ],
    touch: [
      {when: '.fishing-ui:not([hidden])', ring: '.fx-main', say: '照按钮上的字做：蓄力、提竿、收线'},
      {ring: '.hotbar-rod', say: '点鱼竿'},
      {when: '.hotbar-rod:not([hidden])', ring: '.hotbar-touch-pill', say: '点「物品」拿鱼竿'},
    ],
  },
  bus: {
    sub: {desk: '站台等车，车来按 {interact} 上车，¥2', touch: '站台等车，车来点交互键上车，¥2'},
    ...press('上车', {near: NEAR}),
  },
  drone: {
    sub: {
      desk: '按 L → 外形与装备 → 无人机机库，放下后按 6 遥控起飞',
      touch: '点「互动」→ 外形与装备 → 无人机机库，放下后点「物品」里的遥控器',
    },
    desk: [
      {when: '.hotbar-drone:not([hidden])', caps: [{keys: 'code:Digit6', label: '遥控起飞'}]},
      menuPick('无人机机库'),
      menuPick('外形与装备'),
      {caps: [L_KEY]},
    ],
    touch: [
      {ring: '.hotbar-drone', say: '点遥控器起飞'},
      {when: '.hotbar-drone:not([hidden])', ring: '.hotbar-touch-pill', say: '点「物品」'},
      menuPick('无人机机库'),
      menuPick('外形与装备'),
      openMenuTouch,
    ],
  },
  heli: {
    sub: {
      desk: '中心广场停机坪，机门旁按 {interact}，首次免费',
      touch: '中心广场停机坪，机门旁点屏幕上的按钮，首次免费',
    },
    ...press('登机', {ring: `.heli-prompt, ${ACT}`, near: NEAR}),
  },
  merryland: press('上车', {near: 40}),
  ebike_buy: press('进店', {near: NEAR}),
  mod: press('进店', {near: NEAR}),
  street_show: press('进店', {near: NEAR}),
}
