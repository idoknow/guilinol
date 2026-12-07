// 田源米粉三多路店的世界落位（从 shop-mesh.ts 拆出，供地图搜索等轻量模块引用，不拖 three.js）。
// 落位取 docs/tianyuan-mifen-site.json 的 spaciousFootprint：中心 [-1139.2, 156.1, -55.5]，7.0m × 14.5m，
// facingYaw 2.83616（-Z 前向约定）。局部坐标正门朝 +Z（三多路人行道）。
import type {TianyuanSiteConfig} from './types'

const SITE_CENTER: [number, number, number] = [-1139.2, 156.1, -55.5]
const SITE_FACING_YAW_NEG_Z = 2.83616
const SITE_ROTATION_Y = SITE_FACING_YAW_NEG_Z - Math.PI
const SIN_R = Math.sin(SITE_ROTATION_Y)
const COS_R = Math.cos(SITE_ROTATION_Y)

function siteLocalToWorld(x: number, y: number, z: number): [number, number, number] {
  const r = (v: number) => Math.round(v * 1000) / 1000
  return [r(SITE_CENTER[0] + x * COS_R + z * SIN_R), r(SITE_CENTER[1] + y), r(SITE_CENTER[2] - x * SIN_R + z * COS_R)]
}

export const TIANYUAN_SITE: TianyuanSiteConfig = {
  shopId: 'shop_sanduo_tianyuan_mifen',
  displayName: '田源米粉（三多路店）',
  realAddress: '广西壮族自治区桂林市秀峰区三多路28号',
  position: SITE_CENTER,
  triggerPos: siteLocalToWorld(1.1, 0, 8.4),
  rotationY: SITE_ROTATION_Y,
  facingYawNegZ: SITE_FACING_YAW_NEG_Z,
  forwardWorld: [SIN_R, 0, COS_R],
  teleportPos: siteLocalToWorld(1.1, 0, 8.9),
  teleportLookAt: siteLocalToWorld(1.1, 1.6, 5.5),
}
