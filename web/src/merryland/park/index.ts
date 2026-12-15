/**
 * 兴安笑满天园区入口（薄壳）：runtime 懒加载本模块，createPark() 接口不变。
 *
 * R2b 起实现在 core/park.ts（ParkScene：base 常驻 + 簇三圈流式 + 资源账本 + 阴影专用 pass），
 * 片区注册表 core/registry.ts，簇部件路由 / 三档几何 core/piece.ts。
 */
export { createPark, type ParkFrameStats, type ParkScene, type ParkStreamSnapshot } from './core/park.ts'
export { createParkMap, type MapPose, type ParkMapPainter } from './minimap.ts'

// 仅入园后使用。预热和机位依赖园路，提示门控所在的 host 会注册全部游乐项目。
export { takeTicketPhoto, ticketBusy } from '../photo/ticket.ts'
export { startPhotoWarm } from '../photo/warm.ts'
export { createNpcDiag, mountNpcDiag } from './life/npc-diag.ts'
export { createToastGate, type ToastGate } from './mods/host.ts'
export { renderTicketPostcard } from './play/ticket-postcard.ts'
export { WATERFRONT_VANTAGE } from './style/festival-mood.ts'
