/**
 * 七彩溶洞布局：一条入洞廊 + 一座大厅（湖、擎天柱、边石坝、天窗）。米制，y 朝上，+z 往洞里。
 * 要像不要比例：比真实七星岩小得多，镜头一转就能看全大厅。
 * 光路谜题的摆位按 45° 方向格设计（见 docs/rongdong.md「光路怎么设计」），改坐标要同时跑 light-path.test.mjs。
 */

export type Vec2 = readonly [number, number]
export type Vec3 = readonly [number, number, number]

/** 空气体：胶囊或椭球；amp = 这一段墙面噪声的起伏幅度（米） */
export type AirPrim =
  | {kind: 'capsule'; a: Vec3; b: Vec3; r: number; amp: number}
  | {kind: 'ellipsoid'; c: Vec3; r: Vec3; amp: number}

export const AIR: readonly AirPrim[] = [
  // 入洞廊：洞口在 z = -50（网格边界外就是天光）
  {kind: 'capsule', a: [0, 2.2, -54], b: [-1.6, 1.9, -36], r: 2.8, amp: 0.9},
  {kind: 'capsule', a: [-1.6, 1.9, -36], b: [1.2, 1.8, -24], r: 3.1, amp: 1.1},
  {kind: 'capsule', a: [1.2, 1.8, -24], b: [0, 2.6, -12], r: 3.6, amp: 1.4},
  {kind: 'ellipsoid', c: [0, 3, -11], r: [6.5, 5.5, 5.5], amp: 1.6},
  // 大厅
  {kind: 'ellipsoid', c: [0, 3, 6], r: [23, 15, 19], amp: 2.5},
  {kind: 'ellipsoid', c: [-17, 3, 4], r: [8, 10, 9], amp: 2.1},
  {kind: 'ellipsoid', c: [-8, 6, 19], r: [11, 12, 9], amp: 2.3},
  {kind: 'ellipsoid', c: [13, 3, 13], r: [11, 9, 11], amp: 1.9},
  // 天窗：大厅顶上漏下的一束天光
  {kind: 'capsule', a: [0, 10, -6], b: [0.6, 40, -6.5], r: 1.5, amp: 0.35},
]

/** 网格化范围与分辨率（米）。顶上和洞口两处故意贴边界，网格到边界不封口，露出天光。 */
export const GRID = {min: [-28, -3.5, -50] as Vec3, max: [28, 31, 31] as Vec3, step: 0.6}

export const WATER_Y = -0.22
export const LAKE = {c: [12, 14] as Vec2, r: 7.5}
/** 湖里放绿灯芯的小石岛 */
export const ISLET = {c: [18, 12] as Vec2, r: 1.3, top: 0.32}

/** 边石坝：西北坡上一级级水池，最高一级放紫灯芯 */
export const TERRACE = {step: 0.32, top: 2.2}

/** 光路高度：镜面、光台中心离地 1.3 m */
export const BEAM_H = 1.3

export type BeamColor = 'white' | 'red' | 'green' | 'violet'

/** 线性 RGB（未调色），光束、灯芯、彩幔共用 */
export const COLORS: Record<BeamColor, Vec3> = {
  white: [1, 0.86, 0.66],
  red: [1, 0.22, 0.08],
  green: [0.12, 1, 0.52],
  violet: [0.5, 0.22, 1],
}

export const COLOR_NAME: Record<Exclude<BeamColor, 'white'>, string> = {red: '赤', green: '碧', violet: '紫'}

/** 光台：天窗光落在这块方解石上，朝 +z 射出一束白光 */
export const SOURCE = {id: 'source', p: [0, -6] as Vec2, dir: [0, 1] as Vec2}

/** 镜石：两面都反光；angle 是法线角（xz 平面，0 = +x，逆时针，步长 22.5°），只在 0–157.5° 八档里转 */
export interface MirrorDef {
  id: string
  p: Vec2
  /** 进洞时的初始档位（0–7） */
  start: number
}
export const MIRRORS: readonly MirrorDef[] = [
  {id: 'm1', p: [0, 0], start: 6},
  {id: 'm2', p: [-12, 0], start: 0},
  {id: 'm3', p: [6, 0], start: 2},
  {id: 'm4', p: [0, 12], start: 4},
]
export const MIRROR_HALF = 0.72
export const MIRROR_STEPS = 8

/** 彩幔：光穿过去就染成它的颜色。a–b 是幔在地面上的投影线段 */
export interface FilterDef {
  id: string
  color: Exclude<BeamColor, 'white'>
  a: Vec2
  b: Vec2
}
export const FILTERS: readonly FilterDef[] = [
  {id: 'f-red', color: 'red', a: [-13.6, 5.2], b: [-10.4, 5.2]},
  {id: 'f-green', color: 'green', a: [9.3, 5.7], b: [11.7, 3.3]},
  {id: 'f-violet', color: 'violet', a: [-5.7, 15.3], b: [-3.3, 17.7]},
]

/** 灯芯：要对颜色的光照满 HOLD 秒才点亮，点亮后不再熄 */
export interface TargetDef {
  id: string
  color: Exclude<BeamColor, 'white'>
  p: Vec2
  r: number
}
export const TARGETS: readonly TargetDef[] = [
  {id: 't-red', color: 'red', p: [-12, 11], r: 0.62},
  {id: 't-green', color: 'green', p: [18, 12], r: 0.62},
  {id: 't-violet', color: 'violet', p: [-9, 21], r: 0.62},
]
export const TARGET_HOLD = 0.7

/** 挡光的石柱（圆）：擎天柱 + 四根小柱 */
export interface PillarDef {
  id: string
  p: Vec2
  r: number
}
export const PILLARS: readonly PillarDef[] = [
  {id: 'qingtian', p: [-5, 8], r: 1.7},
  {id: 'p-sw', p: [-7.5, -8.5], r: 0.7},
  {id: 'p-e', p: [16.5, -3], r: 0.8},
  {id: 'p-nw', p: [-17, 15], r: 0.9},
  {id: 'p-n', p: [7, 21.5], r: 0.75},
]

/** 洞册：八种洞穴沉积，走近、灯照到就记下 */
export interface SpecimenDef {
  id: string
  name: string
  line: string
  p: Vec3
}
export const SPECIMENS: readonly SpecimenDef[] = [
  {id: 'goose', name: '鹅管', line: '中空的细石管，水从管心一滴滴落下', p: [-1.2, 4.2, -31]},
  {id: 'flowstone', name: '流石', line: '水膜漫过岩壁，留下一层层碳酸钙', p: [2.6, 1.2, -22]},
  {id: 'stalactite', name: '石钟乳', line: '自洞顶往下，一年长不到一毫米', p: [-3.4, 6, -8]},
  {id: 'stalagmite', name: '石笋', line: '滴水落地，从下往上堆起来', p: [-9.2, 1, -4]},
  {id: 'column', name: '石柱', line: '钟乳和石笋相接，连成一根', p: [-5, 1.4, 8]},
  {id: 'curtain', name: '石幔', line: '水沿斜顶流下结成薄幔，透光见纹', p: [-12, 3, 5.2]},
  {id: 'rimstone', name: '边石坝', line: '流水漫过坡面，钙在边沿积成坝', p: [-6.5, 0.8, 17.5]},
  {id: 'pearl', name: '穴珠', line: '浅水里滚动的砂粒，裹上一层层钙', p: [-11, 1.6, 19.5]},
]
export const SPECIMEN_R = 3.4

/** 灯区：灯芯点亮后这一片的泛光灯依次亮起；最后一盏点亮后七彩灯全开 */
export interface FloodDef {
  p: Vec3
  color: Vec3
  /** 照射半径（米） */
  r: number
  intensity: number
  /** 0 = 四面八方，1 = 只往上打（泛光灯从地面往上照） */
  up: number
}
export const ZONE_FLOODS: Record<'t-red' | 't-green' | 't-violet' | 'finale', readonly FloodDef[]> = {
  't-red': [
    {p: [-19.5, 0.4, 1.5], color: [1, 0.2, 0.06], r: 13, intensity: 7, up: 0.8},
    {p: [-15.5, 0.4, 10], color: [1, 0.48, 0.12], r: 11, intensity: 5.5, up: 0.7},
    {p: [-10.5, 0.3, -6.5], color: [1, 0.3, 0.1], r: 9, intensity: 4, up: 0.8},
  ],
  't-green': [
    {p: [9, -0.6, 17], color: [0.08, 1, 0.55], r: 13, intensity: 6, up: 0.4},
    {p: [19, 0.4, 5], color: [0.1, 0.9, 0.85], r: 11, intensity: 6, up: 0.8},
    {p: [14, -1.2, 12], color: [0.1, 0.8, 0.6], r: 8, intensity: 4.5, up: 0.2},
  ],
  't-violet': [
    {p: [-8, 2.4, 23.5], color: [0.55, 0.2, 1], r: 13, intensity: 7, up: 0.7},
    {p: [-15, 1, 17], color: [0.22, 0.38, 1], r: 10, intensity: 5, up: 0.8},
    {p: [-2.5, 1, 19], color: [0.85, 0.25, 1], r: 9, intensity: 4, up: 0.8},
  ],
  finale: [
    {p: [-3.2, 0.3, 6.2], color: [1, 0.62, 0.2], r: 12, intensity: 7, up: 0.9},
    {p: [3, 0.4, 9], color: [1, 0.25, 0.6], r: 12, intensity: 5, up: 0.9},
    {p: [0, 0.6, -10.5], color: [1, 0.7, 0.36], r: 10, intensity: 5, up: 0.7},
    {p: [1.5, 0.8, -24], color: [1, 0.62, 0.3], r: 8, intensity: 3.5, up: 0.6},
    {p: [8, 0.4, -6], color: [0.35, 0.6, 1], r: 11, intensity: 5, up: 0.9},
  ],
}

/** 玩家起点：入洞廊口，背对天光 */
export const START = {p: [0, -46] as Vec2, yaw: 0}

/** 镜头机位（点亮演出、终场、出片） */
export interface CamShot {
  pos: Vec3
  at: Vec3
  fov: number
}
export const SHOTS: Record<'t-red' | 't-green' | 't-violet' | 'finale' | 'hall', CamShot> = {
  't-red': {pos: [-4, 3.2, -6], at: [-15, 4.5, 6], fov: 58},
  't-green': {pos: [2, 3, 2], at: [15, 2.5, 13], fov: 56},
  't-violet': {pos: [2, 2.6, 8], at: [-9, 5, 21], fov: 56},
  finale: {pos: [1.5, 5.5, -11.5], at: [-1, 5.5, 12], fov: 62},
  hall: {pos: [9, 3.4, -9], at: [-4, 4, 12], fov: 60},
}
