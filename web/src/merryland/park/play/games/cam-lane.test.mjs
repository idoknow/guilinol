import assert from 'node:assert/strict'
import test from 'node:test'
import { CAM_LANE, asideSpot, camLine, laneSide } from './cam-lane.ts'

// 玩家在原点，yaw = 0：镜头在 +z 方向 5 m（吊臂 = 视线反向），看向 −z
const rig = { x: 0, z: 0, yaw: 0, pitch: 0, cameraDistance: () => 5 }

test('镜头位置：玩家 + (sin yaw, cos yaw) · 臂长 · cos pitch；假玩家 / 臂长收进头部返回 null', () => {
  const l = camLine(rig)
  assert.ok(Math.abs(l.cx) < 1e-9 && Math.abs(l.cz - 5) < 1e-9)
  const p = camLine({ ...rig, yaw: Math.PI / 2, pitch: 0.5 })
  assert.ok(Math.abs(p.cx - 5 * Math.cos(0.5)) < 1e-9 && Math.abs(p.cz) < 1e-9)
  assert.equal(camLine({ x: 0, z: 0 }), null)
  assert.equal(camLine({ ...rig, cameraDistance: () => 0.6 }), null)
})

test('走廊：镜头与玩家之间、横向 < 半宽才算；玩家身前 0.5 m 内和镜头后方远处不算', () => {
  const l = camLine(rig)
  assert.notEqual(laneSide(l, 0.7, 2.5), null)
  assert.notEqual(laneSide(l, -1.2, 4.8), null)
  assert.notEqual(laneSide(l, 0.2, 5.3), null)
  assert.equal(laneSide(l, CAM_LANE.w + 0.1, 2.5), null)
  assert.equal(laneSide(l, 0.3, 0.3), null)
  assert.equal(laneSide(l, 0, 6), null)
  assert.equal(laneSide(l, 0, -2), null)
})

test('让位：同纵深让到走廊外，先自己那侧；那侧走不了换另一侧；两侧都不行 null', () => {
  const l = camLine(rig)
  const a = asideSpot(l, 0.7, 2.5, () => true)
  assert.ok(Math.abs(a[1] - 2.5) < 1e-9)
  assert.ok(Math.abs(Math.abs(a[0]) - CAM_LANE.to) < 1e-9 && Math.sign(a[0]) === 1)
  assert.equal(laneSide(l, a[0], a[1]), null)
  const b = asideSpot(l, 0.7, 2.5, x => x < 0)
  assert.ok(b[0] < 0 && laneSide(l, b[0], b[1]) === null)
  assert.equal(asideSpot(l, 0.7, 2.5, () => false), null)
  assert.equal(asideSpot(l, 3, 2.5, () => true), null)
})
