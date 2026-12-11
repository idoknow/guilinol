// IDOK-644 活体叶簇树种几何 + 气球四档图鉴（街口 / 精品 / 珍藏 / 传世）与游园券闭环单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFloraTreeGeometry } from '../../flora/tree-geo.ts'
import { LUCKY_TREES } from '../../flora/ambient-life.ts'

const TREE_KINDS = ['round', 'conifer', 'palm', 'willow', 'maple', 'bush']
import {
  BALLOON_BY_ID,
  BALLOON_CATALOG,
  FLOAT_MIN_BALLOONS,
  MAX_BOUQUET,
  TIER_INFO,
  TIER_TABS,
  riseDist,
  riseFactor,
  WISH_LINES,
  WISH_PRESETS,
  effectiveBalloonPrice,
  leadBalloon,
  loadBalloonCollection,
  normalizeOwned,
  saveBalloonCollection,
} from './balloon-catalog.ts'

test('活体叶簇 6 大树种几何：含完整法线/UV/顶点色/风场属性，单棵均 ≤ 400 △ 且无 NaN', () => {
  for (const kind of TREE_KINDS) {
    const g = buildFloraTreeGeometry(kind)
    const pos = g.attributes.position
    const norm = g.attributes.normal
    const uv = g.attributes.uv
    const col = g.attributes.color
    const wind = g.attributes.aWind
    assert.ok(pos && norm && uv && col && wind, `${kind} 必须具备 5 套完整属性`)
    const tris = pos.count / 3
    assert.ok(tris >= 24 && tris <= 400, `${kind} 三角数 ${tris} 需落在 [24, 400] 高性价比区间`)
    for (let i = 0; i < pos.count; i++) {
      assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)), `${kind} 顶点坐标不能为 NaN`)
    }
    g.dispose()
  }
})

test('气球四档：每档 ≥ 3 款，价格逐档拉开（本档最低价 > 下档最高价），档名与切页一一对应', () => {
  assert.equal(BALLOON_CATALOG.length, 14)
  assert.deepEqual(TIER_TABS.map(([, t]) => t), [1, 2, 3, 4])
  let lastMax = -1
  for (const [cat, t] of TIER_TABS) {
    const items = BALLOON_CATALOG.filter(b => b.tier === t)
    assert.ok(items.length >= 3, `${TIER_INFO[t].name} 至少 3 款`)
    for (const b of items) assert.equal(b.category, cat, `${b.id} 分类应与档位切页一致`)
    const prices = items.map(b => b.price)
    assert.ok(Math.min(...prices) > lastMax, `${TIER_INFO[t].name} 最低价要高过下一档最高价`)
    lastMax = Math.max(...prices)
  }
})

test('贵档降维：体量 / 飞行时长 / 炸花 / 光环 / 第二段礼花逐档只增不减，传世独有夜光晕与地面金圈', () => {
  const keys = ['scale', 'flightS', 'burst', 'ring', 'second', 'ground']
  for (const t of [2, 3, 4]) {
    for (const k of keys) assert.ok(TIER_INFO[t][k] >= TIER_INFO[t - 1][k], `${k} 第 ${t} 档不能比第 ${t - 1} 档少`)
  }
  assert.ok(TIER_INFO[4].scale >= TIER_INFO[1].scale * 2, '传世体量至少是街口两倍')
  assert.ok(TIER_INFO[4].burst >= TIER_INFO[1].burst * 4, '传世炸花至少是街口四倍')
  assert.equal(TIER_INFO[1].ring + TIER_INFO[2].ring, 0, '街口 / 精品没有光环')
  assert.ok(TIER_INFO[3].trailS > 0 && TIER_INFO[4].trailS > 0 && TIER_INFO[1].trailS === 0, '珍藏起才有尾迹')
  assert.deepEqual([1, 2, 3, 4].map(t => TIER_INFO[t].halo), [false, false, false, true])
})

test('每款有自己的形象与内容：造型不撞、名字 ≤ 7 字（票根标题放得下「等N球」）、小故事 / 愿望语齐全', () => {
  const shapes = BALLOON_CATALOG.map(b => b.shape)
  assert.equal(new Set(shapes).size, shapes.length, '一款一个造型，不许圆球换色')
  for (const b of BALLOON_CATALOG) {
    assert.ok(Array.from(b.name).length <= 7, `${b.name} 名字太长`)
    assert.ok(b.story.length >= 8, `${b.id} 缺小故事`)
    assert.ok(b.wish.length > 0 && Array.from(b.wish).length <= 28, `${b.id} 愿望语 1–28 字（票根一句话上限）`)
    assert.ok(WISH_LINES.includes(b.wish), `${b.id} 的愿望要进 WISH_LINES（放飞事件按下标同步）`)
  }
  for (const w of WISH_PRESETS) assert.ok(Array.from(w).length <= 28)
})

test('游园券闭环：首颗渔火波波免费尝鲜、收藏过的单款半价复购、套装不打折、免费款 0 券', () => {
  const bobo = BALLOON_BY_ID.get('bobo-galaxy')
  const fresh = loadBalloonCollection(null)
  assert.equal(effectiveBalloonPrice(bobo, fresh), 0)
  fresh.trialClaimed = true
  assert.equal(effectiveBalloonPrice(bobo, fresh), 15)
  fresh.owned.push(bobo.id)
  assert.equal(effectiveBalloonPrice(bobo, fresh), 7)
  const up = BALLOON_BY_ID.get('bouquet-up')
  fresh.owned.push(up.id)
  assert.equal(effectiveBalloonPrice(up, fresh), up.price, '套装不半价')
  assert.equal(effectiveBalloonPrice(BALLOON_BY_ID.get('lijiang-cyan'), fresh), 0)
  assert.ok(up.bundle.length >= FLOAT_MIN_BALLOONS && up.bundle.length <= MAX_BOUQUET)
  for (const id of up.bundle) assert.ok(BALLOON_BY_ID.get(id) && !BALLOON_BY_ID.get(id).bundle, `套装成员 ${id} 必须是单款`)
  assert.equal(LUCKY_TREES.length, 8)
})

test('老存档图鉴迁移：旧 id 换新款、丢不认识的、去重，免费小水滴永远在册；存读往返一致', () => {
  assert.deepEqual(normalizeOwned(['peach-pink', 'foil-heart', 'nope', 'foil-heart', 3]), ['lijiang-cyan', 'luohan-guo', 'foil-noodle'])
  const mem = new Map()
  const st = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }
  saveBalloonCollection({ owned: ['lijiang-cyan', 'foil-koi'], trialClaimed: true, wishesReleased: 4 }, st)
  assert.deepEqual(loadBalloonCollection(st), { owned: ['lijiang-cyan', 'foil-koi'], trialClaimed: true, wishesReleased: 4 })
  mem.set('mld.balloon.col.v1', '{bad json')
  assert.equal(loadBalloonCollection(st).wishesReleased, 0)
})

test('领头球：档位最高者领头，同档取后买的', () => {
  const g = id => BALLOON_BY_ID.get(id)
  assert.equal(leadBalloon([g('foil-koi'), g('lijiang-cyan'), g('bobo-galaxy')]).id, 'foil-koi')
  assert.equal(leadBalloon([g('foil-koi'), g('foil-wheel')]).id, 'foil-wheel')
  assert.equal(leadBalloon([]), null)
})

test('放飞亮相：贵档慢起后全速，升高与速度积分一致，票根快门时传世还在头顶画面里', () => {
  for (const t of [2, 3, 4]) assert.ok(TIER_INFO[t].liftS >= TIER_INFO[t - 1].liftS, `第 ${t} 档亮相不能比第 ${t - 1} 档短`)
  assert.equal(TIER_INFO[1].liftS, 0, '街口直接飞')
  for (const t of [1, 2, 3, 4]) {
    const T = TIER_INFO[t]
    let y = 0, last = 0
    const h = 1 / 240
    for (let a = 0; a < 3; a += h) {
      const f = riseFactor(T, a + h / 2)
      assert.ok(f >= last - 1e-9 && f <= 1, '速度只增不减、不超全速')
      last = f
      y += T.riseMps * f * h
    }
    assert.ok(Math.abs(y - riseDist(T, 3)) < 0.01, `${T.name} riseDist 与积分一致`)
  }
  // 票根快门（balloon-wish TICKET_DELAY_MS：传世 1000 ms）时，传世升高不到 1.5 m，大气球还在画面里
  assert.ok(riseDist(TIER_INFO[4], 1.0) < 1.5)
  assert.ok(riseDist(TIER_INFO[1], 0.65) > riseDist(TIER_INFO[4], 0.65), '便宜的一撒手就窜走，传世的稳稳离手')
})
