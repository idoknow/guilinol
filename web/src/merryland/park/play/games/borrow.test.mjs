import assert from 'node:assert/strict'
import test from 'node:test'
import { LEAD_M, createBorrower } from './borrow.ts'
import { CROWD_CHASE_M, chaseSpeed, chaseStep, simYawFacing } from './chase.ts'

const mk = (id, x, z, activity = 'walk') => ({ id, x, z, yaw: 0, activity, edge: 3, s: 1, speed: 1.1, look: 0, until: 5, target: 'dest' })
const paths = { nearest: (x, z) => ({ edge: 42, s: 7, lat: 0, dist: 1 }) }

test('只借附近正在走 / 逛 / 拍照的，近的优先，设成 queue', () => {
  const agents = [mk(0, 10, 0), mk(1, 3, 0), mk(2, 1, 0, 'ride'), mk(3, 2, 0, 'sit'), mk(4, 5, 0, 'linger'), mk(5, 80, 0)]
  const b = createBorrower(agents, paths)
  const got = b.take(3, [0, 0], 40)
  assert.deepEqual(got.map(g => g.id), ['npc:1', 'npc:4', 'npc:0'])
  assert.ok(got.every(g => g.agent.activity === 'queue' && g.agent.target === undefined && g.agent.until === Infinity))
  assert.equal(b.take(5, [0, 0], 40).length, 0, '已借的不重复借，远的不借')
  assert.equal(b.count, 3)
})

test('steer 改目标与朝向；step 按 crowd 追位式推进画面镜像', () => {
  const agents = [mk(0, 0, 0)]
  const b = createBorrower(agents, paths)
  b.take(1, [0, 0], 10)
  b.steer('npc:0', 10, 0, 1, 0, 3)
  const a = agents[0]
  assert.equal(a.x, 10)
  assert.equal(a.speed, 3)
  assert.equal(a.yaw, simYawFacing(1, 0))
  assert.ok(Math.abs(a.yaw + Math.PI - Math.atan2(1, 0)) % (2 * Math.PI) < 1e-9, 'mesh 朝向 = yaw + π')
  b.step(0.1)
  const vis = b.get('npc:0').vis
  assert.ok(Math.abs(vis.x - chaseSpeed(3, 10) * 0.1) < 1e-9)
})

test('放回：恢复步速、落到最近园路边、linger 且 until=0（sim 下一步自己出发）', () => {
  const agents = [mk(0, 0, 0), mk(1, 1, 0)]
  const b = createBorrower(agents, paths)
  b.take(2, [0, 0], 10)
  b.steer('npc:0', 4, 4, 0, 1, 3.3)
  b.release(['npc:0'])
  const a = agents[0]
  assert.equal(a.speed, 1.1)
  assert.equal(a.activity, 'linger')
  assert.equal(a.until, 0)
  assert.equal(a.edge, 42)
  assert.equal(a.s, 7)
  b.releaseAll()
  assert.equal(b.count, 0)
  assert.equal(agents[1].activity, 'linger')
})

test('chaseStep：远处匀速带步态、近处指数贴近、超 30 m 直接落位', () => {
  const p = { x: 0, z: 0 }
  assert.equal(chaseStep(p, 5, 0, 1, 0.1), true)
  assert.ok(p.x > 0 && p.x < 1)
  const q = { x: 0, z: 0 }
  assert.equal(chaseStep(q, 1, 0, 1, 0.1), false)
  assert.ok(Math.abs(q.x - (1 - Math.exp(-1.2))) < 1e-9)
  const r = { x: 0, z: 0 }
  chaseStep(r, 40, 0, 1, 0.1)
  assert.equal(r.x, 40)
})

test('远处补人：附近不够时在 reach 内补，直线穿不可走的跳过；目标点只领先画面 ≤ LEAD_M，一路走过去不落位', () => {
  const agents = [mk(0, 5, 0), mk(1, 60, 0), mk(2, 0, 70), mk(3, 0, 120)]
  const wall = (x, z) => !(z > 30 && z < 32)
  const b = createBorrower(agents, null)
  const got = b.take(3, [0, 0], 45, undefined, { reach: 90, clear: wall })
  assert.deepEqual(got.map(g => g.id), ['npc:0', 'npc:1'], '0 近、1 远但直线通；2 被墙挡；3 超 reach')
  assert.equal(b.take(3, [0, 0], 45).length, 0, '不给 far 不远借')
  b.steer('npc:1', 0, 0, -1, 0, 1.2)
  const a = agents[1]
  assert.ok(Math.abs(a.x - (60 - LEAD_M)) < 1e-9, '目标点领先画面 LEAD_M')
  const vis = b.get('npc:1').vis
  let maxJump = 0
  for (let i = 0; i < 600; i++) {
    const x0 = vis.x
    b.step(0.05)
    maxJump = Math.max(maxJump, Math.abs(vis.x - x0))
  }
  assert.ok(maxJump < CROWD_CHASE_M, '没有落位瞬移（单帧位移 < 1.2 m）')
  assert.ok(Math.abs(vis.x) < 0.05 && a.x === 0, '最终走到终点')
})

test('远处补人走园路：有园路图时按 route 点一路走过来，路线太长的不借', () => {
  const agents = [mk(0, 60, 0), mk(1, 80, 0)]
  const route = (from, to) => (from[0] === 60 ? { edges: [1], lengthM: 100, points: [[60, 30], [0, 30], [0, 0]] } : { edges: [2], lengthM: 200, points: [[0, 0]] })
  const b = createBorrower(agents, { ...paths, route })
  const got = b.take(2, [0, 0], 45, undefined, { reach: 90, clear: () => false })
  assert.deepEqual(got.map(g => g.id), ['npc:0'], '1 号路线 200 m > 1.5 × 90 不借；直线不通也照借（走园路）')
  b.steer('npc:0', 0, 0, 0, -1, 1.2)
  const vis = b.get('npc:0').vis
  let maxZ = 0
  for (let i = 0; i < 1200; i++) {
    b.step(0.05)
    maxZ = Math.max(maxZ, vis.z)
  }
  assert.ok(maxZ > 28, '先拐到园路点 (60, 30)')
  assert.ok(Math.hypot(vis.x, vis.z) < 0.05, '最后到终点')
})
