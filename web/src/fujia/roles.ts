/**
 * 富甲天下的十套桂林角色：开局自选，AI 分走三套。
 * 角色不另做形象：就是主城里的人，身上多一件标志配饰；本事是一个主动绝技（一圈限用一次：过一次十字街攒回来）加 0–2 个被动（两个时一正一负）。
 * 只放数据，结算在 rules.ts / skills.ts，配饰模型在 scene/。
 */

export type RoleId =
  | 'raft'
  | 'cave'
  | 'keeper'
  | 'mifen'
  | 'ball'
  | 'carpenter'
  | 'doctor'
  | 'singer'
  | 'cormorant'
  | 'oracle'

/** 绝技什么时候能用：掷骰前、掷完骰（还没走）、要付过路钱时 */
export type SkillWhen = 'before' | 'afterRoll' | 'rent'

/** 绝技要点谁：一位对手 / 自己一块地 / 两副牌的牌堆顶 */
export type SkillTarget = 'seat' | 'ownLand' | 'deck'

export interface Passive {
  name: string
  text: string
  /** true 正面，false 负面 */
  good: boolean
}

export interface RoleDef {
  id: RoleId
  name: string
  /** 身上那件标志配饰 */
  gear: string
  skill: {name: string; text: string; when: SkillWhen; target?: SkillTarget}
  passives: readonly Passive[]
}

export const ROLES: Record<RoleId, RoleDef> = {
  raft: {
    id: 'raft',
    name: '竹筏艄公',
    gear: '斗笠蓑衣',
    skill: {name: '撑一篙', text: '掷完骰多走或少走一步，但要停在漓江水路格上', when: 'afterRoll'},
    passives: [
      {name: '熟水路', text: '落在水路格，过路钱只付一半', good: true},
      {name: '怕旱', text: '路过十字街，工资少 60', good: false},
    ],
  },
  cave: {
    id: 'cave',
    name: '溶洞向导',
    gear: '矿灯帽',
    skill: {name: '穿洞', text: '不掷骰，从地底钻到前方 8 格内最近的溶洞（不领工资）', when: 'before'},
    passives: [
      {name: '熟门熟路', text: '进芦笛岩不用停', good: true},
      {name: '涨水', text: '下雨天洞里涨水，穿洞用不了', good: false},
    ],
  },
  keeper: {
    id: 'keeper',
    name: '芦笛岩守洞人',
    gear: '马灯和钥匙串',
    skill: {name: '关洞门', text: '把前后三格内的一位对手关进芦笛岩，停一回合', when: 'before', target: 'seat'},
    passives: [{name: '守夜', text: '自己进芦笛岩要多停一回合', good: false}],
  },
  mifen: {
    id: 'mifen',
    name: '米粉阿姐',
    gear: '头巾围裙',
    skill: {name: '开张请嗦粉', text: '每位对手各付你 10', when: 'before'},
    passives: [
      {name: '早市', text: '路过十字街，工资多 20', good: true},
      {name: '同行是冤家', text: '踩到米粉厂，过路钱多付一倍', good: false},
    ],
  },
  ball: {
    id: 'ball',
    name: '壮家绣球手',
    gear: '绣球',
    skill: {
      name: '抛绣球',
      text: '点一位对手各掷一颗骰：你点大，对方付你差数 × 30；点小不赔',
      when: 'before',
      target: 'seat',
    },
    passives: [{name: '嫁妆薄', text: '开局少 200 现金', good: false}],
  },
  carpenter: {
    id: 'carpenter',
    name: '侗寨木匠',
    gear: '鲁班尺',
    skill: {name: '抬梁', text: '给自己一块地加盖一层，只付半价', when: 'before', target: 'ownLand'},
    passives: [
      {name: '榫卯', text: '风水罗盘拆不动你的楼', good: true},
      {name: '舍不得', text: '卖楼只拿回三成', good: false},
    ],
  },
  doctor: {
    id: 'doctor',
    name: '罗汉果郎中',
    gear: '药篓',
    skill: {name: '抓药', text: '困在芦笛岩时直接出洞；没困住就花 20 摸一张手牌', when: 'before'},
    passives: [
      {name: '妙手回春', text: '头一回要破产时钱庄替你补上，不出局（一局一次）', good: true},
      {name: '行医清贫', text: '路过十字街，工资少 30', good: false},
    ],
  },
  singer: {
    id: 'singer',
    name: '山歌阿妹',
    gear: '花头帕',
    skill: {name: '对山歌', text: '要付过路钱时对歌：掷出 6 就免付', when: 'rent'},
    passives: [{name: '歌圩', text: '抽卡领到的钱多五成', good: true}],
  },
  cormorant: {
    id: 'cormorant',
    name: '鸬鹚渔翁',
    gear: '肩上的鸬鹚',
    skill: {name: '放鸬鹚', text: '从一位对手手里叼走一张手牌', when: 'before', target: 'seat'},
    passives: [
      {name: '江上人家', text: '停在水路格，摸一张手牌', good: true},
      {name: '怕雾', text: '起雾天用不了绝技', good: false},
    ],
  },
  oracle: {
    id: 'oracle',
    name: '解签先生',
    gear: '签筒',
    skill: {
      name: '求签',
      text: '看机会、奇遇牌堆最上面三张，挑一张放回最上面；别人抽到它付你 30 签钱',
      when: 'before',
      target: 'deck',
    },
    passives: [
      {name: '改签', text: '抽卡时可以再抽一张，两张挑一张用', good: true},
      {name: '清水衙门', text: '路过十字街，工资少 20', good: false},
    ],
  },
}

export const ROLE_IDS: readonly RoleId[] = [
  'raft',
  'cave',
  'keeper',
  'mifen',
  'ball',
  'carpenter',
  'doctor',
  'singer',
  'cormorant',
  'oracle',
]

/** 四个溶洞格：穿洞只去前方最近的那个 */
export const CAVES = ['qixing', 'ludi', 'guanyan', 'yinziyan'] as const
