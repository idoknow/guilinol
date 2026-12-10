// 自由划船码头：玩家走到岸点就能撑竹筏 / 划小船的地方（boat.ts 拉起船，地图登记表 gameplay-map-pins.ts 上图）。
// 不依赖 three.js，地图和测试可以直接读。
//
// 世界包里的码头（vehicles.bin `docks`，来自 OSM 渡口）是两江四湖游船和漓江竹筏的停靠站，杉湖一圈挤着
// 日月湾、知音台、杉湖、象山渔人四处；它们照旧停游船，但自由划船只留其中一处，其余码头放到原来一处都没有的
// 江段和湖面，彼此至少隔约 500 m，离钓点（fishing/shores.json）至少约 250 m。
//
// bank / mooring：离线按世界包水面验过的岸点和泊位（岸点干地、泊位四角水深 > 1 m、周围 3 m 都是水）；
// 运行时 boat.ts 仍会重新校验，失败就在岸点附近一圈、再在 dock 周围 10–20 m 螺旋找。
// dock：码头中心。和世界包同名的取世界包坐标；新码头取岸点往陆上 12 m（boat.ts 要求岸点离中心 9.6–22 m）。

export type FreeDockKind = 'rowboat' | 'freeRaft'

export interface FreeDock {
  id: string
  /** 和世界包 docks 的键同名时沿用那里的码头中心 */
  name: string
  short: string
  kind: FreeDockKind
  bank: [number, number]
  mooring: [number, number]
  dock?: [number, number]
}

export const FREE_DOCKS: readonly FreeDock[] = [
  {id: 'ronghu', name: '榕湖', short: '榕湖', kind: 'rowboat', bank: [-1340, 326], mooring: [-1340, 320.5]},
  {id: 'zhiyintai', name: '知音台码头', short: '知音台', kind: 'rowboat', bank: [-826, 636], mooring: [-832.9, 633.1]},
  {id: 'guihu', name: '桂湖', short: '桂湖码头', kind: 'rowboat', bank: [-1572, -358], mooring: [-1566.7, -352.7]},
  {id: 'mulonghu', name: '木龙湖', short: '木龙湖', kind: 'rowboat', bank: [-344, -1570], mooring: [-344, -1574]},
  {id: 'jiefang', name: '解放桥码头', short: '解放桥', kind: 'freeRaft', bank: [-164, 162], mooring: [-170.9, 159.1]},
  {
    id: 'wenchangqiao',
    name: '文昌桥码头',
    short: '文昌桥',
    kind: 'freeRaft',
    bank: [-1230, 1038],
    mooring: [-1230, 1030.5],
  },
  {
    id: 'longchuanping',
    name: '龙船坪码头',
    short: '龙船坪',
    kind: 'freeRaft',
    bank: [-1340, 2906],
    mooring: [-1334, 2906],
  },
  // 2026-12-10 新增：漓江上下游、小东江、桃花江西段、临桂山水公园
  {
    id: 'fulongzhou',
    name: '伏龙洲码头',
    short: '伏龙洲',
    kind: 'freeRaft',
    bank: [236, -1180],
    mooring: [227, -1180],
    dock: [248, -1180],
  },
  {
    id: 'nanzhou',
    name: '南洲大桥码头',
    short: '南洲大桥',
    kind: 'freeRaft',
    bank: [1864, -4156],
    mooring: [1855, -4156],
    dock: [1876, -4156],
  },
  {
    id: 'lijiangqiao',
    name: '漓江桥码头',
    short: '漓江桥',
    kind: 'freeRaft',
    bank: [-672, 1452],
    mooring: [-681, 1452],
    dock: [-660, 1452],
  },
  {
    id: 'jingping',
    name: '净瓶山码头',
    short: '净瓶山',
    kind: 'freeRaft',
    bank: [936, 4968],
    mooring: [936, 4959],
    dock: [936, 4980],
  },
  {
    id: 'chuanshanqiao',
    name: '穿山桥码头',
    short: '穿山桥',
    kind: 'rowboat',
    bank: [-274, 2184],
    mooring: [-264, 2184],
    dock: [-286, 2184],
  },
  {
    id: 'ximen',
    name: '西门码头',
    short: '西门',
    kind: 'rowboat',
    bank: [-2484, 436],
    mooring: [-2484, 428],
    dock: [-2484, 448],
  },
  {
    id: 'shanshui',
    name: '山水公园码头',
    short: '山水公园',
    kind: 'rowboat',
    bank: [-13348, 4116],
    mooring: [-13348, 4107],
    dock: [-13348, 4128],
  },
]
