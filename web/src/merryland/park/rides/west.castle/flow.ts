import type { RideFlowConfig } from '../../mods/host.ts'
import { showSeconds } from './program.ts'
import { loadAt, unloadAt } from './seat.ts'

// 进：左翼门楼红幕门（loadAt）；出：最左岩壁拱门（unloadAt）→ 城堡广场东侧园路。
const flow: RideFlowConfig = {
  stationBox: { x: 219.74, z: 55.74, hw: 10.6, hd: 5.6, rot: Math.PI / 4 },
  load: loadAt,
  unload: unloadAt,
  exit: [227.2, 72.6],
  autoUnseatS: 1.2,
  // 一场五个戏法约 76 s，比默认 18–40 s 长：玩家与 NPC 同按整场时长坐满
  rideS: showSeconds,
  camera: { mode: 'first', eyeY: 0, orbitM: 1.5 },
}

export default flow
