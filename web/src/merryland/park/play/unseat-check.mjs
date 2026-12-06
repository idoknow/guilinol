// IDOK-644 V2 上下客框架：各项目 unseatPath 的通用验收（项目单测 import 这个，不是独立测试文件）。
// 真园区几何（同 sim-board / enclosure：全部 rides/*/flow.ts 参与围合规划）+ 真碰撞表：
// - 末点 = exitPath[0]；折线每 0.1 m 采样不进障碍（半径 0.2；只豁免本项目自己的 site-<站点> 体：站台本就在它里面）；
// - 站台沿外 0.3 m 带：只许横穿（每段连续落带 ≤ 0.45 m），不许贴着沿走；
// - 状态机实跑（玩家：座位 = 真座位眼位；NPC：座位 = 上座点，同 sim flowEnv）：事件序列不变、离座每帧水平位移 ≤ 走速 × dt + 1e-3、
//   NPC 离座最后一段连续落在玩家那条线上、走到末点（同一条线）；或接入不成（离线 > UNSEAT_SNAP_M / 接入陡于 1:3）时整段与不挂 unseatPath 的旧直线逐帧一致。
import assert from 'node:assert/strict'
import { readdirSync, existsSync } from 'node:fs'
import { MLD_OBSTACLES } from '../../contract.ts'
import { reliefAll } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import { enclosureObstacles, planEnclosures, riderGeoOf, withEnclosureExits } from '../dress/enclosure.ts'
import { mazeObstacles, mazeSpecPool, pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { FLOW_WALK_MPS, createRider, makeTrack, projectOn } from './ride-flow.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const DT = 1 / 60
/** 起身处免验半径（m）：≈ ride-flow 起身可达距离（0.6 s × 走速 / 1.5）。 */
const STAND_FREE_M = 0.7
let world = null

/** 真园区围合（缓存）：attractions、enc、mazes、额外障碍表 obs。 */
export async function flowWorld() {
  if (world) return world
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = mazeSpecPool(specs)
  const paths = getPathQuery()
  const flows = new Map()
  const dir = new URL('../rides/', import.meta.url)
  for (const id of readdirSync(dir)) if (existsSync(new URL(`${id}/flow.ts`, dir))) flows.set(id, (await import(`../rides/${id}/flow.ts`)).default)
  const mazes0 = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes: mazes0, attractions, flows })
  const mazes = withEnclosureExits(mazes0, enc)
  const obs = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  world = { attractions, enc, mazes, obs }
  return world
}

/** 项目真几何（RiderGeo）。 */
export async function flowGeo(id) {
  const w = await flowWorld()
  const e = w.enc.get(id)
  assert.ok(e, `${id} 没有围合`)
  return riderGeoOf(e, w.mazes.get(id))
}

/** 站台外沿有符号距离（> 0 = 在外）。outline：{ kind: 'circle', x, z, r } | { kind: 'box', x, z, hw, hd, rot }（rot 同障碍盒）。 */
export function outsideDist(o, x, z) {
  if (o.kind === 'circle') return Math.hypot(x - o.x, z - o.z) - o.r
  const c = Math.cos(o.rot ?? 0)
  const s = Math.sin(o.rot ?? 0)
  const dx = x - o.x
  const dz = z - o.z
  const lx = Math.abs(dx * c - dz * s) - o.hw
  const lz = Math.abs(dx * s + dz * c) - o.hd
  return lx > 0 || lz > 0 ? Math.hypot(Math.max(lx, 0), Math.max(lz, 0)) : Math.max(lx, lz)
}

const ptsOf = path => path.map(p => [p[0], p[1]])

/** 点（半径 r）碰到障碍？（同 collision.ts obstaclePush 判定；逐个查，可跳过指定标签）。 */
function hits(o, x, z, r) {
  if (o.kind === 'circle') return Math.hypot(x - o.x, z - o.z) < o.r + r
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  const dx = x - o.x
  const dz = z - o.z
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  const ox = Math.abs(lx) - o.hw
  const oz = Math.abs(lz) - o.hd
  if (ox <= 0 && oz <= 0) return true
  return Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) < r
}

/** 碰撞表同源（静态 + 地形墙 + 围合 / 迷宫 / 片区额外）：返回第一个碰到的标签（跳过 skip：单个标签或标签 Set）。 */
export function hitLabel(x, z, r, obs, skip) {
  const skipped = skip instanceof Set ? l => skip.has(l) : l => l === skip
  for (const list of [MLD_OBSTACLES, reliefAll(), obs]) for (const o of list) if (!skipped(o.label) && hits(o, x, z, r)) return o.label
  return null
}

/** 折线每 step 米采样（含端点）。 */
export function samplePath(path, step = 0.1) {
  const out = []
  const p = ptsOf(path)
  for (let i = 1; i < p.length; i++) {
    const L = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])
    const n = Math.max(1, Math.ceil(L / step))
    for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push([p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * k) / n, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * k) / n])
  }
  if (p.length === 1) out.push(p[0])
  return out
}

/**
 * 验一个项目的 unseatPath。
 * opts.slots：要验的座位号；opts.seatAt(slot)：真座位眼位 { x, y, z, yaw }（停稳时，世界系）；
 * opts.decks：站台外沿轮廓（见 outsideDist），可空；opts.r：障碍采样半径（缺省 0.2）；
 * opts.cross：已知穿越口 [{ label, zone }]（zone 内该标签障碍不算，必须在项目 PLAN 遗留里写明原因）。
 */
export async function checkUnseat(id, unseatPath, opts) {
  const w = await flowWorld()
  const a = w.attractions.find(x => x.id === id)
  const own = a.site ? `site-${a.site}` : null
  const geo0 = await flowGeo(id)
  const e0 = geo0.exitPath[0]
  const r = opts.r ?? 0.2
  const step = FLOW_WALK_MPS * DT + 1e-3
  /** NPC 接入不成、照旧直线的座位号（返回给项目单测，可断言 / 写进 PLAN）。 */
  const fallback = []
  for (const slot of opts.slots) {
    const tag = `${id} slot ${slot}`
    const path = unseatPath(slot)
    assert.ok(Array.isArray(path) && path.length >= 1, `${tag}：没给走线`)
    for (const p of path) assert.ok(p.every(Number.isFinite), `${tag}：非数`)
    const last = path[path.length - 1]
    assert.ok(Math.hypot(last[0] - e0[0], last[1] - e0[1]) < 0.05, `${tag}：末点 ${last} ≠ exitPath[0] ${e0}`)
    // 采样：不进障碍（本项目站点体豁免）
    // 出口点本就压在出口通道两侧围栏口上（≤ 0.1 m）：末 0.5 m 半径收到 0.05
    // 起身处（离 path[0] ≤ STAND_FREE_M）不验：那是座位本身的位置（转盘停在哪由乘坐时钟定，吊椅可能正悬在闸栏上方）
    // opts.cross：已知且写进文档的穿越口（{ label, zone }，zone 同 outsideDist 轮廓）——该标签的障碍在 zone 内不算
    const p0 = path[0]
    for (const [x, z] of samplePath(path)) {
      if (Math.hypot(x - p0[0], z - p0[1]) <= STAND_FREE_M) continue
      const rr = Math.hypot(x - e0[0], z - e0[1]) < 0.5 ? 0.05 : r
      // 穿越口内可能同时压着几种已登记的栏（上客道栏 + 迷宫隔栏）：逐个加进跳过集再查，直到没碰或碰到没登记的。
      // 每轮跳过集严格变大（标签在三张表里都跳），标签有限 → 必停（栏在 MLD_OBSTACLES / reliefAll 里也不会原地打转）。
      const skipped = new Set(own ? [own] : [])
      let hit = hitLabel(x, z, rr, w.obs, skipped)
      while (hit !== null && !skipped.has(hit) && (opts.cross ?? []).some(c => c.label === hit && outsideDist(c.zone, x, z) <= 0)) {
        skipped.add(hit)
        hit = hitLabel(x, z, rr, w.obs, skipped)
      }
      assert.ok(hit === null, `${tag}：(${x.toFixed(2)}, ${z.toFixed(2)}) 进了 ${hit}`)
    }
    // 站台沿外 0.3 m 带：只许横穿
    for (const o of opts.decks ?? []) {
      let run = 0
      let prev = null
      for (const q of samplePath(path, 0.05)) {
        const d = outsideDist(o, q[0], q[1])
        const inBand = d > 1e-3 && d <= 0.3
        if (inBand && prev) run += Math.hypot(q[0] - prev[0], q[1] - prev[1])
        if (!inBand) run = 0
        assert.ok(run <= 0.45, `${tag}：贴站台沿走（${q[0].toFixed(2)}, ${q[1].toFixed(2)}）连续 ${run.toFixed(2)} m`)
        prev = q
      }
    }
    // 状态机实跑：玩家（真座位）与 NPC（座位 = 上座点）
    const geo = { ...geo0, unseatPath }
    const runOne = (seatFn, g = geo, walkCheck = true) => {
      const evs = []
      const rd = createRider(g, { rideS: 3, auto: true, onEvent: ev => evs.push(ev) })
      const env = { moving: null, ground: () => 0, seat: (out, ctx) => (Object.assign(out, seatFn(ctx.slot)), true) }
      const q0 = geo.queue[geo.queue.length - 1]
      rd.join({ x: q0[0], y: 0, z: q0[1], yaw: 0 }, 0)
      const un = []
      let prev = null
      for (let i = 0; i < 900 / DT && rd.stage !== 'idle'; i++) {
        if (rd.stage === 'queue' && rd.gap < 1e-6) rd.admit(slot)
        const st0 = rd.stage
        rd.step(DT, env)
        if (st0 === 'unseating' || rd.stage === 'unseating') {
          if (prev && walkCheck) assert.ok(Math.hypot(rd.pose.x - prev[0], rd.pose.z - prev[1]) <= step, `${tag}：离座一帧走了 ${Math.hypot(rd.pose.x - prev[0], rd.pose.z - prev[1]).toFixed(3)} m`)
          un.push([rd.pose.x, rd.pose.z])
        }
        prev = [rd.pose.x, rd.pose.z]
      }
      const seq = evs.join(',')
      assert.match(seq, /seat,ride-start,ride-end,unseat,platform,exit-gate,released$/, `${tag}：事件 ${seq}`)
      return un
    }
    const pl = runOne(opts.seatAt)
    const end = geo0.board[geo0.board.length - 1]
    const npcSeat = () => ({ x: end[0], y: 0, z: end[1], yaw: 0 })
    // NPC 接入不成 → 照旧直线（V1 同款过渡，不验走速）：与不挂 unseatPath 的一趟逐帧一致即过
    const npcOld = runOne(npcSeat, geo0, false)
    const npcTry = runOne(npcSeat, geo, false)
    if (npcTry.length === npcOld.length && npcTry.every((p, i) => p[0] === npcOld[i][0] && p[1] === npcOld[i][1])) {
      fallback.push(slot)
      assert.ok(pl.length > 0)
      continue
    }
    const npc = runOne(npcSeat)
    const line = makeTrack(ptsOf(path).concat(Math.hypot(last[0] - e0[0], last[1] - e0[1]) > 1e-3 ? [e0] : []))
    // 同一条线：NPC 离座的最后一段连续在线（≤ 1e-3）一直走到末点，且最晚从「起身那一刻在这条线上的投影」处开始
    // （起身 + 走到接入点那一小段可以不在线上；离座位 ≤ 2 m 的 NPC 先走到首点、途中可能横穿这条线，不算离线）
    const pr = npc.map(([x, z]) => projectOn(line, x, z))
    let k = pr.length
    while (k > 0 && pr[k - 1].d <= 1e-3) k--
    assert.ok(k < pr.length, `${tag}：NPC 没走上那条线`)
    const sJoin = projectOn(line, npc[0][0], npc[0][1]).s
    assert.ok(pr[k].s <= sJoin + 0.05, `${tag}：NPC 接线太晚（s ${pr[k].s.toFixed(2)} > 起身投影 ${sJoin.toFixed(2)}）`)
    assert.ok(line.len - pr[pr.length - 1].s < 0.05, `${tag}：NPC 没走到末点`)
    assert.ok(pl.length > 0 && npc.length > 0)
  }
  // UNSEAT_LOG=1 node --test …：打印 NPC 照旧直线的座位号（写 PLAN / 排查用）
  if (process.env.UNSEAT_LOG) console.log(`[unseat] ${id} NPC 照旧直线 ${fallback.length}/${opts.slots.length}：${fallback.join(',')}`)
  return { fallback }
}
