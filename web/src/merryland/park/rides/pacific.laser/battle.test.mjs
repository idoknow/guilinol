// 镭射战船 V2 对战单测：命中判定、计分与名次、NPC 驾驶不出池、回港交还、插件接线（busy / 轴 / F / 结算 / 成就）。
import {register} from 'node:module'
register(
  `data:text/javascript,${encodeURIComponent(`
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
}`)}`,
)

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

const store = new Map()
globalThis.localStorage = {
  getItem: k => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
}

const B = await import('./battle.ts')
const {BOAT_R, R_IN, RANGE, ISLAND_R, aim, berth, bgBoatAt, createBattle, wallR} = B
const {LASER_CAPACITY, LASER_FLEET, LASER_RUN, laserHelm} = await import('./seat.ts')
const {laserPose} = await import('../../lands/pacific/boats.ts')
const {MLD_SITES} = await import('../../../contract.ts')
const {default: mod, ACH_ID, STEER_WORD} = await import('./index.ts')
const pool = MLD_SITES.laserPool

const boat = (x, z, yaw = 0) => ({
  x,
  z,
  yaw,
  v: 0,
  kx: 0,
  kz: 0,
  spin: 0,
  hits: 0,
  cool: 0,
  stun: 0,
  wob: 0,
  acc: 1,
  target: -1,
  retarget: 0,
  start: 0,
})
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
  const b = createBattle({slot: 3, fleet: 12, seed: 5})
  const still = {x: 0, y: 0}
  b.step(0.5, 0.5, still)
  assert.equal(b.phase(), 'launch')
  assert.equal(b.fire(), 'off')
  while (b.T < B.FIRE_T + 0.1) b.step(1 / 30, b.T, still)
  assert.equal(b.phase(), 'fight')
  b.boats.forEach((x, j) => {
    // 别的船都挪到东岸，免得挡在弹道上
    Object.assign(x, {cool: 99, hits: 0, stun: 0, wob: 0, x: 9, z: -6 + j * 2.2})
  })
  const me = b.boats[3]
  me.cool = 0
  Object.assign(me, {x: -9, z: -4, yaw: 0})
  Object.assign(b.boats[4], {x: -9, z: 2})
  assert.equal(b.fire(), 'hit')
  assert.equal(me.hits, 1)
  assert.ok(b.boats[4].stun > 0 && b.boats[4].wob > 0)
  assert.equal(b.shots.at(-1).to, 4)
  assert.equal(b.fire(), 'cool')
  assert.deepEqual(b.result(), {hits: 1, rank: 1, captain: true})
  b.boats[5].hits = 1
  assert.deepEqual(b.result(), {hits: 1, rank: 1, captain: true}, '同分并列第一')
  b.boats[5].hits = 3
  assert.deepEqual(b.result(), {hits: 1, rank: 2, captain: false})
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
    const b = createBattle({slot: 0, fleet, seed: 42})
    let fired = 0
    let missed = 0
    const seen = new Set()
    let t = 100
    // 玩家满油门右满舵一路顶边
    const axis = {x: 0.4, y: 1}
    for (; b.phase() !== 'home'; t += 1 / 60) {
      b.step(1 / 60, t, axis)
      for (const s of b.shots)
        if (!seen.has(s)) {
          seen.add(s)
          fired++
          if (s.to < 0) missed++
        }
      for (const x of b.boats) {
        const r = radius(x)
        assert.ok(r >= R_IN - 1e-6, `上岛 r=${r}`)
        assert.ok(r <= wallR(ang(x)) + 1e-6, `出池 r=${r}`)
      }
      for (let i = 0; i < b.boats.length; i++)
        for (let j = i + 1; j < b.boats.length; j++) {
          const d = Math.hypot(b.boats[i].x - b.boats[j].x, b.boats[i].z - b.boats[j].z)
          assert.ok(d > 2 * BOAT_R - 0.6, `船叠船 ${d}`)
        }
    }
    const npcHits = b.boats.slice(1).reduce((n, x) => n + x.hits, 0)
    assert.ok(fired >= 8 && npcHits >= 3, `fired ${fired} npcHits ${npcHits}`)
    assert.ok(missed >= 2, `NPC 有命中率，不该百发百中（missed ${missed}）`)
    // 背景艇同式
    const L = {...pool, boats: fleet, departedAt: -Infinity}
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
  const b = createBattle({slot: 2, fleet: 12, seed: 9})
  let t = 0
  const axis = {x: -0.6, y: 1}
  while (b.phase() !== 'home') {
    t += 1 / 30
    b.step(1 / 30, t, axis)
  }
  let prev = b.boats.map(x => ({x: x.x, z: x.z}))
  while (b.T < LASER_RUN - 0.05) {
    t += 1 / 30
    b.step(1 / 30, t, axis)
    b.boats.forEach((x, i) => {
      assert.ok(Math.hypot(x.x - prev[i].x, x.z - prev[i].z) < 0.6, '回港一帧挪太远')
      assert.ok(radius(x) >= R_IN - 1e-6 && radius(x) <= wallR(ang(x)) + 1e-6)
    })
    prev = b.boats.map(x => ({x: x.x, z: x.z}))
  }
  assert.equal(b.phase(), 'still')
  const L = {...pool, boats: 12, departedAt: 0}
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
  let now = {id: null, stage: 'idle', slot: 0}
  const player = {x: pool.x, z: pool.z}
  const inst = mod.mount({
    tier: 'desktop',
    player,
    blocked: () => true,
    toon: {slot: () => new THREE.MeshBasicMaterial()},
    ride: () => now,
  })
  const battleMesh = inst.group.children[1]
  assert.equal(battleMesh.visible, false)
  assert.equal(inst.busy(), false)
  assert.equal(inst.steer(), null)
  // 别的项目在乘坐段：不接
  now = {id: 'pacific.surf', stage: 'ride', slot: 1}
  inst.step(1 / 30, 1)
  assert.equal(inst.busy(), false)
  assert.equal(laserHelm.pose, null)
  // 本项目排队中：不接
  now = {id: mod.id, stage: 'queue', slot: 5}
  inst.step(1 / 30, 1)
  assert.equal(inst.busy(), false)

  now = {id: mod.id, stage: 'ride', slot: 5}
  let t = 10
  inst.step(1 / 30, t)
  assert.ok(inst.busy())
  assert.equal(inst.steer(), STEER_WORD)
  assert.ok(laserHelm.pose)
  assert.ok(battleMesh.visible)
  const st0 = inst.group.userData.battleState()
  assert.equal(st0.slot, 5)
  // 片区 laserPose 读到的就是对战位姿（座位 / 船体同源）
  const L = {...pool, boats: 12, departedAt: t}
  const m = new THREE.Matrix4()
  const before = new THREE.Vector3().setFromMatrixPosition(laserPose(L, t, 5, m))
  for (let k = 0; k < 90; k++) {
    inst.axis(0, 1)
    t += 1 / 30
    inst.step(1 / 30, t)
  }
  const after = new THREE.Vector3().setFromMatrixPosition(laserPose(L, t, 5, m))
  assert.ok(before.distanceTo(after) > 3, '满油门 3 s 至少开出 3 m')
  const me = inst.group.userData.battleState().me
  assert.ok(Math.abs(after.x - pool.x - me.x) < 0.01 && Math.abs(after.z - pool.z - me.z) < 0.01)
  assert.ok(inst.interact(), '乘坐段 F 归开炮')
  assert.match(inst.hud().prompt, /开炮|中 /)
  // 跑完整段：回港阶段不再要轴
  while (inst.group.userData.battleState().phase !== 'home') {
    t += 1 / 30
    inst.step(1 / 30, t)
  }
  assert.equal(inst.steer(), null)
  while (inst.group.userData.battleState().T < LASER_RUN - 0.2) {
    t += 1 / 30
    inst.step(1 / 30, t)
  }
  // 让自己第一：直接改分（结算口径另有纯逻辑测）
  const hits = inst.group.userData.battleState().hits
  now = {id: mod.id, stage: 'landed', slot: 5}
  t += 1 / 30
  inst.step(1 / 30, t)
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

// ── V3 爽感件 ────────────────────────────────────────────────────────────

const still = {x: 0, y: 0}
const toFight = (b, dt = 1 / 30) => {
  while (b.phase() === 'launch') b.step(dt, b.T, still)
}
/** 把除 except 外的船都挪到东岸冻住（start 极大 = NPC 不驾驶不开炮），免得挡弹道 / 抢道具。 */
const park = (b, except) =>
  b.boats.forEach((x, j) => {
    if (j === except) return
    Object.assign(x, {
      cool: 99,
      hits: 0,
      stun: 0,
      wob: 0,
      x: 9,
      z: -6 + j * 2.2,
      v: 0,
      kx: 0,
      kz: 0,
      spin: 0,
      start: 1e9,
      retarget: 99,
    })
  })
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a))

test('V3 常量与初始字段：更快手感、新字段全零默认、loadout 开局满能 / 三叉', () => {
  assert.equal(B.VMAX, 4.4)
  assert.equal(B.PLAYER_COOL, 0.45)
  assert.equal(B.ERUPT_T, 17.5)
  assert.equal(B.VOLCANO_MAX_HP, 5)
  assert.equal(B.BOOST_COOL, 4.2)
  assert.equal(B.BOOST_DUR, 1.1)
  assert.equal(B.OVERDRIVE_RANGE, 22)
  const b = createBattle({slot: 0, fleet: 12, seed: 3})
  const me = b.boats[0]
  for (const k of [
    'roll',
    'pitch',
    'recoil',
    'boostT',
    'boostCool',
    'charge',
    'tripleT',
    'shield',
    'combo',
    'comboT',
    'maxCombo',
    'score',
    'overdriveHits',
    'volcanoKills',
    'pickups',
    'bounties',
    'hitFlash',
  ])
    assert.equal(me[k], 0, k)
  assert.equal(b.erupting, false)
  assert.equal(b.volcanoHp, 5)
  assert.deepEqual(b.pickups, [])
  assert.equal(b.boost(), false, '出码头前不能冲刺')
  assert.equal(b.overdrive(), false, '没能量不能放大会')
  const lo = createBattle({
    slot: 2,
    fleet: 12,
    seed: 3,
    loadout: {startOverdrive: true, startTriple: true, bountyBet: true},
  })
  assert.equal(lo.boats[2].charge, 100)
  assert.equal(lo.boats[2].tripleT, 12)
  assert.equal(lo.boats[0].charge, 0, '神装只给玩家')
  assert.equal(lo.summary().bountyBet, true)
})

test('涡轮冲刺：1.8×VMAX、冷却 4.2s、撞飞眩晕对方 +150 分 +20 充能、ram 事件', () => {
  const b = createBattle({slot: 0, fleet: 12, seed: 23})
  toFight(b)
  park(b, 0)
  const me = b.boats[0]
  Object.assign(me, {x: -7.5, z: -5, yaw: 0, v: 0, cool: 99, stun: 0})
  const victim = b.boats[1]
  Object.assign(victim, {x: -7.5, z: -2.4, v: 0, cool: 99, stun: 0})
  assert.equal(b.boost(), true)
  assert.ok(Math.abs(me.boostT - B.BOOST_DUR) < 1e-9)
  assert.ok(Math.abs(me.boostCool - B.BOOST_COOL) < 1e-9)
  assert.equal(b.boost(), false, '冷却中不能再冲')
  let maxV = 0
  let rammed = false
  for (let k = 0; k < 90 && !rammed; k++) {
    b.step(1 / 60, b.T, {x: 0, y: 1})
    maxV = Math.max(maxV, me.v)
    rammed = me.score >= 150
  }
  assert.ok(rammed, '冲刺应撞到正前方船')
  assert.ok(maxV > B.VMAX, `冲刺极速 ${maxV} 应超 VMAX`)
  assert.ok(victim.stun > 0 && victim.hitFlash > 0, '被撞飞眩晕')
  assert.ok(me.charge >= 20)
  const evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'boost' && e.boat === 0))
  assert.ok(evs.some(e => e.type === 'ram' && e.boat === 0 && e.victim === 1))
  while (b.T < 4) b.step(1 / 30, b.T, still)
  assert.equal(me.boostT, 0, '冲刺 1.1s 后结束')
  assert.equal(b.boost(), false, '4.2s 冷却没好')
  while (me.boostCool > 0) b.step(1 / 30, b.T, still)
  assert.equal(b.boost(), true, '冷却好了能再冲')
})

test('三叉散射：一次 3 束全命中算 hit、连击加成计分、后坐力与衰减', () => {
  const b = createBattle({slot: 0, fleet: 12, seed: 31, loadout: {startTriple: true}})
  toFight(b)
  park(b, 0)
  const me = b.boats[0]
  Object.assign(me, {
    x: -8,
    z: -4,
    yaw: 0,
    cool: 0,
    stun: 0,
    hits: 0,
    score: 0,
    charge: 0,
    combo: 0,
    comboT: 0,
    maxCombo: 0,
  })
  Object.assign(b.boats[1], {x: -9.15, z: 2})
  Object.assign(b.boats[2], {x: -8, z: 2})
  Object.assign(b.boats[3], {x: -6.85, z: 2})
  const n0 = b.shots.length
  assert.equal(b.fire(), 'hit')
  assert.equal(me.hits, 3, '三束各计一次命中')
  assert.equal(me.score, 100 + 125 + 150, '连击 1/2/3 加成')
  assert.equal(me.combo, 3)
  assert.equal(me.maxCombo, 3)
  assert.equal(me.charge, 72)
  assert.equal(me.recoil, 1)
  const added = b.shots.slice(n0)
  assert.equal(added.length, 3)
  assert.ok(added.every(s => s.kind === 'triple'))
  assert.equal(b.fire(), 'cool')
  b.step(0.5, b.T, still)
  assert.ok(me.recoil < 1, '后坐力指数衰减')
  assert.ok(me.comboT > 0)
  for (let k = 0; k < 50; k++) b.step(0.1, b.T, still)
  assert.equal(me.combo, 0, '连击 4.5s 不续就断')
  assert.equal(me.maxCombo, 3, '最高连击保留')
})

test('海神金盾：抵消被击中眩晕、震退 4.5m 内敌船、盾破后下一发正常眩晕', () => {
  const b = createBattle({slot: 0, fleet: 12, seed: 11})
  toFight(b)
  park(b, 0)
  const me = b.boats[0]
  Object.assign(me, {x: -9, z: -4, yaw: 0, shield: 1, cool: 99})
  const npc = b.boats[1]
  Object.assign(npc, {x: -9, z: 2, yaw: Math.PI, cool: 0, stun: 0, acc: 1, start: 0, target: 0, retarget: 99, v: 0})
  const near = b.boats[2]
  Object.assign(near, {x: -6.5, z: -3, stun: 0})
  b.step(1 / 60, b.T, still)
  assert.equal(npc.hits, 1, 'NPC 对准了应开炮命中')
  assert.equal(me.shield, 0)
  assert.equal(me.stun, 0, '金盾抵消眩晕')
  assert.equal(me.hitFlash, 1)
  assert.equal(me.charge, 14, '被击中充能')
  assert.ok(near.stun > 0, '4.5m 内敌船被反震')
  assert.ok(Math.hypot(near.kx, near.kz) > 1, '反震击退')
  let evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'shieldBreak' && e.boat === 0))
  npc.cool = 0
  me.stun = 0
  b.step(1 / 60, b.T, still)
  assert.ok(me.stun > 0, '盾破后正常眩晕')
  evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'gotHit' && e.boat === 0))
})

test('太阳神超载巨炮：22m 穿透多船、岛仍阻挡、charge 归零、overdrive 事件', () => {
  const b = createBattle({slot: 0, fleet: 12, seed: 41, loadout: {startOverdrive: true}})
  toFight(b)
  park(b, 0)
  const me = b.boats[0]
  Object.assign(me, {x: -7, z: -6, yaw: 0, cool: 0, stun: 0})
  Object.assign(b.boats[1], {x: -7, z: -2})
  Object.assign(b.boats[2], {x: -7, z: 1})
  Object.assign(b.boats[3], {x: -7, z: 4})
  assert.equal(b.overdrive(), true)
  assert.equal(me.charge, 0)
  assert.equal(me.hits, 3, '穿透三艘')
  assert.equal(me.score, 750)
  assert.equal(me.overdriveHits, 3)
  for (const j of [1, 2, 3]) assert.ok(b.boats[j].stun > 0, `船 ${j} 被强击退眩晕`)
  const shot = b.shots.at(-1)
  assert.equal(shot.kind, 'overdrive')
  assert.equal(shot.to, 1)
  assert.ok(Math.abs(shot.bx - (-7 + 0)) < 1e-6 && Math.abs(shot.bz - (-6 + B.OVERDRIVE_RANGE)) < 1e-6)
  const evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'overdrive' && e.boat === 0 && e.hits === 3))
  assert.equal(b.overdrive(), false, '能量不够放不出')
  // 岛挡：正对火山岛打，岛后的船不受伤
  park(b, 0)
  Object.assign(me, {x: -8, z: 0, yaw: Math.PI / 2, charge: 100, cool: 0, stun: 0, hits: 0})
  Object.assign(b.boats[4], {x: 8, z: 0, stun: 0})
  assert.equal(b.overdrive(), true)
  assert.equal(me.hits, 0, '岛后的船打不到')
  assert.equal(b.boats[4].stun, 0)
  assert.equal(b.shots.at(-1).to, -1)
  assert.ok(Math.abs(b.shots.at(-1).bx + B.ISLAND_R) < 1e-6, '弹道停在岛面')
})

test('火山沸腾：17.5s 触发、必刷赏金箱、打核心扣血、击破震退 +600、5s 重生、双倍得分', () => {
  const b = createBattle({slot: 0, fleet: 12, seed: 77})
  toFight(b)
  park(b, 0)
  const me = b.boats[0]
  Object.assign(me, {x: -8, z: 0, yaw: Math.PI / 2, v: 0, cool: 99})
  while (b.T < B.ERUPT_T - 0.1) b.step(1 / 30, b.T, still)
  assert.equal(b.erupting, false)
  while (b.T < B.ERUPT_T + 0.05) b.step(1 / 30, b.T, still)
  assert.equal(b.erupting, true)
  assert.ok(b.eruptK > 0 && b.eruptK <= 1)
  assert.equal(b.volcanoHp, 5)
  assert.ok(
    b.pickups.some(p => p.kind === 'bounty'),
    '沸腾必刷赏金箱',
  )
  let evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'eruptStart'))
  Object.assign(b.boats[1], {x: 5.5, z: 2, cool: 99, stun: 0})
  me.cool = 0
  me.stun = 0
  const s0 = me.score
  assert.equal(b.fire(), 'hit', '沸腾期打岛 = 击中核心')
  assert.equal(b.volcanoHp, 4)
  assert.equal(me.score - s0, 120)
  assert.equal(b.shots.at(-1).kind, 'volcano')
  for (let k = 0; k < 4; k++) {
    me.cool = 0
    me.stun = 0
    assert.equal(b.fire(), 'hit')
  }
  assert.equal(b.volcanoHp, 0)
  assert.equal(me.volcanoKills, 1)
  assert.equal(me.bounties, 2)
  assert.ok(b.volcanoRespawn > 4)
  assert.ok(b.boats[1].stun > 0, '击破震退 7.5m 内船')
  evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'volcanoHit'))
  assert.ok(evs.some(e => e.type === 'volcanoKill' && e.boat === 0))
  const hits0 = me.hits
  me.cool = 0
  assert.equal(b.fire(), 'miss', '核心没了打岛只算 miss')
  assert.equal(me.hits, hits0)
  while (b.volcanoRespawn > 0) b.step(1 / 30, b.T, still)
  assert.equal(b.volcanoHp, 5, '5s 后满血重生')
  // 沸腾期普攻双倍 + crit
  Object.assign(me, {x: -8, z: -4, yaw: 0, cool: 0, stun: 0, combo: 0, comboT: 0})
  Object.assign(b.boats[2], {x: -8, z: 2, cool: 99, stun: 0})
  const s1 = me.score
  assert.equal(b.fire(), 'hit')
  assert.equal(me.score - s1, 200, '沸腾双倍')
  assert.equal(b.shots.at(-1).crit, true)
  assert.ok(me.eruptHits >= 6)
  // 超载直射火山岛扣 3 点
  Object.assign(me, {x: -8, z: 0, yaw: Math.PI / 2, charge: 100, cool: 0, stun: 0})
  Object.assign(b.boats[2], {x: 9, z: 0})
  assert.equal(b.overdrive(), true)
  assert.equal(b.volcanoHp, 2, '超载扣 3 点核心血')
})

test('海面道具：最多 4 个、半径带内避开码头弧、靠近即拾、赏金箱 +400', () => {
  const b = createBattle({slot: 0, fleet: 12, seed: 53})
  toFight(b)
  park(b, 0)
  const me = b.boats[0]
  Object.assign(me, {x: -8, z: 0, yaw: 0, v: 0, cool: 99})
  while (b.pickups.length === 0 && b.T < 12) b.step(1 / 60, b.T, still)
  assert.ok(b.pickups.length >= 1, '对战期应刷道具')
  for (const p of b.pickups) {
    const r = Math.hypot(p.x, p.z)
    assert.ok(r >= 5.6 - 1e-9 && r <= 10.4 + 1e-9, `道具半径 ${r}`)
    assert.ok(Math.abs(wrapA(Math.atan2(p.x, p.z) - B.PIER_A)) > B.PIER_HALF, '避开码头弧')
    assert.ok(r <= wallR(Math.atan2(p.x, p.z)) + 1e-9, '船够得着')
  }
  const p = b.pickups[0]
  Object.assign(me, {x: p.x, z: p.z, v: 0, kx: 0, kz: 0})
  const s0 = me.score
  const c0 = me.charge
  const n0 = me.pickups + me.bounties
  b.step(1 / 60, b.T, still)
  assert.ok(!b.pickups.some(q => q.id === p.id), '拾走后消失')
  assert.equal(me.pickups + me.bounties - n0, 1)
  assert.equal(me.score - s0, p.kind === 'bounty' ? 400 : 80)
  if (p.kind === 'core') assert.equal(me.charge, Math.min(100, c0 + 45))
  if (p.kind === 'triple') assert.ok(me.tripleT > 7)
  if (p.kind === 'shield') assert.equal(me.shield, 1)
  if (p.kind === 'bounty') assert.equal(me.bounties, 1)
  const evs = b.takeEvents()
  assert.ok(evs.some(e => e.type === 'pickup' && e.boat === 0 && e.kind === p.kind && e.id === p.id))
  while (b.T < B.ERUPT_T + 0.1) {
    b.step(1 / 30, b.T, still)
    assert.ok(b.pickups.length <= 4, '最多同存 4 个')
  }
  assert.ok(b.pickups.some(q => q.kind === 'bounty'))
})

test('summary 战报：S+/S/A/B 评级、beatPct、事件流取走即清、result 仍只三键', () => {
  const b = createBattle({slot: 2, fleet: 12, seed: 61, loadout: {bountyBet: true}})
  toFight(b)
  const me = b.boats[2]
  Object.assign(me, {hits: 5, score: 1300, maxCombo: 2, volcanoKills: 0})
  let s = b.summary()
  assert.equal(s.grade, 'S+')
  assert.equal(s.beatPct, 100)
  assert.equal(s.captain, true)
  assert.equal(s.bountyBet, true)
  assert.equal(s.hits, 5)
  assert.equal(s.score, 1300)
  me.score = 100
  assert.equal(b.summary().grade, 'S', '第一名保底 S')
  me.maxCombo = 4
  assert.equal(b.summary().grade, 'S+', '4 连击评 S+')
  me.maxCombo = 0
  me.volcanoKills = 1
  assert.equal(b.summary().grade, 'S+', '击破火山评 S+')
  me.volcanoKills = 0
  me.hits = 1
  me.score = 950
  b.boats[0].hits = 3
  b.boats[1].hits = 2
  b.boats[3].hits = 2
  s = b.summary()
  assert.equal(s.rank, 4)
  assert.equal(s.grade, 'S', '900 分评 S')
  assert.equal(s.beatPct, Math.round(((8 - 4) / 7) * 100))
  me.score = 100
  b.boats[3].hits = 0
  assert.equal(b.summary().grade, 'A', '前三名评 A')
  me.score = 450
  b.boats[3].hits = 5
  assert.equal(b.summary().rank, 4)
  assert.equal(b.summary().grade, 'A', '450 分评 A')
  me.score = 100
  assert.equal(b.summary().grade, 'B')
  for (const x of b.boats) if (x !== me) x.hits = 9
  s = b.summary()
  assert.equal(s.rank, 8)
  assert.equal(s.beatPct, 0)
  assert.equal(s.captain, false)
  assert.deepEqual(Object.keys(b.result()).sort(), ['captain', 'hits', 'rank'])
  me.cool = 0
  me.stun = 0
  b.fire()
  const evs = b.takeEvents()
  assert.ok(evs.length >= 1)
  assert.ok(evs.some(e => e.type === 'fire'))
  assert.deepEqual(b.takeEvents(), [], '取走即清')
  assert.equal(b.events.length, 0)
})

test('预算：对战件一网格，桌面 ≤ 1.5k△、移动 ≤ 0.8k△', () => {
  for (const tier of ['desktop', 'mobile']) {
    const inst = mod.mount({
      tier,
      player: {x: 0, z: 0},
      blocked: () => false,
      toon: {slot: () => new THREE.MeshBasicMaterial()},
    })
    const {battle} = inst.group.userData.budget
    assert.equal(battle.dc, 1)
    assert.ok(battle.tri <= (tier === 'mobile' ? 800 : 1500), `${tier} ${battle.tri}`)
    inst.dispose()
  }
})
