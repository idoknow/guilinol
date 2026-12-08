// IDOK-1161：从完整世界导出全城路口信号方案 → lib/signal-plans.json。
// 联机服务端（公交车队）和 API 服务（运营面板「交通 › 信号」）没有世界数据，读这一份；浏览器读世界包里的同一份方案。
//   node scripts/export-signal-plans.mjs <world>     世界重烘焙（traffic_rules 步骤）后重跑；版本号必须和世界包一致
import fs from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'

const world = process.argv[2] ?? 'public/world'
const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
if (!graph.signalVersion)
  throw Error('世界包没有 signalVersion：先跑 pipeline/traffic_rules.py（是不是用了旧世界包？）')
const groups = new Map()
for (const {node, ...spec} of graph.signals) {
  const entry = groups.get(spec.group)
  if (entry) entry.nodes.push(node)
  else groups.set(spec.group, {nodes: [node], ...spec})
}
const {routes} = JSON.parse(fs.readFileSync('web/src/bus/routes-data.json', 'utf8'))
const known = new Set(graph.signals.map(spec => spec.node))
const missing = [...new Set(routes.flatMap(route => route.signals.map(signal => signal.node)))].filter(
  node => !known.has(node),
)
if (missing.length)
  throw Error(`公交线路经过的这些路口在世界里没有方案（是不是用了只有市中心的开发世界？）：${missing.join(', ')}`)
const plans = [...groups.values()].sort((a, b) => a.group - b.group)
for (const plan of plans) plan.nodes.sort((a, b) => a - b)
fs.writeFileSync('lib/signal-plans.json', `${JSON.stringify({version: graph.signalVersion, plans})}\n`)
console.log(
  `${plans.length} 个路口（${graph.signals.length} 个信号节点），方案版本 ${graph.signalVersion} → lib/signal-plans.json`,
)
