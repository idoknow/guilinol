/**
 * 蹦极跳（pacific.bungee）座位与分座常量：capacity 2，同一班次两名玩家 / NPC 在笼内并排。
 *
 * 片区 `lands/pacific/rides.ts` 的座位回调直接读这里的槽位横移量；座位位姿仍由片区 `jumperLocal`（升降笼 / 主绳 / 跳客矩阵）给，
 * 本文件不碰 three，只保证两座分离且都在 1.6 m 宽的笼内（|dx| 0.34 + 肩宽 0.25 < 半宽 0.8，不穿笼壁）。
 * 下客点在湖边回收艇码头（flow.unload），落站阶段由座位回调从塔顶缓降到码头，避免瞬移。
 */
import flow from './flow.ts'

export const BUNGEE_ID = 'pacific.bungee'
/** 同批可坐人数（= spec capacity）。 */
export const BUNGEE_CAPACITY = 2
/** 两座中心离笼中线的横向距离（米，塔局部 x）。 */
export const BUNGEE_SLOT_DX = 0.34
/** 下客码头（与 flow.unload 同源）；座位回调落站时缓降到这里。 */
export const BUNGEE_UNLOAD: readonly [number, number] = flow.unload ?? [100.4, 58.3]
/** 落站缓降时长（秒）。 */
export const BUNGEE_LAND_S = 2.6

/** 槽位 → 塔局部横向偏移：0 左、1 右、之后按 capacity 取模（同批第三人仍落在 0 号座）。 */
export function bungeeSlotDx(slot: number): number {
  const i = Number.isFinite(slot) ? Math.max(0, Math.floor(slot)) : 0
  return (i % BUNGEE_CAPACITY === 0 ? -1 : 1) * BUNGEE_SLOT_DX
}

/** 落站缓降进度 0→1（s 秒，smoothstep，供座位回调与单测）。 */
export function bungeeLandBlend(s: number): number {
  const u = Math.min(1, Math.max(0, s / BUNGEE_LAND_S))
  return u * u * (3 - 2 * u)
}
