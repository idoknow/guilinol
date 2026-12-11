// 海盗船 · 乘坐 HUD（hud.ts）单测（12-10 重做）：假 DOM 下签板 / 刻度 / 盖印 / 释放；源码视觉红线。
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createPirateHud} from './hud.ts'

function makeEl(tag) {
  const node = {
    tagName: String(tag).toUpperCase(),
    children: [],
    parent: null,
    className: '',
    type: '',
    dataset: {},
    attrs: {},
    listeners: new Map(),
    _text: '',
    _html: '',
    offsetWidth: 0,
    get textContent() {
      return node._text + node.children.map(c => c.textContent).join('')
    },
    set textContent(v) {
      node._text = String(v)
      node.children = []
    },
    get innerHTML() {
      return node._html
    },
    set innerHTML(v) {
      node._html = String(v)
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n.parent) n.remove()
        n.parent = node
        node.children.push(n)
      }
    },
    remove() {
      if (!node.parent) return
      const i = node.parent.children.indexOf(node)
      if (i >= 0) node.parent.children.splice(i, 1)
      node.parent = null
    },
    setAttribute(k, v) {
      node.attrs[k] = String(v)
    },
    getAttribute(k) {
      return node.attrs[k] ?? null
    },
    addEventListener(t, f) {
      node.listeners.set(t, [...(node.listeners.get(t) ?? []), f])
    },
    dispatch(t) {
      for (const f of node.listeners.get(t) ?? []) f({type: t, stopPropagation() {}, preventDefault() {}})
    },
  }
  return node
}
const walk = (n, out = []) => {
  out.push(n)
  for (const c of n.children) walk(c, out)
  return out
}
const byClass = (root, cls) => walk(root).filter(n => n.className.split(/\s+/).includes(cls))

function withDom(fn) {
  const head = makeEl('head')
  const body = makeEl('body')
  const host = makeEl('div')
  host.className = 'mld-ui'
  body.append(host)
  globalThis.document = {
    head,
    body,
    createElement: makeEl,
    querySelector: sel => (sel.startsWith('.') ? (byClass(body, sel.slice(1))[0] ?? null) : null),
  }
  try {
    fn({head, body, host})
  } finally {
    delete globalThis.document
  }
}

test('Node 无 DOM：返回 null，不抛', () => {
  assert.equal(createPirateHud({onToggle() {}}), null)
})

test('签板：显隐、举手 / 扶杠切换、按下回调；刻度 7 格逐格变色，计数只数松手过顶', () => {
  withDom(({head, host}) => {
    let toggles = 0
    const hud = createPirateHud({onToggle: () => toggles++})
    assert.ok(hud)
    assert.equal(head.children.length, 1, '样式注入一次')
    const bar = byClass(host, 'mld-psh')[0]
    const btn = byClass(host, 'mld-psh__b')[0]
    const cap = byClass(host, 'mld-psh__c')[0]
    const ticks = Array(7).fill('todo')
    hud.sync(true, false, ticks)
    assert.equal(bar.dataset.on, '1')
    assert.equal(btn.getAttribute('aria-pressed'), 'false')
    assert.match(btn.innerHTML, /扶杠/)
    assert.equal(byClass(host, 'mld-psh__d').length, 7)
    btn.dispatch('pointerdown')
    assert.equal(toggles, 1)
    hud.sync(true, true, ['dared', 'held', 'dared', 'todo', 'todo', 'todo', 'todo'])
    assert.equal(btn.getAttribute('aria-pressed'), 'true')
    assert.match(btn.innerHTML, /举手/)
    const dots = byClass(host, 'mld-psh__d')
    assert.deepEqual(
      dots.slice(0, 3).map(d => d.dataset.s),
      ['dared', 'held', 'dared'],
    )
    assert.equal(dots[0].dataset.pop, '1')
    assert.match(cap.innerHTML, /<b>2<\/b> \/ 7/)
    hud.sync(false, true, ticks.slice(0, 5))
    assert.equal(bar.dataset.on, '0')
    assert.equal(byClass(host, 'mld-psh__d').length, 5, '刻度随大顶点数增删')
    hud.dispose()
    assert.equal(head.children.length, 0)
    assert.equal(byClass(host, 'mld-psh').length, 0)
  })
})

test('盖印：两字分落、战绩一行、aria 可读；快门白闪挂在 body', () => {
  withDom(({body, host}) => {
    const hud = createPirateHud({onToggle() {}})
    hud.finale('好胆', '举手过顶 7/7 · 最高 70° · +2 券')
    const seal = byClass(host, 'mld-psh-seal')[0]
    assert.equal(seal.dataset.go, '1')
    assert.equal(byClass(seal, 'mld-psh-seal__s')[0].textContent, '好胆')
    assert.equal(byClass(seal, 'mld-psh-seal__t')[0].textContent, '举手过顶 7/7 · 最高 70° · +2 券')
    assert.match(seal.getAttribute('aria-label'), /好胆/)
    hud.flash()
    assert.equal(byClass(body, 'mld-psh-flash')[0].dataset.go, '1')
    hud.dispose()
    assert.equal(byClass(body, 'mld-psh-flash').length, 0)
  })
})

test('源码视觉红线：无 backdrop-filter / 霓虹 / 发光 / emoji / 动画循环 / 未标记随机；只用园区令牌', () => {
  const src = readFileSync(new URL('./hud.ts', import.meta.url), 'utf8')
  assert.ok(!/backdrop-filter/i.test(src))
  assert.ok(
    !/#8b5cf6|#a855f7|#00f5ff|text-shadow|drop-shadow|(?<!0 )0 0 [1-9]\d*px [^0]/i.test(src),
    '不发光（内描边 0 0 0 Npx 不算）',
  )
  assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u.test(src))
  assert.ok(!/requestAnimationFrame|setAnimationLoop|Math\.random/.test(src))
  assert.ok(/var\(--mld-navy\)/.test(src) && /var\(--mld-red\)/.test(src) && /var\(--mld-brass\)/.test(src))
  assert.ok(/\.mld-ui\[data-touch="1"\] \.mld-psh\{/.test(src), '触屏有独立落位')
})
