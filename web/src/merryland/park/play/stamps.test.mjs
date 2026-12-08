// IDOK-644 R5 集印册（park/play/stamps.ts）：印位数据、盖章判定、localStorage 持久化与会话清零。零 THREE / DOM。
import assert from 'node:assert/strict'
import test from 'node:test'
import { walkable } from '../../collision.ts'
import { MLD_STAMP_STORAGE_KEY } from '../core/types.ts'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { DREAM_SPEC } from '../lands/dream/spec.ts'
import { EUROPE_SPEC } from '../lands/europe/spec.ts'
import { GATE_SPEC } from '../lands/gate/spec.ts'
import { MANTUOLUO_SPEC } from '../lands/mantuoluo/spec.ts'
import { PACIFIC_SPEC } from '../lands/pacific/spec.ts'
import { PIRATE_SPEC } from '../lands/pirate/spec.ts'
import { WEST_SPEC } from '../lands/west/spec.ts'
import {
  STAMP_DWELL_S,
  createStampBook,
  createStampTracker,
  facing,
  parseStamps,
  stampPoints,
  stampProgress,
  stampReady,
} from './stamps.ts'

const SPECS = [GATE_SPEC, CHINA_SPEC, WEST_SPEC, DREAM_SPEC, PIRATE_SPEC, PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC]
const POINTS = stampPoints(SPECS)

/** 内存版 localStorage（可选读写抛错）。 */
function memStorage(init = {}, o = {}) {
  const m = new Map(Object.entries(init))
  return {
    map: m,
    getItem(k) {
      if (o.throwGet) throw new Error('blocked')
      return m.has(k) ? m.get(k) : null
    },
    setItem(k, v) {
      if (o.throwSet) throw new Error('quota')
      m.set(k, String(v))
    },
  }
}

/** 站在印位、视线正对地标的位姿。 */
function lookingAt(pt, back = 0) {
  const [x, z] = pt.spec.at
  const yaw = Math.atan2(-(pt.target[0] - x), -(pt.target[1] - z))
  return { x, z, yaw: yaw + back, heading: yaw + back + Math.PI }
}

test('印位数据：每区 1–3 枚、id 全园唯一、名字 = 本区地标原名、地标中心作朝向目标', () => {
  assert.equal(MLD_STAMP_STORAGE_KEY, 'mld.stamps.v1')
  const ids = new Set()
  for (const land of SPECS) {
    assert.ok(land.stamps.length >= 1 && land.stamps.length <= 3, `${land.id} 印数 ${land.stamps.length}`)
    for (const s of land.stamps) {
      assert.equal(s.land, land.id, s.id)
      assert.ok(!ids.has(s.id), `印 id 重复 ${s.id}`)
      ids.add(s.id)
      const lm = land.landmarks.find(l => l.id === s.landmark)
      assert.ok(lm, `${s.id} 指向不存在的地标 ${s.landmark}`)
      // 红线：印名只用片区卡里的原名 / 地标名，不造新文案。
      assert.equal(s.name, lm.name, `${s.id} 印名不是地标原名`)
      assert.ok(s.radiusM >= 4 && s.radiusM <= 10, `${s.id} 半径 ${s.radiusM}`)
    }
  }
  assert.equal(POINTS.length, ids.size)
  for (const pt of POINTS) {
    const lm = SPECS.find(l => l.id === pt.spec.land).landmarks.find(l => l.id === pt.spec.landmark)
    assert.deepEqual(pt.target, [lm.site.x, lm.site.z])
  }
})

test('印位可站：半径内有可走点（8 向 × 3 圈采样）', () => {
  for (const { spec } of POINTS) {
    const [x, z] = spec.at
    let ok = walkable(x, z)
    for (let r = 1; !ok && r <= spec.radiusM; r += spec.radiusM / 3) {
      for (let k = 0; k < 8 && !ok; k++) ok = walkable(x + Math.sin((k * Math.PI) / 4) * r, z + Math.cos((k * Math.PI) / 4) * r)
    }
    assert.ok(ok, `${spec.id} 半径内无可走点`)
  }
})

test('朝向锥：正对 / 偏 40° 算，偏 60° 与背对不算；贴着地标怎么转都算', () => {
  assert.equal(facing(0, 0, 0, -1, 0, -10), true)
  const a40 = (40 * Math.PI) / 180
  assert.equal(facing(0, 0, Math.sin(a40), -Math.cos(a40), 0, -10), true)
  const a60 = (60 * Math.PI) / 180
  assert.equal(facing(0, 0, Math.sin(a60), -Math.cos(a60), 0, -10), false)
  assert.equal(facing(0, 0, 0, 1, 0, -10), false)
  assert.equal(facing(0, 0, 0, 1, 0, -1), true)
})

test('盖章条件：半径内 + 视线或身体任一面朝地标；出半径不算', () => {
  const pt = POINTS.find(p => p.spec.id === 'china.gate')
  const p = lookingAt(pt)
  assert.equal(stampReady(p, pt), true)
  // 视线背对、身体正对（heading 朝地标）也算
  const yawBack = p.yaw + Math.PI
  assert.equal(stampReady({ ...p, yaw: yawBack, heading: p.yaw + Math.PI }, pt), true)
  // 视线与身体都背对
  assert.equal(stampReady({ ...p, yaw: yawBack, heading: p.yaw }, pt), false)
  // 出半径
  assert.equal(stampReady({ ...p, x: p.x + pt.spec.radiusM + 0.5 }, pt), false)
})

test('parseStamps：只认字符串数组，去重保序，脏数据清空，known 过滤', () => {
  assert.deepEqual(parseStamps(null), [])
  assert.deepEqual(parseStamps('{'), [])
  assert.deepEqual(parseStamps('{"a":1}'), [])
  assert.deepEqual(parseStamps('["a",1,"b","a",null,""]'), ['a', 'b'])
  assert.deepEqual(parseStamps('["a","x","b"]', new Set(['a', 'b'])), ['a', 'b'])
})

test('集印册：写 localStorage 键 mld.stamps.v1，重开读回；不认识的 id 读时不计、写时保留', () => {
  const known = new Set(POINTS.map(p => p.spec.id))
  const st = memStorage({ [MLD_STAMP_STORAGE_KEY]: JSON.stringify(['future.stamp']) })
  const book = createStampBook(st, MLD_STAMP_STORAGE_KEY, known)
  assert.deepEqual(book.list(), [])
  assert.equal(book.collect('gate.mascot'), true)
  assert.equal(book.collect('gate.mascot'), false)
  assert.equal(book.collect('nope'), false)
  assert.deepEqual(JSON.parse(st.map.get(MLD_STAMP_STORAGE_KEY)), ['future.stamp', 'gate.mascot'])
  const again = createStampBook(st, MLD_STAMP_STORAGE_KEY, known)
  assert.equal(again.has('gate.mascot'), true)
  assert.deepEqual(again.list(), ['gate.mascot'])
})

test('集印册：多标签页同开时合并，不互相覆盖', () => {
  const st = memStorage()
  const a = createStampBook(st)
  const b = createStampBook(st)
  a.collect('gate.mascot')
  b.collect('china.gate')
  assert.deepEqual(JSON.parse(st.map.get(MLD_STAMP_STORAGE_KEY)).sort(), ['china.gate', 'gate.mascot'])
  assert.equal(b.has('gate.mascot'), true)
})

test('集印册：存储不可用 / 读写抛错时退回内存，照常计数', () => {
  const none = createStampBook(null)
  assert.equal(none.collect('a'), true)
  assert.equal(none.has('a'), true)
  const blocked = createStampBook(memStorage({}, { throwGet: true, throwSet: true }))
  assert.equal(blocked.collect('a'), true)
  assert.deepEqual(blocked.list(), ['a'])
})

test('追踪器：驻留满 0.4 s 才盖、只盖一次；挡住（乘坐 / 拍照）与 reset 清驻留；进度按区计数', () => {
  const st = memStorage()
  const book = createStampBook(st, MLD_STAMP_STORAGE_KEY, new Set(POINTS.map(p => p.spec.id)))
  const tr = createStampTracker(POINTS, book)
  const pt = POINTS.find(p => p.spec.id === 'gate.mascot')
  const p = lookingAt(pt)
  assert.equal(tr.step(p, STAMP_DWELL_S * 0.6), null)
  // 中途被挡（如进入排队）：驻留归零
  assert.equal(tr.step(p, 0.016, true), null)
  assert.equal(tr.step(p, STAMP_DWELL_S * 0.6), null)
  tr.reset()
  assert.equal(tr.step(p, STAMP_DWELL_S * 0.6), null)
  const got = tr.step(p, STAMP_DWELL_S * 0.6)
  assert.equal(got?.id, 'gate.mascot')
  assert.equal(tr.step(p, 1), null)
  const pr = tr.progress()
  assert.equal(pr.got, 1)
  assert.equal(pr.total, POINTS.length)
  assert.deepEqual(pr.perLand.get('gate'), { got: 1, total: GATE_SPEC.stamps.length })
  assert.deepEqual(stampProgress(POINTS, createStampBook(st)).got, 1)
  // 离园 reset 不动已盖的印
  tr.reset()
  assert.equal(book.has('gate.mascot'), true)
  // 背对地标站着：不盖
  const other = POINTS.find(q => q.spec.id === 'gate.portal')
  assert.equal(tr.step(lookingAt(other, Math.PI), 5), null)
})
