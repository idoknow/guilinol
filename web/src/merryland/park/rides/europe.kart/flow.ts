/**
 * D式漂移（europe.kart）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：已核压缩后占地 MLD_SITES.kart = (1.7, 4.1) hw 26 × hd 10（rot 0），就是 kart-build.ts / kart.ts 画赛道的局部系原点
 *   （不是压缩前坐标）。占地本身不是实体（NON_SOLID），整块可走，所以包络 = 占地盒，围合靠站台区 R（占地外扩 1.5 m）的外围栏封死；
 *   场地东西两端本来就有双层轮胎墙（contract.ts kart-tyres）。
 * - load：北墙口内、维修道北沿（局部 (2.8, -9.75)）：候发车停在 z = -8.95（半宽 0.63），龙门在 x = 0，此点站在车旁、不压雨棚柱（北排柱 z = -9.82，x = -12.3 / -8.2 / -4.1 / 4.4）。
 * - unload：维修道北沿再往东（局部 (5.9, -9.7)），出站弯之前、收车位（x ≤ 2.4）之外、离雨棚柱 x = 4.4 ≥ 1.4 m。
 * - exit：北墙外出口点（KART_EXIT = 局部 (10.5, -11.8)），和排队口分开，脱盔后从这里回园路。
 * - 座位：片区 lands/europe/karts.ts 登记的 registerSeat（按 ctx.slot 分座，维修道向西一字排开 6 辆），这里不覆盖。
 * - 相机：第一人称；环绕 6 m（车长 1.95 m，车队在维修道上一字排开，6 m 能看到自己车和前后车）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const K = { x: 1.7, z: 4.1 } as const

const flow: RideFlowConfig = {
  stationBox: { x: K.x, z: K.z, hw: 26, hd: 10, rot: 0 },
  load: [K.x + 2.8, K.z - 9.75],
  unload: [K.x + 5.9, K.z - 9.7],
  exit: [K.x + 10.5, K.z - 11.8],
  camera: { mode: 'first', eyeY: 0, orbitM: 6 },
}

export default flow
