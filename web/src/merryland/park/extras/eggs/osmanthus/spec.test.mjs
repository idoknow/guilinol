// 进门桂花纯逻辑单测（node --experimental-strip-types --test web/src/merryland/park/extras/eggs/osmanthus/spec.test.mjs）
import assert from 'node:assert/strict'
import test from 'node:test'
import { LUCKY_TREES } from '../../../flora/ambient-life.ts'
import {
  CARPET,
  GUST,
  OSM_BURST_LIFE,
  OSM_GATE_IDS,
  OSM_RAIN,
  OSM_SHAKE_R,
  carpetBump,
  carpetStep,
  gustAt,
  gustEnvelope,
  gustOf,
  isGateTree,
  isOsmEvent,
  nearestTree,
  paletteOf,
  pickSlot,
  rainLevel,
  rainShake,
  treeScale,
} from './spec.ts'

test('三棵门区古树都在奇遇树表里，且彼此离得开（摇树范围不重叠）', () => {
  const gate = OSM_GATE_IDS.map(id => LUCKY_TREES.find(t => t.id === id))
  gate.forEach((t, i) => assert.ok(t, `缺 ${OSM_GATE_IDS[i]}`))
  for (let i = 0; i < gate.length; i++) {
    for (let j = i + 1; j < gate.length; j++) {
      const d = Math.hypot(gate[i].x - gate[j].x, gate[i].z - gate[j].z)
      assert.ok(d > OSM_SHAKE_R * (treeScale(gate[i].id) + treeScale(gate[j].id)), `${gate[i].id}–${gate[j].id} 只隔 ${d.toFixed(1)} m`)
    }
  }
})

test('nearestTree：门区古树范围更大，远了摇不到，取最近的', () => {
  const t = LUCKY_TREES.find(v => v.id === 'gate-outer-east')
  const r = OSM_SHAKE_R * treeScale(t.id)
  assert.equal(nearestTree(t.x + r - 0.1, t.z)?.tree.id, t.id)
  assert.equal(nearestTree(t.x + r + 0.3, t.z), null)
  const other = LUCKY_TREES.find(v => !isGateTree(v.id))
  assert.equal(nearestTree(other.x + 4.4, other.z)?.tree.id, other.id)
  assert.equal(nearestTree(other.x + 4.7, other.z), null)
})

test('paletteOf：樱 / 茶 / 柳各有颜色，其余金桂', () => {
  assert.equal(paletteOf('gate-inner'), 0)
  assert.equal(paletteOf('dream-blossom'), 1)
  assert.equal(paletteOf('mantuoluo-camellia'), 2)
  assert.equal(paletteOf('linghu-shore'), 3)
  assert.equal(paletteOf('nope'), 0)
})

test('阵风按墙钟确定：同一秒人人算出同一阵风；大约七成窗口有风', () => {
  let n = 0
  for (let i = 0; i < 2000; i++) {
    const a = gustOf(i)
    const b = gustOf(i)
    assert.deepEqual(a, b)
    if (!a) continue
    n++
    assert.ok(a.t0 >= i * GUST.period && a.t0 + a.dur <= (i + 1) * GUST.period, `窗口 ${i} 风吹出窗口`)
    assert.ok(a.power >= 0.55 && a.power <= 1)
    assert.ok(a.tree >= -1 && a.tree < OSM_GATE_IDS.length)
  }
  assert.ok(n > 2000 * (GUST.chance - 0.06) && n < 2000 * (GUST.chance + 0.06), `有风窗口 ${n}`)
  const sec = 1_765_000_000.25
  assert.deepEqual(gustAt(sec), gustAt(sec))
})

test('gustAt 在风起后仍能取到这阵风（花瓣还在飘）；包络起落平滑、两端为 0', () => {
  let g = null
  for (let i = 100; !g; i++) g = gustOf(i)
  assert.equal(gustAt(g.t0 + 0.01)?.idx, g.idx)
  assert.equal(gustEnvelope(g, g.t0), 0)
  assert.equal(gustEnvelope(g, g.t0 + g.dur), 0)
  const peak = gustEnvelope(g, g.t0 + g.dur * 0.4)
  assert.ok(Math.abs(peak - g.power) < 1e-9, `峰值 ${peak} ≠ ${g.power}`)
  let prev = 0
  for (let k = 0.01; k <= 0.3; k += 0.01) {
    const e = gustEnvelope(g, g.t0 + g.dur * k)
    assert.ok(e >= prev - 1e-12)
    prev = e
  }
  assert.equal(gustEnvelope(null, 1), 0)
})

test('花毯：人在门区才积，一分钟 +perMin，摇一次 +shake，封顶 1', () => {
  assert.equal(carpetStep(CARPET.base, 60, false), CARPET.base)
  assert.ok(Math.abs(carpetStep(CARPET.base, 60, true) - (CARPET.base + CARPET.perMin)) < 1e-9)
  assert.equal(carpetStep(0.99, 600, true), CARPET.max)
  assert.equal(carpetStep(0.5, Number.NaN, true), 0.5)
  assert.ok(Math.abs(carpetBump(0.5, CARPET.shake) - 0.62) < 1e-9)
  assert.equal(carpetBump(0.95, 0.2), CARPET.max)
})

test('爆发槽：空槽 / 播完的先用，满了顶最老；十几个人连摇槽数不涨', () => {
  const starts = new Float64Array(8).fill(-1e9)
  const used = []
  let now = 100
  for (let i = 0; i < 8; i++) {
    const s = pickSlot(starts, now)
    starts[s] = now
    used.push(s)
    now += 0.1
  }
  assert.equal(new Set(used).size, 8)
  // 15 人同时摇：每次都顶最老的那个
  for (let i = 0; i < 15; i++) {
    const s = pickSlot(starts, now)
    let oldest = 0
    for (let j = 1; j < 8; j++) if (starts[j] < starts[oldest]) oldest = j
    assert.equal(s, oldest)
    starts[s] = now
    now += 0.05
  }
  // 都播完了：从 0 号开始重新用
  assert.equal(pickSlot(starts, now + OSM_BURST_LIFE + 1), 0)
})

test('isOsmEvent：只认结构完整的摇树事件', () => {
  const ok = { kind: 'shake', tree: 'gate-inner', by: 'u1', at: 1_765_000_000_000, seed: 42 }
  assert.ok(isOsmEvent(ok))
  assert.ok(!isOsmEvent(null))
  assert.ok(!isOsmEvent({ ...ok, kind: 'boom' }))
  assert.ok(!isOsmEvent({ ...ok, tree: 'nope' }))
  assert.ok(!isOsmEvent({ ...ok, by: '' }))
  assert.ok(!isOsmEvent({ ...ok, at: Number.NaN }))
  assert.ok(!isOsmEvent({ ...ok, seed: 'x' }))
})

test('摇后花雨：平时只落一小成，摇后涨满、保持、退回；连摇只延长不重起', () => {
  assert.ok(OSM_RAIN.idle <= 0.25, '平时要轻')
  const none = rainLevel(10, -1e9, -1e9)
  assert.equal(none, 0)
  let [T, E] = rainShake(-1e9, -1e9, 100)
  assert.equal(T, 100)
  assert.equal(rainLevel(99.9, T, E), 0)
  assert.ok(rainLevel(100 + OSM_RAIN.rise / 2, T, E) > 0.4)
  assert.equal(rainLevel(100 + OSM_RAIN.rise + 1, T, E), 1)
  assert.equal(rainLevel(E - 0.01, T, E), 1)
  const mid = rainLevel(E + OSM_RAIN.fall / 2, T, E)
  assert.ok(mid > 0.3 && mid < 0.7)
  assert.equal(rainLevel(E + OSM_RAIN.fall + 0.01, T, E), 0)
  // 退雨途中再摇：起雨时刻不动（已出发的花瓣不闪），满雨延长到 now + hold
  const now = E + 1
  const [T2, E2] = rainShake(T, E, now)
  assert.equal(T2, T)
  assert.equal(E2, now + OSM_RAIN.hold)
  for (let t = T; t < now; t += 0.25) assert.ok(rainLevel(t, T2, E2) >= rainLevel(t, T, E), '延长后过去时刻的雨量只增不减')
  // 雨停后再摇：重新起雨
  const later = E2 + OSM_RAIN.fall + 5
  assert.deepEqual(rainShake(T2, E2, later), [later, later + OSM_RAIN.rise + OSM_RAIN.hold])
})
