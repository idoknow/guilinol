// IDOK-1165：从世界包的全城路网抽出公交车队用的小路网 roads/bus-net.json.gz。
//   node scripts/build-bus-network.mjs [世界目录=public/world]
// 内容：公交线路匹配到的路段 + 线路外 3 跳以内、还能接着走的路段（错过路口时绕回线路用）的车道、端点和路口记录；去掉行人数据。
// 浏览器离线跑公交车队时懒加载这份（全城 graph.json.gz 约 5 MB，这份约 0.4 MB），rt 没载全城路网时也可以用。
import fs from 'node:fs'
import path from 'node:path'
import {gunzipSync, gzipSync} from 'node:zlib'
import {matchLine} from '../lib/traffic-core/transit.mjs'
import {buildNetwork, routeLinks} from '../lib/traffic-core/vehicles.mjs'

const world = process.argv[2] ?? 'public/world'
const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
const routes = JSON.parse(fs.readFileSync(new URL('../web/src/bus/routes-data.json', import.meta.url)))
const net = buildNetwork({nodes: graph.nodes, lanes: graph.lanes, junctions: graph.junctions ?? []})

const links = new Set()
for (const route of routes.routes ?? [])
  for (const link of matchLine(net, route.points, {routeLinks}).links) links.add(link)
const line = new Set(links)
const onLine = links.size
// Up to 3 hops off the lines (detours after a missed turn), then prune links that lead nowhere inside the set
// so a detour never ends in a dead end of this subset.
let frontier = [...links]
for (let hop = 0; hop < 3; hop++) {
  const next = []
  for (const link of frontier)
    for (const e of link.succ)
      if (!links.has(e.link)) {
        links.add(e.link)
        next.push(e.link)
      }
  frontier = next
}
for (let changed = true; changed; ) {
  changed = false
  for (const link of links)
    if (!line.has(link) && !link.succ.some(e => links.has(e.link))) {
      links.delete(link)
      changed = true
    }
}

// Lane level: a lane of an included link whose only exits lead outside the set would be a dead end in the
// subset. Pull those exits' links in (a few rounds); lanes still without an exit afterwards are dropped.
// (Pulling in every link a junction record lists as well doubles the file and still leaves stubs; the fleet's
// out-of-view watchdog covers the rest.)
for (let round = 0; round < 4; round++) {
  const add = []
  for (const link of links)
    for (const lane of link.lanes)
      if (lane.out.length && !lane.out.some(c => c.to.link && links.has(c.to.link)))
        for (const c of lane.out) if (c.to.link) add.push(c.to.link)
  if (!add.length) break
  for (const l of add) links.add(l)
}
const deadLanes = new Set()
for (const link of links)
  for (const lane of link.lanes)
    if (!line.has(link) && !lane.out.some(c => c.to.link && links.has(c.to.link))) deadLanes.add(lane.id)

const laneIds = new Set()
const junctionIds = new Set()
for (const link of links)
  for (const lane of link.lanes) {
    if (deadLanes.has(lane.id)) continue
    laneIds.add(lane.id)
    if (lane.junction && !lane.junction.pseudo) junctionIds.add(lane.junction.id)
  }
const junctions = (graph.junctions ?? []).filter(j => junctionIds.has(j.id))
// Junction-internal lanes stay (the box shape); approach/exit lanes of links outside the set are left out —
// buildNetwork skips connectors to missing lanes, so no dead-end stub is created.
for (const j of junctions) for (const i of j.i ?? []) laneIds.add(i)
const lanes = graph.lanes
  .filter(l => laneIds.has(l.id))
  .map(({npcWalks, pedProfiles, pedCrossings, sidewalkFace, ...rest}) => rest)
const nodeIds = new Set(lanes.flatMap(l => [l.from, l.to]))
for (const j of junctions) for (const n of j.n ?? []) nodeIds.add(n)
const nodes = graph.nodes.filter(n => nodeIds.has(n.id))

const out = {v: 1, nodes, lanes, junctions}
const gz = gzipSync(JSON.stringify(out), {level: 9})
fs.writeFileSync(path.join(world, 'roads', 'bus-net.json.gz'), gz)
console.log(
  JSON.stringify({
    lineLinks: onLine,
    links: links.size,
    lanes: lanes.length,
    allLanes: graph.lanes.length,
    junctions: junctions.length,
    kb: Math.round(gz.length / 1024),
  }),
)
