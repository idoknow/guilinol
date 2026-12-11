// IDOK-644 皇家旋转木马 UI 单测：Node 无 DOM 空壳 / mock DOM 挂载 / RideHud / 典藏阁三页 / 回调 / 清理。
// 运行：node --test web/src/merryland/park/rides/china.carousel/ui.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCarouselUi, steedCrestSvg } from './ui.ts'
import { PRICES, STEEDS } from './stables.ts'

/* ---------- 数据夹具 ---------- */

function makeSnapshot(over = {}) {
  return {
    balance: 42,
    ownedCount: 2,
    totalSteeds: 9,
    owned: {
      'snow-steed': { rides: 3, bestScore: 1800, gilded: true, obtainedAt: 1 },
      'danxia-chitu': { rides: 1, bestScore: 600, gilded: false, obtainedAt: 2 },
    },
    equipped: 'snow-steed',
    trialSteed: null,
    active: { id: 'snow-steed', gilded: true, isTrial: false },
    pitySr: 2,
    pitySsr: 6,
    totalPulls: 7,
    totalRides: 4,
    streak: 2,
    bestCombo: 9,
    bestGrade: 'S',
    postcardsUnlocked: ['classic', 'film2005'],
    galaHosted: 0,
    galaKind: 'none',
    galaUntilS: 0,
    ...over,
  }
}

function makeView(over = {}) {
  return {
    score: 1234,
    combo: 3,
    maxCombo: 6,
    hits: 8,
    misses: 1,
    fever: false,
    feverIntensity: 0,
    riderLane: 0.5,
    nextRing: null,
    rings: [],
    angle: 0,
    speed: 1,
    playerX: 0,
    playerY: 2.64,
    playerZ: 0,
    r: 6.3,
    ...over,
  }
}

function makeCallbacks() {
  const calls = []
  return {
    calls,
    onEquip: id => calls.push(['equip', id]),
    onWish: n => calls.push(['wish', n]),
    onTrial: id => calls.push(['trial', id]),
    onGala: k => calls.push(['gala', k]),
    onUnlockPostcard: s => calls.push(['unlock', s]),
    onCapturePostcard: s => calls.push(['capture', s]),
    onQuickSnap: () => calls.push(['snap']),
    onPreviewTopup: n => calls.push(['topup', n]),
    onClose: () => calls.push(['close']),
  }
}

/* ---------- 轻量 mock DOM ---------- */

function makeEl(tag) {
  const node = {
    tagName: String(tag).toUpperCase(),
    children: [],
    parent: null,
    id: '',
    className: '',
    hidden: false,
    disabled: false,
    type: '',
    alt: '',
    dataset: {},
    attrs: {},
    listeners: new Map(),
    _text: '',
    _html: '',
    offsetWidth: 0,
    style: {},
    classList: {
      _set: new Set(),
      add(...cs) { cs.forEach(c => this._set.add(c)) },
      remove(...cs) { cs.forEach(c => this._set.delete(c)) },
      contains(c) { return this._set.has(c) },
    },
    get textContent() { return node._text + node.children.map(c => c.textContent).join('') },
    set textContent(v) {
      node._text = String(v)
      node.children.forEach(c => { c.parent = null })
      node.children = []
    },
    get innerHTML() { return node._html },
    set innerHTML(v) { node._html = String(v) },
    append(...nodes) {
      for (const n of nodes) {
        if (n.parent) n.remove()
        n.parent = node
        node.children.push(n)
      }
    },
    replaceChildren(...nodes) {
      node.children.forEach(c => { c.parent = null })
      node.children = []
      node._text = ''
      node.append(...nodes)
    },
    remove() {
      if (node.parent) {
        const i = node.parent.children.indexOf(node)
        if (i >= 0) node.parent.children.splice(i, 1)
        node.parent = null
      }
    },
    setAttribute(k, v) {
      node.attrs[k] = String(v)
      if (k === 'id') node.id = String(v)
    },
    getAttribute(k) { return node.attrs[k] ?? null },
    addEventListener(t, f) {
      const a = node.listeners.get(t) ?? []
      a.push(f)
      node.listeners.set(t, a)
    },
    removeEventListener(t, f) {
      const a = node.listeners.get(t) ?? []
      const i = a.indexOf(f)
      if (i >= 0) a.splice(i, 1)
    },
    dispatch(t, ev = {}) {
      for (const f of [...(node.listeners.get(t) ?? [])]) f({ type: t, target: node, ...ev })
    },
    click() { node.dispatch('click') },
  }
  return node
}

function walk(node, out = []) {
  out.push(node)
  for (const c of node.children) walk(c, out)
  return out
}

function findById(node, id) {
  if (node.id === id) return node
  for (const c of node.children) {
    const r = findById(c, id)
    if (r) return r
  }
  return null
}

function byClass(root, cls) {
  return walk(root).filter(n => typeof n.className === 'string' && n.className.split(/\s+/).includes(cls))
}

function makeDoc() {
  const head = makeEl('head')
  const body = makeEl('body')
  const doc = {
    head,
    body,
    listeners: new Map(),
    createElement(tag) { return makeEl(tag) },
    getElementById(id) { return findById(head, id) ?? findById(body, id) },
    querySelector(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1)
        return byClass(body, cls)[0] ?? null
      }
      return null
    },
    addEventListener(t, f) {
      const a = doc.listeners.get(t) ?? []
      a.push(f)
      doc.listeners.set(t, a)
    },
    removeEventListener(t, f) {
      const a = doc.listeners.get(t) ?? []
      const i = a.indexOf(f)
      if (i >= 0) a.splice(i, 1)
    },
    dispatch(t, ev = {}) {
      for (const f of [...(doc.listeners.get(t) ?? [])]) f({ type: t, ...ev })
    },
  }
  return doc
}

function withDom(fn) {
  const doc = makeDoc()
  const host = makeEl('div')
  host.className = 'mld-ui'
  doc.body.append(host)
  globalThis.document = doc
  try {
    fn(doc, host)
  } finally {
    delete globalThis.document
  }
}

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u

/* ---------- 1. 无 DOM：安全空壳 ---------- */

test('无 DOM 环境：全生命周期空操作不抛错', () => {
  assert.equal(typeof document, 'undefined')
  const cb = makeCallbacks()
  const ui = createCarouselUi(cb)
  assert.equal(ui.open, false)
  ui.updateRideHud(makeView(), { name: '雪影白驹', rarity: 'R', gilded: true }, 12, { label: '绝佳', seq: 1 })
  ui.updateRideHud(null, null, 0, null)
  ui.openPanel('steeds', makeSnapshot(), { settlement: { grade: 'SSS', score: 3000, maxCombo: 14, reward: 20, newlyGilded: true, steedName: '雪影白驹' } })
  assert.equal(ui.open, false)
  ui.syncSnapshot(makeSnapshot(), { wishResults: [{ id: 'jade-steed', rarity: 'R', isNew: true, refund: 0, viaPity: false }], insufficient: { need: 13, balance: 2 } })
  ui.closePanel()
  ui.dispose()
  ui.dispose()
  ui.openPanel('gala', makeSnapshot())
  ui.updateRideHud(makeView(), null, 0)
  assert.deepEqual(cb.calls, [])
})

/* ---------- 2. 挂载与视觉红线 ---------- */

test('mock DOM：挂到 .mld-ui，样式注入且无 backdrop-filter / emoji / 滚动条', () => {
  withDom((doc, host) => {
    const ui = createCarouselUi(makeCallbacks())
    const style = doc.getElementById('mld-crs-style')
    assert.ok(style, '应注入 style')
    assert.ok(doc.head.children.includes(style))
    const css = style.textContent
    assert.ok(!css.includes('backdrop-filter'), '禁止毛玻璃')
    assert.ok(!EMOJI_RE.test(css), 'CSS 无 emoji')
    assert.ok(!/overflow(-y)?\s*:\s*(scroll|auto)/.test(css), '无滚动条')
    assert.ok(css.includes('max-height: min(560px, 88dvh)'), '单屏定高')
    assert.ok(css.includes('--mld-navy') && css.includes('--mld-rivets'), '只用笑满天令牌')
    assert.equal(byClass(host, 'mld-crs-plaque').length, 1)
    assert.equal(byClass(host, 'mld-crs-tag').length, 1)
    assert.equal(byClass(host, 'mld-crs-mask').length, 1)
    for (const n of walk(host)) assert.ok(!EMOJI_RE.test(n.innerHTML), '图标无 emoji')
    assert.ok(byClass(host, 'mld-crs-snap')[0].innerHTML.includes('<svg'), '留影钮为手写 SVG')
    assert.equal(byClass(host, 'mld-crs-plaque')[0].hidden, true, '平时匾隐藏')
    assert.equal(byClass(host, 'mld-crs-mask')[0].hidden, true, '平时抽屉隐藏')
    ui.dispose()
  })
})

/* ---------- 3. RideHud ---------- */

test('mock DOM：星运匾与准星签显隐、数字、目标轨、命中评级', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    const plaque = byClass(host, 'mld-crs-plaque')[0]
    const tag = byClass(host, 'mld-crs-tag')[0]

    ui.updateRideHud(makeView(), { name: '丹霞赤兔', rarity: 'SR', gilded: false }, 0)
    assert.equal(plaque.hidden, false)
    assert.equal(tag.hidden, true, '无星环时签隐藏')
    assert.ok(plaque.textContent.includes('丹霞赤兔'))
    assert.ok(plaque.textContent.includes('1,234'))
    assert.ok(plaque.textContent.includes('×3'))
    assert.equal(byClass(host, 'mld-crs-seal')[0].dataset.rarity, 'SR')

    byClass(host, 'mld-crs-snap')[0].click()
    assert.deepEqual(cb.calls, [['snap']])

    const nr = { signedDelta: 0.1, approach: 0.8, lane: 1, kind: 'star', inSweetSpot: true }
    ui.updateRideHud(makeView({ nextRing: nr, riderLane: 1, fever: true }), { name: '丹霞赤兔', rarity: 'SR', gilded: false }, 42, { label: '绝佳', seq: 1 })
    assert.equal(tag.hidden, false)
    assert.equal(tag.dataset.sweet, '1')
    const lanes = byClass(host, 'mld-crs-lane')
    assert.equal(lanes[0].dataset.target, '1', '上格为目标')
    assert.equal(lanes[1].dataset.target, undefined)
    assert.equal(byClass(host, 'mld-crs-needle')[0].style.transform, 'translateY(0.0px)')
    assert.equal(byClass(host, 'mld-crs-track')[0].children[0].style.transform, 'scaleX(0.800)')
    assert.equal(byClass(host, 'mld-crs-fever')[0].dataset.fever, '1')
    assert.ok(plaque.textContent.includes('盛典 42s'))
    const grade = byClass(host, 'mld-crs-grade')[0]
    assert.equal(grade.textContent, '绝佳')
    assert.ok(grade.classList.contains('is-on'))

    ui.updateRideHud(makeView({ nextRing: { ...nr, inSweetSpot: false, lane: -1 }, riderLane: -1 }), null, 0, { label: '妙', seq: 2 })
    assert.equal(tag.dataset.sweet, undefined)
    assert.equal(lanes[2].dataset.target, '1', '下格为目标')
    assert.equal(grade.textContent, '妙')

    ui.updateRideHud(null, null, 0)
    assert.equal(plaque.hidden, true)
    assert.equal(tag.hidden, true)
    ui.dispose()
  })
})

/* ---------- 4. 典藏阁：祈愿页 ---------- */

test('mock DOM：openPanel 祈愿页九驹格、选中、上马 / 试骑 / 祈愿回调与保底', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    ui.openPanel('steeds', makeSnapshot())
    assert.equal(ui.open, true)
    assert.equal(byClass(host, 'mld-crs-mask')[0].hidden, false)
    const cells = byClass(host, 'mld-crs-cell')
    assert.equal(cells.length, 9)
    assert.equal(cells[0].textContent.includes('在骑'), true)
    assert.equal(cells[0].dataset.gilded, '1')
    assert.equal(cells[2].textContent.includes('上马'), true)
    assert.equal(cells[7].textContent.includes('试骑'), true, '未拥有 UR 可试骑')
    assert.equal(cells[1].textContent.includes('祈愿'), true, '未拥有 R 走祈愿')
    assert.ok(byClass(host, 'mld-crs-pity')[0].textContent.includes('SR 差 3'))
    assert.ok(byClass(host, 'mld-crs-pity')[0].textContent.includes('SSR 差 4'))
    assert.ok(byClass(host, 'mld-crs-balance')[0].textContent.includes('42'))

    // 默认选中在骑驹：主钮禁用
    assert.equal(byClass(host, 'mld-crs-pick__btn')[0].disabled, true)
    // 选未拥有 UR → 钦点试骑
    cells[7].click()
    const pickBtn = byClass(host, 'mld-crs-pick__btn')[0]
    assert.ok(pickBtn.textContent.includes(`钦点试骑 · ${PRICES.TRIAL_UR}券`))
    assert.ok(byClass(host, 'mld-crs-pick__title')[0].textContent.length === 4, '四字雅号')
    pickBtn.click()
    assert.deepEqual(cb.calls, [['trial', 'nine-color-deer']])
    // 选已拥有非在骑 → 上马
    cells[2].click()
    byClass(host, 'mld-crs-pick__btn')[0].click()
    assert.deepEqual(cb.calls.at(-1), ['equip', 'danxia-chitu'])
    // 选未拥有 R → 单次祈愿
    cells[1].click()
    byClass(host, 'mld-crs-pick__btn')[0].click()
    assert.deepEqual(cb.calls.at(-1), ['wish', 1])

    byClass(host, 'mld-crs-wish1')[0].click()
    byClass(host, 'mld-crs-wish3')[0].click()
    assert.deepEqual(cb.calls.slice(-2), [['wish', 1], ['wish', 3]])
    ui.dispose()
  })
})

test('mock DOM：祈愿揭晓叠层与收下', () => {
  withDom((doc, host) => {
    const ui = createCarouselUi(makeCallbacks())
    ui.openPanel('steeds', makeSnapshot())
    ui.syncSnapshot(makeSnapshot({ balance: 29 }), {
      wishResults: [
        { id: 'gilded-pegasus', rarity: 'SSR', isNew: true, refund: 0, viaPity: true },
        { id: 'snow-steed', rarity: 'R', isNew: false, refund: 2, viaPity: false },
      ],
    })
    const reveal = byClass(host, 'mld-crs-reveal')[0]
    assert.equal(reveal.hidden, false)
    const rows = byClass(host, 'mld-crs-reveal__row')
    assert.equal(rows.length, 2)
    assert.ok(rows[0].textContent.includes('鎏金飞翼天马'))
    assert.ok(rows[0].textContent.includes('新得'))
    assert.ok(rows[1].textContent.includes('返券 +2'))
    assert.ok(byClass(host, 'mld-crs-balance')[0].textContent.includes('29'))
    byClass(host, 'mld-crs-reveal__ok')[0].click()
    assert.equal(reveal.hidden, true)
    ui.dispose()
  })
})

/* ---------- 5. 盛典页 ---------- */

test('mock DOM：切 Tab 到盛典，两条行动栏回调与进行中倒计时', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    ui.updateRideHud(makeView(), null, 55)
    ui.openPanel('steeds', makeSnapshot())
    const tabBtns = byClass(host, 'mld-crs-tabbtn')
    assert.equal(tabBtns.length, 3)
    tabBtns[1].click()
    assert.equal(tabBtns[1].dataset.on, '1')
    const galaTab = byClass(host, 'mld-crs-tab')[1]
    assert.equal(galaTab.hidden, false)
    assert.equal(byClass(host, 'mld-crs-tab')[0].hidden, true)
    const rows = byClass(host, 'mld-crs-galarow')
    assert.equal(rows.length, 2)
    assert.ok(rows[0].textContent.includes('60秒黄金星海'))
    assert.ok(rows[1].textContent.includes('90秒三波礼花'))
    byClass(host, 'mld-crs-galabtn')[0].click()
    byClass(host, 'mld-crs-galabtn--royal')[0].click()
    assert.deepEqual(cb.calls, [['gala', 'lantern'], ['gala', 'royal']])

    assert.equal(byClass(host, 'mld-crs-galaline')[0].hidden, true)
    ui.syncSnapshot(makeSnapshot({ galaKind: 'lantern', galaUntilS: 999 }))
    const line = byClass(host, 'mld-crs-galaline')[0]
    assert.equal(line.hidden, false)
    assert.ok(line.textContent.includes('万灯星海盛典'))
    assert.ok(line.textContent.includes('剩 55s'))
    ui.dispose()
  })
})

/* ---------- 6. 留影票根页 ---------- */

test('mock DOM：版式切换 / 解锁 / 重拍 / 保存 / 复制', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    ui.openPanel('postcard', makeSnapshot())
    const styleBtns = byClass(host, 'mld-crs-style')
    assert.equal(styleBtns.length, 4)
    assert.ok(styleBtns[0].textContent.includes('免费'))
    assert.ok(styleBtns[2].textContent.includes(`${PRICES.POSTCARD_GOLD}券`))
    assert.equal(byClass(host, 'mld-crs-save')[0].disabled, true, '无票根禁用保存')
    assert.equal(byClass(host, 'mld-crs-empty')[0].hidden, false)

    styleBtns[2].click()
    assert.deepEqual(cb.calls, [['capture', 'classic'], ['unlock', 'gilded']], '开页自动抓帧一次；未解锁走解锁')
    ui.syncSnapshot(makeSnapshot({ postcardsUnlocked: ['classic', 'film2005', 'gilded'] }))
    assert.ok(styleBtns[2].textContent.includes('已解锁'))
    styleBtns[2].click()
    assert.deepEqual(cb.calls.at(-1), ['capture', 'gilded'])
    assert.equal(styleBtns[2].dataset.on, '1')
    byClass(host, 'mld-crs-retake')[0].click()
    assert.deepEqual(cb.calls.at(-1), ['capture', 'gilded'])

    let downloaded = 0
    ui.syncSnapshot(makeSnapshot(), {
      postcard: { dataUrl: 'data:image/png;base64,TEST', serial: 'NO.200513', shareCaption: '桂林人都懂这个浪漫', style: 'gilded', download() { downloaded++ } },
    })
    const photo = byClass(host, 'mld-crs-photo')[0]
    assert.equal(photo.hidden, false)
    assert.equal(photo.getAttribute('src'), 'data:image/png;base64,TEST')
    assert.equal(byClass(host, 'mld-crs-empty')[0].hidden, true)
    assert.ok(byClass(host, 'mld-crs-serial')[0].textContent.includes('NO.200513'))
    const save = byClass(host, 'mld-crs-save')[0]
    assert.equal(save.disabled, false)
    save.click()
    assert.equal(downloaded, 1)
    byClass(host, 'mld-crs-copy')[0].click()
    assert.equal(byClass(host, 'mld-crs-notice')[0].hidden, false, '复制结果有可见反馈')
    ui.dispose()
  })
})

/* ---------- 7. 结算条 / 不足转化 / 关闭 / 清理 ---------- */

test('mock DOM：结算条、生成战绩票根、余额不足转化条（?verify 显示试充，生产隐藏）', () => {
  withDom((doc, host) => {
    const cb = { ...makeCallbacks(), allowPreviewTopup: true }
    const ui = createCarouselUi(cb)
    ui.openPanel('steeds', makeSnapshot(), {
      settlement: { grade: 'SSS', score: 3200, maxCombo: 14, reward: 26, newlyGilded: true, steedName: '丹霞赤兔' },
    })
    const settle = byClass(host, 'mld-crs-settle')[0]
    assert.equal(settle.hidden, false)
    assert.ok(settle.textContent.includes('SSS'))
    assert.ok(settle.textContent.includes('3200'))
    assert.ok(settle.textContent.includes('+26券'))
    assert.ok(settle.textContent.includes('丹霞赤兔 鎏金觉醒'))
    byClass(host, 'mld-crs-settle__btn')[0].click()
    assert.equal(byClass(host, 'mld-crs-tab')[2].hidden, false, '跳到留影页')
    assert.deepEqual(cb.calls.at(-1), ['capture', 'classic'])

    assert.equal(byClass(host, 'mld-crs-lack')[0].hidden, true)
    ui.syncSnapshot(makeSnapshot({ balance: 2 }), { insufficient: { need: 13, balance: 2 } })
    const lack = byClass(host, 'mld-crs-lack')[0]
    assert.equal(lack.hidden, false)
    assert.ok(lack.textContent.includes('奖券不足（需 13 · 余 2）'))
    assert.ok(lack.textContent.includes('预览试充 +50'))
    byClass(host, 'mld-crs-lack__btn')[0].click()
    assert.deepEqual(cb.calls.at(-1), ['topup', 50])
    ui.syncSnapshot(makeSnapshot({ balance: 52 }))
    assert.equal(lack.hidden, true, '补券后转化条收起')
    ui.dispose()

    // 生产默认（不传 allowPreviewTopup）：隐藏试充按钮，点击不触发入账
    const prodCb = makeCallbacks()
    const prodUi = createCarouselUi(prodCb)
    prodUi.openPanel('steeds', makeSnapshot({ balance: 1 }))
    prodUi.syncSnapshot(makeSnapshot({ balance: 1 }), { insufficient: { need: 5, balance: 1 } })
    const pBtn = byClass(host, 'mld-crs-lack__btn')[0]
    assert.equal(pBtn.hidden, true, '生产环境隐藏预览试充按钮')
    pBtn.click()
    assert.deepEqual(prodCb.calls, [], '生产环境点击试充不入账')
    prodUi.dispose()
  })
})

test('mock DOM：Esc / 遮罩 / × 关闭走 onClose，closePanel 静默', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    const mask = byClass(host, 'mld-crs-mask')[0]

    ui.openPanel('steeds', makeSnapshot())
    doc.dispatch('keydown', { key: 'Escape' })
    assert.equal(ui.open, false)
    assert.equal(mask.hidden, true)
    assert.deepEqual(cb.calls, [['close']])

    ui.openPanel('gala', makeSnapshot())
    mask.dispatch('click', { target: mask })
    assert.equal(ui.open, false)
    assert.deepEqual(cb.calls.at(-1), ['close'])

    ui.openPanel('postcard', makeSnapshot())
    byClass(host, 'mld-crs-card')[0].dispatch('click')
    assert.equal(ui.open, true, '点卡片内部不关闭')
    byClass(host, 'mld-crs-close')[0].click()
    assert.equal(ui.open, false)

    ui.openPanel('steeds', makeSnapshot())
    ui.closePanel()
    assert.equal(ui.open, false)
    assert.equal(cb.calls.filter(c => c[0] === 'close').length, 3, 'closePanel 不重复通知')
    ui.dispose()
  })
})

test('mock DOM：dispose 彻底清掉节点 / style / 监听，之后全空操作', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    ui.openPanel('steeds', makeSnapshot())
    ui.updateRideHud(makeView(), { name: '雪影白驹', rarity: 'R', gilded: false }, 0)
    assert.ok(doc.listeners.get('keydown')?.length > 0)
    ui.dispose()
    assert.equal(host.children.length, 0, '宿主零残留')
    assert.equal(doc.getElementById('mld-crs-style'), null, 'style 已摘')
    assert.equal(doc.head.children.length, 0)
    assert.equal((doc.listeners.get('keydown') ?? []).length, 0)
    assert.equal(ui.open, false)
    ui.dispose()
    ui.openPanel('steeds', makeSnapshot())
    ui.updateRideHud(makeView(), null, 0)
    ui.syncSnapshot(makeSnapshot())
    ui.closePanel()
    assert.equal(ui.open, false)
    assert.equal(host.children.length, 0)
    assert.deepEqual(cb.calls, [])
  })
})

test('mock DOM：无 .mld-ui 宿主时自建根节点，dispose 一并移除', () => {
  const doc = makeDoc()
  globalThis.document = doc
  try {
    const ui = createCarouselUi(makeCallbacks())
    assert.equal(doc.body.children.length, 1)
    const root = doc.body.children[0]
    assert.ok(root.className.includes('mld-ui'))
    ui.openPanel('steeds', makeSnapshot())
    assert.equal(ui.open, true)
    ui.dispose()
    assert.equal(doc.body.children.length, 0)
    assert.equal(doc.getElementById('mld-crs-style'), null)
  } finally {
    delete globalThis.document
  }
})

/* ---------- 8. 九驹纹章 / 双标收藏印 / 星运券标注 ---------- */

test('九驹纹章：steedCrestSvg 九枚独立手写 SVG（24×24 / stroke 1.6 / currentColor / 无 emoji）', () => {
  assert.equal(STEEDS.length, 9)
  const svgs = STEEDS.map(s => steedCrestSvg(s.id))
  assert.equal(new Set(svgs).size, 9, '九枚纹章互不相同')
  for (const s of svgs) {
    assert.ok(s.startsWith('<svg'), '手写 SVG')
    assert.ok(s.includes('viewBox="0 0 24 24"'))
    assert.ok(s.includes('stroke-width="1.6"'))
    assert.ok(s.includes('stroke="currentColor"'))
    assert.ok(s.includes('<path'), '线描路径')
    assert.ok(!EMOJI_RE.test(s), '纹章无 emoji')
  }
})

test('mock DOM：九宫格每卡嵌独立纹章徽章（accentHex 着色），详情栏徽章随选中切换', () => {
  withDom((doc, host) => {
    const ui = createCarouselUi(makeCallbacks())
    ui.openPanel('steeds', makeSnapshot())
    const cells = byClass(host, 'mld-crs-cell')
    assert.equal(cells.length, 9)
    const crests = cells.map(c => byClass(c, 'mld-crs-crest')[0])
    assert.equal(crests.length, 9)
    assert.equal(new Set(crests.map(c => c.innerHTML)).size, 9, '每卡纹章独立')
    crests.forEach((c, i) => {
      assert.ok(c, '每卡有徽章')
      assert.equal(c.innerHTML, steedCrestSvg(STEEDS[i].id))
      assert.equal(c.style.color, `#${STEEDS[i].accentHex.toString(16).padStart(6, '0')}`)
    })
    const pickCrest = byClass(byClass(host, 'mld-crs-pick')[0], 'mld-crs-crest')[0]
    assert.ok(pickCrest, '详情栏左侧有徽章')
    assert.equal(pickCrest.innerHTML, steedCrestSvg('snow-steed'))
    cells[7].click()
    assert.equal(pickCrest.innerHTML, steedCrestSvg('nine-color-deer'))
    assert.equal(pickCrest.style.color, '#ffd97d')
    ui.dispose()
  })
})

test('mock DOM：品阶双标收藏印（雅·R / 珍·SR / 御·SSR / 绝·UR）保留原字母，钱包标注星运券', () => {
  withDom((doc, host) => {
    const ui = createCarouselUi(makeCallbacks())
    ui.openPanel('steeds', makeSnapshot())
    const expect = { R: '雅·R', SR: '珍·SR', SSR: '御·SSR', UR: '绝·UR' }
    const seals = byClass(host, 'mld-crs-cell__seal')
    assert.equal(seals.length, 9)
    seals.forEach((seal, i) => {
      const r = STEEDS[i].rarity
      assert.equal(seal.textContent, expect[r])
      assert.ok(seal.textContent.includes(r), '兼容原字母匹配')
      assert.equal(seal.dataset.rarity, r)
    })
    const bal = byClass(host, 'mld-crs-balance')[0]
    assert.ok(bal.textContent.includes('星运券'), '钱包标注星运券')
    assert.ok(bal.textContent.includes('42'))
    ui.updateRideHud(makeView(), { name: '丹霞赤兔', rarity: 'SR', gilded: false }, 0)
    const pSeal = byClass(host, 'mld-crs-seal')[0]
    assert.equal(pSeal.textContent, '珍·SR')
    assert.equal(pSeal.dataset.rarity, 'SR')
    ui.syncSnapshot(makeSnapshot(), { wishResults: [{ id: 'nine-color-deer', rarity: 'UR', isNew: true, refund: 0, viaPity: false }] })
    const revealSeal = byClass(host, 'mld-crs-reveal__row')[0].children[0]
    assert.equal(revealSeal.textContent, '绝·UR')
    assert.ok(revealSeal.textContent.includes('UR'))
    ui.dispose()
  })
})

/* ---------- 9. 留影页自动抓帧 ---------- */

test('mock DOM：切到留影页无图自动抓帧一次，重渲染 / 反复切页不重复，关抽屉后重置', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    ui.openPanel('steeds', makeSnapshot())
    const tabBtns = byClass(host, 'mld-crs-tabbtn')
    tabBtns[2].click()
    assert.deepEqual(cb.calls, [['capture', 'classic']], '切页立即抓帧')
    ui.syncSnapshot(makeSnapshot())
    tabBtns[0].click()
    tabBtns[2].click()
    assert.deepEqual(cb.calls, [['capture', 'classic']], '未得图前不重复触发')
    ui.closePanel()
    ui.openPanel('postcard', makeSnapshot())
    assert.deepEqual(cb.calls, [['capture', 'classic'], ['capture', 'classic']], '关抽屉后再进可重试')
    ui.syncSnapshot(makeSnapshot(), {
      postcard: { dataUrl: 'data:image/png;base64,X', serial: 'NO.1', shareCaption: 's', style: 'classic', download() {} },
    })
    ui.closePanel()
    ui.openPanel('postcard', makeSnapshot())
    assert.equal(cb.calls.length, 2, '已有票根不再自动抓帧')
    assert.equal(byClass(host, 'mld-crs-photo')[0].hidden, false)
    ui.dispose()
  })
})

test('mock DOM：openPanel 直达留影页且无图时立即自动抓帧', () => {
  withDom((doc, host) => {
    const cb = makeCallbacks()
    const ui = createCarouselUi(cb)
    ui.openPanel('postcard', makeSnapshot())
    assert.deepEqual(cb.calls, [['capture', 'classic']])
    assert.equal(byClass(host, 'mld-crs-tab')[2].hidden, false)
    ui.dispose()
  })
})

/* ---------- 10. 全页视觉红线复扫 ---------- */

test('mock DOM：三页全开扫描零 backdrop-filter / 零 emoji', () => {
  withDom((doc, host) => {
    const ui = createCarouselUi(makeCallbacks())
    const css = doc.getElementById('mld-crs-style').textContent
    assert.ok(!css.includes('backdrop-filter'), '禁止毛玻璃')
    for (const t of ['steeds', 'gala', 'postcard']) {
      ui.openPanel(t, makeSnapshot(), {
        settlement: { grade: 'SSS', score: 3000, maxCombo: 12, reward: 20, newlyGilded: true, steedName: '雪影白驹' },
      })
      for (const n of walk(host)) {
        assert.ok(!EMOJI_RE.test(n.innerHTML), 'innerHTML 无 emoji')
        assert.ok(!EMOJI_RE.test(n.textContent), '文本无 emoji')
      }
    }
    ui.dispose()
  })
})