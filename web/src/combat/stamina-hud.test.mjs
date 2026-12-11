import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {
  STAMINA_METER_FULL,
  WALK_STAMINA_EVENT,
  bindStaminaMeter,
  mountStaminaMeter,
  staminaMeterHtml,
  staminaMeterView,
  staminaValueText,
} from './stamina-hud.ts'
import {STAMINA_LOW_RATIO, STAMINA_MAX_SEC, createStaminaController} from '../walk/stamina.ts'

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 只实现 bindStaminaMeter 用到的两个接口，记下每一次 DOM 写。 */
function fakeMeter() {
  const attrs = new Map()
  const vars = new Map()
  const log = []
  return {
    attrs,
    vars,
    log,
    setAttribute(name, value) {
      attrs.set(name, value)
      log.push(name)
    },
    style: {
      setProperty(name, value) {
        vars.set(name, value)
        log.push(name)
      },
    },
  }
}

const RUN = {onFoot: true, wantsRun: true, moving: true}
const IDLE = {onFoot: true, wantsRun: false, moving: false}

test('staminaValueText: 充足 / 偏低 / 力竭', () => {
  assert.equal(staminaValueText(1, false), '充足')
  assert.equal(staminaValueText(1, false, true), '偏低')
  assert.equal(staminaValueText(0, true), '力竭恢复中')
  assert.equal(staminaValueText(0, false), '力竭恢复中')
  // 力竭锁止优先（回充到 0..8 s 之间仍锁着）
  assert.equal(staminaValueText(1, true), '力竭恢复中')
  assert.equal(staminaValueText(1, true, true), '力竭恢复中')
})

test('staminaMeterView: 满体力即 HTML 初值', () => {
  const view = staminaMeterView(createStaminaController().getSnapshot())
  assert.deepEqual(view, STAMINA_METER_FULL)
  assert.deepEqual(STAMINA_METER_FULL, {
    fill: '1',
    max: String(STAMINA_MAX_SEC),
    now: '40',
    text: '充足',
    tier: '1',
    phase: 'full',
    exhausted: '0',
    draining: '0',
    recovering: '0',
    low: '0',
  })
})

test('staminaMeterView: 一段式——只要有体力就是 tier 1，偏低只改提示不改档', () => {
  const c = createStaminaController()
  for (let tenth = 1; tenth <= STAMINA_MAX_SEC * 10; tenth++) {
    const snap = c.setValue(tenth / 10, false)
    const view = staminaMeterView(snap)
    assert.equal(view.tier, '1', `value ${snap.value}`)
    const low = snap.value <= STAMINA_MAX_SEC * STAMINA_LOW_RATIO
    assert.equal(view.low, low ? '1' : '0', `value ${snap.value}`)
    assert.equal(view.text, low ? '偏低' : '充足')
  }
  assert.equal(staminaMeterView(c.setValue(10)).now, '10')
  assert.equal(staminaMeterView(c.setValue(10.01)).now, '11')
})

test('staminaMeterView: 力竭锁止 → tier 0、纸色回充、读屏力竭恢复中', () => {
  const c = createStaminaController()
  const view = staminaMeterView(c.setValue(0))
  assert.equal(view.fill, '0')
  assert.equal(view.now, '0')
  assert.equal(view.tier, '0')
  assert.equal(view.phase, 'exhausted')
  assert.equal(view.exhausted, '1')
  assert.equal(view.low, '1')
  assert.equal(view.text, '力竭恢复中')
  // 回充到 5 s 仍在锁止
  assert.equal(staminaMeterView(c.setValue(5)).tier, '0')
})

test('staminaMeterView: --st 三位小数 + 非法输入夹紧 + 缺 low 时按比例推算', () => {
  const c = createStaminaController()
  assert.equal(staminaMeterView(c.setValue(20)).fill, '0.5')
  assert.equal(staminaMeterView(c.setValue(30)).fill, '0.75')
  const bad = staminaMeterView({
    value: NaN,
    max: 0,
    ratio: 7,
    tier: 9,
    phase: 'nope',
    draining: 1,
    recovering: 0,
    exhausted: 0,
  })
  assert.equal(bad.fill, '1')
  assert.equal(bad.max, String(STAMINA_MAX_SEC))
  assert.equal(bad.now, '40')
  assert.equal(bad.tier, '0')
  assert.equal(bad.low, '0')
  assert.equal(bad.draining, '1')
  const neg = staminaMeterView({
    value: -3,
    max: 40,
    ratio: -1,
    tier: 1,
    phase: 'draining',
    draining: true,
    recovering: false,
    exhausted: false,
  })
  assert.equal(neg.fill, '0')
  assert.equal(neg.now, '0')
  assert.equal(neg.tier, '0')
  assert.equal(neg.low, '1')
})

test('staminaMeterHtml: meter 无障碍契约 + 稳定钩子 + 一条体力槽、零可见文字', () => {
  const html = staminaMeterHtml()
  for (const attr of [
    'class="cb-st"',
    'role="meter"',
    'aria-label="体力"',
    'aria-valuemin="0"',
    'aria-valuemax="40"',
    'aria-valuenow="40"',
    'aria-valuetext="充足"',
    'data-stamina-tier="1"',
    'data-stamina-phase="full"',
    'data-stamina-exhausted="0"',
    'data-stamina-draining="0"',
    'data-stamina-recovering="0"',
    'data-stamina-low="0"',
  ])
    assert.ok(html.includes(attr), `missing ${attr}`)
  assert.equal(html.match(/class="cb-st-cell"/g)?.length, 1)
  assert.equal(html.replace(/<[^>]*>/g, ''), '', '体力匣不放可见文字（无说明句 / 标签）')
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u)
  assert.doesNotMatch(html, /style=/, '初值不内联样式，--st 默认值在 CSS')
})

test('bindStaminaMeter: 满体力首帧 0 写；同快照重复 0 写', () => {
  const el = fakeMeter()
  const meter = bindStaminaMeter(el)
  const c = createStaminaController()
  assert.equal(meter.apply(c.getSnapshot()), 0)
  assert.equal(meter.apply(c.step(1 / 60, IDLE)), 0)
  assert.deepEqual(el.log, [])
  const snap = c.step(1 / 60, RUN)
  assert.ok(meter.apply(snap) > 0)
  const before = el.log.length
  assert.equal(meter.apply(snap), 0)
  assert.equal(el.log.length, before)
})

test('bindStaminaMeter: 40 s 全程耗尽——中途不切档，只在力竭时切一次；读数每秒只写一次', () => {
  const el = fakeMeter()
  const meter = bindStaminaMeter(el)
  const c = createStaminaController()
  let frames = 0
  let snap = c.getSnapshot()
  while (!snap.exhausted && frames < 60 * 60) {
    snap = c.step(1 / 60, RUN)
    frames++
    meter.apply(snap)
  }
  const count = name => el.log.filter(n => n === name).length
  assert.equal(count('data-stamina-tier'), 1) // 1 → 0
  assert.equal(count('data-stamina-low'), 1) // 0 → 1（剩 10 s）
  assert.equal(count('aria-valuenow'), STAMINA_MAX_SEC)
  assert.equal(count('aria-valuetext'), 2) // 充足 → 偏低 → 力竭恢复中
  assert.equal(count('data-stamina-phase'), 2) // full → draining → exhausted
  assert.ok(count('--st') <= frames, '--st 每帧最多一次')
  assert.equal(el.vars.get('--st'), '0')
  assert.equal(el.attrs.get('data-stamina-exhausted'), '1')
  assert.equal(el.attrs.get('aria-valuetext'), '力竭恢复中')
  assert.equal(el.attrs.get('data-stamina-phase'), 'exhausted')
  assert.equal(meter.view.tier, '0')
})

test('bindStaminaMeter: 力竭 → 回充解锁 → 回满安静态，属性全程同步', () => {
  const el = fakeMeter()
  const meter = bindStaminaMeter(el)
  const c = createStaminaController()
  meter.apply(c.setValue(0))
  assert.equal(el.attrs.get('data-stamina-phase'), 'exhausted')
  let snap
  let sawUnlock = false
  for (let i = 0; i < 60 * 12; i++) {
    snap = c.step(1 / 60, IDLE)
    meter.apply(snap)
    if (!snap.exhausted && snap.value < STAMINA_MAX_SEC && !sawUnlock) {
      sawUnlock = true
      assert.equal(el.attrs.get('data-stamina-exhausted'), '0')
      assert.equal(el.attrs.get('data-stamina-recovering'), '1')
      assert.equal(el.attrs.get('data-stamina-phase'), 'recovering')
      assert.equal(el.attrs.get('data-stamina-tier'), '1')
      assert.equal(el.attrs.get('aria-valuetext'), '偏低')
    }
    if (snap.phase === 'full') break
  }
  assert.ok(sawUnlock)
  assert.equal(snap.phase, 'full')
  assert.equal(el.attrs.get('data-stamina-phase'), 'full')
  assert.equal(el.attrs.get('data-stamina-recovering'), '0')
  assert.equal(el.attrs.get('data-stamina-tier'), '1')
  assert.equal(el.attrs.get('data-stamina-low'), '0')
  assert.equal(el.attrs.get('aria-valuenow'), '40')
  assert.equal(el.vars.get('--st'), '1')
})

test('mountStaminaMeter: 订阅 walk:stamina，dispose 后不再写', () => {
  const target = new EventTarget()
  const el = fakeMeter()
  const meter = mountStaminaMeter(el, target)
  const c = createStaminaController()
  const emit = detail => target.dispatchEvent(Object.assign(new Event(WALK_STAMINA_EVENT), {detail}))
  emit(c.setValue(30))
  assert.equal(el.attrs.get('data-stamina-tier'), undefined, '满档 → 30 s 仍是同一档，不写')
  assert.equal(el.vars.get('--st'), '0.75')
  assert.equal(meter.view.text, '充足')
  emit(c.setValue(6, false))
  assert.equal(el.attrs.get('data-stamina-low'), '1')
  assert.equal(meter.view.text, '偏低')
  emit(undefined)
  assert.equal(meter.view.text, '偏低', '无 detail 的事件忽略')
  meter.dispose()
  const before = el.log.length
  emit(c.setValue(3))
  assert.equal(el.log.length, before)
})

test('hud.ts: 气血匣既有类名 / 钩子不变，体力匣同装进 .cb-vitals', () => {
  const src = read('./hud.ts')
  assert.match(src, /className = 'cb-ui'/)
  for (const cls of [
    'cb-vitals',
    'cb-hp is-calm',
    'cb-hp-label',
    'cb-hp-track',
    'cb-hp-lag',
    'cb-hp-fill',
    'cb-hp-text',
    'cb-down-ring',
  ])
    assert.ok(src.includes(`"${cls}`), `missing .${cls}`)
  assert.match(src, /aria-label="气血"/)
  assert.match(src, /'<div class="cb-vitals">'[\s\S]*cb-hp[\s\S]*staminaMeterHtml\(\)[\s\S]*'<\/div>'/)
  assert.match(src, /mountStaminaMeter\(el\('st'\)\)/)
})

/** 只取最内层 `选择器 { 声明 }`，够做契约检查（CSS 里没有嵌套语法）。 */
const rules = css =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({sel: m[1].trim(), body: m[2]}))

test('combat.css: .cb-vitals 是唯一定位盒；体力匣零渐变、零模糊、尊重减少动效', () => {
  const css = read('./combat.css')
  const all = rules(css)
  const vitals = all.find(r => r.sel === '.cb-vitals')
  assert.match(vitals.body, /position:\s*fixed/)
  for (const r of all.filter(r => /\.cb-hp\b/.test(r.sel) && !/\.cb-hp-/.test(r.sel))) {
    assert.doesNotMatch(
      r.body,
      /position:\s*fixed|(^|[;\s])(left|right|bottom):|translateX/,
      `.cb-hp 不再自带定位：${r.sel}`,
    )
  }
  const st = all.filter(r => /\.cb-st\b/.test(r.sel))
  assert.ok(st.length >= 8)
  for (const r of st) {
    assert.doesNotMatch(r.body, /gradient|backdrop-filter/, r.sel)
    assert.doesNotMatch(r.body, /999px/, r.sel)
  }
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(reduced, /\.cb-st\[data-stamina-phase\][^{]*\.cb-st-cell::after[^{]*\{\s*transition:\s*none/)
  assert.match(
    css,
    /body\[data-aboard\] \.cb-st,\s*body\[data-drone="rc"\] \.cb-st,\s*body\[data-helicopter\] \.cb-st,\s*\.cb-hp\.is-down \+ \.cb-st \{ display: none; \}/,
  )
})

test('外部避让 / 隐藏规则都已迁到 .cb-vitals，不再给 .cb-hp 单独定位或降透', () => {
  const files = {
    bus: '../bus/bus.css',
    mifen: '../mifen/mifen-ui.css',
    dialogue: '../mifen/story/dialogue.css',
    drinksStaff: '../drinks/staff/hud.css',
    editor: '../ui/mobile-layout-editor.css',
    vehicle: '../ui/vehicle-controls.css',
  }
  // IDOK-1226：上车时气血匣贴底由 combat.css 自己定位，载具样式不再挪气血匣，只需守住「不单独定位 .cb-hp」。
  const placesVitals = new Set(['bus', 'mifen', 'dialogue', 'drinksStaff', 'editor'])
  for (const [name, rel] of Object.entries(files)) {
    const css = read(rel)
    if (placesVitals.has(name)) assert.match(css, /\.cb-vitals/, `${name} 应引用 .cb-vitals`)
    for (const r of rules(css)) {
      // 只允许 `:has(.cb-ui:not([hidden]) .cb-hp:not([hidden]))` 这类「气血匣在场」判断
      const bare = r.sel.replace(/:has\((?:[^()]|\([^()]*\))*\)/g, '')
      assert.doesNotMatch(bare, /\.cb-hp\b/, `${name}: ${r.sel}`)
    }
  }
})
