// 笑满天攻略：页签别名、券价目 / 来源（读真实经济常量）、设施清单与全园图投影、日夜表（纯逻辑）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { GUIDE_TABS, QUAN_LINE, guideTabOf } from './tabs.ts'
import { QUAN_BALANCE_RE, QUAN_KEEP, quanAnchorSpot, quanDockSpot } from './quan.ts'
import { CLOCK_TIPS, EARN_LINES, FACILITIES, PRICE_ROWS, SPEND_LINES, atlasPoint, clockRows, priceText } from './data.ts'

test('攻略页签：四页 + 中文名 / 别名 / 序号都能直达，乱传回 null', () => {
  assert.deepEqual(GUIDE_TABS.map(t => t.id), ['play', 'quan', 'rides', 'clock'])
  assert.equal(guideTabOf('券'), 'quan')
  assert.equal(guideTabOf('ticket'), 'quan')
  assert.equal(guideTabOf('设施'), 'rides')
  assert.equal(guideTabOf('日夜'), 'clock')
  assert.equal(guideTabOf('fireworks'), 'clock')
  assert.equal(guideTabOf(0), 'play')
  assert.equal(guideTabOf(3), 'clock')
  assert.equal(guideTabOf(undefined), null)
  assert.equal(guideTabOf('nope'), null)
  assert.equal(QUAN_LINE, '券＝乐园游玩币：玩小游戏赚，坐设施升级座位用')
})

test('余额字样识别：「余 N 券」类才算，可点弹说明', () => {
  for (const s of ['余 45 券', '余45券', '余额：12 券', '余 3 张奖券', '余 8 游园券']) assert.ok(QUAN_BALANCE_RE.test(s), s)
  for (const s of ['升级 15 券', '券面板', '余下 3 次']) assert.ok(!QUAN_BALANCE_RE.test(s), s)
})

test('券气泡站位：不压画面正中的人物区，压到就停左上提示区', () => {
  const keep = (vw, vh, s, w, h) =>
    s.x < vw * QUAN_KEEP.x1 && s.x + w > vw * QUAN_KEEP.x0 && s.y < vh * QUAN_KEEP.y1 && s.y + h > vh * QUAN_KEEP.y0
  // 12-10 魔术城堡：锚在底部押帽条（手机横屏 844×390 / 桌面 1280×720），挂上方会盖魔术师 → 不挂
  assert.equal(quanAnchorSpot(844, 390, 330, 125, { left: 300, top: 330, width: 40, height: 20 }), null)
  assert.equal(quanAnchorSpot(1280, 720, 330, 125, { left: 560, top: 640, width: 40, height: 20 }), null)
  // 锚不可见 / 没锚 → 停左上
  assert.equal(quanAnchorSpot(844, 390, 330, 125, null), null)
  assert.equal(quanAnchorSpot(844, 390, 330, 125, { left: 0, top: 0, width: 0, height: 0 }), null)
  // 右上钱包「余 N 券」：挂下方、贴右，不压人物区
  const r = quanAnchorSpot(1280, 720, 330, 125, { left: 1150, top: 14, width: 100, height: 30 })
  assert.ok(r && r.side === 'below' && !keep(1280, 720, r, 330, 125), JSON.stringify(r))
  // 左上：叠在区域牌 + 设施说明卡下面，宽度收到人物区左沿外
  const zone = { left: 14, top: 12, width: 220, height: 48 }
  const brief = { left: 14, top: 64, width: 300, height: 80 }
  const d = quanDockSpot(844, 390, [zone, brief])
  assert.deepEqual(d, { x: 14, y: 154, maxW: 231 })
  assert.ok(d.x + d.maxW <= 844 * QUAN_KEEP.x0)
  assert.deepEqual(quanDockSpot(1280, 720, [zone]), { x: 14, y: 70, maxW: 330 })
  assert.equal(quanDockSpot(390, 844, []).maxW, 200)
  assert.ok(Math.abs(quanDockSpot(844, 390, []).y - 62.4) < 1e-9)
})

test('券价目：每行都有正价、升序去重，文字带「券」', () => {
  // 12-10 第 2 批重做砍付费档（惊声尖叫 / 惊涛骇浪 / 飞艇冲浪各删一行），下限留余量
  assert.ok(PRICE_ROWS.length >= 15)
  const ids = new Set()
  for (const r of PRICE_ROWS) {
    assert.ok(!ids.has(r.id), `重复 ${r.id}`)
    ids.add(r.id)
    assert.ok(r.name && !r.name.includes('.'), `${r.id} 没有中文名`)
    const costs = r.parts.flatMap(p => p.costs)
    assert.ok(costs.length > 0, `${r.id} 没有付费档`)
    for (const p of r.parts) {
      for (let i = 0; i < p.costs.length; i++) {
        assert.ok(Number.isInteger(p.costs[i]) && p.costs[i] > 0, `${r.id} ${p.what} 价格非正整数`)
        if (i) assert.ok(p.costs[i] > p.costs[i - 1], `${r.id} ${p.what} 未升序去重`)
      }
    }
    assert.match(priceText(r), /\d+ 券$/)
  }
})

test('券来源 / 花法：每条一句，数字来自代码', () => {
  for (const l of [...EARN_LINES, ...SPEND_LINES, ...CLOCK_TIPS]) {
    assert.ok(l.k.length <= 4, l.k)
    assert.ok(l.t.length > 0 && l.t.length <= 40, l.t)
  }
  assert.match(EARN_LINES.find(l => l.k === '小游戏').t, /第 1 名 \d+ 券/)
  assert.match(EARN_LINES.find(l => l.k === '隐藏石印').t, /集齐 \d+ 枚送 \d+ 券/)
})

test('设施清单：id 不重、都有分区，全园图投影落在画布内', () => {
  assert.ok(FACILITIES.length >= 25)
  assert.equal(new Set(FACILITIES.map(f => f.id)).size, FACILITIES.length)
  for (const f of FACILITIES) {
    assert.ok(f.name && f.zone, f.id)
    for (const [w, h] of [[400, 300], [300, 400], [520, 520]]) {
      const p = atlasPoint(f.x, f.z, w, h)
      assert.ok(p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h, `${f.id} 投影越界 ${w}×${h}: ${p.x},${p.y}`)
    }
  }
})

test('日夜表：时刻递增；直达模式不写送返', () => {
  const rows = clockRows(false)
  const mins = rows.map(r => Number(r.at.slice(0, 2)) * 60 + Number(r.at.slice(3)))
  for (let i = 1; i < mins.length; i++) assert.ok(mins[i] > mins[i - 1])
  assert.equal(rows[0].at, '10:00')
  assert.match(rows.at(-1).t, /送回/)
  assert.doesNotMatch(clockRows(true).at(-1).t, /送回桂林/)
})

test('攻略「坐设施」触屏改写：不留 F 键名、不重复手机注脚', async () => {
  const { touchKeys } = await import('../touch/say.ts')
  const cases = [
    ['走到设施牌坊前，按 F（手机点互动键）', '走到设施牌坊前，点互动键'],
    ['轮到你自动过闸，再按一次 F；10 秒不按自动坐下', '轮到你自动过闸，再点一次互动键；10 秒不按自动坐下'],
    ['到站按 F 下来；20 秒不按自动下', '到站后点互动键下来；20 秒不按自动下'],
    ['排队时再按 F 就离开队伍', '排队时再点互动键就离开队伍'],
  ]
  for (const [a, b] of cases) {
    assert.equal(touchKeys(a), b, a)
    assert.doesNotMatch(touchKeys(a), /\bF\b|手机/)
  }
})
