/**
 * 旋转木马（china.carousel）项目插件：V1 乘坐流程框架样板。
 * flow 配置在 ./flow.ts（围合 / 闸 / 出口通道 / 同队 / 自由视角全自动）；陈设与彩蛋归木马自己的会话往 mount 里加。
 */
import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = {
  id: 'china.carousel',
  flow,
  mount: () => ({}),
}

export default mod
