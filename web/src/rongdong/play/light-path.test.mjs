// 七彩溶洞纯逻辑：光路解法、存档清洗、洞口判定（npm run test:unit）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {caveField} from '../cave/field.ts'
import {MIRROR_STEPS, MIRRORS, TARGETS} from '../cave/layout.ts'
import {rongdongDoorDistance, RONGDONG_DOOR, RONGDONG_DOOR_Y} from '../site.ts'
import {mirrorNormal, reflect, traceBeam} from './light-path.ts'
import {readSave, SAVE_KEY} from './puzzle.ts'

/** 三盏灯芯各自的一组解（镜石档位 m1–m4）；改了洞形或摆位这里会先红 */
const SOLUTIONS = {
  't-red': [2, 2, 2, 4],
  't-green': [6, 0, 5, 4],
  't-violet': [0, 0, 2, 1],
}

test('反射：镜面法线是单位向量，入射角等于反射角', () => {
  for (let s = 0; s < MIRROR_STEPS; s++) {
    const n = mirrorNormal(s)
    assert.ok(Math.abs(Math.hypot(n[0], n[1]) - 1) < 1e-9)
  }
  const r = reflect([0, 1], [0, -1])
  assert.ok(Math.abs(r[0]) < 1e-5 && Math.abs(r[1] + 1) < 1e-5)
  const d = [Math.SQRT1_2, Math.SQRT1_2]
  const r2 = reflect(d, [-1, 0])
  assert.ok(Math.abs(r2[0] + Math.SQRT1_2) < 1e-5 && Math.abs(r2[1] - Math.SQRT1_2) < 1e-5)
})

test('开局档位不点亮任何灯芯', () => {
  const t = traceBeam(
    MIRRORS.map(m => m.start),
    caveField,
  )
  assert.equal(t.hit, null)
  assert.ok(t.segs.length >= 1)
})

test('三盏灯芯各有解，到达时是自己的颜色', () => {
  for (const target of TARGETS) {
    const steps = SOLUTIONS[target.id]
    assert.ok(steps, `灯芯 ${target.id} 缺解`)
    const t = traceBeam(steps, caveField)
    assert.equal(t.end, 'target', `${target.id} 光束止于 ${t.end}`)
    assert.equal(t.hit?.target, target.id)
    assert.equal(t.hit?.color, target.color)
    assert.ok(t.via.length >= 1, `${target.id} 至少要转一面镜石`)
  }
})

test('存档清洗：坏数据丢掉、未知 id 剔除、越界档位回到开局', () => {
  const store = raw => ({getItem: k => (k === SAVE_KEY ? raw : null)})
  assert.equal(readSave(null), null)
  assert.equal(readSave(store('{oops')), null)
  assert.equal(readSave(store(JSON.stringify({v: 2, lit: []}))), null)
  const s = readSave(
    store(JSON.stringify({v: 1, lit: ['t-red', 'nope'], found: ['zzz'], steps: [3, 99, -1, 1.5], done: true})),
  )
  assert.deepEqual(s.lit, ['t-red'])
  assert.deepEqual(s.found, [])
  assert.deepEqual(s.steps, [3, MIRRORS[1].start, MIRRORS[2].start, MIRRORS[3].start])
  assert.equal(s.done, true)
})

test('洞口判定：门口圈内才算，脚下高差太大不算', () => {
  assert.equal(rongdongDoorDistance(RONGDONG_DOOR.x, RONGDONG_DOOR.z, RONGDONG_DOOR_Y), 0)
  assert.ok(rongdongDoorDistance(RONGDONG_DOOR.x + 2, RONGDONG_DOOR.z, RONGDONG_DOOR_Y) > 0)
  assert.equal(rongdongDoorDistance(RONGDONG_DOOR.x + 6, RONGDONG_DOOR.z, RONGDONG_DOOR_Y), null)
  assert.equal(rongdongDoorDistance(RONGDONG_DOOR.x, RONGDONG_DOOR.z, RONGDONG_DOOR_Y + 8), null)
})
