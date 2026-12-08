// 近景细模名额分配（docs/trees.md「三级 LOD」§合批上限）。
// 近景每个树种占一个 InstancedMesh 批次，同屏最多 MAX 个树种能用细模；其余树种即使在近景距离内也降为 LOD1 中景原型。
// 名额按「在画面上有多大」给：每棵近景树贡献 scale² / max(d², MIN_D2)（≈ 投影面积），按树种求和取前 MAX 个。
// 这样站在跟前的一棵少数树种能拿到细模，不会被远处成排的多数树种挤成一坨；上一轮已有名额的树种权重乘 STICKY，
// 两个树种权重相近时不会随镜头微动来回换模型。

/** 距离平方下限（m²）：贴脸的树不会因为 d→0 权重爆表 */
export const MIN_D2 = 16
/** 已占名额的树种权重放大倍数（滞回，防止边界附近反复切换细模 / 中景） */
export const STICKY = 1.35

/** 一棵近景树对其树种的权重 */
export function nearWeight(scale: number, distanceSq: number): number {
  return (scale * scale) / Math.max(distanceSq, MIN_D2)
}

/**
 * 给近景树种排名额。weights[k] 为树种 k 本轮近景树权重之和（0 = 本轮近景没有这个树种）。
 * held[k] 为上一轮是否持有名额。返回本轮持有名额的树种（写回 held，复用数组不分配）。
 */
export function pickNearSpecies(weights: ArrayLike<number>, held: boolean[], max: number, order: number[]): boolean[] {
  const n = weights.length
  order.length = 0
  for (let k = 0; k < n; k++) if (weights[k] > 0) order.push(k)
  const score = (k: number) => weights[k] * (held[k] ? STICKY : 1)
  order.sort((a, b) => score(b) - score(a) || a - b)
  for (let k = 0; k < n; k++) held[k] = false
  for (let i = 0; i < order.length && i < max; i++) held[order[i]] = true
  return held
}
