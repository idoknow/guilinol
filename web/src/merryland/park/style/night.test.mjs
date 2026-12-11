// IDOK-644 R4 C 组 · 夜灯（park/style/night.ts）：LandSpec.lights → 光晕点表。零 THREE / DOM。
import assert from 'node:assert/strict'
import test from 'node:test'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { DREAM_SPEC } from '../lands/dream/spec.ts'
import { EUROPE_SPEC } from '../lands/europe/spec.ts'
import { GATE_SPEC } from '../lands/gate/spec.ts'
import { MANTUOLUO_SPEC } from '../lands/mantuoluo/spec.ts'
import { PACIFIC_SPEC } from '../lands/pacific/spec.ts'
import { PIRATE_SPEC } from '../lands/pirate/spec.ts'
import { WEST_SPEC } from '../lands/west/spec.ts'
import { CHASE_RING, NIGHT_GLOW_CAP, chaseRing, glowSize, nightGlows, samplePolyline } from './night.ts'

const SPECS = [GATE_SPEC, CHINA_SPEC, WEST_SPEC, DREAM_SPEC, PIRATE_SPEC, PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC]
const ALL = SPECS.flatMap(s => s.lights)
const flat = () => 0
const L = (o) => ({ kind: 'lantern', at: [0, 0], y: 3, color: 0xff6a3a, sizeM: 1.2, ...o })

test('八区夜灯声明共 123 条，全部有坐标、颜色和尺寸', () => {
  // 119 = C 组接线时的总数；R4-B1（0decb257）梦幻区补命名节拍新增 3 根糖果柱灯，片区卡按道具派生 3 条 neon；
  // V2-E 地形：水世界支路改从梦幻高地东缘台阶下到前坪，入口环多落 1 根糖果柱灯（≈ (270.1, −49.0)）→ 1 条 neon
  assert.equal(ALL.length, 123)
  for (const l of ALL) {
    assert.ok(Number.isFinite(l.at[0]) && Number.isFinite(l.at[1]), `${l.kind} at`)
    assert.ok(Number.isFinite(l.y) && l.y >= 0, `${l.kind} y`)
    assert.ok(Number.isInteger(l.color) && l.color >= 0 && l.color <= 0xffffff, `${l.kind} color`)
    assert.ok(l.sizeM > 0, `${l.kind} sizeM`)
  }
})

test('全园两档都在上限内，一盏不丢，每条声明至少出 1 点', () => {
  for (const tier of ['desktop', 'mobile']) {
    const { glows, dropped } = nightGlows(ALL, flat, { tier })
    assert.equal(dropped, 0, tier)
    assert.ok(glows.length >= ALL.length, `${tier} ${glows.length}`)
    assert.ok(glows.length <= NIGHT_GLOW_CAP[tier], `${tier} ${glows.length}`)
    for (const g of glows) {
      assert.ok([g.x, g.y, g.z, g.size, g.phase].every(Number.isFinite))
      assert.ok(g.size > 0 && g.size <= 3.2)
      assert.ok(g.phase >= 0 && g.phase < 1)
    }
  }
  const d = nightGlows(ALL, flat, { tier: 'desktop' }).glows.length
  const m = nightGlows(ALL, flat, { tier: 'mobile' }).glows.length
  assert.ok(m <= d, `移动档点数不多于桌面档：${m} / ${d}`)
})

test('世界 y = at 处地面高 + 声明高；整条折线共用 at 处基准', () => {
  const ground = (x, z) => x * 0.1 + z * 0.01
  const { glows } = nightGlows(
    [L({ at: [10, 20], y: 3.8 }), { kind: 'neon', at: [50, 0], y: 11, color: 0xffd08a, sizeM: 0.3, line: [[40, 0], [60, 0]] }],
    ground,
  )
  assert.equal(glows[0].y, 10 * 0.1 + 20 * 0.01 + 3.8)
  const neon = glows.slice(1)
  assert.ok(neon.length > 1)
  for (const g of neon) assert.equal(g.y, 5 + 11)
})

test('各类单点：一盏一点，直径按 kind 收口', () => {
  assert.equal(glowSize('lantern', 1.4), 1.4)
  assert.equal(glowSize('torch', 5), 2)
  assert.equal(glowSize('gas-lamp', 0.1), 0.4)
  assert.equal(glowSize('window', 2.4), 1.44)
  assert.equal(glowSize('flood', 8), 2.8)
  assert.equal(glowSize('flood', 1), 1)
  assert.equal(glowSize('pool', 5), 2.5)
  assert.equal(glowSize('neon', 0.3), 0.9)
  assert.equal(glowSize('lantern-string', 0.4), 0.6)
  assert.equal(glowSize('chase', 9), 0.45)
  for (const kind of ['lantern', 'torch', 'gas-lamp', 'window', 'flood', 'pool']) {
    const { glows } = nightGlows([L({ kind, sizeM: 2 })], flat)
    assert.equal(glows.length, 1, kind)
  }
  // 无折线的霓虹 / 串灯退化成 1 点
  assert.equal(nightGlows([L({ kind: 'neon', sizeM: 0.3 })], flat).glows.length, 1)
  assert.equal(nightGlows([L({ kind: 'lantern-string', sizeM: 0.4 })], flat).glows.length, 1)
})

test('折线取点：等距、含两端、跨折点连续、重复顶点不出重复点', () => {
  const pts = samplePolyline([[0, 0], [10, 0]], 2)
  assert.deepEqual(pts.map(p => p[0]), [0, 2, 4, 6, 8, 10])
  const bend = samplePolyline([[0, 0], [3, 0], [3, 3]], 2)
  assert.deepEqual(bend, [[0, 0], [2, 0], [3, 1], [3, 3]])
  const dup = samplePolyline([[0, 0], [0, 0], [4, 0], [4, 0]], 2)
  assert.deepEqual(dup, [[0, 0], [2, 0], [4, 0]])
  // 末端离上一点不到 0.35 个点距：不补端点（避免两点挤在一起）
  assert.deepEqual(samplePolyline([[0, 0], [4.5, 0]], 2), [[0, 0], [2, 0], [4, 0]])
  assert.deepEqual(samplePolyline([[1, 1]], 2), [[1, 1]])
})

test('串灯 / 霓虹 / 跑马灯折线：按点距取点，移动档点距 × 1.6', () => {
  const line = [[0, 0], [24, 0]]
  const n = (kind, tier) => nightGlows([L({ kind, sizeM: 0.4, line })], flat, { tier }).glows.length
  assert.equal(n('lantern-string', 'desktop'), 13)
  assert.equal(n('neon', 'desktop'), 21)
  assert.equal(n('chase', 'desktop'), 25)
  assert.ok(n('lantern-string', 'mobile') < 13)
  assert.ok(n('neon', 'mobile') < 21)
})

test('无折线跑马灯：绕 at 一圈，半径 sizeM / 2，点数 6–32，相位依次递增', () => {
  const ring = chaseRing([100, 50], 9.2)
  assert.equal(ring.length, Math.round((2 * Math.PI * 4.6) / CHASE_RING.spacingM))
  for (const [x, z] of ring) assert.ok(Math.abs(Math.hypot(x - 100, z - 50) - 4.6) < 1e-9)
  assert.equal(chaseRing([0, 0], 0.2).length, CHASE_RING.min)
  assert.equal(chaseRing([0, 0], 200).length, CHASE_RING.max)
  const { glows } = nightGlows([L({ kind: 'chase', sizeM: 9.2 })], flat)
  for (let i = 1; i < glows.length; i++) assert.ok(glows[i].phase > glows[i - 1].phase)
})

test('超上限：先抽稀折线点，单点灯一盏不丢；单点就超时截尾并记 dropped', () => {
  const singles = Array.from({ length: 10 }, (_, i) => L({ at: [i * 5, 0] }))
  const string = L({ kind: 'lantern-string', sizeM: 0.4, line: [[0, 10], [200, 10]] })
  const { glows, dropped } = nightGlows([...singles, string], flat, { cap: 40 })
  assert.equal(dropped, 0)
  assert.ok(glows.length <= 40)
  assert.equal(glows.filter(g => g.size === 1.2).length, 10)
  assert.ok(glows.filter(g => g.size === 0.6).length >= 1)
  const over = nightGlows(singles, flat, { cap: 4 })
  assert.equal(over.glows.length, 4)
  assert.equal(over.dropped, 6)
})

test('同一输入两次结果逐点一致（相位按位置散列，不用随机数）', () => {
  assert.deepEqual(nightGlows(ALL, flat), nightGlows(ALL, flat))
})
