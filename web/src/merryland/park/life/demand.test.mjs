// IDOK-644 V2 排队人流：demand.ts 分档目标 + sim 稳态（真园区数据：迷宫、围栏、流程项目全开，同 park.ts / crowd.ts 接线）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PARK, returnDoorPoint } from '../../contract.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes, withMazeQueues } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf, withEnclosureQueues } from '../dress/enclosure.ts'
import { FLOW_BIG, rideDuration } from '../play/ride-flow.ts'
import { DEMAND_BAND, ENROUTE_NEAR_M, FAR_SCALE, HOLD_LOW_S, HOLD_S, LOCAL, QUEUE_BUDGET, SETPOINT, budgetShare, demandGain, demandTierOf, fillNeed, localScale, npcBatch, queueBand, setpoint } from './demand.ts'
import { createCrowdSim, CROWD_TIER, FOLLOW } from './sim.ts'

test('分档：老板点名的热门项目归 hot；观演 / 步行游览 / 售票处归 small；园区每个带队项目都登记了', async () => {
  for (const id of ['pacific.coaster', 'pirate.ship', 'pacific.laser', 'europe.kart', 'china.spin']) assert.equal(demandTierOf(id), 'hot', id)
  for (const id of ['china.shenma', 'west.castle', 'dream.castle', 'gate.queue-n']) assert.equal(demandTierOf(id), 'small', id)
  assert.equal(demandTierOf('x.unknown'), null, '没登记 = 不调控（旧行为）')
  const { dests } = await parkDests()
  const missing = dests.filter(d => d.kind === 'attraction' && !demandTierOf(d.id)).map(d => d.id)
  assert.deepEqual(missing, [], '新项目要在 demand.ts DEMAND_TIER 登记一行')
})

test('目标区间：白天 hot 50–80% / normal 30–50% / small 2–4 人；夜里整体降一档，黄昏线性过渡', () => {
  const near = (b, lo, hi) => Math.abs(b.lo - lo) < 1e-9 && Math.abs(b.hi - hi) < 1e-9
  assert.ok(near(queueBand('hot', 48, 0), 24, 38.4))
  assert.ok(near(queueBand('normal', 80, 0), 24, 40))
  assert.ok(near(queueBand('small', 48, 0), 2, 4))
  assert.ok(near(queueBand('small', 3, 0), 2, 3), 'small 不超过队位')
  assert.ok(near(queueBand('hot', 48, 0, undefined, 0.5), 12, 19.2), '远近系数整段缩放')
  for (const t of ['hot', 'normal', 'small']) {
    const d = queueBand(t, 48, 0)
    const n = queueBand(t, 48, 1)
    const h = queueBand(t, 48, 0.5)
    assert.ok(n.hi <= d.lo + 1e-9, `${t}：夜里上沿 ≤ 白天下沿（降一档）`)
    assert.ok(h.lo < d.lo && h.lo > n.lo, `${t}：黄昏在两档之间`)
    assert.equal(DEMAND_BAND.night[t].lo < DEMAND_BAND.day[t].lo, true)
  }
})

test('远近：玩家附近全额，画不到的远处队降到 FAR_SCALE；增益到上沿为 0；每班放行不超过车容量', () => {
  for (const t of ['desktop', 'mobile']) {
    const { fullM, farM } = LOCAL[t]
    assert.equal(localScale(0, t), 1)
    assert.equal(localScale(fullM, t), 1)
    assert.equal(localScale(farM + 50, t), FAR_SCALE)
    const mid = localScale((fullM + farM) / 2, t)
    assert.ok(mid < 1 && mid > FAR_SCALE, `${t}：圈边线性过渡`)
  }
  assert.ok(LOCAL.mobile.farM <= 130 && LOCAL.desktop.farM <= 190, '降到底的队都在画人半径（桌面 190 / 移动 130 m）以内就开始降')
  const b = queueBand('hot', 48, 0)
  assert.equal(demandGain(b.hi, b), 0, '到上沿没人再往那走')
  assert.equal(demandGain(b.hi + 5, b), 0)
  assert.ok(demandGain(0, b) > demandGain(b.lo, b) && demandGain(b.lo, b) > 0)
  assert.equal(npcBatch(0, 24, b), 0)
  assert.equal(npcBatch(3, 24, b), 1, '队短：每班只走 1 人（整组），队伍往目标长')
  assert.equal(npcBatch(3, 24, b, HOLD_S - 1), 0, '队短于下沿且刚放过：这班攒人')
  assert.equal(npcBatch(Math.ceil(b.lo), 24, b, 0), 0, '到下沿、没到设定点：刚放过也攒（不把队放回下沿以下）')
  assert.equal(npcBatch(30, 24, b, 0), 1, '过设定点照常放，不攒')
  const s = queueBand('small', 13, 0)
  assert.equal(npcBatch(2, 16, s, 30), 0, '小项目 2 人（下沿）：攒着，不一班放空')
  assert.ok(npcBatch(4, 16, s, 30) >= 1 && 4 - npcBatch(4, 16, s, 30) >= s.lo, '超设定点只放多出的，队留在下沿以上')
  const n = queueBand('small', 13, 1)
  assert.equal(npcBatch(1, 16, n, HOLD_S), 0, '夜里小项目只剩下沿 1 人：放了就空，过 HOLD_S 也攒着')
  assert.equal(npcBatch(1, 16, n, HOLD_LOW_S), 1, '攒到 HOLD_LOW_S 照样放 1 人，队伍不卡死')
  assert.equal(npcBatch(Math.ceil(b.lo) + 1, 24, b, HOLD_S), 1, '下沿以上、没到设定点：HOLD_S 到点照常放 1 人')
  assert.ok(npcBatch(48, 24, b) <= 24, '不超车容量')
  assert.ok(npcBatch(40, 24, b) >= 40 - b.hi, '超上沿：多放，队伍回到区间')
})

/** 真园区目的地（crowd.ts destinationsOf 同口径）。迷宫 / 围合规划一次约 4 s，全文件共用一份（sim 只读不改）。 */
let parkOnce
const parkDests = () => (parkOnce ??= buildPark())
async function buildPark() {
  const specs0 = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs0.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs0.flatMap(s => s.attractions)
  const extra = specs0.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows: new Map(attractions.map(a => [a.id, {}])) })
  const specs = withEnclosureQueues(withMazeQueues(specs0, mazes), enc)
  const dests = []
  for (const spec of specs) {
    const draw = spec.crowd.draw
    const land = spec.id
    for (const a of spec.attractions) {
      if (a.queue.length < 2 || a.capacity <= 0) continue
      const e = enc.get(a.id)
      const m = mazes.get(a.id)
      const flow = e && m ? { geo: riderGeoOf(e, m), big: a.site ? FLOW_BIG[a.site] : undefined, rideS: rideDuration(a.cycleS) } : undefined
      const w = 2.2 * draw * (a.kind === 'transport' ? 1.5 : 1) * (1 + 0.15 * a.thrill)
      dests.push({ id: a.id, at: a.entrance, weight: w, kind: 'attraction', queue: flow ? flow.geo.queue : a.queue, capacity: a.capacity, rounds: QUEUE_ROUNDS[a.kind], cycleS: a.cycleS, land, flow })
    }
    spec.crowd.linger.forEach((p, i) => dests.push({ id: `${land}.linger-${i}`, at: p, weight: 1.2 * draw, kind: 'linger', land }))
    for (const b of spec.beats) {
      const filler = /\.road-\d+$/.test(b.id)
      if (b.kind === 'photo') dests.push({ id: b.id, at: b.at, weight: 1.5 * draw, kind: 'photo', land })
      else if (b.kind === 'look' || b.kind === 'buy') dests.push({ id: b.id, at: b.at, weight: (filler ? 0.12 : 0.5) * draw, kind: 'linger', land })
      else if (b.kind === 'rest') dests.push({ id: b.id, at: b.at, weight: 0.6 * draw, kind: 'bench', land })
    }
  }
  const door = returnDoorPoint()
  dests.push({ id: 'exit-0', at: [door.x, door.z], weight: 0.4, kind: 'exit' })
  return { paths, dests }
}

/** 队位数 = 迷宫折线长 / 0.7 m（登记了需求档的项目 NPC 排队上限同口径）。 */
const slotsOf = d => {
  let len = 0
  for (let k = 1; k < d.queue.length; k++) len += Math.hypot(d.queue[k][0] - d.queue[k - 1][0], d.queue[k][1] - d.queue[k - 1][1])
  return Math.floor(len / 0.7 + 1e-6)
}

/** 站在 stand 看 look，跑 simS 秒（seed 缺省 = sim 默认种子），返回 → 玩家 130 m 内各项目平均排队人数、全程最大值。 */
function steady({ paths, dests }, tier, night, stand, look, simS, seed) {
  const sim = createCrowdSim({ paths, destinations: dests, tier, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], ...(seed === undefined ? {} : { seed }) })
  const dx = look[0] - stand[0]
  const dz = look[1] - stand[1]
  const L = Math.hypot(dx, dz)
  const facing = [dx / L, dz / L]
  const near = dests.filter(d => d.kind === 'attraction' && Math.hypot(d.at[0] - stand[0], d.at[1] - stand[1]) <= 130)
  const acc = new Map(near.map(d => [d.id, { sum: 0, n: 0, max: 0 }]))
  const DT = 0.2
  const warm = simS * 0.5
  let pile = 0
  for (let t = 0; t < simS; t += DT) {
    sim.step(DT, stand, night, facing)
    if (t < warm) continue
    for (const d of near) {
      const q = sim.queueLength(d.id)
      const a = acc.get(d.id)
      a.sum += q
      a.n++
      a.max = Math.max(a.max, q)
    }
    // 队满路过不停：没有游客以「项目」为目标原地逗留（旧行为在迷宫口堆人看热闹）
    for (const g of sim.agents) if (g.activity === 'linger' && near.some(d => d.id === g.target)) pile++
  }
  return { near, acc, pile }
}

// 热门 / 一般按队位比例，small 按人数；只验玩家 fullM + 10 m 内的队（桌面 70 / 移动 50 m，看得清队里几个人的距离）。
// 容差：稳态平均有起伏，热门 / 一般下沿 −0.08、上沿 +0.05，small 下沿 −0.6 人。
// 蹦极：78 个队位（每班只坐 2 人），飞艇冲浪机位 49 m 处照常按比例验。
const CAMS = [
  ['镭射战船码头', [87.3, 119.6], [96, 102]],
  ['D 式漂移', [2.6, -11.1], [11, -12.5]],
  ['飞艇冲浪', [129, 24], [115, 21]],
  ['极限旋转', [236.1, 130.5], [236, 150]],
]
const BAND = { day: { hot: [0.5, 0.8], normal: [0.3, 0.5], small: [2, 4] }, night: { hot: [0.3, 0.5], normal: [0.15, 0.3], small: [1, 2] } }

/** 验带宽的距离与队位门槛：fullM + 10 m 内、队位 ≥ 8（全园覆盖测试同口径）。 */
const checked = (d, stand, tier) => Math.hypot(d.at[0] - stand[0], d.at[1] - stand[1]) <= LOCAL[tier].fullM + 10 && slotsOf(d) >= 8

function check(park, tier, night, cams = CAMS, seed) {
  const bad = []
  const seen = { hot: [], normal: [], small: [] }
  for (const [name, stand, look] of cams) {
    const { near, acc, pile } = steady(park, tier, night, stand, look, 600, seed)
    if (pile > 0) bad.push(`机位「${name}」：迷宫口有人堆着看（${pile} 人·帧）`)
    for (const d of near) {
      const t = demandTierOf(d.id)
      const slots = slotsOf(d)
      const a = acc.get(d.id)
      const mean = a.sum / a.n
      if (a.max > slots) bad.push(`机位「${name}」旁 ${d.id}：最多 ${a.max} 人 > 队位 ${slots}（硬塞）`)
      const dist = Math.hypot(d.at[0] - stand[0], d.at[1] - stand[1])
      if (!checked(d, stand, tier)) continue
      // 下沿按离玩家远近折算（demand.localScale：fullM 外开始降），上沿不折
      const [lo0, hi] = BAND[night > 0.5 ? 'night' : 'day'][t]
      const lo = lo0 * localScale(dist, tier)
      const v = t === 'small' ? mean : mean / slots
      seen[t].push(`${d.id} ${t === 'small' ? v.toFixed(1) + ' 人' : (v * 100).toFixed(0) + '%'}`)
      const ok = t === 'small' ? v >= lo - 0.6 && v <= hi + 1 : v >= lo - 0.08 && v <= hi + 0.05
      if (!ok) bad.push(`${seed === undefined ? '' : `种子 ${seed} `}机位「${name}」旁 ${d.id}（${t}）${t === 'small' ? v.toFixed(1) + ' 人' : (v * 100).toFixed(0) + '%'}，目标 ${t === 'small' ? `${lo}–${hi} 人` : `${lo * 100}–${hi * 100}%`}`)
    }
  }
  return { bad, seen }
}

test('稳态（桌面 400 人，白天）：玩家身边的队落在目标区间、满了不硬塞、迷宫口不堆人', async t => {
  const { bad, seen } = check(await parkDests(), 'desktop', 0)
  t.diagnostic(JSON.stringify(seen))
  assert.deepEqual(bad, [], JSON.stringify(seen))
  assert.ok(seen.hot.length >= 4 && seen.normal.length >= 2 && seen.small.length >= 1, JSON.stringify(seen))
})

test('稳态（移动 200 人，白天）：同口径', async t => {
  const { bad, seen } = check(await parkDests(), 'mobile', 0)
  t.diagnostic(JSON.stringify(seen))
  assert.deepEqual(bad, [], JSON.stringify(seen))
})

test('稳态（桌面，夜里）：整体降一档', async t => {
  const { bad, seen } = check(await parkDests(), 'desktop', 1)
  t.diagnostic(JSON.stringify(seen))
  assert.deepEqual(bad, [], JSON.stringify(seen))
})

test('走到新区域：队伍边走边补（人从视野外的路上走进去，不在画面里凭空冒），2 分钟内到下沿附近；瞬移那一下附近人数不超过原来的补人上限', async () => {
  const park = await parkDests()
  const A = [87.3, 119.6]
  const B = [236.1, 130.5]
  const LOOK = [236, 150]
  const dirOf = (p, q) => {
    const dx = q[0] - p[0]
    const dz = q[1] - p[1]
    const L = Math.hypot(dx, dz)
    return [dx / L, dz / L]
  }
  const spin = park.dests.find(d => d.id === 'china.spin')
  const lo = queueBand('hot', slotsOf(spin), 0).lo
  for (const tier of ['desktop', 'mobile']) {
    for (const mode of ['walk', 'teleport']) {
      const sim = createCrowdSim({ paths: park.paths, destinations: park.dests, tier, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]] })
      const DT = 0.1
      for (let t = 0; t < 600; t += DT) sim.step(DT, A, 0, dirOf(A, [96, 102]))
      let pops = 0
      const prev = sim.agents.map(g => [g.x, g.z])
      const watch = (p, f) => {
        // 一步跳 > 30 m 的游客：落点必须在视野外（相机在玩家身后 6 m，夹角 > 72°）或离玩家 > 画人半径
        const ex = p[0] - f[0] * 6
        const ez = p[1] - f[1] * 6
        sim.agents.forEach((g, i) => {
          if (Math.hypot(g.x - prev[i][0], g.z - prev[i][1]) > 30) {
            const vx = g.x - ex
            const vz = g.z - ez
            const vl = Math.hypot(vx, vz)
            if (vl < 190 && (vx * f[0] + vz * f[1]) / vl > 0.3) pops++
          }
          prev[i][0] = g.x
          prev[i][1] = g.z
        })
      }
      if (mode === 'walk') {
        const f = dirOf(A, B)
        const L = Math.hypot(B[0] - A[0], B[1] - A[1])
        for (let t = 0; t < L / 3; t += DT) {
          const k = (t * 3) / L
          const p = [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k]
          sim.step(DT, p, 0, f)
          watch(p, f)
        }
      }
      const f = dirOf(B, LOOK)
      const { r, want, cutQueue } = FOLLOW[tier]
      const localOf = () => sim.agents.filter(g => Math.hypot(g.x - B[0], g.z - B[1]) <= r).length
      const before = localOf()
      sim.step(DT, B, 0, f)
      const jumped = localOf()
      if (mode === 'walk') watch(B, f)
      for (let t = 0; t < 120; t += DT) {
        sim.step(DT, B, 0, f)
        if (mode === 'walk') watch(B, f)
      }
      const after = sim.queueLength('china.spin')
      if (mode === 'walk') assert.equal(pops, 0, `${tier}：边走边补时有 ${pops} 人在画面里凭空出现`)
      // 瞬移（切镜头）那一下附近人数至多补到 want（移动档另加 cutQueue 人直接排进队尾：want 36 不够一条热门大队，移动档画人名额有上限，三角不涨过上限），其余由附近游客改道、远处游客走进去慢慢补
      else assert.ok(jumped <= Math.max(before, want + cutQueue) + 2, `${tier}：瞬移后附近 ${jumped} 人，超过补人上限 ${Math.max(before, want + cutQueue)}`)
      assert.ok(after >= lo * 0.8, `${tier}：${mode === 'walk' ? '走到' : '瞬移到'}极限旋转 2 分钟后队里 ${after} 人（下沿 ${lo}）`)
    }
  }
})

test('小车项目队长过 rounds 批：玩家入队插在第 rounds 批末尾（不拆组），前面至多 rounds × capacity 人，之后只减不增、轮得到', async () => {
  const park = await parkDests()
  const kart = park.dests.find(d => d.id === 'europe.kart')
  const lim = kart.rounds * kart.capacity
  const stand = [2.6, -11.1]
  const look = [0.11, -0.99]
  const sim = createCrowdSim({ paths: park.paths, destinations: park.dests, tier: 'desktop', spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]] })
  const DT = 0.1
  for (let t = 0; t < 400; t += DT) sim.step(DT, stand, 0, look)
  const before = sim.queueLength('europe.kart')
  assert.ok(before > lim, `卡丁车队只有 ${before} 人，没长过 ${lim}`)
  const ahead = sim.joinQueue('europe.kart')
  assert.ok(ahead >= 0 && ahead <= lim, `玩家前面 ${ahead} 人 > ${lim}`)
  assert.equal(sim.queueLength('europe.kart'), before, 'NPC 人数变了')
  let last = ahead
  let boarded = null
  for (let t = 0; t < 900 && !boarded; t += DT) {
    sim.step(DT, stand, 0, look)
    const q = sim.playerQueue()
    if (!q) continue
    if (q.boarded) boarded = q
    else {
      assert.ok(q.ahead <= last, '前面人数变多了')
      last = q.ahead
    }
  }
  assert.ok(boarded, '一直没轮到玩家')
})

test('补队缺口 fillNeed：补到设定点（往上取整），且不超上沿（往下取整）', () => {
  const n = queueBand('small', 13, 1)
  assert.equal(fillNeed(0, n), 2, '夜里小项目空队：补到设定点 2 人（只补到下沿 1 人，一放就空）')
  assert.equal(fillNeed(1, n), 1)
  assert.equal(fillNeed(2, n), 0)
  assert.equal(fillNeed(5, n), 0, '超上沿不派')
  assert.equal(fillNeed(0, { lo: 0.9, hi: 1.8 }), 1, '远处折算后上沿不到整人：按上沿截，不往外溢')
  assert.equal(fillNeed(1, { lo: 0.9, hi: 1.8 }), 0)
  const b = queueBand('hot', 48, 0)
  assert.equal(fillNeed(0, b), Math.ceil(b.lo + SETPOINT * (b.hi - b.lo)))
  for (let q = 0; q <= b.hi; q++) assert.ok(q + fillNeed(q, b) <= b.hi + 1e-9, `已有 ${q} 人：补完超上沿`)
  assert.equal(fillNeed(45, b), 0, '超上沿不派')
})

// 种子 66 夜里站在 D 式漂移看卡丁车：熊猫城堡（small，夜里 1–2 人）旧口径把 210 / 370 m 外走来的两人算成已补上，队空 4 分钟（平均 0.4 人）。
const DRIFT = [[2.6, -11.1], [11, -12.5]]
const probes = new Map()
/**
 * 跑 600 s（前 300 s 预热），每 2 s 采样玩家 fullM + 10 m 内带需求档的项目：平均队长，
 * 以及「远客占位」最长持续秒数 = 已排 + 近处在途（园路 ≤ ENROUTE_NEAR_M）< 下沿、但算上远处在途就 ≥ 下沿 − 1（旧口径缺口 < 1，不补）。
 */
function probe(park, tier, night, seed, [stand, look]) {
  const key = `${tier}/${night}/${seed}/${stand}`
  if (probes.has(key)) return probes.get(key)
  const { paths, dests } = park
  const sim = createCrowdSim({ paths, destinations: dests, tier, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
  const L = Math.hypot(look[0] - stand[0], look[1] - stand[1])
  const facing = [(look[0] - stand[0]) / L, (look[1] - stand[1]) / L]
  const near = dests.filter(d => d.kind === 'attraction' && demandTierOf(d.id) && checked(d, stand, tier))
  const st = new Map(near.map(d => {
    const b = queueBand(demandTierOf(d.id), slotsOf(d), night, undefined, localScale(Math.hypot(d.at[0] - stand[0], d.at[1] - stand[1]), tier))
    return [d.id, { lo: b.lo, sum: 0, n: 0, run: 0, maxRunS: 0 }]
  }))
  const DT = 0.2
  for (let k = 0; k < 3000; k++) {
    sim.step(DT, stand, night, facing)
    if (k < 1500 || k % 10 !== 9) continue
    const en = new Map(near.map(d => [d.id, { nearN: 0, all: 0 }]))
    for (const g of sim.agents) {
      const e = g.activity === 'walk' && en.get(g.target)
      if (!e) continue
      const d = near.find(x => x.id === g.target)
      const r = paths.route([g.x, g.z], d.at)
      e.all++
      if ((r ? r.lengthM : Math.hypot(g.x - d.at[0], g.z - d.at[1])) <= ENROUTE_NEAR_M) e.nearN++
    }
    for (const d of near) {
      const s = st.get(d.id)
      const q = sim.queueLength(d.id)
      const e = en.get(d.id)
      s.sum += q
      s.n++
      s.run = q + e.nearN < s.lo - 1e-9 && s.lo - q - e.all < 1 ? s.run + 2 : 0
      s.maxRunS = Math.max(s.maxRunS, s.run)
    }
  }
  const out = new Map([...st].map(([id, s]) => [id, { mean: s.sum / s.n, maxFarRunS: s.maxRunS }]))
  probes.set(key, out)
  return out
}

test('种子 66（另加 77）夜里：欧洲熊猫城堡稳态 ≥ 1 人（远客不占位后近处有人补）', async () => {
  const park = await parkDests()
  for (const seed of [66, 77]) {
    const panda = probe(park, 'desktop', 1, seed, DRIFT).get('europe.panda')
    assert.ok(panda, '熊猫城堡不在 D 式漂移机位验收范围内')
    assert.ok(panda.mean >= 1, `种子 ${seed}：熊猫城堡夜里平均 ${panda.mean.toFixed(2)} 人 < 1`)
  }
})

test('远客不占缺口：种子 66 夜里，近处缺人、远处有人在路上时，补队不等远客（这种时段 ≤ 10 s）', async () => {
  const park = await parkDests()
  const bad = []
  for (const [id, o] of probe(park, 'desktop', 1, 66, DRIFT)) if (o.maxFarRunS > 10) bad.push(`${id}：远客占位 ${o.maxFarRunS} s`)
  assert.deepEqual(bad, [])
})

// 全园：原 4 个机位 + 下面 6 个，桌面 fullM + 10 m 内覆盖园区每个带队、队位 ≥ 8 的项目。
const ALL_CAMS = [
  ['正门售票', [125, 254], [109, 254]],
  ['旋转木马', [169, 119], [177.5, 112]],
  ['神马', [146, 200], [136, 194.5]],
  ['梦幻城堡', [225, -40], [229, -61.5]],
  ['海盗船', [85, -35], [83.5, -24]],
  ['曼陀罗', [-100, -140], [-80, -158.5]],
]

test('全园项目白天 / 夜里（桌面）：稳态队长都在带宽内', async t => {
  const park = await parkDests()
  const missed = park.dests.filter(d => d.kind === 'attraction' && demandTierOf(d.id) && slotsOf(d) >= 8 && ![...CAMS, ...ALL_CAMS].some(([, stand]) => checked(d, stand, 'desktop')))
  assert.deepEqual(missed.map(d => d.id), [], '机位没覆盖到的项目')
  for (const night of [0, 1]) {
    const { bad, seen } = check(park, 'desktop', night, ALL_CAMS)
    t.diagnostic(`${night ? '夜' : '日'} ${JSON.stringify(seen)}`)
    assert.deepEqual(bad, [], JSON.stringify(seen))
  }
})

test('人数预算 budgetShare：由近到远分设定点名额，分到一部分的按比例、再远的 0；桌面 10 个验收机位不触发', async () => {
  const out = new Float64Array(4)
  budgetShare([1, 0, 3, 2], 4, [30, 50, 40, 20], 90, out)
  assert.deepEqual([...out], [1, 1, 0, 0.5], '下标 1、0 先分满，3 分到一半，最远的 2 分不到')
  budgetShare([1, 0, 3, 2], 4, [30, 50, 40, 20], 140, out)
  assert.deepEqual([...out], [1, 1, 1, 1], '够分：全给，同没预算')
  // sim 口径：项目园路点离玩家的距离；白天设定点最高，够分夜里也够
  const { paths, dests } = await parkDests()
  const road = dests.filter(d => d.kind === 'attraction' && demandTierOf(d.id)).map(d => {
    const h = paths.nearest(d.at[0], d.at[1])
    return [d, paths.pointAt(h.edge, h.s)]
  })
  const budget = QUEUE_BUDGET * CROWD_TIER.desktop.simulated
  for (const [name, stand] of [...CAMS, ...ALL_CAMS]) {
    let sum = 0
    for (const [d, p] of road) sum += setpoint(queueBand(demandTierOf(d.id), slotsOf(d), 0, undefined, localScale(Math.hypot(p.x - stand[0], p.z - stand[1]), 'desktop')))
    assert.ok(sum <= budget, `桌面机位「${name}」全园设定点合计 ${sum.toFixed(0)} 人 > 预算 ${budget}`)
  }
})

test('稳态（移动，夜里）：整体降一档', async t => {
  const { bad, seen } = check(await parkDests(), 'mobile', 1)
  t.diagnostic(JSON.stringify(seen))
  assert.deepEqual(bad, [], JSON.stringify(seen))
})

// 移动档只验 fullM + 10 = 50 m 内：10 个机位覆盖不到魔术城堡、梦幻水世界、熊猫城堡、游湖码头，另加 4 个机位。
const MOBILE_CAMS = [
  ['魔术城堡', [222, 71], [219, 67]],
  ['梦幻水世界', [269.2, -47], [274, -58]],
  ['熊猫城堡', [15.7, -57.9], [18, -59]],
  ['游湖码头', [-51.5, -185.2], [-60, -190]],
]

test('全园项目白天 / 夜里（移动 200 人）：稳态队长都在带宽内（下沿按 LOCAL.mobile 折算）', async t => {
  const park = await parkDests()
  const cams = [...CAMS, ...ALL_CAMS, ...MOBILE_CAMS]
  const missed = park.dests.filter(d => d.kind === 'attraction' && demandTierOf(d.id) && slotsOf(d) >= 8 && !cams.some(([, stand]) => checked(d, stand, 'mobile')))
  assert.deepEqual(missed.map(d => d.id), [], '机位没覆盖到的项目')
  // 原 4 个机位白天 / 夜里上面两条已验
  for (const night of [0, 1]) {
    const { bad, seen } = check(park, 'mobile', night, [...ALL_CAMS, ...MOBILE_CAMS])
    t.diagnostic(`${night ? '夜' : '日'} ${JSON.stringify(seen)}`)
    assert.deepEqual(bad, [], JSON.stringify(seen))
  }
})

// 移动档白天站在旋转木马 / 梦幻城堡，全园设定点合计 243 / 235 人，比 200 人还多：没有人数预算时人卡在稍远的队里，
// 身边过山车 41–49%（下沿 49%）、种子 66 小城堡平均 1 人（下沿 2）。预算由近到远分后，换种子也守得住。
test('移动档人手紧的机位（白天旋转木马 / 梦幻城堡）：4 个种子都在带宽内', async () => {
  const park = await parkDests()
  const cams = ALL_CAMS.filter(([name]) => name === '旋转木马' || name === '梦幻城堡')
  assert.equal(cams.length, 2)
  const bad = []
  for (const seed of [11, 33, 66, 77]) bad.push(...check(park, 'mobile', 0, cams, seed).bad)
  assert.deepEqual(bad, [])
})

// 蹦极 78 个队位、每班 2 座。原来队首会排着 3–4 人组（组不拆、一班坐不下）把整条队冻住、贴着上沿；同组人数按项目座位数封顶后，桌面 8 个种子均值约 21%（demand-qflow.test.mjs 另验 8 个种子 ≤ 30% 且队首不卡死）。
test('夜里蹦极（飞艇冲浪机位）：桌面 / 移动换 4 个种子都在带宽内（贴上沿的种子 33 也在）', async () => {
  const park = await parkDests()
  const bad = []
  for (const tier of ['desktop', 'mobile']) for (const seed of [11, 33, 55, 77]) bad.push(...check(park, tier, 1, [CAMS[2]], seed).bad.map(s => `${tier} ${s}`))
  assert.deepEqual(bad, [])
})
