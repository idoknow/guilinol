// IDOK-644 V2 排队人流 qflow：切机位冷门队不空、移动档低模圈远队保底、夜里蹦极队首不卡死。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { MLD_PARK, returnDoorPoint } from '../../contract.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes, withMazeQueues } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf, withEnclosureQueues } from '../dress/enclosure.ts'
import { FLOW_BIG, rideDuration } from '../play/ride-flow.ts'
import { FAR_FLOOR_M, FAR_FLOOR_PEOPLE, LOCAL, budgetShare, demandTierOf, farFloor, localScale } from './demand.ts'
import { createCrowdSim } from './sim.ts'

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

const dirOf = (p, q) => {
  const dx = q[0] - p[0]
  const dz = q[1] - p[1]
  const L = Math.hypot(dx, dz)
  return [dx / L, dz / L]
}

const roadOf = (paths, d) => {
  const h = paths.nearest(d.at[0], d.at[1])
  return paths.pointAt(h.edge, h.s)
}

const GATE = [125, 254]
const GATE_LOOK = [109, 254]
const CUT = [
  ['pacific.laser', '镭射战船码头', [87.3, 119.6], [96, 102]],
  ['pacific.surf', '飞艇冲浪', [129, 24], [115, 21]],
  ['china.spin', '极限旋转', [236.1, 130.5], [236, 150]],
]

test('budgetShare 保底：低模圈远队先发保底、合计不超预算；不传保底与旧版逐位一致', () => {
  const bad = []
  const checkNear = (label, got, exp) => {
    if (!(Math.abs(got - exp) < 1e-9)) bad.push(`${label}：实测 ${got}，目标 ${exp}`)
  }

  const order = [1, 0, 3, 2]
  const need = [30, 50, 40, 20]

  const out = new Float64Array(4)
  budgetShare(order, 4, need, 90, out)
  const expNoFloor = [1, 1, 0, 0.5]
  for (let i = 0; i < 4; i++) {
    if (out[i] !== expNoFloor[i]) bad.push(`budgetShare 无 floor out[${i}]：实测 ${out[i]}，目标 ${expNoFloor[i]}`)
  }

  const outZero = new Float64Array(4)
  budgetShare(order, 4, need, 90, outZero, [0, 0, 0, 0])
  for (let i = 0; i < 4; i++) {
    if (outZero[i] !== out[i]) bad.push(`budgetShare 全 0 floor out[${i}]：实测 ${outZero[i]}，目标 ${out[i]}（与无 floor 逐位一致）`)
  }

  const outFloor = new Float64Array(4)
  budgetShare(order, 4, need, 90, outFloor, [0, 0, 4, 2])
  const expFloor = [1, 1, 0.1, 0.3]
  for (let i = 0; i < 4; i++) checkNear(`budgetShare 保底 out[${i}]`, outFloor[i], expFloor[i])
  let used = 0
  for (let i = 0; i < 4; i++) used += outFloor[i] * need[i]
  if (!(used <= 90 + 1e-9)) bad.push(`budgetShare 保底合计：实测 ${used}，目标 ≤ 90`)

  const outOver = new Float64Array(2)
  budgetShare([0, 1], 2, [10, 10], 5, outOver, [10, 10])
  for (let i = 0; i < 2; i++) checkNear(`budgetShare 保底超预算 out[${i}]`, outOver[i], 0.25)
  const usedOver = outOver[0] * 10 + outOver[1] * 10
  if (!(usedOver <= 5 + 1e-9)) bad.push(`budgetShare 保底超预算合计：实测 ${usedOver}，目标 ≤ 5`)

  if (FAR_FLOOR_PEOPLE !== 2) bad.push(`FAR_FLOOR_PEOPLE：实测 ${FAR_FLOOR_PEOPLE}，目标 2`)
  checkNear('mobile farFloor(38, 120)', farFloor(38, 120, 'mobile'), 3.8)
  if (farFloor(10, 120, 'mobile') !== 2) bad.push(`mobile farFloor(10, 120)：实测 ${farFloor(10, 120, 'mobile')}，目标 2`)
  if (farFloor(1.4, 120, 'mobile') !== 1.4) bad.push(`mobile farFloor(1.4, 120)：实测 ${farFloor(1.4, 120, 'mobile')}，目标 1.4`)
  if (farFloor(38, 131, 'mobile') !== 0) bad.push(`mobile farFloor(38, 131)：实测 ${farFloor(38, 131, 'mobile')}，目标 0`)
  checkNear('desktop farFloor(38, 150)', farFloor(38, 150, 'desktop'), 3.8)
  if (farFloor(38, 191, 'desktop') !== 0) bad.push(`desktop farFloor(38, 191)：实测 ${farFloor(38, 191, 'desktop')}，目标 0`)

  const crowdSrc = readFileSync(new URL('./crowd.ts', import.meta.url), 'utf8')
  const mDraw = crowdSrc.match(/\b(?:const|let)\s+LIFE_DRAW\b[\s\S]*?=\s*\{/)
  if (!mDraw) {
    bad.push('crowd.ts 未找到 LIFE_DRAW 定义')
  } else {
    const start = mDraw.index + mDraw[0].length - 1
    let depth = 0
    let end = start
    for (; end < crowdSrc.length; end++) {
      if (crowdSrc[end] === '{') depth++
      else if (crowdSrc[end] === '}' && --depth === 0) break
    }
    const lifeDraw = crowdSrc.slice(start, end + 1)
    for (const tier of ['desktop', 'mobile']) {
      const m = lifeDraw.match(new RegExp(`\\b${tier}\\s*:\\s*\\{[^}]*?\\bmidR\\s*:\\s*(\\d+)`))
      if (!m) bad.push(`crowd.ts LIFE_DRAW 未找到 ${tier}.midR`)
      else {
        const midR = Number(m[1])
        if (FAR_FLOOR_M[tier] !== midR) bad.push(`${tier} FAR_FLOOR_M：实测 ${FAR_FLOOR_M[tier]}，目标 crowd.ts LIFE_DRAW.${tier}.midR = ${midR}`)
      }
    }
  }
  assert.deepEqual(bad, [])
})

// 改前切过去 30 s 时镭射码头 15–30%、极限旋转 14–21%（桌面），移动档 6–14%——瞬移只补到 want，其余靠附近路人走过去，要 1–2 分钟。
test('切机位后冷门项目不空队（镭射码头 / 飞艇冲浪 / 极限旋转）：30 s 到 30%，120 s 与稳态在 30–80%', async () => {
  const { paths, dests } = await parkDests()
  const gateF = dirOf(GATE, GATE_LOOK)
  const bad = []
  for (const tier of ['desktop', 'mobile']) {
    for (const [id, name, stand, look] of CUT) {
      const dest = dests.find(d => d.id === id)
      if (!dest) {
        bad.push(`${tier} 「${name}」(${id})：未在 dests 中找到项目`)
        continue
      }
      const slots = slotsOf(dest)
      const f = dirOf(stand, look)
      for (const seed of [11, 33, 55, 77]) {
        const sim = createCrowdSim({ paths, destinations: dests, tier, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
        for (let k = 0; k < 600; k++) sim.step(0.5, GATE, 0, gateF)
        for (let k = 0; k < 300; k++) sim.step(0.1, stand, 0, f)
        const q30 = sim.queueLength(id)
        for (let k = 0; k < 180; k++) sim.step(0.5, stand, 0, f)
        const q120 = sim.queueLength(id)
        let sum = 0
        let n = 0
        for (let k = 0; k < 360; k++) {
          sim.step(0.5, stand, 0, f)
          if (k >= 120 && k % 2 === 1) {
            sum += sim.queueLength(id)
            n++
          }
        }
        const mean = sum / n
        const r30 = q30 / slots
        const r120 = q120 / slots
        const rMean = mean / slots
        if (!(r30 >= 0.3)) bad.push(`${tier} 种子 ${seed} 「${name}」(${id}) 30 s：实测 ${q30}/${slots} (${(r30 * 100).toFixed(1)}%)，目标 ≥ 30%`)
        if (!(r120 >= 0.3 && r120 <= 0.8)) bad.push(`${tier} 种子 ${seed} 「${name}」(${id}) 120 s：实测 ${q120}/${slots} (${(r120 * 100).toFixed(1)}%)，目标 30–80%`)
        if (!(rMean >= 0.3 && rMean <= 0.8)) bad.push(`${tier} 种子 ${seed} 「${name}」(${id}) 稳态(180–300 s)：实测 ${mean.toFixed(1)}/${slots} (${(rMean * 100).toFixed(1)}%)，目标 30–80%`)
      }
    }
  }
  assert.deepEqual(bad, [])
})

// 改前种子 66 / 123 / 7 队首是 4 人组、蹦极一班 2 座，组不拆 → 永远上不去，队冻在 24 人（30.8%），300 s 里一次都没放。
test('夜里蹦极回到带宽内（15–30%），队首不卡死', async () => {
  const { paths, dests } = await parkDests()
  const bad = []
  const bungee = dests.find(d => d.id === 'pacific.bungee')
  if (!bungee) {
    bad.push('pacific.bungee：未在 dests 中找到项目')
    assert.deepEqual(bad, [])
    return
  }
  const slots = slotsOf(bungee)
  const stand = [129, 24]
  const look = [115, 21]
  const f = dirOf(stand, look)
  const cases = [
    ['desktop', [11, 33, 55, 77, 66, 99, 123, 7]],
    ['mobile', [11, 33, 55, 77]],
  ]
  for (const [tier, seeds] of cases) {
    for (const seed of seeds) {
      const sim = createCrowdSim({ paths, destinations: dests, tier, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
      let sum = 0
      let n = 0
      let drops = 0
      let prev = -1
      for (let k = 0; k < 3000; k++) {
        sim.step(0.2, stand, 1, f)
        if (k < 1500) continue
        const q = sim.queueLength('pacific.bungee')
        sum += q
        n++
        if (prev >= 0 && q < prev) drops++
        prev = q
      }
      const mean = sum / n
      const ratio = mean / slots
      if (!(ratio <= 0.3)) bad.push(`${tier} 种子 ${seed} 蹦极(pacific.bungee)：实测 ${mean.toFixed(1)}/${slots} (${(ratio * 100).toFixed(1)}%)，目标 ≤ 30%`)
      if (!(ratio >= 0.15 - 0.05)) bad.push(`${tier} 种子 ${seed} 蹦极(pacific.bungee)：实测 ${mean.toFixed(1)}/${slots} (${(ratio * 100).toFixed(1)}%)，目标 ≥ 10%（15% − 5%）`)
      if (!(drops >= 3)) bad.push(`${tier} 种子 ${seed} 蹦极(pacific.bungee)：300 s 放行 ${drops} 次，目标 ≥ 3 次`)
    }
  }
  assert.deepEqual(bad, [])
})

// 改前梦幻城堡机位 115 m 处 dream.flying、旋转木马机位 110 m 处飞艇冲浪平均 0 人（人数预算由近到远分完，远队一个不剩）；现在低模圈里的远队先发保底（FAR_FLOOR_PEOPLE），画成低模占位。
test('移动档低模圈（70–130 m）里的远队不清空', async () => {
  const { paths, dests } = await parkDests()
  const cams = [
    ['梦幻城堡', [225, -40], [229, -61.5]],
    ['旋转木马', [169, 119], [177.5, 112]],
  ]
  const bad = []
  for (const [name, stand, look] of cams) {
    const targets = []
    for (const d of dests) {
      if (d.kind !== 'attraction') continue
      const dt = demandTierOf(d.id)
      if (dt !== 'hot' && dt !== 'normal') continue
      const p = roadOf(paths, d)
      const dist = Math.hypot(p.x - stand[0], p.z - stand[1])
      if (dist >= 70 && dist <= 130) targets.push({ d, dist })
    }
    if (targets.length < 1) {
      bad.push(`mobile 机位「${name}」：70–130 m 内未找到 hot / normal 远队，目标 ≥ 1 条`)
      continue
    }
    const f = dirOf(stand, look)
    for (const seed of [11, 33]) {
      const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
      const acc = new Map(targets.map(({ d }) => [d.id, { sum: 0, n: 0 }]))
      for (let k = 0; k < 2100; k++) {
        sim.step(0.2, stand, 0, f)
        if (k < 1500 || k % 5 !== 4) continue
        for (const { d } of targets) {
          const a = acc.get(d.id)
          a.sum += sim.queueLength(d.id)
          a.n++
        }
      }
      for (const { d, dist } of targets) {
        const a = acc.get(d.id)
        const mean = a.sum / a.n
        if (!(mean >= 1)) bad.push(`mobile 种子 ${seed} 机位「${name}」远队 ${d.id}（${dist.toFixed(0)} m）：实测均值 ${mean.toFixed(2)} 人，目标 ≥ 1.0 人`)
      }
    }
  }
  assert.deepEqual(bad, [])
})

test('小项目夜里不掉出下沿', async () => {
  const { paths, dests } = await parkDests()
  const cams = [
    ['梦幻城堡', [225, -40], [229, -61.5]],
    ['神马', [146, 200], [136, 194.5]],
    ['正门售票', [125, 254], [109, 254]],
  ]
  const bad = []
  for (const tier of ['desktop', 'mobile']) {
    for (const [name, stand, look] of cams) {
      const targets = []
      for (const d of dests) {
        if (d.kind !== 'attraction' || demandTierOf(d.id) !== 'small') continue
        const dist = Math.hypot(d.at[0] - stand[0], d.at[1] - stand[1])
        if (dist <= LOCAL[tier].fullM + 10 && slotsOf(d) >= 8) targets.push({ d, dist })
      }
      if (targets.length === 0) continue
      const f = dirOf(stand, look)
      for (const seed of [11]) {
        const sim = createCrowdSim({ paths, destinations: dests, tier, spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
        const acc = new Map(targets.map(({ d }) => [d.id, { sum: 0, n: 0 }]))
        for (let k = 0; k < 3000; k++) {
          sim.step(0.2, stand, 1, f)
          if (k < 1500) continue
          for (const { d } of targets) {
            const a = acc.get(d.id)
            a.sum += sim.queueLength(d.id)
            a.n++
          }
        }
        for (const { d, dist } of targets) {
          const a = acc.get(d.id)
          const mean = a.sum / a.n
          const lo = 1 * localScale(dist, tier)
          if (!(mean >= lo - 0.6)) bad.push(`${tier} 种子 ${seed} 机位「${name}」小项目 ${d.id}（${dist.toFixed(0)} m）：实测均值 ${mean.toFixed(2)} 人，目标 ≥ ${(lo - 0.6).toFixed(2)} 人（下沿 ${lo.toFixed(2)} − 0.6）`)
        }
      }
    }
  }
  assert.deepEqual(bad, [])
})

// 修前 = 2a72a940：q120 28.3%、qMean 15.3%、near60 74.2；cutQueue 未让人时：12.1%、4.6%、59.3。
test('移动档梦幻城堡切旋转木马：旧机位的队不锁人，木马队位与身边人数不低于修前；远处让人看不见', async () => {
  const { paths, dests } = await parkDests()
  const bad = []
  const carousel = dests.find(d => d.id === 'china.carousel')
  if (!carousel) {
    bad.push('china.carousel：未在 dests 中找到项目')
    assert.deepEqual(bad, [])
    return
  }
  const slots = slotsOf(carousel)
  const CASTLE = [225, -40]
  const CASTLE_LOOK = [229, -61.5]
  const CAROUSEL = [169, 119]
  const CAROUSEL_LOOK = [177.5, 112]
  const gateF = dirOf(GATE, GATE_LOOK)
  const castleF = dirOf(CASTLE, CASTLE_LOOK)
  const carouselF = dirOf(CAROUSEL, CAROUSEL_LOOK)
  const seeds = [11, 33, 55, 77, 99, 123]

  const stepChecked = (sim, seed, dt, focus, facing, prevAct, prevX, prevZ) => {
    const agents = sim.agents
    for (let i = 0; i < agents.length; i++) {
      prevAct[i] = agents[i].activity
      prevX[i] = agents[i].x
      prevZ[i] = agents[i].z
    }
    sim.step(dt, focus, 0, facing)
    for (let i = 0; i < agents.length; i++) {
      if (prevAct[i] !== 'queue') continue
      const a = agents[i]
      if (a.activity === 'ride' || a.activity === 'board') continue
      const move = Math.hypot(a.x - prevX[i], a.z - prevZ[i])
      if (move <= 50) continue
      const distFocus = Math.hypot(prevX[i] - focus[0], prevZ[i] - focus[1])
      if (!(distFocus > FAR_FLOOR_M.mobile)) {
        bad.push(`种子 ${seed} 游客 ${i}：在 ${distFocus.toFixed(0)} m 处从队里瞬移 ${move.toFixed(0)} m（低模圈 ${FAR_FLOOR_M.mobile} m 内不许）`)
      }
    }
  }

  let q120Sum = 0
  let qMeanSum = 0
  let near60Sum = 0
  for (const seed of seeds) {
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
    const nAgents = sim.agents.length
    const prevAct = new Array(nAgents)
    const prevX = new Float64Array(nAgents)
    const prevZ = new Float64Array(nAgents)
    for (let k = 0; k < 600; k++) sim.step(0.5, GATE, 0, gateF)
    for (let k = 0; k < 600; k++) stepChecked(sim, seed, 0.1, CASTLE, castleF, prevAct, prevX, prevZ)
    let seedQSum = 0
    let seedQN = 0
    for (let k = 1; k <= 1200; k++) {
      stepChecked(sim, seed, 0.1, CAROUSEL, carouselF, prevAct, prevX, prevZ)
      if (k === 600) {
        let near = 0
        for (const a of sim.agents) {
          if ((a.x - CAROUSEL[0]) ** 2 + (a.z - CAROUSEL[1]) ** 2 <= 40 * 40) near++
        }
        near60Sum += near
      }
      if (k >= 300 && k % 10 === 0) {
        seedQSum += sim.queueLength('china.carousel') / slots
        seedQN++
      }
      if (k === 1200) q120Sum += sim.queueLength('china.carousel') / slots
    }
    qMeanSum += seedQSum / seedQN
  }

  const q120Mean = q120Sum / seeds.length
  const qMean = qMeanSum / seeds.length
  const near60Mean = near60Sum / seeds.length
  if (!(q120Mean >= 0.2)) bad.push(`mobile 城堡切木马 120 s 队位均值：实测 ${(q120Mean * 100).toFixed(1)}%，目标 ≥ 20%（修前 28.3%）`)
  if (!(qMean >= 0.1)) bad.push(`mobile 城堡切木马 30–120 s 队位均值：实测 ${(qMean * 100).toFixed(1)}%，目标 ≥ 10%（修前 15.3%）`)
  if (!(near60Mean >= 60)) bad.push(`mobile 城堡切木马 60 s 玩家 40 m 内人数均值：实测 ${near60Mean.toFixed(1)} 人，目标 ≥ 60 人（修前 74.2）`)
  assert.deepEqual(bad, [])
})
