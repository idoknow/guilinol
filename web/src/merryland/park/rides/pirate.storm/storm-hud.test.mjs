import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createStormHud,
  posterMetrics,
  renderStormPoster,
  captureCanvasSnapshot,
  downloadPosterPng,
  formatStormScore,
} from './hud.ts'

function makeData(over = {}) {
  return {
    grade: 'S',
    title: '怒海龙王',
    score: 1234567,
    maxCombo: 88,
    perfectRate: 0.92,
    peakG: 4.6,
    rank: 2,
    totalRiders: 24,
    ticketsEarned: 3,
    balance: 520,
    tier: 'free',
    gildedFrame: false,
    relicsOwned: 3,
    relicsTotal: 8,
    newRelicName: '海神罗盘',
    captainRank: '破浪船长',
    beatPct: 96,
    snapshotDataUrl: null,
    board: [
      {name: '甲', score: 2000000, me: false},
      {name: '我', score: 1234567, me: true},
      {name: '丙', score: 900000, me: false},
      {name: '丁', score: 800000, me: false},
      {name: '戊', score: 700000, me: false},
    ],
    ...over,
  }
}

function makeView(over = {}) {
  return {
    act: 'prepare',
    actLabel: '备航 · 升舱',
    progress: 0.25,
    score: 1234567,
    combo: 12,
    mult: 3,
    charge: 0.6,
    overdrive: false,
    rank: 2,
    totalRiders: 24,
    helm: -0.4,
    cues: [
      {id: 1, kind: 'azure', eta: 2, lane: -0.6, hit: false},
      {id: 2, kind: 'boss', eta: 5, lane: 0.8, hit: false},
      {id: 3, kind: 'chest', eta: 1, lane: 0, hit: true},
    ],
    judge: null,
    tier: 'free',
    balance: 520,
    tiers: [
      {id: 'free', label: '自由舱', cost: 0, tag: '基础', selected: true, affordable: true},
      {id: 'gilded', label: '鎏金舱', cost: 3, tag: '双倍券', selected: false, affordable: true},
      {id: 'poseidon', label: '海神舱', cost: 6, tag: '鎏金框', trial: true, selected: false, affordable: false},
    ],
    canSelectTier: true,
    ...over,
  }
}

/* ---------- 轻量 fake DOM ---------- */

function makeEl(tag) {
  const node = {
    tagName: String(tag).toUpperCase(),
    children: [],
    parent: null,
    id: '',
    className: '',
    hidden: false,
    disabled: false,
    clicked: false,
    attrs: {},
    listeners: new Map(),
    _text: '',
    _html: '',
    offsetWidth: 0,
    width: 0,
    height: 0,
    style: {
      setProperty(k, v) {
        this[k] = v
      },
    },
    classList: {
      _set: new Set(),
      add(...cs) {
        for (const c of cs) this._set.add(c)
      },
      remove(...cs) {
        for (const c of cs) this._set.delete(c)
      },
      toggle(c, force) {
        const on = force === undefined ? !this._set.has(c) : !!force
        if (on) this._set.add(c)
        else this._set.delete(c)
        return on
      },
      contains(c) {
        return this._set.has(c)
      },
    },
    get textContent() {
      return node._text + node.children.map(c => c.textContent).join('')
    },
    set textContent(v) {
      node._text = String(v)
      node.children.forEach(c => {
        c.parent = null
      })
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
    getAttribute(k) {
      return node.attrs[k] ?? null
    },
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
      for (const f of [...(node.listeners.get(t) ?? [])]) f({type: t, ...ev})
    },
    click() {
      node.clicked = true
      node.dispatch('click')
    },
    getContext() {
      return null
    },
    toDataURL() {
      return 'data:image/png;base64,TEST'
    },
  }
  return node
}

function findById(node, id) {
  if (node.id === id) return node
  for (const c of node.children) {
    const r = findById(c, id)
    if (r) return r
  }
  return null
}

function walk(node, out = []) {
  out.push(node)
  for (const c of node.children) walk(c, out)
  return out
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
    _canvas: null,
    created: [],
    listeners: new Map(),
    createElement(tag) {
      const n = makeEl(tag)
      doc.created.push(n)
      return n
    },
    getElementById(id) {
      return findById(head, id) ?? findById(body, id)
    },
    querySelector(sel) {
      return sel === 'canvas' ? doc._canvas : null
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
      for (const f of [...(doc.listeners.get(t) ?? [])]) f({type: t, ...ev})
    },
  }
  return doc
}

function assertFiniteTree(v, path = 'metrics') {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), `${path} 非有限数：${v}`)
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) assertFiniteTree(v[i], `${path}[${i}]`)
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) assertFiniteTree(x, `${path}.${k}`)
}

/* ---------- 1. 无 DOM（SSR / Node）全程零报错 ---------- */

test('无 DOM 环境：createStormHud 全生命周期空操作，不抛错', () => {
  assert.equal(typeof document, 'undefined')
  const hud = createStormHud({onSelectTier() {}, onExportPoster() {}}, null)
  assert.equal(hud.isModalOpen(), false)
  hud.setRide(makeView())
  hud.setRide(makeView({act: 'tempest', judge: {text: '完美', grade: 'perfect', seq: 1}}))
  hud.setRide(null)
  hud.setResult(makeData())
  assert.equal(hud.isModalOpen(), false)
  hud.setResult(null)
  hud.setFortune({tier: '上上签', title: '海神眷顾', line: '今日浪头顺风顺水。', bonusText: '券 +1'})
  hud.setFortune(null)
  hud.dispose()
  hud.dispose()
  hud.setRide(makeView())
  assert.equal(hud.isModalOpen(), false)
})

test('无 DOM 环境：海报渲染 / 抓拍 / 下载全部安全退化', () => {
  const fakeCanvas = {width: 0, height: 0, getContext: () => null}
  renderStormPoster(fakeCanvas, makeData())
  assert.equal(fakeCanvas.width, 1080)
  assert.equal(fakeCanvas.height, 1440)
  renderStormPoster(null, makeData())
  assert.equal(captureCanvasSnapshot(), null)
  assert.equal(captureCanvasSnapshot(null), null)
  assert.equal(downloadPosterPng(makeData()), false)
})

/* ---------- 2. posterMetrics 纯布局 ---------- */

test('posterMetrics：C..SSS 各评级印章配色与文件名正确，全树无 NaN', () => {
  for (const grade of ['C', 'B', 'A', 'S', 'SS', 'SSS']) {
    const m = posterMetrics(makeData({grade}))
    assertFiniteTree(m)
    assert.equal(m.grade, grade)
    assert.equal(m.stamp.text, grade)
    const gold = grade === 'S' || grade === 'SS' || grade === 'SSS'
    assert.equal(m.sealGold, gold)
    assert.equal(m.sealColor, gold ? '#f5d073' : '#c8352b')
    assert.equal(m.fileName, `merryland-storm-${grade}-1234567.png`)
    assert.equal(m.width, 1080)
    assert.equal(m.height, 1440)
    assert.ok(Math.abs((m.hero.y + m.hero.h) / m.height - 0.56) < 0.02, '上半画幅应约占 56% 高度')
    assert.equal(m.stats.cols.length, 4)
    assert.equal(
      m.stats.cols.reduce((s, c) => s + c.w, 0),
      m.stats.w,
    )
  }
})

test('posterMetrics：gildedFrame / poseidon 升格鎏金，非法评级兜底 C', () => {
  assert.equal(posterMetrics(makeData({grade: 'C', gildedFrame: true})).gilded, true)
  assert.equal(posterMetrics(makeData({grade: 'C', gildedFrame: true})).sealGold, true)
  assert.equal(posterMetrics(makeData({tier: 'poseidon'})).gilded, true)
  assert.equal(posterMetrics(makeData({tier: 'gilded', gildedFrame: false})).gilded, false)
  const bad = posterMetrics(makeData({grade: 'Z', tier: 'vip'}))
  assert.equal(bad.grade, 'C')
  assert.equal(bad.gilded, false)
  assertFiniteTree(bad)
})

test('posterMetrics：超越百分比夹取、高分格式化、空快照兜底', () => {
  assert.equal(posterMetrics(makeData({beatPct: 96.4})).beatPct, 96)
  assert.equal(posterMetrics(makeData({beatPct: 150})).beatPct, 100)
  assert.equal(posterMetrics(makeData({beatPct: -3})).beatPct, 0)
  assert.equal(posterMetrics(makeData({beatPct: NaN})).beatPct, 0)
  assert.equal(posterMetrics(makeData({beatPct: 98})).beatText, '超越 98% 游客')
  assert.equal(formatStormScore(1234567), '1,234,567')
  assert.equal(formatStormScore(0), '0')
  assert.equal(formatStormScore(999), '999')
  assert.equal(formatStormScore(1000), '1,000')
  assert.equal(formatStormScore(-5), '0')
  assert.equal(posterMetrics(makeData({score: 9876543210})).scoreText, '9,876,543,210')
  assert.equal(posterMetrics(makeData({snapshotDataUrl: null})).heroIsSnapshot, false)
  assert.equal(posterMetrics(makeData({snapshotDataUrl: 'data:image/jpeg;base64,x'})).heroIsSnapshot, true)
  assert.equal(posterMetrics(makeData({snapshotDataUrl: 'https://x/a.png'})).heroIsSnapshot, false)
})

test('posterMetrics：秘宝进度与脏输入全部夹取为有限值', () => {
  const m = posterMetrics(makeData({relicsOwned: 3, relicsTotal: 8}))
  assert.equal(m.relic.ratio, 0.375)
  assert.equal(m.relic.text, '3 / 8')
  assert.equal(posterMetrics(makeData({relicsOwned: 20, relicsTotal: 8})).relic.ratio, 1)
  assert.equal(posterMetrics(makeData({relicsOwned: 0, relicsTotal: 0})).relic.ratio, 0)
  const dirty = posterMetrics({
    grade: undefined,
    title: '',
    score: NaN,
    maxCombo: undefined,
    perfectRate: 2,
    peakG: NaN,
    rank: 0,
    totalRiders: -1,
    ticketsEarned: NaN,
    balance: NaN,
    tier: undefined,
    gildedFrame: undefined,
    relicsOwned: NaN,
    relicsTotal: NaN,
    newRelicName: undefined,
    captainRank: undefined,
    beatPct: NaN,
    snapshotDataUrl: undefined,
    board: undefined,
  })
  assertFiniteTree(dirty)
  assert.equal(dirty.grade, 'C')
  assert.equal(dirty.title.text, '破浪船长')
  assert.equal(dirty.perfectPct, 100)
  assert.equal(dirty.relic.ratio, 0)
})

/* ---------- 3. fake DOM：渲染、回调、清理 ---------- */

test('fake DOM：setRide 渲染战牌 / 舵条 / 升舱铜印，点击与数字键回调', () => {
  const doc = makeDoc()
  globalThis.document = doc
  try {
    const picked = []
    const hud = createStormHud({onSelectTier: id => picked.push(id)})
    const style = doc.getElementById('mld-storm-style')
    assert.ok(style, '应注入单一 style')
    assert.ok(doc.head.children.includes(style))
    assert.equal(doc.body.children.length, 1)
    const root = doc.body.children[0]

    hud.setRide(makeView())
    const ride = byClass(root, 'storm-ride')[0]
    assert.equal(ride.hidden, false)
    assert.ok(byClass(root, 'storm-score')[0].textContent.includes('1,234,567'))
    assert.ok(byClass(root, 'storm-combo')[0].textContent.includes('12 连击 ×3'))
    assert.ok(byClass(root, 'storm-rank')[0].textContent.includes('2'))
    const tierBtns = byClass(root, 'storm-tier')
    assert.equal(tierBtns.length, 3)
    assert.equal(tierBtns[0].classList.contains('is-selected') || tierBtns[0].className.includes('is-selected'), true)
    assert.equal(tierBtns[2].disabled, true, '不可负担的海神舱应禁用')
    tierBtns[1].click()
    assert.deepEqual(picked, ['gilded'])
    tierBtns[2].click()
    assert.deepEqual(picked, ['gilded'], '禁用档点击不应触发')
    doc.dispatch('keydown', {key: '1'})
    doc.dispatch('keydown', {key: '3'})
    assert.deepEqual(picked, ['gilded', 'free'], '数字键 3 对应不可负担档不触发')

    // 舵针与浪标走 transform
    const needleLayer = byClass(root, 'storm-layer').at(-1)
    assert.equal(needleLayer.style.transform, 'translateX(-20.00%)')
    const cueLayers = byClass(root, 'storm-layer').slice(0, 16)
    assert.equal(cueLayers[0].hidden, false)
    assert.equal(cueLayers[0].style.transform, 'translateX(-30.00%)')
    assert.equal(cueLayers[2].hidden, true, '已命中浪标应隐藏')
    assert.equal(cueLayers[3].hidden, true, '空池位应隐藏')

    // 判定大印按 seq 更新
    hud.setRide(makeView({act: 'surge', judge: {text: '完美', grade: 'perfect', seq: 7}}))
    const judge = byClass(root, 'storm-judge')[0]
    assert.equal(judge.hidden, false)
    assert.equal(judge.textContent, '完美')
    assert.ok(judge.className.includes('storm-judge-perfect'))
    assert.equal(byClass(root, 'storm-tiers')[0].hidden, true, '非 prepare 段隐藏升舱')
    hud.setRide(makeView({act: 'surge', judge: {text: '错失', grade: 'miss', seq: 8}}))
    assert.equal(judge.textContent, '错失')
    hud.setRide(null)
    assert.equal(ride.hidden, true)
    hud.dispose()
  } finally {
    delete globalThis.document
  }
})

test('fake DOM：setResult 战报卡、荣耀榜前 4、按钮回调与 Esc 关闭', () => {
  const doc = makeDoc()
  globalThis.document = doc
  try {
    const calls = []
    const hud = createStormHud({
      onExportPoster: () => calls.push('export'),
      onUpgradePhoto: () => calls.push('upgrade'),
      onCloseModal: () => calls.push('close'),
    })
    const root = doc.body.children[0]
    hud.setResult(makeData())
    assert.equal(hud.isModalOpen(), true)
    const card = byClass(root, 'storm-card')[0]
    assert.ok(card)
    assert.equal(byClass(root, 'storm-board-row').length, 4, '荣耀榜只取前 4')
    assert.equal(byClass(root, 'storm-board-row').filter(r => r.className.includes('is-me')).length, 1)
    assert.ok(byClass(root, 'storm-result-title')[0].textContent.includes('怒海龙王'))
    assert.ok(byClass(root, 'storm-result-score')[0].textContent.includes('1,234,567'))
    assert.ok(byClass(root, 'storm-result-relic')[0].textContent.includes('海神罗盘'))
    const btns = byClass(root, 'storm-btn')
    assert.equal(btns.length, 3)
    btns[0].click()
    btns[1].click()
    assert.deepEqual(calls, ['export', 'upgrade'])
    doc.dispatch('keydown', {key: 'Escape'})
    assert.deepEqual(calls, ['export', 'upgrade', 'close'])
    assert.equal(hud.isModalOpen(), false)
    assert.equal(byClass(root, 'storm-result')[0].hidden, true)

    // 已解锁鎏金框：不再出现升级按钮
    hud.setResult(makeData({gildedFrame: true}))
    assert.equal(byClass(root, 'storm-btn').length, 2)
    byClass(root, 'storm-btn').at(-1).click()
    assert.equal(hud.isModalOpen(), false)
    hud.setResult(makeData())
    hud.setResult(null)
    assert.equal(hud.isModalOpen(), false)
    hud.dispose()
  } finally {
    delete globalThis.document
  }
})

test('fake DOM：setFortune 轻卡片与 dispose 零残留', () => {
  const doc = makeDoc()
  globalThis.document = doc
  try {
    const hud = createStormHud({})
    const root = doc.body.children[0]
    hud.setFortune({tier: '上上签', title: '海神眷顾', line: '今日浪头顺风顺水。', bonusText: '券 +1'})
    const fortune = byClass(root, 'storm-fortune')[0]
    assert.equal(fortune.hidden, false)
    assert.ok(fortune.textContent.includes('海神眷顾'))
    assert.ok(fortune.textContent.includes('券 +1'))
    hud.setFortune(null)
    assert.equal(fortune.hidden, true)

    hud.setRide(makeView())
    hud.setResult(makeData())
    assert.ok(doc.listeners.get('keydown')?.length > 0)
    hud.dispose()
    assert.equal(doc.body.children.length, 0, 'body 零残留')
    assert.equal(doc.getElementById('mld-storm-style'), null, 'style 已移除')
    assert.equal(doc.head.children.length, 0)
    assert.equal((doc.listeners.get('keydown') ?? []).length, 0, '键盘监听已清空')
    assert.equal(hud.isModalOpen(), false)
    hud.dispose()
    hud.setRide(makeView())
    hud.setResult(makeData())
    assert.equal(doc.body.children.length, 0, 'dispose 后一切空操作')
  } finally {
    delete globalThis.document
  }
})

test('fake DOM：captureCanvasSnapshot 安全抓拍与 downloadPosterPng 文件名', () => {
  const doc = makeDoc()
  globalThis.document = doc
  try {
    assert.equal(captureCanvasSnapshot(), null, '无 canvas 返回 null')
    doc._canvas = {toDataURL: () => 'data:image/jpeg;base64,OK'}
    assert.equal(captureCanvasSnapshot(), 'data:image/jpeg;base64,OK')
    doc._canvas = {
      toDataURL: () => {
        throw new Error('tainted')
      },
    }
    assert.equal(captureCanvasSnapshot(), null, '污染画布静默 null')
    doc._canvas = null

    const data = makeData({grade: 'SSS', score: 7654321})
    assert.equal(downloadPosterPng(data), true)
    const anchors = doc.created.filter(n => n.tagName === 'A')
    assert.equal(anchors.length, 1)
    assert.equal(anchors[0].download, 'merryland-storm-SSS-7654321.png')
    assert.equal(anchors[0].clicked, true)
    assert.equal(anchors[0].parent, null, '临时锚点已移除')
    const canvases = doc.created.filter(n => n.tagName === 'CANVAS')
    assert.equal(canvases.at(-1).width, 1080)
    assert.equal(canvases.at(-1).height, 1440)
  } finally {
    delete globalThis.document
  }
})
