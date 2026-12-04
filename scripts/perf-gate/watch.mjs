import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {compare, limits, markdown} from './compare.mjs'

import {desktopBudget, budgetMarkdown} from './budget.mjs'

const repository = 'idoknow/guilinol'
const root = fileURLToPath(new URL('../../', import.meta.url))
const run = (cmd, args, options = {}) => execFileSync(cmd, args, {cwd: root, encoding: 'utf8', ...options})
const gh = args => run('gh', args)
const api = path => JSON.parse(gh(['api', path]))

export function member(login, request = gh) {
  try {
    request(['api', '--silent', 'orgs/idoknow/members/' + encodeURIComponent(login)])
    return true
  } catch (error) {
    if (String(error.stderr).includes('HTTP 404')) return false
    throw error
  }
}

export function marker(pr) {
  assert.match(pr.head.sha, /^[a-f0-9]{40}$/)
  return '<!-- glol-route-perf-v2 ' + pr.head.sha + ' -->'
}

export function alreadyPosted(comments, login, tag) {
  return comments.some(item => item.user.login === login && item.body.startsWith(tag + '\n'))
}

export function summarize(runs) {
  assert.equal(runs.length, 3)
  const summary = structuredClone(runs[0])
  for (const report of runs) {
    assert.equal(report.sha, summary.sha)
    compare(summary, report)
  }
  const noisy = []
  for (const [route, values] of Object.entries(summary.routes)) {
    for (const metric of Object.keys(limits)) {
      const [min, median, max] = runs.map(r => r.routes[route][metric]).sort((a,b) => a-b)
      values[metric] = median
      if (max > min && (max-min) >= .05*min) noisy.push(route + '/' + metric)
    }
    // Optional systems snapshots are preserved in the per-run files.
    delete values.systems
  }
  return {summary, noisy}
}

async function processPr(number, login, directory, distCache) {
  const endpoint = 'repos/' + repository + '/pulls/' + number
  const pr = api(endpoint)
  if (pr.state !== 'open' || pr.base.ref !== 'main' || !member(pr.user.login)) return
  const tag = marker(pr)
  const posted = () => {
    const pages = JSON.parse(gh(['api','--paginate','--slurp','repos/' + repository + '/issues/' + number + '/comments']))
    return alreadyPosted(pages.flat(), login, tag)
  }
  if (posted()) return
  directory = await mkdtemp(join(directory,'pr-' + number + '-'))
  const results = []
  for (const [side, ref] of [['base','refs/heads/main'],['head','refs/pull/' + number + '/head']]) {
    run('git', ['fetch','--quiet','--no-tags','https://github.com/' + repository + '.git',ref])
    const sha = run('git',['rev-parse','FETCH_HEAD']).trim()
    assert.match(sha, /^[a-f0-9]{40}$/)
    if (side === 'head' && sha !== pr.head.sha) return
    const dist = distCache ? join(distCache, sha) : join(directory, side + '-dist')
    if (!distCache) run('bash', ['scripts/perf-gate/build.sh',root,sha,dist], {stdio:'inherit', env:{...process.env, GLOL_PERF_WORLD:process.env.GLOL_PERF_WORLD ?? join(root,'public/world')}})
    assert.equal(JSON.parse(await readFile(join(dist,'version.json'),'utf8')).sha, sha)
    const runs = []
    for (let round = 1; round <= 3; round++) {
      const out = join(directory, side + '-' + round + '.json')
      run(process.execPath, ['scripts/perf-gate/sample.mjs',dist,out], {stdio:'inherit',timeout:600000})
      runs.push(JSON.parse(await readFile(out, 'utf8')))
    }
    results.push({runs, ...summarize(runs)})
  }
  const latest = api(endpoint)
  if (latest.state !== 'open' || marker(latest) !== tag || latest.base.ref !== 'main' || !member(latest.user.login) || posted()) return
  let budgets = {}
  try { budgets = JSON.parse(await readFile(join(root,'docs/perf/desktop-budget.json'),'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  const [base, head] = results
  const rows = compare(base.summary, head.summary, budgets)
  const absolute = desktopBudget(head.runs)
  const lines = [tag, rows.every(row => row.pass) && absolute.every(row => row.pass) ? '相对与绝对预算通过' : '**性能预算超限或缺少读数**', markdown(base.summary, head.summary, rows), '', '每侧三次取中位数，单路线每次 30 秒。', '', budgetMarkdown(absolute)]
  for (const [index, side] of ['main', 'PR'].entries()) {
    const {runs, noisy} = results[index]
    lines.push('', side + ' 三跑波动 ≥5% 的指标：' + (noisy.join('、') || '无'))
    lines.push('', '| 路线 / 轮次 | tile | 交通车辆 | 行人 | 可见网格 |', '|---|---:|---:|---:|---:|')
    for (const [round, report] of runs.entries()) {
      for (const [route, data] of Object.entries(report.routes)) {
        const {tiles,cars,pedestrians,visibleMeshes} = data.before
        lines.push('| ' + [route + ' / ' + (round+1),tiles,cars,pedestrians,visibleMeshes].join(' | ') + ' |')

      }
    }
    const systems = runs.map(report => Object.fromEntries(Object.entries(report.routes)
      .filter(([,data]) => data.systems != null).map(([route,data]) => [route,data.systems])))
    if (systems.some(round => Object.keys(round).length)) {
      lines.push('', side + ' 分系统耗时（三轮原始读数）', '```json',
        JSON.stringify(systems).replace(/[`@<>]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4,'0')).slice(0,6000), '```')
    }
  }
  const body = join(directory,'report.md')
  await writeFile(body, lines.join('\n') + '\n')
  console.log(gh(['pr','comment',String(number),'-R',repository,'--body-file',body]).trim())
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const {values} = parseArgs({options:{pr:{type:'string'}, 'dist-cache':{type:'string'}, output:{type:'string'}}})
  if (values.pr) assert.match(values.pr, /^[1-9]\d*$/)
  const lock = join(tmpdir(),'idoknow-guilinol-route-perf.lock')
  await mkdir(lock)
  try {
    const login = api('user').login
    const numbers = values.pr ? [Number(values.pr)] : JSON.parse(gh(['api','--paginate','--slurp',
      'repos/' + repository + '/pulls?state=open&base=main&per_page=100'])).flat().map(pr => pr.number)
    const output = resolve(values.output ?? join(tmpdir(),'glol-route-reports'))
    await mkdir(output, {recursive:true})
    for (const number of numbers) {
      try {
        await processPr(number, login, output, values['dist-cache'] && resolve(values['dist-cache']))
      } catch (error) { console.error('PR #' + number, error.message); process.exitCode = 1 }
    }
  } finally { await rm(lock,{recursive:true}) }
}
