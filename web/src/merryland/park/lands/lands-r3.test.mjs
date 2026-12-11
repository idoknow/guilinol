// R3 垂直切片（正门 A / 欢乐中国城）片区卡纯数据单测：零 THREE / DOM。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_SHOTS, MLD_SHOTS_ALL, MLD_SHOTS_R3 } from '../../contract.ts'
import { walkable } from '../../collision.ts'
import { findForbiddenSignText, validateSignText } from '../atlas/pack.ts'
import { getPathQuery } from '../core/paths.ts'
import { dressEdge, edgeLength, solveDressing } from '../dress/solve.ts'
import { BEAT_SAMPLE_M, mainRoadSamples } from './beats.ts'
import { GATE_SPEC } from './gate/spec.ts'
import { CHINA_SPEC, SPIN_SCREAM_ID, SWING_SCREAM_ID, rideCues } from './china/spec.ts'

const SPECS = [GATE_SPEC, CHINA_SPEC]
const LANDS = ['gate', 'china']

test('R3 招牌：只用片区卡原文（禁自造字样）、key 唯一、无空行', () => {
  for (const spec of SPECS) {
    assert.ok(spec.signs.length > 0, spec.id)
    assert.doesNotThrow(() => validateSignText(spec.signs))
    assert.deepEqual(findForbiddenSignText(spec.signs), [])
    const keys = spec.signs.map(s => s.key)
    assert.equal(new Set(keys).size, keys.length, `${spec.id} 招牌 key 重复`)
    for (const s of spec.signs) for (const l of s.lines) assert.ok(l.text.trim().length > 0, `${s.key} 空行`)
  }
})

test('R3 节拍：gate | china 主路每 5 m 采样，离最近节拍 ≤ 30 m', () => {
  assert.equal(BEAT_SAMPLE_M, 5)
  const beats = SPECS.flatMap(s => s.beats)
  const samples = mainRoadSamples(LANDS, 5)
  assert.ok(samples.length > 20, `主路采样过少：${samples.length}`)
  let worst = 0
  let at = [0, 0]
  for (const [x, z] of samples) {
    let best = Infinity
    for (const b of beats) best = Math.min(best, Math.hypot(b.at[0] - x, b.at[1] - z))
    if (best > worst) {
      worst = best
      at = [x, z]
    }
  }
  assert.ok(worst <= 30, `最远 ${worst.toFixed(1)} m @ (${at[0].toFixed(1)}, ${at[1].toFixed(1)})`)
})

test('R3 路边带：gate + china 主路每 100 m ≥ 12 件', () => {
  const q = getPathQuery()
  const items = solveDressing({ query: q })
  const mains = q.graph.edges.filter(e => dressEdge(e) && e.kind === 'main' && LANDS.includes(e.land))
  const len = mains.reduce((s, e) => s + edgeLength(e), 0)
  assert.ok(len > 100, `主路总长 ${len.toFixed(0)} m`)
  const ids = new Set(mains.map(e => e.id))
  const n = items.filter(it => ids.has(it.edge)).length
  const per100 = n / (len / 100)
  assert.ok(per100 >= 12, `主路 ${len.toFixed(0)} m 只有 ${n} 件（${per100.toFixed(1)} / 100 m）`)
})

test('R3 排队折线：所有折点离园路图 ≤ 4 m', () => {
  const q = getPathQuery()
  let checked = 0
  for (const spec of SPECS) {
    for (const a of spec.attractions) {
      for (const [x, z] of a.queue) {
        const hit = q.nearest(x, z, 20)
        assert.ok(hit && hit.dist <= 4, `${a.id} (${x.toFixed(1)}, ${z.toFixed(1)}) → ${hit ? hit.dist.toFixed(2) : '∞'} m`)
        checked++
      }
    }
  }
  assert.ok(checked > 0)
})

test('R3 验收机位：1–5 原样、6–9 追加且落在可走地面', () => {
  assert.equal(MLD_SHOTS_R3.length, 4)
  assert.equal(MLD_SHOTS_ALL.length, 9)
  for (let i = 0; i < MLD_SHOTS.length; i++) assert.equal(MLD_SHOTS_ALL[i], MLD_SHOTS[i])
  for (const s of MLD_SHOTS_R3) {
    assert.ok(walkable(s.x, s.z), `${s.name} (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`)
    assert.ok(Number.isFinite(s.yaw) && Number.isFinite(s.pitch) && s.boom >= 3, s.name)
  }
})

test('R3 设施尖叫与秋千 / 极限旋转同周期触发，声源在片区卡里', () => {
  const ids = new Set(CHINA_SPEC.sounds.map(s => s.id))
  assert.ok(ids.has(SWING_SCREAM_ID) && ids.has(SPIN_SCREAM_ID))
  const seen = new Map()
  const out = []
  for (let t = 0; t < 240; t += 0.05) {
    for (const id of rideCues(t, t + 0.05, out)) seen.set(id, (seen.get(id) ?? 0) + 1)
  }
  assert.ok((seen.get(SWING_SCREAM_ID) ?? 0) > 0, '秋千 240 s 内无尖叫')
  assert.ok((seen.get(SPIN_SCREAM_ID) ?? 0) > 0, '极限旋转 240 s 内无尖叫')
  assert.deepEqual(rideCues(5, 5, []), [])
})
