/**
 * 新手带玩的到场短片：哪一步放、拍哪儿、字幕写什么。播放器见 ./film.ts，分镜见 ./film-plan.ts。
 *
 * - 有地点的步骤（lib/newbie-tour.ts 的 `at`）：玩家第一次走到 FILM_NEAR 以内时放，拍这一处。
 * - `here`：没有固定地点的玩法（接单、无人机、开场），这一步亮起后玩家步行时就地放，拍玩家周围。
 * - 玩法自己已经有开场 CG 或分步教学的不在这张表里，免得连放两段：三轮车行（stall/rental/intro.ts）、出摊（开摊 CG）、
 *   田源米粉（表叔剧情）、解放桥执勤（交警简报）、牌局（开场运镜 + 教学）、笑满天（下车过场）、买电驴（提车运镜）。
 *   地图 / 表情 / 拍照是界面操作，也不放。
 * 字幕：标题是地名；两句说明，第一句讲这是什么，第二句讲怎么玩。每句 ≤ 18 字，不写口号。
 * 第二句提到按键的写电脑版（`{动作}` 换成当前绑定的键），并在 `touch` 给手机版（点哪个按钮），见 filmLines。
 */
import {fillKeys} from './coach-steps'

export interface FilmDef {
  title: string
  lines: readonly [string, string]
  /** 第二句的手机说法；第二句提到按键时必填 */
  touch?: string
  /** 拍摄中心与步骤导航点不同时给（例如景册印圈站位 vs 象鼻山本身） */
  at?: readonly [number, number]
  /** 没有固定地点：就地拍玩家周围 */
  here?: boolean
  /** 附近楼高（m），远景据此抬高；默认 18 */
  height?: number
}

/** 离地点多近开始放（m） */
export const FILM_NEAR = 40

export const STEP_FILMS: Readonly<Record<string, FilmDef>> = {
  walk: {
    title: '桂林第一天',
    lines: ['城里能玩的，跟着阿漓一处处走一遍', '先随便走走，熟悉一下脚下'],
    here: true,
  },
  szj: {title: '十字街地下街', lines: ['十字街底下还有一层街，吃的穿的都有', '找个楼梯口走下去，逛一圈'], height: 14},
  drink: {
    title: '蜜雪林城',
    lines: ['王城商业街这家，奶茶冰饮都有', '进门在柜台按 {interact} 点一杯'],
    touch: '进门在柜台点交互键，点一杯',
  },
  youcha: {
    title: '金龍寨油茶',
    lines: ['桂北人早上离不开的一碗油茶', '进店按 {interact}，学着捶一碗给客人'],
    touch: '进店点交互键，学着捶一碗给客人',
  },
  share_ebike: {
    title: '路边共享电驴',
    lines: ['满城都是，扫码就能骑', '走近按 {interact} 扫码，骑去下一站'],
    touch: '走近点交互键扫码，骑去下一站',
  },
  mixue_shift: {
    title: '蜜雪林城 · 后台',
    lines: ['蜜雪也招临时店员', '门口立牌按 {interact} 上班，照单做一杯'],
    touch: '门口立牌点交互键上班，照单做一杯',
  },
  job_noodle: {
    title: '接单',
    lines: ['城里随时有活：外卖、跑腿、专车', '按 L 打开菜单，接一单米粉外卖'],
    touch: '点左上「互动」，接一单米粉外卖',
    here: true,
  },
  job_errand: {
    title: '同城跑腿',
    lines: ['帮街坊取件送件，路线地图上标好', '按 L 接一单同城跑腿'],
    touch: '点左上「互动」，接一单同城跑腿',
    here: true,
  },
  car: {
    title: '路边租车',
    lines: ['路边停着的车都能租，八块', '走近车门按 {interact} 租下，开一段'],
    touch: '走近车门点交互键租下，开一段',
  },
  job_taxi: {
    title: '专车接单',
    lines: ['开车接客，按时送到给钱', '坐进车里，按 L 选专车接单'],
    touch: '坐进车里，点「互动」选专车接单',
    here: true,
  },
  job_race: {
    title: '街道竞速',
    lines: ['沿划好的路线跑到终点，越快越好', '开着车按 L 选街道竞速'],
    touch: '开着车点「互动」选街道竞速',
    here: true,
  },
  outfit: {title: '漓尚服饰', lines: ['买衣服的地方', '挑一件买下，自动换上'], height: 14},
  snap: {title: '漓尚服饰 · 街拍', lines: ['店里能拍一组街拍', '开一局街拍，跟着提示摆姿势'], height: 14},
  testride: {title: '漓行电驴行', lines: ['新车都摆在店里，能免费试驾', '选一辆，点「免费试驾」骑出去']},
  garage_peek: {title: '桂火改装', lines: ['电驴改装店，自己的车在这儿改', '先进店逛一圈，看看价钱']},
  flag: {
    title: '中心广场旗杆',
    lines: ['广场正中的旗杆', '走到旗杆下按 {interact}，升一次'],
    touch: '走到旗杆下点交互键，升一次',
    height: 24,
  },
  screen: {title: '中心广场大屏', lines: ['广场边的大屏', '走到屏前停一会儿'], height: 24},
  xxg: {title: '小香港', lines: ['广场底下的老地下商场', '找楼梯口下去，逛一圈'], height: 24},
  hospital: {title: '人民医院', lines: ['城中心的大医院', '走进门诊大厅认个门'], height: 36},
  qixing: {
    title: '七星公园',
    lines: ['花桥、骆驼山、七星岩都在园里', '走到景点牌前按 E 看介绍'],
    touch: '走到景点牌前，点提示看介绍',
    height: 30,
  },
  boat: {
    title: '解放桥码头',
    lines: ['漓江上的小船，自己划', '走近空船按 {interact}，划一段'],
    touch: '走近空船点交互键，划一段',
    height: 10,
  },
  fish: {
    title: '解放桥钓位',
    lines: ['江边亮圈就是钓位', '站进圈里按 5 拿鱼竿，抛竿等咬钩'],
    touch: '站进圈里点「物品」拿鱼竿',
    height: 10,
  },
  swim: {title: '榕湖', lines: ['城中湖，岸边几米就是深水', '直接走进水里，留意气条'], height: 10},
  stamp: {
    title: '象鼻山',
    lines: ['山像一头临江饮水的大象，城徽就是它', '站进印圈，景册盖上这一枚'],
    at: [-855, 1098],
    height: 40,
  },
  bus: {
    title: '十字街公交站',
    lines: ['公交跑遍全城，两块一趟', '站台等车，车来了按 {interact} 上车'],
    touch: '站台等车，车来了点交互键上车',
  },
  drone: {
    title: '无人机',
    lines: ['从天上看桂林', '按 L 放下机库，再按 6 起飞'],
    touch: '「互动」里放下机库，点遥控器起飞',
    here: true,
  },
  heli: {
    title: '中心广场停机坪',
    lines: ['直升机绕城一圈，第一次免费', '机门旁按 {interact} 登机'],
    touch: '机门旁点交互键登机',
    height: 24,
  },
  mod: {title: '桂火改装 · 改车', lines: ['自己的电驴，想怎么改就怎么改', '骑进店里，挑一件装上']},
  street_show: {title: '桂火改装 · 炸街', lines: ['改好的车，开出去让整条街听见', '店里点「出街炸街」，倒数后出发']},
}

/** 字幕两句，按端：第二句提到按键的，手机换 `touch`，电脑把 `{动作}` 换成当前绑定的键。 */
export function filmLines(def: FilmDef, touch: boolean): readonly [string, string] {
  return [def.lines[0], touch && def.touch ? def.touch : fillKeys(def.lines[1])]
}

/** 单测与文档：已有自带 CG / 教学而不放短片的步骤 */
export const FILM_EXEMPT: Readonly<Record<string, string>> = {
  map: '界面操作',
  emote: '界面操作',
  photo: '界面操作',
  mifen: '表叔剧情（mifen/story）',
  trike: '车行首访 CG（stall/rental/intro.ts）',
  stall: '开摊 CG + 第一单教学（stall/base/bench.ts）',
  duty: '交警简报剧情（traffic-duty/story）',
  cards: '开场运镜 + 分步教学（cards/tutorial.ts）',
  merryland: '下车过场 + 天际线镜头（merryland/park/transit.ts）',
  ebike_buy: '提车运镜（ui/assets-view/stage.ts）',
}

const KEY = 'glol.newbie.films.v1'

export function seenFilms(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

export function markFilmSeen(id: string) {
  const seen = seenFilms()
  if (seen.has(id)) return
  seen.add(id)
  try {
    localStorage.setItem(KEY, JSON.stringify([...seen]))
  } catch {
    /* 存不下就下次再放一遍 */
  }
}
