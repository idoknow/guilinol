// NPC 路遇对话：语料规模与红线、选句去重、说话人身份、时段判定（node --test，挂在 merryland.test.mjs）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {FACILITIES} from '../../../guide/data.ts'
import {FAC} from './lines/places.ts'
import {TIME, WEATHER, ZONE} from './lines/clock.ts'
import {BUMP, CHAT, CROWD, CUT} from './lines/social.ts'
import {
  avoidFor,
  createPool,
  LOOK_AGE,
  LOOK_FEMALE,
  LOOK_SCALE,
  pairKind,
  pickSlot,
  REPEAT_S,
  timeKey,
  weatherKey,
  whoOf,
} from './pick.ts'

const strip = s => s.replace(/[，。！？、；：\s]/g, '')
const BAN =
  /死|杀|血|伤|刀|枪|射杀|打架|揍|(?<!滚)滚(?!滚)|傻|蠢|笨蛋|神经病|他妈|妈的|可乐|肯德基|麦当劳|星巴克|迪士尼|环球影城|元钱|块钱|¥|分钟|左边|右边|往左|往右|身高|沉浸式|打卡圣地|氛围感|拉满|yyds|绝绝子|天花板|家人们/

test('talk：语料 ≥ 1000 条，每类非空，句长 ≤ 14，全局不重复，不碰红线', () => {
  const pool = createPool()
  assert.ok(pool.text.length >= 1000, `只有 ${pool.text.length} 条`)
  const seen = new Set()
  for (const s of pool.text) {
    const n = strip(s).length
    assert.ok(n >= 3 && n <= 14, `长度 ${n}：${s}`)
    assert.ok(!BAN.test(s), `红线词：${s}`)
    assert.ok(!/[a-zA-Z]/.test(s.replace('D式漂移', '')), `带英文：${s}`)
    assert.ok(!seen.has(s), `重复：${s}`)
    seen.add(s)
  }
  for (const g of [CUT, BUMP, CROWD, TIME, WEATHER, ZONE])
    for (const [k, v] of Object.entries(g)) assert.ok(v.length > 0, k)
  assert.ok(CHAT.length > 100)
  // 老板点名的两句
  assert.ok(CUT.any.some(s => s.includes('没素质')))
  assert.ok(
    Object.values(CUT)
      .flat()
      .some(s => s.includes('后生') && s.includes('不必如此')),
  )
})

test('talk：提醒类覆盖园里每个真实项目 / 玩法，且只提真实设施名', () => {
  for (const f of FACILITIES) {
    assert.ok(FAC[f.id], `缺 ${f.id}`)
    assert.ok(FAC[f.id].near.length >= 5 && FAC[f.id].far.length >= 2, f.id)
  }
  const ids = new Set(FACILITIES.map(f => f.id))
  for (const k of Object.keys(FAC))
    assert.ok(ids.has(k) || ['tree', 'balloon', 'mascot', 'seal', 'ticket', 'fireworks'].includes(k), `多出 ${k}`)
  // 烟花时刻只说真的：20:00 开场、20:30 / 21:00 / 21:30 高潮、22:00 清场、22:30 闭园
  const all = [...FAC.fireworks.far, ...Object.values(TIME).flat()]
  for (const s of all) {
    for (const m of s.matchAll(/(七|八|九|十|十一)点(半)?/g)) {
      const h = {七: 19, 八: 20, 九: 21, 十: 22, 十一: 23}[m[1]]
      const t = h * 60 + (m[2] ? 30 : 0)
      assert.ok(
        [600, 960, 1140, 1200, 1230, 1260, 1290, 1320, 1350].includes(t) || s.includes('十点出头'),
        `时刻不对：${s}`,
      )
    }
  }
})

test('talk：同一句 REPEAT_S 内不重说，说完一类返回 -1，过冷却又能说', () => {
  const pool = createPool()
  const c = pool.cat('fac.china.carousel.near')
  const n = pool.size(c)
  assert.ok(n >= 5)
  let seed = 1
  const u = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const got = new Set()
  for (let k = 0; k < n; k++) {
    const i = pool.pick(c, 10, u)
    assert.ok(i >= 0)
    got.add(i)
  }
  assert.equal(got.size, n, '一轮内不重复')
  assert.equal(pool.pick(c, 10 + REPEAT_S - 1, u), -1)
  assert.ok(pool.pick(c, 10 + REPEAT_S, u) >= 0)
  assert.equal(pool.cat('没有这类'), -1)
  assert.equal(pool.pick(-1, 0, u), -1)
})

test('talk：说话人身份复刻 crowd 外观表，大人按性别避开爸爸 / 妈妈', () => {
  const cnt = [0, 0, 0, 0, 0]
  for (let l = 0; l < 256; l++) {
    cnt[LOOK_AGE[l]]++
    const s = LOOK_SCALE[l]
    if (LOOK_AGE[l] === 4) assert.ok(s >= 0.57 && s <= 0.67, `儿童身高 ${s}`)
    else assert.ok(s >= 0.82 && s <= 1.04, `大人身高 ${s}`)
  }
  // 权重 2 : 4 : 3 : 2 : 1.6
  const share = cnt.map(c => c / 256)
  for (const [i, w] of [2, 4, 3, 2, 1.6].entries())
    assert.ok(Math.abs(share[i] - w / 12.6) < 0.06, `年龄段 ${i} 占比 ${share[i]}`)
  const kid = LOOK_AGE.indexOf(4)
  const woman = [...LOOK_AGE].findIndex((a, l) => a === 2 && LOOK_FEMALE[l] === 1)
  const man = [...LOOK_AGE].findIndex((a, l) => a === 2 && LOOK_FEMALE[l] === 0)
  assert.equal(avoidFor(kid), null)
  assert.equal(avoidFor(woman), '爸爸')
  assert.equal(avoidFor(man), '妈妈')
  const pool = createPool()
  const c = pool.cat('crowd.family')
  for (let t = 0; t < 40; t++) {
    const i = pool.pick(c, t * 1000, () => (t * 0.137) % 1, '爸爸')
    if (i >= 0) assert.ok(!pool.text[i].includes('爸爸'))
  }
  assert.equal(pairKind(kid, man), 'family')
  assert.equal(whoOf(man, 'family'), 'family')
  assert.equal(whoOf(kid, 'family'), 'kid')
  assert.equal(whoOf(man, null), 'middle')
})

test('talk：时段 / 天气按北京时间分钟，烟花高潮单独一类', () => {
  assert.equal(timeKey(599, false), null)
  assert.equal(timeKey(600, false), 'morning')
  assert.equal(timeKey(700, false), 'noon')
  assert.equal(timeKey(900, false), 'afternoon')
  assert.equal(timeKey(1050, false), 'dusk')
  assert.equal(timeKey(1150, false), 'evening')
  assert.equal(timeKey(1210, false), 'fireworks')
  assert.equal(timeKey(1232, true), 'climax')
  assert.equal(timeKey(1330, false), 'clearing')
  assert.equal(timeKey(1350, false), null)
  assert.equal(weatherKey(1300), 'night')
  assert.equal(weatherKey(1400), null)
  assert.equal(pickSlot([0, 0, 0], 3, 0.5), -1)
  assert.equal(pickSlot([0, 1, 0], 3, 0.99), 1)
  assert.equal(pickSlot([1, 0, 3], 3, 0.1), 0)
  assert.equal(pickSlot([1, 0, 3], 3, 0.9), 2)
})

test('视线遮挡：隔着高障碍不说，矮障碍、站在障碍里的人照说', async () => {
  const {visibleFrom, tallObstacles} = await import('./sight.ts')
  const wall = {kind: 'box', x: 0, z: 0, hw: 2, hd: 0.3, rot: 0, label: 'china-shop.1'}
  const rot = {kind: 'box', x: 10, z: 0, hw: 2, hd: 0.3, rot: Math.PI / 2, label: 'china-city-wall'}
  const post = {kind: 'circle', x: 0, z: 20, r: 1, label: 'gate-column.1'}
  const low = {kind: 'box', x: 0, z: 40, hw: 3, hd: 0.2, rot: 0, label: 'relief-wall.china-terrace.3'}
  const tall = tallObstacles([wall, rot, post, low])
  assert.equal(tall.length, 3)
  assert.equal(visibleFrom(tall, 0, -5, 0, 5), false, '横墙挡住')
  assert.equal(visibleFrom(tall, 5, -5, 5, 5), true, '墙外侧不挡')
  assert.equal(visibleFrom(tall, 5, 0, 15, 0), false, '转 90° 的墙（局部 hw 沿 z）挡住')
  assert.equal(visibleFrom(tall, 5, 3, 15, 3), true, '转 90° 墙的端外')
  assert.equal(visibleFrom(tall, 0, 15, 0, 25), false, '柱子挡住')
  assert.equal(visibleFrom(tall, 0, 35, 0, 45), true, '台地矮墙不挡')
  assert.equal(visibleFrom(tall, 0, -5, 0, 0.1), true, '人站在障碍里照说')
  assert.equal(visibleFrom(tall, 0, -5, 0, -0.5), true, '贴墙站（终点回收 0.6 m）照说')
})
