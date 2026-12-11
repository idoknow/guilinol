// @frame plan
/**
 * 破浪过山车中心线（L0 纯数据，可单测）：闭合 CatmullRom（向心）控制点 [x, 轨面 y, z]，园区规划系米制。
 *
 * 走向：站台（z 88，向东出站）→ 东端 U 形回头弯（越主路 31 东段）→ 沿湖南岸向西链条提升（≈ 47°）
 * → 坡顶（视廊 anchors `lakeshore-coaster` 指向此处，轨面 31.5 m）→ 转弯首降（西 → 北）贴湖面「破浪」→ 上岛爬升
 * → 岛上驼峰改零重力翻滚（360°，COASTER_ROLL）→ 东端右回头 → 湖心贴水第二次破浪 → 直接冲进垂直回环（COASTER_LOOP，
 * 回旋线式水滴环：底半径 10 m、顶半径 3.6 m、环高 13.6 m，出环侧移 2.6 m）→ 左转南行从首降下方穿过 → 越主路 32 → 进站。
 * 站台轨面抬高 2.6 m（站房台阶上台），越园路处轨面 ≥ 3.6 m。
 */
export type CoasterPt = readonly [number, number, number]

/** 站台轨面高（相对地面 0）。 */
export const COASTER_STATION_Y = 2.6
/** 站台直段（向东）：起点 / 终点 x（z = COASTER_STATION_Z）。 */
export const COASTER_STATION_Z = 88
export const COASTER_STATION_X: readonly [number, number] = [149, 167]
/** 链条提升段（向西）：起止 x（z ≈ 66.5）。 */
export const COASTER_LIFT_X: readonly [number, number] = [171, 147]

/**
 * 垂直回环（回旋线式水滴环）：入环最低点 at、行进方向 dir（水平单位向量）、出环侧移 drift（向 +z，出入两股轨错开）。
 * 切向角 θ 0 → 2π，曲率半径 r(θ) = A + B cos θ（底 A + B = 10 m、顶 A − B = 3.6 m）：
 * u(θ) = A sin θ + B(θ / 2 + sin 2θ / 4)，v(θ) = A(1 − cos θ) + B sin²θ / 2；环高 2A，出环点在入环点前 Bπ。
 */
export const COASTER_LOOP = { at: [153.2, 1.7, 57.6] as const, dir: [-1, 0] as const, A: 6.8, B: 3.2, drift: 2.6, n: 16 } as const

function loopPts(): CoasterPt[] {
  const { at, dir, A, B, drift, n } = COASTER_LOOP
  const out: CoasterPt[] = []
  for (let j = 0; j <= n; j++) {
    const th = (j / n) * Math.PI * 2
    const u = A * Math.sin(th) + B * (th / 2 + Math.sin(2 * th) / 4)
    const v = A * (1 - Math.cos(th)) + (B * Math.sin(th) ** 2) / 2
    const w = (drift * (th - Math.sin(th))) / (Math.PI * 2)
    // 侧向 = dir 左手垂直（dir = −x 时侧移朝 +z）
    out.push([at[0] + dir[0] * u - dir[1] * w, at[1] + v, at[2] + dir[1] * u + -dir[0] * w])
  }
  return out
}

export const COASTER_PTS: readonly CoasterPt[] = [
  // 站台（向东）
  [149, 2.6, 88],
  [153.5, 2.6, 88],
  [158, 2.6, 88],
  [162.5, 2.6, 88],
  [167, 2.6, 88],
  // 东端回头弯（左转向北再向西，最东 x ≈ 178，让开民俗广场）
  [172, 2.8, 87.4],
  [175.6, 3.2, 84.6],
  [177.6, 3.8, 79.8],
  [177.2, 4.4, 74.4],
  [174.8, 5.0, 69.6],
  [171.4, 5.8, 67],
  // 链条提升（向西，≈ 47°）
  [168, 9.0, 66.5],
  [162, 15.4, 66.5],
  [156, 21.8, 66.5],
  [150.5, 27.7, 66.5],
  // 坡顶
  [147, 30.9, 66.5],
  [144.5, 31.5, 66.3],
  // 转弯首降（西 → 北，坡底贴湖面第一次破浪；整条线留在 x ≥ 130，让开蹦极吊点 / 回收艇浮标圈）
  [141.5, 29.8, 65.8],
  [138.2, 24.5, 64.6],
  [135.4, 17, 62.4],
  [133.2, 9.5, 59],
  [131.8, 4, 54.8],
  [131.4, 1.6, 50],
  // 上岛爬升（北 → 东）
  [132.4, 3.2, 45],
  [135, 6.4, 41.2],
  [139, 9.6, 38.8],
  // 岛上驼峰（向东，失重）
  [143.5, 12.2, 38.2],
  [148, 10.6, 38.6],
  [152, 8.0, 39.4],
  // 东端右回头（向南再向西）
  [157, 7.0, 40.8],
  [161.8, 6.6, 43.6],
  [164.4, 6.2, 48],
  [164, 5.6, 52.6],
  [160.8, 4.6, 56],
  // 湖心贴水（向西，第二次破浪）→ 直接入环
  [158.2, 2.6, 57.2],
  [155.6, 1.6, 57.5],
  // 垂直回环（向西；loopPts 生成，首点 = 入环最低点）
  ...loopPts(),
  // 出环左转南行（8 字交叉：从首降下方穿过），越主路 32 进站
  [140.6, 2.0, 61.0],
  [138.2, 2.7, 63.0],
  [136.8, 3.4, 66.4],
  [136.4, 3.8, 71],
  [136.8, 4.2, 76],
  [138.6, 4.4, 80.6],
  [141.8, 4.2, 84.6],
  [145.2, 3.1, 87.7],
]

/** 回环首 / 末控制点序号（入环最低点 / 出环最低点）。 */
/** (x, z) 到轨面 y < maxY 那些中心线段（控制点折线）的最近水平距离（m）；别的片区手种树避让低段轨道用。 */
export function coasterLowDist(x: number, z: number, maxY: number): number {
  let best = Infinity
  const n = COASTER_PTS.length
  for (let i = 0; i < n; i++) {
    const [ax, ay, az] = COASTER_PTS[i]
    const [cx, cy, cz] = COASTER_PTS[(i + 1) % n]
    if (Math.min(ay, cy) >= maxY) continue
    const dx = cx - ax
    const dz = cz - az
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / Math.max(1e-9, dx * dx + dz * dz)))
    best = Math.min(best, Math.hypot(ax + dx * k - x, az + dz * k - z))
  }
  return best
}

export const COASTER_LOOP_K: readonly [number, number] = (() => {
  const k0 = COASTER_PTS.findIndex(p => p[0] === COASTER_LOOP.at[0] && p[2] === COASTER_LOOP.at[2])
  return [k0, k0 + COASTER_LOOP.n]
})()
/** 零重力翻滚：岛上驼峰前后控制点序号（翻滚段 = 这两点弧长各外扩 ROLL_PAD）。 */
export const COASTER_ROLL_K: readonly [number, number] = [25, 27]
