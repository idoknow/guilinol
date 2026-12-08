#!/usr/bin/env node
// 代码风格与大文件检查（IDOK-1128）：只拦新问题，不要求全仓先格式化。
//
// 对比 base（默认 origin/main 的分叉点）和当前工作区里改动过的 JS/TS 文件：
//   1. 格式：新文件、或 base 里本来已经符合 Biome 格式的文件，改完必须仍然符合；
//      旧的未格式化文件只提示，不拦（拆分或重写时顺手 `npx biome format --write <文件>`）。
//   2. lint：每个文件的 Biome lint 诊断数（按规则计）不能比 base 多。
//   3. 大文件（AGENTS.md 规则 6）：超过 1500 行的文件行数不能变多。
//      确需例外时 PR 加标签 `large-file-ok`（CI 传入 ALLOW_LARGE_FILE=1），并在描述里写原因。
//
// 用法：node scripts/check-style.mjs [--base <ref>] [文件...]
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export const LARGE_FILE_LINES = 1500
const EXT = /\.(?:[cm]?js|[cm]?ts)$/
const SKIP = /^(?:node_modules|dist|public|third_party|captures|private)\//

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const biome = join(root, 'node_modules', '@biomejs', 'biome', 'bin', 'biome')
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 256 << 20})

function parseArgs(argv) {
  let base = process.env.STYLE_BASE || ''
  const files = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') base = argv[++i]
    else files.push(argv[i])
  }
  return {base, files}
}

function resolveBase(ref) {
  const want = ref || 'origin/main'
  try {
    return git('merge-base', want, 'HEAD').trim()
  } catch {
    return git('rev-parse', want).trim()
  }
}

function changedFiles(base) {
  // 已提交 + 未提交的改动都算，方便本地提交前自查。
  const out = git('diff', '--name-only', '--diff-filter=AMR', base, '--')
  const untracked = git('ls-files', '--others', '--exclude-standard')
  return [...new Set([...out.split('\n'), ...untracked.split('\n')])].filter(f => f && EXT.test(f) && !SKIP.test(f))
}

function baseContent(base, file) {
  try {
    return execFileSync('git', ['show', `${base}:${file}`], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 << 20,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    return null
  }
}

const countLines = text => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0))

/** Run Biome once over a directory of copied files; returns per-file {format, lint: Map<rule, n>}. */
function biomeReport(dir, files) {
  const config = JSON.parse(readFileSync(join(root, 'biome.json'), 'utf8'))
  delete config.$schema
  config.vcs = {enabled: false}
  delete config.files
  writeFileSync(join(dir, 'biome.json'), JSON.stringify(config))
  let stdout
  try {
    stdout = execFileSync(process.execPath, [biome, 'check', '--reporter=json', '--max-diagnostics=none', ...files], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 256 << 20,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (error) {
    stdout = error.stdout
    if (!stdout) throw error
  }
  const report = new Map(files.map(f => [f, {format: true, lint: new Map(), messages: []}]))
  for (const d of JSON.parse(stdout).diagnostics) {
    const file = typeof d.location?.path === 'string' ? d.location.path : d.location?.path?.file
    const entry = report.get(file?.replace(/\\/g, '/'))
    if (!entry) continue
    if (d.category === 'format') entry.format = false
    else if (d.category?.startsWith('lint/')) {
      entry.lint.set(d.category, (entry.lint.get(d.category) || 0) + 1)
      entry.messages.push(`${file}:${d.location?.start?.line ?? '?'} ${d.category} ${d.message}`)
    }
  }
  return report
}

function main() {
  const {base: baseRef, files: explicit} = parseArgs(process.argv.slice(2))
  const base = resolveBase(baseRef)
  const files = explicit.length ? explicit.filter(f => EXT.test(f)) : changedFiles(base)
  if (!files.length) {
    console.log('check-style: 没有改动的 JS/TS 文件')
    return 0
  }
  const tmp = mkdtempSync(join(tmpdir(), 'glol-style-'))
  const errors = []
  const notes = []
  try {
    const headDir = join(tmp, 'head')
    const baseDir = join(tmp, 'base')
    const baseFiles = []
    const texts = new Map()
    for (const file of files) {
      const head = readFileSync(join(root, file), 'utf8')
      const old = baseContent(base, file)
      texts.set(file, {head, old})
      mkdirSync(dirname(join(headDir, file)), {recursive: true})
      writeFileSync(join(headDir, file), head)
      if (old !== null) {
        mkdirSync(dirname(join(baseDir, file)), {recursive: true})
        writeFileSync(join(baseDir, file), old)
        baseFiles.push(file)
      }
    }
    const headReport = biomeReport(headDir, files)
    const baseReport = baseFiles.length ? biomeReport(baseDir, baseFiles) : new Map()

    for (const file of files) {
      const {head, old} = texts.get(file)
      const now = headReport.get(file)
      const was = baseReport.get(file)
      // 1. 格式
      if (!now.format) {
        if (!was || was.format)
          errors.push(`${file}: 未按 Biome 格式化（新文件或原本已格式化的文件），运行 npx biome format --write ${file}`)
        else notes.push(`${file}: 旧文件尚未格式化（不拦；拆分或整体改写时请格式化）`)
      }
      // 2. lint：按规则比较数量
      const added = []
      for (const [rule, n] of now.lint) {
        const before = was?.lint.get(rule) || 0
        if (n > before) added.push(`${rule} ${before} → ${n}`)
      }
      if (added.length) {
        errors.push(`${file}: 新增 lint 问题：${added.join('；')}`)
        for (const m of now.messages.filter(m => added.some(a => m.includes(` ${a.split(' ')[0]} `))).slice(0, 10))
          errors.push(`    ${m}`)
      }
      // 3. 大文件
      const lines = countLines(head)
      const before = old === null ? 0 : countLines(old)
      if (lines > LARGE_FILE_LINES && lines > before) {
        const msg = `${file}: ${before} → ${lines} 行，超过 ${LARGE_FILE_LINES} 行的文件不能再变长（AGENTS.md 规则 6：先按系统拆分）`
        if (process.env.ALLOW_LARGE_FILE === '1') notes.push(`${msg}（已用 large-file-ok 放行）`)
        else errors.push(msg)
      }
    }
  } finally {
    rmSync(tmp, {recursive: true, force: true})
  }
  for (const n of notes) console.log(`note: ${n}`)
  if (errors.length) {
    for (const e of errors) console.error(e.startsWith('    ') ? e : `error: ${e}`)
    if (process.env.GITHUB_ACTIONS)
      for (const e of errors.filter(e => !e.startsWith('    '))) console.log(`::error file=${e.split(':')[0]}::${e}`)
    return 1
  }
  console.log(`check-style: ${files.length} 个文件通过（base ${base.slice(0, 8)}）`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(biome)) {
    console.error('check-style: 找不到 Biome，先运行 npm ci')
    process.exit(2)
  }
  process.exit(main())
}
