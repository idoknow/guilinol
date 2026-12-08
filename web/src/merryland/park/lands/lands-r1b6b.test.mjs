// R1b-6b：南太平洋 / 欧洲区 / 曼佗罗三区上片区卡 + 验收机位 23–28 + 月老堤 / 栈桥 / 码头可走（只加断言，不改旧断言）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_SHOTS_LANDS_6B, MLD_SHOTS_PROBE_28, MLD_SHOTS_PROBE_ALL, MLD_SITES } from '../../contract.ts'
import { isWater, walkable } from '../../collision.ts'
import { findForbiddenSignText, validateSignText } from '../atlas/pack.ts'
import { getPathQuery } from '../core/paths.ts'
import { bigRideSounds } from '../life/ride-phase.ts'
import { yuelaoCauseLine } from '../terrain.ts'
import { pathClearance } from './placing.ts'
import { WEST_SPEC } from './west/spec.ts'
import { DREAM_SPEC } from './dream/spec.ts'
import { PIRATE_SPEC } from './pirate/spec.ts'
import { PACIFIC_LAYOUT, PACIFIC_PROP_R, PACIFIC_SPEC } from './pacific/spec.ts'
import { EUROPE_LAYOUT, EUROPE_PROP_R, EUROPE_SPEC } from './europe/spec.ts'
import { MANTUOLUO_LAYOUT, MANTUOLUO_PROP_R, MANTUOLUO_SPEC, PIER_LAND, YUELAO_LANDING } from './mantuoluo/spec.ts'

const SPECS = [PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC]
const LAYOUTS = [
  ['pacific', PACIFIC_LAYOUT, PACIFIC_PROP_R],
  ['europe', EUROPE_LAYOUT, EUROPE_PROP_R],
  ['mantuoluo', MANTUOLUO_LAYOUT, MANTUOLUO_PROP_R],
]
const f1 = v => v.toFixed(1)

test('R1b-6b 招牌：三区只用 C3 原文、key 唯一、无空行', () => {
  for (const spec of SPECS) {
    assert.ok(spec.signs.length >= 4, spec.id)
    assert.doesNotThrow(() => validateSignText(spec.signs))
    assert.deepEqual(findForbiddenSignText(spec.signs), [])
    const keys = spec.signs.map(s => s.key)
    assert.equal(new Set(keys).size, keys.length, `${spec.id} 招牌 key 重复`)
    for (const s of spec.signs) for (const l of s.lines) assert.ok(l.text.trim().length > 0, `${s.key} 空行`)
  }
})

test('R1b-6b 片区卡：id 对位、有设施 / 排队 / 逗留点、≥ 5 声源且 id 与大设施 / 6a 三区不撞', () => {
  assert.deepEqual(SPECS.map(s => s.id), ['pacific', 'europe', 'mantuoluo'])
  const ids = new Set(bigRideSounds().map(s => s.id))
  for (const s of [WEST_SPEC, DREAM_SPEC, PIRATE_SPEC].flatMap(sp => sp.sounds)) ids.add(s.id)
  for (const spec of SPECS) {
    assert.ok(spec.attractions.length >= 2, `${spec.id} 设施过少`)
    assert.ok(spec.attractions.some(a => a.queue.length >= 2), `${spec.id} 无排队折线`)
    assert.ok(spec.crowd.linger.length >= 3, `${spec.id} 逗留点过少`)
    assert.ok(spec.beats.some(b => b.kind === 'photo'), `${spec.id} 无拍照点`)
    assert.ok(spec.sounds.length >= 5, `${spec.id} 声源过少`)
    for (const s of spec.sounds) {
      assert.ok(!ids.has(s.id), `声源 id 重复：${s.id}`)
      ids.add(s.id)
    }
  }
})

test('R1b-6b 排队折线：三区所有折点离园路图 ≤ 4.5 m、不落水', () => {
  const q = getPathQuery()
  let checked = 0
  for (const spec of SPECS) {
    for (const a of spec.attractions) {
      for (const [x, z] of a.queue) {
        const hit = q.nearest(x, z, 20)
        assert.ok(hit && hit.dist <= 4.5, `${a.id} (${f1(x)}, ${f1(z)}) → ${hit ? hit.dist.toFixed(2) : '∞'} m`)
        assert.ok(!isWater(x, z), `${a.id} 排队点落水`)
        checked++
      }
    }
  }
  assert.ok(checked >= 6, `排队折点过少：${checked}`)
})

test('R1b-6b 摆件：三区 ≥ 12 件、不落水、不压园路面；吉祥物巡游线 ≥ 3 点且全可走', () => {
  for (const [id, layout, R] of LAYOUTS) {
    assert.ok(layout.props.length >= 12, `${id} 摆件过少：${layout.props.length}`)
    for (const p of layout.props) {
      const [x, z] = p.at
      assert.ok(!isWater(x, z), `${id} ${p.kind} (${f1(x)}, ${f1(z)}) 落水`)
      assert.ok(pathClearance(x, z) >= R[p.kind] + 0.3 - 1e-6, `${id} ${p.kind} (${f1(x)}, ${f1(z)}) 压园路面`)
    }
    assert.ok(layout.mascotLoop.length >= 3, `${id} 巡游线过短`)
    for (const [x, z] of layout.mascotLoop) assert.ok(walkable(x, z), `${id} 巡游点 (${f1(x)}, ${f1(z)}) 不可走`)
  }
})

test('R1b-6b 验收机位：23–28 追加 6 格、人尺度、落在可走地面；1–22 原样', () => {
  assert.equal(MLD_SHOTS_LANDS_6B.length, 6)
  assert.equal(MLD_SHOTS_PROBE_ALL.length, 22)
  assert.equal(MLD_SHOTS_PROBE_28.length, 29)
  for (let i = 0; i < MLD_SHOTS_PROBE_ALL.length; i++) assert.equal(MLD_SHOTS_PROBE_28[i], MLD_SHOTS_PROBE_ALL[i])
  for (let i = 0; i < MLD_SHOTS_LANDS_6B.length; i++) assert.equal(MLD_SHOTS_PROBE_28[22 + i], MLD_SHOTS_LANDS_6B[i])
  for (const s of MLD_SHOTS_LANDS_6B) {
    assert.ok(walkable(s.x, s.z), `${s.name} (${f1(s.x)}, ${f1(s.z)})`)
    assert.ok(Number.isFinite(s.yaw) && Number.isFinite(s.pitch), s.name)
    assert.ok(s.boom >= 3 && s.boom <= 7, `${s.name} 吊臂 ${s.boom} 非人尺度`)
  }
})

test('R1b-6b 必修 1/2：月老堤主路 + 月老阁栈桥沿线每 1 m 可走（堤加宽，不放宽全局判定）', () => {
  const q = getPathQuery()
  const yl = MLD_SITES.yuelao
  let n = 0
  q.graph.edges.forEach(e => {
    if (e.kind === 'ferry') return
    const id = e.id
    for (let s = 0; s <= e.lengthM; s += 1) {
      const p = q.pointAt(id, s)
      if (Math.hypot(p.x - yl.x, p.z - yl.z) > 40) continue
      assert.ok(walkable(p.x, p.z), `边 ${id}（${e.kind}）s=${s} (${f1(p.x)}, ${f1(p.z)}) 不可走`)
      n++
    }
  })
  assert.ok(n >= 20, `月老阁周边园路采样过少：${n}`)
  // 堤心线（路尾 → 登岛口）每 1 m 也可走；登岛口往里是月老阁实心占地（site-yuelao），不验。
  const line = yuelaoCauseLine()
  assert.ok(line.length >= 3, '月老堤未走折线堤')
  const landingAt = line.findIndex(([x, z]) => Math.hypot(x - YUELAO_LANDING[0], z - YUELAO_LANDING[1]) < 0.5)
  assert.ok(landingAt >= 2, '月老堤折线未经过登岛口')
  for (let i = 1; i <= landingAt; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const L = Math.hypot(bx - ax, bz - az)
    for (let s = 0; s <= L; s += 1) {
      const x = ax + ((bx - ax) * s) / L
      const z = az + ((bz - az) * s) / L
      assert.ok(walkable(x, z), `月老堤 (${f1(x)}, ${f1(z)}) 不可走`)
    }
  }
  assert.ok(walkable(YUELAO_LANDING[0], YUELAO_LANDING[1]), '月老阁登岛口不可走')
})

test('R1b-6b 必修 3：游湖码头渡船航线保留涉水，两端落点（岸端 / 码头栈台）可走', () => {
  const q = getPathQuery()
  const cp = MLD_SITES.cruisePier
  const ferries = q.graph.edges.filter(e => e.kind === 'ferry' && e.points.some(([x, z]) => Math.hypot(x - cp.x, z - cp.z) < 3))
  assert.ok(ferries.length >= 1, '游湖码头渡船边缺失')
  for (const e of ferries) {
    for (const [x, z] of [e.points[0], e.points[e.points.length - 1]]) assert.ok(walkable(x, z), `渡船端点 (${f1(x)}, ${f1(z)}) 不可走`)
  }
  assert.ok(walkable(cp.x, cp.z), '码头栈台中心不可走')
  assert.ok(walkable(PIER_LAND[0], PIER_LAND[1]), '码头登岸栈桥岸端不可走')
})
