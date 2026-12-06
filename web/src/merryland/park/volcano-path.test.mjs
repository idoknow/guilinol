// 火山步道进园路图（TERRAIN-PLAN §21）单测：观景台 vista 节点从园路走得到、走得回；步道边坡度同 §20 口径；
// 新件只追加在图末尾、接驳边与宿主园路同几何同宽（全园路宽净空只在步道带内变）；小地图底图画得到步道。
import test from 'node:test'
import assert from 'node:assert/strict'
import { VOLCANO_DECK_REF, buildPathGraph, createPathQuery, findPathNodeByRef, getPathQuery, reachableNodeIds } from './core/paths.ts'
import { RAMP_RUN, RELIEF_CONES, onVolcanoDeck, reliefHeight, volcanoScopes } from './relief.ts'
import { groundHeight } from './terrain.ts'
import { MLD_SHOTS_PROBE_28, MLD_SHOTS_VISTA } from '../contract.ts'
import { walkable } from '../collision.ts'

const g = buildPathGraph()
const cone = RELIEF_CONES.find(c => c.trail)
const trail = cone.trail
const deck = findPathNodeByRef(VOLCANO_DECK_REF, g)
const trailEdge = deck && g.edges[g.adjacency[deck.id][0]]
/** 步道口节点（步道边另一端）。 */
const mouthId = trailEdge && (trailEdge.a === deck.id ? trailEdge.b : trailEdge.a)
/** 接驳边：步道口上除步道外的台阶边（与宿主园路同几何）。 */
const links = trailEdge ? g.adjacency[mouthId].map(id => g.edges[id]).filter(e => e !== trailEdge && e.kind === 'stairs') : []
/** 接步道之前的图（新件都在末尾，截掉即是原图）。 */
const firstNew = trailEdge ? Math.min(trailEdge.id, ...links.map(e => e.id)) : g.edges.length
const g0 = (() => {
  const nodes = g.nodes.slice(0, Math.min(mouthId, deck.id))
  const edges = g.edges.slice(0, firstNew)
  const adjacency = nodes.map(n => g.adjacency[n.id].filter(id => id < firstNew))
  return { nodes, edges, adjacency }
})()
const host = g0.edges[createPathQuery(g0).nearest(trail.line[0][0], trail.line[0][1]).edge]
/** 可走宽度内的侧线偏距（同 volcano-trail.test SIDE）。 */
const SIDE = 1.2

test('观景台 vista 节点 + 步道边：落在台面上，几何就是 relief 步道中线', () => {
  assert.ok(deck, `图里有 ref ${VOLCANO_DECK_REF}`)
  assert.equal(deck.kind, 'vista')
  assert.equal(g.adjacency[deck.id].length, 1, '观景台是步道尽头')
  assert.ok(onVolcanoDeck(cone, deck.x, deck.z), '节点在观景台面上')
  assert.equal(trailEdge.kind, 'stairs', '步道不进路边带 / 主路节拍 / 排队带')
  assert.equal(trailEdge.widthM, trail.half * 2)
  assert.deepEqual(trailEdge.points.slice(1).map(p => [...p]), trail.line.slice(1).map(p => [...p]))
  const [mx, mz] = trailEdge.points[0]
  assert.ok(Math.hypot(mx - trail.line[0][0], mz - trail.line[0][1]) < 0.1, '步道口贴着步道起点')
  assert.ok(Math.hypot(mx - g.nodes[mouthId].x, mz - g.nodes[mouthId].z) < 1e-9)
})

test('BFS：步道口最近的原有园路节点 / A 票口都走得到观景台，宿主园路中段去台上不绕端点、回得来', () => {
  const near = g0.nodes.reduce((b, n) => (Math.hypot(n.x - trail.line[0][0], n.z - trail.line[0][1]) < Math.hypot(b.x - trail.line[0][0], b.z - trail.line[0][1]) ? n : b))
  assert.ok(reachableNodeIds(near.id, ['ferry'], g).has(deck.id), `节点 ${near.id} → 观景台`)
  const gate = g.nodes.find(n => n.kind === 'gate')
  assert.ok(reachableNodeIds(gate.id, ['ferry'], g).has(deck.id), 'A 票口 → 观景台')
  const q = getPathQuery()
  const mouth = g.nodes[mouthId]
  for (const ds of [-12, 12]) {
    // 宿主园路上离步道口 12 m 的两侧各取一点
    const h = createPathQuery(g0).nearest(mouth.x, mouth.z)
    const p = q.pointAt(host.id, h.s + ds)
    const up = q.route([p.x, p.z], [deck.x, deck.z], ['ferry'])
    assert.ok(up, `(${p.x.toFixed(1)}, ${p.z.toFixed(1)}) → 观景台`)
    assert.equal(up.edges[up.edges.length - 1], trailEdge.id)
    assert.ok(up.lengthM <= Math.abs(ds) + trailEdge.lengthM + 0.5, `上台 ${up.lengthM.toFixed(1)} m 绕路`)
    const down = q.route([deck.x, deck.z], [p.x, p.z], ['ferry'])
    assert.ok(down && down.edges[0] === trailEdge.id, '从台上原路下来')
    assert.ok(Math.abs(down.lengthM - up.lengthM) < 0.5)
  }
})

test('步道边坡度：中线与两侧（可走宽度内）施工高差 ≤ 1:12，渲染地面 ≤ 1:12（同 volcano-trail.test 口径）', () => {
  const bad = []
  const pts = trailEdge.points
  for (const off of [0, SIDE, -SIDE]) {
    const P = []
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const L = Math.hypot(pts[i][0] - ax, pts[i][1] - az)
      const ux = (pts[i][0] - ax) / L
      const uz = (pts[i][1] - az) / L
      for (let t = 0; t <= L + 1e-9; t += 0.25) P.push([ax + ux * t + uz * off, az + uz * t - ux * off])
    }
    for (let i = 1; i < P.length; i++) {
      const [x0, z0] = P[i - 1]
      const [x1, z1] = P[i]
      const L = Math.hypot(x1 - x0, z1 - z0)
      if (L < 0.1) continue
      const r = Math.abs(reliefHeight(x1, z1) - reliefHeight(x0, z0)) / L
      const h = Math.abs(groundHeight(x1, z1) - groundHeight(x0, z0)) / L
      if (r > 1 / RAMP_RUN + 1e-6 || h > 1 / RAMP_RUN + 0.005) bad.push(`off ${off} (${x1.toFixed(2)}, ${z1.toFixed(2)}) 施工 ${r.toFixed(3)} 渲染 ${h.toFixed(3)}`)
    }
  }
  assert.deepEqual(bad.slice(0, 10), [])
})

test('不换解：原有节点 / 边 id 不动，接驳边与宿主同几何同宽，全园路宽净空只在步道带内变', () => {
  // 新件全在末尾：原有边不碰新节点，新边 = 步道 + 两条接驳
  assert.equal(g.edges.length - firstNew, 3)
  assert.deepEqual([mouthId, deck.id].sort((a, b) => a - b), [g.nodes.length - 2, g.nodes.length - 1])
  for (const e of g0.edges) assert.ok(e.a < g0.nodes.length && e.b < g0.nodes.length, `边 ${e.id} 碰了新节点`)
  // 接驳边：宿主 a→口、口→宿主 b，拼起来就是宿主
  assert.equal(links.length, 2)
  const [l1, l2] = links.sort((a, b) => a.id - b.id)
  assert.deepEqual([l1.a, l1.b, l2.a, l2.b], [host.a, mouthId, mouthId, host.b])
  for (const l of links) {
    assert.equal(l.widthM, host.widthM)
    assert.equal(l.land, host.land)
  }
  assert.ok(Math.abs(l1.lengthM + l2.lengthM - host.lengthM) < 1e-6)
  for (const v of host.points) {
    const on = [...l1.points, ...l2.points].some(p => Math.hypot(p[0] - v[0], p[1] - v[1]) < 1e-9)
    assert.ok(on, `宿主折点 (${v[0]}, ${v[1]}) 不在接驳边上`)
  }
  // 路宽净空（pathClearance / 迷宫 pathEdgeDist / 围合 keepClear 同一算法）：新 = min(旧, 步道)
  const clear = (edges, x, z) => {
    let best = Infinity
    for (const e of edges) {
      for (let i = 1; i < e.points.length; i++) {
        const [ax, az] = e.points[i - 1]
        const dx = e.points[i][0] - ax
        const dz = e.points[i][1] - az
        const L2 = dx * dx + dz * dz
        const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0
        best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - e.widthM / 2)
      }
    }
    return best
  }
  let n = 0
  for (let x = -260; x <= 260; x += 3) {
    for (let z = -300; z <= 320; z += 3) {
      const want = Math.min(clear(g0.edges, x, z), clear([trailEdge], x, z))
      const got = clear(g.edges, x, z)
      if (Math.abs(got - want) > 1e-9) assert.fail(`(${x}, ${z}) 净空 ${got} ≠ ${want}`)
      n++
    }
  }
  assert.ok(n > 30000)
})

test('每条边的中点吸附回它自己（人群 sim 按「当前边中点 → 目的地」算路；宿主中点吸到接驳边会让宿主上的人瞬移 30+ m）', () => {
  const q = getPathQuery()
  for (const e of [host, ...links, trailEdge]) {
    const m = q.pointAt(e.id, e.lengthM / 2)
    const hit = q.nearest(m.x, m.z)
    assert.equal(hit.edge, e.id, `边 ${e.id}（${e.kind}）中点吸到了边 ${hit.edge}`)
    assert.ok(Math.abs(hit.s - e.lengthM / 2) < 1e-6)
    const r = q.route([m.x, m.z], [deck.x, deck.z], ['ferry'])
    assert.equal(r.edges[0], e.id, `边 ${e.id} 中点出发的路线首段不在本边`)
  }
  // 宿主上中点以外的点仍落接驳边：从宿主中段去台上直接拐进步道口（上一条 BFS 单测守）
  const off = q.pointAt(host.id, host.lengthM / 2 + 3)
  assert.ok(links.some(l => l.id === q.nearest(off.x, off.z).edge))
  // 宿主带逐点（沿线 400 份 × 横偏 ±1.5 m）：除宿主中点外一个都不吸回宿主（插口部点后折线有 ~1e-15 m 法向差，不能靠等距取后者）
  let back = 0
  for (let k = 1; k < 400; k++) {
    if (k === 200) continue
    const p = q.pointAt(host.id, (host.lengthM * k) / 400)
    const l = Math.hypot(p.dx, p.dz)
    for (const o of [-1.5, -0.5, 0, 0.5, 1.5]) if (q.nearest(p.x - (p.dz / l) * o, p.z + (p.dx / l) * o).edge === host.id) back++
  }
  assert.equal(back, 0, `宿主带有 ${back} 个点吸回宿主`)
})

test('小地图底图画出步道线（园路循环画全部图边，步道折线原样落笔）', async () => {
  const log = []
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k]
      if (k === 'measureText') return s => ({ width: String(s).length * 10 })
      if (k === 'moveTo' || k === 'lineTo') return (x, y) => log.push([k, x, y])
      return () => ctx
    },
    set(t, k, v) {
      t[k] = v
      return true
    },
  })
  globalThis.OffscreenCanvas ??= class {
    constructor(w, h) {
      this.width = w
      this.height = h
    }
    getContext() {
      return ctx
    }
  }
  const { createParkMap } = await import('./minimap.ts')
  const map = createParkMap('desktop')
  map.mini(ctx, 150, 1, { x: deck.x, z: deck.z, yaw: 0, heading: 0 }, false)
  map.dispose()
  const P = trailEdge.points
  let hits = 0
  for (let i = 0; i + P.length - 1 < log.length; i++) {
    if (log[i][0] !== 'moveTo') continue
    const k = (log[i + 1][1] - log[i][1]) / (P[1][0] - P[0][0])
    if (!(k > 0)) continue
    let ok = true
    for (let j = 1; j < P.length && ok; j++) {
      const [op, x, y] = log[i + j]
      ok = op === 'lineTo' && Math.abs(x - log[i][1] - (P[j][0] - P[0][0]) * k) < 1e-6 && Math.abs(y - log[i][2] - (P[j][1] - P[0][1]) * k) < 1e-6
    }
    if (ok) hits++
  }
  assert.equal(hits, 2, '描边 + 填芯各一笔')
})

test('观景台驻足节拍 pacific.B40：落在 vista 节点上，人流目的地吸附到观景台（不改 life/*，按节拍进 linger 目的地）', async () => {
  const { PACIFIC_SPEC } = await import('./lands/pacific/spec.ts')
  const beat = PACIFIC_SPEC.beats.find(b => b.id === 'pacific.B40')
  assert.ok(beat, '南太平洋有观景台节拍')
  assert.equal(beat.kind, 'look', 'look 节拍 → crowd linger 目的地')
  assert.ok(onVolcanoDeck(cone, beat.at[0], beat.at[1]), '节拍点在观景台面上')
  // crowd 目的地按 paths.nearest(at, 14) 吸附：最近点就是观景台节点、落在步道边上
  const hit = getPathQuery().nearest(beat.at[0], beat.at[1], 14)
  assert.ok(hit && hit.edge === trailEdge.id && hit.dist < 0.05, '吸附到步道边终点（观景台）')
  // 补的沿路节拍（主路 24 m 一档）不因多一个命名节拍换解：观景台离南太平洋主路采样 > 24 m
  assert.ok(!PACIFIC_SPEC.beats.some(b => b.id !== 'pacific.B40' && Math.hypot(b.at[0] - beat.at[0], b.at[1] - beat.at[1]) < 24), '附近没有别的节拍被它吃掉')
})

test('机位 29（火山观景台 → 全园）：追加在 1–28 之后、站台面可走、朝外看、吊臂相机不撞望远镜', () => {
  assert.equal(MLD_SHOTS_PROBE_28.length, 29)
  const s = MLD_SHOTS_PROBE_28[28]
  assert.equal(s, MLD_SHOTS_VISTA[0])
  assert.equal(s.name, '火山观景台 → 全园')
  // contract 写死的锥心与 relief 同源
  const deckR = Math.hypot(s.x - cone.x, s.z - cone.z)
  assert.ok(Math.abs(deckR - 6) < 1e-9, `离心 ${deckR}`)
  assert.ok(onVolcanoDeck(cone, s.x, s.z), '落在观景台台面')
  assert.ok(walkable(s.x, s.z), `机位 29 (${s.x.toFixed(2)}, ${s.z.toFixed(2)}) 不可走`)
  // 朝外：视线方向与「锥心 → 落位」同向
  const fx = -Math.sin(s.yaw)
  const fz = -Math.cos(s.yaw)
  assert.ok((fx * (s.x - cone.x) + fz * (s.z - cone.z)) / deckR > 0.999, '视线朝台外')
  // 望远镜（碰撞圆 r 0.36）离落位留出角色半径
  for (const sc of volcanoScopes()) assert.ok(Math.hypot(sc.x - s.x, sc.z - s.z) > 0.36 + 0.3, '贴着望远镜')
  // 吊臂相机（落位后退 boom·cos(pitch)）在火山口上空、不出台沿
  const back = s.boom * Math.cos(s.pitch)
  const cx = s.x + Math.sin(s.yaw) * back
  const cz = s.z + Math.cos(s.yaw) * back
  assert.ok(Math.hypot(cx - cone.x, cz - cone.z) < cone.crater.r, '相机在火山口上空')
})
