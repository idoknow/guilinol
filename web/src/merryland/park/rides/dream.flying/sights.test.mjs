// 高空飞翔认景（sights.ts）纯逻辑：候选都在园区登记、停留够久才算认出、只算一次、名牌标最靠中央、背后不算、reset 清零。
import assert from 'node:assert/strict'
import test from 'node:test'
import {MLD_SITES} from '../../../contract.ts'
import {FLY_SIGHTS, SIGHT_CONE_X, SIGHT_CONE_Y, SIGHT_DWELL_S, createSightSpotter} from './sights.ts'

test('认景候选：全在 MLD_SITES 登记、名字不重、名牌高度合理', () => {
  const names = new Set()
  for (const s of FLY_SIGHTS) {
    assert.ok(MLD_SITES[s.key], `${s.key} 不在 MLD_SITES`)
    assert.ok(s.name.length >= 2 && s.name.length <= 6, `${s.name} 名牌字数`)
    assert.ok(!names.has(s.name), `${s.name} 重名`)
    names.add(s.name)
    assert.ok(s.h > 0 && s.h <= 40, `${s.name} 名牌高 ${s.h}`)
  }
  assert.ok(FLY_SIGHTS.length >= 8, '至少 8 处可认')
})

/** 投影桩：pos[i] = { x, y, front } 或 null（看不见）。 */
const stub = pos => (i, out) => {
  const p = pos[i]
  out.x = p ? p.x : 9
  out.y = p ? p.y : 9
  out.front = !!p && p.front !== false
}

test('停留够久才认出、只算一次；名牌标最靠画面中央的那处', () => {
  const sp = createSightSpotter()
  const pos = []
  pos[0] = {x: 0.2, y: 0.1}
  pos[3] = {x: -0.05, y: -0.5}
  const dt = 0.1
  let r = sp.step(dt, true, stub(pos))
  assert.equal(r.show, -1, '刚进框不算')
  assert.equal(sp.found, 0)
  for (let k = 0; k < Math.ceil(SIGHT_DWELL_S / dt); k++) r = sp.step(dt, true, stub(pos))
  assert.equal(sp.found, 2)
  assert.equal(r.show, 3, '名牌给更靠中央的')
  r = sp.step(dt, true, stub(pos))
  assert.equal(r.fresh, false, '已认出的不再算新')
  assert.equal(sp.found, 2)
})

test('框外 / 背后 / 未激活都不算，出框重计停留', () => {
  const sp = createSightSpotter()
  const dt = 0.1
  const n = Math.ceil(SIGHT_DWELL_S / dt) + 1
  for (let k = 0; k < n; k++) sp.step(dt, true, stub([{x: SIGHT_CONE_X + 0.01, y: 0}]))
  for (let k = 0; k < n; k++) sp.step(dt, true, stub([{x: 0, y: SIGHT_CONE_Y + 0.01}]))
  for (let k = 0; k < n; k++) sp.step(dt, true, stub([{x: 0, y: 0, front: false}]))
  for (let k = 0; k < n; k++) sp.step(dt, false, stub([{x: 0, y: 0}]))
  assert.equal(sp.found, 0)
  // 停一半出框、再停一半：不累计
  const half = Math.floor(SIGHT_DWELL_S / dt / 2)
  for (let k = 0; k < half; k++) sp.step(dt, true, stub([{x: 0, y: 0}]))
  sp.step(dt, true, stub([]))
  for (let k = 0; k < half; k++) sp.step(dt, true, stub([{x: 0, y: 0}]))
  assert.equal(sp.found, 0)
})

test('reset 清零，可再认一趟', () => {
  const sp = createSightSpotter()
  for (let k = 0; k < 10; k++) sp.step(0.1, true, stub([{x: 0, y: 0}]))
  assert.equal(sp.found, 1)
  sp.reset()
  assert.equal(sp.found, 0)
  let fresh = false
  for (let k = 0; k < 10; k++) fresh = sp.step(0.1, true, stub([{x: 0, y: 0}])).fresh || fresh
  assert.ok(fresh)
  assert.equal(sp.found, 1)
  assert.equal(sp.total, FLY_SIGHTS.length)
})
