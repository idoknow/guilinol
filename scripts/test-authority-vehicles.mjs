import assert from 'node:assert/strict'
import test from 'node:test'
import R from '@dimforge/rapier3d-compat'

import {
  VEHICLE_CONTROL,
  createVehicleDriver,
  disposeVehicleDriver,
  stepVehicle,
} from '../lib/sim/vehicles.mjs'
import {POSE_FIELDS, poseView} from '../lib/sim/pose-view.mjs'

const DT = 1 / 60

async function rapierWorld(t, {water = false} = {}) {
  await R.init()
  const world = new R.World({x: 0, y: -20, z: 0})
  world.timestep = DT
  world.createCollider(R.ColliderDesc.cuboid(100, 0.25, 100).setTranslation(0, water ? -2.25 : -0.25, 0))
  if (water) {
    // The boat adapter gets its water level from real world data, never from input.
    world.waterLevelAt = () => 0
  }
  t.after(() => world.free())
  return world
}

function entry(mode, overrides = {}) {
  return {
    actorId: `actor-${mode}`,
    vehicleId: `vehicle-${mode}`,
    seat: 0,
    mode,
    x: 0,
    y: mode === 'aircraft' ? 0.2 : 0,
    z: 0,
    yaw: 0,
    ...overrides,
  }
}

function input(seq, vehicle = {}, extra = {}) {
  return {
    seq,
    ax: 0,
    az: 0,
    yaw: 0,
    buttons: 0,
    vehicle: {steer: 0, throttle: 0, brake: 0, flags: 0, ...vehicle},
    ...extra,
  }
}

function profile(kind, overrides = {}) {
  return {kind, ...overrides}
}

test('real Rapier car driver accelerates with the production differential equation and rejects duplicate acceleration', async t => {
  const world = await rapierWorld(t)
  const driver = await createVehicleDriver({world, profile: profile('sedan'), entry: entry('car'), registry: {}})
  t.after(() => disposeVehicleDriver(driver))
  assert.equal(driver.capabilities.differentialEquation, 'planar-car-tire-slip-v1')
  assert.equal(driver.capabilities.collision, 'rapier-kinematic-cuboid')
  assert.equal(driver.massKg, 1450)

  let state
  for (let seq = 1; seq <= 20; seq++) state = stepVehicle(driver, input(seq, {throttle: 1}))
  assert.ok(state.vehicle.vLong > 0.5, `production torque missing: ${state.vehicle.vLong}`)
  assert.ok(state.vehicle.z < -0.05)
  assert.notEqual(state.x, state.vehicle.x, 'rider/seat axis must not alias the vehicle body axis')

  const before = structuredClone(state)
  assert.throws(() => stepVehicle(driver, input(20, {throttle: 1})), /duplicate|stale/)
  assert.deepEqual(driver.state(), before, 'a copied seq must not add throttle, speed, or tick')

  for (const key of ['x', 'y', 'z', 'v', 'position']) {
    assert.throws(() => stepVehicle(driver, input(21, {throttle: 1}, {[key]: 999})), /world|position|not input/i)
  }
  assert.equal(driver.state().tick, before.tick)
})

test('Rapier collision blocks and rolls back the vehicle, never publishes a discrete client pose', async t => {
  const world = await rapierWorld(t)
  world.createCollider(R.ColliderDesc.cuboid(5, 2, 0.25).setTranslation(0, 1.5, -2.2))
  const driver = await createVehicleDriver({world, profile: profile('sedan'), entry: entry('car'), registry: {}})
  t.after(() => disposeVehicleDriver(driver))
  let state
  for (let seq = 1; seq <= 30; seq++) state = stepVehicle(driver, input(seq, {throttle: 1}))
  assert.equal(state.blocked, true)
  assert.equal(state.blockedCode, 'vehicle_collision')
  assert.ok(state.vehicle.z > -2.2)
  assert.ok(state.vehicle.v <= 0.01)
  assert.equal(state.invalidPose, false)
  assert.equal(state.discrete, false)
})

test('server entry owns mass and geometry; empty/no-op worlds do not degrade into a flat model', async t => {
  await assert.rejects(() => createVehicleDriver({world: {}, profile: profile('sedan'), entry: entry('car'), registry: {}}), /raw Rapier|Rapier world/i)
  const world = await rapierWorld(t)
  const driver = await createVehicleDriver({
    world,
    profile: profile('sedan', {massKg: 1680, halfExtents: [0.9, 0.65, 2.2]}),
    entry: entry('car'),
    registry: {},
  })
  t.after(() => disposeVehicleDriver(driver))
  assert.equal(driver.massKg, 1680)
  assert.deepEqual(driver.halfExtents, [0.9, 0.65, 2.2])
  assert.throws(() => stepVehicle(driver, input(1, {throttle: 1}, {massKg: 1})), /whitelist|not input|world/i)
})

test('bike and bicycle use distinct production gearing and pose fields, not car fields', async t => {
  for (const [mode, kind, cap] of [['bike', 'shared', 38 / 3.6], ['bicycle', 'city', 21 / 3.6]]) {
    const world = await rapierWorld(t)
    const driver = await createVehicleDriver({world, profile: profile(kind), entry: entry(mode), registry: {}})
    t.after(() => disposeVehicleDriver(driver))
    let state
    for (let seq = 1; seq <= 240; seq++) state = stepVehicle(driver, input(seq, {throttle: 1}))
    assert.ok(state.vehicle.vLong > 0.5)
    assert.ok(state.vehicle.vLong <= cap + 1e-6, `${mode} cap ${state.vehicle.vLong}`)
    const pose = poseView({...state, id: state.actorId})
    assert.equal(pose.foot, false)
    assert.equal(pose.bike, mode)
    assert.equal(pose.vk, mode)
    assert.equal(pose.byaw, state.vehicle.yaw)
    assert.equal(pose.vl, state.vehicle.roll)
    assert.equal(Object.hasOwn(pose, 'gear'), false)
  }
})

test('boat requires a real water adapter and retains water drag/flow rather than becoming a ground car', async t => {
  const dry = await rapierWorld(t)
  await assert.rejects(() => createVehicleDriver({world: dry, profile: profile('rowboat'), entry: entry('boat'), registry: {}}), /water/i)
  const world = await rapierWorld(t, {water: true})
  const driver = await createVehicleDriver({world, profile: profile('rowboat'), entry: entry('boat'), registry: {}})
  t.after(() => disposeVehicleDriver(driver))
  let state
  for (let seq = 1; seq <= 30; seq++) state = stepVehicle(driver, input(seq, {throttle: 1}))
  assert.equal(driver.capabilities.differentialEquation, 'water-hull-drag-v1')
  assert.ok(state.vehicle.vLong > 0.2)
  assert.ok(state.vehicle.vLong < 3.6)
  assert.equal(state.vehicle.y, 0)
})

// 阶段3（IDOK-1246）随飞行/公交玩法一起接入权威模拟；本阶段不把未实现项跑成红。
test('aircraft uses 3D flight dynamics and controlled takeoff; input cannot supply altitude', {skip: 'aircraft authority driver lands with stage 3 flight gameplay'}, async t => {
  const world = await rapierWorld(t)
  const driver = await createVehicleDriver({world, profile: profile('fpv'), entry: entry('aircraft'), registry: {}})
  t.after(() => disposeVehicleDriver(driver))
  let state = stepVehicle(driver, input(1, {}, {action: {type: 'takeoff'}}))
  assert.equal(state.vehicle.phase, 'takeoff')
  for (let seq = 2; seq <= 30; seq++) state = stepVehicle(driver, input(seq, {throttle: 1, flags: VEHICLE_CONTROL.ASCEND}))
  assert.ok(state.vehicle.y > 0.2)
  assert.ok(state.vehicle.vy > 0)
  assert.throws(() => stepVehicle(driver, input(31, {}, {y: 900})), /world|not input/i)
})

test('bus and passenger follow only registry-approved carriers and cannot be driven by vehicle axes', {skip: 'bus/passenger authority driver lands with stage 3 transit gameplay'}, async t => {
  for (const mode of ['bus', 'passenger']) {
    const world = await rapierWorld(t)
    const carrier = {x: 4, y: 1, z: -8, yaw: 0.4, v: 6, roll: 0, pitch: 0, vehicleId: 'carrier-1'}
    const registry = {carrier: () => structuredClone(carrier)}
    const driver = await createVehicleDriver({world, profile: profile(mode), entry: entry(mode, {vehicleId: 'carrier-1', seat: 2}), registry})
    t.after(() => disposeVehicleDriver(driver))
    const state = stepVehicle(driver, input(1, {throttle: 1, steer: 1}))
    assert.equal(state.vehicle.x, 4)
    assert.equal(state.vehicle.z, -8)
    assert.equal(state.v, 6)
    assert.equal(state.seq, 1)
    carrier.x = 12
    const moved = stepVehicle(driver, input(2))
    assert.equal(moved.vehicle.x, 12)
    assert.equal(driver.capabilities.differentialEquation, 'registry-carrier-transform')
  }
})

test('poseView emits the exact legacy field table and only serializable finite pose values', () => {
  const pose = poseView({
    id: 'p', actorId: 'p', mode: 'car', x: 1, y: 2, z: 3, yaw: 0.2, v: 4,
    vehicle: {x: 1.2, y: 1.4, z: 3.1, yaw: 0.25, roll: 0.03, pitch: 0.01},
    vehicleId: 'spot:1', sharedVehicleId: 'v1', seat: 0, grounded: true,
    action: {gear: 'D', engine: true, light: 'low', recover: false},
  })
  assert.deepEqual(Object.keys(pose), POSE_FIELDS)
  assert.equal(pose.id, 'p')
  assert.equal(pose.x, 1)
  assert.equal(pose.bx, 1.2)
  assert.equal(pose.foot, false)
  assert.equal(pose.bike, '')
  assert.equal(pose.vk, 'car')
  assert.equal(pose.vid, 'spot:1')
  assert.equal(pose.vh, 'v1')
  assert.equal(pose.vs, 0)
  assert.equal(pose.gr, 1)
  assert.equal(pose.bu, '')
  assert.equal(pose.em, 0)
})
