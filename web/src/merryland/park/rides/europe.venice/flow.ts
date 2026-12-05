/**
 * 威尼斯商店（europe.venice）V1 流程配置：纯数据（只许 type import）。
 *
 * 商店（kind === 'stall'）框架永不接管、永不围栏（建筑本身即围合）：这里 `{}` 只是占位，
 * 排队 / 上座 / 出口通道都不适用——进店 = 旧会话（ride-session）里按 F 触发的店内参观，
 * 座位（逛店路线）在 ./seat.ts，由片区 landmarks.ts 的 veniceShop 登记。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {}

export default flow
