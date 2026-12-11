// IDOK-644 V1 乘坐流程状态机：全路径转移、无瞬移（每帧位移 ≤ 速度上限）、NPC 与玩家同队按先后、大设施装载窗、真实围合几何走全程。
import assert from 'node:assert/strict'
import test from 'node:test'
import { rideMoving } from '../life/ride-phase.ts'
import {
  AUTO_SEAT_S,
  AUTO_UNSEAT_S,
  FLOW_ANIM,
  FLOW_BLEND_MPS,
  FLOW_WALK_MPS,
  PLAYER_RIDER,
  QUEUE_SPACING_M,
  advanceStage,
  bigAdmitDue,
  bookAdmit,
  bookJoin,
  bookMove,
  bookSlot,
  createBook,
  createRider,
  loadWindow,
  makeTrack,
  projectOn,
  trackAt,
  trackTail,
  windowStartAt,
} from './ride-flow.ts'

const DT = 1 / 60
const EPS = 1e-6

/** 合成几何：牌坊在 (0, 10) 朝 +z，队列直线到队头 (0, 0)，上客路到 (0, −5)，出口 (3, −5) → (3, 5) → (8, 5)，闸在 (3, 3)。 */
const GEO = {
  queue: [[0, 0], [0, 4], [1.3, 4], [1.3, 8], [0, 8], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [0, -5]],
  exitPath: [[3, -5], [3, 5], [8, 5]],
  exitGate: [3, 3],
}
/** 座位：绕 (0, −8) 半径 2、高 2 m、1 rad/s 转（线速度 2 m/s）。 */
const SEAT_V = 2
function seatEnv(clock, moving = null) {
  return {
    moving,
    ground: () => 0,
    seat(out) {
      const w = clock.t
      out.x = Math.cos(w) * 2
      out.z = -8 + Math.sin(w) * 2
      out.y = 2
      out.yaw = w
      return true
    },
  }
}

/** 跑一个 rider，记录事件与每帧位移；hook(rider, env, t) 每帧先调（宿主动作）。 */
function run(rider, env, clock, seconds, hook) {
  const log = []
  let px = rider.pose.x
  let py = rider.pose.y
  let pz = rider.pose.z
  for (let i = 0; i < seconds / DT; i++) {
    clock.t += DT
    hook?.(rider, env, clock.t)
    const st = rider.stage
    rider.step(DT, env)
    const d = Math.hypot(rider.pose.x - px, rider.pose.y - py, rider.pose.z - pz)
    log.push({ st, st2: rider.stage, d })
    px = rider.pose.x
    py = rider.pose.y
    pz = rider.pose.z
    if (rider.stage === 'idle' && st !== 'idle') break
  }
  return log
}

/** 无瞬移：走路阶段 ≤ 走速；过渡阶段 ≤ 1.5 × 过渡速 + 座位速度 + 过渡中座位绕行；乘坐 ≤ 座位速度。 */
function assertNoTeleport(log) {
  const walkCap = FLOW_WALK_MPS * DT + EPS
  const blendCap = (FLOW_BLEND_MPS * 1.5 + SEAT_V * 3) * DT + EPS
  const rideCap = SEAT_V * DT * 1.05 + EPS
  for (const [i, f] of log.entries()) {
    const cap = ['queue', 'leaving', 'gate', 'exit'].includes(f.st) && f.st2 !== 'idle' ? walkCap : f.st === 'ride' || f.st === 'landed' ? rideCap : blendCap
    assert.ok(f.d <= cap, `第 ${i} 帧 ${f.st}→${f.st2} 位移 ${f.d.toFixed(4)} > ${cap.toFixed(4)}`)
  }
}

test('转移表：主路径、离队、再坐一轮；非法事件不换阶段', () => {
  const main = ['enter-queue', 'gate-open', 'reach-load', 'seat', 'ride-start', 'ride-end', 'unseat', 'platform', 'exit-gate', 'released']
  let s = 'idle'
  const seen = [s]
  for (const ev of main) {
    s = advanceStage(s, ev)
    assert.ok(s, `idle 主路径在 ${ev} 断了`)
    seen.push(s)
  }
  assert.deepEqual(seen, ['idle', 'queue', 'gate', 'load', 'seating', 'ride', 'landed', 'unseating', 'exit', 'exit', 'idle'])
  assert.equal(advanceStage('queue', 'leave-queue'), 'leaving')
  assert.equal(advanceStage('leaving', 'released'), 'idle')
  assert.equal(advanceStage('landed', 'ride-start'), 'ride')
  // 排队中不能直接上座、乘坐中不能离座、过闸后不能离队、出口里不能回头
  assert.equal(advanceStage('queue', 'seat'), null)
  assert.equal(advanceStage('ride', 'unseat'), null)
  assert.equal(advanceStage('gate', 'leave-queue'), null)
  assert.equal(advanceStage('exit', 'enter-queue'), null)
  assert.equal(advanceStage('idle', 'gate-open'), null)
  for (const ev of main) assert.ok(FLOW_ANIM[ev], `${ev} 没有动画槽`)
})

test('折线轨道：取点、投影、余下折线、零长段', () => {
  const t = makeTrack([[0, 0], [0, 0], [3, 0], [3, 4]])
  assert.equal(t.len, 7)
  const p = trackAt(t, 5)
  assert.deepEqual([p.x, p.z, p.dx, p.dz], [3, 2, 0, 1])
  assert.deepEqual([trackAt(t, 0).dx, trackAt(t, 0).dz], [1, 0])
  const q = projectOn(t, 2, 1)
  assert.ok(Math.abs(q.s - 2) < 1e-9 && Math.abs(q.d - 1) < 1e-9)
  assert.deepEqual(trackTail(t, 1.5), [[1.5, 0], [3, 0], [3, 4]])
})

test('NPC 全程（非大设施）：事件顺序对、全程无瞬移、从出口末点交还', () => {
  const clock = { t: 0 }
  const env = seatEnv(clock)
  const evs = []
  const r = createRider(GEO, { rideS: 18, auto: true, onEvent: ev => evs.push(ev) })
  assert.ok(r.join({ x: 0, y: 0, z: 12, yaw: 0 }, 0))
  run(r, env, clock, 60, (rd, _e, t) => {
    if (rd.stage === 'queue' && rd.gap < 1e-6 && t > 3) rd.admit()
  })
  assert.deepEqual(evs, ['enter-queue', 'gate-open', 'reach-load', 'seat', 'ride-start', 'ride-end', 'unseat', 'platform', 'exit-gate', 'released'])
  assert.equal(r.stage, 'idle')
  assert.ok(Math.hypot(r.pose.x - 8, r.pose.z - 5) < 1e-6, '没停在出口末点')
  // 重跑一遍记每帧位移
  const clock2 = { t: 0 }
  const r2 = createRider(GEO, { rideS: 18, auto: true })
  r2.join({ x: 0, y: 0, z: 12, yaw: 0 }, 0)
  const log = run(r2, seatEnv(clock2), clock2, 60, (rd, _e, t) => {
    if (rd.stage === 'queue' && rd.gap < 1e-6 && t > 3) rd.admit()
  })
  assertNoTeleport(log)
})

test('玩家：F 才上座 / 离座，超时自动；队位前移跟走；离队原路走回起点', () => {
  const clock = { t: 0 }
  const env = seatEnv(clock)
  const r = createRider(GEO, { rideS: 18 })
  r.join({ x: 2, y: 0, z: 12, yaw: 0 }, 5)
  let log = run(r, env, clock, 12)
  assert.equal(r.stage, 'queue')
  // 队位 5：离队头 3.5 m（队头在轨道末端）
  const slot5 = projectOn(makeTrack(GEO.queue), r.pose.x, r.pose.z).s
  assert.ok(Math.abs(slot5 - 5 * QUEUE_SPACING_M) < 1e-6, `队位 5 应在队头后 3.5 m，实际 ${slot5}`)
  r.setSlot(1)
  log = log.concat(run(r, env, clock, 5))
  assert.ok(Math.abs(projectOn(makeTrack(GEO.queue), r.pose.x, r.pose.z).s - QUEUE_SPACING_M) < 1e-6)
  r.admit()
  // 0.7 + 5 m ≈ 3.5 s 走到上座点
  log = log.concat(run(r, env, clock, 4))
  assert.equal(r.stage, 'load')
  assert.ok(Math.hypot(r.pose.x - 0, r.pose.z + 5) < 1e-6, '没停在上座点')
  // 不按 F 就一直站着，到 AUTO_SEAT_S 自动上座
  log = log.concat(run(r, env, clock, AUTO_SEAT_S - 1 - r.stageT))
  assert.equal(r.stage, 'load')
  log = log.concat(run(r, env, clock, 1.5))
  assert.notEqual(r.stage, 'load')
  log = log.concat(run(r, env, clock, 25))
  assert.equal(r.stage, 'landed')
  assert.ok(r.unseat(env), 'F 离座')
  log = log.concat(run(r, env, clock, 30))
  assert.equal(r.stage, 'idle')
  assertNoTeleport(log)

  // 离队：走回 join 起点
  const c2 = { t: 0 }
  const r2 = createRider(GEO, { rideS: 18 })
  r2.join({ x: 2, y: 0, z: 12, yaw: 0 }, 0)
  const l2 = run(r2, seatEnv(c2), c2, 4)
  assert.ok(r2.leave())
  l2.push(...run(r2, seatEnv(c2), c2, 20))
  assert.equal(r2.stage, 'idle')
  assert.ok(Math.hypot(r2.pose.x - 2, r2.pose.z - 12) < 1e-6, '离队没走回起点')
  assertNoTeleport(l2)

  // 已在迷宫里入队：就地上轨，首帧不跳
  const c3 = { t: 0 }
  const r3 = createRider(GEO, { rideS: 18, auto: true })
  r3.join({ x: 0.65, y: 0, z: 8.1, yaw: 0 }, 0)
  const l3 = run(r3, seatEnv(c3), c3, 1)
  assert.ok(l3[0].d < 0.2, `迷宫内入队首帧跳了 ${l3[0].d}`)

  // 玩家到点不离座：AUTO_UNSEAT_S 后自动离座
  const c4 = { t: 0 }
  const r4 = createRider(GEO, { rideS: 18 })
  r4.join({ x: 0, y: 0, z: 12, yaw: 0 }, 0)
  run(r4, seatEnv(c4), c4, 200, (rd, env4) => {
    if (rd.stage === 'queue' && rd.gap < 1e-6) rd.admit()
    if (rd.stage === 'load') rd.seat(env4)
    if (rd.stage === 'landed') assert.ok(rd.stageT <= AUTO_UNSEAT_S + DT * 2)
  })
  assert.equal(r4.stage, 'idle')
})

test('大设施：停稳才能上 / 下座，开动才算发车，停住才到点；不下来就再坐一轮', () => {
  const clock = { t: 0 }
  // 每 20 s：0–5 停稳、5–15 转、15–20 停稳
  const mov = t => (t % 20) >= 5 && (t % 20) < 15
  const env = {
    get moving() {
      return mov(clock.t)
    },
    ground: () => 0,
    seat(out) {
      out.x = 0
      out.z = -8
      out.y = mov(clock.t) ? 2 + Math.sin(clock.t) : 2
      out.yaw = 0
      return true
    },
  }
  const evs = []
  const r = createRider(GEO, { rideS: 18, onEvent: ev => evs.push([ev, Math.round(clock.t * 10) / 10]) })
  r.join({ x: 0, y: 0, z: 11, yaw: 0 }, 0)
  r.admit()
  // 走到上座点：1 + 10 + 2.6 + 5 ≈ 18.6 m / 1.65 ≈ 11.3 s → 转着呢，F 无效
  run(r, env, clock, 12.5)
  assert.equal(r.stage, 'load')
  assert.ok(mov(clock.t))
  assert.equal(r.canSeat(env), false)
  assert.equal(r.seat(env), false)
  // 等到 15 s 停稳 → F
  run(r, env, clock, 15.2 - clock.t)
  assert.ok(r.seat(env))
  run(r, env, clock, 25.2 - clock.t)
  assert.equal(r.stage, 'ride', '25 s 开动应已发车')
  run(r, env, clock, 35.5 - clock.t)
  assert.equal(r.stage, 'landed', '35 s 停住应到点')
  // 不离座：45 s 再开动 → 再坐一轮
  run(r, env, clock, 45.5 - clock.t)
  assert.equal(r.stage, 'ride')
  assert.equal(r.canUnseat(env), false)
  run(r, env, clock, 55.5 - clock.t)
  assert.ok(r.unseat(env))
  run(r, env, clock, 40)
  assert.equal(r.stage, 'idle')
  const names = evs.map(e => e[0])
  assert.deepEqual(names, ['enter-queue', 'gate-open', 'reach-load', 'seat', 'ride-start', 'ride-end', 'ride-start', 'ride-end', 'unseat', 'platform', 'exit-gate', 'released'])
  assert.equal(evs[4][1], 25)
})

test('rider 表：NPC 与玩家同一条队，按到达先后放行', () => {
  const b = createBook()
  assert.equal(bookJoin(b, 0), 0)
  assert.equal(bookJoin(b, 1), 1)
  assert.equal(bookJoin(b, PLAYER_RIDER), 2)
  assert.equal(bookJoin(b, 2), 3)
  assert.equal(bookJoin(b, PLAYER_RIDER), 2, '重复入队保持原队位')
  assert.deepEqual(bookAdmit(b, 2), [0, 1])
  assert.equal(bookSlot(b, PLAYER_RIDER), 0, '前两人上车后玩家到队头')
  assert.equal(bookSlot(b, 2), 1)
  // 玩家后面的 NPC 不能先放
  assert.deepEqual(bookAdmit(b, 1), [PLAYER_RIDER])
  assert.deepEqual(b.gate, [0, 1, PLAYER_RIDER])
  assert.ok(bookMove(b, PLAYER_RIDER, 'gate', 'seated'))
  assert.ok(bookMove(b, PLAYER_RIDER, 'seated', 'platform'))
  assert.ok(bookMove(b, PLAYER_RIDER, 'platform', 'exit'))
  assert.ok(bookMove(b, PLAYER_RIDER, 'exit', null))
  assert.equal(bookMove(b, PLAYER_RIDER, 'exit', null), false)
  assert.deepEqual(b.queue, [2])
  // 中途离队：后面的人前移
  bookJoin(b, 5)
  bookJoin(b, 6)
  assert.ok(bookMove(b, 5, 'queue', null))
  assert.equal(bookSlot(b, 6), 1)
})

test('装载窗：按 ride-phase 时钟；放行的那批走到站台正赶上停稳', () => {
  assert.deepEqual(loadWindow(undefined, 3), { open: true, in: Infinity })
  for (const big of ['pirateShip', 'flyingTower', 'bungee', 'hongtianlei', 'coaster', 'screamSwing']) {
    const walkS = 9
    let lastKey = NaN
    let batches = 0
    // 观察 160 s：过山车 71 s 一班（三圈），130 s 只够一个放行窗
    for (let t = 0; t < 160; t += 0.1) {
      const w = loadWindow(big, t)
      assert.equal(w.open, !rideMoving(big, t))
      if (!bigAdmitDue(big, t, walkS)) continue
      const key = windowStartAt(big, t)
      if (key === lastKey) continue
      lastKey = key
      batches++
      // 到站时停稳（或停稳后等不到 0.3 s 即开窗）
      const arrive = t + walkS
      const ok = !rideMoving(big, arrive) || !rideMoving(big, arrive + 0.3)
      assert.ok(ok, `${big} t=${t.toFixed(1)} 放行，${arrive.toFixed(1)} 到站还在转`)
    }
    assert.ok(batches >= 2, `${big} 160 s 只放了 ${batches} 批`)
  }
})

test('座位上下文：ctx.slot = 放行座位号，stage 依次 seating → ride → landed，rideT 单调递增', () => {
  const clock = { t: 0 }
  const base = seatEnv(clock)
  const seen = []
  const env = {
    moving: null,
    ground: base.ground,
    seat(out, ctx) {
      seen.push({ ...ctx })
      return base.seat(out, ctx)
    },
  }
  const r = createRider(GEO, { rideS: 18, auto: true })
  r.join({ x: 0, y: 0, z: 12, yaw: 0 }, 0)
  run(r, env, clock, 200, rd => {
    if (rd.stage === 'queue' && rd.gap < 1e-6) assert.ok(rd.admit(3))
  })
  assert.equal(r.slot, 3)
  assert.ok(seen.length > 0, '没读座位')
  assert.ok(seen.every(c => c.slot === 3), '座位号没传进去')
  const stages = seen.map(c => c.stage).filter((s, i, l) => i === 0 || l[i - 1] !== s)
  assert.deepEqual(stages, ['seating', 'ride', 'landed'])
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].rideT >= seen[i - 1].rideT - 1e-9, 'rideT 倒退')
  // 不读 ctx 的旧 SeatFn 照样能用（第 4 参可选）
  const r2 = createRider(GEO, { rideS: 18, auto: true })
  r2.join({ x: 0, y: 0, z: 12, yaw: 0 }, 0)
  const ev = run(r2, base, { t: 0 }, 200, rd => {
    if (rd.stage === 'queue' && rd.gap < 1e-6) rd.admit()
  })
  assert.equal(ev.at(-1).st2, 'idle')
  assert.equal(r2.slot, 0)
})

test('真实围合：旋转木马 / 神马影院 / 梦幻城堡 走全程，出口闸顺向过、全程无瞬移', async () => {
  const { getPathQuery } = await import('../core/paths.ts')
  const { legacyQueueId } = await import('../dress/queue-signs.ts')
  const { pathEdgeDist, planQueueMazes } = await import('../dress/queue-maze.ts')
  const { enclosureOneWays, planEnclosures } = await import('../dress/enclosure.ts')
  const { oneWayBlocks } = await import('../../collision.ts')
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions })
  for (const id of ['china.carousel', 'china.shenma', 'dream.castle']) {
    const e = enc.get(id)
    const m = mazes.get(id)
    assert.ok(e && m, `${id} 没有围合`)
    const g = e.gates.find(x => x.kind === 'exit')
    const geo = { queue: e.queue, arch: m.arch, board: e.board, exitPath: e.exitPath, exitGate: [g.x, g.z] }
    const clock = { t: 0 }
    const env = {
      moving: null,
      ground: () => 0,
      seat(out) {
        out.x = e.load[0]
        out.z = e.load[1]
        out.y = 1.5
        out.yaw = 0
        return true
      },
    }
    const evs = []
    const r = createRider(geo, { rideS: 18, auto: true, onEvent: ev => evs.push(ev) })
    const out = { x: m.arch.x + Math.sin(m.arch.yaw) * 2, y: 0, z: m.arch.z + Math.cos(m.arch.yaw) * 2, yaw: 0 }
    r.join(out, 0)
    const ways = enclosureOneWays(e)
    let prev = [r.pose.x, r.pose.z]
    let blocked = 0
    const log = run(r, env, clock, 400, rd => {
      if (rd.stage === 'queue' && rd.gap < 1e-6) rd.admit()
    })
    // 出口段重放查单向闸
    const c2 = { t: 0 }
    const r2 = createRider(geo, { rideS: 18, auto: true })
    r2.join(out, 0)
    run(r2, env, c2, 400, rd => {
      if (rd.stage === 'queue' && rd.gap < 1e-6) rd.admit()
      if (rd.stage === 'exit') {
        const cur = [rd.pose.x, rd.pose.z]
        if (oneWayBlocks({ x: prev[0], z: prev[1] }, { x: cur[0], z: cur[1] }, ways)) blocked++
      }
      prev = [rd.pose.x, rd.pose.z]
    })
    assert.equal(blocked, 0, `${id} 出口脚本被单向闸挡`)
    assert.equal(evs.at(-1), 'released', `${id} 没走完：${evs.join(',')}`)
    assert.ok(evs.includes('exit-gate'), `${id} 没过出口闸`)
    for (const [i, f] of log.entries()) {
      const cap = ['queue', 'leaving', 'gate', 'exit'].includes(f.st) ? FLOW_WALK_MPS * DT + EPS : (FLOW_BLEND_MPS * 1.5) * DT + EPS
      assert.ok(f.d <= cap, `${id} 第 ${i} 帧 ${f.st} 位移 ${f.d.toFixed(4)}`)
    }
  }
})
