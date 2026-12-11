// D式漂移（europe.kart）V1：6 座分车不重叠、停位在维修道内、全程位姿连续、起跑灯状态机有界；flow 配置罩住真实占地。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES } from '../../../contract.ts'
import {
  KART_GRID_GAP_M, KART_PIT_IN, KART_PIT_WALL_X, KART_PIT_Z, KART_RIDE_COUNTDOWN_S, KART_SEATS, KART_WAIT,
  kartRidePoseSlot, kartRideWait, kartSlotDuration, kartSlotWait,
} from '../../lands/europe/kart.ts'
import flow from './flow.ts'
import { FAULT_S, LIGHT_N, LIGHT_STEP_S, REACT_MAX_S, faultAt, holdFor, lightsAt, reactionLabel } from './layout.ts'

const p = () => ({ x: 0, z: 0, yaw: 0, roll: 0 })

test('座位数 = capacity 6，停位沿维修道向西排开且都在进站弯之内', () => {
  assert.equal(KART_SEATS, 6)
  const seen = []
  for (let k = 0; k < KART_SEATS; k++) {
    const w = kartSlotWait(k)
    assert.equal(w.z, KART_PIT_Z)
    assert.ok(w.x >= KART_PIT_IN[1] + 0.5, `座 ${k} 停位 x=${w.x} 越过进站弯终点 ${KART_PIT_IN[1]}`)
    for (const q of seen) assert.ok(Math.abs(q - w.x) >= KART_GRID_GAP_M - 1e-6, '停位互相压住')
    seen.push(w.x)
  }
  assert.equal(kartSlotWait(0).x, KART_WAIT.x)
  // 维修墙从进站弯切入点之东起，最西一辆停在墙下仍在雨棚内
  assert.ok(KART_PIT_WALL_X[0] < KART_PIT_IN[1] + 2.5)
})

test('每辆车从停位出发、跑完全程回到自己的停位，没人和前车重叠', () => {
  const T = KART_RIDE_COUNTDOWN_S
  assert.ok(kartSlotDuration(5) > kartSlotDuration(0))
  const poses = Array.from({ length: KART_SEATS }, p)
  let minGap = Infinity
  for (let u = -1; u <= kartSlotDuration(KART_SEATS - 1) + 1; u += 0.1) {
    for (let k = 0; k < KART_SEATS; k++) kartRidePoseSlot(u, k, poses[k])
    // 同班相邻座（前一座在东）：沿行进方向的间距不小于一个车位的 0.8（车长 1.95 m，一字排开时 2.1 m 一格）
    for (let k = 1; k < KART_SEATS; k++) minGap = Math.min(minGap, Math.hypot(poses[k].x - poses[k - 1].x, poses[k].z - poses[k - 1].z))
  }
  assert.ok(minGap >= 1.9, `相邻乘坐车最近 ${minGap.toFixed(2)} m`)
  for (let k = 0; k < KART_SEATS; k++) {
    kartRidePoseSlot(-5, k, poses[k])
    const w = kartSlotWait(k)
    assert.ok(Math.hypot(poses[k].x - w.x, poses[k].z - w.z) < 1e-6, `座 ${k} 候发位不对`)
    kartRidePoseSlot(kartSlotDuration(k) + 2, k, poses[k])
    assert.ok(Math.hypot(poses[k].x - w.x, poses[k].z - w.z) < 0.35, `座 ${k} 没回自己的停位：(${poses[k].x.toFixed(2)}, ${poses[k].z.toFixed(2)}) vs (${w.x}, ${w.z})`)
  }
  assert.ok(T > 0)
})

test('乘坐车位姿逐帧连续（60 fps 位移 < 0.3 m，座位不瞬移），车头偏航不突变', () => {
  const a = p()
  const b = p()
  for (let k = 0; k < KART_SEATS; k++) {
    let max = 0
    let maxYaw = 0
    kartRidePoseSlot(0, k, a)
    for (let u = 1 / 60; u < kartSlotDuration(k) + 1; u += 1 / 60) {
      kartRidePoseSlot(u, k, b)
      max = Math.max(max, Math.hypot(b.x - a.x, b.z - a.z))
      maxYaw = Math.max(maxYaw, Math.abs(Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))))
      a.x = b.x
      a.z = b.z
      a.yaw = b.yaw
    }
    assert.ok(max < 0.3, `座 ${k} 单帧位移 ${max.toFixed(3)} m`)
    assert.ok(maxYaw < 0.12, `座 ${k} 单帧偏航 ${maxYaw.toFixed(3)} rad`)
  }
})

test('同班出发等待秒数有界', () => {
  for (let t = 0; t < 120; t += 7.3) {
    const w = kartRideWait(t)
    assert.ok(w >= 0 && w < 40, `t=${t} 等待 ${w}`)
  }
})

test('flow：stationBox 罩住压缩后真实占地，上座 / 下客 / 出口都在合理处', () => {
  const k = MLD_SITES.kart
  const b = flow.stationBox
  assert.ok(b, '没填 stationBox')
  assert.ok(Math.abs(b.x - k.x) < 0.01 && Math.abs(b.z - k.z) < 0.01, `stationBox (${b.x}, ${b.z}) 不是压缩后占地 (${k.x}, ${k.z})`)
  assert.ok(b.hw >= k.hw && b.hd >= k.hd)
  const inside = ([x, z]) => Math.abs(x - k.x) <= k.hw && Math.abs(z - k.z) <= k.hd
  assert.ok(inside(flow.load), '上座点不在占地内')
  assert.ok(inside(flow.unload), '下客点不在占地内')
  assert.ok(!inside(flow.exit), '出口点应在北墙外')
  // 上座 / 下客点落在维修道北沿（局部 z ≈ -9.7…-9.85），离候发车 ≥ 0.2 m
  for (const q of [flow.load, flow.unload]) assert.ok(q[1] - k.z < KART_PIT_Z - 0.6, '点压到候发车位')
  // 12-10 自查：默认车后跟拍（第一人称一漂移就满屏护墙），C 键仍可切第一人称
  assert.equal(flow.camera?.mode, 'orbit')
})

test('起跑灯：亮灯逐盏、保持、灭灯、成绩窗口；抢跑闪灯有界；保持秒数 0.8–2.2', () => {
  const hold = holdFor(1)
  assert.equal(lightsAt(-1, hold).phase, 'idle')
  for (let i = 0; i < LIGHT_N; i++) assert.equal(lightsAt(i * LIGHT_STEP_S + 0.01, hold).lit, i + 1)
  const full = LIGHT_N * LIGHT_STEP_S
  assert.equal(lightsAt(full + hold / 2, hold).lit, LIGHT_N)
  const go = lightsAt(full + hold + 0.2, hold)
  assert.equal(go.phase, 'go')
  assert.ok(Math.abs(go.since - 0.2) < 1e-9)
  assert.equal(lightsAt(full + hold + REACT_MAX_S + 100, hold).phase, 'idle')
  for (let n = 1; n < 200; n++) {
    const h = holdFor(n)
    assert.ok(h >= 0.8 && h <= 2.2)
  }
  assert.equal(faultAt(0.01).phase, 'fault')
  assert.equal(faultAt(FAULT_S + 0.1).phase, 'idle')
  assert.ok(reactionLabel(0.1).length > 0 && reactionLabel(0.5).length > 0)
})
