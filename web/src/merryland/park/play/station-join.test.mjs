// 12-10 晚 F 排队：排队区里 / 牌坊近处（直线进牌坊不穿栏）按 F 准备排队，之后脚本跟随前人（queueWalk rider + sim capLeft）；
// 排队中 F = 离队；放行起锁定（自动过闸、上座点停 LOAD_SEAT_S 自动上座，F 吞掉不能取消）；到点 F 离座，离座在站台交还。
// free rider（不带 queueWalk）的跟身体走法仍保留测着。
// 另：rider.join 接队首 / 绕行（JoinApproach，NPC 用）+ partRig 动件进运转统计（蹦极绳不在骨列表也算 ridesMovingInView）。
// 运行：node --experimental-strip-types --test web/src/merryland/park/play/station-join.test.mjs
import { register } from 'node:module'
// kit.ts 有无扩展名导入（'../look/time'）、链上有 json 导入：补 .ts 解析与 json 加载（同 dream.castle/castle.test.mjs）
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}`))

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
const { canQueueAt, createFlowSession, CUT_QUIET_S, flowKeyAct, JOIN_NEAR_M, LOAD_SEAT_S, queueJoinLeft, QUEUE_JOG_MPS, SHOVE_QUIET_S } = await import('../flow-session.ts')
const { createPeerHub, PEER_R } = await import('./peers.ts')
const { BUNGEE_JUMP, finishRideLayer, rideMover } = await import('../life/rides.ts')
const { ARCH_OUT_M, AUTO_SEAT_S, createRider, GATE_TAKE_M, makeTrack } = await import('./ride-flow.ts')

const DT = 1 / 60
/** 合成几何：队头 (0, 0)，牌坊 (0, 10) 朝 +z；上客路 (0, 0) → (−2, 0)；站台南栏 z = −1（x −5…5），引道两侧栏 x = ±0.6。 */
const GEO = {
  queue: [[0, 0], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [-2, 0]],
  exitPath: [[-2, 0], [-2, -4]],
  exitGate: [-2, -3],
  walls: [
    { a: [-5, -1], b: [5, -1] },
    { a: [0.6, 0.3], b: [0.6, 9] },
    { a: [-0.6, 0.3], b: [-0.6, 9] },
  ],
}
/** 同 GEO + 排队区：引道带（两栏之间 x ±0.6，z 0.3…10）+ 牌坊盒（z 10…10.5）。 */
const ZGEO = {
  ...GEO,
  queueZones: [
    { x: 0, z: 5.15, yaw: 0, hw: 0.6, hd: 4.85 },
    { x: 0, z: 10.25, yaw: 0, hw: 1, hd: 0.25 },
  ],
}
const QTRACK = makeTrack([...GEO.queue].reverse())
const env = { seat: () => false, ground: () => 1.6, moving: false }
const poseAt = (x, z) => ({ x, y: 1.6, z, yaw: 0 })
/** 能坐的环境：座位 (−2.5, 0.5)，sim 不报运转（moving = null：落座即开、按 rideS 到点）。 */
const seatEnv = {
  seat: out => {
    out.x = -2.5
    out.y = 2
    out.z = 0.5
    out.yaw = 0
    return true
  },
  ground: () => 1.6,
  moving: null,
}

test('queueJoinLeft：排队区里按身体投影返回离队首弧长；站台跟前 / 栏外 / 上座点旁不算', () => {
  assert.ok(Math.abs(queueJoinLeft(ZGEO, QTRACK, 0.2, 4) - 4) < 1e-9)
  assert.ok(Math.abs(queueJoinLeft(ZGEO, QTRACK, -0.3, 9.6) - 9.6) < 1e-9)
  assert.ok(Math.abs(queueJoinLeft(ZGEO, QTRACK, 0.5, 10.3) - 10) < 1e-9, '牌坊盒：投影到队尾')
  assert.equal(queueJoinLeft(ZGEO, QTRACK, -2, -0.5), null, '站台上（上座点旁）')
  assert.equal(queueJoinLeft(ZGEO, QTRACK, 0, -3), null, '站台栏外')
  assert.equal(queueJoinLeft(ZGEO, QTRACK, 1.5, 4), null, '引道栏外（隔栏不算）')
  // 没有 queueZones：离折线 0.9 m 内且过了牌坊半米
  assert.ok(Math.abs(queueJoinLeft(GEO, QTRACK, 0.5, 4) - 4) < 1e-9)
  assert.equal(queueJoinLeft(GEO, QTRACK, 1.2, 4), null)
  assert.equal(queueJoinLeft(GEO, QTRACK, 0, 9.8), null, '牌坊口半米内')
})

test('flowKeyAct：排队中 F = 离队；到点能离座 = 离座；放行后（过闸 / 上座点 / 车上 / 出站）锁定不做事', () => {
  assert.equal(flowKeyAct('queue', false), 'leave')
  for (const st of ['gate', 'load', 'seating', 'ride', 'unseating', 'exit', 'idle']) assert.equal(flowKeyAct(st, true), null, st)
  assert.equal(flowKeyAct('landed', true), 'unseat')
  assert.equal(flowKeyAct('landed', false), null, '车没停稳')
})

test('canQueueAt：排队区里、牌坊 JOIN_NEAR_M 内直线进牌坊不穿栏 → 能 F 排队；栏外 / 站台 / 远处不行', () => {
  assert.equal(canQueueAt(ZGEO, QTRACK, 0.2, 4), true, '引道带里')
  assert.equal(canQueueAt(ZGEO, QTRACK, 0, 12), true, '牌坊正前 2 m')
  assert.equal(canQueueAt(ZGEO, QTRACK, 1.5, 12), true, '牌坊斜前（直线到牌坊外点不穿栏）')
  assert.equal(canQueueAt(ZGEO, QTRACK, 1.5, 9.5), false, '牌坊侧面（直线要斜穿牌坊盒）')
  assert.equal(canQueueAt(ZGEO, QTRACK, 0, 10 + JOIN_NEAR_M + 1.1), false, '离牌坊太远')
  assert.equal(canQueueAt(ZGEO, QTRACK, 1.5, 7.5), false, '引道栏外（直线进牌坊要穿栏）')
  assert.equal(canQueueAt(ZGEO, QTRACK, 0, -3), false, '站台栏外')
})

test('queueWalk rider：排队按队位脚本走、受 setCap 停在前人身后；离队直接回 idle；放行直接自动过闸（不 gateHold）', () => {
  const r = createRider(GEO, { free: true, queueWalk: true })
  assert.ok(r.join(poseAt(0.2, 8), 0, true))
  assert.equal(r.stage, 'queue')
  assert.ok(Math.abs(r.qArc - 8) < 1e-9, `qArc ${r.qArc}`)
  r.setPace(2)
  r.setCap(3)
  for (let i = 0; i < 300; i++) r.step(DT, env)
  assert.ok(Math.abs(r.qArc - 3) < 1e-6, `停在前人身后（capLeft 3）：${r.qArc}`)
  assert.ok(Math.abs(r.pose.x) < 1e-6, '横偏收拢到迷宫中线')
  r.follow(0, 1.6, 6, 0)
  assert.ok(Math.abs(r.qArc - 3) < 1e-6, 'follow 不理（脚本走）')
  r.setCap(-Infinity)
  for (let i = 0; i < 300; i++) r.step(DT, env)
  assert.ok(r.qArc < 1e-6, `前面没人：走到队首 ${r.qArc}`)
  assert.ok(r.admit(0))
  assert.equal(r.gateHold, false, '放行直接自动过闸')
  for (let i = 0; i < 300 && r.stage === 'gate'; i++) r.step(DT, env)
  assert.equal(r.stage, 'load')
  const r2 = createRider(GEO, { free: true, queueWalk: true })
  r2.join(poseAt(0, 6), 0, true)
  assert.ok(r2.leave())
  assert.equal(r2.stage, 'idle', '离队不走回牌坊（原地交还）')
})

test('queueWalk rider：牌坊外按 F 直线走到牌坊外点再走全程迷宫', () => {
  const r = createRider(GEO, { free: true, queueWalk: true })
  assert.ok(r.join(poseAt(0, 13), 0, false))
  assert.ok(Math.abs(r.qArc - 13) < 1e-9, `剩余弧长含走到牌坊外点：${r.qArc}`)
  r.setPace(3)
  for (let i = 0; i < 600; i++) r.step(DT, env)
  assert.ok(r.qArc < 1e-6)
})

test('free rider：排队跟身体（qArc = 身体弧长、step 不脚本走）、离队直接回 idle', () => {
  const r = createRider(GEO, { free: true })
  assert.ok(r.join(poseAt(0.2, 6), 3, true))
  assert.equal(r.stage, 'queue')
  assert.ok(Math.abs(r.qArc - 6) < 1e-9, `qArc ${r.qArc}`)
  r.setSlot(0)
  r.setCap(0.5)
  for (let i = 0; i < 120; i++) r.step(DT, env)
  assert.ok(Math.abs(r.pose.z - 6) < 1e-9 && Math.abs(r.qArc - 6) < 1e-9, '不按队位走')
  r.follow(-0.1, 1.6, 2.5, 0)
  assert.ok(Math.abs(r.qArc - 2.5) < 1e-9)
  assert.ok(Math.abs(r.pose.x + 0.1) < 1e-9, '位姿 = 身体')
  assert.ok(r.leave())
  assert.equal(r.stage, 'idle', '离队不走回牌坊')
})

test('free rider：放行后没到闸前人自己走（gateHold），走到闸前 GATE_TAKE_M 才按跑速自动过闸；上座点不自动上座', () => {
  const r = createRider(GEO, { free: true })
  r.join(poseAt(0, 8), 0, true)
  assert.ok(r.admit(0))
  assert.equal(r.stage, 'gate')
  assert.equal(r.gateHold, true)
  assert.ok(Math.abs(r.headLeft - 8) < 1e-9)
  for (let i = 0; i < 120; i++) r.step(DT, env)
  assert.ok(Math.abs(r.pose.z - 8) < 1e-9, '闸前不脚本走')
  r.follow(0, 1.6, 3, 0)
  assert.equal(r.gateHold, true)
  assert.ok(Math.abs(r.headLeft - 3) < 1e-9)
  r.follow(0, 1.6, GATE_TAKE_M - 0.1, 0)
  assert.equal(r.gateHold, false, '走到闸前交给自动过闸')
  r.setPace(9)
  let n = 0
  while (r.stage === 'gate' && n < 600) {
    r.step(DT, env)
    n++
  }
  assert.equal(r.stage, 'load')
  const len = GATE_TAKE_M - 0.1 + 2
  assert.ok(n * DT <= len / 9 + 3 * DT, `自动段 ${len.toFixed(2)} m 用了 ${(n * DT).toFixed(2)} s（不慢于跑速）`)
  for (let i = 0; i < (AUTO_SEAT_S + 1) / DT; i++) r.step(DT, seatEnv)
  assert.equal(r.stage, 'load', '自由走不自动上座（宿主按远近判）')
})

test('free rider：离座起身走线按步速、走到下客站台就 released（不走出口通道）', () => {
  const r = createRider(GEO, { free: true, rideS: 1 })
  r.join(poseAt(0, 0.5), 0, true)
  r.admit(0)
  r.setPace(9)
  for (let i = 0; i < 120 && r.stage === 'gate'; i++) r.step(DT, env)
  assert.ok(r.seat(seatEnv))
  const seen = []
  for (let i = 0; i < 600 && r.stage !== 'landed'; i++) r.step(DT, seatEnv)
  assert.equal(r.stage, 'landed')
  assert.ok(r.unseat(seatEnv))
  for (let i = 0; i < 600 && r.stage !== 'idle'; i++) {
    r.step(DT, seatEnv)
    seen.push(r.stage)
  }
  assert.equal(r.stage, 'idle')
  assert.ok(Math.hypot(r.pose.x + 2, r.pose.z) < 0.05, `交还在下客站台 exitPath[0] (${r.pose.x.toFixed(2)}, ${r.pose.z.toFixed(2)})`)
  assert.ok(seen.length * DT < 2, `起身到交还 ${(seen.length * DT).toFixed(2)} s`)
})

/** 假玩家（ParkPlayer 里 flow-session 用到的那几样）。 */
function fakePlayer(x, z) {
  return {
    x,
    z,
    heading: Math.PI,
    yaw: 0,
    pitch: 0,
    speed: 0,
    concealed: false,
    rideKeys: null,
    cameraFloor: () => 0.5,
    to: null,
    unpuppets: 0,
    puppet(px, pz, face) {
      this.to = { x: px, z: pz, face }
    },
    unpuppet() {
      this.to = null
      this.unpuppets++
    },
    get puppeted() {
      return this.to !== null
    },
    place(px, pz) {
      this.x = px
      this.z = pz
    },
  }
}
/** 假 sim：记 join / leave / drop，playerQueue 按 boardNext 报放行。 */
function fakeSim() {
  return {
    agents: [],
    log: [],
    inQ: false,
    boardNext: false,
    ghost: NaN,
    left: NaN,
    joinQueue(id, left) {
      this.log.push(['join', id, left])
      this.inQ = true
      return 2
    },
    leaveQueue() {
      this.log.push(['leave'])
      this.inQ = false
    },
    playerQueue(left) {
      this.left = left
      if (this.boardNext) {
        this.boardNext = false
        this.inQ = false
        return { id: 'test.ride', boarded: true, ahead: 0, round: 0, etaS: 0, x: 0, z: 0, yaw: 0, seat: 0 }
      }
      return this.inQ ? { id: 'test.ride', boarded: false, ahead: 2, round: 1, etaS: 11.2, x: 0, z: 0, yaw: 0, capLeft: -Infinity } : null
    },
    flowPlayerFree(g) {
      this.ghost = g
    },
    flowPlayerDrop() {
      this.log.push(['drop'])
    },
    passed: -1,
    flowPlayerPassed() {
      const i = this.passed
      this.passed = -1
      return i
    },
    peerSrc: null,
    setQueuePeers(src) {
      this.peerSrc = src
    },
  }
}
function session(px, pz, extra = {}) {
  const player = fakePlayer(px, pz)
  const sim = fakeSim()
  const events = []
  // 地面 = floorAt(0, 0)（合成几何放在园区原点附近，只用来比 x / z）
  const s = createFlowSession({
    projects: [{ spec: { id: 'test.ride', name: '测试', kind: 'ride', cycleS: 20, capacity: 4, entrance: [0, 10] }, geo: ZGEO, cfg: {} }],
    sim,
    player,
    camera: new THREE.PerspectiveCamera(),
    rides: { seatOf: () => false },
    blocked: () => false,
    fastFlow: false,
    onSync: ev => events.push(ev),
    ...extra,
  })
  return { s, player, sim, events }
}
const run = (s, sec) => {
  for (let i = 0; i < Math.round(sec / DT); i++) s.update(DT)
}

test('flow-session：排队区里 / 牌坊前按 F 准备排队（按身体弧长入队、接管）；不按 F 不入队；排队中 F 离队原地交还', () => {
  const { s, player, sim, events } = session(0, -3)
  run(s, 1)
  assert.equal(s.hud(), null, '站台栏外不提示')
  assert.equal(s.interact(), false, '没项目可排：F 不吞')
  player.x = 0.1
  player.z = 7
  run(s, 1)
  assert.equal(s.busy, false, '排队区里不按 F 不自动入队')
  assert.equal(s.hud(), '排队乘坐 · 测试')
  assert.equal(s.touch().act, '排队', '触屏互动键 = 排队')
  assert.equal(s.interact(), true)
  assert.equal(s.busy, true)
  assert.equal(s.state().stage, 'queue')
  assert.ok(Math.abs(sim.log[0][2] - 7) < 1e-6, `入队弧长 ${sim.log[0][2]}`)
  assert.equal(events[0].kind, 'join')
  assert.ok(Math.abs(events[0].arc - 7) < 1e-6)
  assert.equal(player.puppeted, true, '按 F 后接管：自动跟随')
  // 自动沿迷宫往前走（假 sim 不给 capLeft）：sim 收到的弧长跟着变小
  run(s, 1)
  assert.ok(sim.left < 7 - 1, `自动往前走：${sim.left}`)
  assert.ok(Math.abs(player.to.x) < 0.05 && player.to.z < 6, '沿迷宫中线走')
  assert.equal(s.hud(), '离队 · 前面 2 人 · 约 12 秒')
  const t = s.touch()
  assert.equal(t.act, '离队')
  assert.equal(t.free, false, '脚本走：摇杆 / 跑键藏起')
  // F = 离队：原地交还控制
  const at = { ...player.to }
  assert.equal(s.interact(), true)
  assert.equal(s.busy, false)
  assert.deepEqual(sim.log[1], ['leave'])
  assert.equal(events.at(-1).kind, 'leave')
  assert.equal(player.puppeted, false)
  assert.ok(at.z < 6.5)
  // 刚离队 REJOIN_COOL 内不提示
  assert.equal(s.hud(), null)
  // 牌坊外按 F：入队弧长 = 走到牌坊外点 + 全程迷宫
  player.x = 0
  player.z = 12.5
  run(s, 1)
  assert.equal(s.hud(), '排队乘坐 · 测试')
  s.interact()
  assert.ok(Math.abs(sim.log[2][2] - 12.5) < 1e-6, `牌坊外入队弧长 ${sim.log[2][2]}`)
})

test('flow-session：放行起锁定 —— 自动过闸、上座点自动上座，F 不能取消；到点 F 离座、站台交还', () => {
  const { s, player, sim, events } = session(0.1, 6)
  run(s, 0.3)
  s.interact()
  assert.equal(s.state().stage, 'queue')
  run(s, 0.5)
  sim.boardNext = true
  run(s, DT)
  assert.equal(s.state().stage, 'gate')
  assert.equal(events.at(-1).kind, 'admit')
  assert.equal(player.puppeted, true, '放行接着接管')
  assert.ok(sim.ghost > 0, `队首虚位 ${sim.ghost}`)
  assert.equal(s.hud(), '轮到你了 · 测试')
  assert.equal(s.touch().act, null, '锁定：触屏互动键藏起')
  // 锁定：F 吞掉、不离队、不回 idle
  assert.equal(s.interact(), true)
  assert.equal(s.state().stage, 'gate')
  assert.ok(!sim.log.some(e => e[0] === 'leave'), 'F 不能取消')
  let t = 0
  while (s.state().stage === 'gate' && t < 10) {
    s.update(DT)
    t += DT
  }
  assert.equal(s.state().stage, 'load')
  assert.ok(t < 6 / QUEUE_JOG_MPS + 2 / 9 + 0.5, `自动过闸 ${t.toFixed(2)} s`)
  s.interact()
  assert.equal(s.state().stage, 'load', '上座点 F 也不做事（自动上座）')
  run(s, LOAD_SEAT_S + 2 * DT)
  assert.equal(s.state().stage, 'seating', '停 LOAD_SEAT_S 自动上座')
  assert.equal(events.at(-1).kind, 'seat')
  s.interact()
  run(s, DT)
  assert.notEqual(s.state().stage, 'idle', '车上 F 不能取消')
  assert.equal(player.puppeted, true, '车上跟座位')
  // 到点：F 离座 → 起身走到下客站台就交还
  for (let i = 0; i < 120 / DT && s.state().stage !== 'landed'; i++) s.update(DT)
  assert.equal(s.state().stage, 'landed')
  assert.equal(s.touch().act, '离座')
  s.interact()
  for (let i = 0; i < 300 && s.busy; i++) s.update(DT)
  assert.equal(s.busy, false, '站台交还')
  assert.equal(player.puppeted, false)
  assert.equal(events.at(-1).kind, 'release')
  assert.ok(!sim.log.some(e => e[0] === 'drop'), '走完不算放弃')
})

test('flow-session：sim 把人踢出队（重建 / 被顶掉）照离队收尾；排队跟随按 capLeft 停在前人身后', () => {
  const { s, player, sim } = session(0.1, 8)
  run(s, 0.3)
  s.interact()
  const pq = sim.playerQueue.bind(sim)
  sim.playerQueue = left => {
    const q = pq(left)
    return q && !q.boarded ? { ...q, capLeft: 5 } : q
  }
  run(s, 3)
  assert.ok(Math.abs(sim.left - 5) < 0.02, `停在前人身后（capLeft 5）：${sim.left}`)
  sim.inQ = false
  run(s, DT)
  assert.equal(s.busy, false)
  assert.equal(player.puppeted, false)
})

test('同步事件：join / leave 带 queue / arc / x / z / stage / seq / t（leave 清队位、seq 递增）；shared() idle 也给', () => {
  const { s, player, events } = session(0, -3)
  const idle = s.shared()
  assert.equal(idle.stage, 'idle')
  assert.equal(idle.queue, null)
  assert.equal(idle.arc, -1)
  player.x = 0.1
  player.z = 7
  run(s, 0.1)
  s.interact()
  const j = events[0]
  assert.equal(j.kind, 'join')
  assert.equal(j.id, 'test.ride')
  assert.equal(j.queue, 'test.ride')
  assert.equal(j.stage, 'queue')
  assert.ok(Math.abs(j.x - 0.1) < 1e-9 && Math.abs(j.z - 7) < 1e-9)
  assert.ok(Math.abs(j.arc - 7) < 1e-6)
  assert.ok(j.t > 0)
  const sh = s.shared()
  assert.equal(sh.queue, 'test.ride')
  assert.equal(sh.seq, j.seq)
  run(s, 0.1)
  s.interact()
  const l = events.at(-1)
  assert.equal(l.kind, 'leave')
  assert.equal(l.queue, null, '离队清队位')
  assert.equal(l.stage, 'idle')
  assert.equal(l.arc, -1)
  assert.ok(l.seq > j.seq, 'seq 单调递增')
  assert.ok(l.t >= j.t)
  assert.equal(s.shared().queue, null)
})

test('onCrowd cut：sim 报玩家越过 NPC 发一次（带队 id / NPC 下标与位置 / 玩家弧长）；同一 NPC 2 s 内来回只发一次，安静 2 s 后再越过再发', () => {
  const crowd = []
  const { s, player, sim } = session(0, -3, { onCrowd: ev => crowd.push(ev) })
  sim.agents = [{ x: 0.2, z: 5.5, activity: 'queue', target: 'test.ride' }, { x: 0.1, z: 4, activity: 'queue', target: 'test.ride' }]
  player.x = 0.1
  player.z = 6
  run(s, 0.1)
  s.interact()
  sim.passed = 0
  run(s, DT)
  assert.equal(crowd.length, 1)
  const c0 = crowd[0]
  assert.deepEqual([c0.kind, c0.queue, c0.npc, c0.x, c0.z], ['cut', 'test.ride', 0, 0.2, 5.5])
  assert.ok(c0.arc > 5 && c0.arc <= 6 && c0.t > 0, `arc ${c0.arc}`)
  // 来回：1 s 后又越过同一人 → 不发；别的人照发
  run(s, 1)
  sim.passed = 0
  run(s, DT)
  sim.passed = 1
  run(s, DT)
  assert.deepEqual(crowd.map(e => e.npc), [0, 1])
  // 每次越过重新计时：再 1.5 s 越过同一人（离第一次 2.5 s、离上次 1.5 s）→ 仍不发
  run(s, 1.5)
  sim.passed = 0
  run(s, DT)
  assert.equal(crowd.length, 2)
  // 安静 CUT_QUIET_S 后再越过 → 发
  run(s, CUT_QUIET_S + 0.1)
  sim.passed = 0
  run(s, DT)
  assert.equal(crowd.length, 3)
  assert.equal(crowd[2].npc, 0)
})

test('onCrowd shove：挤到 NPC（solid 命中）且玩家在走才发（最近那个 NPC / 所在队 / 速度 / 推开量），同一 NPC 1.5 s 节流；站着不发', () => {
  const crowd = []
  const peers = createPeerHub()
  const { s, player, sim } = session(20, 20, { onCrowd: ev => crowd.push(ev), peers })
  sim.agents = [{ x: 20.6, z: 20, activity: 'walk' }, { x: 25, z: 20, activity: 'queue', target: 'x' }, { x: 20.2, z: 20.5, activity: 'queue', target: 'test.ride' }]
  const out = { x: 0, z: 0 }
  // 站着被蹭：不发
  player.speed = 0
  out.x = 19.95
  out.z = 20
  peers.solid(20, 20, 0.32, out, true)
  run(s, DT)
  assert.equal(crowd.length, 0)
  // 走着挤：发给最近的 NPC（2 号，在排队）
  player.speed = 1.65
  out.x = 19.9
  out.z = 19.8
  peers.solid(20.1, 20.3, 0.32, out, true)
  run(s, DT)
  assert.equal(crowd.length, 1)
  const e = crowd[0]
  assert.equal(e.kind, 'shove')
  assert.equal(e.npc, 2)
  assert.equal(e.queue, 'test.ride')
  assert.equal(e.speed, 1.65)
  assert.ok(Math.abs(e.push - Math.hypot(0.2, 0.5)) < 1e-9)
  // 节流：1 s 内再挤同一人不发；SHOVE_QUIET_S 后再发
  run(s, 1)
  peers.solid(20.1, 20.3, 0.32, out, true)
  run(s, DT)
  assert.equal(crowd.length, 1)
  run(s, SHOVE_QUIET_S)
  peers.solid(20.1, 20.3, 0.32, out, true)
  run(s, DT)
  assert.equal(crowd.length, 2)
  // 没命中 NPC（solid 没报）不发
  run(s, SHOVE_QUIET_S + 0.1)
  run(s, DT)
  assert.equal(crowd.length, 2)
})

test('peers：真人只挡不推（本机玩家推出 r + 0.32 圆、真人坐标不动）、车上的不挡；没接 = 原样；flow-session 把名单交给 sim', () => {
  const list = [{ id: 'b', x: 1, z: 0, queue: null, arc: -1, stage: 'idle', seq: 1, t: 0 }, { id: 'c', x: 5, z: 0, queue: null, arc: -1, stage: 'ride', seq: 1, t: 0 }]
  const hub = createPeerHub(() => list)
  const out = { x: 0, z: 0 }
  assert.equal(hub.solid(0.6, 0, 0.32, out, false), true)
  assert.ok(Math.abs(Math.hypot(out.x - 1, out.z) - (0.32 + PEER_R)) < 1e-9, `推出到 ${out.x}`)
  assert.ok(out.x < 1, '挡在真人这一侧')
  assert.deepEqual([list[0].x, list[0].z], [1, 0], '真人不动')
  assert.equal(hub.solid(5.1, 0, 0.32, out, false), false, '车上的真人不挡')
  // 先被 NPC 推过：从 out 接着算
  out.x = 0.8
  out.z = 0.05
  assert.equal(hub.solid(0.7, 0, 0.32, out, true), true)
  assert.ok(Math.hypot(out.x - 1, out.z) >= 0.32 + PEER_R - 1e-9)
  // 没接联机：原样返回 NPC 结果
  const none = createPeerHub()
  out.x = 3
  out.z = 4
  assert.equal(none.solid(1, 2, 0.32, out, false), false)
  assert.deepEqual([out.x, out.z], [1, 2])
  assert.equal(none.list().length, 0)
  // flow-session：名单函数包成 hub，交给 sim
  const { s, sim } = session(0, -3, { peers: () => list })
  assert.equal(s.peers.list(), list)
  assert.equal(sim.peerSrc(), list)
  const { s: s2, sim: sim2 } = session(0, -3)
  assert.equal(s2.peers.list().length, 0, '没接 = 空表')
  assert.equal(sim2.peerSrc().length, 0)
})

test('listen：多个订阅方都收到同一批 sync / crowd 事件，退订后不再收', () => {
  const { s, player, sim } = session(0, -3)
  const a = []
  const b = []
  const offA = s.listen({ sync: ev => a.push(ev.kind), crowd: ev => a.push(ev.kind) })
  s.listen({ sync: ev => b.push(ev.kind) })
  sim.agents = [{ x: 0.2, z: 5.5, activity: 'queue', target: 'test.ride' }]
  player.x = 0.1
  player.z = 6
  run(s, 0.1)
  s.interact()
  sim.passed = 0
  run(s, DT)
  assert.deepEqual(a, ['join', 'cut'])
  assert.deepEqual(b, ['join'])
  offA()
  s.interact()
  assert.deepEqual(a, ['join', 'cut'])
  assert.deepEqual(b, ['join', 'leave'])
})

test('rider.join 栏内接队首：从原地走到队首（不回牌坊），离队走回原地', () => {
  const r = createRider(GEO, {})
  const via = [[-1, 1]]
  assert.ok(r.join(poseAt(-3, 2), 0, false, { via, head: true }))
  const L = makeTrack([[-3, 2], ...via, [0, 0]]).len
  assert.ok(Math.abs(r.qArc - L) < 1e-6)
  for (let i = 0; i < 600; i++) r.step(DT, env)
  assert.equal(r.stage, 'queue')
  assert.ok(Math.hypot(r.pose.x, r.pose.z) < 1e-6, `停在队首 (${r.pose.x}, ${r.pose.z})`)
  assert.ok(r.admit(0))
  for (let i = 0; i < 600 && r.stage === 'gate'; i++) r.step(DT, env)
  assert.equal(r.stage, 'load')

  const r2 = createRider(GEO, {})
  r2.join(poseAt(-3, 2), 0, false, { via, head: true })
  for (let i = 0; i < 60; i++) r2.step(DT, env)
  assert.ok(r2.leave())
  for (let i = 0; i < 600 && r2.stage === 'leaving'; i++) r2.step(DT, env)
  assert.equal(r2.stage, 'idle')
  assert.ok(Math.hypot(r2.pose.x + 3, r2.pose.z - 2) < 1e-6, '走回原地')
})

test('rider.join 栏外绕行：先走 via 再到牌坊外点、走全程迷宫', () => {
  const r = createRider(GEO, {})
  const via = [[4, -3], [4, 11]]
  assert.ok(r.join(poseAt(0, -3), 0, false, { via }))
  const out = [0, 10 + ARCH_OUT_M]
  const qOnly = makeTrack([out, [0, 10], [0, 0]]).len
  const L = makeTrack([[0, -3], ...via, out]).len
  assert.ok(Math.abs(r.qArc - (L + qOnly)) < 1e-6)
  let maxX = 0
  for (let i = 0; i < 3000; i++) {
    r.step(DT, env)
    maxX = Math.max(maxX, r.pose.x)
  }
  assert.ok(maxX > 3.9, '沿 via 绕到 x = 4')
  assert.ok(Math.hypot(r.pose.x, r.pose.z) < 1e-6, '最后到队首')
})

test('rideMover：partRig 动件在视锥内且在运转 → movingInView 有它', () => {
  const b = {}
  rideMover(b, 'bungee', (_t, out) => {
    out.set(0, 5, -30)
    return 8
  })
  const layer = finishRideLayer(b, {})
  const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 500)
  cam.position.set(0, 5, 0)
  cam.lookAt(0, 5, -1)
  cam.updateMatrixWorld()
  const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
  const set = new Set()
  layer.movingInView(fr, BUNGEE_JUMP + 1, new THREE.Vector3(), set)
  assert.deepEqual([...set], ['bungee'])
  set.clear()
  layer.movingInView(fr, 0.5, new THREE.Vector3(), set)
  assert.equal(set.size, 0, '停站不算')
  layer.movingInView(fr, BUNGEE_JUMP + 1, new THREE.Vector3(0, 0, 80), set)
  assert.equal(set.size, 0, '在身后不算')
})
