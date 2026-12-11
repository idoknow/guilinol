import * as THREE from 'three'
import {FLORA_SPECIES, type FloraSpecies} from './species'

// Procedural foliage atlas (IDOK-1228): no external images. Side views are 256 px cells in two rows of four;
// top views are 128 px cells in a strip below them. Seeded, so every load paints the same leaves.
export const ATLAS_W = 1024,
  ATLAS_H = 640,
  SIDE = 256,
  TOP = 128,
  TOP_ROW = 512

function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Ctx = CanvasRenderingContext2D
const pick = <T>(list: readonly T[], f: number) =>
  list[Math.min(list.length - 1, Math.max(0, Math.floor(f * list.length)))]

function leaf(ctx: Ctx, x: number, y: number, len: number, wid: number, angle: number, colour: string) {
  ctx.fillStyle = colour
  ctx.beginPath()
  ctx.ellipse(x, y, len, wid, angle, 0, Math.PI * 2)
  ctx.fill()
}

// Side silhouette of a shrub: a dome whose footprint touches the cell bottom.
function dome(ctx: Ctx, x0: number, y0: number, s: FloraSpecies, rnd: () => number, lumpy: boolean) {
  const cx = x0 + SIDE / 2,
    base = y0 + SIDE - 2
  const lumps = lumpy
    ? Array.from({length: 6}, (_, i) => ({
        x: cx + (i / 5 - 0.5) * SIDE * 0.62,
        y: base - SIDE * (0.32 + rnd() * 0.24),
        r: SIDE * (0.2 + rnd() * 0.1),
      }))
    : [{x: cx, y: base - SIDE * 0.44, r: SIDE * 0.47}]
  const inside = (x: number, y: number, fuzz: number) =>
    y <= base &&
    lumps.some(l => Math.hypot((x - l.x) / (lumpy ? 1 : 1.04), (y - l.y) * (lumpy ? 1 : 1.08)) < l.r * fuzz)
  const count = lumpy ? 2600 : 3400
  for (let i = 0; i < count; i++) {
    const x = x0 + 6 + rnd() * (SIDE - 12),
      y = y0 + 6 + rnd() * (SIDE - 8)
    const edge = i > count * 0.86
    if (!inside(x, y, edge ? 1.08 : 0.97)) continue
    // Light from above-left; the lower third stays in shade.
    const h = 1 - (y - y0) / SIDE,
      side = (x - cx) / SIDE
    const light = Math.min(0.999, Math.max(0, h * 0.95 - side * 0.35 + (rnd() - 0.5) * 0.5))
    const len = (lumpy ? 6 : 5) + rnd() * 5
    leaf(ctx, x, y, len, len * (0.42 + rnd() * 0.2), rnd() * Math.PI, pick(s.leaves, light))
  }
  if (s.flowers) {
    const blooms = lumpy ? 460 : 260
    for (let i = 0; i < blooms; i++) {
      const x = x0 + 8 + rnd() * (SIDE - 16),
        y = y0 + 8 + rnd() * (SIDE * 0.86)
      if (!inside(x, y, 0.98) || (y - y0) / SIDE > 0.62 + rnd() * 0.3) continue
      const r = 3 + rnd() * 4
      ctx.fillStyle = pick(s.flowers, rnd())
      ctx.beginPath()
      for (let p = 0; p < 4; p++)
        ctx.arc(x + Math.cos(p * 1.57 + i) * r * 0.55, y + Math.sin(p * 1.57 + i) * r * 0.55, r * 0.62, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

function blades(ctx: Ctx, x0: number, y0: number, s: FloraSpecies, rnd: () => number) {
  const cx = x0 + SIDE / 2,
    base = y0 + SIDE - 1
  ctx.lineCap = 'round'
  for (let i = 0; i < 150; i++) {
    const spread = (rnd() - 0.5) * 2,
      root = cx + spread * SIDE * 0.16
    const height = SIDE * (0.55 + rnd() * 0.42) * (1 - Math.abs(spread) * 0.25)
    const tipX = root + spread * SIDE * (0.3 + rnd() * 0.18),
      tipY = base - height
    ctx.strokeStyle = pick(s.leaves, rnd() * 0.6 + (1 - Math.abs(spread)) * 0.4)
    ctx.lineWidth = 3 + rnd() * 3
    ctx.beginPath()
    ctx.moveTo(root, base)
    ctx.quadraticCurveTo(
      root + (tipX - root) * 0.2,
      base - height * 0.75,
      tipX,
      tipY + height * 0.15 * Math.abs(spread),
    )
    ctx.stroke()
  }
  if (s.flowers)
    for (let i = 0; i < 9; i++) {
      const x = cx + (rnd() - 0.5) * SIDE * 0.62,
        top = y0 + SIDE * (0.04 + rnd() * 0.16)
      ctx.strokeStyle = s.leaves[1]
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(cx + (x - cx) * 0.3, base)
      ctx.lineTo(x, top + 10)
      ctx.stroke()
      ctx.fillStyle = pick(s.flowers, rnd())
      for (let p = 0; p < 6; p++)
        leaf(
          ctx,
          x + Math.cos(p * 1.05) * 7,
          top + 10 + Math.sin(p * 1.05) * 5,
          10,
          4.5,
          p * 1.05,
          ctx.fillStyle as string,
        )
    }
}

// Canna: a dense fan of broad paddle leaves with short flower spikes just clearing the foliage.
function broad(ctx: Ctx, x0: number, y0: number, s: FloraSpecies, rnd: () => number) {
  const cx = x0 + SIDE / 2,
    base = y0 + SIDE - 1
  if (s.flowers)
    for (let i = 0; i < 3; i++) {
      const x = cx + (i - 1) * SIDE * 0.13 + (rnd() - 0.5) * 12,
        top = y0 + SIDE * (0.07 + rnd() * 0.07)
      ctx.strokeStyle = s.leaves[1]
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(x, base - SIDE * 0.35)
      ctx.lineTo(x, top + 18)
      ctx.stroke()
      for (let p = 0; p < 9; p++) {
        const fx = x + (rnd() - 0.5) * 22,
          fy = top + 4 + rnd() * 26
        leaf(ctx, fx, fy, 8 + rnd() * 5, 4.5 + rnd() * 2.5, (rnd() - 0.5) * 2.4, pick(s.flowers, rnd()))
      }
    }
  for (let i = 0; i < 15; i++) {
    const t = ((i * 7) % 15) / 14,
      lean = (t - 0.5) * 1.25 + (rnd() - 0.5) * 0.2
    const len = SIDE * (0.3 + (0.5 - Math.abs(t - 0.5)) * 0.32 + rnd() * 0.06)
    const footX = cx + lean * SIDE * 0.08,
      footY = base - SIDE * (0.02 + rnd() * 0.08)
    const angle = -Math.PI / 2 + lean * 0.85
    const mx = footX + Math.cos(angle) * len * 0.9,
      my = footY + Math.sin(angle) * len * 0.9
    const colour = pick(s.leaves, 0.25 + rnd() * 0.75)
    leaf(ctx, mx, my, len * 0.62, len * 0.2, angle, colour)
    ctx.strokeStyle = s.leaves[0]
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(footX, footY)
    ctx.lineTo(mx + Math.cos(angle) * len * 0.5, my + Math.sin(angle) * len * 0.5)
    ctx.stroke()
  }
}

function topView(ctx: Ctx, x0: number, s: FloraSpecies, rnd: () => number) {
  const cx = x0 + TOP / 2,
    cy = TOP_ROW + TOP / 2
  const radial = s.form === 'blades' || s.form === 'broad'
  for (let i = 0; i < (radial ? 70 : 1500); i++) {
    if (radial) {
      const a = rnd() * Math.PI * 2,
        len = TOP * (0.22 + rnd() * 0.24)
      leaf(
        ctx,
        cx + Math.cos(a) * len * 0.55,
        cy + Math.sin(a) * len * 0.55,
        len * 0.5,
        s.form === 'broad' ? 7 : 2.4,
        a,
        pick(s.leaves, rnd()),
      )
      continue
    }
    const a = rnd() * Math.PI * 2,
      r = Math.sqrt(rnd()) * TOP * (i > 1300 ? 0.5 : 0.46)
    leaf(
      ctx,
      cx + Math.cos(a) * r,
      cy + Math.sin(a) * r,
      3 + rnd() * 3,
      1.6 + rnd() * 1.4,
      rnd() * Math.PI,
      pick(s.leaves, 1 - (r / (TOP * 0.5)) * 0.7 + (rnd() - 0.5) * 0.4),
    )
  }
  if (s.flowers)
    for (let i = 0; i < (s.form === 'mound' ? 160 : 14); i++) {
      const a = rnd() * Math.PI * 2,
        r = Math.sqrt(rnd()) * TOP * 0.4
      leaf(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3.5, 3, 0, pick(s.flowers, rnd()))
    }
}

export function floraAtlas(): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS_W
  canvas.height = ATLAS_H
  const ctx = canvas.getContext('2d')
  // No 2D context (never in a browser that renders WebGL): the plants stay untextured rather than failing the frame.
  if (ctx)
    FLORA_SPECIES.forEach((s, i) => {
      const rnd = seeded(0x1228 + i * 977)
      const x0 = (i % 4) * SIDE,
        y0 = Math.floor(i / 4) * SIDE
      if (s.form === 'clipped') dome(ctx, x0, y0, s, rnd, false)
      else if (s.form === 'mound') dome(ctx, x0, y0, s, rnd, true)
      else if (s.form === 'blades') blades(ctx, x0, y0, s, rnd)
      else broad(ctx, x0, y0, s, rnd)
      topView(ctx, i * TOP, s, rnd)
    })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  return texture
}
