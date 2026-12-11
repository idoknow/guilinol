// 12-10 自由排队（sim 层）：玩家自己走（flow-session 每帧 flowPlayerFree），队序跟身体弧长；
// 身后的人停在玩家身后（弧长差 ≥ 0.75 m，不压上来）、前面的人照常前移；倒走顶到身后的人会让位换序；出区离队后补位；放行后队首闸前虚位。
// 真园区旋转木马几何（同 sim-flow.test.mjs），确定性步进。
import assert from 'node:assert/strict'
import test from 'node:test'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf } from '../dress/enclosure.ts'
import { rideDuration } from '../play/ride-flow.ts'
import { createCrowdSim } from './sim.ts'

const DT = 0.1
/** 身后的人离玩家弧长下限（sim GAP_PLAYER 0.80，留 0.05 m 步进余量）。 */
const BEHIND_MIN_M = 0.75

async function carousel() {
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const flows = new Map([['china.carousel', {}]])
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows })
  const a = attractions.find(x => x.id === 'china.carousel')
  const geo = riderGeoOf(enc.get(a.id), mazes.get(a.id))
  const dests = [
    { id: a.id, at: a.entrance, weight: 30, kind: 'attraction', queue: geo.queue, capacity: a.capacity, rounds: 2, cycleS: a.cycleS, land: 'china', flow: { geo, rideS: rideDuration(a.cycleS) } },
    { id: 'linger', at: [a.entrance[0] + 30, a.entrance[1]], weight: 1, kind: 'linger', land: 'china' },
  ]
  return { a, geo, paths, dests }
}

/** 队里 NPC 的离队首弧长（升序）。 */
function lefts(sim) {
  const out = []
  for (let i = 0; i < sim.agents.length; i++) if (sim.flowStage(i) === 'queue') out.push({ i, left: sim.flowLeft(i) })
  return out.sort((p, q) => p.left - q.left)
}

/** 暖场到队里 ≥ need 人，且（可选）队里能找到相邻两人间隔 ≥ gap 的空当。 */
function warm(sim, focus, need) {
  for (let k = 0; k < 900 / DT; k++) {
    sim.step(DT, focus, 0)
    if (k % 20 === 0 && lefts(sim).length >= need) return
  }
  assert.fail(`暖场 900 s 队里不到 ${need} 人`)
}

/** 自由排队一帧（同 flow-session：先报 flowPlayerFree，再 playerQueue(身体弧长)，再 sim.step）。 */
function frame(sim, focus, left) {
  sim.flowPlayerFree(NaN)
  const q = sim.playerQueue(left)
  sim.step(DT, focus, 0)
  return q
}

test('自由排队：插在队中间，身后的人停在玩家身后（不压上来、不重叠），前面的人照常前移；往前走身后的人跟着补', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1210 })
  const focus = [geo.arch.x, geo.arch.z]
  warm(sim, focus, 8)
  const q0 = lefts(sim)
  // 插在第 3、4 人之间（身体就站在那儿）
  let me = (q0[2].left + q0[3].left) / 2
  sim.flowPlayerFree(NaN)
  const slot = sim.joinQueue(a.id, me)
  assert.equal(slot, 3, `按身体弧长插第 4 位（slot ${slot}）`)
  const aheadIds = q0.slice(0, 3).map(p => p.i)
  const aheadLeft0 = q0[2].left
  // 站着不动 20 s：给 2 s 退让（插进来时身后那人可能离得太近），之后身后的人一直 ≥ BEHIND_MIN_M
  let minBehind = Infinity
  let boarded = false
  for (let k = 0; k < 20 / DT; k++) {
    const q = frame(sim, focus, me)
    if (q?.boarded) {
      boarded = true
      break
    }
    if (k * DT < 2) continue
    for (const p of lefts(sim)) if (p.left > me - 0.3) minBehind = Math.min(minBehind, p.left - me)
  }
  assert.ok(!boarded || me < 14, '站在队中间不会被隔着前面的人放行')
  assert.ok(minBehind >= BEHIND_MIN_M, `站着不动：身后最近 ${minBehind.toFixed(2)} m`)
  // 前面的人照常前移（或已放行走了）
  const ahead = aheadIds.map(i => (sim.flowStage(i) === 'queue' ? sim.flowLeft(i) : -1))
  assert.ok(ahead.some(l => l < aheadLeft0 - 0.3), `前面的人前移了：${ahead.map(l => l.toFixed(2)).join(', ')}`)
  // 自己往前走（1.65 m/s，被前面最近的人挡在 0.68 m 外）：身后的人跟上来，仍不重叠
  const behind0 = lefts(sim).find(p => p.left > me)
  minBehind = Infinity
  let maxFollow = 0
  for (let k = 0; k < 30 / DT && !boarded; k++) {
    const front = lefts(sim).filter(p => p.left < me - 0.05).at(-1)
    me = Math.max(0, me - 1.65 * DT, front ? front.left + 0.68 : 0)
    const q = frame(sim, focus, me)
    if (q?.boarded) boarded = true
    else {
      for (const p of lefts(sim)) if (p.left > me - 0.3) minBehind = Math.min(minBehind, p.left - me)
      if (k * DT > 5 && behind0 && sim.flowStage(behind0.i) === 'queue') maxFollow = Math.max(maxFollow, sim.flowLeft(behind0.i) - me)
    }
  }
  assert.ok(minBehind >= BEHIND_MIN_M, `往前走：身后最近 ${minBehind.toFixed(2)} m`)
  assert.ok(maxFollow < 1.3, `身后的人跟着补上来（最远落后 ${maxFollow.toFixed(2)} m）`)
})

test('自由排队：身体越过前一位 / 落到后一位身后就换队序；倒走顶到身后的人持续 0.2 s 让位', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1211 })
  const focus = [geo.arch.x, geo.arch.z]
  warm(sim, focus, 8)
  const q0 = lefts(sim)
  let me = (q0[3].left + q0[4].left) / 2
  sim.flowPlayerFree(NaN)
  assert.equal(sim.joinQueue(a.id, me), 4)
  for (let k = 0; k < 3 / DT; k++) frame(sim, focus, me)
  const at = () => {
    sim.flowPlayerFree(NaN)
    return sim.playerQueue(me)
  }
  // 身体到了前一位前面 0.6 m：换到他前面（基准每步现取：前面有人放行走了 ahead 会整体变少）
  const n0 = at().ahead
  const front = lefts(sim).filter(p => p.left < me).at(-1)
  me = front.left - 0.6
  assert.equal(at().ahead, n0 - 1, '越过前一位')
  // 倒走：身后那人被 GAP_PLAYER 逼退后仍在 0.95 m 内，玩家还在往后退 → 0.2 s 后让位，且他走过去之前不来回换
  const back = lefts(sim).find(p => p.left > me)
  me = back.left - 0.6
  const n1 = at().ahead
  let swapped = -1
  let flap = false
  for (let k = 1; k <= 12; k++) {
    me += 0.01
    sim.flowPlayerFree(NaN)
    const q = sim.playerQueue(me)
    sim.step(DT, focus, 0)
    if (swapped < 0 && q.ahead === n1 + 1) swapped = k
    else if (swapped > 0 && q.ahead < n1 + 1 && lefts(sim).some(p => p.i === back.i && p.left > me)) flap = true
  }
  assert.ok(!flap, '让位后不来回换')
  assert.ok(swapped >= 2 && swapped <= 4, `倒走顶住 ${swapped} 帧后让位`)
})

test('自由排队：走出排队区离队后身后的人补位；放行后队首的人停在玩家（还没过闸）身后', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1212 })
  const focus = [geo.arch.x, geo.arch.z]
  warm(sim, focus, 6)
  const q0 = lefts(sim)
  const me = (q0[1].left + q0[2].left) / 2
  sim.flowPlayerFree(NaN)
  sim.joinQueue(a.id, me)
  for (let k = 0; k < 3 / DT; k++) frame(sim, focus, me)
  const behind = lefts(sim).find(p => p.left > me)
  assert.ok(behind, '身后有人')
  assert.ok(behind.left >= me + BEHIND_MIN_M, '玩家在时身后的人让着')
  sim.leaveQueue()
  let filled = false
  for (let k = 0; k < 15 / DT && !filled; k++) {
    sim.step(DT, focus, 0)
    filled = sim.flowStage(behind.i) !== 'queue' || sim.flowLeft(behind.i) < me + 0.5
  }
  assert.ok(filled, `离队后身后的人补上来（${behind.left.toFixed(2)} → ${sim.flowLeft(behind.i).toFixed(2)}，玩家原位 ${me.toFixed(2)}）`)

  // 放行：玩家排到队首附近等放行，之后报虚位（离队首闸 1.0 m），队首的人停在 1.0 + 0.8 m 外
  const sim2 = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1213 })
  warm(sim2, focus, 4)
  sim2.flowPlayerFree(NaN)
  sim2.joinQueue(a.id, 0.3)
  let q = null
  for (let k = 0; k < 300 / DT; k++) {
    q = frame(sim2, focus, 0.3)
    if (q?.boarded) break
  }
  assert.ok(q?.boarded, '队首的玩家等到放行')
  let minHead = Infinity
  for (let k = 0; k < 4 / DT; k++) {
    sim2.flowPlayerFree(1.0)
    sim2.step(DT, focus, 0)
    if (k * DT < 1) continue
    for (const p of lefts(sim2)) minHead = Math.min(minHead, p.left)
  }
  assert.ok(minHead >= 1.0 + BEHIND_MIN_M, `队首的人离闸 ${minHead.toFixed(2)} m（玩家虚位 1.0 m）`)
})

test('联机真人：两个真人同队按弧长排先后（前面人数含真人、真人身后的人这班不放、后到的不换位），NPC 对两人都让路（身后的停在各自弧长 + 0.8 m）', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1214 })
  const focus = [geo.arch.x, geo.arch.z]
  warm(sim, focus, 10)
  const q0 = lefts(sim)
  // 远端真人站在第 2、3 人之间，本机玩家站在第 6、7 人之间
  const peer = { id: 'peer', x: 0, z: 0, queue: a.id, arc: (q0[1].left + q0[2].left) / 2, stage: 'queue', seq: 1, t: 0 }
  const peers = [peer]
  sim.setQueuePeers(() => peers)
  let me = (q0[5].left + q0[6].left) / 2
  sim.flowPlayerFree(NaN)
  sim.joinQueue(a.id, me)
  const behindPeer = new Set(q0.filter(p => p.left > peer.arc).map(p => p.i))
  let minPeer = Infinity
  let minMe = Infinity
  let q = null
  let leaked = []
  for (let k = 0; k < 60 / DT; k++) {
    q = frame(sim, focus, me)
    assert.ok(!q?.boarded, '前面有真人还在排：本机玩家不放')
    for (const i of behindPeer) if (sim.flowStage(i) !== 'queue' && sim.flowStage(i) !== 'idle' && !leaked.includes(i)) leaked.push(i)
    if (k * DT < 3) continue
    for (const p of lefts(sim)) {
      if (p.left > peer.arc - 0.3 && p.left < me - 0.3) minPeer = Math.min(minPeer, p.left - peer.arc)
      if (p.left > me - 0.3) minMe = Math.min(minMe, p.left - me)
    }
  }
  assert.deepEqual(leaked.map(i => sim.flowStage(i)), [], '真人身后的 NPC 这班不放')
  assert.ok(minPeer >= BEHIND_MIN_M, `真人身后最近 NPC ${minPeer.toFixed(2)} m`)
  assert.ok(minMe >= BEHIND_MIN_M, `本机玩家身后最近 NPC ${minMe.toFixed(2)} m`)
  const npcAhead = lefts(sim).filter(p => p.left < me).length
  assert.equal(q.ahead, npcAhead + 1, `前面人数含真人（NPC ${npcAhead} + 真人 1，报 ${q.ahead}）`)
  // 后到的本机玩家顶到真人身后（实体挡住，弧长停在真人 + 0.64）：仍排在真人后面
  me = peer.arc + 0.64
  for (let k = 0; k < 3 / DT; k++) q = frame(sim, focus, me)
  assert.ok(!q.boarded)
  assert.ok(q.ahead >= 1, '前面仍有真人')
  // 真人离队（stage idle / queue null）：他身后的人补上来
  const next = lefts(sim).find(p => p.left > peer.arc)
  peer.stage = 'idle'
  peer.queue = null
  peer.arc = -1
  const was = next.left
  let moved = false
  for (let k = 0; k < 8 / DT && !moved; k++) {
    frame(sim, focus, me)
    moved = sim.flowStage(next.i) !== 'queue' || sim.flowLeft(next.i) < was - 0.4
  }
  assert.ok(moved, '真人走了，身后的人往前补')
})

test('联机真人空表 / 没接：sim 逐帧结果与改前完全一样', async () => {
  const { a, geo, paths, dests } = await carousel()
  const focus = [geo.arch.x, geo.arch.z]
  const trace = setup => {
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1215 })
    setup(sim)
    const out = []
    for (let k = 0; k < 240 / DT; k++) {
      if (k === 1200) {
        sim.flowPlayerFree(NaN)
        sim.joinQueue(a.id, 3)
      }
      if (k > 1200) frame(sim, focus, 3)
      else sim.step(DT, focus, 0)
      if (k % 100 === 0) for (const g of sim.agents) out.push(g.x, g.z)
    }
    return out
  }
  const base = trace(() => {})
  assert.deepEqual(trace(s => s.setQueuePeers(() => [])), base, '空表')
  assert.deepEqual(trace(s => s.setQueuePeers(null)), base, '断开')
})

test('F 排队（脚本跟随，12-10 晚）：不报 flowPlayerFree，按 capLeft 走；停在前面真人 / NPC 身后 ≥ 0.75 m，身后 NPC 也停在玩家身后；前面有人没放就不放玩家', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 1214 })
  const focus = [geo.arch.x, geo.arch.z]
  warm(sim, focus, 10)
  const q0 = lefts(sim)
  // 远端真人站在第 2、3 人之间；本机玩家从第 7 人身后按 F（同 flow-session：joinQueue 按 rider.qArc 就地插）
  const peer = { id: 'peer', x: 0, z: 0, queue: a.id, arc: (q0[1].left + q0[2].left) / 2, stage: 'queue', seq: 1, t: 0 }
  sim.setQueuePeers(() => [peer])
  let me = q0[6].left + 1
  assert.ok(sim.joinQueue(a.id, me) >= 0)
  let minAhead = Infinity
  let minBehind = Infinity
  let q = null
  for (let k = 0; k < 90 / DT; k++) {
    q = sim.playerQueue(me)
    if (q?.boarded) break
    // 脚本走：1.65 m/s 往队首，封在 capLeft
    me = Math.max(me - 1.65 * DT, q?.capLeft ?? -Infinity)
    sim.step(DT, focus, 0)
    if (k * DT < 2) continue
    const ls = lefts(sim)
    for (const p of ls) {
      if (p.left < me) minAhead = Math.min(minAhead, me - p.left)
      else minBehind = Math.min(minBehind, p.left - me)
    }
    if (peer.stage === 'queue') minAhead = Math.min(minAhead, me - peer.arc)
    // 真人一直站着：玩家顶到他身后就停
    if (k * DT > 40 && peer.stage === 'queue') {
      assert.ok(me >= peer.arc + 0.75, `玩家停在真人身后 ${(me - peer.arc).toFixed(2)} m`)
    }
  }
  assert.ok(!q?.boarded, '前面有真人一直没走：玩家不放')
  assert.ok(minAhead >= BEHIND_MIN_M, `离前一个人最近 ${minAhead.toFixed(2)} m（不压上去）`)
  assert.ok(minBehind >= BEHIND_MIN_M, `身后最近 NPC ${minBehind.toFixed(2)} m（不压上来）`)
  // 真人上车走了：玩家跟上去，最终放行
  peer.stage = 'idle'
  peer.queue = null
  peer.arc = -1
  for (let k = 0; k < 600 / DT && !q?.boarded; k++) {
    q = sim.playerQueue(me)
    if (q?.boarded) break
    me = Math.max(me - 1.65 * DT, q?.capLeft ?? -Infinity)
    sim.step(DT, focus, 0)
  }
  assert.ok(q?.boarded, '前面的人走完：轮到玩家')
})
