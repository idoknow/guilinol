// IDOK-644 V2 乘坐中操控输入轴（park/mods/steer.ts）单测：键盘 / 摇杆合成、死区、松手回 0。
import assert from 'node:assert/strict'
import test from 'node:test'

const { STEER_DEAD, createSteerInput, deadzone, mergeAxis } = await import('./steer.ts')

test('死区：小量归零，过死区后线性拉回，满推仍是 ±1', () => {
  assert.equal(deadzone(0), 0)
  assert.equal(deadzone(STEER_DEAD * 0.9), 0)
  assert.equal(deadzone(-STEER_DEAD), 0)
  assert.ok(deadzone(0.5) > 0 && deadzone(0.5) < 0.5)
  assert.equal(deadzone(1), 1)
  assert.equal(deadzone(-1), -1)
  assert.equal(deadzone(Number.NaN), 0)
})

test('键盘：WASD 与方向键都认，对按抵消，同向不叠超 1；别的键不认领', () => {
  const s = createSteerInput()
  assert.equal(s.key('KeyF', true), false)
  assert.equal(s.key('ShiftLeft', true), false)
  assert.ok(s.key('KeyW', true))
  assert.deepEqual(s.axis(), { x: 0, y: 1 })
  s.key('KeyD', true)
  s.key('ArrowRight', true)
  assert.deepEqual(s.axis(), { x: 1, y: 1 })
  s.key('KeyA', true)
  assert.deepEqual(s.axis(), { x: 0, y: 1 })
  s.key('KeyS', true)
  assert.deepEqual(s.axis(), { x: 0, y: 0 })
  for (const k of ['KeyW', 'KeyD', 'ArrowRight', 'KeyA', 'KeyS']) s.key(k, false)
  assert.deepEqual(s.axis(), { x: 0, y: 0 })
})

test('摇杆：逐分量死区，和键盘相加后夹到 [-1, 1]；松手 / release 回 0', () => {
  const s = createSteerInput()
  s.stick(0.05, 0.99)
  assert.equal(s.axis().x, 0)
  assert.ok(s.axis().y > 0.95)
  s.stick(-0.7, 0.7)
  const a = s.axis()
  assert.ok(a.x < -0.6 && a.y > 0.6)
  s.key('KeyW', true)
  assert.equal(s.axis().y, 1)
  s.key('KeyD', true)
  assert.ok(s.axis().x > 0 && s.axis().x < 0.5)
  s.stick(0, 0)
  assert.deepEqual(s.axis(), { x: 1, y: 1 })
  s.stick(3, -Infinity)
  assert.equal(s.axis().y, 1)
  s.release()
  assert.deepEqual(s.axis(), { x: 0, y: 0 })
  assert.deepEqual(mergeAxis(new Set(['ArrowLeft', 'ArrowDown']), 0, 0), { x: -1, y: -1 })
})
