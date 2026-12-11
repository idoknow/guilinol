// 笑满天触屏：一个摇杆走 / 跑映射 + 键位布局读存清洗（纯逻辑）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GAIT_DEAD,
  GAIT_RUN_FULL,
  GAIT_RUN_OFF,
  GAIT_RUN_ON,
  stickGait,
} from './gait.ts'
import { VIEW_STEPS, nextViewStep, pinchDelta } from './arc.ts'
import { FS_HINT_IOS, FS_HINT_NONE, fsHint, isIos, shortClock, shortNight } from './short.ts'
import { TOUCH_KIT_CSS } from './style.ts'
import { CTX_MAX_FLOW, CTX_MAX_WALK, provideTouchKeys, touchCtxKeys } from './ctx.ts'
import { setTouchSay, touchKeys, touchSay } from './say.ts'
import {
  TK_STORE,
  defaultLayout,
  isDefaultLayout,
  layoutVars,
  loadLayout,
  orientOf,
  sanitizeLayout,
  saveLayout,
  TK_S_MAX,
  tkSMax,
  withItem,
} from './layout.ts'
import { MLD_PLAYER } from '../contract.ts'
import { ARC_DEG, RING, RING_BASE, boxGap, ringArm, ringGeom, ringKey, ringScenes } from './ring.ts'
import { readFileSync } from 'node:fs'

const R = 52
const up = (m, wasRun = false) => stickGait(0, -m * R, R, wasRun)

test('摇杆：死区内不动、不跑', () => {
  const g = up(GAIT_DEAD * 0.9)
  assert.equal(g.x, 0)
  assert.equal(g.y, 0)
  assert.equal(g.run, false)
  assert.equal(g.speed, 0)
})

test('摇杆：浅推走路，速度随推深增加且不超过步速', () => {
  let last = 0
  for (let m = GAIT_DEAD + 0.01; m < GAIT_RUN_ON; m += 0.04) {
    const g = up(m)
    assert.equal(g.run, false, `m=${m.toFixed(2)} 应走`)
    assert.ok(g.speed >= last, '步速单调')
    assert.ok(g.speed <= MLD_PLAYER.walk + 1e-9)
    assert.ok(g.y > 0 && Math.abs(g.x) < 1e-9, '上推 = 前进')
    last = g.speed
  }
})

test('摇杆：推过约 72% 半径自动跑，推到边满速；走→跑速度连续', () => {
  const below = up(GAIT_RUN_ON - 0.001)
  const at = up(GAIT_RUN_ON)
  assert.equal(below.run, false)
  assert.equal(at.run, true)
  assert.ok(Math.abs(at.speed - below.speed) < 0.02, `跨阈值不跳速 ${below.speed} → ${at.speed}`)
  const full = up(1)
  assert.equal(full.run, true)
  assert.ok(Math.abs(full.speed - MLD_PLAYER.run) < 1e-9)
  assert.ok(Math.abs(Math.hypot(full.x, full.y) - 1) < 1e-9, '满速模长 1')
  assert.ok(Math.abs(up(GAIT_RUN_FULL).speed - MLD_PLAYER.run) < 1e-9)
  // 推深越大越快（跑段线性）
  assert.ok(up(0.8).speed < up(0.88).speed)
  // 超出半径按半径算
  assert.deepEqual(stickGait(0, -3 * R, R, false), full)
})

test('摇杆：跑态滞回，回落到 62% 以下才切回走', () => {
  const mid = (GAIT_RUN_OFF + GAIT_RUN_ON) / 2
  assert.equal(up(mid, false).run, false, '没在跑：滞回带内仍走')
  assert.equal(up(mid, true).run, true, '在跑：滞回带内保持跑')
  assert.equal(up(GAIT_RUN_OFF - 0.01, true).run, false)
})

test('摇杆：方向保持（右推 = x 正，下推 = 后退）', () => {
  const r = stickGait(R, 0, R, false)
  assert.ok(r.x > 0 && Math.abs(r.y) < 1e-9)
  const b = stickGait(0, R * 0.5, R, false)
  assert.ok(b.y < 0)
})

test('键位：默认布局 / 清洗坏数据 / 越界夹住', () => {
  const d = defaultLayout()
  assert.ok(isDefaultLayout(d))
  assert.deepEqual(sanitizeLayout(null), d)
  assert.deepEqual(sanitizeLayout({ v: 2 }), d)
  const bad = sanitizeLayout({
    v: 1,
    alpha: 0.01,
    p: { stick: { dx: '12', dy: 9999, s: 9 }, act: 'x', cam: { dx: NaN } },
    l: {},
  })
  assert.equal(bad.alpha, 0.35)
  assert.deepEqual(bad.p.stick, { dx: 12, dy: 900, s: 1.1 }) // 竖屏摇杆封顶 1.1（tkSMax）
  assert.deepEqual(bad.p.act, { dx: 0, dy: 0, s: 1 })
  assert.deepEqual(bad.p.cam, { dx: 0, dy: 0, s: 1 })
  // 旧版存档没有 arc（弧形快捷键）：补默认
  assert.deepEqual(bad.p.arc, { dx: 0, dy: 0, s: 1 })
  assert.deepEqual(bad.l, d.l)
})

test('弧形快捷键：右锚变量、视角三档轮换、双指捏合换算', () => {
  const v = layoutVars(withItem(defaultLayout(), 'l', 'arc', { dx: -30, dy: 12, s: 1.2 }), 'l')
  assert.equal(v['--mld-tk-arc-h'], '30px')
  assert.equal(v['--mld-tk-arc-v'], '12px')
  assert.equal(v['--mld-tk-arc-s'], '1.2')
  assert.deepEqual([...VIEW_STEPS], [3.6, 6.5, 11])
  assert.equal(nextViewStep(6.5), 11)
  assert.equal(nextViewStep(3.6), 6.5)
  assert.equal(nextViewStep(11), 3.6)
  assert.equal(nextViewStep(16), 3.6)
  assert.equal(nextViewStep(5), 6.5)
  // 张开 = 拉近（deltaY 负），合拢 = 拉远；与 player.zoom 的 exp(deltaY·0.0015) 互逆
  assert.ok(pinchDelta(100, 150) < 0)
  assert.ok(pinchDelta(150, 100) > 0)
  assert.ok(Math.abs(Math.exp(pinchDelta(100, 125) * 0.0015) - 100 / 125) < 1e-9)
  assert.equal(pinchDelta(0, 100), 0)
})

test('键位：CSS 变量按锚边换算（左锚 dx 直给，右锚取反），竖横屏分开', () => {
  let l = withItem(defaultLayout(), 'p', 'stick', { dx: 20, dy: 30, s: 1.1 })
  l = withItem(l, 'p', 'act', { dx: -40, dy: 15 })
  const v = layoutVars(l, 'p')
  assert.equal(v['--mld-tk-stick-h'], '20px')
  assert.equal(v['--mld-tk-stick-v'], '30px')
  assert.equal(v['--mld-tk-stick-s'], '1.1')
  assert.equal(v['--mld-tk-act-h'], '40px')
  assert.equal(v['--mld-tk-act-v'], '15px')
  assert.equal(v['--mld-tk-alpha'], '1')
  const vl = layoutVars(l, 'l')
  assert.equal(vl['--mld-tk-stick-h'], '0px')
  assert.equal(orientOf(390, 844), 'p')
  assert.equal(orientOf(844, 390), 'l')
})

test('键位：存盘读回一致；默认布局删键', () => {
  const mem = new Map()
  const store = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k),
  }
  const l = { ...withItem(defaultLayout(), 'l', 'act', { dx: -60, dy: 40, s: 1.15 }), alpha: 0.7 }
  assert.equal(saveLayout(l, store), true)
  assert.ok(mem.has(TK_STORE))
  assert.deepEqual(loadLayout(store), sanitizeLayout(l))
  assert.equal(saveLayout(defaultLayout(), store), true)
  assert.equal(mem.has(TK_STORE), false)
  mem.set(TK_STORE, '{bad json')
  assert.deepEqual(loadLayout(store), defaultLayout())
  assert.deepEqual(loadLayout(null), defaultLayout())
})

test('顶栏短字：时刻 / 夜场情境键压短，全屏提示分 iOS', () => {
  assert.equal(shortClock('北京 10:05'), '10:05')
  assert.equal(shortClock('北京 9:30'), '9:30')
  assert.equal(shortClock('—'), '—')
  assert.equal(shortNight('夜场预览 10s', 'preview'), '')
  assert.equal(shortNight('预览中 7s…', 'preview'), '7s')
  assert.equal(shortNight('灵湖烟花位', 'live'), '烟花')
  assert.equal(shortNight('清场 · 3分后返城', 'info'), '3分返城')
  assert.equal(shortNight('10:00 开园', 'info'), '10:00开园')
  assert.equal(shortNight('22:30 已闭园', 'info'), '已闭园')
  assert.equal(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5), true)
  assert.equal(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true)
  assert.equal(isIos('Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l', 5), false)
  assert.equal(fsHint(true), FS_HINT_IOS)
  assert.equal(fsHint(false), FS_HINT_NONE)
})

test('顶栏样式：只在触屏生效，细栏 32px、小地图 40px、避开安全区', () => {
  const css = TOUCH_KIT_CSS
  assert.match(css, /\.mld-ui\[data-touch="1"\] \.mld-park \{\s*--mld-map: 40px;\s*--tk-top: calc\(8px \+ env\(safe-area-inset-top\)\);\s*--tk-bar: 32px;/)
  assert.match(css, /\.mld-tk-guide,\n\.mld-tk-fs \{ display: none; \}/)
  assert.match(css, /left: calc\(12px \+ env\(safe-area-inset-left\) \+ var\(--tk-zw, 0px\)\)/)
  assert.match(css, /right: calc\(12px \+ env\(safe-area-inset-right\)\)/)
  // 宿主按钮图标走 mask，数据 URI 已转义（不含裸 # < >）。
  for (const m of css.matchAll(/url\("data:image\/svg\+xml,([^"]+)"\)/g)) assert.doesNotMatch(m[1], /[#<>]/)
})

test('顶栏触控区 ≥ 44×44、外观不变：透明边框 / ::after 热区', () => {
  const css = TOUCH_KIT_CSS
  const rule = sel => {
    const i = css.indexOf(`${sel} {`)
    assert.notEqual(i, -1, `找不到 ${sel}`)
    return css.slice(i, css.indexOf('}', i))
  }
  // 细栏键：盒高 44 = 可见 26 + 上下透明边 9×2，负外边距抵消占位，背景只画内边距盒
  const btn = rule('.mld-ui[data-touch="1"] .mld-park .mld-moodbar__btn')
  assert.match(btn, /height: 44px;/)
  assert.match(btn, /margin: -9px 0;/)
  assert.match(btn, /border-width: 9px 0;/)
  assert.match(btn, /background-clip: padding-box;/)
  assert.match(css, /\.mld-moodbar__night \{ margin-left: -4px; border-left-width: 4px;/)
  assert.match(css, /\.mld-moodbar__snap \{ margin-right: -4px; border-right-width: 4px;/)
  const clock = rule('.mld-ui[data-touch="1"] .mld-park .mld-moodbar__clock')
  assert.match(clock, /height: 44px;[\s\S]*margin: -6px 0;[\s\S]*border-width: 6px 0;/)
  // 独立键：攻略 / 返程 32 高 → 上下各扩 6；键位 40 高 → 各扩 2；全屏 40 方 → 四边各扩 2；小地图内边距盒 34 → 四边各扩 5
  assert.match(css, /\.mld-tk-guide::after,\n\.mld-ui\[data-touch="1"\] \.mld-park \.mld-btn\.mld-return::after \{ content: ""; position: absolute; inset: -6px 0; \}/)
  assert.match(css, /\.mld-tk-btn::after \{ content: ""; position: absolute; inset: -2px 0; \}/)
  assert.match(css, /\.mld-tk-fs::after \{ content: ""; position: absolute; inset: -2px; \}/)
  assert.match(css, /\.mld-map \{ overflow: visible; \}/)
  assert.match(css, /\.mld-map::after \{ content: ""; position: absolute; inset: -5px; \}/)
})

test('情境键登记处：只出可用的键，注销 / 覆盖 / 抛错都稳', () => {
  const run = () => {}
  const off1 = provideTouchKeys('t.a', () => ({ id: 'a', label: '放飞', icon: 'wish', run }))
  const off2 = provideTouchKeys('t.b', () => [{ id: 'b1', label: '拍照', run }, { id: '', label: '坏', run }, null])
  const off3 = provideTouchKeys('t.c', () => {
    throw new Error('插件炸了')
  })
  const off4 = provideTouchKeys('t.d', () => null)
  assert.deepEqual(touchCtxKeys().map(k => k.id), ['a', 'b1'])
  // 同 owner 重登记 = 覆盖；旧注销函数不误删新来源
  const off1b = provideTouchKeys('t.a', () => ({ id: 'a2', label: '定牌', run }))
  off1()
  assert.deepEqual(touchCtxKeys().map(k => k.id), ['a2', 'b1'])
  for (const f of [off1b, off2, off3, off4]) f()
  assert.deepEqual(touchCtxKeys(), [])
  assert.equal(CTX_MAX_WALK, 1)
  assert.equal(CTX_MAX_FLOW, 2)
})

test('情境键几何：步行位够得着、不压视角键 / 互动键、离底 ≥ 8px；乘坐两格不互压', () => {
  const css = TOUCH_KIT_CSS
  const num = re => Number(re.exec(css)?.[1])
  const walk = { kx: num(/\.mld-tk-ctx \.mld-tk-arc__b \{\s*--kx: ([-\d.]+);/), ky: num(/\.mld-tk-ctx \.mld-tk-arc__b \{\s*--kx: [-\d.]+;\s*--ky: ([-\d.]+);/) }
  const f1 = { kx: num(/\[data-flow\] \.mld-tk-ctx \.mld-tk-arc__b \{ --kx: ([-\d.]+);/), ky: num(/\[data-flow\] \.mld-tk-ctx \.mld-tk-arc__b \{ --kx: [-\d.]+; --ky: ([-\d.]+);/) }
  const f2 = { kx: num(/\+ \.mld-tk-arc__b \{ --kx: ([-\d.]+);/), ky: num(/\+ \.mld-tk-arc__b \{ --kx: [-\d.]+; --ky: ([-\d.]+);/) }
  for (const v of [walk, f1, f2]) assert.ok(Number.isFinite(v.kx) && Number.isFinite(v.ky), JSON.stringify(v))
  // 默认尺寸：键 54、半径 = ringArm(1, 1)；圆心 = 互动键中心（相对坐标，x 向左为正、y 向上为正）
  const b = 54
  const r = ringArm(1, 1)
  const at = deg => ({ x: -Math.cos((deg * Math.PI) / 180) * r, y: Math.sin((deg * Math.PI) / 180) * r })
  const c = v => ({ x: v.kx * r, y: v.ky * r })
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
  const view = at(165)
  const map = at(75)
  const space = at(120)
  // 步行：与三枚弧键、互动键（半径 36）都不相交，留 ≥ 6px 缝
  for (const k of [view, map, space]) assert.ok(d(c(walk), k) >= b + 6, `步行情境键与弧键间距 ${d(c(walk), k)}`)
  assert.ok(d(c(walk), { x: 0, y: 0 }) >= 36 + b / 2 + 6)
  // 矮横屏（互动键圆心离底 32 + 36）键底边离底 ≥ 8px；离右下角（拇指根）≤ 200px
  assert.ok(68 + c(walk).y - b / 2 >= 8, `离底 ${68 + c(walk).y - b / 2}`)
  assert.ok(Math.hypot(62 + c(walk).x, 68 + c(walk).y) <= 200)
  // 乘坐：竖屏借 120° / 75° 两格（弧形三键此时藏起），两格不互压
  assert.ok(d(c(f1), space) < 1 && d(c(f2), map) < 1)
  assert.ok(d(c(f1), c(f2)) >= b)
  // 横屏：首格在视角板左侧（视角板贴互动键，12-10 让出舞台中央；逐档位置见「CSS 与 ring.ts 同数」），次格 120°
  const land = css.slice(css.indexOf('@media (orientation: landscape) {\n  .mld-park[data-flow] .mld-tk-ctx'))
  const m1 = /\.mld-tk-ctx \.mld-tk-arc__b \{ --kx: 1; --ky: 0; --tk-kr: calc\(var\(--tk-camr\) /.exec(land)
  const m2 = /\+ \.mld-tk-arc__b \{ --kx: ([-\d.]+); --ky: ([-\d.]+); --tk-kr: var\(--tk-r\); \}/.exec(land)
  assert.ok(m1 && m2, '横屏乘坐槽位缺失')
  const L2 = { kx: +m2[1], ky: +m2[2] }
  assert.ok(d(c(L2), space) < 1)
})

test('触屏改写层：桌面键名 → 触屏说法；桌面原样', () => {
  const cases = [
    ['免费领取「星河夜光波波」（手牵 1/7，按 G 放飞许愿）', '免费领取「星河夜光波波」（手牵 1/7，点「放飞」许愿）'],
    ['气球花车（手牵 3/7 · 按 G 许愿放飞）', '气球花车（手牵 3/7 · 点「放飞」许愿）'],
    ['放飞许愿 (G)', '放飞许愿'],
    ['按 F 互动', '点互动键'],
    ['走到炮台按 F 上炮台', '走到炮台点互动键上炮台'],
    ['和皮索击了个掌！再按 F 同框拍大片', '和皮索击了个掌！再点互动键同框拍大片'],
    ['皮索已就位 · 空格换姿势 · P 拍票根 · F/走动退出', '皮索已就位 · 点「换姿势」 · 点相机拍票根 · 点互动键或走开退出'],
    ['换牌（A/D 切牌 · 空格定牌）', '换牌（点「定牌」锁定）'],
    ['A/D 压风 · F 冲刺/接鞋 · P 留影 · C 换镜 · N 跳过下车', '左右推摇杆压风 · 点互动键冲刺/接鞋 · 点「拍照」留影 · 点「环绕」换镜'],
    ['C 换视角 · R 回正 · F 下车 · 魔术城堡', '点「环绕」换视角 · 点「回正」 · 点互动键下车 · 魔术城堡'],
    ['入手「x」 · 按住空格即可《飞屋》浮空滑翔！', '入手「x」 · 按住「浮空」即可《飞屋》浮空滑翔！'],
    ['手牵 5/7 · 空格浮空已激活', '手牵 5/7 · 「浮空」已激活'],
    ['怒海战报已展开 · 按 F 或 Esc 关闭', '怒海战报已展开 · 点互动键关闭'],
    ['策马启程 · W/S 调高矮，F 摘星连击燃盛典', '策马启程 · 上下推摇杆调高矮，点互动键摘星连击燃盛典'],
    ['WASD 驭风穿星环 · 塔顶按 F 燃放礼炮', '推摇杆驭风穿星环 · 塔顶点互动键燃放礼炮'],
    ['破浪共振窗口！前推 W 叠连击 · F 开炮', '破浪共振窗口！前推摇杆叠连击 · 点互动键开炮'],
    ['天坛的灯亮了 · 准备 F', '天坛的灯亮了 · 准备点互动键'],
    ['按 F / 点击共鸣', '点击共鸣'],
    ['本地试玩不限时 · 按 F 或点「上车」', '本地试玩不限时 · 点「上车」'],
    ['打开园区地图（M）', '打开园区地图'],
  ]
  for (const [a, b] of cases) assert.equal(touchKeys(a), b, a)
  // 不是键位的字母不动
  for (const s of ['样板 t5 · A 票口柱廊满画', '入位 · C 位', '极限旋转 · 39 米 U 轨金莲星轮', '拿到 S 级以上', 'D-MAX 满焰', '峰值 4.2G', '笑满天已于 22:30 闭园']) {
    assert.equal(touchKeys(s), s, s)
  }
  // 开关：桌面原样，触屏改写
  setTouchSay(false)
  assert.equal(touchSay('按 G 放飞许愿'), '按 G 放飞许愿')
  setTouchSay(true)
  assert.equal(touchSay('按 G 放飞许愿'), '点「放飞」许愿')
  setTouchSay(false)
})

// ── 右拇指区几何（ring.ts）：互动键 / 快捷键 / 视角板 / 摇杆 0.8–1.4 全档 ──
const SIZES = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4]
const VIEWS = { p: [390, 844], l: [844, 390], lt: [1024, 768] }
/** 摇杆可调上限 = layout.ts 封顶（竖屏 1.1：390 宽放不下「摇杆 ≥ 1.2 + 快捷键 ≥ 1.0」）。 */
const STICK_MAX = { p: tkSMax('p', 'stick'), l: tkSMax('l', 'stick'), lt: tkSMax('l', 'stick') }

function ringFails(regime, s) {
  const [vw, vh] = VIEWS[regime]
  const g = ringGeom(vw, vh, regime, s)
  const out = []
  for (const [scene, boxes] of Object.entries(ringScenes(g))) {
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i]
      const edge = Math.min(a.x, a.y, vw - a.x - a.w, vh - a.y - a.h)
      if (edge < (a.id.startsWith('ctx') ? RING.edge : 0) - 1e-6) out.push(`${scene}/${a.id} 出屏 ${edge.toFixed(1)}`)
      for (let j = i + 1; j < boxes.length; j++) {
        const d = boxGap(a, boxes[j])
        if (d < RING.gap - 1e-6) out.push(`${scene}/${a.id}-${boxes[j].id} ${d.toFixed(1)}px`)
      }
    }
  }
  return out
}

test('右拇指区几何：互动键 / 快捷键 / 视角板全档 × 摇杆保证档，同屏两键 ≥ 8px、不出屏', () => {
  for (const regime of ['p', 'l', 'lt']) {
    for (const act of SIZES) for (const arc of SIZES) for (const cam of SIZES) for (const stick of SIZES) {
      if (stick > STICK_MAX[regime]) continue
      const f = ringFails(regime, { act, arc, cam, stick })
      assert.deepEqual(f, [], `${regime} act ${act} arc ${arc} cam ${cam} stick ${stick}`)
    }
  }
  // 竖屏封顶不保守：再大一档（1.2）就有组合撞键
  const over = Math.round((STICK_MAX.p + 0.1) * 10) / 10
  let hit = 0
  for (const act of SIZES) for (const arc of SIZES) hit += ringFails('p', { act, arc, cam: 1, stick: over }).length
  assert.ok(hit > 0, `竖屏摇杆 ${over} 应有撞键组合`)
  // 互动键放大到 1.3 / 1.4：横屏视角板跟着让位，首格情境键仍在板左 ≥ 8px
  for (const act of [1.3, 1.4]) {
    const g = ringGeom(844, 390, 'l', { act, arc: 1, cam: 1, stick: 1 })
    assert.ok(boxGap(g.flowCtx[0], g.cam) >= RING.gap, `act ${act}: ${boxGap(g.flowCtx[0], g.cam)}`)
    assert.ok(g.camR > RING_BASE.l.camR, '放大后视角板应让位')
  }
  // 12-10 魔术城堡验收：手机横屏视角板原在弧形左外（x 64–79%）压舞台；现贴互动键，整块落在右下 70% 以外
  for (const regime of ['l', 'lt']) {
    const [vw] = VIEWS[regime]
    const g = ringGeom(...VIEWS[regime], regime, { act: 1, arc: 1, cam: 1, stick: 1 })
    assert.ok(g.cam.x >= vw * 0.7, `${regime} 视角板左沿 ${(g.cam.x / vw).toFixed(3)}`)
    assert.equal(g.camR, 2 * g.cr - RING_BASE[regime].actR + RING.gap, `${regime} 视角板应贴互动键`)
  }
  // 默认档不动：视角板仍在 merryland-ui.css 原位
  for (const regime of ['p', 'l', 'lt']) {
    const g = ringGeom(...VIEWS[regime], regime, { act: 1, arc: 1, cam: 1, stick: 1 })
    assert.equal(g.camR, RING_BASE[regime].camR)
    assert.equal(g.camB, RING_BASE[regime].camB)
    assert.equal(g.nudge, 0)
  }
})

test('右拇指区可点区：最小档也 ≥ 44px（弧键 ≥ 48、互动键 72×0.8、视角板键 56×0.8 × 60×0.8）', () => {
  const min = Math.min(...SIZES)
  assert.ok(ringKey(min) >= 48)
  for (const regime of ['p', 'l', 'lt']) {
    const g = ringGeom(...VIEWS[regime], regime, { act: min, arc: min, cam: min, stick: min })
    assert.ok(g.act.w >= 44 && g.b >= 44, `${regime} act ${g.act.w} b ${g.b}`)
  }
  assert.ok(RING.camKeyW * min >= 44 && RING.camKeyH * min >= 44)
})

/** 把 CSS 表达式按给定变量算成 px 数（只认 calc / max / var / env / px，够这里用）。 */
function cssPx(expr, vars) {
  let e = expr
  for (let k = 0; k < 8 && e.includes('var('); k++) {
    e = e.replace(/var\((--[\w-]+)(?:,\s*([^()]+))?\)/g, (_, n, fb) => {
      if (n in vars) return `(${vars[n]})`
      assert.ok(fb !== undefined, `缺变量 ${n}`)
      return fb
    })
  }
  e = e.replace(/env\([^)]*\)/g, '0').replace(/(\d)px/g, '$1').replace(/calc\(/g, '(').replace(/max\(/g, 'Math.max(')
  assert.ok(/^[\d\s.+\-*/(),]+$/.test(e.replaceAll('Math.max', '')), e)
  return Function(`return ${e}`)()
}

test('CSS 与 ring.ts 同数：弧键 / 情境键 / 视角板按 CSS 算出的位置 = ringGeom()', () => {
  const css = TOUCH_KIT_CSS
  const block = (start) => {
    const i = css.indexOf(start)
    assert.ok(i >= 0, `缺 ${start}`)
    return css.slice(i, css.indexOf('}', i))
  }
  const decl = (blk, name) => {
    const m = new RegExp(`(?:^|[\\s;{])${name}: ([^;]+);`).exec(blk)
    assert.ok(m, `缺 ${name}`)
    return m[1]
  }
  const park = block('.mld-ui[data-touch="1"] .mld-park {')
  const parkLow = block('@media (max-height: 480px) {\n  .mld-ui[data-touch="1"] .mld-park {')
  const arcBox = block('.mld-ui[data-touch="1"] .mld-tk-arc {')
  const ctxKey = block('.mld-tk-ctx .mld-tk-arc__b {')
  const ctxPortrait = block('.mld-park:not([data-flow]) .mld-tk-ctx .mld-tk-arc__b {')
  const camSec = css.slice(css.indexOf('/* 乘坐视角板让位'), css.indexOf('/* 设施自带键'))
  const camAt = (media) => camSec.slice(media ? camSec.indexOf(media) : 0)
  const landSec = css.slice(css.indexOf('@media (orientation: landscape) {\n  .mld-park[data-flow] .mld-tk-ctx'))
  const landCtx1 = landSec.slice(0, landSec.indexOf('}'))
  const landCtx2 = landSec.slice(landSec.indexOf('+ .mld-tk-arc__b {'), landSec.indexOf('}', landSec.indexOf('+ .mld-tk-arc__b {')))
  const keyK = (mod) => {
    const m = new RegExp(`\\.mld-tk-arc__b--${mod} \\{ --kx: ([-\\d.]+); --ky: ([-\\d.]+); \\}`).exec(css)
    return { kx: +m[1], ky: +m[2] }
  }
  const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.05, `${what}: CSS ${a.toFixed(2)} ≠ ring ${b.toFixed(2)}`)
  for (const regime of ['p', 'l']) {
    const [vw, vh] = VIEWS[regime]
    for (const act of SIZES) for (const arc of [0.8, 1, 1.2, 1.4]) {
      const g = ringGeom(vw, vh, regime, { act, arc, cam: 1, stick: 1 })
      const v = { '--mld-tk-act-s': act, '--mld-tk-arc-s': arc, '--mld-tk-cam-s': 1 }
      for (const n of ['--tk-b', '--tk-r']) v[n] = cssPx(decl(park, n), v)
      for (const n of ['--tk-cr', '--tk-cb']) v[n] = cssPx(decl(regime === 'l' ? parkLow : park, n), v)
      for (const n of ['--tk-nudge', '--tk-cx']) v[n] = cssPx(decl(park, n), v)
      if (regime === 'l') v['--tk-camr'] = cssPx(decl(parkLow, '--tk-camr'), v)
      near(v['--tk-b'], g.b, 'b')
      near(v['--tk-r'], g.r, 'r')
      near(v['--tk-cx'], g.cr + g.nudge, 'cx')
      // 弧三键圆心（右距 / 底距）
      const boxR = cssPx(decl(arcBox, 'right'), v)
      const boxB = cssPx(decl(arcBox, 'bottom'), v)
      for (const [mod, box] of [['view', g.arc[0]], ['space', g.arc[1]], ['map', g.arc[2]]]) {
        const k = keyK(mod)
        near(boxR + v['--tk-r'] * k.kx + v['--tk-b'] / 2, vw - box.x - box.w / 2, `${regime} ${mod} 右距`)
        near(boxB + v['--tk-r'] * k.ky + v['--tk-b'] / 2, box.y + box.h / 2, `${regime} ${mod} 底距`)
      }
      // 步行情境键：竖屏外圈 120°、横屏 195° 贴底上抬
      const kv = { ...v }
      for (const n of ['--kx', '--ky', '--tk-kr', '--tk-lift']) kv[n] = cssPx(decl(regime === 'p' && n !== '--tk-lift' ? ctxPortrait : ctxKey, n), kv)
      if (regime === 'p') kv['--tk-lift'] = cssPx(decl(ctxPortrait, '--tk-lift'), kv)
      near(v['--tk-cx'] + cssPx(decl(ctxKey, 'right'), kv) + v['--tk-b'] / 2, vw - g.walkCtx.x - g.walkCtx.w / 2, `${regime} 步行情境键右距`)
      near(v['--tk-cb'] + cssPx(decl(ctxKey, 'bottom'), kv) + v['--tk-b'] / 2, g.walkCtx.y + g.walkCtx.h / 2, `${regime} 步行情境键底距`)
      // 乘坐视角板让位
      const cam = camAt(regime === 'p' ? '@media (orientation: portrait)' : '@media (max-height: 480px)')
      near(cssPx(decl(cam, 'right'), v), g.camR, `${regime} 视角板右距`)
      near(cssPx(decl(cam, 'bottom'), v), g.camB, `${regime} 视角板底距`)
      if (regime !== 'l') continue
      // 横屏乘坐情境键：首格在视角板左侧（含视角板倍率），次格 120°
      for (const cs of [0.8, 1, 1.4]) {
        const gc = ringGeom(vw, vh, regime, { act, arc, cam: cs, stick: 1 })
        const vc = { ...v, '--mld-tk-cam-s': cs }
        vc['--tk-camr'] = cssPx(decl(parkLow, '--tk-camr'), vc)
        near(cssPx(decl(cam, 'right'), vc), gc.camR, `l cam ${cs} 视角板右距`)
        const kr1 = cssPx(decl(landCtx1, '--tk-kr'), vc)
        near(vc['--tk-cx'] + kr1, vw - gc.flowCtx[0].x - gc.flowCtx[0].w / 2, `l cam ${cs} 乘坐首格右距`)
        near(vc['--tk-cb'], gc.flowCtx[0].y + gc.flowCtx[0].h / 2, `l cam ${cs} 乘坐首格底距`)
        const k2 = { kx: +/--kx: ([-\d.]+)/.exec(landCtx2)[1], ky: +/--ky: ([-\d.]+)/.exec(landCtx2)[1] }
        near(vc['--tk-cx'] + vc['--tk-r'] * k2.kx, vw - gc.flowCtx[1].x - gc.flowCtx[1].w / 2, `l cam ${cs} 乘坐次格右距`)
        near(vc['--tk-cb'] + vc['--tk-r'] * k2.ky, gc.flowCtx[1].y + gc.flowCtx[1].h / 2, `l cam ${cs} 乘坐次格底距`)
      }
    }
  }
  // 横屏高屏（平板）：不在两个 media 里，走默认段
  const g = ringGeom(1024, 768, 'lt', { act: 1.4, arc: 1, cam: 1, stick: 1 })
  const v = { '--mld-tk-act-s': 1.4, '--mld-tk-arc-s': 1 }
  for (const n of ['--tk-b', '--tk-r', '--tk-cr', '--tk-cb', '--tk-nudge', '--tk-cx', '--tk-camr']) v[n] = cssPx(decl(park, n), v)
  near(cssPx(decl(camAt(''), 'right'), v), g.camR, 'lt 视角板右距')
  near(cssPx(decl(camAt(''), 'bottom'), v), g.camB, 'lt 视角板底距')
  assert.equal(ARC_DEG.view, 165)
})

test('同一动作只留一个触屏入口：秋千「影」标 data-tk-twin，触屏下藏、桌面不动', () => {
  assert.match(TOUCH_KIT_CSS, /\.mld-ui\[data-touch="1"\] \[data-tk-twin\] \{ display: none !important; \}/)
  const ui = readFileSync(new URL('../park/rides/china.swing/ui.ts', import.meta.url), 'utf8')
  const idx = readFileSync(new URL('../park/rides/china.swing/index.ts', import.meta.url), 'utf8')
  assert.match(ui, /btnPhoto\.dataset\.tkTwin = 'swing\.photo'/)
  assert.match(idx, /provideTouchKeys\('china\.swing\.photo'[\s\S]{0,200}label: '拍照'/)
})

test('键位封顶：竖屏摇杆最大 1.1（旧存档 / 拖滑条都夹住），横屏与其他键仍到 1.4', () => {
  assert.equal(tkSMax('p', 'stick'), 1.1)
  assert.equal(tkSMax('l', 'stick'), TK_S_MAX)
  for (const id of ['act', 'cam', 'arc']) assert.equal(tkSMax('p', id), TK_S_MAX)
  const old = sanitizeLayout({ v: 1, alpha: 1, p: { stick: { s: 1.4 }, act: { s: 1.4 } }, l: { stick: { s: 1.4 } } })
  assert.equal(old.p.stick.s, 1.1)
  assert.equal(old.p.act.s, 1.4)
  assert.equal(old.l.stick.s, 1.4)
  const d = defaultLayout()
  assert.equal(withItem(d, 'p', 'stick', { s: 1.3 }).p.stick.s, 1.1)
  assert.equal(withItem(d, 'l', 'stick', { s: 1.3 }).l.stick.s, 1.3)
  assert.equal(withItem(d, 'p', 'arc', { s: 1.4 }).p.arc.s, 1.4)
})
