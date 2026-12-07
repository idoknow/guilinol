export interface Point2D {
  x: number
  y: number
}

function canonicalHalfPlane(dx: number, dy: number): boolean {
  return dx > 0 || (dx === 0 && dy >= 0)
}

function labelTwoChains(
  ring: readonly Point2D[],
  chainA: readonly number[],
  chainB: readonly number[],
  out: number[],
): boolean {
  if (chainA.length < 2 || chainB.length < 2) return false
  let tx = ring[chainA[chainA.length - 1]].x - ring[chainA[0]].x
  let ty = ring[chainA[chainA.length - 1]].y - ring[chainA[0]].y
  if (Math.hypot(tx, ty) < 1e-3) {
    tx = 0
    ty = 0
    for (let k = 0; k + 1 < chainA.length; k++) {
      const a = ring[chainA[k]]
      const b = ring[chainA[k + 1]]
      tx += b.x - a.x
      ty += b.y - a.y
    }
  }
  const tLen = Math.hypot(tx, ty)
  if (tLen <= 1e-4) return false
  tx /= tLen
  ty /= tLen
  // Symmetric canonical half-plane ensures consistent u=0/u=1 across adjacent 256 m tiles without 1e-3 flip glitches.
  if (!canonicalHalfPlane(tx, ty)) {
    tx = -tx
    ty = -ty
  }
  const nx = -ty
  const ny = tx
  let meanA = 0
  for (const i of chainA) meanA += ring[i].x * nx + ring[i].y * ny
  meanA /= chainA.length
  let meanB = 0
  for (const i of chainB) meanB += ring[i].x * nx + ring[i].y * ny
  meanB /= chainB.length
  const uA = meanA <= meanB ? 0 : 1
  const uB = 1 - uA
  for (const i of chainA) out[i] = uA
  for (const i of chainB) out[i] = uB

  // Linearly interpolate any intermediate chamfer/clip vertices sitting between chainA and chainB.
  const n = ring.length
  for (let i = 0; i < n; i++) {
    if (out[i] >= 0) continue
    let prevDist = 0
    let prevIdx = i
    for (let step = 1; step < n; step++) {
      const p = (i - step + n) % n
      const q = (p + 1) % n
      prevDist += Math.hypot(ring[q].x - ring[p].x, ring[q].y - ring[p].y)
      if (out[p] >= 0) {
        prevIdx = p
        break
      }
    }
    let nextDist = 0
    let nextIdx = i
    for (let step = 1; step < n; step++) {
      const p = (i + step - 1) % n
      const q = (i + step) % n
      nextDist += Math.hypot(ring[q].x - ring[p].x, ring[q].y - ring[p].y)
      if (out[q] >= 0) {
        nextIdx = q
        break
      }
    }
    const span = prevDist + nextDist
    if (out[prevIdx] >= 0 && out[nextIdx] >= 0 && span > 1e-5) {
      out[i] = out[prevIdx] + ((out[nextIdx] - out[prevIdx]) * prevDist) / span
    } else {
      out[i] = 0.5
    }
  }
  return true
}

function ringSignedArea(ring: readonly Point2D[]): number {
  let area = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    area += a.x * b.y - b.x * a.y
  }
  return area * 0.5
}

// Pass 3: local winding-side labeling for multi-arm / tree-pit-notched / hole-bearing tactile ribbons.
// Uses the outer ring's winding sign across ALL rings (outer + opposite-wound holes stay consistent!)
// and aligns edges against the polygon's dominant axis first so gently curving N-S streets never flip 0 <-> 1 mid-block.
function labelByLocalWinding(loops: readonly (readonly Point2D[])[], out: number[]): boolean {
  if (!loops.length || loops[0].length < 3) return false
  const outerWindSign = ringSignedArea(loops[0]) >= 0 ? 1 : -1

  // Compute dominant axis of all long edges (double-angle orientation sum so +d and -d reinforce each other).
  let sumCos2 = 0
  let sumSin2 = 0
  for (const ring of loops) {
    const n = ring.length
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const l = Math.hypot(dx, dy)
      if (l < 0.55) continue
      const ux = dx / l
      const uy = dy / l
      sumCos2 += (ux * ux - uy * uy) * l
      sumSin2 += 2 * ux * uy * l
    }
  }
  const domAngle = 0.5 * Math.atan2(sumSin2, sumCos2)
  let domX = Math.cos(domAngle)
  let domY = Math.sin(domAngle)
  if (!canonicalHalfPlane(domX, domY)) {
    domX = -domX
    domY = -domY
  }
  let perpX = -domY
  let perpY = domX
  if (!canonicalHalfPlane(perpX, perpY)) {
    perpX = -perpX
    perpY = -perpY
  }

  let offset = 0
  let labeledLong = 0
  for (let li = 0; li < loops.length; li++) {
    const ring = loops[li]
    const n = ring.length
    if (n < 3) {
      offset += n
      continue
    }
    // Keep outerWindSign for holes too: opposite-wound inner hole edges face the opposite side of the strip!
    const len = new Float64Array(n)
    const ux = new Float64Array(n)
    const uy = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const l = Math.hypot(dx, dy)
      len[i] = l
      if (l > 1e-4) {
        ux[i] = dx / l
        uy[i] = dy / l
      }
    }
    const sideU = new Int8Array(n).fill(-1)
    let longCount = 0
    for (let i = 0; i < n; i++) {
      // Seed long side edges (>= 0.55 m) so square 0.5x0.5 warning pads stay -1 while real ribbons seed cleanly
      if (len[i] < 0.55) continue
      longCount++
      const ex = ux[i] * outerWindSign
      const ey = uy[i] * outerWindSign
      const dotDom = ex * domX + ey * domY
      const dotPerp = ex * perpX + ey * perpY
      const forward = Math.abs(dotDom) >= Math.abs(dotPerp) ? dotDom >= 0 : dotPerp >= 0
      sideU[i] = forward ? 1 : 0
    }
    if (longCount >= 2) {
      // Flood-fill sideU across contiguous smooth curve chords (< 0.55 m, turning <= 25 deg -> dot >= 0.90)
      // so curved sidewalk vertices inherit exact 0 or 1 without ever bleeding onto angled ~35-deg bevelled end-caps.
      let changed = true
      for (let iter = 0; iter < n && changed; iter++) {
        changed = false
        for (let i = 0; i < n; i++) {
          if (sideU[i] >= 0 || len[i] <= 1e-4) continue
          const prev = (i - 1 + n) % n
          const next = (i + 1) % n
          if (sideU[prev] >= 0 && len[prev] > 1e-4 && ux[prev] * ux[i] + uy[prev] * uy[i] >= 0.9) {
            sideU[i] = sideU[prev]
            changed = true
          } else if (sideU[next] >= 0 && len[next] > 1e-4 && ux[i] * ux[next] + uy[i] * uy[next] >= 0.9) {
            sideU[i] = sideU[next]
            changed = true
          }
        }
      }
      labeledLong += longCount
      for (let i = 0; i < n; i++) {
        const prev = (i - 1 + n) % n
        const uPrev = sideU[prev]
        const uCurr = sideU[i]
        if (uPrev >= 0 && uCurr >= 0) {
          out[offset + i] = len[prev] >= len[i] ? uPrev : uCurr
        } else if (uPrev >= 0) {
          out[offset + i] = uPrev
        } else if (uCurr >= 0) {
          out[offset + i] = uCurr
        }
      }
      for (let i = 0; i < n; i++) {
        if (out[offset + i] >= 0) continue
        let prevU = -1
        let nextU = -1
        let prevD = 0
        let nextD = 0
        for (let step = 1; step < n; step++) {
          const p = (i - step + n) % n
          const q = (p + 1) % n
          prevD += Math.hypot(ring[q].x - ring[p].x, ring[q].y - ring[p].y)
          if (out[offset + p] >= 0) {
            prevU = out[offset + p]
            break
          }
        }
        for (let step = 1; step < n; step++) {
          const p = (i + step - 1) % n
          const q = (i + step) % n
          nextD += Math.hypot(ring[q].x - ring[p].x, ring[q].y - ring[p].y)
          if (out[offset + q] >= 0) {
            nextU = out[offset + q]
            break
          }
        }
        if (prevU >= 0 && nextU >= 0 && prevD + nextD > 1e-5) {
          out[offset + i] = prevU + ((nextU - prevU) * prevD) / (prevD + nextD)
        } else {
          out[offset + i] = 0.5
        }
      }
    }
    offset += n
  }
  return labeledLong >= 2
}

// Compute normalized across-width coordinate u in [0, 1] for tactile blind-path ribbon polygons (kind === 6).
// 1) Exact 2-end-cap detection handles straight, curved, and 90-degree L-corner ribbons.
// 2) Smooth-chain grouping handles tile-clipped / bevelled-cap curved strips with 2 long side chains.
// 3) Local winding-side labeling handles multi-arm / tree-pit-notched / hole-bearing sidewalk ribbons.
// 4) Strict-aspect minor-axis PCA fallback (width 0.22..0.46 m, aspect >= 1.35) handles short straight stubs.
// 5) Square/irregular warning pads return -1 so the shader renders dark bluestone warning dome-dots.
export function computeTactileAcrossU(loops: readonly (readonly Point2D[])[]): number[] {
  const total = loops.reduce((sum, loop) => sum + loop.length, 0)
  const out = new Array<number>(total).fill(-1)
  if (!total) return out

  if (loops.length === 1 && loops[0].length >= 4) {
    const ring = loops[0]
    const n = ring.length
    const len = new Float64Array(n)
    const ux = new Float64Array(n)
    const uy = new Float64Array(n)
    const valid: number[] = []
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const l = Math.hypot(dx, dy)
      len[i] = l
      if (l > 1e-4) {
        ux[i] = dx / l
        uy[i] = dy / l
        valid.push(i)
      }
    }
    if (valid.length >= 4) {
      // Pass 1: 2 crisp end-caps (straight, curved, and 90-degree L-corner ribbons)
      const caps: number[] = []
      for (let vi = 0; vi < valid.length; vi++) {
        const idx = valid[vi]
        const l = len[idx]
        if (l < 0.14 || l > 0.95) continue
        const prev = valid[(vi - 1 + valid.length) % valid.length]
        const next = valid[(vi + 1) % valid.length]
        const dotPrev = Math.abs(ux[prev] * ux[idx] + uy[prev] * uy[idx])
        const dotNext = Math.abs(ux[idx] * ux[next] + uy[idx] * uy[next])
        if (dotPrev < 0.62 && dotNext < 0.62) caps.push(idx)
      }
      if (caps.length === 2) {
        const [capA, capB] = caps
        const chain1: number[] = []
        for (let i = (capA + 1) % n; ; i = (i + 1) % n) {
          chain1.push(i)
          if (i === capB) break
        }
        const chain2: number[] = []
        for (let i = (capB + 1) % n; ; i = (i + 1) % n) {
          chain2.push(i)
          if (i === capA) break
        }
        if (labelTwoChains(ring, chain1, chain2, out)) return out
      }

      // Pass 2: group contiguous smooth edges to recover the 2 long side chains even when an end-cap
      // is split by a tile boundary or obliquely bevelled (~35 deg at crosswalk/intersection cuts).
      // Short edges (< 1.2 m) require a stricter smooth angle (<= 25 deg, dot >= 0.90) so an oblique
      // 0.5-0.9 m end-cap never merges into the opposite long side and corrupts its shared corner vertex!
      const isSmoothJoin = (ea: number, eb: number) => {
        const minDot = Math.min(len[ea], len[eb]) < 1.2 ? 0.9 : 0.76
        return ux[ea] * ux[eb] + uy[ea] * uy[eb] >= minDot
      }
      const chains: {edges: number[]; arcLen: number}[] = []
      for (let vi = 0; vi < valid.length; vi++) {
        const idx = valid[vi]
        const prev = chains.length ? chains[chains.length - 1] : null
        const prevEdge = prev ? prev.edges[prev.edges.length - 1] : -1
        const smooth = prevEdge >= 0 && isSmoothJoin(prevEdge, idx)
        if (prev && smooth) {
          prev.edges.push(idx)
          prev.arcLen += len[idx]
        } else {
          chains.push({edges: [idx], arcLen: len[idx]})
        }
      }
      if (chains.length >= 2) {
        const first = chains[0]
        const last = chains[chains.length - 1]
        const lastEdge = last.edges[last.edges.length - 1]
        const firstEdge = first.edges[0]
        if (isSmoothJoin(lastEdge, firstEdge)) {
          first.edges = [...last.edges, ...first.edges]
          first.arcLen += last.arcLen
          chains.pop()
        }
      }
      const longChains = chains.filter(c => c.arcLen >= 0.75)
      if (longChains.length === 2) {
        const toVerts = (edges: number[]) => {
          const verts = [edges[0]]
          for (const e of edges) verts.push((e + 1) % n)
          return verts
        }
        const vertsA = toVerts(longChains[0].edges)
        const vertsB = toVerts(longChains[1].edges)
        const setA = new Set(vertsA)
        if (!vertsB.some(v => setA.has(v)) && labelTwoChains(ring, vertsA, vertsB, out)) return out
      }
    }
  }

  // Pass 3: local winding-side labeling for multi-arm / notched / hole-bearing sidewalk ribbons.
  if (labelByLocalWinding(loops, out)) return out

  // Pass 4: strict-width & strict-aspect minor-axis PCA fallback for short straight clipped stubs (excludes square 0.35x0.35 pads).
  let mx = 0
  let my = 0
  for (const loop of loops) {
    for (const pt of loop) {
      mx += pt.x
      my += pt.y
    }
  }
  mx /= total
  my /= total
  let cxx = 0
  let cxy = 0
  let cyy = 0
  for (const loop of loops) {
    for (const pt of loop) {
      const dx = pt.x - mx
      const dy = pt.y - my
      cxx += dx * dx
      cxy += dx * dy
      cyy += dy * dy
    }
  }
  const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy) + Math.PI / 2
  let nx = Math.cos(angle)
  let ny = Math.sin(angle)
  if (!canonicalHalfPlane(nx, ny)) {
    nx = -nx
    ny = -ny
  }
  const tx = -ny
  const ty = nx
  let minP = Infinity
  let maxP = -Infinity
  let minT = Infinity
  let maxT = -Infinity
  for (const loop of loops) {
    for (const pt of loop) {
      const p = pt.x * nx + pt.y * ny
      const t = pt.x * tx + pt.y * ty
      if (p < minP) minP = p
      if (p > maxP) maxP = p
      if (t < minT) minT = t
      if (t > maxT) maxT = t
    }
  }
  const span = maxP - minP
  const majorSpan = maxT - minT
  if (span >= 0.22 && span <= 0.46 && majorSpan >= span * 1.35) {
    let offset = 0
    for (const loop of loops) {
      for (const pt of loop) {
        out[offset++] = (pt.x * nx + pt.y * ny - minP) / span
      }
    }
  }
  return out
}
