// IDOK-644 V1 乘坐第一视角 FOV：横屏不动，竖屏 / 窄屏放宽水平视角（近处马头 / 立柱 / 护杆别占半屏），有上限。
import assert from 'node:assert/strict'
import test from 'node:test'
import { firstPersonFov } from './ride-camera.ts'

const hfov = (v, a) => (2 * Math.atan(Math.tan((v * Math.PI) / 360) * a) * 180) / Math.PI

test('第一视角 FOV：横屏保持原值；方屏放到水平 ≥ 74°；竖屏放宽但不超过 96°', () => {
  assert.equal(firstPersonFov(62, 16 / 9), 62)
  assert.equal(firstPersonFov(62, 1200 / 704), 62)
  assert.ok(Math.abs(hfov(firstPersonFov(62, 1), 1) - 74) < 1e-6)
  const v = firstPersonFov(62, 390 / 844)
  assert.ok(v > 62 && v <= 96, `竖屏 ${v}`)
  assert.ok(hfov(v, 390 / 844) > hfov(62, 390 / 844) * 1.5, '竖屏水平视角没放宽')
  assert.equal(firstPersonFov(62, 0), 62)
})
