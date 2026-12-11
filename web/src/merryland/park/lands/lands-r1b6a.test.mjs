// R1b-6a：西部 / 梦幻 / 海盗三区上片区卡 + 正门→中国城步行带 + 验收机位 17–22（只加断言，不改旧断言）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_SHOTS_LANDS, MLD_SHOTS_PROBE, MLD_SHOTS_PROBE_ALL } from '../../contract.ts'
import { isWater, walkable } from '../../collision.ts'
import { findForbiddenSignText, validateSignText } from '../atlas/pack.ts'
import { getPathQuery } from '../core/paths.ts'
import { bigRideSounds } from '../life/ride-phase.ts'
import { pathClearance } from './placing.ts'
import { PROMENADE_LAYOUT, PROMENADE_PROP_R } from './gate/promenade.ts'
import { WEST_LAYOUT, WEST_SPEC } from './west/spec.ts'
import { DREAM_LAYOUT, DREAM_SPEC, SCREAM_SWING_SCREAM_ID, dreamRideCues } from './dream/spec.ts'
import { PIRATE_LAYOUT, PIRATE_SPEC } from './pirate/spec.ts'

const SPECS = [WEST_SPEC, DREAM_SPEC, PIRATE_SPEC]

test('R1b-6a 招牌：三区只用 C3 原文、key 唯一、无空行', () => {
  for (const spec of SPECS) {
    assert.ok(spec.signs.length > 0, spec.id)
    assert.doesNotThrow(() => validateSignText(spec.signs))
    assert.deepEqual(findForbiddenSignText(spec.signs), [])
    const keys = spec.signs.map(s => s.key)
    assert.equal(new Set(keys).size, keys.length, `${spec.id} 招牌 key 重复`)
    for (const s of spec.signs) for (const l of s.lines) assert.ok(l.text.trim().length > 0, `${s.key} 空行`)
  }
})

test('R1b-6a 片区卡：id 对位、有设施 / 排队 / 逗留 / 拍照点、声源 id 全园唯一', () => {
  assert.deepEqual(SPECS.map(s => s.id), ['west', 'dream', 'pirate'])
  const ids = new Set(bigRideSounds().map(s => s.id))
  for (const spec of SPECS) {
    assert.ok(spec.attractions.length >= 2, `${spec.id} 设施过少`)
    assert.ok(spec.attractions.some(a => a.queue.length >= 2), `${spec.id} 无排队折线`)
    assert.ok(spec.sounds.length >= 5, `${spec.id} 声源过少`)
    for (const s of spec.sounds) {
      assert.ok(!ids.has(s.id), `声源 id 重复：${s.id}`)
      ids.add(s.id)
    }
  }
})

test('R1b-6a 排队折线：三区所有折点离园路图 ≤ 4.5 m（三道栏外道中线 ≈ 3.9 m）', () => {
  const q = getPathQuery()
  let checked = 0
  for (const spec of SPECS) {
    for (const a of spec.attractions) {
      for (const [x, z] of a.queue) {
        const hit = q.nearest(x, z, 20)
        assert.ok(hit && hit.dist <= 4.5, `${a.id} (${x.toFixed(1)}, ${z.toFixed(1)}) → ${hit ? hit.dist.toFixed(2) : '∞'} m`)
        assert.ok(!isWater(x, z), `${a.id} 排队点落水`)
        checked++
      }
    }
  }
  assert.ok(checked >= 6, `排队折点过少：${checked}`)
})

test('R1b-6a 摆件：三区道具不落水；吉祥物巡游线 ≥ 3 点且全可走', () => {
  for (const [id, layout] of [['west', WEST_LAYOUT], ['dream', DREAM_LAYOUT], ['pirate', PIRATE_LAYOUT]]) {
    assert.ok(layout.props.length >= 12, `${id} 摆件过少：${layout.props.length}`)
    for (const p of layout.props) assert.ok(!isWater(p.at[0], p.at[1]), `${id} ${p.kind} (${p.at[0].toFixed(1)}, ${p.at[1].toFixed(1)}) 落水`)
    assert.ok(layout.mascotLoop.length >= 3, `${id} 巡游线过短`)
    for (const [x, z] of layout.mascotLoop) assert.ok(walkable(x, z), `${id} 巡游点 (${x.toFixed(1)}, ${z.toFixed(1)}) 不可走`)
  }
})

test('R1b-6a 验收机位：17–22 追加 6 格、人尺度、落在可走地面；1–16 原样', () => {
  assert.equal(MLD_SHOTS_LANDS.length, 6)
  assert.equal(MLD_SHOTS_PROBE_ALL.length, 22)
  for (let i = 0; i < MLD_SHOTS_PROBE.length; i++) assert.equal(MLD_SHOTS_PROBE_ALL[i], MLD_SHOTS_PROBE[i])
  for (const s of MLD_SHOTS_LANDS) {
    assert.ok(walkable(s.x, s.z), `${s.name} (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`)
    assert.ok(Number.isFinite(s.yaw) && Number.isFinite(s.pitch), s.name)
    assert.ok(s.boom >= 3 && s.boom <= 7, `${s.name} 吊臂 ${s.boom} 非人尺度`)
  }
})

test('R1b-6a 惊声尖叫：尖叫与摆锤同周期触发，声源在梦幻片区卡里', () => {
  assert.ok(DREAM_SPEC.sounds.some(s => s.id === SCREAM_SWING_SCREAM_ID))
  let n = 0
  const out = []
  for (let t = 0; t < 240; t += 0.05) n += dreamRideCues(t, t + 0.05, out).length
  assert.ok(n > 0, '惊声尖叫 240 s 内无尖叫')
  assert.deepEqual(dreamRideCues(5, 5, []), [])
})

test('R1b-6a 正门→中国城步行带：道具离亭子 ≥ 7.6 m、不压园路面', () => {
  const PAVILION = [104.4, 234.2]
  assert.ok(PROMENADE_LAYOUT.props.length >= 12, `步行带道具过少：${PROMENADE_LAYOUT.props.length}`)
  for (const p of PROMENADE_LAYOUT.props) {
    const r = PROMENADE_PROP_R[p.kind]
    const [x, z] = p.at
    assert.ok(Math.hypot(x - PAVILION[0], z - PAVILION[1]) >= 7.6 + r - 1e-6, `${p.kind} (${x.toFixed(1)}, ${z.toFixed(1)}) 压亭子`)
    assert.ok(pathClearance(x, z) >= r + 0.3, `${p.kind} (${x.toFixed(1)}, ${z.toFixed(1)}) 压园路面`)
    assert.ok(!isWater(x, z), `${p.kind} 落水`)
  }
})
