import * as THREE from 'three'
import type {StallDemand, StallKind, StallRig, StallTourShot} from '../../contract'
import {openBbqBench} from './bench'
import {type BbqBooth, buildBbqBooth} from './booth'
import type {BenchView} from '../luosifen/kit/types'
import meta from './meta'
import {paintBbqSign} from './sign'
import {type BbqSpec, MENU, makeOrder} from './sim'
import {createLamps} from '../luosifen/kit/lit'
import {cookTint, skewerGeometry, skewerMaterial} from './skewer'

/**
 * 烧烤摊（docs/stall-bbq.md）。道具见 booth.ts，制作交互见 bench.ts，火候、点单、打分见 sim.ts。
 * 白天冷清，傍晚起量，夜宵（21–1 点）最旺；下雨没人在外面吃烧烤。烟和香味招客，几乎没人嫌（aura）。
 */
const demand: StallDemand = {
  base: 1,
  //        0    1    2    3    4    5    6    7    8    9   10   11   12   13   14   15   16   17   18   19   20   21   22   23
  hourly: [
    1.5, 1.2, 0.7, 0.4, 0.2, 0.1, 0.1, 0.1, 0.1, 0.2, 0.2, 0.3, 0.4, 0.4, 0.3, 0.3, 0.5, 0.8, 1.1, 1.3, 1.4, 1.7, 1.8,
    1.7,
  ],
  rain: 0.55,
  // 热点区：江边吹风撸串最对味，步行街、东西巷夜里也旺；跨江干道车多人少
  zones: {
    binjiang_riverside: 1.3,
    shanhu_waterfront: 1.2,
    zhengyang_pedestrian: 1.2,
    dongxixiang_wangcheng: 1.15,
    jiefang_bridge_corridor: 0.8,
  },
  patience: 1.2,
}

const booths = new WeakMap<StallRig, BbqBooth>()

/**
 * 开摊 CG（每次开摊第一次进做单视图播，可跳过）：摊子正面 → 炭火 → 冷柜 → 工具 → 盘子，
 * 最后一镜落到做单机位上。counter 局部坐标，摊主一侧是 −z；台面 y = 0，炭面 y ≈ 0.2。
 */
const TOUR: readonly StallTourShot[] = [
  {
    len: 4,
    eye: [
      [-1.1, 0.5, 2.8],
      [-0.4, 0.62, 2.2],
    ],
    at: [
      [0, 0.75, 0],
      [0, 0.7, 0],
    ],
    fov: 50,
    title: '烧烤摊',
    text: '炭火一起，烟和肉香飘出去，路人闻着就来。夜宵最旺',
  },
  {
    len: 3.5,
    eye: [
      [-0.1, 0.66, -0.66],
      [-0.32, 0.52, -0.52],
    ],
    at: [
      [-0.1, 0.2, -0.19],
      [-0.22, 0.2, -0.19],
    ],
    fov: 55,
    title: '炭火',
    text: '槽中间最旺。按住扇子扇一扇，火更旺、烤得更快，也更容易焦',
    focus: 'fan',
  },
  {
    len: 3.5,
    eye: [
      [0.25, 0.72, -0.3],
      [-0.45, 0.72, -0.3],
    ],
    at: [
      [0.25, 0, 0.25],
      [-0.45, 0, 0.25],
    ],
    fov: 55,
    title: '冷柜',
    text: '对准要的串点一下，拿一串上架；连点连上',
    focus: 'rack:0',
  },
  {
    len: 3.5,
    eye: [
      [0.78, 0.62, -0.62],
      [0.62, 0.56, -0.56],
    ],
    at: [
      [0.6, 0.05, -0.25],
      [0.6, 0.05, -0.12],
    ],
    fov: 55,
    title: '工具',
    text: '夹子翻面，油刷刷油，孜然、辣椒面撒料：先拿工具，再对准串点',
    focus: 'oil',
  },
  {
    len: 3.5,
    eye: [
      [0.6, 0.5, -0.3],
      [0.32, 1.09, -0.82],
    ],
    at: [
      [0.62, 0.02, 0.05],
      [0.32, -0.04, 0],
    ],
    fov: 70,
    title: '装盘出餐',
    text: '签把边两个点都变绿就装盘，凑齐一单点盘子出餐',
    focus: 'plate',
  },
]

const kind: StallKind<BbqSpec> & {aura: {radius: number; lure: number; repel: number}; benchView: BenchView} = {
  meta,
  menu: MENU,
  demand,
  aura: {radius: 16, lure: 0.4, repel: 0.05},
  /** 制作视图推荐机位（counter 局部坐标：站摊主身后、伞下）。略拉远、偏左看，盘子和调料罐让开左列小票（桌面 1024×576 油碗左沿约 353 px，小票列右沿约 312 px），炭槽让开底中物品栏。 */
  benchView: {eye: [0.32, 1.09, -0.82], at: [0.32, -0.04, 0], fov: 70},
  tour: TOUR,
  paintSign: paintBbqSign,
  buildProps(rig, opts) {
    const booth = buildBbqBooth(rig, opts)
    if (!opts.remote) booths.set(rig, booth)
    return booth
  },
  order: makeOrder,
  takeaway(spec) {
    // 顾客手里一把串（最多 4 根，按单里的样子）
    const g = new THREE.Group()
    g.name = 'bbq-takeaway'
    const lamps = createLamps()
    const ids = spec.items.flatMap(it => Array(Math.min(it.n, 2)).fill(it.id)).slice(0, 4)
    ids.forEach((id, i) => {
      const geo = skewerGeometry(id, 3 + i, 0.9)
      const {mat, u} = skewerMaterial(lamps)
      cookTint(id, 1, u.uTintA.value)
      cookTint(id, 1, u.uTintB.value)
      u.uOil.value = 0.6
      u.uCumin.value = spec.cumin ? 0.8 : 0
      u.uChili.value = spec.spice / 3
      const m = new THREE.Mesh(geo, mat)
      m.rotation.set(-1.2, (i - 1.5) * 0.18, 0)
      m.position.set((i - 1.5) * 0.012, 0, 0)
      g.add(m)
    })
    return g
  },
  open(host) {
    const booth = booths.get(host.rig)
    if (!booth) throw new Error('bbq: open() 之前没有 buildProps')
    return openBbqBench(host, booth)
  },
}
export default kind
