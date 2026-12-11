// IDOK-644 后端施工单回归网：第 21 条（长周期流程项目玩家在队照常发车）+ ② 真队伍（零穿模 / 后退保朝向 / 满队不叠人）+ ③ 排队区任意位按 F 就地入队。
// 全用真园区几何（planQueueMazes / planEnclosures / riderGeoOf），玩家侧仿 flow-session 帧序：playerQueue(rider.qArc) → setSlot + setCap → rider.step → sim.step。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PARK } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { MAZE_PITCH_M, MAZE_SLOT_M, MAZE_TURN_M, pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf } from '../dress/enclosure.ts'
import { ARCH_OUT_M, FLOW_WALK_MPS, createRider, makeTrack, projectOn, rideDuration, trackAt } from '../play/ride-flow.ts'
import { createCrowdSim, FLOW_PLAYER_CYCLE_MAX_S } from './sim.ts'
import { inQueueArea } from '../flow-session.ts'

const SEED = 20260644
const DT = 0.1
const FACE = [1, 0]
const GAP_MIN = 0.4

/** 真园区单项目目的地（同 sim-board.test.mjs ride()）：weight 30 快速补队；rounds 放大队位上限；cycleS 放大 = 无玩家时不发车（补队稳态可控）。 */
async function ride(id, rounds = 2, weight = 30, cycleS = 0) {
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  let cfg = {}
  try {
    cfg = (await import(`../rides/${id}/flow.ts`)).default ?? {}
  } catch {}
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows: new Map([[id, cfg]]) })
  const a = attractions.find(x => x.id === id)
  const geo = riderGeoOf(enc.get(id), mazes.get(id))
  const dests = [
    { id, at: a.entrance, weight, kind: 'attraction', queue: geo.queue, capacity: a.capacity, rounds, cycleS: cycleS || a.cycleS, land: a.land, flow: { geo, rideS: rideDuration(a.cycleS) } },
    { id: 'linger', at: [a.entrance[0] + 30, a.entrance[1]], weight: 1, kind: 'linger', land: a.land },
  ]
  return { a, geo, paths, dests, rideS: rideDuration(a.cycleS) }
}

function makeSim(tier, paths, dests) {
  return createCrowdSim({ paths, destinations: dests, tier, seed: SEED, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]] })
}

/** 仿 flow-session 的玩家 rider（眼高 1.6；座位 = 上客路末端，测试只跑到放行所以够用）。 */
function playerRider(geo, rideS) {
  const end = geo.board[geo.board.length - 1]
  const env = {
    moving: null,
    ground: () => 1.6,
    seat(o) {
      o.x = end[0]
      o.y = 1.6
      o.z = end[1]
      o.yaw = 0
      return true
    },
  }
  return { rider: createRider(geo, { rideS }), env }
}

/** 满队人数 = 排队线物理上限（每人 0.7 m），随迷宫按需定道数变：梦幻旅程 3 道 59.7 m → 85 人（原 5 道 67.8 m → 96 人）。 */
const fullQueue = geo => Math.floor(makeTrack([...geo.queue].reverse()).len / MAZE_SLOT_M + 1e-6)

/** 暖场：先在入园口走 30 s，再把镜头对准项目牌坊补队，直到队长够 want 人（超时 fail）。 */
function warmTo(sim, focus, want, id, maxS = 600) {
  const a0 = [MLD_PARK.arrival.x, MLD_PARK.arrival.z]
  for (let k = 0; k < 300; k++) sim.step(DT, a0, 0, FACE)
  for (let k = 0; k < maxS / DT; k++) {
    sim.step(DT, focus, 0, FACE)
    if (sim.queueLength(id) >= want) return
  }
  assert.fail(`${id} ${maxS}s 内队补不到 ${want} 人（现 ${sim.queueLength(id)}）`)
}

/** 队内（已上排队轨道）成员：NPC 按 flowSeat/flowLeft 读，弧长超过轨道全长 = 还在进场路上，不参与队内断言。 */
function queueMembers(sim, id, maxArc) {
  const out = []
  for (let i = 0; i < sim.agents.length; i++) {
    const info = sim.flowSeat(i)
    if (!info || info.id !== id || info.stage !== 'queue') continue
    const arc = sim.flowLeft(i)
    if (arc > maxArc) continue
    out.push({ key: i, arc, x: info.x, z: info.z, yaw: sim.agents[i].yaw })
  }
  return out
}

/** 相邻弧长间距 ≥ 0.40 m（同组 cap 0.42 / 混排 0.55，留浮点余量）。 */
function assertGaps(members, label) {
  const ms = [...members].sort((a, b) => a.arc - b.arc)
  for (let k = 1; k < ms.length; k++) {
    const gap = ms[k].arc - ms[k - 1].arc
    assert.ok(gap >= GAP_MIN - 1e-6, `${label} ${ms[k - 1].key}→${ms[k].key} 弧长间距 ${gap.toFixed(3)} < ${GAP_MIN}`)
  }
}

/** 相邻物理弧长不反超：两帧都在队里的人，相对前后顺序不许翻（放行离队的人不参与）。 */
function assertNoOvertake(prev, members, label) {
  for (const a of members) {
    const pa = prev.get(a.key)
    if (pa === undefined) continue
    for (const b of members) {
      if (a.key >= b.key) continue
      const pb = prev.get(b.key)
      if (pb === undefined) continue
      const d0 = pa - pb
      const d1 = a.arc - b.arc
      assert.ok(!(d0 > 1e-9 && d1 < -1e-9) && !(d0 < -1e-9 && d1 > 1e-9), `${label} ${a.key} 与 ${b.key} 弧长反超（${d0.toFixed(3)} → ${d1.toFixed(3)}）`)
    }
  }
}

/** 后退保朝向：弧长变大（微退让位）时朝向仍沿轨道前向（与队首切向点积 > 0.5），绝不 180° 转身。 */
function assertBackwardFacing(prev, members, tr, label) {
  let backs = 0
  for (const m of members) {
    const p = prev.get(m.key)
    if (p === undefined || m.arc <= p + 1e-4) continue
    backs++
    const pr = projectOn(tr, m.x, m.z)
    const tp = trackAt(tr, pr.s)
    const dot = -Math.sin(m.yaw) * tp.dx - Math.cos(m.yaw) * tp.dz
    assert.ok(dot > 0.5, `${label} ${m.key} 后退时转身（dot=${dot.toFixed(3)}）`)
  }
  return backs
}

/** 等队物理站定：补队后继续走，直到已上轨的人全部站定（flowMoving = false）且够 want 个，返回按弧长排序的成员。 */
function settledMembers(sim, focus, id, maxArc, want, maxS = 600) {
  for (let k = 0; k < maxS / DT; k++) {
    sim.step(DT, focus, 0, FACE)
    const all = queueMembers(sim, id, maxArc)
    const ms = all.filter(m => !sim.flowMoving(m.key)).sort((a, b) => a.arc - b.arc)
    if (ms.length >= want && ms.length === all.length) return ms
  }
  assert.fail(`${id} ${maxS}s 内站定人数到不了 ${want}`)
}

/** 排队区内、离轨道 0.9–2.5 m 的边缘点（纯靠区判定触发，2 参 join 会绕牌坊）：逐区在局部网格里找。 */
function edgePoint(geo, tr) {
  for (const zn of geo.queueZones) {
    const c = Math.cos(zn.yaw)
    const s = Math.sin(zn.yaw)
    for (let u = -zn.hw; u <= zn.hw + 1e-9; u += zn.hw * 0.05) {
      for (let v = -zn.hd; v <= zn.hd + 1e-9; v += zn.hd * 0.05) {
        const x = zn.x + u * c + v * s
        const z = zn.z - u * s + v * c
        if (!inQueueArea(geo, x, z)) continue
        const d = projectOn(tr, x, z).d
        if (d > 0.9 && d < 2.5) return [x, z]
      }
    }
  }
  assert.fail('排队区内找不到离轨道 0.9–2.5 m 的边缘点')
}

for (const tier of ['desktop', 'mobile']) {
  test(`第 21 条 · ${tier}：west.journey 37 人队牌坊入队不插队，≤180 s 放行上车`, async () => {
    assert.equal(FLOW_PLAYER_CYCLE_MAX_S, 60)
    const { geo, paths, dests, rideS } = await ride('west.journey')
    const sim = makeSim(tier, paths, dests)
    const focus = [geo.arch.x, geo.arch.z]
    warmTo(sim, focus, 37, 'west.journey')

    const n0 = sim.queueLength('west.journey')
    const slot = sim.joinQueue('west.journey')
    assert.equal(slot, n0, '牌坊外按 F 必须排队尾（不插队）')

    const { rider, env } = playerRider(geo, rideS)
    assert.equal(rider.join({ x: geo.arch.x, y: 1.6, z: geo.arch.z, yaw: 0 }, slot), true)
    let lastAhead = slot
    let boardT = -1
    for (let k = 0; k < 200 / DT; k++) {
      const q = sim.playerQueue(rider.qArc)
      assert.ok(q && q.id === 'west.journey', '玩家被挤出队')
      if (q.boarded) {
        boardT = k * DT
        break
      }
      assert.ok(q.ahead <= lastAhead, `前面人数只减不增（${lastAhead} → ${q.ahead}）`)
      lastAhead = q.ahead
      rider.setSlot(q.ahead)
      rider.setCap(q.capLeft ?? -Infinity)
      rider.step(DT, env)
      sim.step(DT, focus, 0, FACE)
    }
    assert.ok(boardT >= 0, '200 s 内没轮到玩家')
    assert.ok(boardT <= 180, `玩家 ${boardT.toFixed(1)}s 才放行（> 180 s）`)
  })
}

test('② 真队伍：不同步速 NPC + 玩家连续前移/放行，逐帧弧长不反超、间距 ≥ 0.40 m、后退保朝向', async () => {
  const { geo, paths, dests, rideS } = await ride('europe.kart')
  const sim = makeSim('desktop', paths, dests)
  const focus = [geo.arch.x, geo.arch.z]
  warmTo(sim, focus, 12, 'europe.kart')
  // 不同步速：1.1 / 1.3 / 1.5 / 1.65 m/s 循环指派（自然步速 0.7–1.5 之外的上限也压进来）
  const SPEEDS = [1.1, 1.3, 1.5, 1.65]
  for (let i = 0; i < sim.agents.length; i++) sim.agents[i].speed = SPEEDS[i % SPEEDS.length]

  const tr = makeTrack([...geo.queue].reverse())
  const maxArc = tr.len + ARCH_OUT_M + 1e-6
  const slot = sim.joinQueue('europe.kart')
  assert.ok(slot >= 12)
  const { rider, env } = playerRider(geo, rideS)
  rider.join({ x: geo.arch.x, y: 1.6, z: geo.arch.z, yaw: 0 }, slot)

  let prev = new Map()
  let backs = 0
  let boarded = false
  for (let k = 0; k < 360 / DT; k++) {
    const q = sim.playerQueue(rider.qArc)
    assert.ok(q && q.id === 'europe.kart', '玩家被挤出队')
    if (q.boarded) {
      boarded = true
      rider.admit(q.seat ?? 0)
    } else {
      rider.setSlot(q.ahead)
      rider.setCap(q.capLeft ?? -Infinity)
    }
    rider.step(DT, env)
    sim.step(DT, focus, 0, FACE)

    const members = queueMembers(sim, 'europe.kart', maxArc)
    if (rider.stage === 'queue' && rider.qArc <= maxArc) {
      members.push({ key: 'P', arc: rider.qArc, x: rider.pose.x, z: rider.pose.z, yaw: rider.pose.yaw })
    }
    const label = `kart 帧 ${k}`
    assertGaps(members, label)
    assertNoOvertake(prev, members, label)
    backs += assertBackwardFacing(prev, members, tr, label)
    prev = new Map(members.map(m => [m.key, m.arc]))
    if (boarded && rider.stage !== 'queue') break
  }
  assert.ok(boarded, '360 s 内玩家没轮到上车')
})

test('② 满队溢出：物理满队 + 玩家牌坊外入队，牌坊口不叠人（玩家停在队尾人身后 ≥ 0.40 m）', async () => {
  // cycleS 放大：无玩家时不发车，队单调补满到物理上限；入队后首发被收进 ≥12 s，10 s 窗口恒满队
  const { geo, paths, dests, rideS } = await ride('west.journey', 12, 30, 10000)
  const sim = makeSim('desktop', paths, dests)
  const focus = [geo.arch.x, geo.arch.z]
  const full = fullQueue(geo)
  warmTo(sim, focus, full, 'west.journey')

  const tr = makeTrack([...geo.queue].reverse())
  const maxArc = tr.len + ARCH_OUT_M + 1e-6
  settledMembers(sim, focus, 'west.journey', maxArc, full)
  const slot = sim.joinQueue('west.journey')
  assert.ok(slot >= full)
  const { rider, env } = playerRider(geo, rideS)
  rider.join({ x: geo.arch.x, y: 1.6, z: geo.arch.z, yaw: 0 }, slot)

  let checked = 0
  for (let k = 0; k < 10 / DT; k++) {
    const q = sim.playerQueue(rider.qArc)
    if (!q || q.boarded) break
    rider.setSlot(q.ahead)
    rider.setCap(q.capLeft ?? -Infinity)
    rider.step(DT, env)
    sim.step(DT, focus, 0, FACE)
    if (sim.queueLength('west.journey') < full) break // 发车放走一批，满队窗口结束

    const members = queueMembers(sim, 'west.journey', maxArc)
    if (rider.stage === 'queue') {
      members.push({ key: 'P', arc: rider.qArc, x: rider.pose.x, z: rider.pose.z, yaw: rider.pose.yaw })
      const npcs = members.filter(m => m.key !== 'P')
      const last = npcs.reduce((a, b) => (a.arc > b.arc ? a : b))
      assert.ok(rider.qArc - last.arc >= GAP_MIN - 1e-6, `帧 ${k} 玩家与队尾 NPC 叠人（弧长差 ${(rider.qArc - last.arc).toFixed(3)}）`)
      assert.ok(Math.hypot(rider.pose.x - last.x, rider.pose.z - last.z) >= GAP_MIN - 1e-6, `帧 ${k} 玩家与队尾 NPC 物理叠人`)
    }
    assertGaps(members, `满队 帧 ${k}`)
    checked++
  }
  assert.ok(checked >= 20, `满队窗口太短（${checked} 帧），没验到稳态`)
})

test('② 后退保朝向：玩家就地插到站定 NPC 前 0.2 m，该 NPC 小碎步微退、朝向保持前向不转身', async () => {
  // cycleS 放大：入队后首发 ≥12 s，8 s 窗口内不发车不重排
  const { geo, paths, dests } = await ride('europe.kart', 2, 30, 10000)
  const sim = makeSim('desktop', paths, dests)
  const focus = [geo.arch.x, geo.arch.z]
  warmTo(sim, focus, 8, 'europe.kart')

  const tr = makeTrack([...geo.queue].reverse())
  const maxArc = tr.len + ARCH_OUT_M + 1e-6
  // 等一个「已站定」的靶子 NPC（走到队位不再动）：从队尾往前挑与前一人不同组者，插入点不拆组
  let target = null
  let j = -1
  for (let k = 0; k < 300 / DT && !target; k++) {
    sim.step(DT, focus, 0, FACE)
    const ms = queueMembers(sim, 'europe.kart', maxArc).sort((a, b) => a.arc - b.arc)
    for (let i = ms.length - 1; i > 0; i--) {
      const g = sim.flowGroup(ms[i].key)
      if (sim.flowMoving(ms[i].key)) continue
      if (ms[i].arc >= tr.len - 1) continue
      if (g >= 0 && sim.flowGroup(ms[i - 1].key) === g) continue
      // 靶子须落在直道上：微退 0.8 m 不跨折返拐角，朝向断言才有意义
      const t1 = trackAt(tr, tr.len - ms[i].arc)
      const t2 = trackAt(tr, tr.len - ms[i].arc - 0.8)
      if (t1.dx * t2.dx + t1.dz * t2.dz < 0.98) continue
      target = ms[i]
      j = i
      break
    }
  }
  assert.ok(target, '300 s 内找不到站定的可插 NPC')
  const L = target.arc
  const playerLeft = L - 0.2
  const slot = sim.joinQueue('europe.kart', playerLeft)
  assert.equal(slot, j, '玩家应恰好插在该 NPC 前面')

  // 玩家静态站在 playerLeft（每帧报同一弧长），靶子 NPC 应微退到 playerLeft + 队距下限
  const idx = target.key
  let sawBack = false
  let prevArc = sim.flowLeft(idx)
  for (let k = 0; k < 8 / DT; k++) {
    const q = sim.playerQueue(playerLeft)
    assert.ok(q && !q.boarded, '8 s 窗口内不该发车')
    sim.step(DT, focus, 0, FACE)
    const arc = sim.flowLeft(idx)
    if (arc > prevArc + 1e-4) {
      sawBack = true
      const a = sim.agents[idx]
      const walkMps = Math.min(FLOW_WALK_MPS, Math.max(1.1, a.speed))
      assert.ok(arc - prevArc <= 0.6 * walkMps * DT + 1e-6, '微退步速应 ≤ walk × 0.6')
      const pr = projectOn(tr, a.x, a.z)
      const tp = trackAt(tr, pr.s)
      const dot = -Math.sin(a.yaw) * tp.dx - Math.cos(a.yaw) * tp.dz
      assert.ok(dot > 0.5, `后退帧 ${k} 转身（dot=${dot.toFixed(3)}）`)
    }
    prevArc = arc
  }
  assert.ok(sawBack, '靶子 NPC 没有微退让位')
  assert.ok(prevArc >= playerLeft + GAP_MIN - 1e-6, `让位后间距 ${(prevArc - playerLeft).toFixed(3)} < ${GAP_MIN}`)
})

test('③ 排队区判定：车道边缘 / 折返处 / 引道内可触发，站台区 / 出口区不触发', async () => {
  const { geo } = await ride('europe.kart')
  const tr = makeTrack([...geo.queue].reverse())
  assert.ok(geo.queueZones && geo.queueZones.length >= 3)

  // 各盒中心与盒内边缘都在排队区
  for (const zn of geo.queueZones) {
    assert.equal(inQueueArea(geo, zn.x, zn.z), true, '盒中心应在排队区')
    const c = Math.cos(zn.yaw)
    const s = Math.sin(zn.yaw)
    assert.equal(inQueueArea(geo, zn.x + c * zn.hw * 0.9, zn.z - s * zn.hw * 0.9), true, '盒内边缘应在排队区')
  }
  // 折返处（迷宫拐角）都在排队区；队首上客点 = 站台，不在
  for (let k = 1; k < geo.queue.length; k++) {
    assert.equal(inQueueArea(geo, geo.queue[k][0], geo.queue[k][1]), true, `折返点 ${k} 应在排队区`)
  }
  // 车道边缘：盒内离轨道 > 0.9 m 的点（只能靠盒判定命中，proj.d < 0.9 兜不住）
  const [ex, ez] = edgePoint(geo, tr)
  assert.equal(inQueueArea(geo, ex, ez), true, '车道边缘应在排队区')
  assert.ok(projectOn(tr, ex, ez).d > 0.9, '车道边缘用例应离轨道 > 0.9 m（纯靠盒判定）')

  // 站台区 / 出口区不触发
  for (const [x, z] of geo.board) assert.equal(inQueueArea(geo, x, z), false, '上客站台不应触发')
  for (const [x, z] of geo.exitPath) assert.equal(inQueueArea(geo, x, z), false, '出口通道不应触发')
  assert.equal(inQueueArea(geo, geo.exitGate[0], geo.exitGate[1]), false, '出口闸不应触发')
  assert.equal(inQueueArea({ ...geo, queueZones: undefined }, ex, ez), false, '没挂 queueZones 一律不触发')
})

test('③ 就地上轨：车道边缘按 F 首帧不跳、平滑归中、不绕牌坊；leave 仍沿迷宫走回牌坊', async () => {
  const { geo, rideS } = await ride('europe.kart')
  const tr = makeTrack([...geo.queue].reverse())
  const [ex, ez] = edgePoint(geo, tr)
  const pose = { x: ex, y: 1.6, z: ez, yaw: 0 }

  const { rider, env } = playerRider(geo, rideS)
  assert.equal(rider.join(pose, 0, true), true)
  assert.equal(rider.pose.x, ex, '入队那一刻位置不动')
  assert.equal(rider.pose.z, ez)
  const left0 = rider.left
  // 绕牌坊的旧路线更长：就地上轨绝不连回牌坊（边缘点离轨道 > 0.9 m，2 参 join 必绕牌坊）
  const { rider: r2 } = playerRider(geo, rideS)
  r2.join(pose, 0, false)
  assert.ok(r2.left > left0 + 1, '就地上轨应比绕牌坊短')

  const stepLim = 2 * FLOW_WALK_MPS * DT + 1e-6
  let prevX = ex
  let prevZ = ez
  let prevLeft = left0
  let prevOff = projectOn(tr, ex, ez).d
  for (let k = 0; k < 3 / DT; k++) {
    rider.step(DT, env)
    const move = Math.hypot(rider.pose.x - prevX, rider.pose.z - prevZ)
    assert.ok(move <= stepLim, `帧 ${k} 位移 ${move.toFixed(3)} m（首帧不跳 / 限速）`)
    assert.ok(rider.left <= prevLeft + 1e-9, `帧 ${k} 往牌坊方向回走（绕牌坊）`)
    const off = projectOn(tr, rider.pose.x, rider.pose.z).d
    assert.ok(off <= prevOff + 1e-6, `帧 ${k} 横偏变大（应平滑归中）`)
    prevX = rider.pose.x
    prevZ = rider.pose.z
    prevLeft = rider.left
    prevOff = off
  }
  assert.ok(prevOff < 0.02, `3 s 横偏应收拢到 0.02 m 内（现 ${prevOff.toFixed(3)}）`)
  assert.ok(rider.left < left0 - 1, '3 s 应沿队前移 ≥ 1 m')

  // leave：沿完整迷宫走回牌坊外（qOnly 起点 = 牌坊外 1 m）
  assert.equal(rider.leave(), true)
  for (let k = 0; k < 90 / DT && rider.stage !== 'idle'; k++) rider.step(DT, env)
  assert.equal(rider.stage, 'idle', 'leave 后 90 s 内应走出牌坊')
  assert.ok(Math.hypot(rider.pose.x - geo.arch.x, rider.pose.z - geo.arch.z) < 3, 'leave 终点应在牌坊外')
})

test('③ sim 就地入队：队尾人身后按 F 原地接进队、不绕牌坊、最终上车；空队头按 F 排第 0 位', async () => {
  const { geo, paths, dests, rideS } = await ride('europe.kart')
  const sim = makeSim('desktop', paths, dests)
  const focus = [geo.arch.x, geo.arch.z]
  warmTo(sim, focus, 8, 'europe.kart')

  const tr = makeTrack([...geo.queue].reverse())
  const maxArc = tr.len + ARCH_OUT_M + 1e-6
  const members = queueMembers(sim, 'europe.kart', maxArc)
  const tail = members.reduce((a, b) => (a.arc > b.arc ? a : b))
  const playerLeft = tail.arc + 0.8
  const slot = sim.joinQueue('europe.kart', playerLeft)
  assert.equal(slot, members.length, '队尾人身后就地入队：前面 = 已在队道上的人')

  const ps = trackAt(tr, tr.len - playerLeft)
  const { rider, env } = playerRider(geo, rideS)
  rider.join({ x: ps.x, y: 1.6, z: ps.z, yaw: 0 }, slot, true)
  assert.equal(rider.pose.x, ps.x, '首帧位置 0 瞬移')
  assert.equal(rider.pose.z, ps.z)

  let prevLeft = rider.left
  let prevX = ps.x
  let prevZ = ps.z
  let boarded = false
  const stepLim = 2 * FLOW_WALK_MPS * DT + 1e-6
  for (let k = 0; k < 360 / DT; k++) {
    const q = sim.playerQueue(rider.qArc)
    assert.ok(q && q.id === 'europe.kart', '玩家被挤出队')
    if (q.boarded) {
      boarded = true
      break
    }
    rider.setSlot(q.ahead)
    rider.setCap(q.capLeft ?? -Infinity)
    rider.step(DT, env)
    sim.step(DT, focus, 0, FACE)
    assert.ok(rider.left <= prevLeft + 1e-9, `帧 ${k} 往牌坊回走（绕牌坊）`)
    assert.ok(Math.hypot(rider.pose.x - prevX, rider.pose.z - prevZ) <= stepLim, `帧 ${k} 瞬移`)
    prevLeft = rider.left
    prevX = rider.pose.x
    prevZ = rider.pose.z
  }
  assert.ok(boarded, '360 s 内就地入队的玩家没轮到上车')

  // 空队：直接跑队首按 F → 第 0 位（weight 0 → 开局无预置队伍）
  const empty = await ride('europe.kart', 2, 0)
  const sim2 = makeSim('desktop', empty.paths, empty.dests)
  const head = trackAt(tr, tr.len - 0.3)
  assert.equal(sim2.queueLength('europe.kart'), 0)
  assert.equal(sim2.joinQueue('europe.kart', 0.3), 0, '前面空着按 F 应排第 0 位')
  const { rider: r2 } = playerRider(geo, rideS)
  assert.equal(r2.join({ x: head.x, y: 1.6, z: head.z, yaw: 0 }, 0, true), true)
  assert.ok(Math.abs(r2.left - 0.3) < 0.2, '队首就地上轨剩余弧长 ≈ 0.3 m')
})

test('② 被前人 capLeft 挡住停步时 gap === 0 且不原地踏步（flowMoving === false）', async () => {
  const { geo, rideS } = await ride('europe.kart')
  const tr = makeTrack([...geo.queue].reverse())
  const { rider, env } = playerRider(geo, rideS)
  const start = trackAt(tr, tr.len - 5.0)
  assert.equal(rider.join({ x: start.x, y: 1.6, z: start.z, yaw: 0 }, 0, true), true)
  // 前人停在离队首 3.0 m，后人目标在队首（slot 0）但被 capLeft = 3.5 m 挡住
  rider.setCap(3.5)
  for (let k = 0; k < 60; k++) rider.step(DT, env)
  assert.ok(Math.abs(rider.qArc - 3.5) < 0.05, `应停在前人 capLeft=3.5 处，实测 ${rider.qArc}`)
  assert.ok(rider.gap < 1e-4, `被挡停步时 gap 应归 0 防原地踏步，实测 ${rider.gap}`)
  // 解除阻挡后立刻恢复前进
  rider.setCap(0)
  assert.ok(rider.gap > 3.0, '解除阻挡后 gap 应恢复 > 3 m')
})

test('③ 反证：围栏外距轨道 < 0.9 m 严禁隔栏翻墙就地上轨（inQueueArea=false 必走牌坊）', async () => {
  const { geo, rideS } = await ride('europe.kart')
  const tr = makeTrack([...geo.queue].reverse())
  let outside = null
  for (let s = ARCH_OUT_M + 1; s < tr.len - 1 && !outside; s += 0.5) {
    const tp = trackAt(tr, s)
    const nx = -tp.dz
    const nz = tp.dx
    for (const sign of [-1, 1]) {
      for (let off = 0.2; off < 0.88; off += 0.08) {
        const x = tp.x + nx * sign * off
        const z = tp.z + nz * sign * off
        if (inQueueArea(geo, x, z)) continue
        const pr = projectOn(tr, x, z)
        if (pr.d < 0.9 && pr.s > ARCH_OUT_M * 0.5) {
          outside = { x, z, pr }
          break
        }
      }
      if (outside) break
    }
  }
  assert.ok(outside, '应能找到围栏外且距轨道 < 0.9 m 的边缘点')
  assert.equal(inQueueArea(geo, outside.x, outside.z), false)
  const { rider } = playerRider(geo, rideS)
  assert.equal(rider.join({ x: outside.x, y: 1.6, z: outside.z, yaw: 0 }, 0, false), true)
  const inPlaceLeft = tr.len - outside.pr.s
  assert.ok(rider.left > inPlaceLeft + 1, `显式 inQueueArea=false 时必须走牌坊而非隔栏上轨（left=${rider.left.toFixed(2)}, inPlace=${inPlaceLeft.toFixed(2)}）`)
})

test('③ 反证：带 joinOff 横偏就地入队后立即 admit，全程经 gate/load/ride/exit 零瞬跳', async () => {
  const { geo, rideS } = await ride('europe.kart')
  const tr = makeTrack([...geo.queue].reverse())
  const [ex, ez] = edgePoint(geo, tr)
  const { rider, env } = playerRider(geo, rideS)
  assert.equal(rider.join({ x: ex, y: 1.6, z: ez, yaw: 0 }, 0, true), true)
  // 横偏未衰减即刻放行：admit 必须把当前位置并入 gate 路径并清零 joinOff，下车 exit 不瞬跳
  assert.equal(rider.admit(0), true)

  const stepLim = 2 * FLOW_WALK_MPS * DT + 1e-6
  let prevX = ex
  let prevZ = ez
  let prevStage = rider.stage
  let sawRide = false
  let sawExit = false
  for (let k = 0; k < 240 / DT && rider.stage !== 'idle'; k++) {
    if (rider.stage === 'load' && rider.canSeat(env)) {
      rider.seat(env)
    }
    rider.step(DT, env)
    if (rider.stage === 'ride') sawRide = true
    if (rider.stage === 'leaving' || rider.stage === 'exit') sawExit = true
    // 非上座/下座阶段（walk 段：gate / leaving / exit）逐帧位移受步速限制、无残留横偏瞬跳
    const walking = rider.stage === 'gate' || rider.stage === 'exit'
    const prevWalk = prevStage === 'gate' || prevStage === 'exit'
    if (walking && prevWalk) {
      const move = Math.hypot(rider.pose.x - prevX, rider.pose.z - prevZ)
      assert.ok(move <= stepLim, `帧 ${k} (${rider.stage}) 位移 ${move.toFixed(3)} m 疑为残留 joinOff 瞬跳`)
    }
    prevX = rider.pose.x
    prevZ = rider.pose.z
    prevStage = rider.stage
  }
  assert.equal(rider.stage, 'idle', '应完整走完 gate→load→ride→exit 回到 idle')
  assert.ok(sawRide && sawExit, '应经过 ride 与 exit 阶段')
  const exitEnd = geo.exitPath[geo.exitPath.length - 1]
  assert.ok(Math.hypot(rider.pose.x - exitEnd[0], rider.pose.z - exitEnd[1]) < 1.5, 'exit 终点应紧贴出口闸外')
})

test('② 反证：同组中间就地入队不把身后组员顺移到玩家前方（零逆序穿模）', async () => {
  const { geo, paths, dests } = await ride('europe.kart', 2, 30, 10000)
  const sim = makeSim('desktop', paths, dests)
  const focus = [geo.arch.x, geo.arch.z]
  warmTo(sim, focus, 14, 'europe.kart')

  const tr = makeTrack([...geo.queue].reverse())
  const maxArc = tr.len + ARCH_OUT_M + 1e-6
  const ms = settledMembers(sim, focus, 'europe.kart', maxArc, 14)
  let pair = null
  for (let i = 1; i < ms.length; i++) {
    const g0 = sim.flowGroup(ms[i - 1].key)
    const g1 = sim.flowGroup(ms[i].key)
    if (g0 >= 0 && g0 === g1 && ms[i].arc - ms[i - 1].arc >= 0.35) {
      pair = { idx: i, g0: ms[i - 1], g1: ms[i] }
      break
    }
  }
  assert.ok(pair, '14 人站定队里应能找到相邻同组两人')
  const playerLeft = pair.g0.arc + 0.1
  assert.ok(pair.g1.arc > playerLeft + 0.15, '后段组员应明确在玩家身后 > 0.15 m')

  const slot = sim.joinQueue('europe.kart', playerLeft)
  assert.equal(slot, pair.idx, '玩家应插在 G0 与 G1 之间，不得把身后 G1 顺移到玩家前方')
  assert.equal(sim.flowGroup(pair.g1.key), -1, '留在玩家身后的后段组员应解组')

  let lastG1 = sim.flowLeft(pair.g1.key)
  for (let k = 0; k < 5 / DT; k++) {
    const q = sim.playerQueue(playerLeft)
    assert.ok(q && !q.boarded)
    sim.step(DT, focus, 0, FACE)
    lastG1 = sim.flowLeft(pair.g1.key)
    assert.ok(lastG1 > playerLeft, `帧 ${k} 身后原组员越过玩家（g1=${lastG1.toFixed(3)}, P=${playerLeft.toFixed(3)}）`)
  }
  assert.ok(lastG1 >= playerLeft + GAP_MIN - 1e-6, `让位后身后原组员应退至 ≥ ${GAP_MIN} m（实测 ${(lastG1 - playerLeft).toFixed(3)}）`)
})

test('第 21 条反证：满队入队严守 lastDispatchAt + every 最小间隔，且入队时 < capacity 后补满仍 ≤ 180 s 发车', async () => {
  // (a) 最小间隔守卫：cycleS=100（非 60 整除），放行 1 班后仅 10 s 满队入队，下一班不得早于 t0 + 60
  const r1 = await ride('west.journey', 4, 30, 100)
  const sim1 = makeSim('desktop', r1.paths, r1.dests)
  const f1 = [r1.geo.arch.x, r1.geo.arch.z]
  warmTo(sim1, f1, 50, 'west.journey')
  let t = 0
  let prevLen = sim1.queueLength('west.journey')
  let t0 = -1
  for (let k = 0; k < 150 / DT; k++) {
    sim1.step(DT, f1, 0, FACE)
    t += DT
    const curLen = sim1.queueLength('west.journey')
    if (curLen <= prevLen - 10) {
      t0 = t
      break
    }
    prevLen = curLen
  }
  assert.ok(t0 > 0, '应观测到首次放行')
  // 上一班发车后仅过 10 s，队内仍有 >= 24 人时玩家入队
  for (let k = 0; k < 10 / DT; k++) {
    sim1.step(DT, f1, 0, FACE)
    t += DT
  }
  assert.ok(sim1.queueLength('west.journey') >= 24, '放走 1 班后应仍 ≥ 24 人')
  const slot1 = sim1.joinQueue('west.journey')
  const initAhead = slot1
  let t1 = -1
  for (let k = 0; k < 120 / DT; k++) {
    const q = sim1.playerQueue()
    assert.ok(q)
    if (q.boarded || q.ahead < initAhead) {
      t1 = t
      break
    }
    sim1.step(DT, f1, 0, FACE)
    t += DT
  }
  assert.ok(t1 > 0, '满队入队后应触发下一班放行')
  assert.ok(t1 - t0 >= FLOW_PLAYER_CYCLE_MAX_S - 1, `两班间隔 ${(t1 - t0).toFixed(1)}s < 60s（撞上一班）`)
  assert.ok(t1 - t0 <= FLOW_PLAYER_CYCLE_MAX_S + 2, `两班间隔 ${(t1 - t0).toFixed(1)}s > 62s（未收紧）`)

  // (b) 入队时 < capacity（nextDispatchAt ≈ +235 s），随后补满 ≥ capacity 且到位 → step 内 clampPlayerDispatch 自动收紧，≤ 180 s 放行
  const r2 = await ride('west.journey', 3, 2, 240)
  const a0 = [MLD_PARK.arrival.x, MLD_PARK.arrival.z]
  r2.dests.push({ id: 'gate.hold', at: a0, weight: 200, kind: 'linger', land: 'gate' })
  const sim2 = makeSim('desktop', r2.paths, r2.dests)
  const f2 = [r2.geo.arch.x, r2.geo.arch.z]
  // 在入园口等到刚过 240 s 周期（nextDispatchAt ≈ +235 s），此时远处 west.journey 未满一班
  for (let k = 0; k < 245 / DT; k++) sim2.step(DT, a0, 0, FACE)
  assert.ok(sim2.queueLength('west.journey') < 24, `此时应未满一班（实测 ${sim2.queueLength('west.journey')}）`)
  const slot2 = sim2.joinQueue('west.journey')
  assert.ok(slot2 < 24, '玩家入队时前面应 < 24 人')
  const { rider, env } = playerRider(r2.geo, r2.rideS)
  rider.join({ x: r2.geo.arch.x, y: 1.6, z: r2.geo.arch.z, yaw: 0 }, slot2)
  let boardT = -1
  for (let k = 0; k < 200 / DT; k++) {
    const q = sim2.playerQueue(rider.qArc)
    assert.ok(q && q.id === 'west.journey')
    if (q.boarded) {
      boardT = k * DT
      break
    }
    rider.setSlot(q.ahead)
    rider.setCap(q.capLeft ?? -Infinity)
    rider.step(DT, env)
    sim2.step(DT, f2, 0, FACE)
  }
  assert.ok(boardT >= 0 && boardT <= 180, `入队后补满应在 ≤180s 内放行（实测 ${boardT.toFixed(1)}s）`)
})

test('③ 全园反证：过路 board 段、未启用空道与出口区 0 误触发，启用车道折线全覆盖', async () => {
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const flows = new Map()
  for (const a of attractions) {
    try {
      const cfg = (await import(`../rides/${a.id}/flow.ts`)).default ?? {}
      flows.set(a.id, cfg)
    } catch {}
  }
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows })
  let checkedUnused = 0
  let checkedRides = 0
  for (const [id, e] of enc) {
    const m = mazes.get(id)
    if (!m) continue
    checkedRides++
    const geo = riderGeoOf(e, m)
    // 1. 过路 board 段（跳过队首闸起点 e.board[0] 后 0.55 m 内已排除，逐点抽查整条 board 折线）与 exitPath 绝不命中 queueZones
    for (let i = 0; i < e.board.length; i++) {
      assert.equal(inQueueArea(geo, e.board[i][0], e.board[i][1]), false, `${id} board[${i}] 误入 queueZones`)
      if (i > 0) {
        const mx = (e.board[i - 1][0] + e.board[i][0]) / 2
        const mz = (e.board[i - 1][1] + e.board[i][1]) / 2
        assert.equal(inQueueArea(geo, mx, mz), false, `${id} board 段中点误入 queueZones`)
      }
    }
    for (const [x, z] of geo.exitPath) assert.equal(inQueueArea(geo, x, z), false, `${id} exitPath 误入 queueZones`)
    // 2. 未启用空道（避开活门走廊）绝不命中 queueZones
    if (m.activeLanes < m.lanes) {
      const f = m.frame
      const midU = m.lanes % 2 ? (f.depth - MAZE_TURN_M) * 0.5 : MAZE_TURN_M + (f.depth - MAZE_TURN_M) * 0.5
      for (let lane = m.activeLanes; lane < m.lanes; lane++) {
        const v = (lane + 0.5) * MAZE_PITCH_M
        const x = f.o[0] + f.u[0] * midU + f.v[0] * v
        const z = f.o[1] + f.u[1] * midU + f.v[1] * v
        assert.equal(inQueueArea(geo, x, z), false, `${id} 未启用空道 #${lane} 误入 queueZones`)
        checkedUnused++
      }
    }
    // 3. 启用排队折线（距队首 > 0.65 m 到牌坊前）应全部在 queueZones 内
    const tr = makeTrack([...geo.queue].reverse())
    for (let s = 0.2; s < tr.len - 0.65; s += 1.0) {
      const tp = trackAt(tr, s)
      assert.equal(inQueueArea(geo, tp.x, tp.z), true, `${id} 排队折线 s=${s.toFixed(1)} 漏在 queueZones 外`)
    }
  }
  assert.ok(checkedRides >= 15, `应扫描全园围合项目（实测 ${checkedRides}）`)
  assert.ok(checkedUnused >= 10, `应覆盖未启用空道项目（实测 ${checkedUnused} 条空道）`)
})

test('② 反证：满队溢出时牌坊外入队首帧调用 playerQueue(qArc) 立即重算 capLeft，首帧不漏挡', async () => {
  const { geo, paths, dests, rideS } = await ride('west.journey', 12, 30, 10000)
  const sim = makeSim('desktop', paths, dests)
  const focus = [geo.arch.x, geo.arch.z]
  const full = fullQueue(geo)
  warmTo(sim, focus, full, 'west.journey')
  const tr = makeTrack([...geo.queue].reverse())
  const maxArc = tr.len + ARCH_OUT_M + 1e-6
  settledMembers(sim, focus, 'west.journey', maxArc, full)

  const slot = sim.joinQueue('west.journey')
  const { rider } = playerRider(geo, rideS)
  // 玩家站在牌坊外 3 m 处入队（模拟 flow-session 牌坊外入队后首帧同步 qArc）
  const fx = Math.sin(geo.arch.yaw)
  const fz = Math.cos(geo.arch.yaw)
  rider.join({ x: geo.arch.x + fx * 3, y: 1.6, z: geo.arch.z + fz * 3, yaw: 0 }, slot, false)
  const q0 = sim.playerQueue(rider.qArc)
  assert.ok(q0 && !q0.boarded)
  const lastArc = Math.max(...queueMembers(sim, 'west.journey', maxArc + 5).map(m => m.arc))
  assert.ok((q0.capLeft ?? 0) >= lastArc + 0.79, `首帧 capLeft=${q0.capLeft} 应立即重算并 ≥ lastArc(${lastArc.toFixed(2)}) + 0.80`)
})

test('本地测试 F 无需等待：fastForward 逐步推进 queue→load→seating→ride→unseating→idle 全走正式事件零泄漏', async () => {
  const { geo, rideS } = await ride('europe.kart')
  const events = []
  const end = geo.board[geo.board.length - 1]
  const env = {
    moving: true, // 故意给 moving=true 验证 fastForward 无视停稳等待
    ground: () => 1.6,
    seat(o) {
      o.x = end[0]
      o.y = 2.0
      o.z = end[1]
      o.yaw = 0.5
      return true
    },
  }
  const rider = createRider(geo, { rideS, onEvent: ev => events.push(ev) })
  assert.equal(rider.join({ x: geo.arch.x, y: 1.6, z: geo.arch.z, yaw: 0 }, 12), true)
  assert.equal(rider.stage, 'queue')

  // 1. queue -> load
  assert.equal(rider.fastForward(env), true)
  assert.equal(rider.stage, 'load')
  assert.ok(Math.hypot(rider.pose.x - end[0], rider.pose.z - end[1]) < 0.05, 'queue 快进应直接落到上客点')

  // 2. load -> seating（无视 moving=true）
  assert.equal(rider.fastForward(env), true)
  assert.equal(rider.stage, 'seating')

  // 3. seating -> ride
  assert.equal(rider.fastForward(env), true)
  assert.equal(rider.stage, 'ride')

  // 4. ride -> unseating（无视 rideS 与 moving=true）
  assert.equal(rider.fastForward(env), true)
  assert.equal(rider.stage, 'unseating')

  // 5. unseating -> idle（发 platform 恢复显隐并落出口闸外）
  assert.equal(rider.fastForward(env), true)
  assert.equal(rider.stage, 'idle')
  const exitEnd = geo.exitPath[geo.exitPath.length - 1]
  assert.ok(Math.hypot(rider.pose.x - exitEnd[0], rider.pose.z - exitEnd[1]) < 0.05, '出站快进应落出口闸外终点')
  assert.deepEqual(events, ['enter-queue', 'gate-open', 'reach-load', 'seat', 'ride-start', 'ride-end', 'unseat', 'platform', 'exit-gate', 'released'])
  assert.equal(rider.fastForward(env), false, 'idle 再次 fastForward 应返回 false')
})
