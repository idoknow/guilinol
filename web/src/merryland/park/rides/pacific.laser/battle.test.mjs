// 镭射战船 V2 对战单测：命中判定、计分与名次、NPC 驾驶不出池、回港交还、插件接线（busy / 轴 / F / 结算 / 成就）。
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

const store = new Map()
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) }

const B = await import('./battle.ts')
const { BOAT_R, R_IN, RANGE, ISLAND_R, aim, berth, bgBoatAt, createBattle, wallR } = B
const { LASER_CAPACITY, LASER_FLEET, LASER_RUN, laserHelm } = await import('./seat.ts')
const { laserPose } = await import('../../lands/pacific/boats.ts')
const { MLD_SITES } = await import('../../../contract.ts')
const { default: mod, ACH_ID, STEER_WORD } = await import('./index.ts')
const pool = MLD_SITES.laserPool

const boat = (x, z, yaw = 0) => ({ x, z, yaw, v: 0, kx: 0, kz: 0, spin: 0, hits: 0, cool: 0, stun: 0, wob: 0, acc: 1, target: -1, retarget: 0, start: 0 })
const radius = b => Math.hypot(b.x, b.z)
const ang = b => Math.atan2(b.x, b.z)

test('命中判定：船头正前方最近一艘、横偏超宽不算、身后与射程外不算、岛挡住不算', () => {
  const fleet = [boat(-8, -6, 0), boat(-8, 0), boat(-8, 3), boat(-8 + BOAT_R + 0.5, -2), boat(-8, -9)]
  assert.equal(aim(fleet, 0).to, 1)
  assert.ok(Math.abs(aim(fleet, 0).dist - 6) < 1e-9)
  fleet[1].x = 30
  assert.equal(aim(fleet, 0).to, 2)
  fleet[2].x = 30
  assert.equal(aim(fleet, 0).to, -1, '横偏 1.55 m > 船宽 + 宽容')
  assert.ok(Math.abs(aim(fleet, 0).dist - RANGE) < 1e-9)
  fleet[3].x = -8.5
  assert.equal(aim(fleet, 0).to, 3, '横偏 0.5 m 在宽容内')
  // 身后（船 4）永远不算
  fleet[3].x = 30
  assert.equal(aim(fleet, 0).to, -1)
  // 射程外
  const far = [boat(-10, -8, 0), boat(-10, -8 + RANGE + 0.5)]
  assert.equal(aim(far, 0).to, -1)
  // 火山岛挡在中间：弹道停在岛面
  const across = [boat(-8, 0, Math.PI / 2), boat(8, 0)]
  const a = aim(across, 0)
  assert.equal(a.to, -1)
  assert.ok(Math.abs(a.dist - (8 - ISLAND_R)) < 1e-6)
})

test('计分：开炮冷却、出码头前打不了、名次同分并列、第一名才是舰长', () => {
  const b = createBattle({ slot: 3, fleet: 12, seed: 5 })
  const still = { x: 0, y: 0 }
  b.step(0.5, 0.5, still)
  assert.equal(b.phase(), 'launch')
  assert.equal(b.fire(), 'off')
  while (b.T < B.FIRE_T + 0.1) b.step(1 / 30, b.T, still)
  assert.equal(b.phase(), 'fight')
  b.boats.forEach((x, j) => {
    // 别的船都挪到东岸，免得挡在弹道上
    Object.assign(x, { cool: 99, hits: 0, stun: 0, wob: 0, x: 9, z: -6 + j * 2.2 })
  })
  const me = b.boats[3]
  me.cool = 0
  Object.assign(me, { x: -9, z: -4, yaw: 0 })
  Object.assign(b.boats[4], { x: -9, z: 2 })
  assert.equal(b.fire(), 'hit')
  assert.equal(me.hits, 1)
  assert.ok(b.boats[4].stun > 0 && b.boats[4].wob > 0)
  assert.equal(b.shots.at(-1).to, 4)
  assert.equal(b.fire(), 'cool')
  assert.deepEqual(b.result(), { hits: 1, rank: 1, captain: true })
  b.boats[5].hits = 1
  assert.deepEqual(b.result(), { hits: 1, rank: 1, captain: true }, '同分并列第一')
  b.boats[5].hits = 3
  assert.deepEqual(b.result(), { hits: 1, rank: 2, captain: false })
  me.hits = 0
  b.boats[5].hits = 0
  assert.equal(b.result().captain, false, '一发没中不算舰长')
  // 被打中的停火
  me.cool = 0
  me.stun = 0.5
  assert.equal(b.fire(), 'off')
})

for (const fleet of [LASER_FLEET.desktop, LASER_FLEET.mobile]) {
  test(`NPC 驾驶（${fleet} 艘池）：不出池、不上岛、不压码头弧，会开炮也会打偏`, () => {
    const b = createBattle({ slot: 0, fleet, seed: 42 })
    let fired = 0
    let missed = 0
    const seen = new Set()
    let t = 100
    // 玩家满油门右满舵一路顶边
    const axis = { x: 0.4, y: 1 }
    for (; b.phase() !== 'home'; t += 1 / 60) {
      b.step(1 / 60, t, axis)
      for (const s of b.shots) if (!seen.has(s)) {
        seen.add(s)
        fired++
        if (s.to < 0) missed++
      }
      for (const x of b.boats) {
        const r = radius(x)
        assert.ok(r >= R_IN - 1e-6, `上岛 r=${r}`)
        assert.ok(r <= wallR(ang(x)) + 1e-6, `出池 r=${r}`)
      }
      for (let i = 0; i < b.boats.length; i++) for (let j = i + 1; j < b.boats.length; j++) {
        const d = Math.hypot(b.boats[i].x - b.boats[j].x, b.boats[i].z - b.boats[j].z)
        assert.ok(d > 2 * BOAT_R - 0.6, `船叠船 ${d}`)
      }
    }
    const npcHits = b.boats.slice(1).reduce((n, x) => n + x.hits, 0)
    assert.ok(fired >= 8 && npcHits >= 3, `fired ${fired} npcHits ${npcHits}`)
    assert.ok(missed >= 2, `NPC 有命中率，不该百发百中（missed ${missed}）`)
    // 背景艇同式
    const L = { ...pool, boats: fleet, departedAt: -Infinity }
    const m = new THREE.Matrix4()
    const p = new THREE.Vector3()
    for (let i = LASER_CAPACITY; i < fleet; i++) {
      laserPose(L, 37.5, i, m)
      p.setFromMatrixPosition(m)
      const g = bgBoatAt(37.5, i, fleet)
      assert.ok(Math.hypot(p.x - pool.x - g.x, p.z - pool.z - g.z) < 1e-9)
    }
  })
}

test('回港：全队连续开回各自泊位，停稳位姿 = 绕岛版终点，交还时不跳', () => {
  const b = createBattle({ slot: 2, fleet: 12, seed: 9 })
  let t = 0
  const axis = { x: -0.6, y: 1 }
  while (b.phase() !== 'home') b.step(1 / 30, (t += 1 / 30), axis)
  let prev = b.boats.map(x => ({ x: x.x, z: x.z }))
  while (b.T < LASER_RUN - 0.05) {
    b.step(1 / 30, (t += 1 / 30), axis)
    b.boats.forEach((x, i) => {
      assert.ok(Math.hypot(x.x - prev[i].x, x.z - prev[i].z) < 0.6, '回港一帧挪太远')
      assert.ok(radius(x) >= R_IN - 1e-6 && radius(x) <= wallR(ang(x)) + 1e-6)
    })
    prev = b.boats.map(x => ({ x: x.x, z: x.z }))
  }
  assert.equal(b.phase(), 'still')
  const L = { ...pool, boats: 12, departedAt: 0 }
  const m = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const q = new THREE.Quaternion()
  const s = new THREE.Vector3()
  b.boats.forEach((x, i) => {
    const bt = berth(i)
    assert.ok(Math.abs(x.x - bt.x) < 1e-9 && Math.abs(x.z - bt.z) < 1e-9)
    assert.ok(Math.abs(Math.atan2(Math.sin(x.yaw - bt.yaw), Math.cos(x.yaw - bt.yaw))) < 1e-9)
    // 绕岛版：发船后 LASER_RUN 秒（u = 1）停在泊位
    laserPose(L, LASER_RUN, i, m)
    m.decompose(p, q, s)
    assert.ok(Math.hypot(p.x - pool.x - x.x, p.z - pool.z - x.z) < 1e-6)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
    assert.ok(Math.abs(Math.atan2(fwd.x, fwd.z) - Math.atan2(Math.sin(x.yaw), Math.cos(x.yaw))) < 1e-6)
  })
  assert.equal(b.fire(), 'off')
})

test('插件接线：本班乘坐段接 F 与轴、船随轴走，landed 让出 busy 与轴、结算 toast、第一名记舰长；别处照旧', () => {
  let now = { id: null, stage: 'idle', slot: 0 }
  const player = { x: pool.x, z: pool.z }
  const inst = mod.mount({ tier: 'desktop', player, blocked: () => true, toon: { slot: () => new THREE.MeshBasicMaterial() }, ride: () => now })
  const battleMesh = inst.group.children[1]
  assert.equal(battleMesh.visible, false)
  assert.equal(inst.busy(), false)
  assert.equal(inst.steer(), null)
  // 别的项目在乘坐段：不接
  now = { id: 'pacific.surf', stage: 'ride', slot: 1 }
  inst.step(1 / 30, 1)
  assert.equal(inst.busy(), false)
  assert.equal(laserHelm.pose, null)
  // 本项目排队中：不接
  now = { id: mod.id, stage: 'queue', slot: 5 }
  inst.step(1 / 30, 1)
  assert.equal(inst.busy(), false)

  now = { id: mod.id, stage: 'ride', slot: 5 }
  let t = 10
  inst.step(1 / 30, t)
  assert.ok(inst.busy())
  assert.equal(inst.steer(), STEER_WORD)
  assert.ok(laserHelm.pose)
  assert.ok(battleMesh.visible)
  const st0 = inst.group.userData.battleState()
  assert.equal(st0.slot, 5)
  // 片区 laserPose 读到的就是对战位姿（座位 / 船体同源）
  const L = { ...pool, boats: 12, departedAt: t }
  const m = new THREE.Matrix4()
  const before = new THREE.Vector3().setFromMatrixPosition(laserPose(L, t, 5, m))
  for (let k = 0; k < 90; k++) {
    inst.axis(0, 1)
    inst.step(1 / 30, (t += 1 / 30))
  }
  const after = new THREE.Vector3().setFromMatrixPosition(laserPose(L, t, 5, m))
  assert.ok(before.distanceTo(after) > 3, '满油门 3 s 至少开出 3 m')
  const me = inst.group.userData.battleState().me
  assert.ok(Math.abs(after.x - pool.x - me.x) < 0.01 && Math.abs(after.z - pool.z - me.z) < 0.01)
  assert.ok(inst.interact(), '乘坐段 F 归开炮')
  assert.match(inst.hud().prompt, /开炮|中 /)
  // 跑完整段：回港阶段不再要轴
  while (inst.group.userData.battleState().phase !== 'home') inst.step(1 / 30, (t += 1 / 30))
  assert.equal(inst.steer(), null)
  while (inst.group.userData.battleState().T < LASER_RUN - 0.2) inst.step(1 / 30, (t += 1 / 30))
  // 让自己第一：直接改分（结算口径另有纯逻辑测）
  const hits = inst.group.userData.battleState().hits
  now = { id: mod.id, stage: 'landed', slot: 5 }
  inst.step(1 / 30, (t += 1 / 30))
  assert.equal(inst.busy(), false)
  assert.equal(inst.steer(), null)
  assert.equal(laserHelm.pose, null)
  assert.equal(battleMesh.visible, false)
  const toast = inst.takeToast()
  assert.match(toast, /^命中 \d+ · 第 \d 名/)
  const last = inst.group.userData.battleState().last
  assert.equal(last.hits, hits[5])
  const ach = JSON.parse(store.get('mld.tickets.v1') ?? '{"ach":[]}').ach
  assert.equal(ach.includes(ACH_ID), last.captain)
  // landed 后 F 交回乘坐流程（插件不接）
  assert.equal(inst.interact(), false)
  inst.dispose()
  assert.equal(laserHelm.pose, null)
})

test('预算：对战件一网格，桌面 ≤ 1.5k△、移动 ≤ 0.8k△', () => {
  for (const tier of ['desktop', 'mobile']) {
    const inst = mod.mount({ tier, player: { x: 0, z: 0 }, blocked: () => false, toon: { slot: () => new THREE.MeshBasicMaterial() } })
    const { battle } = inst.group.userData.budget
    assert.equal(battle.dc, 1)
    assert.ok(battle.tri <= (tier === 'mobile' ? 800 : 1500), `${tier} ${battle.tri}`)
    inst.dispose()
  }
})
