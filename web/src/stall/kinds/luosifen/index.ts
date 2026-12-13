import * as THREE from 'three'
import type {StallDemand, StallKind, StallRig, StallTourShot} from '../../contract'
import {openLuosifenBench} from './bench'
import {type LuosifenBooth, buildLuosifenBooth} from './booth'
import {bowlShell, buildBowlGeometry} from './bowl'
import {Mesher} from './kit/mesher'
import type {BenchView} from './kit/types'
import meta from './meta'
import {paintLuosifenSign} from './sign'
import {type LsfSpec, MENU, emptyBowl, makeOrder} from './sim'

/**
 * 螺蛳粉摊（docs/stall-luosifen.md）。道具见 booth.ts，制作交互见 bench.ts，订单和打分见 sim.ts。
 * 傍晚、夜宵两个高峰；下雨天热汤更好卖；味大，有人闻着来、有人捂鼻绕开（aura）。
 */
const demand: StallDemand = {
  base: 1.05,
  //        0    1    2    3    4    5    6    7    8    9   10   11   12   13   14   15   16   17   18   19   20   21   22   23
  hourly: [
    1.1, 0.8, 0.5, 0.3, 0.2, 0.2, 0.3, 0.5, 0.6, 0.5, 0.5, 0.8, 1.0, 0.8, 0.6, 0.6, 0.8, 1.2, 1.5, 1.4, 1.3, 1.4, 1.5,
    1.4,
  ],
  rain: 1.25,
  // 热点区：步行街、东西巷逛吃的人多；火车站赶车的人嗦一碗就走；跨江干道车多人少
  zones: {
    zhengyang_pedestrian: 1.25,
    dongxixiang_wangcheng: 1.15,
    shizijie_hub: 1.1,
    guilin_station_hub: 1.3,
    jiefang_bridge_corridor: 0.8,
  },
  patience: 1.1,
}

/**
 * 开摊 CG（每次开摊第一次进做单视图播，可跳过）：摊子正面 → 汤桶 → 烫粉 → 料盆 → 碗，
 * 最后一镜落到做单机位上。counter 局部坐标，摊主一侧是 −z；台面 y = 0，招牌板心约 y = 1.57。
 */
const TOUR: readonly StallTourShot[] = [
  {
    len: 4,
    eye: [
      [1.2, 0.5, 2.8],
      [0.5, 0.62, 2.2],
    ],
    at: [
      [0, 0.75, 0],
      [0, 0.7, 0],
    ],
    fov: 50,
    title: '螺蛳粉摊',
    text: '摊开了。傍晚和夜宵人最多，汤一搅，酸臭鲜香飘半条街',
  },
  {
    len: 3.5,
    eye: [
      [-0.2, 0.85, -0.75],
      [-0.36, 0.74, -0.62],
    ],
    at: [
      [-0.5, 0.34, -0.17],
      [-0.5, 0.36, -0.17],
    ],
    fov: 55,
    title: '汤桶',
    text: '拿汤勺舀汤，三勺一碗；按住不放是搅汤，味飘得更远',
    focus: 'soup',
  },
  {
    len: 3.5,
    eye: [
      [0.5, 0.85, -0.75],
      [0.3, 0.78, -0.64],
    ],
    at: [
      [0.25, 0.15, -0.08],
      [0.1, 0.18, -0.12],
    ],
    fov: 55,
    title: '烫粉',
    text: '抓一把粉进漏勺烫；漏勺上的圈变绿就起锅，倒进碗里',
    focus: 'noodles',
  },
  {
    len: 3.5,
    eye: [
      [0.45, 0.72, -0.45],
      [-0.35, 0.72, -0.45],
    ],
    at: [
      [0.45, 0.02, 0.26],
      [-0.35, 0.02, 0.26],
    ],
    fov: 55,
    title: '加料',
    text: '照小票一样样加料；辣油按勺数浇，微辣一勺、中辣两勺',
    focus: 'tray:suansun',
  },
  {
    len: 3.5,
    eye: [
      [0.31, 0.55, -0.5],
      [0.26, 1.08, -0.7],
    ],
    at: [
      [0.31, 0.04, -0.1],
      [0.26, -0.04, 0.05],
    ],
    fov: 70,
    title: '出餐',
    text: '先在物品栏拿工具，再用屏幕中间的圆圈对准东西点。做齐了点碗出餐',
    focus: 'bowl0',
  },
]

/** 本机工作台要拿到自己挂的那套道具：按挂点找。 */
const booths = new WeakMap<StallRig, LuosifenBooth>()

const kind: StallKind<LsfSpec> & {aura: {radius: number; lure: number; repel: number}; benchView: BenchView} = {
  meta,
  menu: MENU,
  demand,
  aura: {radius: 14, lure: 0.35, repel: 0.3},
  /** 制作视图推荐机位（counter 局部坐标：站摊主身后、伞下，台面上的东西互不遮挡）。 */
  // 左列小票、底中物品栏、右下主键之间留出的中间区：镜头偏左看、略拉远，粉筐到汤桶都落在里面（桌面 1024×576 粉筐左沿约 359 px，小票列右沿约 312 px）
  benchView: {eye: [0.26, 1.08, -0.7], at: [0.26, -0.04, 0.05], fov: 70},
  tour: TOUR,
  paintSign: paintLuosifenSign,
  buildProps(rig, opts) {
    const booth = buildLuosifenBooth(rig, opts)
    if (!opts.remote) booths.set(rig, booth)
    return booth
  },
  order: makeOrder,
  takeaway(spec) {
    // 打包的一碗：带盖的白碗，看得见红油
    const m = new Mesher()
    bowlShell(m)
    const g = buildBowlGeometry({...emptyBowl(), noodles: 1, soup: 0.9, chili: spec.spice}, 3, true)
    m.add(g, 0xffffff, [0, 0, 0], {keepColor: true})
    g.dispose()
    const mesh = new THREE.Mesh(
      m.build(),
      new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.6, flatShading: true}),
    )
    mesh.scale.setScalar(0.85)
    mesh.name = 'lsf-takeaway'
    return mesh
  },
  open(host) {
    const booth = booths.get(host.rig)
    if (!booth) throw new Error('luosifen: open() 之前没有 buildProps')
    return openLuosifenBench(host, booth)
  },
}
export default kind
