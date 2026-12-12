// 指针媒体查询 → 输入模式作用域（input-mode-media.ts）单测：npm run test:unit
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {inputModeMedia, scopeQuery, scopeSelector, splitMediaList} from './input-mode-media.ts'

const dir = path.dirname(fileURLToPath(import.meta.url))
const src = path.resolve(dir, '..')
// postcss 是 vite 的直接依赖：从 vite 的位置解析，不另装
const postcss = createRequire(createRequire(import.meta.url).resolve('vite'))('postcss')
const run = css => postcss([inputModeMedia()]).process(css, {from: undefined}).css
const squash = css =>
  css
    .replace(/\s+/g, ' ')
    .replace(/\s*([{},])\s*/g, '$1')
    .trim()

test('查询分类：触屏 / 电脑 / 无关', () => {
  assert.deepEqual(scopeQuery('(pointer:coarse) and (not (any-pointer:fine))'), {
    mode: 'touch',
    rest: '',
    query: '(pointer:coarse) and (not (any-pointer:fine))',
  })
  assert.equal(
    scopeQuery('(pointer: coarse) and (not (any-pointer: fine)) and (max-height: 500px)').rest,
    '(max-height: 500px)',
  )
  assert.equal(scopeQuery('(hover:none) and (pointer:coarse) and (not (any-pointer:fine))').rest, '')
  assert.equal(scopeQuery('(pointer:coarse)').mode, 'touch')
  assert.deepEqual(
    [scopeQuery('(hover: hover) and (pointer: fine)').mode, scopeQuery('(hover: hover) and (pointer: fine)').rest],
    ['desktop', ''],
  )
  assert.equal(scopeQuery('(pointer: fine) and (max-width: 1100px)').rest, '(max-width: 1100px)')
  assert.equal(
    scopeQuery('only screen and (pointer:coarse) and (max-width:600px)').rest,
    'only screen and (max-width:600px)',
  )
  // 只有悬停、或带顶层 not / or 的查询不动
  assert.equal(scopeQuery('(hover:hover)').mode, null)
  assert.equal(scopeQuery('not all and (pointer:coarse)').mode, null)
  assert.equal(scopeQuery('(pointer:coarse) or (max-width:500px)').mode, null)
  assert.deepEqual(splitMediaList('(max-width:560px),(pointer:coarse) and (not (any-pointer:fine))'), [
    '(max-width:560px)',
    '(pointer:coarse) and (not (any-pointer:fine))',
  ])
})

test('选择器前缀：:where 不加优先级，html / :root 开头的接在后面', () => {
  assert.equal(scopeSelector('.hud-me', 'touch'), ':where(html[data-input-mode="touch"]) .hud-me')
  assert.equal(scopeSelector(':root', 'touch'), ':root:where([data-input-mode="touch"])')
  assert.equal(scopeSelector(':root body>output', 'touch'), ':root:where([data-input-mode="touch"]) body>output')
  assert.equal(
    scopeSelector('html[data-input-mode="touch"] .hotbar', 'touch'),
    'html:where([data-input-mode="touch"])[data-input-mode="touch"] .hotbar',
  )
  assert.equal(scopeSelector('html-like .x', 'desktop'), ':where(html[data-input-mode="desktop"]) html-like .x')
  const once = scopeSelector('.x', 'touch')
  assert.equal(scopeSelector(once, 'touch'), once)
})

test('整块改写：只剩指针条件时拆掉 @media，其余条件保留，逗号列表拆开', () => {
  assert.equal(
    squash(run('@media (pointer:coarse) and (not (any-pointer:fine)){:root{--ui-h:42px}.a,.b{top:1px}}')),
    ':root:where([data-input-mode="touch"]){--ui-h:42px}:where(html[data-input-mode="touch"]) .a,:where(html[data-input-mode="touch"]) .b{top:1px}',
  )
  assert.equal(
    squash(run('@media (pointer:coarse) and (not (any-pointer:fine)) and (max-height:500px){.a{top:1px}}')),
    '@media (max-height:500px){:where(html[data-input-mode="touch"]) .a{top:1px}}',
  )
  assert.equal(
    squash(run('@media (max-width:560px),(pointer:coarse) and (not (any-pointer:fine)){.a{top:1px}}')),
    '@media (max-width:560px){.a{top:1px}}:where(html[data-input-mode="touch"]) .a{top:1px}',
  )
  assert.equal(
    squash(
      run(
        '@media (pointer:coarse) and (not (any-pointer:fine)) and (max-height:500px),(pointer:coarse) and (not (any-pointer:fine)) and (min-width:700px){.a{top:1px}}',
      ),
    ),
    '@media (max-height:500px),(min-width:700px){:where(html[data-input-mode="touch"]) .a{top:1px}}',
  )
  assert.equal(
    squash(run('@media (hover:hover) and (pointer:fine){.a:hover{color:red}}')),
    ':where(html[data-input-mode="desktop"]) .a:hover{color:red}',
  )
  // 与输入模式无关的查询、只有悬停的查询原样不动
  const keep = '@media (max-width:520px){.a{top:1px}}@media (hover:hover){.a:hover{color:red}}'
  assert.equal(run(keep), keep)
  // 关键帧不加前缀
  assert.equal(
    squash(run('@media (pointer:coarse){@keyframes k{from{opacity:0}to{opacity:1}}.a{animation:k 1s}}')),
    '@keyframes k{from{opacity:0}to{opacity:1}}:where(html[data-input-mode="touch"]) .a{animation:k 1s}',
  )
})

test('全仓 CSS 改写后不剩 pointer 媒体查询，且仍能解析', () => {
  const files = []
  const walk = d => {
    for (const e of readdirSync(d, {withFileTypes: true})) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.css')) files.push(p)
    }
  }
  walk(src)
  assert.ok(files.length > 50, `只找到 ${files.length} 个 CSS`)
  let rewritten = 0
  for (const file of files) {
    const css = readFileSync(file, 'utf8')
    const out = run(css)
    if (out !== css) rewritten++
    const left = []
    postcss.parse(out).walkAtRules(/^media$/i, at => {
      if (/(^|[^-])pointer\s*:/i.test(at.params)) left.push(at.params)
    })
    assert.deepEqual(left, [], `${path.relative(src, file)} 还剩指针媒体查询`)
  }
  assert.ok(rewritten >= 40, `只改写了 ${rewritten} 个文件`)
})
