import {readFile} from 'node:fs/promises'

const path = process.argv[2] ?? 'captures/perf-city/perf-city.json'
const report = JSON.parse(await readFile(path, 'utf8'))
const rows = []
for (const [profile, spots] of Object.entries(report.profiles ?? {})) {
  for (const [spot, result] of Object.entries(spots ?? {})) {
    const counts = result.trafficState?.signalDoubleStops
    if (!counts) continue
    rows.push({profile, spot, controllerGroups: Object.keys(counts).length, secondStops: Object.values(counts).reduce((sum, count) => sum + (Number(count) || 0), 0), counts})
  }
}
if (!rows.length) throw new Error(`No signalDoubleStops found in ${path}; run npm run perf:city on a build with traffic data first`)
console.log(JSON.stringify({timestamp: report.timestamp, build: report.build, rows}, null, 2))
