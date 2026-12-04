/**
 * 南太平洋 · R2b 过渡实现（LegacyLandAdapter）：函数体自原 prototype-zones.ts「南太平洋」段原样搬出，坐标 / 招牌零改动。
 */
import { MLD_SITES } from '../../../contract.ts'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { WARM, WHITE, frontToRoad, gable, glow, hip, place, shade, win, winRow, type ParkBuild } from '../../kits/legacy.ts'
import { pacificRides } from './rides.ts'
import { rideHeightK } from '../../life/ride-phase.ts'

export const pacificLegacy: LegacyLandAdapter = { land: 'pacific', build: (b: ParkBuild) => southPacific(b) }

// ── 南太平洋 ────────────────────────────────────────────────────────────

/** 白墙薄荷绿顶南洋礼堂。 */
function islandHall(b: ParkBuild): void {
  const s = MLD_SITES.islandHall
  // R1b-6 L2 地标竖向夸张 k（招牌字只抬位不拉伸）
  const p = place(b, 'pacific', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd), undefined, rideHeightK('islandHall'))
  const k = p.k
  k.block(0xd8d2c4, s.hw * 2 + 0.6, 0.6, s.hd * 2 + 0.6, 0, -0.1, 0)
  k.block(WHITE, s.hw * 2 - 2, 5, s.hd * 2 - 2.4, 0, 0.5, -0.4)
  for (let i = 0; i < 6; i++) k.cyl(WHITE, 0.28, 0.28, 4.6, 8, -s.hw + 1.4 + i * ((s.hw * 2 - 2.8) / 5), 0.5, s.hd - 0.5)
  hip(k, 0x8fd8b8, s.hw * 2 + 1.2, s.hd * 2 + 1.0, 4.4, 0, 5.1, 0, 0, 6)
  k.box(0x6ab89a, s.hw * 2 + 1.3, 0.2, s.hd * 2 + 1.1, 0, 5.05, 0)
  winRow(p, 5, 11, 2.6, s.hd - 1.58, 1.0, 1.8)
  glow(p, 0, 4.2, s.hd + 0.2, WARM, 1.2)
  shade(p, s.hw * 2 + 2, s.hd * 2 + 2)
  // R1b-6b：南洋礼堂夸张 —— 前坡 3 只薄荷老虎窗、檐下白色姜饼花边、柱间白栏回廊（pacific_bungee_baidu_07 / _09）
  const slope = Math.atan2(4.4, s.hd + 0.5)
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * (s.hw * 0.6)
    const dz = s.hd * 0.35
    const dy = 5.1 + (s.hd + 0.5 - dz) * Math.tan(slope) - 0.3
    k.block(WHITE, 1.6, 1.3, 1.2, x, dy, dz)
    win(p, x, dy + 0.62, dz + 0.61, 0.9, 0.8)
    gable(k, 0x8fd8b8, 1.6, 1.2, 0.7, x, dy + 1.3, dz, 0, 0.18)
  }
  for (let i = 0; i < Math.round(s.hw * 2 / 0.7); i++) {
    const x = -s.hw + 0.35 + i * 0.7
    k.box(WHITE, 0.08, 0.36, 0.08, x, 4.92, s.hd - 0.2)
    k.ball(WHITE, 0.09, x, 4.7, s.hd - 0.2, 5, 3)
  }
  for (let i = 0; i < 5; i++) {
    const x0 = -s.hw + 1.4 + i * ((s.hw * 2 - 2.8) / 5)
    const x1 = x0 + (s.hw * 2 - 2.8) / 5
    if (i === 2) continue
    for (let j = 1; j < 5; j++) k.block(WHITE, 0.08, 0.9, 0.08, x0 + ((x1 - x0) * j) / 5, 0.5, s.hd - 0.5)
    k.box(WHITE, x1 - x0, 0.1, 0.12, (x0 + x1) / 2, 1.4, s.hd - 0.5)
  }
}

/** R1b-6b：地标层（蹦极跳 / 飞艇冲浪 / 破浪过山车 / 镭射战船 / 南洋礼堂），由 build.ts 调用。 */
export function pacificLandmarks(b: ParkBuild): void {
  southPacific(b)
}

function southPacific(b: ParkBuild): void {
  pacificRides(b)
  islandHall(b)
}

