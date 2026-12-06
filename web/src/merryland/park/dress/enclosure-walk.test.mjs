// IDOK-644 全园乘坐流程围合几何判交测试：覆盖 flows 与缺省两种口径，校验闸杆 / 操作亭 / 围栏 / 走道互不冲突。
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync } from 'node:fs'
import { reliefWallAt } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import { reliefMark } from '../relief.ts'
import { mazeObstacles, mazeSpecPool, pathEdgeDist, planQueueMazes } from './queue-maze.ts'
import { planEnclosures, withEnclosureExits } from './enclosure.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const BOOTH_GRID = [-1, -0.5, 0, 0.5, 1]
const CROSS_EPS = 1e-9

async function loadFlows() {
  const dir = new URL('../rides/', import.meta.url)
  const flows = new Map()
  for (const id of readdirSync(dir)) {
    if (!existsSync(new URL(`${id}/flow.ts`, dir))) continue
    flows.set(id, (await import(new URL(`${id}/flow.ts`, dir).href)).default)
  }
  return flows
}

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = mazeSpecPool(specs)
  const paths = getPathQuery()
  const mazes0 = planQueueMazes(attractions, paths, extra)
  const ed = pathEdgeDist(paths)
  const flows = await loadFlows()
  const encFlows = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions, flows })
  const encAll = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions })
  cache = {
    modes: [
      { name: 'flows', enc: encFlows, mazes: withEnclosureExits(mazes0, encFlows) },
      { name: 'all', enc: encAll, mazes: withEnclosureExits(mazes0, encAll) },
    ],
  }
  return cache
}

function segD(p, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  if (L2 <= 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2))
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
}

function polyD(p, pts) {
  if (pts.length === 0) return Infinity
  if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1])
  let d = Infinity
  for (let i = 1; i < pts.length; i++) {
    const di = segD(p, pts[i - 1], pts[i])
    if (di < d) d = di
  }
  return d
}

function cross2(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

function segCross(p1, p2, q1, q2) {
  const d1 = cross2(p1, p2, q1)
  const d2 = cross2(p1, p2, q2)
  const d3 = cross2(q1, q2, p1)
  const d4 = cross2(q1, q2, p2)
  const s1 = (d1 > CROSS_EPS && d2 < -CROSS_EPS) || (d1 < -CROSS_EPS && d2 > CROSS_EPS)
  const s2 = (d3 > CROSS_EPS && d4 < -CROSS_EPS) || (d3 < -CROSS_EPS && d4 > CROSS_EPS)
  if (s1 && s2) return true
  // 共线：一维投影重叠长度 > 1e-6 才算（首尾端点相接重叠为 0，不误报）
  if (Math.abs(d1) <= CROSS_EPS && Math.abs(d2) <= CROSS_EPS) {
    const dx = p2[0] - p1[0]
    const dz = p2[1] - p1[1]
    const L = Math.hypot(dx, dz)
    if (L <= 1e-12) return false
    const t = q => ((q[0] - p1[0]) * dx + (q[1] - p1[1]) * dz) / L
    const lo = Math.max(0, Math.min(t(q1), t(q2)))
    const hi = Math.min(L, Math.max(t(q1), t(q2)))
    return hi - lo > 1e-6
  }
  // T 型触碰 / 折点压线：一段的端点落在另一段内部（端点对端点不算）
  return onInterior(q1, p1, p2) || onInterior(q2, p1, p2) || onInterior(p1, q1, q2) || onInterior(p2, q1, q2)
}

function onInterior(p, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  if (L2 <= 1e-12) return false
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2
  if (t <= 1e-6 || t >= 1 - 1e-6) return false
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t)) <= 1e-6
}

function obstacleHit(p, o) {
  const dx = p[0] - o.x
  const dz = p[1] - o.z
  if (o.kind === 'circle') return Math.hypot(dx, dz) < o.r
  const c = Math.cos(o.rot)
  const sn = Math.sin(o.rot)
  return Math.abs(dx * c - dz * sn) < o.hw && Math.abs(dx * sn + dz * c) < o.hd
}

function boothPts(pose, half) {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  const out = []
  for (let i = 0; i < BOOTH_GRID.length; i++) {
    const u = BOOTH_GRID[i] * half
    for (let j = 0; j < BOOTH_GRID.length; j++) {
      const v = BOOTH_GRID[j] * half
      out.push([pose.x + u * c + v * s, pose.z - u * s + v * c])
    }
  }
  return out
}

function segHitsBox(a, b, pose, half) {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  const ax = a[0] - pose.x
  const az = a[1] - pose.z
  const bx = b[0] - pose.x
  const bz = b[1] - pose.z
  const u0 = ax * c - az * s
  const v0 = ax * s + az * c
  const u1 = bx * c - bz * s
  const v1 = bx * s + bz * c
  const h = half + 1e-9
  const du = u1 - u0
  const dv = v1 - v0
  if (Math.abs(du) <= 1e-12 && Math.abs(dv) <= 1e-12) {
    return u0 >= -h && u0 <= h && v0 >= -h && v0 <= h
  }
  let t0 = 0
  let t1 = 1
  const clip = (p, q) => {
    if (Math.abs(p) <= 1e-12) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  return clip(-du, u0 + h) && clip(du, h - u0) && clip(-dv, v0 + h) && clip(dv, h - v0) && t0 <= t1
}

function sampleSeg(a, b, step) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (L <= 1e-9) return [a]
  const n = Math.max(1, Math.ceil(L / step))
  const out = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
  }
  return out
}

function samplePoly(pts, step) {
  if (pts.length === 0) return []
  if (pts.length === 1) return [pts[0]]
  const out = [pts[0]]
  for (let si = 1; si < pts.length; si++) {
    const a = pts[si - 1]
    const b = pts[si]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (L <= 1e-9) continue
    const n = Math.max(1, Math.ceil(L / step))
    for (let i = 1; i <= n; i++) {
      const t = i / n
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}

function fenceExempt(p, e) {
  if (Math.hypot(p[0] - e.load[0], p[1] - e.load[1]) < 1.0) return true
  if (Math.hypot(p[0] - e.unload[0], p[1] - e.unload[1]) < 1.0) return true
  for (let i = 0; i < e.gates.length; i++) {
    const g = e.gates[i]
    if (Math.hypot(p[0] - g.x, p[1] - g.z) < g.half + 0.6) return true
  }
  return false
}

function exitOuterOf(exitPath, g) {
  const gp = [g.x, g.z]
  if (exitPath.length < 2) return [gp]
  const fx = Math.sin(g.yaw)
  const fz = Math.cos(g.yaw)
  let bestIdx = 1
  let bestD = Infinity
  let bestAlign = -Infinity
  for (let i = 1; i < exitPath.length; i++) {
    const a = exitPath[i - 1]
    const b = exitPath[i]
    const d = segD(gp, a, b)
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    const align = L > 1e-9 ? ((b[0] - a[0]) * fx + (b[1] - a[1]) * fz) / L : -1
    if (d < bestD - 1e-6 || (Math.abs(d - bestD) <= 1e-6 && align > bestAlign)) {
      bestD = d
      bestAlign = align
      bestIdx = i
    }
  }
  const out = [gp]
  for (let i = bestIdx; i < exitPath.length; i++) {
    const p = exitPath[i]
    const prev = out[out.length - 1]
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) out.push(p)
  }
  return out
}

test('闸杆不压台阶 / 火山岩 / 台边墙', async () => {
  const { modes } = await setup()
  const fails = []
  for (const { name, enc } of modes) {
    for (const [id, e] of enc) {
      for (const g of e.gates) {
        for (const p of sampleSeg(g.a, g.b, 0.05)) {
          const mk = reliefMark(p[0], p[1])
          if (mk === 2 || mk === 3) {
            fails.push(`[${name}] ${id} ${g.kind}闸 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 压${mk === 3 ? '台阶' : '火山岩'}`)
          }
          if (reliefWallAt(p[0], p[1])) {
            fails.push(`[${name}] ${id} ${g.kind}闸 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 压台边墙`)
          }
        }
      }
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})

test('迷宫亭不压上客线 / 出口线 / 闸 / 栏 / 台阶', async () => {
  const { modes } = await setup()
  const fails = []
  for (const { name, enc, mazes } of modes) {
    for (const [id, e] of enc) {
      const booth = mazes.get(id)?.booth
      if (!booth) continue
      const tag = `[${name}] ${id} 亭 (${booth.x.toFixed(1)},${booth.z.toFixed(1)})`
      const pts = boothPts(booth, 0.8)
      let minBoard = Infinity
      let minExit = Infinity
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        const db = polyD(p, e.board)
        if (db < minBoard) minBoard = db
        const de = polyD(p, e.exitPath)
        if (de < minExit) minExit = de
        const mk = reliefMark(p[0], p[1])
        if (mk === 2 || mk === 3) fails.push(`${tag} 采样 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 压${mk === 3 ? '台阶' : '火山岩'}`)
        if (reliefWallAt(p[0], p[1])) fails.push(`${tag} 采样 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 压台边墙`)
      }
      if (minBoard < 0.45) fails.push(`${tag} 离上客线 ${minBoard.toFixed(2)}`)
      if (minExit < 0.45) fails.push(`${tag} 离出口线 ${minExit.toFixed(2)}`)
      for (const g of e.gates) {
        let minG = Infinity
        for (let i = 0; i < pts.length; i++) {
          const dg = segD(pts[i], g.a, g.b)
          if (dg < minG) minG = dg
        }
        if (minG < 0.25) fails.push(`${tag} 离${g.kind}闸 ${minG.toFixed(2)}`)
      }
      for (const [oid, oe] of enc) {
        if (oid !== id) {
          let ob = Infinity
          for (let i = 0; i < pts.length; i++) ob = Math.min(ob, polyD(pts[i], oe.board), polyD(pts[i], oe.exitPath))
          if (ob < 0.45) fails.push(`${tag} 离 ${oid} 上客 / 出口线 ${ob.toFixed(2)}`)
        }
        for (const s of oe.fence) {
          if (segHitsBox(s.a, s.b, booth, 0.8)) fails.push(`${tag} 压 ${oid} 围栏`)
        }
        for (const s of oe.corridor) {
          if (segHitsBox(s.a, s.b, booth, 0.8)) fails.push(`${tag} 压 ${oid} 引道栏`)
        }
        for (const g of oe.gates) {
          if (segHitsBox(g.a, g.b, booth, 0.8)) fails.push(`${tag} 压 ${oid} ${g.kind}闸`)
        }
      }
      // 别家迷宫的牌坊柱 / 测高尺 / 亭 / 出口闸机箱（挪位后的终态）
      for (const [mid, m] of mazes) {
        if (mid === id) continue
        for (const o of mazeObstacles(m)) {
          if (pts.some(p => obstacleHit(p, o))) fails.push(`${tag} 压 ${mid} 迷宫障碍 ${o.label}`)
        }
      }
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})

test('站台栏不横过 / 不贴上客线、出口线', async () => {
  const { modes } = await setup()
  const fails = []
  for (const { name, enc } of modes) {
    for (const [id, e] of enc) {
      for (const s of e.fence) {
        for (const p of sampleSeg(s.a, s.b, 0.1)) {
          if (fenceExempt(p, e)) continue
          const db = polyD(p, e.board)
          if (db < 0.35) fails.push(`[${name}] ${id} 栏点 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 离上客线 ${db.toFixed(2)}`)
          const de = polyD(p, e.exitPath)
          if (de < 0.35) fails.push(`[${name}] ${id} 栏点 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 离出口线 ${de.toFixed(2)}`)
        }
        if (!(fenceExempt(s.a, e) && fenceExempt(s.b, e))) {
          for (let i = 1; i < e.board.length; i++) {
            if (segCross(s.a, s.b, e.board[i - 1], e.board[i])) {
              fails.push(`[${name}] ${id} 栏 (${s.a[0].toFixed(1)},${s.a[1].toFixed(1)})-(${s.b[0].toFixed(1)},${s.b[1].toFixed(1)}) 横过上客线`)
            }
          }
          for (let i = 1; i < e.exitPath.length; i++) {
            if (segCross(s.a, s.b, e.exitPath[i - 1], e.exitPath[i])) {
              fails.push(`[${name}] ${id} 栏 (${s.a[0].toFixed(1)},${s.a[1].toFixed(1)})-(${s.b[0].toFixed(1)},${s.b[1].toFixed(1)}) 横过出口线`)
            }
          }
        }
      }
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})

test('出口线不与上客线 / 排队线交叉', async () => {
  const { modes } = await setup()
  const fails = []
  for (const { name, enc } of modes) {
    for (const [id, e] of enc) {
      for (let i = 1; i < e.exitPath.length; i++) {
        const ea = e.exitPath[i - 1]
        const eb = e.exitPath[i]
        for (let j = 1; j < e.board.length; j++) {
          if (segCross(ea, eb, e.board[j - 1], e.board[j])) {
            fails.push(`[${name}] ${id} 出口线与上客线交叉 (${ea[0].toFixed(1)},${ea[1].toFixed(1)})-(${eb[0].toFixed(1)},${eb[1].toFixed(1)})`)
          }
        }
        for (let j = 1; j < e.queue.length; j++) {
          if (segCross(ea, eb, e.queue[j - 1], e.queue[j])) {
            fails.push(`[${name}] ${id} 出口线与排队线交叉 (${ea[0].toFixed(1)},${ea[1].toFixed(1)})-(${eb[0].toFixed(1)},${eb[1].toFixed(1)})`)
          }
        }
      }
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})

test('出口闸外通道不被自家栏挡', async () => {
  const { modes } = await setup()
  const fails = []
  for (const { name, enc } of modes) {
    for (const [id, e] of enc) {
      const g = e.gates.find(gt => gt.kind === 'exit')
      if (!g) continue
      const outer = exitOuterOf(e.exitPath, g)
      for (const p of samplePoly(outer, 0.1)) {
        let minD = Infinity
        for (let i = 0; i < e.fence.length; i++) {
          const d = segD(p, e.fence[i].a, e.fence[i].b)
          if (d < minD) minD = d
        }
        if (minD < 0.3) {
          fails.push(`[${name}] ${id} 出口闸外 (${p[0].toFixed(1)},${p[1].toFixed(1)}) 离自家栏 ${minD.toFixed(2)}`)
        }
      }
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})

// 基线（8b44b5cd）flows 口径 8 个项目的亭压栏 / 贴上客线 / 出口线穿亭，全部挪位；上限留 +50% 余量（12）。
test('工作量守门：迷宫亭挪位项目数有上限、挪了就有新位（不丢亭）、新位在上客闸 6.2 m 圈内', async () => {
  const { modes } = await setup()
  const fails = []
  for (const { name, enc } of modes) {
    const moved = []
    for (const [id, e] of enc) {
      if (e.booth !== undefined) {
        moved.push(id)
        if (e.booth === null) fails.push(`[${name}] ${id} 迷宫亭无处可挪（丢亭）`)
        else if (!Number.isFinite(e.booth.x) || !Number.isFinite(e.booth.z) || !Number.isFinite(e.booth.yaw)) {
          fails.push(`[${name}] ${id} 挪位亭位含非法数值`)
        } else {
          const g = e.gates.find(gt => gt.kind === 'load')
          const L = g ? [g.x, g.z] : e.load
          const r = Math.hypot(e.booth.x - L[0], e.booth.z - L[1])
          if (r > 6.2) fails.push(`[${name}] ${id} 新亭位离上客闸 ${r.toFixed(2)} m > 6.2`)
          // 窗朝上客口（局部 +z = (sin yaw, cos yaw)）
          const dot = r > 1e-6 ? (Math.sin(e.booth.yaw) * (L[0] - e.booth.x) + Math.cos(e.booth.yaw) * (L[1] - e.booth.z)) / r : 1
          if (dot < 0.99) fails.push(`[${name}] ${id} 新亭窗不朝上客口 dot=${dot.toFixed(3)}`)
        }
      }
    }
    if (moved.length > 12) {
      fails.push(`[${name}] 迷宫亭挪位项目数 ${moved.length} > 12 (${moved.join(', ')})`)
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})

// 出口带裁剪不许切出孤立小栏圈：自成闭环、周长 < 6 m 的栏组 = 切下的边角
test('站台栏无孤立小栏圈', async () => {
  const { modes } = await setup()
  const fails = []
  const key = p => `${p[0].toFixed(3)},${p[1].toFixed(3)}`
  for (const { name, enc } of modes) {
    for (const [id, e] of enc) {
      const adj = new Map()
      e.fence.forEach((s, k) => {
        for (const q of [key(s.a), key(s.b)]) adj.set(q, [...(adj.get(q) ?? []), k])
      })
      const seen = new Uint8Array(e.fence.length)
      for (let k0 = 0; k0 < e.fence.length; k0++) {
        if (seen[k0]) continue
        const comp = []
        const stack = [k0]
        seen[k0] = 1
        while (stack.length > 0) {
          const k = stack.pop()
          comp.push(k)
          for (const q of [key(e.fence[k].a), key(e.fence[k].b)]) {
            for (const n of adj.get(q)) if (!seen[n]) { seen[n] = 1; stack.push(n) }
          }
        }
        const nodes = new Set(comp.flatMap(k => [key(e.fence[k].a), key(e.fence[k].b)]))
        const closed = [...nodes].every(q => adj.get(q).length === 2)
        const len = comp.reduce((t, k) => t + Math.hypot(e.fence[k].b[0] - e.fence[k].a[0], e.fence[k].b[1] - e.fence[k].a[1]), 0)
        if (closed && len < 6) {
          const a = e.fence[comp[0]].a
          fails.push(`[${name}] ${id} 孤立小栏圈 (${a[0].toFixed(1)},${a[1].toFixed(1)}) 周长 ${len.toFixed(2)}`)
        }
      }
    }
  }
  assert.deepEqual([...new Set(fails)], [])
})
