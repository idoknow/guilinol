// C-tier workstation proxies from docs/perf-budget.md sections 3.2–3.4.
const caps = [
  ['fps', .5, 55, 'min'], ['frameP95', .5, 22], ['longFrames', .5, 1],
  ['calls', .5, 170], ['calls', .95, 400], ['triangles', .95, 2000000],
  ['textures', .95, 300], ['gpuMiB', 1, 512], ['heapMiB', .95, 900],
]

export function desktopBudget(reports) {
  const rows = []
  function add(route, name, values, p, limit, direction) {
    const sorted = [...values].sort((a,b) => a-b)
    const value = sorted.length && sorted.every(Number.isFinite) ? sorted[Math.ceil(p*sorted.length)-1] : null
    rows.push({route, name, value, limit, direction, pass: value != null && (direction === 'min' ? value >= limit : value <= limit)})
  }
  for (const route of ['walk', 'drive']) {
    const samples = reports.map(r => r.routes[route])
    const windows = samples.flatMap(s => s.windows)
    for (const [key, p, limit, direction] of caps) {
      add(route, key + ' p' + Math.round(100*p), windows.map(w => w?.[key]), p, limit, direction)
    }
    const low = windows.every(w => Number.isFinite(w?.fps)) ? 100*windows.filter(w => w.fps < 20).length/windows.length : null
    add(route, 'fps < 20 窗口 (%)', [low], 1, 5)
    add(route, 'firstFrame (ms) p50', samples.map(s => s.firstMs), .5, 8000)
    add(route, 'playable (ms) p50', samples.map(s => s.playableMs), .5, 30000)
  }
  return rows
}

export function budgetMarkdown(rows) {
  return ['### C 档绝对预算', '', '| 路线 | 指标 | PR | 预算 | 判定 |', '|---|---|---:|---:|---|',
    ...rows.map(r => '| ' + [r.route, r.name, r.value?.toFixed(2) ?? '缺失',
      (r.direction === 'min' ? '≥' : '≤') + r.limit, r.pass ? '通过' : '**失败**'].join(' | ') + ' |')].join('\n')
}
