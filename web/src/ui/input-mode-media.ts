// 构建期 PostCSS 插件：把「手机 / 电脑」这类指针媒体查询改写成输入模式作用域（web/vite.config.ts 的 css.postcss 挂载）。
//
// 为什么：带手写笔的手机（三星 S Pen、华为 M-Pen 等）和接过蓝牙鼠标 / 键盘的手机会报 any-pointer: fine，
// `(pointer:coarse) and (not (any-pointer:fine))` 在这些手机上不成立；而 input-mode.ts 按手机 UA 判成 touch。
// 两套判定一错开，手机上就成了「触屏分区规则 + 电脑底样式」混搭：小地图变回电脑的 150px、聊天和气血条掉到摇杆上、
// 物品键被挤到拇指区。界面的手机 / 电脑只认 <html data-input-mode>（docs/ui.md），这里在构建时统一改写：
//
//   (pointer:coarse) [and (not (any-pointer:fine))] [and (hover:none)]  →  :where(html[data-input-mode="touch"]) 选择器前缀
//   (pointer:fine) [and (hover:hover)]                                  →  :where(html[data-input-mode="desktop"]) 选择器前缀
//
// 其余条件（max-height、min-width…）留在 @media 里；只剩指针条件时整块拆掉 @media。:where() 不加优先级，
// 改写后的规则留在原位，层叠顺序和改写前完全一样。只有 hover 条件的查询（纯悬停效果）不改。
// 源码里照旧可以写 `@media (pointer:coarse) and (not (any-pointer:fine))`，含义就是「触屏界面」。
// 只处理经 Vite 的 CSS（import 的 .css）；写在 TS 字符串里的样式要直接用 html[data-input-mode] 选择器。

export type InputModeScope = 'touch' | 'desktop'

/** 一条媒体查询的改写结果：mode 为空表示与输入模式无关、原样保留；rest 是去掉指针条件后剩下的查询（空串 = 无条件）。 */
export interface ScopedQuery {
  mode: InputModeScope | null
  rest: string
  query: string
}

/** 按顶层逗号拆媒体查询列表（括号内的逗号不拆）。 */
export function splitMediaList(params: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < params.length; i++) {
    const ch = params[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      out.push(params.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(params.slice(start).trim())
  return out.filter(Boolean)
}

/** 把一条查询拆成顶层词：括号组 `( … )` 或裸词（and / screen / only / not / or）。 */
function terms(query: string): string[] | null {
  const out: string[] = []
  let i = 0
  while (i < query.length) {
    const ch = query[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (ch === '(') {
      let depth = 0
      let j = i
      for (; j < query.length; j++) {
        if (query[j] === '(') depth++
        else if (query[j] === ')' && --depth === 0) break
      }
      if (depth !== 0) return null
      out.push(query.slice(i, j + 1))
      i = j + 1
      continue
    }
    let j = i
    while (j < query.length && !/[\s(]/.test(query[j])) j++
    out.push(query.slice(i, j))
    i = j
  }
  return out
}

const norm = (term: string) => term.replace(/\s+/g, '').toLowerCase()
const TOUCH_MARK = new Set(['(pointer:coarse)'])
const TOUCH_AUX = new Set(['(not(any-pointer:fine))', '(hover:none)'])
const DESKTOP_MARK = new Set(['(pointer:fine)'])
const DESKTOP_AUX = new Set(['(hover:hover)'])

/** 判一条查询属于触屏 / 电脑 / 无关，并给出去掉指针条件后的剩余查询。 */
export function scopeQuery(query: string): ScopedQuery {
  const plain: ScopedQuery = {mode: null, rest: query, query}
  const list = terms(query)
  if (!list) return plain
  const words = list.filter(t => !t.startsWith('(')).map(t => t.toLowerCase())
  // 顶层 not / or 改写后语义会变，原样保留
  if (words.some(w => w === 'not' || w === 'or')) return plain
  const conds = list.map(norm)
  const touch = conds.some(c => TOUCH_MARK.has(c))
  const desktop = conds.some(c => DESKTOP_MARK.has(c))
  if (touch === desktop) return plain
  const drop = touch ? new Set([...TOUCH_MARK, ...TOUCH_AUX]) : new Set([...DESKTOP_MARK, ...DESKTOP_AUX])
  // 媒体类型（only screen 之类）在第一个括号组之前，原样留作前缀
  const first = list.findIndex(t => t.startsWith('('))
  const type = list.slice(0, first < 0 ? list.length : first).filter(t => t.toLowerCase() !== 'and')
  const kept = list.filter(t => t.startsWith('(') && !drop.has(norm(t)))
  const rest = [type.join(' '), ...kept].filter(Boolean).join(' and ')
  return {mode: touch ? 'touch' : 'desktop', rest, query}
}

/** 给一个选择器加输入模式前缀；已带前缀的不重复加。 */
export function scopeSelector(selector: string, mode: InputModeScope): string {
  const s = selector.trim()
  if (s.startsWith(':where(html[data-input-mode=')) return s
  const attr = `[data-input-mode="${mode}"]`
  const head = /^(html|:root)(?![\w-])/i.exec(s)
  if (head) return `${head[1]}:where(${attr})${s.slice(head[1].length)}`
  return `:where(html${attr}) ${s}`
}

// PostCSS 节点的最小结构（不引 postcss 类型：这个文件随 web 一起过 tsc）
interface CssNode {
  type: string
  parent?: CssParent
}
interface CssParent extends CssNode {
  name?: string
}
interface CssRule extends CssNode {
  selectors: string[]
}
interface CssAtRule extends CssParent {
  name: string
  params: string
  nodes?: CssNode[]
  clone(overrides?: {params?: string}): CssAtRule
  replaceWith(...nodes: CssNode[]): unknown
  walkRules(cb: (rule: CssRule) => void): unknown
}
interface CssRoot {
  walkAtRules(name: RegExp, cb: (at: CssAtRule) => void): unknown
}

function insideKeyframes(node: CssNode, stop: CssNode): boolean {
  for (let p = node.parent; p && p !== stop; p = p.parent) {
    if (p.type === 'atrule' && /keyframes$/i.test(p.name ?? '')) return true
  }
  return false
}

/** 改写一个 @media；与输入模式无关时不动。 */
export function rewriteMedia(at: CssAtRule): boolean {
  const parts = splitMediaList(at.params).map(scopeQuery)
  if (!parts.some(p => p.mode)) return false
  const groups: {mode: InputModeScope | null; queries: string[]; always: boolean}[] = []
  for (const p of parts) {
    let g = groups.find(x => x.mode === p.mode)
    if (!g) {
      g = {mode: p.mode, queries: [], always: false}
      groups.push(g)
    }
    if (!p.mode) g.queries.push(p.query)
    else if (!p.rest) g.always = true
    else g.queries.push(p.rest)
  }
  const out: CssNode[] = []
  for (const g of groups) {
    if (!g.mode) {
      out.push(at.clone({params: g.queries.join(', ')}))
      continue
    }
    const mode = g.mode
    const body = at.clone()
    body.walkRules(rule => {
      if (insideKeyframes(rule, body)) return
      rule.selectors = rule.selectors.map(s => scopeSelector(s, mode))
    })
    if (g.always) out.push(...(body.nodes ?? []).slice())
    else {
      body.params = g.queries.join(', ')
      out.push(body)
    }
  }
  at.replaceWith(...out)
  return true
}

/** Vite css.postcss.plugins 里用的插件。 */
export function inputModeMedia() {
  return {
    postcssPlugin: 'glol-input-mode-media',
    Once(root: CssRoot) {
      const found: CssAtRule[] = []
      root.walkAtRules(/^media$/i, at => {
        found.push(at)
      })
      // 先内层后外层：嵌套的 @media 先改写，外层克隆时带上改写后的结果
      for (const at of found.reverse()) rewriteMedia(at)
    },
  }
}
inputModeMedia.postcss = true as const
