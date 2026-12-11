// 触屏占位布局：宿主 touchLayVars 数值与边界 + merryland-ui.css / 插件源码防漂移 + 寻宝线索单与水枪转头扇全尺寸不遮挡。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { TOUCH_AUX_GAP, TOUCH_VARS, touchLayVars } from './ui.ts'

const uiCss = readFileSync(new URL('./merryland-ui.css', import.meta.url), 'utf8')
const kitCss = readFileSync(new URL('./touch/style.ts', import.meta.url), 'utf8')
const scrollSrc = readFileSync(new URL('./park/extras/treasure/scroll.ts', import.meta.url), 'utf8')
const wgSrc = readFileSync(new URL('./park/extras/watergun/input.ts', import.meta.url), 'utf8')

const SCROLL_BOTTOM_RE =
  /\.mld-ui\[data-touch="1"\] \.mld-treasure-scroll \{\s*bottom: calc\(var\(--mld-touch-bottom, \d+px\) \+ (\d+)px\);/

/** 按 merryland-ui.css 镜像出宿主触屏控件占位盒（x 从左、y 从底，含安全区）。 */
function host(W, H, safe = { l: 0, r: 0, b: 0 }, st = {}) {
  const { l = 0, r = 0, b = 0 } = safe
  const compact = H <= 480
  const stick = compact
    ? { x: 18 + l, y: 16 + b, w: 108, h: 108 }
    : { x: 22 + l, y: 30 + b, w: 124, h: 124 }
  // 走 / 跑合进摇杆（touch/gait.ts），触屏不再有跑键；互动键挪到右下拇指位，左上一段弧放快捷键（touch/arc.ts，乘坐中藏起）。
  const act = { x: W - r - (compact ? 26 : 28) - 72, y: (compact ? 32 : 50) + b, w: 72, h: 72 }
  // 弧形快捷键包围盒：键 54px、半径 max(36 + 10 + 27, 54 × 1.45)，圆心 = 互动键中心，165° / 120° / 75° 三格
  const ab = 54
  const ar = Math.max(36 + 10 + ab / 2, ab * 1.45)
  const acr = (compact ? 26 : 28) + 36
  const acb = (compact ? 32 : 50) + 36
  const aw = ar * 1.2247 + ab
  const arc = { x: W - r - (acr - ar * 0.2588 - ab / 2) - aw, y: acb + ar * 0.2588 - ab / 2 + b, w: aw, h: ar * 0.7071 + ab }
  // 视角匾：横屏贴在互动键左侧（右下拇指区，不压舞台中央），竖屏叠到弧形快捷键上方
  const cam = compact
    ? { x: W - r - 106 - 126, y: 31 + b, w: 126, h: 72 }
    : H >= W
      ? { x: W - r - 28 - 126, y: 202 + b, w: 126, h: 72 }
      : { x: W - r - 108 - 126, y: 49 + b, w: 126, h: 72 }
  const stickOn = !(st.flow === '1' || st.photo)
  const arcOn = !st.flow
  const camOn = !!st.cam
  const keys = [act, ...(arcOn ? [arc] : []), ...(camOn ? [cam] : [])]
  const shown = [...(stickOn ? [stick] : []), ...keys]
  return {
    input: { w: W, h: H, stick, stickOn, keys },
    shown,
    stick,
    slots: { stick, act, arc, cam },
  }
}

/** 提取 CSS 中 selector + ' {' 起至配对 '}' 的完整规则块。 */
function block(css, selector, from = 0) {
  const head = `${selector} {`
  const start = css.indexOf(head, from)
  assert.notEqual(start, -1, `找不到规则块：${selector}`)
  let depth = 0
  for (let i = start + head.length - 1; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1)
  }
  assert.fail(`规则块括号未闭合：${selector}`)
}

function assertHas(text, parts, label) {
  for (const part of parts) {
    assert.ok(text.includes(part), `${label} 缺少：${part}`)
  }
}

const expectVars = (bottom, left, right, sx, sy, sw, ax, ay) => ({
  '--mld-touch-bottom': `${bottom}px`,
  '--mld-touch-left': `${left}px`,
  '--mld-touch-right': `${right}px`,
  '--mld-touch-stick-x': `${sx}px`,
  '--mld-touch-stick-y': `${sy}px`,
  '--mld-touch-stick-w': `${sw}px`,
  '--mld-touch-aux-x': `${ax}px`,
  '--mld-touch-aux-y': `${ay}px`,
})

const overlaps = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function scrollGap() {
  const m = scrollSrc.match(SCROLL_BOTTOM_RE)
  assert.ok(m, 'scroll.ts 缺少触屏 --mld-touch-bottom 定位规则')
  return Number(m[1])
}

const SIZES = [
  [375, 812, 'p375'],
  [812, 375, 'l812'],
  [768, 1024, 't768'],
]

const safeAreasFor = (W, H) => [
  { l: 0, r: 0, b: 0, tag: 'safe0' },
  H >= W ? { l: 0, r: 0, b: 34, tag: 'safeP' } : { l: 47, r: 47, b: 21, tag: 'safeL' },
]

test('防漂移：宿主 merryland-ui.css 触屏控件尺寸边距与夹具一致', () => {
  assertHas(
    block(uiCss, '.mld-ui[data-touch="1"] .mld-touch'),
    ['position: absolute;'],
    '触屏按键基座'
  )
  assertHas(
    block(uiCss, '.mld-ui[data-touch="1"] .mld-stick'),
    [
      'position: absolute;',
      'left: calc(22px + env(safe-area-inset-left));',
      'bottom: calc(30px + env(safe-area-inset-bottom));',
      'width: calc(124px * var(--mld-tk-stick-s, 1));',
      'height: calc(124px * var(--mld-tk-stick-s, 1));',
      'margin: 0 0 var(--mld-tk-stick-v, 0px) var(--mld-tk-stick-h, 0px);',
    ],
    '默认摇杆'
  )
  assertHas(block(uiCss, '.mld-ui[data-touch="1"] .mld-touch--run'), ['display: none;'], '触屏无跑键')
  assertHas(
    block(uiCss, '.mld-ui[data-touch="1"] .mld-touch--act'),
    [
      'right: calc(28px + env(safe-area-inset-right));',
      'bottom: calc(50px + env(safe-area-inset-bottom));',
      'width: calc(72px * var(--mld-tk-act-s, 1));',
      'height: calc(72px * var(--mld-tk-act-s, 1));',
      'margin: 0 var(--mld-tk-act-h, 0px) var(--mld-tk-act-v, 0px) 0;',
    ],
    '默认互动键'
  )
  assertHas(
    block(uiCss, '.mld-ui[data-touch="1"] .mld-ridecam:not([hidden])'),
    [
      'right: calc(108px + env(safe-area-inset-right));',
      'bottom: calc(49px + env(safe-area-inset-bottom));',
      'gap: 2px;',
      'padding: 6px;',
    ],
    '视角匾'
  )
  assertHas(
    block(uiCss, '.mld-ridecam__key'),
    ['width: calc(56px * var(--mld-tk-cam-s, 1));', 'height: calc(60px * var(--mld-tk-cam-s, 1));'],
    '视角匾按键'
  )

  const afterBase = Math.max(
    uiCss.indexOf('.mld-ui[data-touch="1"] .mld-stick {'),
    uiCss.indexOf('.mld-ui[data-touch="1"] .mld-touch--act {')
  )
  const mediaAt = uiCss.indexOf('@media (max-height: 480px)', afterBase)
  assert.notEqual(mediaAt, -1, 'merryland-ui.css 缺少 @media (max-height: 480px)')
  assertHas(
    block(uiCss, '.mld-ui[data-touch="1"] .mld-stick', mediaAt),
    [
      'left: calc(18px + env(safe-area-inset-left));',
      'bottom: calc(16px + env(safe-area-inset-bottom));',
      'width: calc(108px * var(--mld-tk-stick-s, 1));',
      'height: calc(108px * var(--mld-tk-stick-s, 1));',
    ],
    '矮屏摇杆'
  )
  assertHas(
    block(uiCss, '.mld-ui[data-touch="1"] .mld-touch--act', mediaAt),
    ['right: calc(26px + env(safe-area-inset-right));', 'bottom: calc(32px + env(safe-area-inset-bottom));'],
    '矮屏互动键'
  )
  const camSel = '.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-ridecam,\n  .mld-ui[data-touch="1"] .mld-ridecam:not([hidden])'
  assertHas(
    block(uiCss, camSel, mediaAt),
    ['right: calc(106px + env(safe-area-inset-right));', 'bottom: calc(31px + env(safe-area-inset-bottom));'],
    '矮屏视角匾'
  )
  const portraitAt = uiCss.indexOf('@media (orientation: portrait)', afterBase)
  assert.notEqual(portraitAt, -1, 'merryland-ui.css 缺少竖屏视角匾 @media (orientation: portrait)')
  assert.ok(portraitAt < mediaAt, '竖屏视角匾应排在矮屏规则之前（矮屏优先）')
  assertHas(
    block(uiCss, camSel, portraitAt),
    ['right: calc(28px + env(safe-area-inset-right));', 'bottom: calc(202px + env(safe-area-inset-bottom));'],
    '竖屏视角匾'
  )
})

test('防漂移：弧形快捷键 touch/style.ts 几何与夹具一致', () => {
  assertHas(
    kitCss,
    [
      '--tk-b: max(48px, calc(54px * var(--mld-tk-arc-s, 1)));',
      '--tk-r: max(calc(36px * var(--mld-tk-act-s, 1) + 10px + var(--tk-b) / 2), calc(var(--tk-b) * 1.45));',
      '--tk-cr: calc(28px + 36px * var(--mld-tk-act-s, 1));',
      '--tk-cb: calc(50px + 36px * var(--mld-tk-act-s, 1));',
      '--tk-cr: calc(26px + 36px * var(--mld-tk-act-s, 1));',
      '--tk-cb: calc(32px + 36px * var(--mld-tk-act-s, 1));',
      'right: calc(var(--tk-cr) - var(--tk-r) * 0.2588 - var(--tk-b) / 2 + env(safe-area-inset-right));',
      'bottom: calc(var(--tk-cb) + var(--tk-r) * 0.2588 - var(--tk-b) / 2 + env(safe-area-inset-bottom));',
      'width: calc(var(--tk-r) * 1.2247 + var(--tk-b));',
      'height: calc(var(--tk-r) * 0.7071 + var(--tk-b));',
      '.mld-ui[data-touch="1"] .mld-park[data-flow] .mld-tk-arc,',
    ],
    '弧形快捷键'
  )
})

test('防漂移：寻宝线索单 scroll.ts 触屏定位公式与宽度上限', () => {
  assert.equal(scrollGap(), 14, '线索单应在线上留 14px 间距')
  assert.ok(
    scrollSrc.includes('max-width: min(560px, calc(100vw - 40px));'),
    'scroll.ts 应保持宽度上限 max-width: min(560px, calc(100vw - 40px));'
  )
})

test('防漂移：水枪转头扇 input.ts 附件位公式且无旧硬编码', () => {
  const fanBlock = block(wgSrc, '.mld-ui[data-touch="1"] .mld-park[data-watergun="1"] .mld-wg-fan')
  assertHas(
    fanBlock,
    [
      'left: calc(var(--mld-touch-aux-x, 22px) - 10px);',
      'bottom: var(--mld-touch-aux-y, 168px);',
      'width: 160px;',
      'height: 96px;',
    ],
    '转头扇规则'
  )
  assert.equal(wgSrc.includes('@media (max-height: 480px)'), false, 'input.ts 不应再含矮屏媒体查询')
  assert.equal(wgSrc.includes('left: calc(140px'), false, 'input.ts 不应再含旧横屏 left 硬编码')
  assert.equal(wgSrc.includes('bottom: calc(168px'), false, 'input.ts 不应再含旧竖屏 bottom 硬编码')
})

test('触屏占位：常量、键序与非触屏或零尺寸边界', () => {
  assert.equal(TOUCH_AUX_GAP, 14)
  const vars = touchLayVars(host(375, 812).input)
  assert.ok(vars)
  assert.deepEqual(Object.keys(vars), [...TOUCH_VARS])
  assert.equal(touchLayVars({ w: 375, h: 812, stick: null, stickOn: false, keys: [] }), null)
  assert.equal(touchLayVars({ ...host(375, 812).input, w: 0 }), null)
  assert.equal(touchLayVars({ ...host(375, 812).input, h: 0 }), null)
})

test('触屏占位：竖屏 375×812 走路', () => {
  assert.deepEqual(touchLayVars(host(375, 812).input), expectVars(189, 146, 167, 22, 30, 124, 22, 168))
})

test('触屏占位：横屏 812×375 走路（矮屏）', () => {
  assert.deepEqual(touchLayVars(host(812, 375).input), expectVars(171, 126, 165, 18, 16, 108, 140, 16))
})

test('触屏占位：平板 768×1024 走路', () => {
  assert.deepEqual(touchLayVars(host(768, 1024).input), expectVars(189, 146, 167, 22, 30, 124, 22, 168))
})

test('触屏占位：竖屏 375×812 乘坐 flow=1 摇杆藏起', () => {
  assert.deepEqual(
    touchLayVars(host(375, 812, undefined, { flow: '1' }).input),
    expectVars(122, 0, 100, 22, 30, 124, 22, 168)
  )
})

test('触屏占位：竖屏 375×812 flow=1 加视角匾', () => {
  assert.deepEqual(
    touchLayVars(host(375, 812, undefined, { flow: '1', cam: true }).input),
    expectVars(274, 0, 154, 22, 30, 124, 22, 168)
  )
})

test('触屏占位：竖屏 375×812 安全区 b=34 走路', () => {
  assert.deepEqual(
    touchLayVars(host(375, 812, { l: 0, r: 0, b: 34 }).input),
    expectVars(223, 146, 167, 22, 64, 124, 22, 202)
  )
})

test('触屏占位：横屏 812×375 安全区 l=r=47 b=21 走路', () => {
  assert.deepEqual(
    touchLayVars(host(812, 375, { l: 47, r: 47, b: 21 }).input),
    expectVars(192, 173, 212, 65, 37, 108, 187, 37)
  )
})

test('不遮挡：寻宝线索单在全尺寸、安全区与状态下不压宿主控件', () => {
  const g = scrollGap()
  const states = [
    [{}, 'walk'],
    [{ flow: '1' }, 'flow=1'],
    [{ flow: 'steer' }, 'flow=steer'],
    [{ flow: '1', cam: true }, 'flow=1+cam'],
    [{ photo: true }, 'photo'],
  ]
  for (const [W, H, sizeTag] of SIZES) {
    for (const safe of safeAreasFor(W, H)) {
      for (const [st, stTag] of states) {
        const h = host(W, H, safe, st)
        const vars = touchLayVars(h.input)
        assert.ok(vars, `${sizeTag} ${safe.tag} ${stTag} 应产出变量`)
        const w = Math.min(560, W - 40)
        const x = (W - w) / 2
        const y = parseFloat(vars['--mld-touch-bottom']) + g
        for (const scrollH of [36, 58, 80]) {
          const rect = { x, y, w, h: scrollH }
          const tag = `${sizeTag} ${safe.tag} ${stTag} h=${scrollH}`
          for (const box of h.shown) {
            assert.equal(overlaps(rect, box), false, `${tag} 线索单不应压到宿主控件`)
          }
          assert.ok(y + scrollH <= H, `${tag} 线索单不应顶出画面`)
        }
      }
    }
  }
})

test('不遮挡：横屏 812×375 走路时寻宝线索单让过弧形快捷键（bottom 185px）', () => {
  const vars = touchLayVars(host(812, 375).input)
  assert.ok(vars)
  assert.equal(parseFloat(vars['--mld-touch-bottom']) + scrollGap(), 185)
})

test('不遮挡：水枪转头扇不压任何触屏槽位、不出界且贴摇杆', () => {
  const states = [
    [{}, 'walk'],
    [{ flow: 'steer' }, 'flow=steer'],
  ]
  for (const [W, H, sizeTag] of SIZES) {
    for (const safe of safeAreasFor(W, H)) {
      for (const [st, stTag] of states) {
        const h = host(W, H, safe, st)
        const vars = touchLayVars(h.input)
        assert.ok(vars, `${sizeTag} ${safe.tag} ${stTag} 应产出变量`)
        const fan = {
          x: parseFloat(vars['--mld-touch-aux-x']) - 10,
          y: parseFloat(vars['--mld-touch-aux-y']),
          w: 160,
          h: 96,
        }
        const tag = `${sizeTag} ${safe.tag} ${stTag}`
        for (const [name, box] of Object.entries(h.slots)) {
          assert.equal(overlaps(fan, box), false, `${tag} 转头扇不应压到 ${name}`)
        }
        assert.ok(fan.x >= 0, `${tag} 转头扇左缘不应出界`)
        assert.ok(fan.x + fan.w <= W, `${tag} 转头扇右缘不应出界`)
        assert.ok(fan.y >= 0, `${tag} 转头扇底缘不应出界`)
        assert.ok(fan.y + fan.h <= H, `${tag} 转头扇顶缘不应出界`)
        if (H >= W) {
          assert.equal(fan.y - (h.stick.y + h.stick.h), 14, `${tag} 竖屏转头扇应贴摇杆上方 14px`)
        } else {
          assert.equal(fan.x + 10 - (h.stick.x + h.stick.w), 14, `${tag} 横屏转头扇应贴摇杆右侧 14px`)
          assert.equal(fan.y, h.stick.y, `${tag} 横屏转头扇应与摇杆底对齐`)
        }
      }
    }
  }
})
