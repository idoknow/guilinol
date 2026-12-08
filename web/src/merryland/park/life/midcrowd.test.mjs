// IDOK-644 V2 midcrowd：移动档切机位后中景（42–130 m 低模圈）人数补回修前约 90%，近处与队伍不退。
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
import { FAR_FLOOR_M } from './demand.ts'
import { FOLLOW, createCrowdSim } from './sim.ts'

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

const dirOf = (p, q) => {
  const dx = q[0] - p[0]
  const dz = q[1] - p[1]
  const L = Math.hypot(dx, dz)
  return [dx / L, dz / L]
}

const GATE = [125, 254]
const GATE_LOOK = [109, 254]
const CASTLE = [225, -40]
const CASTLE_LOOK = [229, -61.5]
const CAROUSEL = [169, 119]
const CAROUSEL_LOOK = [177.5, 112]

// 修前 2a72a940：60 s 42–130 m 低模圈均值 55.2 人、40 m 内均值 74.2 人；开工时 feat：切后第 1 步 10.2 人、60 s 34.5 人。
test('移动档中景人数：梦幻城堡切旋转木马，切后 42–130 m 低模圈不空、60 s 均值 ≥ 50；玩家 40 m 内不少于修前', async () => {
  const { paths, dests } = await parkDests()
  const bad = []
  const gateF = dirOf(GATE, GATE_LOOK)
  const castleF = dirOf(CASTLE, CASTLE_LOOK)
  const carouselF = dirOf(CAROUSEL, CAROUSEL_LOOK)
  const seeds = [11, 33, 55, 77, 99, 123]

  // 一步跳 > 30 m 的游客步前必须在低模圈外（看不见）。唯一例外：切镜头那一步（cut）被排进队尾的人——
  // qflow 切机位补队把附近闲人直接排进队尾（画面本来就是新的）；中景补人（cutMidRing）落的是驻足 / 拍照 / 长椅，不进队，照样要从圈外来。
  const stepChecked = (sim, seed, dt, focus, facing, prevX, prevZ, cut) => {
    const agents = sim.agents
    for (let i = 0; i < agents.length; i++) {
      prevX[i] = agents[i].x
      prevZ[i] = agents[i].z
    }
    sim.step(dt, focus, 0, facing)
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]
      const move = Math.hypot(a.x - prevX[i], a.z - prevZ[i])
      if (move <= 30 || (cut && a.activity === 'queue')) continue
      const dist = Math.hypot(prevX[i] - focus[0], prevZ[i] - focus[1])
      if (!(dist > FAR_FLOOR_M.mobile)) {
        bad.push(`种子 ${seed} 游客 ${i}：在 ${dist.toFixed(0)} m 处一步跳 ${move.toFixed(0)} m（低模圈 ${FAR_FLOOR_M.mobile} m 内不许凭空消失）`)
      }
    }
  }

  let ring1Sum = 0
  let ring60Sum = 0
  let near40Sum = 0
  for (const seed of seeds) {
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]], seed })
    const nAgents = sim.agents.length
    const prevX = new Float64Array(nAgents)
    const prevZ = new Float64Array(nAgents)
    for (let k = 0; k < 600; k++) sim.step(0.5, GATE, 0, gateF)
    for (let k = 0; k < 600; k++) stepChecked(sim, seed, 0.1, CASTLE, castleF, prevX, prevZ, k === 0)
    for (let k = 1; k <= 600; k++) {
      stepChecked(sim, seed, 0.1, CAROUSEL, carouselF, prevX, prevZ, k === 1)
      if (k === 1) {
        let ring = 0
        for (const a of sim.agents) {
          const d2 = (a.x - CAROUSEL[0]) ** 2 + (a.z - CAROUSEL[1]) ** 2
          if (d2 > 42 * 42 && d2 <= 130 * 130) ring++
        }
        ring1Sum += ring
      } else if (k === 600) {
        let ring = 0
        let near40 = 0
        for (const a of sim.agents) {
          const d2 = (a.x - CAROUSEL[0]) ** 2 + (a.z - CAROUSEL[1]) ** 2
          if (d2 > 42 * 42 && d2 <= 130 * 130) ring++
          if (d2 <= 40 * 40) near40++
        }
        ring60Sum += ring
        near40Sum += near40
      }
    }
  }

  const ring1Mean = ring1Sum / seeds.length
  const ring60Mean = ring60Sum / seeds.length
  const near40Mean = near40Sum / seeds.length
  if (!(ring60Mean >= 50)) bad.push(`mobile 城堡切木马 60 s 42–130 m 低模圈均值：实测 ${ring60Mean.toFixed(1)} 人，目标 ≥ 50 人（修前 2a72a940 为 55.2，开工 feat 34.5）`)
  if (!(ring1Mean >= 45)) bad.push(`mobile 城堡切木马 切后第 1 步 42–130 m 低模圈均值：实测 ${ring1Mean.toFixed(1)} 人，目标 ≥ 45 人（开工 feat 10.2）`)
  if (!(near40Mean >= 74.2)) bad.push(`mobile 城堡切木马 60 s 玩家 40 m 内人数均值：实测 ${near40Mean.toFixed(1)} 人，目标 ≥ 74.2 人（修前 2a72a940）`)
  assert.deepEqual(bad, [])
})

test('中景参数与画人半径同步：移动档 queueDonorM 在画人圈外、midIn = 近模半径；桌面不开中景补人', () => {
  const bad = []
  const crowdSrc = readFileSync(new URL('./crowd.ts', import.meta.url), 'utf8')
  const mDraw = crowdSrc.match(/\b(?:const|let)\s+LIFE_DRAW\b[\s\S]*?=\s*\{/)
  const draw = {}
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
      const mNearR = lifeDraw.match(new RegExp(`\\b${tier}\\s*:\\s*\\{[^}]*?\\bnearR\\s*:\\s*(\\d+)`))
      const mMidR = lifeDraw.match(new RegExp(`\\b${tier}\\s*:\\s*\\{[^}]*?\\bmidR\\s*:\\s*(\\d+)`))
      if (!mNearR) bad.push(`crowd.ts LIFE_DRAW 未找到 ${tier}.nearR`)
      if (!mMidR) bad.push(`crowd.ts LIFE_DRAW 未找到 ${tier}.midR`)
      if (mNearR && mMidR) {
        const nearR = Number(mNearR[1])
        const midR = Number(mMidR[1])
        draw[tier] = { nearR, midR }
        if (FOLLOW[tier].midIn !== nearR) {
          bad.push(`${tier} FOLLOW.midIn：实测 ${FOLLOW[tier].midIn}，目标 ${nearR}（crowd.ts LIFE_DRAW.${tier}.nearR）`)
        }
        if (!(FOLLOW[tier].queueDonorM >= midR + 6)) {
          bad.push(`${tier} FOLLOW.queueDonorM：实测 ${FOLLOW[tier].queueDonorM}，目标 ≥ ${midR + 6}（LIFE_DRAW.${tier}.midR + 6）`)
        }
      }
    }
  }

  if (!(FOLLOW.mobile.cutMid >= 50)) bad.push(`mobile FOLLOW.cutMid：实测 ${FOLLOW.mobile.cutMid}，目标 ≥ 50`)
  if (FOLLOW.desktop.cutMid !== 0) bad.push(`desktop FOLLOW.cutMid：实测 ${FOLLOW.desktop.cutMid}，目标 0（桌面三角余量紧，不开）`)
  if (draw.mobile) {
    const placeIn = FOLLOW.mobile.r + 2
    const placeOut = draw.mobile.midR - 8
    if (!(placeIn < placeOut)) {
      bad.push(`mobile 中景补人落点带：实测 ${placeIn} ≥ ${placeOut}，目标 FOLLOW.mobile.r + 2 < LIFE_DRAW.mobile.midR - 8`)
    }
  }
  assert.deepEqual(bad, [])
})
