// 记录真正画出的帧间隔。用固定容量的环避免热路径搬移数组，读取时才排序。
const CAPACITY = 4096
export const WINDOW_MS = 10_000

export function frameWindow() {
  const times = new Float64Array(CAPACITY)
  const values = new Float64Array(CAPACITY)
  const sorted = new Float64Array(CAPACITY)
  let start = 0,
    count = 0,
    over50 = 0
  function drop() {
    if (values[start] > 50) over50--
    start = (start + 1) % CAPACITY
    count--
  }
  return {
    reset() {
      start = count = over50 = 0
    },
    add(now: number, ms: number) {
      if (!(ms > 0) || !Number.isFinite(ms)) return
      while (count && (count === CAPACITY || now - times[start] >= WINDOW_MS)) drop()
      const i = (start + count) % CAPACITY
      times[i] = now
      values[i] = ms
      count++
      if (ms > 50) over50++
    },
    summary() {
      for (let i = 0; i < count; i++) sorted[i] = values[(start + i) % CAPACITY]
      const a = sorted.subarray(0, count).sort()
      const slow = Math.ceil(count / 100)
      let sum = 0
      for (let i = count - slow; i < count; i++) sum += a[i]
      return {
        samples: count,
        low1Fps: count >= 100 ? (1000 * slow) / sum : null,
        p99Ms: count ? a[Math.ceil(0.99 * count) - 1] : null,
        maxMs: count ? a[count - 1] : null,
        over50,
      }
    },
  }
}
