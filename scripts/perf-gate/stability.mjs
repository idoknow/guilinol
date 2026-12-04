import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {compare, limits} from './compare.mjs'

const files = process.argv.slice(2)
assert.equal(files.length, 3, 'Pass three JSON reports for the same build')
const reports = await Promise.all(files.map(async file => JSON.parse(await readFile(file, 'utf8'))))
for (const report of reports) {
  assert.equal(report.sha, reports[0].sha, 'Stability needs the same build')
  compare(reports[0], report)
}
console.log('| 路线 | 指标 | 三次实测 | 极差 / 最小值 |\n|---|---|---|---:|')
for (const route of ['walk', 'drive', 'fly']) {
  for (const metric of Object.keys(limits)) {
    const values = reports.map(report => report.routes[route][metric])
    const min = Math.min(...values), max = Math.max(...values)
    const spread = max === min ? 0 : (max - min) / min
    const percent = Number.isFinite(spread) ? (spread*100).toFixed(1) + '%' : '从 0 上升'
    console.log('| ' + [route, metric, values.map(value => value.toFixed(2)).join(' / '), percent].join(' | ') + ' |')
    if (spread >= .05) process.exitCode = 1
  }
}
