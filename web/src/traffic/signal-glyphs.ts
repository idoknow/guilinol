// IDOK-1160 — the faces of arrow lights, pedestrian lights and countdown displays.
//
// Every glyph in town is one quad of one instanced mesh, cut out of a 4 × 4 atlas drawn once on a canvas:
// digits 0–9 (seven-segment LED), left / straight / right arrows, the standing red figure and two frames
// of the walking green figure. The instance colour is the lens colour (lit or off), so a lit arrow glows
// on a black face and an unlit one stays faintly visible, like the real lamps.
import * as THREE from 'three'

export const GLYPH = {
  left: 10,
  straight: 11,
  right: 12,
  stand: 13,
  walkA: 14,
  walkB: 15,
} as const

const CELL = 128
const CELLS = 4

/** Seven segments a–g per digit (a top, then clockwise, g middle). */
const SEGMENTS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg']

function drawDigit(g: CanvasRenderingContext2D, digit: number) {
  // Cell is square; the quad drawn on the board is about 0.62 wide per height, so draw a square digit.
  const pad = 14,
    w = CELL - pad * 2,
    h = CELL - pad * 2,
    t = 17
  const x0 = pad,
    y0 = pad,
    mid = y0 + h / 2
  const bar = (x: number, y: number, bw: number, bh: number) => g.fillRect(x, y, bw, bh)
  const on = SEGMENTS[digit]
  g.fillStyle = '#fff'
  if (on.includes('a')) bar(x0 + t * 0.6, y0, w - t * 1.2, t)
  if (on.includes('b')) bar(x0 + w - t, y0 + t * 0.4, t, h / 2 - t * 0.5)
  if (on.includes('c')) bar(x0 + w - t, mid + t * 0.1, t, h / 2 - t * 0.5)
  if (on.includes('d')) bar(x0 + t * 0.6, y0 + h - t, w - t * 1.2, t)
  if (on.includes('e')) bar(x0, mid + t * 0.1, t, h / 2 - t * 0.5)
  if (on.includes('f')) bar(x0, y0 + t * 0.4, t, h / 2 - t * 0.5)
  if (on.includes('g')) bar(x0 + t * 0.6, mid - t / 2, w - t * 1.2, t)
}

/** Round lens face: near-black disc; the glyph is drawn white on top. */
function lensDisc(g: CanvasRenderingContext2D) {
  g.fillStyle = '#0e0f10'
  g.beginPath()
  g.arc(CELL / 2, CELL / 2, CELL / 2 - 3, 0, Math.PI * 2)
  g.fill()
}

/** Pedestrian lens face: rounded square, as on the real two-lamp pedestrian heads. */
function lensSquare(g: CanvasRenderingContext2D) {
  g.fillStyle = '#0e0f10'
  const r = 16,
    a = 4,
    b = CELL - 4
  g.beginPath()
  g.moveTo(a + r, a)
  g.lineTo(b - r, a)
  g.quadraticCurveTo(b, a, b, a + r)
  g.lineTo(b, b - r)
  g.quadraticCurveTo(b, b, b - r, b)
  g.lineTo(a + r, b)
  g.quadraticCurveTo(a, b, a, b - r)
  g.lineTo(a, a + r)
  g.quadraticCurveTo(a, a, a + r, a)
  g.fill()
}

/** Arrow pointing up (straight); rotated for left and right. Blocky, as LED arrows are. */
function drawArrow(g: CanvasRenderingContext2D, angle: number) {
  g.save()
  g.translate(CELL / 2, CELL / 2)
  g.rotate(angle)
  g.fillStyle = '#fff'
  g.beginPath()
  g.moveTo(0, -44)
  g.lineTo(34, -6)
  g.lineTo(13, -6)
  g.lineTo(13, 44)
  g.lineTo(-13, 44)
  g.lineTo(-13, -6)
  g.lineTo(-34, -6)
  g.closePath()
  g.fill()
  g.restore()
}

/** Low-poly pedestrian figure: head disc and straight-limbed body built from thick strokes. */
function drawFigure(g: CanvasRenderingContext2D, pose: 'stand' | 'walkA' | 'walkB') {
  g.save()
  g.translate(CELL / 2, CELL / 2)
  g.scale(1.22, 1.22)
  g.fillStyle = '#fff'
  g.strokeStyle = '#fff'
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.beginPath()
  g.arc(pose === 'stand' ? 0 : 4, -38, 10, 0, Math.PI * 2)
  g.fill()
  const limb = (points: [number, number][], width: number) => {
    g.lineWidth = width
    g.beginPath()
    g.moveTo(...points[0])
    for (const point of points.slice(1)) g.lineTo(...point)
    g.stroke()
  }
  if (pose === 'stand') {
    // Torso, arms hanging, legs together: "wait".
    limb(
      [
        [0, -24],
        [0, 10],
      ],
      18,
    )
    limb(
      [
        [-11, -20],
        [-14, 12],
      ],
      7,
    )
    limb(
      [
        [11, -20],
        [14, 12],
      ],
      7,
    )
    limb(
      [
        [-5, 10],
        [-6, 44],
      ],
      9,
    )
    limb(
      [
        [5, 10],
        [6, 44],
      ],
      9,
    )
  } else {
    const wide = pose === 'walkA'
    limb(
      [
        [3, -24],
        [-1, 8],
      ],
      15,
    )
    limb([[0, -20], wide ? [-15, -2] : [-8, -4], wide ? [-20, 10] : [-12, 8]], 7)
    limb([[5, -20], wide ? [18, -6] : [12, -6], wide ? [24, 4] : [16, 6]], 7)
    limb([[-1, 8], wide ? [-14, 26] : [-6, 26], wide ? [-24, 44] : [-12, 44]], 9)
    limb([[-1, 8], wide ? [14, 24] : [8, 26], wide ? [20, 44] : [12, 44]], 9)
  }
  g.restore()
}

function buildAtlas() {
  // Node tests build the meshes without a DOM: no atlas, the quads keep their colours.
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = CELL * CELLS
  const g = canvas.getContext('2d')
  if (!g) return null
  const cell = (index: number, draw: (g: CanvasRenderingContext2D) => void) => {
    g.save()
    g.translate((index % CELLS) * CELL, Math.floor(index / CELLS) * CELL)
    draw(g)
    g.restore()
  }
  for (let digit = 0; digit < 10; digit++) cell(digit, g => drawDigit(g, digit))
  cell(GLYPH.left, g => {
    lensDisc(g)
    drawArrow(g, -Math.PI / 2)
  })
  cell(GLYPH.straight, g => {
    lensDisc(g)
    drawArrow(g, 0)
  })
  cell(GLYPH.right, g => {
    lensDisc(g)
    drawArrow(g, Math.PI / 2)
  })
  cell(GLYPH.stand, g => {
    lensSquare(g)
    drawFigure(g, 'stand')
  })
  cell(GLYPH.walkA, g => {
    lensSquare(g)
    drawFigure(g, 'walkA')
  })
  cell(GLYPH.walkB, g => {
    lensSquare(g)
    drawFigure(g, 'walkB')
  })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/**
 * Unlit cut-out material for the glyph quads. Per instance: `aCell` picks the atlas cell, the instance
 * colour tints the white of the glyph (the black lens face stays black).
 */
export function glyphMaterial() {
  const material = new THREE.MeshBasicMaterial({map: buildAtlas(), alphaTest: 0.5, side: THREE.FrontSide})
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCell;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
  vMapUv = (uv + vec2(mod(aCell, ${CELLS}.0), ${CELLS - 1}.0 - floor(aCell / ${CELLS}.0))) / ${CELLS}.0;`,
      )
  }
  material.customProgramCacheKey = () => 'signal-glyphs-v1'
  return material
}
