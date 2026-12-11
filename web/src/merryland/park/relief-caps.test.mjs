// 全部 reliefWalls 矮墙端头端盖与外拐角回缩单测（沿用 volcano-trail.test 第 12 条口径）：
// 自由端均带 cap、外拐角 trim ∈ (0, 0.12]、内拐角无 trim、火山条目原样保持、碰撞盒逐条不变、中国城北缘临水自由端带 cap；
// 锥脚一圈（§21 起渲染）两个步道豁口端带 cap。
import test from 'node:test'
import assert from 'node:assert/strict'
import { RELIEF_WALL_INNER, reliefObstacles, reliefWalls } from '../collision.ts'
import { VOLCANO_MITER_DEPTH, WALL_RUN, volcanoWalls } from './relief.ts'
import { shoreParapetWalls } from './shore-kind.ts'

const VOLCANO_PAD = 'pacific-volcano'
const OUTER_OFFSET = 0.12
const OUTER_SEAM = 0.01
/** 非火山接头容差（同 collision.ts WALL_FREE_END）。 */
const FREE_END = 0.05
const MITER_MAX = 1

const isVolcano = w => w.pad.startsWith(VOLCANO_PAD)
const fmt = p => `(${p[0].toFixed(2)}, ${p[1].toFixed(2)})`

function distPointSeg(px, pz, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  if (l2 <= 1e-12) return Math.hypot(px - a[0], pz - a[1])
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2))
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t))
}

function isMiterInnerCorner(pi, ux, uz, nxi, nzi, lenI, pj, vx, vz, nxj, nzj, lenJ) {
  const turnI = vx * nxi + vz * nzi
  const turnJ = -ux * nxj - uz * nzj
  if (turnI <= 1e-6 || turnJ <= 1e-6) return false
  const cos = Math.max(-1, Math.min(1, ux * vx + uz * vz))
  const ang = Math.acos(cos)
  if (ang <= 1e-6) return false
  const eRaw = VOLCANO_MITER_DEPTH * Math.tan(ang / 2)
  const eCap = Math.min(MITER_MAX, eRaw)
  if (Math.hypot(pi[0] - ux * eCap - (pj[0] + vx * eCap), pi[1] - uz * eCap - (pj[1] + vz * eCap)) <= FREE_END) {
    return true
  }
  const wx = ux + vx
  const wz = uz + vz
  const w2 = wx * wx + wz * wz
  if (w2 <= 1e-4) return false
  const eFit = ((pi[0] - pj[0]) * wx + (pi[1] - pj[1]) * wz) / w2
  if (eFit <= 0 || eFit > eRaw + FREE_END) return false
  if (eFit > Math.max(MITER_MAX, Math.min(lenI, lenJ)) + FREE_END) return false
  return Math.hypot(pi[0] - ux * eFit - (pj[0] + vx * eFit), pi[1] - uz * eFit - (pj[1] + vz * eFit)) <= FREE_END
}

/** 按端点重合、补角内拐角反推、端点落线段上三项规则，为一组墙段分类全部端点。 */
function classifyWalls(walls) {
  const metas = walls.map((w, idx) => {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1
    return {
      idx,
      w,
      len,
      ux: (w.b[0] - w.a[0]) / len,
      uz: (w.b[1] - w.a[1]) / len,
      conn: [false, false],
      outerTrim: [0, 0],
      inner: [false, false],
    }
  })
  for (let i = 0; i < metas.length; i++) {
    const a = metas[i]
    for (let j = i + 1; j < metas.length; j++) {
      const b = metas[j]
      for (let ei = 0; ei < 2; ei++) {
        const pi = ei === 0 ? a.w.a : a.w.b
        const sI = ei === 0 ? -1 : 1
        const ux = a.ux * sI
        const uz = a.uz * sI
        for (let ej = 0; ej < 2; ej++) {
          const pj = ej === 0 ? b.w.a : b.w.b
          const sJ = ej === 0 ? 1 : -1
          const vx = b.ux * sJ
          const vz = b.uz * sJ
          const d = Math.hypot(pi[0] - pj[0], pi[1] - pj[1])
          if (d <= FREE_END) {
            a.conn[ei] = true
            b.conn[ej] = true
            const turnI = vx * a.w.nx + vz * a.w.nz
            const turnJ = -ux * b.w.nx - uz * b.w.nz
            if (turnI < -1e-6 && turnJ < -1e-6) {
              const cos = Math.max(-1, Math.min(1, ux * vx + uz * vz))
              const ang = Math.acos(cos)
              if (ang > 1e-6) {
                const tr = Math.min(OUTER_OFFSET, Math.max(0, OUTER_OFFSET * Math.tan(ang / 2) - OUTER_SEAM))
                if (tr > 0) {
                  a.outerTrim[ei] = Math.max(a.outerTrim[ei], tr)
                  b.outerTrim[ej] = Math.max(b.outerTrim[ej], tr)
                }
              }
            } else if (turnI > 1e-6 && turnJ > 1e-6) {
              a.inner[ei] = true
              b.inner[ej] = true
            }
          } else if (isMiterInnerCorner(pi, ux, uz, a.w.nx, a.w.nz, a.len, pj, vx, vz, b.w.nx, b.w.nz, b.len)) {
            a.conn[ei] = true
            b.conn[ej] = true
            a.inner[ei] = true
            b.inner[ej] = true
          }
        }
      }
      if (!a.conn[0] && distPointSeg(a.w.a[0], a.w.a[1], b.w.a, b.w.b) <= FREE_END) a.conn[0] = true
      if (!a.conn[1] && distPointSeg(a.w.b[0], a.w.b[1], b.w.a, b.w.b) <= FREE_END) a.conn[1] = true
      if (!b.conn[0] && distPointSeg(b.w.a[0], b.w.a[1], a.w.a, a.w.b) <= FREE_END) b.conn[0] = true
      if (!b.conn[1] && distPointSeg(b.w.b[0], b.w.b[1], a.w.a, a.w.b) <= FREE_END) b.conn[1] = true
    }
  }
  return metas
}

test('火山条目原样保持：reliefWalls 中对应条目的 trim / cap 与 volcanoWalls 逐条相同', () => {
  assert.equal(VOLCANO_MITER_DEPTH, RELIEF_WALL_INNER)
  const vw = volcanoWalls()
  const allVolcano = reliefWalls().filter(isVolcano)
  assert.equal(allVolcano.length, vw.length, '火山条目数量不变')
  for (let i = 0; i < vw.length; i++) {
    assert.equal(allVolcano[i], vw[i], `火山条目#${i} (${vw[i].pad}) 保持原对象`)
    assert.equal(allVolcano[i].trimA, vw[i].trimA, `火山#${i} trimA`)
    assert.equal(allVolcano[i].trimB, vw[i].trimB, `火山#${i} trimB`)
    assert.equal(allVolcano[i].capA, vw[i].capA, `火山#${i} capA`)
    assert.equal(allVolcano[i].capB, vw[i].capB, `火山#${i} capB`)
  }
})

test('全部 reliefWalls 端头分类：自由端均带 cap（报坐标），外拐角 trim ∈ (0, 0.12]，内拐角无 trim', () => {
  const all = reliefWalls()
  for (let i = 0; i < all.length; i++) {
    const w = all[i]
    if (w.trimA !== undefined) assert.ok(w.trimA > 0 && w.trimA <= OUTER_OFFSET, `${w.pad}#${i} trimA=${w.trimA}`)
    if (w.trimB !== undefined) assert.ok(w.trimB > 0 && w.trimB <= OUTER_OFFSET, `${w.pad}#${i} trimB=${w.trimB}`)
  }

  const nonVolcano = all.filter(w => !isVolcano(w))
  assert.ok(nonVolcano.length > 0, '存在非火山矮墙条目')
  const metas = classifyWalls(nonVolcano)
  const freeEnds = []
  let outerEnds = 0
  for (const m of metas) {
    for (let e = 0; e < 2; e++) {
      const p = e === 0 ? m.w.a : m.w.b
      const tag = `${m.w.pad}#${m.idx}.${e === 0 ? 'a' : 'b'} ${fmt(p)}`
      const cap = e === 0 ? m.w.capA : m.w.capB
      const trim = e === 0 ? m.w.trimA : m.w.trimB
      if (!m.conn[e]) {
        freeEnds.push(tag)
        assert.equal(cap, true, `自由端缺 cap: ${tag}`)
        assert.equal(trim, undefined, `自由端不应有 trim: ${tag}`)
      } else {
        assert.notEqual(cap, true, `非自由端误补 cap: ${tag}`)
        if (m.outerTrim[e] > 0) {
          outerEnds++
          assert.ok(trim !== undefined && trim > 0 && trim <= OUTER_OFFSET, `外拐角缺有效 trim: ${tag} got=${trim}`)
          assert.ok(Math.abs(trim - m.outerTrim[e]) < 1e-6, `外拐角 trim 偏差: ${tag} got=${trim} want=${m.outerTrim[e]}`)
        } else if (m.inner[e]) {
          assert.equal(trim, undefined, `内拐角不应有 trim: ${tag} got=${trim}`)
        }
      }
    }
  }
  assert.ok(freeEnds.length > 0, '非火山矮墙应存在自由端')
  assert.ok(outerEnds > 0, '非火山矮墙应存在外拐角回缩')

  // 锥脚一圈也出矮墙（§21），全表都渲染
  const renderAll = all
  const allMetas = classifyWalls(renderAll)
  for (const m of allMetas) {
    for (let e = 0; e < 2; e++) {
      if (m.conn[e]) continue
      const p = e === 0 ? m.w.a : m.w.b
      const cap = e === 0 ? m.w.capA : m.w.capB
      assert.equal(cap, true, `全表自由端缺 cap: ${m.w.pad}#${m.idx}.${e === 0 ? 'a' : 'b'} ${fmt(p)}`)
    }
  }
  const byVolcanoPad = new Map()
  for (const w of renderAll) {
    if (!isVolcano(w)) continue
    const list = byVolcanoPad.get(w.pad) ?? []
    list.push(w)
    byVolcanoPad.set(w.pad, list)
  }
  for (const [pad, list] of byVolcanoPad) {
    for (let k = 0; k < list.length; k++) {
      const u = list[k]
      const v = list[(k + 1) % list.length]
      if (u === v) continue
      const ul = Math.hypot(u.b[0] - u.a[0], u.b[1] - u.a[1]) || 1
      const vl = Math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1]) || 1
      const ux = (u.b[0] - u.a[0]) / ul
      const uz = (u.b[1] - u.a[1]) / ul
      const vx = (v.b[0] - v.a[0]) / vl
      const vz = (v.b[1] - v.a[1]) / vl
      const turn = vx * u.nx + vz * u.nz
      const ang = Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz)))
      if (Math.hypot(u.b[0] - v.a[0], u.b[1] - v.a[1]) <= 1e-9 && turn < -1e-6 && ang > 1e-6) {
        const want = Math.min(OUTER_OFFSET, Math.max(0, OUTER_OFFSET * Math.tan(ang / 2) - OUTER_SEAM))
        if (want > 0) {
          assert.ok(u.trimB > 0 && u.trimB <= OUTER_OFFSET, `${pad}#${k} 外拐角 trimB=${u.trimB}`)
          assert.ok(v.trimA > 0 && v.trimA <= OUTER_OFFSET, `${pad}#${(k + 1) % list.length} 外拐角 trimA=${v.trimA}`)
        }
      } else if (isMiterInnerCorner(u.b, ux, uz, u.nx, u.nz, ul, v.a, vx, vz, v.nx, v.nz, vl)) {
        assert.equal(u.trimB, undefined, `${pad}#${k} 内拐角不应有 trimB`)
        assert.equal(v.trimA, undefined, `${pad}#${(k + 1) % list.length} 内拐角不应有 trimA`)
      }
    }
  }
})

test('端盖都在真开口上：非火山自由端离别的矮墙段 > 0.05 m（拐角对不齐不补假端盖），中国城台地 / 临水各有自由端带 cap', () => {
  const all = reliefWalls()
  const rawShore = shoreParapetWalls()
  assert.ok(all.length >= rawShore.length, 'reliefWalls 长度不小于临水矮墙表')
  const tail = all.slice(all.length - rawShore.length)
  for (let i = 0; i < rawShore.length; i++) {
    assert.deepEqual(tail[i].a, rawShore[i].a, `表尾临水#${i}.a 不变`)
    assert.deepEqual(tail[i].b, rawShore[i].b, `表尾临水#${i}.b 不变`)
    assert.equal(tail[i].nx, rawShore[i].nx, `表尾临水#${i}.nx 不变`)
    assert.equal(tail[i].nz, rawShore[i].nz, `表尾临水#${i}.nz 不变`)
    assert.equal(tail[i].pad, rawShore[i].pad, `表尾临水#${i}.pad 不变`)
  }
  const capped = []
  all.forEach((w, i) => {
    if (isVolcano(w)) return
    for (const [cap, p] of [[w.capA, w.a], [w.capB, w.b]]) {
      if (!cap) continue
      let gap = Infinity
      all.forEach((u, j) => {
        if (j !== i) gap = Math.min(gap, distPointSeg(p[0], p[1], u.a, u.b))
      })
      assert.ok(gap > FREE_END, `${w.pad}#${i} ${fmt(p)} 端盖离别段 ${gap.toFixed(3)} m，不是开口`)
      capped.push({ i, pad: w.pad, shore: i >= all.length - rawShore.length })
    }
  })
  assert.ok(capped.filter(c => c.pad === 'china-terrace' && !c.shore).length >= 2, '中国城台地边自由端带 cap')
  assert.ok(capped.some(c => c.pad === 'china-terrace' && c.shore), '中国城临水矮墙自由端带 cap')
})

test('碰撞盒不变：reliefObstacles() 与用 a / b / nx / nz / run 重算的盒逐条相同', () => {
  const walls = reliefWalls()
  const obs = reliefObstacles()
  assert.equal(obs.length, walls.length, '碰撞盒与矮墙条数一致')
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]
    const run = w.run ?? WALL_RUN
    const off = (run - RELIEF_WALL_INNER) / 2
    const hd = (run + RELIEF_WALL_INNER) / 2
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
    const ux = (w.b[0] - w.a[0]) / len
    const uz = (w.b[1] - w.a[1]) / len
    const want = {
      kind: 'box',
      x: (w.a[0] + w.b[0]) / 2 + w.nx * off,
      z: (w.a[1] + w.b[1]) / 2 + w.nz * off,
      hw: len / 2 + 0.05,
      hd,
      rot: Math.atan2(-uz, ux),
      label: `relief-wall:${w.pad}`,
    }
    assert.deepEqual(obs[i], want, `碰撞盒#${i} (${w.pad}) 应逐字段一致`)
  }
})

test('锥脚一圈（§21）：出矮墙，步道豁口两端带 cap，碰撞盒只伸到台沿外 0.3 m', () => {
  const foot = reliefWalls().filter(w => w.pad.endsWith(':foot'))
  assert.ok(foot.length > 20, `锥脚条目 ${foot.length}`)
  const caps = foot.filter(w => w.capA).length + foot.filter(w => w.capB).length
  assert.ok(caps >= 2, `锥脚豁口端盖 ${caps}`)
  for (const w of foot) assert.equal(w.run, 0.3, `${fmt(w.a)} run`)
})
