// Shared helpers of the connectivity audit: rounding and clustering of sample points into runs.
export const r2 = v => Math.round(v * 100) / 100
export const r1 = v => Math.round(v * 10) / 10

/** Group sample points into runs: points closer than `link` m join. Deterministic (input order). */
export function cluster(points, link) {
  const parent = points.map((_, i) => i)
  const find = a => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]]
      a = parent[a]
    }
    return a
  }
  const cell = new Map(),
    key = (x, z) => `${Math.floor(x / link)},${Math.floor(z / link)}`
  points.forEach((p, i) => {
    const cx = Math.floor(p.x / link),
      cz = Math.floor(p.z / link)
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        for (const j of cell.get(`${cx + dx},${cz + dz}`) ?? []) {
          const q = points[j]
          if ((p.x - q.x) ** 2 + (p.z - q.z) ** 2 <= link * link) {
            const a = find(i),
              b = find(j)
            if (a !== b) parent[Math.max(a, b)] = Math.min(a, b)
          }
        }
    const k = key(p.x, p.z)
    if (!cell.has(k)) cell.set(k, [])
    cell.get(k).push(i)
  })
  const groups = new Map()
  points.forEach((p, i) => {
    const r = find(i)
    if (!groups.has(r)) groups.set(r, [])
    groups.get(r).push(p)
  })
  return [...groups.values()]
}
