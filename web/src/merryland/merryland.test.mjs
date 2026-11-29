// IDOK-644 乐满地：纯逻辑单测（node --experimental-strip-types --test web/src/merryland/merryland.test.mjs）
import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY_MS, EPOCH_MS, GAME_HOUR_MS, hourAt } from '../../../lib/world-time.ts'
import {
  MLD_BRIDGE,
  MLD_OBSTACLES,
  MLD_PARK,
  MLD_PIER,
  MLD_STOP,
  MLD_ZONES,
  lakeRadius,
  lakeSignedDistance,
  returnDoorPoint,
  stopLanding,
  stopLocalToWorld,
  worldToStopLocal,
} from './contract.ts'
import { MLD_SCHEDULE, busPoseAt, departHour, formatCountdown, rehearsalOffsetMs, scheduleAt, statusLine } from './schedule.ts'
import { floorAt, insideObstacle, isWater, onBridge, resolveMove, walkable, zoneAt } from './collision.ts'

const H = GAME_HOUR_MS
const dayStart = EPOCH_MS + 30 * DAY_MS
const at = hour => dayStart + hour * H

test('departure is pinned at 16:00 world time and the phases run in order', () => {
  assert.equal(departHour, 16)
  const order = []
  for (let h = 13; h < 17; h += 1 / 120) {
    const p = scheduleAt(at(h)).phase
    if (order.at(-1) !== p) order.push(p)
  }
  assert.deepEqual(order, ['idle', 'arriving', 'boarding', 'lastCall', 'closing', 'departing', 'idle'])
  const d = scheduleAt(at(15.9))
  assert.equal(d.departAtMs, at(16))
  assert.ok(Math.abs(hourAt(d.departAtMs) - 16) < 1e-9)
  assert.equal(scheduleAt(at(16)).phase, 'closing')
  assert.equal(scheduleAt(at(16 - 1e-6)).phase, 'lastCall')
})

test('boarding window and bus presence follow the timetable', () => {
  assert.equal(scheduleAt(at(14)).boardable, false)
  assert.equal(scheduleAt(at(14)).busPresent, false)
  assert.equal(scheduleAt(at(14.6)).phase, 'arriving')
  assert.equal(scheduleAt(at(15)).boardable, true)
  assert.equal(scheduleAt(at(15.9)).boardable, true)
  assert.equal(scheduleAt(at(16.02)).boardable, false)
  assert.equal(scheduleAt(at(16.2)).phase, 'departing')
  assert.equal(scheduleAt(at(18)).phase, 'idle')
  // 停运：下一班是次日 16:00
  const idle = scheduleAt(at(18))
  assert.equal(idle.departAtMs, at(16) + DAY_MS)
  assert.equal(idle.msToDepart, 22 * H)
  assert.ok(idle.msToArrive > 0 && idle.msToArrive < idle.msToDepart)
  assert.equal(scheduleAt(at(12)).pillWindow, false)
  assert.equal(scheduleAt(at(13.5)).pillWindow, true)
})

test('rehearsal offset only shifts the timetable', () => {
  const now = at(9.25)
  for (const lead of [80, 30, 5, 600]) {
    const off = rehearsalOffsetMs(now, lead)
    const s = scheduleAt(now, off)
    assert.ok(Math.abs(s.msToDepart - lead * 1000) < 1, `lead ${lead}: ${s.msToDepart}`)
  }
  const def = scheduleAt(now, rehearsalOffsetMs(now))
  assert.equal(def.phase, 'arriving')
  assert.equal(Math.round(def.msToDepart / 1000), MLD_SCHEDULE.rehearsalLeadS)
  // 世界时间（天色）不受影响：offset 不改 hourAt(now)
  assert.ok(Math.abs(hourAt(now) - 9.25) < 1e-9)
})

test('bus pose docks, opens the door and leaves', () => {
  const pose = h => busPoseAt(scheduleAt(at(h)), MLD_STOP.approach, MLD_STOP.leave, MLD_STOP.fadeSpan)
  assert.equal(pose(12).visible, false)
  const enter = pose(14.5 + 1e-4)
  assert.ok(enter.visible && enter.s < -MLD_STOP.approach + 1 && enter.alpha < 0.2)
  assert.ok(pose(14.7).s > enter.s)
  assert.equal(pose(15.2).s, 0)
  assert.ok(pose(15.2).door > 0.99)
  assert.ok(pose(16.06).door < 0.2)
  assert.ok(pose(16.3).s > 0)
  assert.equal(formatCountdown(61_400), '01:02')
  assert.equal(statusLine(scheduleAt(at(15.5))).title, '候客上车')
})

test('stop frame round-trips and the landing faces the bus lane', () => {
  const p = stopLocalToWorld(3, -2)
  const back = worldToStopLocal(p.x, p.z)
  assert.ok(Math.abs(back.x - 3) < 1e-9 && Math.abs(back.z + 2) < 1e-9)
  const land = stopLanding()
  assert.ok(Math.hypot(land.x - MLD_STOP.world.x, land.z - MLD_STOP.world.z) < 2)
  const look = { x: -Math.sin(land.yaw), z: -Math.cos(land.yaw) }
  const local = worldToStopLocal(land.x + look.x, land.z + look.z)
  assert.ok(local.z < MLD_STOP.land.z, 'landing looks toward the lane (−z)')
})

test('lake blocks walking except across the wind-rain bridge and the pier', () => {
  assert.ok(isWater(0, -30) === false, 'lake centre is under the bridge deck')
  assert.ok(isWater(40, -30))
  assert.ok(isWater(-60, -30))
  assert.ok(onBridge(0, -30))
  assert.ok(Math.abs(floorAt(0, -30) - MLD_BRIDGE.deckY) < 1e-9)
  assert.equal(floorAt(0, MLD_BRIDGE.south), 0)
  assert.ok(MLD_BRIDGE.south > MLD_BRIDGE.southShore && MLD_BRIDGE.north < MLD_BRIDGE.northShore)
  assert.ok(lakeRadius(Math.PI / 2) < lakeRadius(0) / 2, 'lake has a waist where the bridge crosses')
  // 栈桥：从岸上走到端头都不下水
  for (let x = MLD_PIER.minX + 1; x < MLD_PIER.maxX - 0.5; x += 1) assert.ok(walkable(x, -30), `pier x=${x}`)
  // 过桥：沿桥轴一步步走过去
  let p = { x: 0, z: MLD_BRIDGE.south + 4 }
  for (let i = 0; i < 400 && p.z > MLD_BRIDGE.north - 3; i++) p = resolveMove(p, { x: p.x, z: p.z - 0.4 })
  assert.ok(p.z <= MLD_BRIDGE.north - 3, `crossed the bridge (z=${p.z})`)
  // 从岸边直冲湖面：停在岸上
  let q = { x: 40, z: 40 }
  for (let i = 0; i < 300; i++) q = resolveMove(q, { x: q.x, z: q.z - 0.5 })
  assert.ok(!isWater(q.x, q.z) && lakeSignedDistance(q.x, q.z) > 0, `stopped on shore at ${q.x},${q.z}`)
  // 从桥上侧移：被栏杆挡住
  let r = { x: 0, z: -30 }
  for (let i = 0; i < 40; i++) r = resolveMove(r, { x: r.x + 0.3, z: r.z })
  assert.ok(Math.abs(r.x) < MLD_BRIDGE.halfWidth && !isWater(r.x, r.z))
})

test('arrival, return door and zone anchors are walkable and labelled', () => {
  const a = MLD_PARK.arrival
  assert.ok(walkable(a.x, a.z), 'arrival spot')
  const door = returnDoorPoint()
  assert.ok(walkable(door.x, door.z), `return door ${door.x},${door.z}`)
  assert.ok(Math.hypot(door.x - a.x, door.z - a.z) < 8, 'door is a few steps from the arrival spot')
  assert.equal(zoneAt(a.x, a.z), 'gate')
  assert.equal(zoneAt(0, -30), 'bridge')
  for (const zone of MLD_ZONES) assert.ok(zone.name.length >= 3)
  assert.equal(zoneAt(MLD_PARK.carousel.x - 12, MLD_PARK.carousel.z), 'dream')
  // 正门：中门洞可穿过，城墙挡住
  let g = { x: 0, z: MLD_PARK.gate.z + 8 }
  for (let i = 0; i < 60; i++) g = resolveMove(g, { x: g.x, z: g.z - 0.4 })
  assert.ok(g.z < MLD_PARK.gate.z - 6, 'walked through the gate')
  assert.ok(insideObstacle(14, MLD_PARK.gate.z - 1))
  assert.ok(MLD_OBSTACLES.length > 20)
})
