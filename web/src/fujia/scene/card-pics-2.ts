/**
 * 后加的卡面插画（同 card-pics.ts 的剪纸层叠风，400×300，地面线约 y = 255）：
 * 棋摊指点、半价帖、风水罗盘。
 */
import {
  C,
  type G,
  type Pic,
  TAU,
  box,
  circ,
  die,
  doll,
  elephantHill,
  ell,
  glyph,
  house,
  lay,
  path,
  range,
  sparkle,
  waves,
} from './pic-kit'

/** 纸剪手：袖口 + 握拳 + 食指，朝 rot 方向指 */
function hand(g: G, x: number, y: number, s: number, rot: number): void {
  g.save()
  g.translate(x, y)
  g.rotate(rot)
  g.scale(s, s)
  lay(g, box(-13, -64, 26, 30), C.red, 0.8)
  lay(
    g,
    path(p => p.roundRect(-17, -38, 34, 32, 11)),
    C.skin,
    0.9,
  )
  lay(
    g,
    path(p => p.roundRect(-5, -12, 11, 40, 5)),
    C.skin,
    0.9,
  )
  g.restore()
}

/** 一枚掰成两半的铜钱 */
function halfCoin(g: G, x: number, y: number, r: number): void {
  const half = (dx: number, dy: number, a0: number, rot: number) => {
    g.save()
    g.translate(x + dx, y + dy)
    g.rotate(rot)
    lay(
      g,
      path(p => {
        p.arc(0, 0, r, a0, a0 + Math.PI)
        p.closePath()
        p.rect(-r * 0.28, -r * 0.28, r * 0.56, r * 0.56)
      }),
      C.gold,
      0.8,
      'evenodd',
    )
    g.restore()
  }
  half(-6, 2, Math.PI / 2, -0.18)
  half(6, -2, -Math.PI / 2, 0.18)
}

export const PICS_2: Record<string, Pic> = {
  // ── 机会：棋摊指点 ──
  'chess-tip'(g) {
    lay(g, box(0, 248, 400, 60), '#b7ad98', 0.3)
    // 老榕树
    lay(
      g,
      path(p => {
        p.moveTo(52, 252)
        p.bezierCurveTo(60, 200, 50, 150, 66, 110)
        p.lineTo(88, 112)
        p.bezierCurveTo(80, 160, 92, 210, 98, 252)
        p.closePath()
      }),
      C.wood2,
      1,
    )
    lay(g, ell(70, 92, 78, 46), C.jade2, 1.2)
    lay(g, ell(120, 70, 66, 38), C.jade, 1.2)
    lay(g, ell(40, 64, 50, 30), C.jade, 1)
    // 石桌、棋盘、棋子
    lay(g, box(186, 206, 28, 46), C.grey, 0.8)
    lay(g, ell(200, 204, 78, 20), C.stone, 1.2)
    lay(g, ell(200, 200, 62, 14), '#e3c58a', 0.4)
    g.save()
    g.strokeStyle = 'rgba(94,58,34,.55)'
    g.lineWidth = 1
    for (let i = -3; i <= 3; i++) {
      g.beginPath()
      g.moveTo(200 + i * 15, 189)
      g.lineTo(200 + i * 19, 211)
      g.stroke()
    }
    g.restore()
    for (const [x, y, red, ch] of [
      [168, 198, true, '车'],
      [222, 202, false, '马'],
      [244, 196, true, '炮'],
    ] as const) {
      lay(g, ell(x, y, 10, 5), C.white, 0.6)
      glyph(g, ch, x, y - 1, 9, red ? C.red : C.ink)
    }
    // 老伯坐在树下，指着骰子
    lay(g, box(108, 228, 30, 24), C.stone, 0.6)
    doll(g, 122, 236, 1.05, C.blue, 'open', true)
    // 骰子被定住，一根手指按着
    die(g, 214, 118, 34, 6, 0.08)
    hand(g, 262, 62, 0.95, -0.55)
    sparkle(g, 168, 100, 8, C.gold2)
    sparkle(g, 260, 152, 6, C.gold2)
    sparkle(g, 300, 96, 5)
  },
  // ── 机会：半价帖 ──
  'half-coupon'(g) {
    elephantHill(g, 322, 252, 0.62, '#6f8f7f')
    lay(g, waves(244, 6, 8), C.water, 0.4)
    lay(g, waves(262, 5, 10), C.water2, 0.4)
    // 大红洒金帖，左上角折了一个角
    g.save()
    g.translate(168, 142)
    g.rotate(-0.1)
    lay(
      g,
      path(p => {
        p.moveTo(-42, -100)
        p.lineTo(62, -100)
        p.lineTo(62, 100)
        p.lineTo(-62, 100)
        p.lineTo(-62, -80)
        p.closePath()
      }),
      C.red,
      1.6,
    )
    lay(
      g,
      path(p => {
        p.moveTo(-62, -80)
        p.lineTo(-42, -100)
        p.lineTo(-42, -80)
        p.closePath()
      }),
      C.deep,
      0.5,
    )
    g.strokeStyle = C.gold
    g.lineWidth = 2.5
    g.strokeRect(-52, -88, 104, 178)
    // 中间一道撕线
    g.setLineDash([5, 5])
    g.strokeStyle = 'rgba(240,207,126,.8)'
    g.lineWidth = 1.5
    g.beginPath()
    g.moveTo(-52, 2)
    g.lineTo(52, 2)
    g.stroke()
    g.setLineDash([])
    g.fillStyle = 'rgba(240,207,126,.6)'
    for (let i = 0; i < 26; i++) g.fillRect(((i * 37) % 96) - 48, ((i * 53) % 170) - 84, 2.5, 2.5)
    g.restore()
    glyph(g, '半', 162, 98, 54, C.gold2, -0.1)
    glyph(g, '价', 172, 186, 54, C.gold2, -0.1)
    // 过路钱掰一半
    halfCoin(g, 292, 196, 30)
    sparkle(g, 252, 64, 8, C.gold2)
    sparkle(g, 330, 140, 6)
  },
  // ── 奇遇：风水罗盘 ──
  compass(g) {
    lay(
      g,
      range(236, [
        [60, 120, 150],
        [200, 90, 90],
        [344, 120, 120],
      ]),
      '#5f7f72',
      0.8,
    )
    lay(g, box(0, 232, 400, 80), '#8e9a7c', 0.3)
    // 远处一栋楼，顶上一层被掀起来
    house(g, 318, 176, 60, 46, '#e3d6bd', '#4f575b')
    g.save()
    g.translate(326, 104)
    g.rotate(0.38)
    lay(
      g,
      path(p => {
        p.moveTo(-40, 12)
        p.quadraticCurveTo(-30, 6, -22, -12)
        p.lineTo(22, -12)
        p.quadraticCurveTo(30, 6, 40, 12)
        p.closePath()
      }),
      '#4f575b',
      1.2,
    )
    g.restore()
    g.save()
    g.strokeStyle = 'rgba(255,255,255,.85)'
    g.lineWidth = 2.5
    g.lineCap = 'round'
    for (let i = 0; i < 3; i++) {
      g.beginPath()
      g.arc(318, 130, 34 + i * 9, Math.PI * (1.15 + i * 0.05), Math.PI * (1.55 + i * 0.05))
      g.stroke()
    }
    g.restore()
    // 罗盘：木框、黄铜盘面、刻圈、天池、指针朝那栋楼
    lay(g, ell(176, 230, 124, 50), C.wood2, 1.4)
    lay(g, ell(176, 224, 116, 45), C.wood, 0.6)
    lay(g, ell(176, 222, 96, 37), '#e3c58a', 0.4)
    g.save()
    g.strokeStyle = 'rgba(94,58,34,.6)'
    g.lineWidth = 1.4
    for (const k of [0.78, 0.56]) {
      g.beginPath()
      g.ellipse(176, 222, 96 * k, 37 * k, 0, 0, TAU)
      g.stroke()
    }
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU
      g.beginPath()
      g.moveTo(176 + Math.cos(a) * 75, 222 + Math.sin(a) * 29)
      g.lineTo(176 + Math.cos(a) * 94, 222 + Math.sin(a) * 36)
      g.stroke()
    }
    g.restore()
    lay(g, ell(176, 222, 24, 9), C.white, 0.3)
    g.save()
    g.translate(176, 221)
    g.rotate(-0.42)
    lay(
      g,
      path(p => {
        p.moveTo(0, -3)
        p.lineTo(46, 0)
        p.lineTo(0, 3)
        p.closePath()
      }),
      C.red,
      0.5,
    )
    lay(
      g,
      path(p => {
        p.moveTo(0, -3)
        p.lineTo(-30, 0)
        p.lineTo(0, 3)
        p.closePath()
      }),
      C.ink,
      0.5,
    )
    g.restore()
    lay(g, circ(176, 221, 3), C.gold, 0.3)
    sparkle(g, 288, 96, 9, C.gold2)
    sparkle(g, 352, 160, 6, C.gold2)
  },
}
