// 玩法引导（IDOK-221）：三件东西，一份数据。
//  · 侧边快捷键列表 .keys-card —— 电脑端右侧中部，随「步行 / 飞行 / 电驴 / 单车 / 汽车 / 船」切换，放当下常用的键；默认开，
//    右上 × 关闭、玩法指南底部开关重新打开（localStorage glol.keys.card）。触屏界面（input-mode.ts）和窄屏不显示。
//  · 玩法指南 .guide-sheet —— 全部玩法怎么用 + 全部按键 / 触屏操作。入口：快捷键列表底部、左上「?」、Esc 菜单「玩法与按键」、首页「玩法说明」。
//    IDOK-637：玩法是一张张小卡（刻线小像徽 + 一两行短句），按键表分组带小像、多列均衡，触屏每一行都有对应的小像。
//  · 新手引导 .coach —— 第一次进城时按真实 HUD 位置点亮 4–6 步（找不到的按钮自动跳过），只出现一次，可在指南里重看。
// 键名一律走 keymap 的 bindingLabel，玩家改键后这里跟着变。
import './guide.css'
import './thumb-glyphs.css'
import {bindingLabel, getDutyCardRows, getDutyGuideFeature, getDutyGuideKeyGroup, type Action} from '../input/keymap'
import {onPrefs} from './prefs'
import {getPlayMode} from '../game/play-mode'
import {isAdminUserFromDom} from '../walk/input-guard'
import {getKeyPHotkeyHint} from './hotkeys'
import {touchUi} from './input-mode'

type Ctx =
  | 'walk'
  | 'swim'
  | 'duty'
  | 'fly'
  | 'bike'
  | 'shared'
  | 'bicycle'
  | 'car'
  | 'boat'
  | 'bus'
  | 'carpool'
  | 'heli'
type Row = {keys: string[]; label: string; solo?: boolean; free?: boolean; id?: string}

const touch = touchUi
const solo = () => getPlayMode() === 'solo'
const k = (action: Action) => bindingLabel(action).split(' / ')[0]
const move = () => [k('forward'), k('left'), k('back'), k('right')]

const CTX_NAME: Record<Ctx, string> = {
  walk: '步行',
  swim: '游泳',
  duty: '执勤',
  fly: '飞行',
  bike: '骑电驴',
  shared: '骑共享电驴',
  bicycle: '骑单车',
  car: '开车',
  boat: '划船',
  bus: '坐公交',
  carpool: '搭车',
  heli: '坐直升机',
}

const ADMIN_P = (): Row[] =>
  isAdminUserFromDom()
    ? [
        {keys: ['P'], label: '报错 / 反馈（管理员）'},
        {keys: ['Shift', 'P'], label: '拍照'},
      ]
    : [{keys: ['P'], label: '拍照'}]

// 每个场景按「最常用」排序；侧边列表最多显示 CARD_ROWS 行。free = 只在可以飞的模式（游览 / 联机）里出现。
// 车上的键对照 ui/walk.ts（Q/E 挡、0/P 驻车、K 撑 / 点火、L 灯、Z/X/B 转向与双闪、U 定速、G 改装、H 喇叭 / 铃）
// 与 walk/interaction.ts（汽车 K 点火、0 P 挡、B 双闪）；共享电驴固定一挡、不能翘头、没有 P 挡和改装（walk/ride.ts）。
// 骑车 / 开车 / 划船固定第三人称（walk/view-mode.ts），所以车上不列视角键；公交、直升机有自己的车厢视角。
function rows(ctx: Ctx): Row[] {
  switch (ctx) {
    case 'walk':
      return [
        {keys: move(), label: '走路'},
        {keys: [k('run')], label: '跑'},
        {keys: [k('jump')], label: '跳'},
        {keys: [k('crouch')], label: '蹲'},
        {keys: [k('interact')], label: '上车 / 交互'},
        {keys: [k('emote')], label: '表情（长按）', id: 'emote'},
        {keys: ['L'], label: '互动菜单'},
        {keys: ['M'], label: '地图'},
        {keys: [k('view')], label: '第一 / 第三人称'},
        {keys: ['T'], label: '聊天（联机）'},
        {keys: ['Esc'], label: '菜单 / 设置'},
        {keys: ['1', '2'], label: '空手 / 相机'},
        ...ADMIN_P(),
      ]
    case 'swim':
      return [
        {keys: move(), label: '游动'},
        {keys: [k('run')], label: '自由泳冲刺'},
        {keys: [k('crouch'), 'Ctrl'], label: '下潜'},
        {keys: [k('jump')], label: '上浮 / 上岸'},
        {keys: [k('interact')], label: '靠岸上岸'},
      ]
    case 'duty':
      return getDutyCardRows()
    case 'fly':
      return [
        {keys: move(), label: '飞'},
        {keys: ['Q', 'E'], label: '降 / 升'},
        {keys: ['Shift'], label: '加速'},
        {keys: ['L'], label: '互动菜单（落地）'},
        {keys: ['M'], label: '地图传送'},
        {keys: ['J'], label: '景册'},
        ...ADMIN_P(),
        {keys: ['T'], label: '聊天（联机）'},
        {keys: ['Esc'], label: '菜单'},
      ]
    case 'bike':
      return [
        {keys: move(), label: '骑'},
        {keys: ['Q', 'E'], label: '降 / 升挡'},
        {keys: [k('jump')], label: '翘头 / 扶车'},
        {keys: [k('run')], label: '压弯'},
        {keys: ['0'], label: '驻车 P 挡'},
        {keys: ['K'], label: '边撑'},
        {keys: ['H'], label: '喇叭'},
        {keys: ['L'], label: '车灯'},
        {keys: ['Z', 'X'], label: '左 / 右转灯'},
        {keys: ['B'], label: '双闪'},
        {keys: ['U'], label: '定速'},
        {keys: ['G'], label: '改装'},
        {keys: ['1', '2', '3', '4'], label: '直接选挡'},
        {keys: [k('interact')], label: '下车'},
      ]
    case 'shared':
      return [
        {keys: move(), label: '骑（固定一挡）'},
        {keys: [k('jump')], label: '扶车'},
        {keys: [k('run')], label: '压弯'},
        {keys: ['K'], label: '边撑'},
        {keys: ['H'], label: '喇叭'},
        {keys: ['L'], label: '车灯'},
        {keys: ['Z', 'X'], label: '左 / 右转灯'},
        {keys: ['B'], label: '双闪'},
        {keys: ['U'], label: '定速'},
        {keys: ['C'], label: '视距'},
        {keys: [k('interact')], label: '下车还车'},
      ]
    case 'bicycle':
      return [
        {keys: move(), label: '骑'},
        {keys: ['Q', 'E'], label: '换挡'},
        {keys: [k('jump')], label: '翘头 / 扶车'},
        {keys: [k('run')], label: '压弯'},
        {keys: ['H'], label: '铃铛'},
        {keys: ['K'], label: '边撑'},
        {keys: ['1', '2', '3'], label: '直接选挡'},
        {keys: ['C'], label: '视距'},
        {keys: [k('interact')], label: '下车'},
      ]
    case 'car':
      return [
        {keys: move(), label: '驾驶'},
        {keys: [k('jump')], label: '手刹 / 漂移'},
        {keys: ['Q', 'E'], label: '切驾驶模式'},
        {keys: ['1', '2', '3'], label: '直接选模式'},
        {keys: ['K'], label: '点火 / 熄火'},
        {keys: ['H'], label: '喇叭'},
        {keys: ['L'], label: '车灯'},
        {keys: ['B'], label: '双闪'},
        {keys: ['0'], label: 'P 挡'},
        {keys: ['C'], label: '视距'},
        {keys: [k('interact')], label: '下车'},
      ]
    case 'boat':
      return [
        {keys: move(), label: '划船'},
        {keys: ['L'], label: '船灯'},
        {keys: ['C'], label: '视距'},
        {keys: [k('interact')], label: '靠岸下船'},
      ]
    case 'bus':
      return [
        {keys: ['A', 'D'], label: '换座位'},
        {keys: [k('view')], label: '车厢 / 车外视角'},
        {keys: [k('interact')], label: '按铃 / 到站下车'},
        {keys: ['M'], label: '地图'},
        {keys: ['Esc'], label: '菜单'},
      ]
    case 'carpool':
      return [
        {keys: ['1', '2', '3', '4'], label: '换座位'},
        {keys: [k('interact')], label: '下车'},
        {keys: ['T'], label: '聊天（联机）'},
        {keys: ['Esc'], label: '菜单'},
      ]
    case 'heli':
      return [
        {keys: [k('view')], label: '机舱 / 机外视角'},
        {keys: [k('interact')], label: '停稳后下机'},
        {keys: ['T'], label: '聊天（联机）'},
        {keys: ['Esc'], label: '菜单'},
      ]
  }
}

const visible = (row: Row) => (!row.solo || solo()) && (!row.free || !solo())

function current(): Ctx {
  const body = document.body.dataset
  if (body.helicopter) return 'heli'
  if (body.bus) return 'bus'
  if (body.carpool === 'passenger') return 'carpool'
  if (body.mode !== 'walk') return 'fly'
  if (document.body.hasAttribute('data-aboard')) {
    const ride = body.ride
    if (ride === 'bike') return body.rideType === 'shared' ? 'shared' : 'bike'
    if (ride === 'bicycle' || ride === 'car' || ride === 'boat') return ride
  }
  if (body.duty === 'active' || body.tdDutyActive === '1') return 'duty'
  if (body.swim === 'surface' || body.swim === 'diving' || body.swim === 'climbing') return 'swim'
  return 'walk'
}

const caps = (keys: string[]) => keys.map(key => `<kbd>${key}</kbd>`).join('')
// 指南里白键帽太多会花：四个单字的方向键并成一枚（WASD / ↑←↓→），数字选挡（1 2 3 4）仍保持独立键帽。按键卡不用它。
const sheetCaps = (keys: string[]) =>
  keys.length === 4 && keys.every(key => [...key].length === 1 && !/^\d$/.test(key))
    ? `<kbd>${keys.join('')}</kbd>`
    : caps(keys)

// ─── 侧边快捷键列表 ────────────────────────────────────────────────────────────────────────────────
// 电脑端右侧中部常驻一列「快捷键」，随步行 / 飞行 / 上车切换；右上 × 关掉，玩法指南底部的开关可以再打开。
// 只在 html[data-input-mode="desktop"] 下显示（guide.css / hud-zones.css），触屏界面按钮本身写着字，不需要键盘提示。
const CARD_KEY = 'glol.keys.card'
const CARD_ROWS = 14
let card: HTMLElement | undefined
let lastCtx: Ctx | undefined

/** 侧边快捷键列表是否开启（默认开）。 */
export function keysCardEnabled(): boolean {
  try {
    return localStorage.getItem(CARD_KEY) !== 'off'
  } catch {
    return true
  }
}

/** 打开 / 关闭侧边快捷键列表，记住选择；玩法指南里的开关和列表上的 × 都走这里。 */
export function setKeysCard(on: boolean, announce = false) {
  try {
    localStorage.setItem(CARD_KEY, on ? 'on' : 'off')
  } catch {}
  card?.toggleAttribute('hidden', !on)
  if (sheet) paintCardSwitch()
  if (announce && !on)
    window.dispatchEvent(
      new CustomEvent('walk:toast', {
        detail: {text: '已关闭快捷键列表，可在 Esc 菜单 →「玩法与按键」里重新打开', ms: 3600},
      }),
    )
}

function mountCard() {
  card = document.createElement('section')
  card.className = 'keys-card'
  card.setAttribute('aria-label', '快捷键')
  card.innerHTML = `<header class="keys-head"><span class="keys-title">快捷键</span><span class="keys-ctx"></span>
      <button type="button" class="keys-close" aria-label="关闭快捷键列表" title="关闭（可在玩法指南里重新打开）"></button></header>
    <ul class="keys-list"></ul>
    <button type="button" class="keys-more">全部按键与玩法</button>`
  card.querySelector<HTMLButtonElement>('.keys-close')!.onclick = () => setKeysCard(false, true)
  card.querySelector<HTMLButtonElement>('.keys-more')!.onclick = () => openGuide('keys')
  card.hidden = !keysCardEnabled()
  document.body.append(card)
}

function renderCard() {
  if (!card) return
  const ctx = current()
  card.querySelector('.keys-ctx')!.textContent = CTX_NAME[ctx]
  card.querySelector('.keys-list')!.innerHTML = rows(ctx)
    .filter(visible)
    .slice(0, CARD_ROWS)
    .map(
      row =>
        `<li${row.id ? ` data-id="${row.id}"` : ''}><span class="keys-caps">${caps(row.keys)}</span><span>${row.label}</span></li>`,
    )
    .join('')
  // 第一次上某种车：列表闪一下，告诉玩家「这辆车的键在这儿」。列表被关掉、或此刻没显示（触屏、窄屏、拍照等）时不打扰，
  // 也不记「已见过」，等它显示出来的那次再提示。
  const cardShown = !card.hidden && getComputedStyle(card).display !== 'none'
  if (lastCtx && ctx !== lastCtx && ctx !== 'walk' && ctx !== 'swim' && ctx !== 'fly' && ctx !== 'duty' && cardShown) {
    const seen = `glol.keys.seen.${ctx}`
    if (!localStorage.getItem(seen)) {
      localStorage.setItem(seen, '1')
      card.classList.remove('pulse')
      void card.offsetWidth
      card.classList.add('pulse')
      window.dispatchEvent(
        new CustomEvent('walk:toast', {detail: {text: `第一次${CTX_NAME[ctx]}：右侧是它的快捷键`, ms: 3200}}),
      )
    }
  }
  lastCtx = ctx
}

// ─── 玩法指南 ────────────────────────────────────────────────────────────────────────────────────
type Feature = {seal: string; title: string; pc: string; phone: string; only?: 'solo' | 'free'}
// 旧数据里每条玩法带一个印字（含 keymap 的「执」）；指南按印字换成刻线小像（guide.css 的 [data-feat]）
const FEAT_ICON: Record<string, string> = {
  行: 'walk',
  情: 'emote',
  骑: 'ride',
  活: 'job',
  衣: 'wardrobe',
  飞: 'fly',
  图: 'map',
  印: 'stamp',
  摄: 'photo',
  物: 'item',
  时: 'sky',
  执: 'duty',
  设: 'settings',
}
const featId = (feature: Feature) => FEAT_ICON[feature.seal] ?? 'walk'

// 执勤词条：标题沿用 keymap，正文收成一句（键名仍跟着改键走）
function dutyFeature(): Feature {
  const duty = getDutyGuideFeature()
  return {
    seal: duty.seal,
    title: duty.title,
    pc: `找桥头交警领装上岗：<kbd>${k('dutyWhistle')}</kbd> 吹哨减速，<kbd>${k('dutyFlag')}</kbd> 短按拦停、长按放行，<kbd>${k('dutyTicket')}</kbd> 开罚单并递交。`,
    phone: '找桥头交警领装上岗，用底部吹哨、挥旗、罚单三键拦停、开票、近身递交。',
  }
}

const FEATURES = (): Feature[] => [
  {
    seal: '行',
    title: '走路与视角',
    pc: `${sheetCaps(move())} 走，<kbd>${k('run')}</kbd> 跑；按住鼠标拖动转视角，滚轮拉远拉近，<kbd>${k('view')}</kbd> 切第一 / 第三人称。`,
    phone: '左下摇杆走，推到底是跑；右半屏滑动转视角，双指捏合拉远拉近。',
  },
  {
    seal: '情',
    title: '表情动作',
    pc: `长按 <kbd>${k('emote')}</kbd> 打开动作盘，移到动作上松手；短按重播上一个。`,
    phone: '点折扇键打开动作盘，再点一个动作；联机时别人也看得到。',
  },
  {
    seal: '骑',
    title: '骑车、开车、划船',
    pc: `走到车或船旁按 <kbd>${k('interact')}</kbd> 上下；买了个人电动车，按 <kbd>L</kbd> 打开互动菜单选「召唤」就能叫到身边。`,
    phone: '走到车旁点「上车」；附近没车，点右下电驴图标的寻车键，查看电动车位置和路线。',
  },
  {
    seal: '活',
    title: '接活赚钱',
    only: 'solo',
    pc: '按 <kbd>L</kbd> 打开互动菜单 →「接取任务」挑一单：送米粉、跑腿、拉客、夜赛，跟着路线走完就进账。',
    phone: '点左上「互动」→「接取任务」挑一单：送米粉、跑腿、拉客、夜赛，跟着路线走完就进账。',
  },
  {
    seal: '衣',
    title: '换装与买车',
    only: 'solo',
    pc: '按 <kbd>Esc</kbd> →「我的角色」→「我的资产」，或按 <kbd>L</kbd> 选「打开车库 / 更换衣服」；街边服装店、车行可买衣服、电驴与配件。',
    phone:
      '点左上「菜单」→「我的角色」→「我的资产」，或点「互动」选「打开车库 / 更换衣服」；街边服装店、车行可买衣服、电驴与配件。',
  },
  {
    seal: '飞',
    title: '飞上天',
    only: 'free',
    pc: '点「起飞」按钮，或按 <kbd>L</kbd> →「起飞 / 落地」；飞行时 <kbd>Q</kbd> <kbd>E</kbd> 降 / 升，Shift 加速。',
    phone: '点左上「互动」→「起飞 / 落地」：单指看四周，双指平移，三指上下滑升降。',
  },
  {
    seal: '图',
    title: '地图与传送',
    pc: `按 <kbd>M</kbd> 开大地图搜地名、看路线（游览模式点一处直接过去）；联机去远处按 <kbd>${k('taxi')}</kbd> 叫龟龟打车；卡住了按 <kbd>${k('unstuck')}</kbd> 或点左上「复位」。`,
    phone:
      '点右上小圆图开大地图搜地名、看路线（游览模式点一处直接过去）；联机去远处在「工具」里叫龟龟打车；卡住了点左上复位。',
  },
  {
    seal: '印',
    title: '景册集印章',
    pc: '名胜旁地上的朱红圆圈，走进去就盖一枚印；<kbd>J</kbd>（或 Esc 菜单「名胜景册」）看还差哪几处。',
    phone: '名胜旁地上的朱红圆圈，走进去就盖一枚印；右上「工具」→「景册」看还差哪几处。',
  },
  {
    seal: '摄',
    title: '拍照与相机',
    pc: isAdminUserFromDom()
      ? 'Shift+<kbd>P</kbd> 进拍照（管理员单按 P 是报错反馈）；<kbd>2</kbd> 拿出相机，<kbd>L</kbd> →「外形与装备」→「相机包」换一台，还能录像。'
      : '按 <kbd>P</kbd> 拍照，能换时辰、天气和滤镜；<kbd>2</kbd> 拿出相机，<kbd>L</kbd> →「外形与装备」→「相机包」换一台，还能录像。',
    phone: '右上「工具」→「拍照」能换时辰、天气和滤镜；「相机包」里换一台，还能录像。',
  },
  {
    seal: '物',
    title: '手中物品',
    pc: `数字键 <kbd>1</kbd>–<kbd>6</kbd> 或滚轮切手中物品（空手、相机、香烟、角色卡……），物品栏会在屏幕底部浮出；<kbd>${k('useItem')}</kbd> 使用。`,
    phone: '点底部「物品」切手中物品（空手、相机、香烟、角色卡……），点格子即可使用；再点一次收起。',
  },
  {
    seal: '时',
    title: '时辰与天气',
    only: 'free',
    pc: '按 <kbd>L</kbd> →「时辰与天气」切晨午昏夜、晴雾雨，也能开关时间流转。',
    phone: '点左上「互动」→「时辰与天气」切晨午昏夜、晴雾雨。',
  },
  dutyFeature(),
  {
    seal: '设',
    title: '设置与改键',
    pc: '按 <kbd>Esc</kbd> 打开菜单 →「设置」：改键、开关表情；电脑卡了在「画质」里选「流畅」或「极速」。这份指南在 Esc 菜单「玩法与按键」里随时能看。',
    phone: '点左上「菜单」→「设置」：开关表情、调手机键位；手机发烫在「画质」里选「流畅」或「极速」。',
  },
]

// 指南里的步行组去掉和「界面」组重复的地图 / 拍照，补上视距、物品、复位
const NOT_IN_WALK = new Set(['地图', '拍照', '报错 / 反馈（管理员）', '菜单 / 设置', '互动菜单'])
const KEY_GROUPS = (): {id: string; title: string; rows: Row[]}[] => [
  {
    id: 'walk',
    title: '步行',
    rows: rows('walk')
      .filter(row => !NOT_IN_WALK.has(row.label))
      .concat([
        {keys: ['C'], label: '视距'},
        {keys: ['3', '4', '5', '6'], label: '香烟 / 角色卡 / 鱼竿 / 无人机'},
        {keys: [k('useItem')], label: '使用手中物品'},
        {keys: [k('taxi')], label: '叫龟龟打车'},
        {keys: [k('unstuck')], label: '复位（卡住 / 落水）'},
      ]),
  },
  {id: 'fly', title: '飞行', rows: rows('fly')},
  {id: 'bike', title: '电驴（共享电驴固定一挡，不能翘头、驻车和改装）', rows: rows('bike')},
  {id: 'bicycle', title: '单车', rows: rows('bicycle')},
  {id: 'car', title: '汽车', rows: rows('car')},
  {id: 'boat', title: '船', rows: rows('boat')},
  {
    id: 'ride',
    title: '坐车（公交 / 搭车 / 直升机）',
    rows: [
      {keys: ['A', 'D'], label: '公交换座位'},
      {keys: ['1', '2', '3', '4'], label: '搭车换座位'},
      {keys: [k('view')], label: '车厢 / 车外视角'},
      {keys: [k('interact')], label: '按铃 / 下车'},
    ],
  },
  {
    id: 'fish',
    title: '钓鱼（岸边按 5 出竿）',
    rows: [
      {keys: ['空格'], label: '按住蓄力、松开抛竿；咬钩提竿，角力时按住收线'},
      {keys: ['B'], label: '打开 / 关闭渔利（买饵、卖鱼、图鉴）'},
    ],
  },
  {id: 'duty', ...getDutyGuideKeyGroup()},
  {
    id: 'ui',
    title: '界面',
    rows: [
      {keys: ['L'], label: '互动菜单（步行时；骑车开车时是车灯）'},
      {keys: ['M'], label: '地图'},
      {keys: ['J'], label: '景册'},
      ...(isAdminUserFromDom()
        ? [
            {keys: ['P'], label: '报错 / 反馈（管理员）'},
            {keys: ['Shift', 'P'], label: '拍照（拍照中按 P 退出）'},
          ]
        : [{keys: ['P'], label: '拍照'}]),
      {keys: ['T'], label: '聊天（联机）'},
      {keys: ['Tab'], label: '手机（街头界面）'},
      {keys: ['Esc'], label: '菜单：切换模式 / 我的角色 / 设置 / 玩法与按键'},
    ],
  },
]

// 触屏表：每一行一枚和屏幕上同款的刻线小像（guide.css 的 [data-touch]）
const TOUCH_ROWS: {ico: string; what: string; how: string}[] = [
  {ico: 'stick', what: '左下摇杆', how: '走路；推到底是跑'},
  {ico: 'swipe', what: '右半屏滑动', how: '转视角'},
  {ico: 'pinch', what: '双指捏合', how: '拉远拉近'},
  {ico: 'jump', what: '跳', how: '点一下跳起'},
  {ico: 'crouch', what: '蹲', how: '开关：再点一下站起'},
  {ico: 'view', what: '视距', how: '按住上下拖调远近；轻点切近 / 远'},
  {ico: 'hail', what: '寻车（右下电驴图标）', how: '查看附近电动车位置和路线'},
  {ico: 'board', what: '上车 / 下车', how: '车旁边出现，点一下'},
  {ico: 'emote', what: '表情', how: '打开动作盘'},
  {ico: 'map', what: '右上小地图', how: '点开大地图，搜地名、传送'},
  {ico: 'tools', what: '右上「工具」', how: '景册、拍照、打车、相机包、设置、键位布局'},
  {ico: 'tools', what: '左上「互动」', how: '寻车、复位、换装、接活大厅等常用功能'},
  {ico: 'tools', what: '左上「菜单」', how: '切换模式、我的角色、设置、玩法与按键'},
  {ico: 'vista', what: '菜单 → 设置 → 画质', how: '画质预设、渲染比例与远近'},
]

let sheet: HTMLDivElement | undefined
type Tab = 'play' | 'keys'
const TAB_ICO = '<i class="ui-ico" aria-hidden="true"></i>'

export function openGuide(tab: Tab = 'play') {
  if (!sheet) {
    sheet = document.createElement('div')
    sheet.className = 'about-mask guide-mask'
    sheet.hidden = true
    sheet.innerHTML = `<div class="about-panel guide-sheet" role="dialog" aria-modal="true" aria-labelledby="guide-sheet-title" tabindex="-1">
      <header><h2 id="guide-sheet-title">玩法指南</h2>
        <nav class="guide-tabs" role="tablist"><button type="button" role="tab" data-tab="play">${TAB_ICO}<span>玩法</span></button><button type="button" role="tab" data-tab="keys"></button></nav>
        <button type="button" class="about-close" aria-label="关闭">关闭</button></header>
      <div class="guide-body"></div>
      <div class="guide-foot"><button type="button" class="ui-btn guide-card-switch" role="switch"></button><button type="button" class="ui-btn guide-replay">重看新手引导</button><button type="button" class="ui-btn guide-film">重看入场动画</button></div>
    </div>`
    const close = () => {
      sheet!.hidden = true
    }
    sheet.querySelector('.about-close')!.addEventListener('click', close)
    sheet.addEventListener('click', event => {
      if (event.target === sheet) close()
    })
    addEventListener(
      'keydown',
      event => {
        if (event.code === 'Escape' && !sheet!.hidden) {
          event.stopImmediatePropagation()
          close()
        }
      },
      true,
    )
    sheet
      .querySelectorAll<HTMLButtonElement>('[data-tab]')
      .forEach(button => (button.onclick = () => renderSheet(button.dataset.tab as Tab)))
    sheet.querySelector<HTMLButtonElement>('.guide-replay')!.onclick = () => {
      close()
      void startTour(true)
    }
    sheet.querySelector<HTMLButtonElement>('.guide-card-switch')!.onclick = () => setKeysCard(!keysCardEnabled())
    const film = sheet.querySelector<HTMLButtonElement>('.guide-film')
    if (film)
      film.onclick = () => {
        close()
        void import('../intro').then(m => m.playIntro({replay: true}))
      }
    document.body.append(sheet)
  }
  // 首页（还没进城）打开时没有 HUD 可以点亮，不给「重看新手引导」。
  sheet.querySelector<HTMLElement>('.guide-foot')!.hidden =
    document.body.hasAttribute('data-home') || !document.body.dataset.mode
  paintCardSwitch()
  renderSheet(tab)
  sheet.hidden = false
  // 焦点落在对话框本身（不点亮 × 的焦点环）；Tab 从标签页开始
  sheet.querySelector<HTMLElement>('.guide-sheet')?.focus?.({preventScroll: true})
}

// 「侧边快捷键」开关只给电脑端：触屏界面不显示那张列表。
function paintCardSwitch() {
  const button = sheet?.querySelector<HTMLButtonElement>('.guide-card-switch')
  if (!button) return
  const on = keysCardEnabled()
  button.hidden = touch()
  button.setAttribute('aria-checked', String(on))
  button.textContent = on ? '侧边快捷键：开' : '侧边快捷键：关'
}

function renderSheet(tab: Tab) {
  const phone = touch()
  const keysTab = sheet!.querySelector<HTMLElement>('[data-tab=keys]')!
  keysTab.dataset.kind = phone ? 'touch' : 'keys'
  keysTab.innerHTML = `${TAB_ICO}<span>${phone ? '触屏操作' : '全部按键'}</span>`
  paintCardSwitch()
  sheet!
    .querySelectorAll<HTMLButtonElement>('[data-tab]')
    .forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === tab)))
  const body = sheet!.querySelector<HTMLElement>('.guide-body')!
  const mode = document.body.dataset.mode ? (solo() ? 'solo' : 'free') : undefined
  if (tab === 'play') {
    body.innerHTML = `<ul class="guide-features">${FEATURES()
      .filter(f => !f.only || !mode || f.only === mode)
      .map(
        f =>
          `<li${f.seal === '执' ? ' data-duty-feature="1"' : ''}><span class="guide-feat-ico" data-feat="${featId(f)}" aria-hidden="true"><i class="ui-ico"></i></span><div><b>${f.title}</b><p>${phone ? f.phone : f.pc}</p></div></li>`,
      )
      .join('')}</ul>`
  } else if (phone) {
    body.innerHTML = `<dl class="guide-touch">${TOUCH_ROWS.map(row => `<div class="guide-touch-row" data-touch="${row.ico}"><dt><i class="ui-ico" aria-hidden="true"></i><span>${row.what}</span></dt><dd>${row.how}</dd></div>`).join('')}</dl>
      <p class="guide-note">接了蓝牙键盘也能用键盘玩，按键和电脑一样。</p>`
  } else {
    const adminHint = getKeyPHotkeyHint(isAdminUserFromDom())
    body.innerHTML = `<div class="guide-keygrid">${KEY_GROUPS()
      .map(
        group =>
          `<section class="guide-kgroup" data-group="${group.id}"${group.id === 'duty' ? ' data-duty-keys-group="1"' : ''}><h3>${group.title}</h3><ul>${group.rows
            .filter(row => !mode || visible(row))
            .map(row => `<li><span class="keys-caps">${sheetCaps(row.keys)}</span><span>${row.label}</span></li>`)
            .join('')}</ul></section>`,
      )
      .join('')}</div>
      <p class="guide-note">改过的键这里会跟着变；在「设置」里可以改键。</p>${adminHint.conflictNote ? `<p class="guide-note">${adminHint.conflictNote}</p>` : ''}`
  }
  body.scrollTop = 0
}

// ─── 新手引导 ────────────────────────────────────────────────────────────────────────────────────
const TOUR_KEY = 'glol.tour.v1'
type Step = {target: () => Element | null; title: string; pc: string; phone?: string}

const shown = (el: Element | null) => {
  if (!el) return null
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden' ? el : null
}
const q = (selector: string) => () => shown(document.querySelector(selector))

function steps(): Step[] {
  const list: Step[] = [
    {
      target: () =>
        touch() ? shown(document.querySelector('.walk-ui .joystick')) : shown(document.querySelector('.keys-card')),
      title: document.body.dataset.mode === 'walk' ? '先走两步' : '先飞一圈',
      pc:
        document.body.dataset.mode === 'walk'
          ? `${caps(move())} 走路，<kbd>${k('run')}</kbd> 跑，按住鼠标拖动转视角。常用按键都在右侧这张列表上，上车后会自动换成车的按键；不需要了点 × 关掉。`
          : `${caps(move())} 飞，<kbd>Q</kbd> / <kbd>E</kbd> 降 / 升，按住鼠标拖动转方向。常用按键都在右侧这张列表上。`,
      phone: '左下摇杆走路，推到底就是跑；右半边屏幕滑动转视角。',
    },
    {
      target: q('.hud-me .btn-interact-menu'),
      title: '互动菜单',
      pc: '按 <kbd>L</kbd> 或点这里：接取任务、召唤电动车、打开车库、更换衣服、复位都在里面，<kbd>↑</kbd><kbd>↓</kbd> 选、<kbd>Enter</kbd> 确认。',
      phone: '点这里打开互动菜单：接取任务、召唤电动车、打开车库、更换衣服、复位都在里面。',
    },
    {
      target: q('.hud-me .btn-menu'),
      title: '菜单',
      pc: '按 <kbd>Esc</kbd> 或点这里：切换模式、改角色、调设置，这份玩法指南也在里面（「玩法与按键」）。',
      phone: '点这里：切换模式、改角色、调设置，这份玩法指南也在里面（「玩法与按键」）。',
    },
    {
      target: () => (touch() ? shown(document.querySelector('.walk-ui .btn-hail')) : null),
      title: '骑上电驴',
      pc: '',
      phone: '走到路边的车旁边点「上车」；附近没车就点这里，查看电动车位置与路线。',
    },
    {
      target: () =>
        touch()
          ? shown(document.querySelector('.emote-toggle'))
          : (shown(document.querySelector('.keys-card:not(.folded) [data-id=emote]')) ??
            shown(document.querySelector('.keys-card'))),
      title: '做个表情',
      pc: `<b>长按</b> <kbd>${k('emote')}</kbd> 打开动作盘：点赞、奶蛙笑……移到想做的动作上松手。联机时别人也能看到。`,
      phone: '点这里打开动作盘：点赞、奶蛙笑……联机时别人也能看到。',
    },
    {
      target: q('.minimap'),
      title: '地图',
      pc: solo()
        ? `搜地名、看路线；去远处按 <kbd>${k('taxi')}</kbd> 叫龟龟打车。快捷键 <kbd>M</kbd>。`
        : '搜地名，或者点地图上任意一处，直接飞过去。快捷键 <kbd>M</kbd>。',
      phone: solo() ? '搜地名、看路线；去远处在「工具」里叫龟龟打车。' : '搜地名，或者点地图上任意一处，直接飞过去。',
    },
    {
      target: q('.dock-more'),
      title: '工具',
      pc: `景册、拍照、相机、无人机、设置都收在这里。名胜附近地上有朱红色圆圈，走进去盖一枚印，攒进景册（<kbd>J</kbd>）；拍照 <kbd>P</kbd>。`,
      phone: '景册、拍照、打车、相机包、无人机、设置都收在这里。名胜附近地上有朱红色圆圈，走进去盖一枚印，攒进景册。',
    },
    {
      target: q('.btn-mode'),
      title: '飞上天',
      pc: '点这里（或 <kbd>L</kbd> 互动菜单里的「起飞 / 落地」）起飞，像无人机一样看山水；再点一次落地步行。',
      phone: '点这里起飞，像无人机一样看山水；再点一次落地步行。',
    },
    {
      target: q('.btn-guide'),
      title: '忘了怎么玩？',
      pc: '随时点这里，或在 Esc 菜单里点「玩法与按键」，看全部玩法和按键；侧边快捷键列表的开关和新手引导也在里面。',
      phone: '随时点这里看全部玩法和触屏操作，新手引导也能在里面重看。',
    },
  ]
  return list.filter(step => (touch() ? (step.phone ?? step.pc) : step.pc) !== '')
}

let touring = false
export async function startTour(force = false) {
  if (touring || (!force && localStorage.getItem(TOUR_KEY))) return
  touring = true
  localStorage.setItem(TOUR_KEY, String(Date.now()))
  // 目标按好多是懒加载的：每一步现查，找不到就跳过；计数只算此刻能点亮的步。
  const list = steps()
  if (!list.some(step => step.target())) {
    touring = false
    return
  }
  const root = document.createElement('div')
  root.className = 'coach'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', '新手引导')
  root.innerHTML = `<div class="coach-hole"></div>
    <div class="coach-card" role="document"><span class="coach-count"></span><h3></h3><p></p>
      <div class="coach-actions"><button type="button" class="ui-btn ui-btn--ghost coach-skip">跳过</button><button type="button" class="ui-btn ui-btn--seal coach-next"></button></div></div>`
  document.body.append(root)
  // IDOK-1134: the tour is a modal that highlights HUD buttons; release the mouse lock so they can be clicked.
  document.exitPointerLock?.()
  const hole = root.querySelector<HTMLElement>('.coach-hole')!,
    box = root.querySelector<HTMLElement>('.coach-card')!
  const next = root.querySelector<HTMLButtonElement>('.coach-next')!
  let index = 0
  const finish = () => {
    root.classList.remove('in')
    removeEventListener('keydown', onKey, true)
    removeEventListener('resize', place)
    setTimeout(() => root.remove(), 220)
    touring = false
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.code === 'Escape') finish()
    else if (event.code === 'Enter' || event.code === 'Space' || event.code === 'ArrowRight') go(index + 1)
    else if (event.code === 'ArrowLeft') go(index - 1)
    else return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  function place() {
    const el = list[index].target()
    if (!el) return
    const r = el.getBoundingClientRect(),
      pad = 8
    Object.assign(hole.style, {
      left: `${r.left - pad}px`,
      top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`,
      height: `${r.height + pad * 2}px`,
      borderRadius: r.width < 140 && Math.abs(r.width - r.height) < 24 ? '50%' : '18px',
    })
    // 卡片放在目标旁边空间最大的一侧，再夹进屏幕。
    const W = innerWidth,
      H = innerHeight,
      cw = Math.min(300, W - 24),
      ch = box.offsetHeight || 160,
      gap = 18
    const space = {right: W - r.right, left: r.left, below: H - r.bottom, above: r.top}
    let x: number, y: number
    if (space.right >= cw + gap * 2 || space.left >= cw + gap * 2) {
      x = space.right >= space.left ? r.right + gap + pad : r.left - cw - gap - pad
      y = r.top + r.height / 2 - ch / 2
    } else {
      x = r.left + r.width / 2 - cw / 2
      y = space.below >= space.above ? r.bottom + gap + pad : r.top - ch - gap - pad
    }
    box.style.width = `${cw}px`
    box.style.left = `${Math.max(12, Math.min(W - cw - 12, x))}px`
    box.style.top = `${Math.max(12, Math.min(H - ch - 12, y))}px`
  }
  function go(to: number) {
    const dir = to < index ? -1 : 1
    while (to >= 0 && to < list.length && !list[to].target()) to += dir
    if (to < 0) return
    if (to >= list.length) return finish()
    index = to
    const step = list[index]
    const live = list.filter((item, i) => i === index || item.target())
    box.querySelector('.coach-count')!.textContent = `${live.indexOf(step) + 1} / ${live.length}`
    box.querySelector('h3')!.textContent = step.title
    box.querySelector('p')!.innerHTML = touch() ? (step.phone ?? step.pc) : step.pc
    next.textContent = live.indexOf(step) === live.length - 1 ? '开始逛' : '下一步'
    box.classList.remove('swap')
    void box.offsetWidth
    box.classList.add('swap')
    place()
    requestAnimationFrame(place)
  }
  next.onclick = () => go(index + 1)
  root.querySelector<HTMLButtonElement>('.coach-skip')!.onclick = finish
  addEventListener('keydown', onKey, true)
  addEventListener('resize', place)
  go(0)
  requestAnimationFrame(() => root.classList.add('in'))
  next.focus({preventScroll: true})
}

// ─── 挂载 ────────────────────────────────────────────────────────────────────────────────────────
/** 进城后调用一次：侧边快捷键列表、左上「?」、首次进城的新手引导。 */
export function mountGuide(opts: {autoTour: boolean}) {
  mountCard()
  const help = document.createElement('button')
  help.type = 'button'
  help.className = 'btn-guide'
  help.textContent = '?'
  help.setAttribute('aria-label', '玩法指南')
  help.title = '玩法指南'
  help.onclick = () => openGuide()
  const me = document.querySelector('.hud-me')
  if (me) me.append(help)
  else document.body.append(help)
  registerPageUI(help, Boolean(me))

  renderCard()
  new MutationObserver(renderCard).observe(document.body, {
    attributes: true,
    attributeFilter: [
      'data-mode',
      'data-aboard',
      'data-ride',
      'data-ride-type',
      'data-duty',
      'data-td-duty-active',
      'data-user-role',
      'data-swim',
      'data-helicopter',
      'data-bus',
      'data-carpool',
    ],
  })
  onPrefs(renderCard)

  if (!opts.autoTour || localStorage.getItem(TOUR_KEY)) return
  // 等加载卡、传送遮罩、首页都退场，画面稳定 1.2 s 后再开始。
  // 右侧小地图和按钮（景册 / 拍照）是懒加载的，等它们挂上再开始，最多等 20 s。
  let calm = 0
  const since = performance.now()
  const timer = setInterval(() => {
    const busy =
      document.querySelector('#boot,.ld-veil,.intro,.about-mask:not([hidden]),dialog[open]') ||
      document.body.hasAttribute('data-home') ||
      !document.body.dataset.mode ||
      (!document.querySelector('.minimap') && performance.now() - since < 20000)
    calm = busy ? 0 : calm + 1
    if (calm >= 3) {
      clearInterval(timer)
      void startTour()
    }
  }, 400)
}
import {registerPageUI} from '../capture-page'
