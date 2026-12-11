// 镭射战船 HUD + 1080×1440 战报明信片单测：Node 无 DOM 安全降级、mock DOM 状态流转 / Tab 切换 / 回调触发 /
// 明信片绘制与下载、dispose 彻底清理、源码视觉铁律审计（零单字印章 / 零旋转印框 / 零准星距离 / mld-ui 防穿透）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createLaserHud, renderLaserPostcard } from './hud.ts'
import { renderLaserPostcard as renderFromPostcard } from './postcard.ts'
import { CHEST_COST, DAILY_BONUS, LOADOUTS, MEDALS, SKINS, defaultProfile, skinById } from './catalog.ts'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const memento = (over = {}) => ({
  code: 'MLD-LX-TEST',
  dateStr: '2026-12-07',
  skinId: 'sovereign',
  skinName: '皇家海王鎏金号',
  rankName: '铁甲舰长',
  grade: 'S+',
  rank: 1,
  hits: 32,
  score: 12345,
  maxCombo: 9,
  overdriveHits: 6,
  volcanoKills: 3,
  beatPct: 92,
  reward: 17,
  bountyWon: 12,
  winStreak: 3,
  newMedals: ['captain', 'volcano'],
  motto: '一炮定南洋，海王亦让旗',
  ...over,
})

const battleState = (over = {}) => ({
  active: true,
  phase: 'fight',
  timeLeft: 75,
  erupting: false,
  volcanoHp: 0,
  volcanoMaxHp: 100,
  rank: 2,
  hits: 14,
  score: 1840,
  combo: 3,
  charge: 64,
  boostReady: true,
  boostRatio: 0.5,
  tripleLeft: 0,
  shieldOn: false,
  locked: true,
  targetDist: 12.4,
  hitFlash: 0,
  hitMark: 0,
  banner: null,
  ...over,
})

function makeCb() {
  const state = {
    balance: 12,
    profile: {
      ...defaultProfile(),
      ownedSkins: ['totem', 'jade'],
      equippedSkin: 'totem',
      careerScore: 2400,
      bestScore: 5200,
      wins: 7,
      bestCombo: 9,
      totalVolcanoKills: 12,
      medals: ['captain', 'combo5'],
      pity: 3,
    },
    calls: { boost: 0, over: 0, fire: 0, daily: 0, arm: [], equip: [], draw: 0, skinChanged: [] },
  }
  const cb = {
    onBoost() { state.calls.boost++ },
    onOverdrive() { state.calls.over++ },
    onFire() { state.calls.fire++ },
    onClaimDaily() {
      state.calls.daily++
      if (state.profile.dailyBonusDay === today()) return { ok: false, gained: 0, balance: state.balance }
      state.balance += DAILY_BONUS
      state.profile = { ...state.profile, dailyBonusDay: today() }
      return { ok: true, gained: DAILY_BONUS, balance: state.balance }
    },
    onToggleArm(key) {
      state.calls.arm.push(key)
      state.profile = { ...state.profile, armed: { ...state.profile.armed, [key]: !state.profile.armed[key] } }
    },
    onEquipOrBuy(id) {
      state.calls.equip.push(id)
      const skin = skinById(id)
      if (state.profile.ownedSkins.includes(id)) {
        state.profile = { ...state.profile, equippedSkin: id }
        return { ok: true, bought: false, balance: state.balance }
      }
      if (state.balance < skin.cost) return { ok: false, bought: false, need: skin.cost - state.balance, balance: state.balance }
      state.balance -= skin.cost
      state.profile = { ...state.profile, ownedSkins: [...state.profile.ownedSkins, id], equippedSkin: id }
      return { ok: true, bought: true, balance: state.balance }
    },
    onDrawChest() {
      state.calls.draw++
      if (state.balance < CHEST_COST) return { ok: false, need: CHEST_COST - state.balance, pity: state.profile.pity, balance: state.balance }
      state.balance -= CHEST_COST
      const skin = skinById('magma')
      const isNew = !state.profile.ownedSkins.includes(skin.id)
      state.profile = {
        ...state.profile,
        ownedSkins: isNew ? [...state.profile.ownedSkins, skin.id] : state.profile.ownedSkins,
        equippedSkin: skin.id,
        pity: state.profile.pity + 1,
        draws: state.profile.draws + 1,
      }
      return { ok: true, skin, isNew, duplicateRefund: isNew ? 0 : 1, star: isNew ? 0 : 1, pityTriggered: false, pity: state.profile.pity, balance: state.balance }
    },
    getProfile: () => state.profile,
    getBalance: () => state.balance,
    onSkinChanged(id) { state.calls.skinChanged.push(id) },
    captureCanvas: () => null,
  }
  return { cb, state }
}

/* ---------- 轻量 fake DOM / Canvas ---------- */

function makeCtx() {
  const calls = []
  const target = {
    calls,
    measureText(t) { calls.push(['measureText', [t]]); return { width: String(t).length * 10 } },
    createLinearGradient(...a) { calls.push(['createLinearGradient', a]); return { addColorStop() {} } },
    createRadialGradient(...a) { calls.push(['createRadialGradient', a]); return { addColorStop() {} } },
  }
  return new Proxy(target, {
    get(t, p) {
      if (p in t) return t[p]
      if (typeof p !== 'string') return undefined
      return (...args) => { calls.push([p, args]) }
    },
    set(t, p, v) { t[p] = v; return true },
  })
}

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
    dataset: {},
    listeners: new Map(),
    _text: '',
    _html: '',
    offsetWidth: 0,
    width: 0,
    height: 0,
    style: { setProperty(k, v) { this[k] = v } },
    classList: {
      _set: new Set(),
      add(...cs) { for (const c of cs) this._set.add(c) },
      remove(...cs) { for (const c of cs) this._set.delete(c) },
      toggle(c, force) {
        const on = force === undefined ? !this._set.has(c) : !!force
        if (on) this._set.add(c)
        else this._set.delete(c)
        return on
      },
      contains(c) { return this._set.has(c) },
    },
    get parentElement() { return node.parent },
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
    removeAttribute(k) { delete node.attrs[k] },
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
      for (const f of [...(node.listeners.get(t) ?? [])]) f({ type: t, ...ev })
    },
    click() {
      if (node.disabled) return
      node.clicked = true
      node.dispatch('click', { target: node })
    },
  }
  if (node.tagName === 'CANVAS') {
    node._ctx = makeCtx()
    node.getContext = type => (type === '2d' ? node._ctx : null)
    node.toDataURL = () => 'data:image/png;base64,TEST'
  } else {
    node.getContext = () => null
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

const byClass = (root, cls) => walk(root).filter(n => typeof n.className === 'string' && n.className.split(/\s+/).includes(cls))
const one = (root, cls) => byClass(root, cls)[0]

function makeDoc({ host = true } = {}) {
  const head = makeEl('head')
  const body = makeEl('body')
  const doc = {
    head,
    body,
    created: [],
    listeners: new Map(),
    _host: null,
    createElement(tag) {
      const n = makeEl(tag)
      doc.created.push(n)
      return n
    },
    createElementNS(_ns, tag) { return doc.createElement(tag) },
    getElementById(id) { return findById(head, id) ?? findById(body, id) },
    querySelector(sel) { return sel === '.mld-ui .mld-park' ? doc._host : null },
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
      for (const f of [...(doc.listeners.get(t) ?? [])]) f({ type: t, stopPropagation() {}, ...ev })
    },
  }
  if (host) {
    const ui = makeEl('div')
    ui.className = 'mld-ui'
    const park = makeEl('div')
    park.className = 'mld-park'
    ui.append(park)
    body.append(ui)
    doc._host = park
  }
  return doc
}

function withDoc(fn, opts) {
  const doc = makeDoc(opts)
  globalThis.document = doc
  try {
    fn(doc)
  } finally {
    delete globalThis.document
  }
}

const esc = doc => doc.dispatch('keydown', { key: 'Escape' })

/* ---------- 1. Node 无 DOM 安全降级 ---------- */

test('无 DOM：createLaserHud 全生命周期空操作不抛错，回调零触发', () => {
  assert.equal(typeof document, 'undefined')
  const { cb, state } = makeCb()
  const hud = createLaserHud(cb)
  assert.equal(hud.armoryOpen, false)
  assert.equal(hud.reportOpen, false)
  assert.doesNotThrow(() => {
    hud.setBattle(battleState())
    hud.setBattle(battleState({ erupting: true, volcanoHp: 60, banner: '火山沸腾 · 得分×2', combo: 8, hitMark: 1, hitFlash: 0.7 }))
    hud.setBattle(null)
    hud.setDockBadge({ visible: true, balance: 12, skinName: '图腾黄金号', armedCount: 1, dailyReady: true })
    hud.openArmory()
    hud.openArmory('skins')
    hud.closeArmory()
    hud.showReport(memento())
    hud.closeReport()
    hud.dispose()
    hud.dispose()
    hud.setBattle(battleState())
    hud.openArmory('profile')
    hud.showReport(memento())
    hud.closeReport()
    hud.closeArmory()
  })
  assert.equal(hud.armoryOpen, false)
  assert.equal(hud.reportOpen, false)
  assert.equal(hud.renderPostcard(memento()), null)
  assert.deepEqual(state.calls, { boost: 0, over: 0, fire: 0, daily: 0, arm: [], equip: [], draw: 0, skinChanged: [] })
})

test('无 DOM：renderLaserPostcard 返回 null 绝不抛（含伪 srcCanvas）', () => {
  assert.equal(renderLaserPostcard(memento()), null)
  assert.equal(renderLaserPostcard(memento(), { width: 800, height: 600, getContext: () => null }), null)
  assert.equal(renderLaserPostcard(memento({ grade: 'B', newMedals: [] }), null), null)
})

/* ---------- 2. mock DOM：作战 HUD ---------- */

test('作战 HUD：战况匾 / 火山血格 / 连击 / 三叉金盾 / 横幅 / 准星 / 压边', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  assert.ok(root, '挂载到 .mld-ui .mld-park')
  assert.ok(doc.getElementById('mld-laser-hud-style'), '唯一 style 注入 head')

  hud.setBattle(battleState())
  assert.equal(one(root, 'mld-lx-time').textContent, '75')
  assert.equal(one(root, 'mld-lx-rank').textContent, '第2名')
  assert.equal(one(root, 'mld-lx-score').textContent, '1,840 分')
  assert.equal(one(root, 'mld-lx-combo').textContent, '×3')
  assert.equal(one(root, 'mld-lx-combo').hidden, false)
  assert.equal(one(root, 'mld-lx-aim').hidden, false, 'fight 显示准星')
  assert.equal(one(root, 'mld-lx-aim').dataset.lock, '1')
  assert.equal(byClass(root, 'mld-lx-aim-dist').length, 0, '准星下方无距离数字节点')
  assert.ok(!walk(root).some(n => /^\d+m$/.test(n._text)), '锁定距离不再以文字渲染')
  assert.equal(one(root, 'mld-lx-hp').hidden, true, '非沸腾期不显示血格')

  hud.setBattle(battleState({ erupting: true, volcanoHp: 60, banner: '火山沸腾 · 得分×2', tripleLeft: 8, shieldOn: true, combo: 1, hitFlash: 0.8 }))
  const plate = one(root, 'mld-lx-plate')
  assert.equal(plate.dataset.erupt, '1')
  assert.equal(one(root, 'mld-lx-hp').hidden, false)
  assert.equal(byClass(root, 'mld-lx-hp')[0].children.filter(c => c.dataset.on === '1').length, 3, '60% 血量亮 3 格')
  assert.equal(one(root, 'mld-lx-banner').textContent, '火山沸腾 · 得分×2')
  assert.equal(one(root, 'mld-lx-banner').hidden, false)
  assert.equal(one(root, 'mld-lx-combo').hidden, true, 'combo<2 隐藏')
  assert.equal(one(root, 'mld-lx-buff-triple').hidden, false)
  assert.equal(one(root, 'mld-lx-buff-triple').textContent, '三叉 8s')
  assert.equal(one(root, 'mld-lx-buff-shield').hidden, false)
  assert.equal(Number(one(root, 'mld-lx-vignette').style.opacity), 0.72)

  hud.setBattle(battleState({ phase: 'launch', banner: null }))
  assert.equal(one(root, 'mld-lx-aim').hidden, true, '非 fight 隐藏准星')
  assert.equal(one(root, 'mld-lx-banner').hidden, true)

  hud.setBattle(null)
  assert.equal(root.children[0].hidden, true, '整层收起')
  hud.dispose()
}))

test('双技能仪：满能鎏金 / 冷却禁用 / 点击触发 onBoost onOverdrive onFire', () => withDoc(doc => {
  const { cb, state } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  hud.setBattle(battleState({ charge: 64, boostReady: false }))
  const skills = byClass(root, 'mld-lx-skill')
  const boostB = skills.find(b => b.dataset.kind === 'boost')
  const overB = skills.find(b => b.dataset.kind === 'over')
  const fireB = skills.find(b => b.dataset.kind === 'fire')
  assert.equal(boostB.disabled, true, '冷却中禁用')
  assert.equal(overB.disabled, true, '未满能禁用')
  boostB.click()
  overB.click()
  assert.equal(state.calls.boost, 0)
  assert.equal(state.calls.over, 0)

  hud.setBattle(battleState({ charge: 100, boostReady: true, boostRatio: 1 }))
  assert.equal(boostB.disabled, false)
  assert.equal(overB.disabled, false)
  assert.equal(overB.dataset.full, '1', '满能鎏金高亮')
  boostB.click()
  overB.click()
  fireB.click()
  assert.equal(state.calls.boost, 1)
  assert.equal(state.calls.over, 1)
  assert.equal(state.calls.fire, 1)
  hud.dispose()
}))

/* ---------- 3. 码头轻量提示条 ---------- */

test('船坞签：右上「船坞 · N 券 [B]」/ 红点 / 点击开船坞 / 对战与离场隐藏', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  const dock = one(root, 'mld-lx-dock')
  assert.equal(dock.hidden, true)
  hud.setDockBadge({ visible: true, balance: 12, skinName: '图腾黄金号', armedCount: 1, dailyReady: true })
  assert.equal(dock.hidden, false)
  assert.equal(one(root, 'mld-lx-dock-name').textContent, '船坞', '签名')
  assert.ok(dock.textContent.includes('券'))
  assert.equal(one(root, 'mld-lx-dock-bal').textContent, '12 券')
  assert.ok(byClass(dock, 'mld-lx-capkey').some(n => n.textContent === 'B'), 'B 键帽')
  assert.equal(one(root, 'mld-lx-dock-dot').hidden, false, 'dailyReady 红点')
  dock.click()
  assert.equal(hud.armoryOpen, true, '点击提示条打开军械库')
  assert.equal(dock.hidden, true, '打开军械库时隐藏码头提示条')
  hud.closeArmory()
  assert.equal(dock.hidden, false, '关闭军械库后恢复码头提示条')
  hud.setDockBadge({ visible: true, balance: 9, skinName: '碧玉海神号', armedCount: 0, dailyReady: false })
  assert.equal(one(root, 'mld-lx-dock-dot').hidden, true)
  hud.setBattle(battleState())
  assert.equal(dock.hidden, true, '对战中隐藏提示条')
  hud.setBattle(null)
  hud.setDockBadge({ visible: false, balance: 9, skinName: '碧玉海神号', armedCount: 0, dailyReady: false })
  assert.equal(dock.hidden, true, '离场立即隐藏')
  hud.dispose()
}))

/* ---------- 4. 军械库三 Tab ---------- */

test('军械库 Tab1 战备倍投：勾选回调 / 总券数 / 每日军饷', () => withDoc(doc => {
  const { cb, state } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  hud.openArmory()
  assert.equal(hud.armoryOpen, true)
  const tabs = byClass(root, 'mld-lx-tab')
  assert.equal(tabs.length, 3)
  assert.equal(tabs[0].attrs['aria-selected'], 'true')
  const rows = byClass(root, 'mld-lx-arm')
  assert.equal(rows.length, 3)
  const armIcos = byClass(root, 'mld-lx-arm-ico')
  assert.equal(armIcos.length, 3, '战备线条图标')
  assert.ok(armIcos.every(n => n.innerHTML.includes('<svg') && n.textContent === ''), '战备零单字方印')
  rows[0].click()
  assert.deepEqual(state.calls.arm, ['bountyBet'])
  assert.equal(byClass(root, 'mld-lx-arm')[0].dataset.armed, '1')
  assert.equal(one(root, 'mld-lx-armtotal').textContent, '下一局出港时扣券3 券')
  rows[1].click()
  assert.equal(one(root, 'mld-lx-armtotal').textContent, '下一局出港时扣券5 券')
  byClass(root, 'mld-lx-arm')[0].click()
  assert.equal(one(root, 'mld-lx-armtotal').textContent, '下一局出港时扣券2 券')

  const daily = one(root, 'mld-lx-daily')
  assert.equal(daily.disabled, false)
  assert.equal(daily.textContent, `领 +${DAILY_BONUS} 券`)
  daily.click()
  assert.equal(state.calls.daily, 1)
  assert.equal(state.balance, 12 + DAILY_BONUS)
  assert.equal(one(root, 'mld-lx-daily').disabled, true)
  assert.equal(one(root, 'mld-lx-daily').textContent, '今日已领')
  assert.equal(one(root, 'mld-lx-balance').textContent, String(12 + DAILY_BONUS))
  hud.dispose()
}))

test('军械库 Tab2 旗舰涂装：换装实时 onSkinChanged / 直购不足提示 / 盲盒开箱与保底', () => withDoc(doc => {
  const { cb, state } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  hud.openArmory('skins')
  const tabs = byClass(root, 'mld-lx-tab')
  assert.equal(tabs[1].attrs['aria-selected'], 'true')
  const rows = byClass(root, 'mld-lx-skin')
  assert.equal(rows.length, SKINS.length)
  assert.equal(rows[0].dataset.equipped, '1')
  // 切已拥有涂装
  rows[1].children.find(c => c.tagName === 'BUTTON').click()
  assert.deepEqual(state.calls.equip, ['jade'])
  assert.deepEqual(state.calls.skinChanged, ['jade'], '换装实时变色回调')
  assert.equal(byClass(root, 'mld-lx-skin')[1].dataset.equipped, '1')
  // 直购不足（magma 16 券 > 12 券）
  byClass(root, 'mld-lx-skin')[3].children.find(c => c.tagName === 'BUTTON').click()
  assert.equal(one(root, 'mld-lx-note').dataset.tone, 'bad')
  assert.ok(one(root, 'mld-lx-note').textContent.includes('还差 4 券'))
  // 盲盒：先不足后成功
  const drawBtn = () => byClass(root, 'mld-lx-chest-row')[0].children.find(c => c.tagName === 'BUTTON')
  assert.equal(one(root, 'mld-lx-chest-pity').textContent, '保底 3/8')
  state.balance = 2
  drawBtn().click()
  assert.equal(state.calls.draw, 1)
  assert.ok(one(root, 'mld-lx-note').textContent.includes('还差 1 券'))
  state.balance = 30
  drawBtn().click()
  assert.equal(state.calls.draw, 2)
  const strip = one(root, 'mld-lx-draw')
  assert.ok(strip, '开箱结果条')
  assert.ok(strip.textContent.includes('火山赤炎号'))
  assert.ok(strip.textContent.includes('新旗舰入坞'))
  assert.equal(state.calls.skinChanged.at(-1), 'magma', '抽中即装备变色')
  assert.equal(one(root, 'mld-lx-chest-pity').textContent, '保底 4/8')
  // 重复抽 → 升星返券
  drawBtn().click()
  assert.ok(one(root, 'mld-lx-draw').textContent.includes('重复升星 1 · 返 1 券'))
  hud.dispose()
}))

test('军械库 Tab3 海王档案：军衔线条徽标 / 晋升进度 / 生涯数据 / 5 枚勋章', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  hud.openArmory('profile')
  assert.equal(byClass(root, 'mld-lx-tab')[2].attrs['aria-selected'], 'true')
  const rankIco = one(root, 'mld-lx-rank-ico')
  assert.ok(rankIco.innerHTML.includes('<svg'), '军衔线条图标')
  assert.equal(rankIco.textContent, '', '军衔零单字章')
  assert.equal(byClass(root, 'mld-lx-rankseal').length, 0)
  assert.ok(one(root, 'mld-lx-rankname').textContent.includes('甲板大副'))
  assert.ok(one(root, 'mld-lx-ranknext').textContent.includes('铁甲舰长'))
  assert.ok(one(root, 'mld-lx-ranknext').textContent.includes('1,400'))
  const barFill = one(root, 'mld-lx-rankbar').children[0]
  assert.equal(barFill.style.width, '30.0%', '(2400-1800)/(3800-1800)')
  const stats = byClass(root, 'mld-lx-stat')
  assert.equal(stats.length, 4)
  assert.equal(stats[0].textContent, '5,200最高分')
  assert.equal(stats[1].textContent, '7总胜场')
  assert.equal(stats[2].textContent, '×9最高连击')
  assert.equal(stats[3].textContent, '12击破火山')
  const medals = byClass(root, 'mld-lx-medal')
  assert.equal(medals.length, MEDALS.length)
  assert.equal(medals.filter(m => m.dataset.owned === '1').length, 2)
  const medalIcos = byClass(root, 'mld-lx-medal-ico')
  assert.equal(medalIcos.length, MEDALS.length, '勋章线条图标')
  assert.ok(medalIcos.every(n => n.innerHTML.includes('<svg') && n.textContent === ''), '勋章零单字章')
  assert.ok(medals.every((m, i) => m.textContent === MEDALS[i].name), '勋章只展示文字名称')
  hud.dispose()
}))

test('军械库关闭：× / 遮罩两通道（Esc 归园区按键仲裁 keys.ts），弹窗互斥', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  hud.openArmory()
  one(root, 'mld-lx-x').click()
  assert.equal(hud.armoryOpen, false)
  hud.openArmory('skins')
  esc(doc)
  assert.equal(hud.armoryOpen, true, 'HUD 自己不挂 Esc（由 keys.ts 仲裁调 closeArmory，免得与宿主双响）')
  hud.closeArmory()
  assert.equal(hud.armoryOpen, false)
  hud.openArmory()
  const scrim = byClass(root, 'mld-lx-scrim')[0]
  scrim.dispatch('click', { target: scrim })
  assert.equal(hud.armoryOpen, false)
  hud.showReport(memento())
  hud.openArmory()
  assert.equal(hud.reportOpen, false, '开军械库自动关战报')
  hud.showReport(memento())
  assert.equal(hud.armoryOpen, false, '开战报自动关军械库')
  hud.closeReport()
  assert.equal((doc.listeners.get('keydown') ?? []).length, 0, '全关后 Esc 解绑')
  hud.dispose()
}))

/* ---------- 5. 战报卡与明信片 ---------- */

test('战报卡：端正等级徽标 / 六格数据 / 新勋章 / 保存 PNG 下载反馈 / 船坞改装直切', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  hud.showReport(memento())
  assert.equal(hud.reportOpen, true)
  assert.equal(one(root, 'mld-lx-grade').children[0].textContent, 'S+')
  assert.equal(one(root, 'mld-lx-grade').children[1].textContent, '铁甲舰长')
  assert.equal(one(root, 'mld-lx-report-code').textContent, 'MLD-LX-TEST · 2026-12-07')
  const cells = byClass(root, 'mld-lx-cell')
  assert.equal(cells.length, 6)
  assert.equal(cells[0].children[1].textContent, '32')
  assert.equal(cells[1].children[1].textContent, '12,345')
  assert.equal(cells[2].children[1].textContent, '×9')
  assert.equal(cells[3].children[1].textContent, '92%')
  assert.equal(cells[4].children[1].textContent, '+17')
  assert.equal(cells[4].dataset.hot, '1')
  assert.equal(cells[5].children[1].textContent, '+12')
  assert.ok(one(root, 'mld-lx-report-medals').textContent.includes('舰长 · 火山猎手'))
  assert.ok(one(root, 'mld-lx-report-motto').textContent.includes('一炮定南洋'))

  const actions = one(root, 'mld-lx-report-actions').children
  actions[0].click()
  const a = doc.created.find(n => n.tagName === 'A')
  assert.ok(a, '生成下载锚点')
  assert.equal(a.clicked, true)
  assert.equal(a.download, '笑满天镭射战报-S+-MLD-LX-TEST.png')
  assert.ok(a.href.startsWith('data:image/png'))
  assert.equal(one(root, 'mld-lx-report-note').dataset.tone, 'good')
  assert.ok(one(root, 'mld-lx-report-note').textContent.includes('已保存'))
  const canvas = doc.created.find(n => n.tagName === 'CANVAS')
  assert.equal(canvas.width, 1080)
  assert.equal(canvas.height, 1440)

  actions[1].click()
  assert.equal(hud.reportOpen, false)
  assert.equal(hud.armoryOpen, true)
  assert.equal(byClass(root, 'mld-lx-tab')[1].attrs['aria-selected'], 'true', '直切旗舰涂装')
  hud.closeArmory()
  hud.showReport(memento({ grade: 'B', newMedals: [], bountyWon: 0 }))
  assert.equal(one(root, 'mld-lx-report-medals').hidden, true)
  assert.equal(byClass(root, 'mld-lx-cell')[5].children[1].textContent, '—')
  one(root, 'mld-lx-report-actions').children[2].click()
  assert.equal(hud.reportOpen, false)
  hud.showReport(memento())
  esc(doc)
  assert.equal(hud.reportOpen, true, 'Esc 归 keys.ts 仲裁（index.ts panel.close → closeReport），HUD 不自挂')
  hud.closeReport()
  assert.equal(hud.reportOpen, false)
  hud.dispose()
}))

test('renderLaserPostcard：hud.ts re-export 同源，1080×1440 全量绘制，srcCanvas 居中裁剪优先，缺省程序插画', () => withDoc(doc => {
  assert.equal(renderLaserPostcard, renderFromPostcard, 'hud.ts re-export 与 postcard.ts 同一函数')
  const m = memento()
  const canvas = renderLaserPostcard(m)
  assert.ok(canvas)
  assert.equal(canvas.width, 1080)
  assert.equal(canvas.height, 1440)
  const texts = canvas._ctx.calls.filter(c => c[0] === 'fillText').map(c => String(c[1][0]))
  for (const want of ['桂林OL · 兴安笑满天', '镭射战船', 'PACIFIC LASER', '12,345', '第1名 · 击败92%舰长', 'S+', '铁甲舰长', '旗舰 · 皇家海王鎏金号', '「一炮定南洋，海王亦让旗」', '桂林OL · 笑满天打卡']) {
    assert.ok(texts.includes(want), `明信片含「${want}」`)
  }
  assert.ok(canvas._ctx.calls.some(c => c[0] === 'drawImage') === false, '无实时画面走程序插画')
  assert.ok(canvas._ctx.calls.some(c => c[0] === 'createLinearGradient'), '程序插画有渐变')
  assert.ok(!canvas._ctx.calls.some(c => c[0] === 'rotate'), '等级徽标端正，零旋转印框')

  const src = makeEl('canvas')
  src.width = 800
  src.height = 600
  const shot = renderLaserPostcard(m, src)
  const draw = shot._ctx.calls.find(c => c[0] === 'drawImage')
  assert.ok(draw, '实时画面铺满上半幅')
  assert.equal(draw[1][0], src)
  // 800×600 → cover 1080×760：scale=1.35，dw=1080 dh=810，y=(760-810)/2=-25
  assert.equal(draw[1][1], 0)
  assert.equal(draw[1][2], -25)
  assert.equal(draw[1][3], 1080)
  assert.equal(draw[1][4], 810)

  const zero = makeEl('canvas')
  const fallback = renderLaserPostcard(m, zero)
  assert.ok(!fallback._ctx.calls.some(c => c[0] === 'drawImage'), '零尺寸画面回退插画')

  // captureCanvas 集成：缺省取实时画面，显式 null 覆盖
  const { cb } = makeCb()
  cb.captureCanvas = () => src
  const hud = createLaserHud(cb)
  assert.ok(hud.renderPostcard(m)._ctx.calls.some(c => c[0] === 'drawImage'))
  assert.ok(!hud.renderPostcard(m, null)._ctx.calls.some(c => c[0] === 'drawImage'))
  hud.dispose()
}))

/* ---------- 6. dispose 彻底清理 ---------- */

test('dispose：DOM / style / Esc 监听全清，二次 dispose 与后续调用安全', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  hud.setBattle(battleState())
  hud.openArmory('skins')
  assert.ok(doc.getElementById('mld-laser-hud-style'))
  assert.equal(doc._host.children.length, 1)
  assert.equal((doc.listeners.get('keydown') ?? []).length, 0, '弹窗开着也不自挂 keydown（Esc 归 keys.ts 仲裁）')
  hud.dispose()
  assert.equal(doc._host.children.length, 0, '根节点摘除')
  assert.equal(doc.getElementById('mld-laser-hud-style'), null, 'style 摘除')
  assert.equal((doc.listeners.get('keydown') ?? []).length, 0, 'Esc 解绑')
  assert.equal(hud.armoryOpen, false)
  assert.equal(hud.reportOpen, false)
  assert.doesNotThrow(() => {
    hud.dispose()
    hud.setBattle(battleState())
    hud.setDockBadge({ visible: true, balance: 1, skinName: '图腾黄金号', armedCount: 0, dailyReady: false })
    hud.openArmory()
    hud.showReport(memento())
    hud.closeArmory()
    hud.closeReport()
  })
  assert.equal(doc._host.children.length, 0, 'dispose 后不再挂载')
}))

test('无 .mld-park 宿主：回退 body 浮动挂载不抛错且保留 mld-ui 防穿透类', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  hud.setBattle(battleState())
  assert.equal(doc.body.children.length, 1)
  assert.ok(doc.body.children[0].classList.contains('mld-lx-floating'))
  assert.ok(doc.body.children[0].className.includes('mld-ui'), '浮动挂载仍带 mld-ui')
  hud.dispose()
  assert.equal(doc.body.children.length, 0)
}, { host: false }))

test('触屏防穿透：根节点 / 码头提示条 / 军械库与战报弹层全部挂 mld-ui 白名单类', () => withDoc(doc => {
  const { cb } = makeCb()
  const hud = createLaserHud(cb)
  const root = doc._host.children[0]
  assert.ok(root.className.includes('mld-ui'), '根节点 mld-ui')
  assert.ok(one(root, 'mld-lx-dock').className.includes('mld-ui'), '码头提示条 mld-ui')
  const scrims = byClass(root, 'mld-lx-scrim')
  assert.equal(scrims.length, 2, '军械库 + 战报两个弹层')
  assert.ok(scrims.every(s => s.className.includes('mld-ui')), '弹层容器全部 mld-ui')
  hud.dispose()
}))

/* ---------- 7. 源码视觉铁律审计 ---------- */

test('源码审计：禁 backdrop-filter / 紫蓝霓虹 / emoji / 999px 胶囊 / 新动画循环 / 未标记随机，动效 ≤200ms', () => {
  const src = readFileSync(new URL('./hud.ts', import.meta.url), 'utf8')
  const postcardSrc = readFileSync(new URL('./postcard.ts', import.meta.url), 'utf8')
  for (const [name, code] of [['hud.ts', src], ['postcard.ts', postcardSrc]]) {
    assert.ok(!/backdrop-filter/i.test(code), `${name} 禁玻璃拟态`)
    assert.ok(!/#8b5cf6|#a855f7|#00f5ff|#7c3aed|#6366f1/i.test(code), `${name} 禁紫蓝霓虹`)
    assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\uFE0F/u.test(code), `${name} 禁 emoji`)
    assert.ok(!/border-radius:\s*999/.test(code), `${name} 禁通用 999px 胶囊`)
    assert.ok(!/requestAnimationFrame|setAnimationLoop/.test(code), `${name} 不新增动画循环`)
    assert.ok(!/Math\.random/.test(code), `${name} 不用未标记随机`)
    for (const decl of code.match(/transition:[^;]+;/g) ?? []) {
      for (const [, n, unit] of decl.matchAll(/(\d+(?:\.\d+)?)(m?s)\b/g)) {
        const ms = unit === 's' ? Number(n) * 1000 : Number(n)
        assert.ok(ms <= 200, `${name} transition 超 200ms：${decl}`)
      }
    }
  }
  assert.ok(src.includes("STYLE_ID = 'mld-laser-hud-style'"), '指定 style id')
  assert.ok(src.includes('cubic-bezier(0.23, 1, 0.32, 1)'), '统一克制缓动')
  assert.ok(src.includes("querySelector<HTMLElement>('.mld-ui .mld-park')"), '指定挂载点')
  assert.ok(src.includes('stroke-width="1.8"'), '统一 1.8 线宽矢量图标')
  assert.ok(src.includes('scale(0.97)'), '按钮触感反馈')
  for (const token of ['--mld-navy', '--mld-cream', '--mld-red', '--mld-mustard', '--mld-brass', '--mld-teal', '--mld-disp', '--mld-num', '--mld-rule', '--mld-rivets', '--mld-drop', '--mld-notch']) {
    assert.ok(src.includes(token), `复用令牌 ${token}`)
  }
})

test('源码审计：零单字印章 / 零旋转印框 / 零准星距离 / 横幅底中 / hud.ts ≤1000 行且 re-export 明信片', () => {
  const src = readFileSync(new URL('./hud.ts', import.meta.url), 'utf8')
  const postcardSrc = readFileSync(new URL('./postcard.ts', import.meta.url), 'utf8')
  assert.ok(src.split('\n').length <= 1000, `hud.ts 行数 ${src.split('\n').length} ≤ 1000`)
  assert.ok(src.includes("export { renderLaserPostcard } from './postcard.ts'"), '明信片 re-export 签名不变')
  // 零单字印章：不再读取 catalog 的 seal 字段，也不存在单字方印类
  for (const [name, code] of [['hud.ts', src], ['postcard.ts', postcardSrc]]) {
    assert.ok(!/\.seal\b/.test(code), `${name} 不渲染 catalog 单字 seal`)
    assert.ok(!/mld-lx-(arm-seal|rankseal|medal-seal|seal)\b/.test(code), `${name} 无单字方印类残留`)
  }
  // 零旋转印框：等级徽标 CSS 无 rotate / transform，明信片 Canvas 无 ctx.rotate
  const gradeRule = src.match(/\.mld-lx-grade \{[^}]*\}/)?.[0] ?? ''
  assert.ok(gradeRule.length > 0, '存在等级徽标样式')
  assert.ok(!/rotate|transform/.test(gradeRule), '等级徽标端正无旋转')
  assert.ok(!/inset 0 0 0 2\.5px var\(--mld-red/.test(gradeRule), '无三层框红印')
  assert.ok(src.includes('border-top: 1px solid'), '等级徽标轻细分割线')
  assert.ok(!/\.rotate\(/.test(postcardSrc), '明信片零旋转印框')
  // 零准星距离数字
  assert.ok(!src.includes('mld-lx-aim-dist'), '无准星距离节点类')
  assert.ok(!/targetDist\)\}m/.test(src), '无距离文字更新逻辑')
  assert.ok(src.includes('readonly targetDist: number'), 'targetDist 类型兼容保留')
  // 横幅底中字幕位：bottom 定位，不占顶中
  const bannerRule = src.match(/\.mld-lx-banner \{[^}]*\}/)?.[0] ?? ''
  assert.ok(bannerRule.includes('bottom:') && !bannerRule.includes('top:'), '横幅位于底部中间')
  assert.ok(bannerRule.includes('left: 50%'), '横幅水平居中')
  // 船坞签：右上状态区，挂在小地图（+ 返程签）正下方，不占底中 F 提示 / 底栏
  const dockRule = src.match(/\.mld-lx-root \.mld-lx-dock\.mld-ui \{[^}]*\}/)?.[0] ?? ''
  assert.ok(dockRule.includes('right:') && dockRule.includes('var(--mld-map'), '船坞签右上、跟小地图边长走')
  assert.ok(!dockRule.includes('bottom: calc'), '不再底中')
  // mld-ui 触屏防穿透白名单类
  assert.ok(src.includes("'mld-lx-root mld-ui'"), '根节点 mld-ui')
  assert.ok(src.includes("'mld-lx-dock mld-ui'"), '码头提示条 mld-ui')
  assert.equal((src.match(/'mld-lx-scrim mld-ui'/g) ?? []).length, 2, '军械库与战报弹层 mld-ui')
})