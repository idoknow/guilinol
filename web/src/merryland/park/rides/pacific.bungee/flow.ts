/**
 * 蹦极跳（pacific.bungee）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：塔脚站台（含入口 / 出口台阶）的**压缩后**位置。塔位 = MLD_SITES.bungee 压缩后 (79.60, 44.20)，
 *   塔体 place 中心 (80.71, 44.66)、朝向 BG_RY = 67.5°；站台局部 x −3.5…3.3、z −3.0…4.7（平台 5.9×6.8 + 入口台阶到 z 4.7），
 *   取中心局部 (−0.1, 0.85) → (81.46, 45.08)，hw 3.7 / hd 4.15。笼 / 绳 / 跳客悬空（最低点离台面 ≈ 2.3 m），
 *   地面运动包络不超过站台；塔后拉索锚墩是独立基础，不属站台。WIP 的 (70.9, 40.6) 偏到 10 m 外，已改。
 * - stations：湖边回收艇码头（`pacific/rides.ts` pierX 99.6 + 2.5 = 102.1，pierZ 58.3，甲板 5.0×1.6），
 *   与塔脚站台不连通；下客点落在码头，出口从码头岸端出。
 * - load：上客点在入口台阶内侧的平台上（塔局部 x 1.2、z 3.4）；登上后框架缓入塔顶跳台 / 笼。
 * - unload：码头西端岸侧（100.4, 58.3，非水面）；回收艇把跳客送回来后在此下客。
 * - exit：码头岸端园路（97.5, 58.3）；出口闸在路缘内，单向出。
 * - 座位：片区 `lands/pacific/rides.ts` 按 ./seat.ts 的槽位横移量分两座（capacity 2），本文件不覆盖；
 *   相机第一人称，环绕 7 m（跳台 + 笼 + 绳，6 m 会钻进笼壁）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 81.46, z: 45.08, hw: 3.7, hd: 4.15, rot: 1.1781 },
  stations: [{ x: 101.2, z: 58.3, hw: 3.0, hd: 1.5 }],
  load: [84.3, 44.8],
  unload: [100.4, 58.3],
  exit: [97.5, 58.3],
  camera: { mode: 'first', eyeY: 0, orbitM: 7 },
}

export default flow
