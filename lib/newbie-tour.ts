/**
 * 新手带玩「桂林第一天」的步骤表（前后端共用，纯数据）。
 *
 * 客户端（web/src/newbie/）按这张表排任务链、写手机消息、发奖励；服务端（lib/economy.ts `judgeTx`）按这张表核对
 * `newbie_tour:<步骤 id>` / `newbie_tour:chapter.<章 id>` 的金额，不在表里的 id 一律拒收，每个 id 每个账号只入账一次。
 * 改金额只改这里，两端同步生效。文档：docs/newbie-tour.md。
 */

export interface TourStepDef {
  id: string
  /** 任务卡标题：动词开头，≤ 12 字 */
  title: string
  /** 任务卡第二行：怎么做 */
  hint: string
  /** 这一步亮起时向导发来的手机消息 */
  msg: string
  reward: number
  /** 导航目标（世界坐标 x, z）与地名；没有固定地点的步骤不给 */
  at?: readonly [number, number]
  place?: string
}

export interface TourChapterDef {
  id: string
  label: string
  /** 集齐这一章所有步骤的奖励，0 表示没有 */
  bonus: number
  steps: readonly TourStepDef[]
}

export const TOUR_CHAPTERS: readonly TourChapterDef[] = [
  {
    id: 'street',
    label: '落脚十字街',
    bonus: 80,
    steps: [
      {
        id: 'walk',
        title: '在十字街走走',
        hint: '随便走 30 米，熟悉一下脚下',
        msg: '到了吧？我是阿漓，这几天带你认认桂林。先在十字街走两步，别急着赶路。',
        reward: 20,
      },
      {
        id: 'map',
        title: '打开全城地图',
        hint: '看看桂林有多大，地图上标着能玩的地方',
        msg: '地图上那些小图标都是能去玩的地方，先打开看一眼，心里有个数。',
        reward: 20,
      },
      {
        id: 'emote',
        title: '跟街坊打个招呼',
        hint: '做一个表情动作',
        msg: '桂林人见面爱打招呼，你也做个动作试试，挥挥手就行。',
        reward: 20,
      },
      {
        id: 'photo',
        title: '拍一张照片',
        hint: '打开相机，按快门',
        msg: '来都来了，拍一张。十字街的骑楼晚上更好看，白天也行。',
        reward: 30,
      },
      {
        id: 'szj',
        title: '下十字街地下街',
        hint: '找个楼梯口走下去',
        msg: '十字街底下还有一层商场，夏天凉快。路口四个角都有楼梯，下去转一圈。',
        reward: 40,
        at: [-902, -208],
        place: '十字街地下街入口',
      },
      {
        id: 'share_ebike',
        title: '扫一辆共享电驴',
        hint: '路边的共享电驴按 F 扫码，骑一段',
        msg: '后面要去的地方都不近，桂林的街又窄，电驴最方便。路边那种共享的，扫一下两块钱就能骑。',
        reward: 30,
        at: [-874, -134],
        place: '路边共享电驴',
      },
    ],
  },
  {
    id: 'taste',
    label: '吃口桂林味',
    bonus: 100,
    steps: [
      {
        id: 'drink',
        title: '蜜雪林城买一杯',
        hint: '王城商业街店里按 F 点单',
        msg: '骑着车先去买杯喝的，王城那家蜜雪排队的人多，但出得快。',
        reward: 30,
        at: [-590.5, -66.7],
        place: '蜜雪林城',
      },
      {
        id: 'mifen',
        title: '田源米粉煮一碗',
        hint: '找表叔聊聊，在工位按 E 煮粉',
        msg: '来桂林不吃米粉等于没来。田源的表叔缺个帮手，你去学着煮一碗。',
        reward: 100,
        at: [-1140.7, -47.2],
        place: '田源米粉',
      },
      {
        id: 'youcha',
        title: '金龍寨打一碗油茶',
        hint: '进店按 F，给客人捶一碗，收到钱就算',
        msg: '油茶是恭城那边的老做法，捶茶要手稳。金龍寨的客人不挑，你去试试。',
        reward: 100,
        at: [-1091.8, -182.4],
        place: '金龍寨油茶',
      },
    ],
  },
  {
    id: 'hustle',
    label: '街头营生',
    bonus: 200,
    steps: [
      {
        id: 'trike',
        title: '车行租一辆三轮',
        hint: '租金 ¥20，押金 ¥100 按时还车退回',
        msg: '想摆摊先得有辆三轮。车行在三多路，押金还车就退，别超时。',
        reward: 50,
        at: [-1079.2, -22.4],
        place: '三轮车行',
      },
      {
        id: 'stall',
        title: '出摊卖出一单',
        hint: '停稳后在后斗旁按 F 出摊，做好一单',
        msg: '找个人多的路口把三轮停下，酸嘢本钱最小，第一单我陪你做。',
        reward: 120,
      },
      {
        id: 'mixue_shift',
        title: '在蜜雪当一班店员',
        hint: '门口立牌按 F 上班，做出一杯',
        msg: '蜜雪那边缺人，站一班就有工钱。照着单子做，做错了也不扣你。',
        reward: 80,
        at: [-590.5, -66.7],
        place: '蜜雪林城',
      },
      {
        id: 'duty',
        title: '解放桥跟交警执勤',
        hint: '走近交警按 F，听完简报上岗',
        msg: '解放桥口的交警忙不过来，招志愿者劝导。穿上马甲站一会儿，挺有意思。',
        reward: 120,
        at: [-266.3, 26.9],
        place: '解放桥执勤点',
      },
      {
        id: 'job_noodle',
        title: '送一单米粉外卖',
        hint: 'L 菜单 → 接取任务，选米粉外卖',
        msg: '接单大厅里有米粉外卖，汤别洒，洒了少拿钱。',
        reward: 60,
      },
      {
        id: 'job_errand',
        title: '跑一趟同城跑腿',
        hint: 'L 菜单 → 接取任务，选同城跑腿',
        msg: '跑腿单子钱不多，但能顺路认路，新来的都从这个开始。',
        reward: 60,
      },
      {
        id: 'car',
        title: '路边租辆车开',
        hint: '路边停着的车走近按 F，租金 ¥8',
        msg: '专车和竞速都得开车。路边停着的车能租，八块钱开走，下车再上不另收钱。',
        reward: 40,
        at: [-984, -194],
        place: '路边租车',
      },
      {
        id: 'job_taxi',
        title: '开一趟专车',
        hint: 'L 菜单 → 接取任务，选专车接单（要开车）',
        msg: '会开车的话可以接专车，乘客给好评的话钱多一点。',
        reward: 60,
      },
      {
        id: 'job_race',
        title: '跑一场街道竞速',
        hint: 'L 菜单 → 接取任务，选街道竞速（要开车）',
        msg: '晚上有人在环城路比赛，你要是胆子大可以去跑一场，注意别撞人。',
        reward: 60,
      },
    ],
  },
  {
    id: 'style',
    label: '置办行头',
    bonus: 100,
    steps: [
      {
        id: 'outfit',
        title: '漓尚服饰买件衣服',
        hint: '进店挑一件，买下就自动穿上',
        msg: '挣到钱了，去微笑堂那家漓尚买件衣服，换身行头精神点。',
        reward: 100,
        at: [-924.3, -104.9],
        place: '漓尚服饰',
      },
      {
        id: 'snap',
        title: '拍一组街拍',
        hint: '在漓尚服饰开一局街拍',
        msg: '漓尚门口常有人拍街拍，你穿新衣服去凑一组，拍得好还给钱。',
        reward: 80,
        at: [-924.3, -104.9],
        place: '漓尚服饰',
      },
      {
        id: 'testride',
        title: '电驴行免费试驾',
        hint: '进店选一辆，点「免费试驾」',
        msg: '漓行电驴行能免费试驾，不买也能骑一圈，试试哪辆顺手。',
        reward: 50,
        at: [-780.1, -160.1],
        place: '漓行电驴行',
      },
      {
        id: 'garage_peek',
        title: '去桂火改装看看',
        hint: '进店逛一圈就行',
        msg: '乐群路的桂火改装是玩车的人聚的地方，先去认个门，以后有车再来。',
        reward: 30,
        at: [-874.8, -394.5],
        place: '桂火改装',
      },
    ],
  },
  {
    id: 'city',
    label: '市井一天',
    bonus: 100,
    steps: [
      {
        id: 'flag',
        title: '中心广场升一次旗',
        hint: '走到旗杆下按 F',
        msg: '中心广场的旗杆谁都能升，站近了就有按钮，升完挺有仪式感的。',
        reward: 80,
        at: [-869.4, 223],
        place: '中心广场旗杆',
      },
      {
        id: 'screen',
        title: '看一眼广场大屏',
        hint: '走到大屏前面',
        msg: '广场那块大屏常放东西，路过站着看一会儿。',
        reward: 30,
        at: [-784.9, 271.8],
        place: '中心广场大屏',
      },
      {
        id: 'xxg',
        title: '逛小香港地下街',
        hint: '广场边的楼梯口下去',
        msg: '广场底下是小香港，卖衣服小吃的，跟十字街那层不一样，去比比。',
        reward: 40,
        at: [-875, 249],
        place: '小香港入口',
      },
      {
        id: 'cards',
        title: '打一局牌',
        hint: '找家棋牌室，或点工具栏的牌局',
        msg: '桂林人爱打字牌，不会的话先看教学，斗地主也行，输了别上头。',
        reward: 60,
      },
      {
        id: 'hospital',
        title: '认认人民医院',
        hint: '走进门诊大厅',
        msg: '人民医院在北边，摔了碰了都送这里。先去门诊大厅认个路。',
        reward: 40,
        at: [-1030.1, 828],
        place: '人民医院门诊',
      },
    ],
  },
  {
    id: 'scenic',
    label: '山水之间',
    bonus: 120,
    steps: [
      {
        id: 'qixing',
        title: '七星公园看一处景',
        hint: '走到景点牌前按 E',
        msg: '过了解放桥就是七星公园，花桥那头景最集中，走到牌子跟前看看介绍。',
        reward: 40,
        at: [451, 368.5],
        place: '七星公园花桥东口',
      },
      {
        id: 'boat',
        title: '漓江上划一回船',
        hint: '码头的空船走近按 F',
        msg: '解放桥底下有码头，空船随便划，不收钱。从江上看两岸的山，跟岸上不一样。',
        reward: 60,
        at: [-164, 162],
        place: '解放桥码头',
      },
      {
        id: 'fish',
        title: '钓上一条鱼',
        hint: '岸边亮圈里按 5 出竿',
        msg: '漓江边有好几处钓位，亮圈里就能下竿。饵你包里有，钓到了能拿去卖。',
        reward: 80,
        at: [-200, -120],
        place: '解放桥钓位',
      },
      {
        id: 'swim',
        title: '下水游一会儿',
        hint: '走进湖里就会游，注意气',
        msg: '榕湖的水干净，天热的时候下去游两圈，别游太远，气不够就上岸。',
        reward: 40,
        at: [-1352, 280],
        place: '榕湖岸边',
      },
      {
        id: 'stamp',
        title: '景册盖一枚新印',
        hint: '走进景点的印圈，象鼻山最出名',
        msg: '桂林的老景点都能盖印，十处集齐是个念想。先去象鼻山盖一枚，城徽就是它。',
        reward: 40,
        at: [-685, 1182],
        place: '象鼻山观景点',
      },
    ],
  },
  {
    id: 'sky',
    label: '上天入地',
    bonus: 120,
    steps: [
      {
        id: 'bus',
        title: '坐一趟公交',
        hint: '站台等车，车来按 F 上车，¥2',
        msg: '公交两块钱坐到底，慢是慢点，坐窗边看街景最舒服。十字街站就有车。',
        reward: 30,
        at: [-1001, -195],
        place: '十字街公交站',
      },
      {
        id: 'drone',
        title: '放一次无人机',
        hint: '工具栏「无人机机库」放下，按 6 遥控起飞',
        msg: '你包里有台小无人机，找块空地放出来飞一圈，从天上找找自己。',
        reward: 60,
      },
      {
        id: 'heli',
        title: '坐直升机看桂林',
        hint: '中心广场停机坪，机门旁按 F，首次免费',
        msg: '中心广场有观光直升机，第一次坐不要钱。两江四湖从天上看才知道有多好看。',
        reward: 120,
        at: [-944.5, 222.5],
        place: '中心广场停机坪',
      },
    ],
  },
  {
    id: 'park',
    label: '笑满天',
    bonus: 0,
    steps: [
      {
        id: 'merryland',
        title: '坐专线进笑满天',
        hint: '中心广场北沿专线站候车，到点上车',
        msg: '笑满天乐园有专线车，从中心广场北边发。车一天一班，错过了等下一班。',
        reward: 200,
        at: [-828.2, 175],
        place: '笑满天专线站',
      },
    ],
  },
  {
    id: 'ride',
    label: '自己的车',
    bonus: 200,
    steps: [
      {
        id: 'ebike_buy',
        title: '买下第一辆电驴',
        hint: '漓行电驴行，最便宜的 ¥1,800',
        msg: '攒够钱就去买辆自己的电驴吧，共享的总归不如自己的。',
        reward: 200,
        at: [-780.1, -160.1],
        place: '漓行电驴行',
      },
      {
        id: 'mod',
        title: '给车改装一件',
        hint: '桂火改装店里挑一件装上',
        msg: '车到手了，去桂火改一件，灯也好排气也好，看你喜欢。',
        reward: 100,
        at: [-874.8, -394.5],
        place: '桂火改装',
      },
      {
        id: 'street_show',
        title: '出街炸一次街',
        hint: '在桂火改装点「出街炸街」',
        msg: '最后一件事：骑着改好的车出去炸一圈街。跑完这趟，桂林你就算玩熟了。',
        reward: 150,
        at: [-874.8, -394.5],
        place: '桂火改装',
      },
    ],
  },
]

export const TOUR_STEPS: readonly (TourStepDef & {chapter: string})[] = TOUR_CHAPTERS.flatMap(c =>
  c.steps.map(s => ({...s, chapter: c.id})),
)

/** 章节奖励的引用：`chapter.<章 id>`。 */
export const chapterRef = (chapterId: string) => `chapter.${chapterId}`

/** `newbie_tour:<rest>` 这一笔最多能入账多少；不在表里返回 null。 */
export function newbieTourReward(rest: string): number | null {
  if (rest.startsWith('chapter.')) {
    const c = TOUR_CHAPTERS.find(ch => chapterRef(ch.id) === rest)
    return c && c.bonus > 0 ? c.bonus : null
  }
  const s = TOUR_STEPS.find(st => st.id === rest)
  return s && s.reward > 0 ? s.reward : null
}

/** 整条链能领到的总额（步骤 + 章节奖励）。 */
export const NEWBIE_TOUR_TOTAL =
  TOUR_STEPS.reduce((n, s) => n + s.reward, 0) + TOUR_CHAPTERS.reduce((n, c) => n + c.bonus, 0)
/** 单笔最大额。 */
export const NEWBIE_TOUR_MAX_TX = Math.max(...TOUR_STEPS.map(s => s.reward), ...TOUR_CHAPTERS.map(c => c.bonus))
