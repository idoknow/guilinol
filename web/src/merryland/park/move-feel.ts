/**
 * 园区步行手感：与主城步行同档（web/src/walk/config.ts walkConfig + wet-bluestone-slip.ts 干地口径）。
 *
 * 旧版用指数逼近（起步 12/s、松手 19.2/s、转身 12/s）：走路起步 0.19 s 才到 90%、跑步松手滑 0.47 m、
 * 转身比主城慢一倍，手感「拖泥带水」「飘」。现改为主城同款线性加减速 + 侧向抓地 + 反向加力：
 * - 起步：50 m/s²（跑 9 m/s 0.18 s 到顶，走 1.65 m/s 两帧到顶）
 * - 松手：135 m/s²（跑步滑 0.30 m、走路 1 cm）
 * - 侧向抓地 220 m/s²（变向不漂移）；反向输入按 2.2 倍刹车力先刹停再起步（不原地打滑）
 * - 身体转向：24.33/s 指数跟随（同主城 tick-present.ts）
 * 纯函数：单测与无头对比脚本直接调用。
 */

export const MLD_FEEL = {
  /** 起步加速度（m/s²）。 */
  accel: 50,
  /** 松手减速度（m/s²）。 */
  decel: 135,
  /** 侧向抓地（m/s²）：横向速度分量每秒最多消掉这么多。 */
  grip: 220,
  /** 反向输入时的刹车倍率（× decel）。 */
  pivotBoost: 2.2,
  /** 身体朝向跟随速率（1/s，指数）。 */
  turnRate: 24.33,
  /** 低于这个速度且没输入直接停住（m/s）。 */
  rest: 0.08,
} as const

/** 一步速度积分：wishX / wishZ = 期望速度向量（m/s，已乘输入幅度与档位上限）；input = 输入幅度 [0, 1]。结果写回 out。 */
export function stepFeel(
  vx: number,
  vz: number,
  wishX: number,
  wishZ: number,
  input: number,
  dt: number,
  out: {vx: number; vz: number},
): void {
  const f = MLD_FEEL
  const tgt = Math.hypot(wishX, wishZ)
  if (input <= 1e-3 || tgt <= 1e-6) {
    const cur = Math.hypot(vx, vz)
    const drop = f.decel * dt
    if (cur <= drop || cur < f.rest) {
      out.vx = 0
      out.vz = 0
      return
    }
    const k = (cur - drop) / cur
    out.vx = vx * k
    out.vz = vz * k
    return
  }
  const dx = wishX / tgt
  const dz = wishZ / tgt
  let along = vx * dx + vz * dz
  let latX = vx - along * dx
  let latZ = vz - along * dz
  const lat = Math.hypot(latX, latZ)
  const latDrop = f.grip * dt
  if (lat <= latDrop) {
    latX = 0
    latZ = 0
  } else {
    const k = (lat - latDrop) / lat
    latX *= k
    latZ *= k
  }
  if (along < 0) along = Math.min(tgt, along + f.decel * f.pivotBoost * dt)
  else if (along < tgt) along = Math.min(tgt, along + f.accel * dt)
  else if (along > tgt) along = Math.max(tgt, along - f.decel * dt)
  out.vx = dx * along + latX
  out.vz = dz * along + latZ
}

/** 身体朝向跟随（heading 系弧度，diff = 已折到 (−π, π] 的目标差）：返回本帧转过的角度。 */
export function turnStep(diff: number, dt: number): number {
  return diff * (1 - Math.exp(-MLD_FEEL.turnRate * dt))
}
