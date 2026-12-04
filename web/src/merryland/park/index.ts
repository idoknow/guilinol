/**
 * 兴安乐满地园区入口（薄壳）：runtime 懒加载本模块，createPark() 接口不变。
 *
 * R2b 起实现在 core/park.ts（ParkScene：base 常驻 + 簇三圈流式 + 资源账本 + 阴影专用 pass），
 * 片区注册表 core/registry.ts，簇部件路由 / 三档几何 core/piece.ts。
 */
export { createPark, type ParkFrameStats, type ParkScene, type ParkStreamSnapshot } from './core/park.ts'
export { createParkMap, type MapPose, type ParkMapPainter } from './minimap.ts'
// R5 集印 / 合影：runtime 建园后用片区卡与玩家创建会话（场景零几何）。
export { landSpecs } from './core/registry.ts'
export { createPlaySession, type PlaySession } from './play/session.ts'
