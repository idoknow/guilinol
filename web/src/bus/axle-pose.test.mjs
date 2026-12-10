// 公交车身位姿（polyline.samplePose，自行车模型 lib/traffic-core/axles.mjs）：后轴沿线路、车头外摆、朝向连续。
import assert from 'node:assert/strict'
import test from 'node:test'

import {BusRoutePolyline, createPolylineSample} from './polyline.ts'
import {BUS_FRONT_AXLE_Z, BUS_REAR_AXLE_Z} from './types.ts'

/** Closed square route, 200 m sides, corners rounded at R (x east, z south; every corner a right turn). */
function squareRoute(R) {
  const pts = []
  const straight = [
    [R, 0, 200 - R, 0],
    [200, R, 200, 200 - R],
    [200 - R, 200, R, 200],
    [0, 200 - R, 0, R],
  ]
  const corners = [
    [200 - R, R, -Math.PI / 2],
    [200 - R, 200 - R, 0],
    [R, 200 - R, Math.PI / 2],
    [R, R, Math.PI],
  ]
  for (let k = 0; k < 4; k++) {
    const [ax, az, bx, bz] = straight[k]
    for (let t = 0; t < 1; t += 1 / 40) pts.push(ax + (bx - ax) * t, 0, az + (bz - az) * t)
    const [cx, cz, a0] = corners[k]
    for (let i = 0; i < 12; i++) {
      const a = a0 + ((Math.PI / 2) * i) / 12
      pts.push(cx + R * Math.cos(a), 0, cz + R * Math.sin(a))
    }
  }
  return new BusRoutePolyline({id: 'square', points: pts, stops: [], signals: []})
}

test('bus turns like a bus: rear axle tracks the line, nose swings wide, heading continuous', () => {
  const R = 9
  const poly = squareRoute(R)
  const pose = createPolylineSample()
  let prevYaw = null
  let maxStep = 0
  let maxRearOff = 0
  let maxFrontOut = 0
  // First corner: centre (191, 9).
  for (let s = 150; s < 230; s += 0.25) {
    poly.samplePose(s, pose)
    assert.ok(Math.abs(Math.hypot(pose.ux, pose.uz) - 1) < 1e-6)
    const rx = pose.x + pose.ux * BUS_REAR_AXLE_Z
    const rz = pose.z + pose.uz * BUS_REAR_AXLE_Z
    const fx = pose.x + pose.ux * BUS_FRONT_AXLE_Z
    const fz = pose.z + pose.uz * BUS_FRONT_AXLE_Z
    const rd = rx <= 191 ? Math.abs(rz) : rz >= 9 ? Math.abs(rx - 200) : Math.abs(Math.hypot(rx - 191, rz - 9) - R)
    maxRearOff = Math.max(maxRearOff, rd)
    if (fx > 191 && fz < 9) maxFrontOut = Math.max(maxFrontOut, Math.hypot(fx - 191, fz - 9) - R)
    if (prevYaw != null)
      maxStep = Math.max(maxStep, Math.abs(Math.atan2(Math.sin(pose.yaw - prevYaw), Math.cos(pose.yaw - prevYaw))))
    prevYaw = pose.yaw
  }
  assert.ok(maxRearOff < 0.35, `rear axle stays on the line (max ${maxRearOff.toFixed(2)} m off)`)
  assert.ok(maxFrontOut > 1, `front axle swings wide (${maxFrontOut.toFixed(2)} m outside the line)`)
  assert.ok(maxStep < 0.05, `heading changes smoothly (max ${maxStep.toFixed(3)} rad per 0.25 m)`)
})

test('bus pose on a straight is the line itself and wraps cleanly', () => {
  const poly = squareRoute(9)
  const pose = createPolylineSample()
  poly.samplePose(100, pose) // the route starts at (9, 0)
  assert.ok(
    Math.abs(pose.z) < 0.01 && Math.abs(pose.x - 109) < 0.05,
    `on the line (${pose.x.toFixed(2)}, ${pose.z.toFixed(2)})`,
  )
  assert.ok(Math.abs(pose.yaw - Math.PI / 2) < 0.01, 'heading east')
  const a = createPolylineSample()
  const b = createPolylineSample()
  poly.samplePose(-10, a)
  poly.samplePose(poly.totalLength - 10, b)
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-3)
})
