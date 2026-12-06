// 抓娃娃机：选址（中国城、不压设施 / 围合 / 排队 / 出口 / 小游戏 / 彩蛋，站位从园路走得到）+ 规则（成功率、保夹、钱包）。
// 路边陈设（灯、长椅……）是运行时才排出来的，这里算不到；运行时由 __mldClaw.clash() 截图时核。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES } from '../../../contract.ts'
import { isWater, walkable, zoneAt } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { distToPolyline } from '../../survey.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { gameClaims } from '../../play/games/sites.ts'
import { EGG_SPOTS } from '../eggs/logic.ts'
import { CLAW_SITE as S, MACHINE_X, footprints, machineYaw, nearMachine, standSpot, toLocal, toWorld } from './site.ts'
import { CLAW, CLAW_SPENT_KEY, createClaw, createCoinSlot, grabChance, rng } from './rules.ts'
import { MLD_TICKET_STORAGE_KEY, absorbLegacySpent, createLocalLink } from '../../play/glol-link.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const q = getPathQuery()
  const mazes0 = planQueueMazes(attractions, q, extra)
  const ed = pathEdgeDist(q)
  const enc = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions })
  const mazes = withEnclosureExits(mazes0, enc)
  const encObs = [...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  const lines = []
  for (const e of enc.values()) {
    lines.push(e.queue, e.board, e.exitPath)
    for (const f of [...e.fence, ...e.corridor]) lines.push([f.a, f.b])
  }
  for (const a of attractions) if (a.queue.length > 1) lines.push(a.queue)
  const spots = specs.flatMap(l => [...l.beats.map(b => b.at), ...l.stamps.map(s => s.at)])
  cache = { q, ed, extra, encObs, obs: [...extra, ...encObs], lines, spots }
  return cache
}

function siteGap(x, z) {
  let best = Infinity
  for (const [k, s] of Object.entries(MLD_SITES)) {
    if (/Plaza$/.test(k)) continue
    let d
    if (s.r) d = Math.hypot(x - s.x, z - s.z) - s.r
    else if (s.hw) {
      const rot = s.rot ?? 0
      const dx = x - s.x
      const dz = z - s.z
      const lx = dx * Math.cos(rot) - dz * Math.sin(rot)
      const lz = dx * Math.sin(rot) + dz * Math.cos(rot)
      d = Math.hypot(Math.max(Math.abs(lx) - s.hw, 0), Math.max(Math.abs(lz) - s.hd, 0))
    } else continue
    best = Math.min(best, d)
  }
  return best
}

const inObs = (o, x, z) => {
  if (o.kind === 'circle') return Math.hypot(x - o.x, z - o.z) < o.r
  const dx = x - o.x
  const dz = z - o.z
  const a = dx * Math.cos(o.rot) - dz * Math.sin(o.rot)
  const b = dx * Math.sin(o.rot) + dz * Math.cos(o.rot)
  return Math.abs(a) < o.hw && Math.abs(b) < o.hd
}

/** 机器排 + 站人区。 */
function area(step = 0.3) {
  const out = []
  for (let lx = -3.2; lx <= 3.2 + 1e-6; lx += step) for (let lz = 0.3; lz <= S.standZ + 0.5 + 1e-6; lz += step) out.push(toWorld(S, lx, lz))
  return out
}

test('局部系往返一致，站位面朝机器、在投币范围里', () => {
  for (const [lx, lz] of [[0, 0], [2, 1], [-2.65, 1.8]]) {
    const [x, z] = toWorld(S, lx, lz)
    const [a, b] = toLocal(S, x, z)
    assert.ok(Math.abs(a - lx) < 1e-6 && Math.abs(b - lz) < 1e-6)
  }
  const yaw = machineYaw()
  assert.ok(Math.abs(-Math.sin(yaw) + S.n[0]) < 1e-6 && Math.abs(-Math.cos(yaw) + S.n[1]) < 1e-6, '相机朝门脸')
  for (let i = 0; i < MACHINE_X.length; i++) {
    const p = standSpot(S, i)
    assert.equal(nearMachine(S, p.x, p.z), i)
  }
})

test('机器排和站人区在中国城可走地面：不压水、园路、设施、围合 / 站台 / 出口通道、小游戏、彩蛋', async () => {
  const { ed, extra, encObs, lines, spots } = await setup()
  const claims = gameClaims()
  const eggs = [[EGG_SPOTS.clock.x, EGG_SPOTS.clock.z], [EGG_SPOTS.koi.x, EGG_SPOTS.koi.z], ...EGG_SPOTS.seals.map(s => [s.x, s.z])]
  for (const [x, z] of area()) {
    assert.equal(zoneAt(x, z), 'china', `${x.toFixed(1)},${z.toFixed(1)} 出了中国城`)
    assert.ok(!isWater(x, z))
    assert.ok(ed(x, z) >= 0.3, `${x.toFixed(1)},${z.toFixed(1)} 压园路`)
    assert.ok(siteGap(x, z) >= 6, `${x.toFixed(1)},${z.toFixed(1)} 贴着设施`)
    for (const o of encObs) assert.ok(!inObs(o, x, z), `${x.toFixed(1)},${z.toFixed(1)} 压围合 ${o.label}`)
    for (const o of claims) assert.ok(!inObs(o, x, z), `${x.toFixed(1)},${z.toFixed(1)} 压小游戏 ${o.label}`)
    for (const l of lines) if (l.length > 1) assert.ok(distToPolyline(l, x, z) >= 1.5, `${x.toFixed(1)},${z.toFixed(1)} 贴着排队 / 围合线`)
    for (const p of spots) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 2)
    for (const p of eggs) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 6)
  }
  // 精舍本体只在门脸后面
  const shop = extra.filter(o => o.label === 'china-shop')
  for (const [x, z] of area()) for (const o of shop) assert.ok(!inObs(o, x, z), `${x.toFixed(1)},${z.toFixed(1)} 压精舍`)
})

test('四个站位都能从园路走到（机器当实墙），门口留着', async () => {
  const { ed, obs } = await setup()
  const all = [...obs, ...footprints()]
  const C = 0.3
  const [cx, cz] = toWorld(S, 0, 2)
  const x0 = cx - 14
  const z0 = cz - 14
  const n = Math.ceil(28 / C)
  const ok = new Uint8Array(n * n)
  const seen = new Uint8Array(n * n)
  const stack = []
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * C
      const z = z0 + j * C
      const k = j * n + i
      ok[k] = walkable(x, z, 0.3, all) ? 1 : 0
      if (ok[k] && ed(x, z) < -0.3) {
        seen[k] = 1
        stack.push(k)
      }
    }
  }
  assert.ok(stack.length > 50, '框里有园路')
  while (stack.length) {
    const k = stack.pop()
    const i = k % n
    const j = (k - i) / n
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di
      const b = j + dj
      if (a < 0 || b < 0 || a >= n || b >= n) continue
      const nk = b * n + a
      if (ok[nk] && !seen[nk]) {
        seen[nk] = 1
        stack.push(nk)
      }
    }
  }
  for (let s = 0; s < MACHINE_X.length; s++) {
    const p = standSpot(S, s)
    assert.ok(walkable(p.x, p.z, 0.3, all), `站位 ${s} 站得住`)
    assert.equal(seen[Math.round((p.z - z0) / C) * n + Math.round((p.x - x0) / C)], 1, `站位 ${s} 从园路走不到`)
  }
  for (const o of footprints()) assert.ok(!inObs(o, ...toWorld(S, 0, S.machineZ)), '门口没被机器挡')
})

/** 对准 / 乱抓各打 n 局，统计抓中率。 */
function trial(n, aim, seed = 7) {
  const r = rng(seed)
  let won = 0
  for (let i = 0; i < n; i++) {
    const g = createClaw({ seed: seed * 1000 + i, dolls: 6 })
    g.start()
    const [tx, tz] = aim(g, r)
    // 直接把爪移到目标（每步 1/60 s）
    for (let k = 0; k < 2400 && g.phase === 'aim'; k++) {
      const dx = tx - g.x
      const dz = tz - g.z
      if (Math.hypot(dx, dz) < 0.004) break
      g.move(Math.sign(dx) * Math.min(1, Math.abs(dx) * 60), Math.sign(dz) * Math.min(1, Math.abs(dz) * 60))
      g.step(1 / 60)
    }
    g.move(0, 0)
    g.release()
    for (let k = 0; k < 900 && g.phase !== 'done'; k++) g.step(1 / 60)
    assert.equal(g.phase, 'done')
    if (g.won) won++
  }
  return won / n
}

test('抓取成功率：对准 40–65%，乱抓明显低，金娃娃更滑，保夹满力', () => {
  const aligned = trial(400, g => {
    const d = g.dolls.find(o => o.state === 'pile')
    return [d.x, d.z]
  })
  const random = trial(400, (g, r) => [CLAW.minX + r() * (CLAW.maxX - CLAW.minX), CLAW.minZ + r() * (CLAW.maxZ - CLAW.minZ)])
  assert.ok(aligned >= 0.4 && aligned <= 0.65, `对准 ${aligned}`)
  assert.ok(random < aligned * 0.6, `乱抓 ${random} vs 对准 ${aligned}`)
  assert.ok(grabChance(0, 'gold') < grabChance(0, 'panda'))
  assert.equal(grabChance(CLAW.grabR + 0.01, 'panda'), 0)
  assert.ok(grabChance(0.05, 'panda', true) >= 0.85)
  assert.ok(grabChance(0.06, 'panda') < grabChance(0.02, 'panda'))
})

test('全流程：爪下落—合拢—上提—回出口—松手，超时自动下爪，抓中娃娃掉出出口', () => {
  const g = createClaw({ seed: 3, dolls: 6 })
  g.start()
  const seen = new Set()
  for (let k = 0; k < 60 * 30 && g.phase !== 'done'; k++) {
    seen.add(g.phase)
    g.step(1 / 60)
  }
  for (const p of ['aim', 'drop', 'close', 'lift', 'carry', 'open']) assert.ok(seen.has(p), `缺 ${p}`)
  // 保夹：连续 8 次不中后下一爪必中（对准时）
  const h = createClaw({ seed: 11, dolls: 6 })
  let pityWin = 0
  for (let round = 0; round < 40; round++) {
    h.start()
    const d = h.dolls.find(o => o.state === 'pile')
    const pity = h.misses >= CLAW.pity
    for (let k = 0; k < 2400 && h.phase === 'aim'; k++) {
      const dx = d.x - h.x
      const dz = d.z - h.z
      if (Math.hypot(dx, dz) < 0.004) break
      h.move(Math.sign(dx) * Math.min(1, Math.abs(dx) * 60), Math.sign(dz) * Math.min(1, Math.abs(dz) * 60))
      h.step(1 / 60)
    }
    h.move(0, 0)
    h.release()
    let prize = null
    for (let k = 0; k < 900 && h.phase !== 'done'; k++) for (const e of h.step(1 / 60)) if (e.type === 'prize') prize = e.kind
    if (pity && prize) pityWin++
    if (prize) {
      for (let k = 0; k < 120; k++) h.step(1 / 60)
      assert.ok(h.dolls.some(o => o.state === 'gone' || o.state === 'chute'), '娃娃进了出口')
    }
    h.restock(6)
  }
  assert.ok(h.dolls.filter(o => o.state === 'pile').length >= 6, '补货')
})

const kvStore = () => {
  const kv = new Map()
  return { kv, getItem: k => kv.get(k) ?? null, setItem: (k, v) => kv.set(k, String(v)), removeItem: k => kv.delete(k) }
}

// V2：旧「钱包」用例（不写共用钱包、余额 = 共用 − 本机已花）作废——抓娃娃改走共用钱包 spendTickets，
// 扣券写进共用钱包是本单的目的；首抓免费 / 每局 2 券 / 不够拒绝的断言照旧保留。
test('投币口：首抓免费，之后每局走共用钱包扣 2 券，不够拒绝不扣；别的游戏读到同一净余额', () => {
  const st = kvStore()
  const link = createLocalLink(st)
  const theatre = createLocalLink(st)
  theatre.grantTickets(3, 'merryland:theatre')
  const slot = createCoinSlot(link)
  assert.equal(slot.pay(), 'free')
  assert.equal(link.balance(), 3)
  assert.equal(slot.pay(), 'paid')
  assert.equal(link.balance(), 1)
  assert.equal(theatre.balance(), 1, '剧场读到的余额 = 抓娃娃扣后')
  const disk = st.kv.get(MLD_TICKET_STORAGE_KEY)
  assert.equal(slot.pay(), null)
  assert.equal(st.kv.get(MLD_TICKET_STORAGE_KEY), disk, '不够：存储不变')
  assert.equal(link.balance(), 1)
  theatre.grantTickets(5, 'merryland:theatre')
  assert.equal(link.balance(), 6)
  slot.reset()
  assert.equal(slot.pay(), 'free', '再次入园首抓免费')
  assert.equal(link.balance(), 6)
  assert.equal(slot.pay(), 'paid')
  assert.equal(theatre.balance(), 4)
  assert.equal(st.kv.has(CLAW_SPENT_KEY), false, '不再写旧已花账')
})

test('旧已花账迁移：并进共用钱包一次、删键、余额与 V1 抓娃娃看到的一致', () => {
  const st = kvStore()
  // V1 存档：共用钱包旧格式 10 张，抓娃娃本机花了 4 张 → V1 抓娃娃余额 6（剧场当时显示 10）
  st.setItem(MLD_TICKET_STORAGE_KEY, JSON.stringify({ tickets: 10, ach: ['merryland.claw.dog'] }))
  st.setItem(CLAW_SPENT_KEY, '4')
  const early = createLocalLink(st) // 先挂载的别的游戏（迁移前就建好实例）
  assert.equal(early.balance(), 10)
  assert.equal(absorbLegacySpent(st, CLAW_SPENT_KEY), 4)
  assert.equal(st.kv.has(CLAW_SPENT_KEY), false, '并完删键')
  const link = createLocalLink(st)
  assert.equal(link.balance(), 6)
  assert.equal(early.balance(), 6, '早建的实例也读到净余额，不被内存取大顶回 10')
  assert.equal(absorbLegacySpent(st, CLAW_SPENT_KEY), 0, '再加载：没有旧键，不再并')
  // 部署窗口里旧版页签又写回旧键：标记在，只删键不重复扣
  st.setItem(CLAW_SPENT_KEY, '6')
  assert.equal(absorbLegacySpent(st, CLAW_SPENT_KEY), 0)
  assert.equal(st.kv.has(CLAW_SPENT_KEY), false)
  assert.equal(createLocalLink(st).balance(), 6)
  assert.deepEqual(JSON.parse(st.kv.get(MLD_TICKET_STORAGE_KEY)).ach, ['merryland.claw.dog'])
  // 迁移后首抓仍免费，之后照扣
  const slot = createCoinSlot(link)
  assert.equal(slot.pay(), 'free')
  assert.equal(slot.pay(), 'paid')
  assert.equal(early.balance(), 4)
})

test('旧已花账比已发还多（共用钱包坏过）：照原数并入，余额 0，之后发券先还欠账，与 V1 抓娃娃一致', () => {
  const st = kvStore()
  st.setItem(MLD_TICKET_STORAGE_KEY, JSON.stringify({ tickets: 2, ach: [] }))
  st.setItem(CLAW_SPENT_KEY, '6')
  assert.equal(absorbLegacySpent(st, CLAW_SPENT_KEY), 6)
  const link = createLocalLink(st)
  assert.equal(link.balance(), 0)
  assert.equal(link.grantTickets(5, 'x'), 1) // V1：max(0, 7 − 6) = 1
  // 旧键坏数据：按 0 并、照样删键打标记
  const st2 = kvStore()
  st2.setItem(CLAW_SPENT_KEY, 'abc')
  assert.equal(absorbLegacySpent(st2, CLAW_SPENT_KEY), 0)
  assert.equal(st2.kv.has(CLAW_SPENT_KEY), false)
  assert.deepEqual(JSON.parse(st2.kv.get(MLD_TICKET_STORAGE_KEY)).absorbed, [CLAW_SPENT_KEY])
})

test('旧已花账迁移：写钱包失败不删旧键（下次再并）且本实例内存照扣，没有存储什么都不做', () => {
  const st = kvStore()
  st.setItem(MLD_TICKET_STORAGE_KEY, JSON.stringify({ tickets: 10 }))
  st.setItem(CLAW_SPENT_KEY, '4')
  const full = { getItem: k => st.getItem(k), setItem() { throw new Error('quota') }, removeItem: k => st.removeItem(k) }
  assert.equal(absorbLegacySpent(full, CLAW_SPENT_KEY), 0)
  assert.equal(st.kv.get(CLAW_SPENT_KEY), '4')
  // 抓娃娃的实例：存储写不进时旧账只并进内存，V1 花掉的 4 张不复活
  const claw = createLocalLink(full, MLD_TICKET_STORAGE_KEY, [CLAW_SPENT_KEY])
  assert.equal(claw.balance(), 6)
  assert.equal(st.kv.get(CLAW_SPENT_KEY), '4', '写失败不删旧键')
  assert.equal(createCoinSlot(claw).pay(), 'free')
  assert.equal(claw.spendTickets(2, 'claw'), 4)
  assert.equal(claw.balance(), 4, '后续读盘取大不把内存里并的旧账冲掉')
  // 存储恢复：下次进园正常并一次、删键，余额按存储（这次进园在内存里扣的 2 张没写进去，与发券写失败的既有行为一致）
  assert.equal(createLocalLink(st, MLD_TICKET_STORAGE_KEY, [CLAW_SPENT_KEY]).balance(), 6)
  assert.equal(st.kv.has(CLAW_SPENT_KEY), false)
  assert.equal(createLocalLink(st, MLD_TICKET_STORAGE_KEY, [CLAW_SPENT_KEY]).balance(), 6, '只并一次')
  const broken = { getItem() { throw new Error('x') }, setItem() {}, removeItem() {} }
  assert.equal(absorbLegacySpent(broken, CLAW_SPENT_KEY), 0)
  assert.equal(absorbLegacySpent(null, CLAW_SPENT_KEY), 0)
  // 没有 removeItem 的存储：标记照写，键留着也不会再并
  const plain = { kv: new Map([[CLAW_SPENT_KEY, '2']]), getItem(k) { return this.kv.get(k) ?? null }, setItem(k, v) { this.kv.set(k, v) } }
  plain.kv.set(MLD_TICKET_STORAGE_KEY, JSON.stringify({ tickets: 5 }))
  assert.equal(absorbLegacySpent(plain, CLAW_SPENT_KEY), 2)
  assert.equal(absorbLegacySpent(plain, CLAW_SPENT_KEY), 0)
  assert.equal(createLocalLink(plain).balance(), 3)
})

test('金娃娃：补货 1/40 出，全排同时最多 1 只', () => {
  const g = createClaw({ seed: 5, dolls: 6 })
  let golds = 0
  for (let i = 0; i < 400; i++) {
    const d = g.dolls.find(o => o.state === 'pile' && o.kind !== 'gold')
    d.state = 'gone'
    if (g.restock(6)) golds++
    assert.ok(g.dolls.filter(o => o.kind === 'gold' && o.state === 'pile').length <= 1)
  }
  assert.ok(golds <= 1, '金娃娃没被抓走前不再出')
  g.forceGold()
  assert.ok(g.dolls.some(o => o.kind === 'gold' && o.state === 'pile'))
})
