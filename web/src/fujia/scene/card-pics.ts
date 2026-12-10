/**
 * 卡面插画：剪纸层叠风。每幅画在 400×300 的框里，地面线约 y = 255。
 * 卡面窗里先铺 drawBackdrop 的天色远山，再画 drawPic；3D 纸雕立牌只画 drawPic（透明底）。
 * 纸层 = 实色块 + 往右下的软投影；不描边、不渐变发光，颜色只用 pic-kit.ts 的那一盘。
 * 后加的卡面放在 card-pics-2.ts。
 */
import type {CardDeck} from '../cards'
import {PICS_2} from './card-pics-2'
import {
  box,
  C,
  circ,
  cloud,
  coin,
  die,
  doll,
  elephantHill,
  ell,
  glyph,
  house,
  lantern,
  lay,
  osmanthus,
  path,
  peak,
  PIC_H,
  PIC_W,
  raft,
  range,
  sparkle,
  steam,
  TAU,
  waves,
  type G,
  type Pic,
} from './pic-kit'
import {rng} from './util'

export {PIC_H, PIC_W} from './pic-kit'

const PICS: Record<string, Pic> = {
  // ── 机会 ──
  noodle(g) {
    lay(
      g,
      range(250, [
        [60, 110, 120],
        [340, 120, 100],
      ]),
      C.jade3,
      0.6,
    )
    for (const x of [170, 200, 232]) steam(g, x, 150, 60)
    // 碗：青花边的大白碗
    lay(
      g,
      path(p => {
        p.moveTo(110, 160)
        p.bezierCurveTo(118, 238, 282, 238, 290, 160)
        p.closePath()
      }),
      C.white,
      1.4,
    )
    lay(g, box(140, 226, 120, 12), C.white, 0.8)
    g.fillStyle = C.blue
    g.fillRect(118, 168, 164, 6)
    lay(g, ell(200, 160, 90, 16), '#f4ead2', 0.4)
    g.save()
    g.strokeStyle = '#fffaf0'
    g.lineWidth = 2.4
    for (let i = 0; i < 9; i++) {
      g.beginPath()
      g.moveTo(130 + i * 16, 160)
      g.bezierCurveTo(140 + i * 16, 150, 150 + i * 16, 170, 160 + i * 16, 158)
      g.stroke()
    }
    g.restore()
    for (const [x, y, c] of [
      [160, 156, C.red],
      [205, 162, '#5b8f3a'],
      [238, 154, C.wood],
      [182, 166, '#5b8f3a'],
    ] as const)
      lay(g, ell(x, y, 6, 3.4), c, 0.4)
    // 筷子
    lay(
      g,
      path(p => {
        p.moveTo(250, 150)
        p.lineTo(330, 80)
        p.lineTo(334, 84)
        p.lineTo(256, 154)
      }),
      C.wood,
      0.8,
    )
    lay(
      g,
      path(p => {
        p.moveTo(258, 156)
        p.lineTo(342, 92)
        p.lineTo(345, 97)
        p.lineTo(262, 160)
      }),
      C.wood,
      0.8,
    )
    coin(g, 312, 52, 18)
    coin(g, 350, 96, 13, 0.6)
    sparkle(g, 290, 40, 7)
  },
  'raft-fare'(g) {
    lay(
      g,
      range(230, [
        [80, 90, 150],
        [170, 80, 110],
        [330, 110, 140],
      ]),
      C.jade,
      0.8,
    )
    lay(g, waves(222, 6, 9), C.water, 0.6)
    raft(g, 190, 240, 170)
    doll(g, 210, 234, 1.05, C.blue, 'pole', true)
    g.save()
    g.strokeStyle = C.wood2
    g.lineWidth = 3
    g.beginPath()
    g.moveTo(170, 252)
    g.lineTo(248, 120)
    g.stroke()
    g.restore()
    // 价牌和上扬的箭头
    lay(g, box(262, 86, 66, 46), C.red, 1.2)
    g.save()
    g.strokeStyle = C.gold2
    g.lineWidth = 5
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.beginPath()
    g.moveTo(278, 120)
    g.lineTo(295, 104)
    g.lineTo(305, 112)
    g.lineTo(318, 96)
    g.moveTo(306, 96)
    g.lineTo(318, 96)
    g.lineTo(318, 108)
    g.stroke()
    g.restore()
    lay(g, waves(262, 5, 7), C.water2, 0.5)
  },
  'moon-photo'(g) {
    lay(g, waves(238, 4, 8), C.water, 0.4)
    lay(g, circ(262, 212, 22), '#fff6dc', 0.4)
    elephantHill(g, 210, 240, 1, C.jade2)
    // 水里的月影
    lay(g, ell(262, 262, 22, 8), 'rgba(255,246,220,.8)', 0.2)
    g.save()
    g.strokeStyle = C.white
    g.lineWidth = 4
    for (const [x, y, sx, sy] of [
      [62, 52, 1, 1],
      [338, 52, -1, 1],
      [62, 276, 1, -1],
      [338, 276, -1, -1],
    ]) {
      g.beginPath()
      g.moveTo(x, y + sy * 26)
      g.lineTo(x, y)
      g.lineTo(x + sx * 26, y)
      g.stroke()
    }
    g.restore()
    for (const [x, y, s] of [
      [112, 70, 9],
      [300, 104, 6],
      [86, 150, 5],
    ])
      sparkle(g, x, y, s)
  },
  'osmanthus-cake'(g, r) {
    const steamer = (x: number, y: number, w: number) => {
      lay(g, box(x - w / 2, y - 26, w, 26), '#c8a368', 1.1)
      g.fillStyle = 'rgba(94,58,34,.35)'
      for (let i = 0; i < 9; i++) g.fillRect(x - w / 2 + 6 + i * (w / 9), y - 24, 1.5, 22)
      lay(g, ell(x, y - 26, w / 2, 9), '#d9b97c', 0.4)
    }
    steamer(200, 262, 200)
    steamer(200, 236, 190)
    steamer(200, 210, 180)
    lay(g, ell(200, 184, 88, 13), '#f6efe0', 0.3)
    for (let i = 0; i < 7; i++) {
      const x = 140 + i * 20
      lay(
        g,
        path(p => {
          p.moveTo(x, 172)
          p.lineTo(x + 9, 180)
          p.lineTo(x, 188)
          p.lineTo(x - 9, 180)
        }),
        '#fbf3dd',
        0.6,
      )
      osmanthus(g, x, 180, 0.7)
    }
    steam(g, 170, 160, 50)
    steam(g, 230, 160, 60)
    for (let i = 0; i < 12; i++) osmanthus(g, 40 + r() * 320, 30 + r() * 110, 1 + r() * 0.8)
    glyph(g, '空', 330, 130, 44, C.red, 0.15)
  },
  'lost-cave'(g, r) {
    lay(g, box(0, 0, PIC_W, PIC_H), '#3a3530', 0)
    const glow = (x: number, y: number, rad: number, col: string) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, rad)
      gr.addColorStop(0, col)
      gr.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = gr
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
    glow(120, 150, 120, 'rgba(214,92,160,.75)')
    glow(290, 120, 130, 'rgba(80,190,200,.7)')
    glow(210, 230, 110, 'rgba(240,190,80,.7)')
    for (let i = 0; i < 9; i++) {
      const x = 20 + i * 45 + r() * 10,
        h = 40 + r() * 60
      lay(
        g,
        path(p => {
          p.moveTo(x - 14, -5)
          p.lineTo(x, h)
          p.lineTo(x + 14, -5)
        }),
        '#5b524a',
        0.8,
      )
    }
    for (let i = 0; i < 6; i++) {
      const x = 30 + i * 70 + r() * 10,
        h = 30 + r() * 40
      lay(
        g,
        path(p => {
          p.moveTo(x - 16, 300)
          p.lineTo(x, 300 - h)
          p.lineTo(x + 16, 300)
        }),
        '#6a6158',
        0.8,
      )
    }
    doll(g, 205, 262, 1.05, C.red, 'open')
    glyph(g, '?', 250, 160, 42, C.white, 0.2)
    glyph(g, '?', 168, 150, 30, C.white, -0.25)
  },
  'ebike-ticket'(g) {
    lay(g, box(0, 238, PIC_W, 70), '#a69d89', 0.4)
    // 红绿灯：红灯亮
    lay(g, box(306, 70, 8, 170), C.ink, 0.8)
    lay(g, box(290, 56, 40, 96), '#2d3436', 1.2)
    lay(g, circ(310, 76, 12), '#ff5a3c', 0.3)
    lay(g, circ(310, 104, 10), '#5b5f55', 0.2)
    lay(g, circ(310, 130, 10), '#4a554f', 0.2)
    // 电驴：两轮 + 车身，后座多一个人
    for (const x of [96, 196]) {
      lay(g, circ(x, 232, 22), C.ink, 1)
      lay(g, circ(x, 232, 9), C.grey, 0.3)
    }
    lay(
      g,
      path(p => {
        p.moveTo(90, 214)
        p.lineTo(206, 214)
        p.lineTo(214, 190)
        p.lineTo(180, 186)
        p.lineTo(110, 196)
      }),
      C.blue,
      1,
    )
    doll(g, 150, 206, 0.95, C.red, 'pole')
    doll(g, 118, 206, 0.85, '#d9a441', 'down')
    // 飞来的罚单
    g.save()
    g.translate(232, 96)
    g.rotate(-0.25)
    lay(g, box(-26, -34, 52, 68), C.white, 1.4)
    g.fillStyle = C.red
    g.fillRect(-18, -24, 36, 8)
    g.fillStyle = 'rgba(42,32,25,.55)'
    for (let i = 0; i < 4; i++) g.fillRect(-18, -8 + i * 10, 36 - (i % 2) * 10, 3)
    g.restore()
  },
  taro(g) {
    // 圩场雨棚
    for (let i = 0; i < 8; i++) lay(g, box(i * 50, 20, 50, 40), i % 2 ? C.white : C.red, i % 2 ? 0.5 : 0.8)
    lay(
      g,
      path(p => {
        p.moveTo(0, 60)
        for (let i = 0; i < 8; i++) p.quadraticCurveTo(i * 50 + 25, 80, i * 50 + 50, 60)
        p.lineTo(400, 56)
        p.lineTo(0, 56)
      }),
      C.red,
      0.6,
    )
    // 竹筐
    lay(
      g,
      path(p => {
        p.moveTo(110, 170)
        p.lineTo(290, 170)
        p.lineTo(270, 262)
        p.lineTo(130, 262)
        p.closePath()
      }),
      '#c8a368',
      1.2,
    )
    g.fillStyle = 'rgba(94,58,34,.4)'
    for (let i = 0; i < 6; i++) g.fillRect(118 + i * 3, 182 + i * 14, 164 - i * 6, 2)
    for (const [x, y, a] of [
      [150, 160, -0.4],
      [192, 150, 0.2],
      [236, 160, 0.5],
      [172, 172, 0.1],
      [214, 172, -0.3],
      [258, 172, 0.3],
    ] as const) {
      lay(g, ell(x, y, 22, 16, a), '#8a6a52', 1)
      g.save()
      g.strokeStyle = 'rgba(140,90,150,.6)'
      g.lineWidth = 1.6
      g.beginPath()
      g.ellipse(x, y, 14, 9, a, 0, TAU)
      g.stroke()
      g.restore()
    }
    coin(g, 316, 130, 16)
    coin(g, 340, 170, 12, 0.5)
    sparkle(g, 300, 108, 6)
  },
  'old-street'(g) {
    lay(g, box(0, 246, PIC_W, 60), '#b7ad98', 0.3)
    house(g, 200, 250, 170, 120, '#e3d6bd', '#4f575b')
    for (let i = 0; i < 3; i++) lay(g, box(130 + i * 60, 180, 22, 70), '#d4c3a3', 0.6)
    // 竹脚手架
    g.save()
    g.strokeStyle = '#a8863f'
    g.lineWidth = 3.5
    g.lineCap = 'round'
    for (const x of [100, 300]) {
      g.beginPath()
      g.moveTo(x, 252)
      g.lineTo(x, 90)
      g.stroke()
    }
    for (const y of [130, 190]) {
      g.beginPath()
      g.moveTo(92, y)
      g.lineTo(308, y)
      g.stroke()
    }
    g.beginPath()
    g.moveTo(100, 250)
    g.lineTo(300, 130)
    g.stroke()
    g.restore()
    // 锤子
    g.save()
    g.translate(318, 84)
    g.rotate(0.6)
    lay(g, box(-3, 0, 6, 46), C.wood, 0.8)
    lay(g, box(-16, -8, 32, 14), C.grey, 0.9)
    g.restore()
    for (const [x, y, s] of [
      [130, 120, 1],
      [270, 100, 0.8],
    ])
      lay(g, cloud(x, y, s * 0.5), 'rgba(240,232,214,.9)', 0.4)
  },
  'good-rain'(g) {
    lay(
      g,
      range(232, [
        [60, 100, 110],
        [350, 90, 130],
      ]),
      C.jade3,
      0.5,
    )
    lay(g, waves(228, 5, 8), C.water, 0.5)
    lay(g, cloud(150, 70, 1.4), '#e9eef0', 1.2)
    g.save()
    g.strokeStyle = 'rgba(70,110,150,.75)'
    g.lineWidth = 2.2
    g.lineCap = 'round'
    for (let i = 0; i < 16; i++) {
      const x = 110 + i * 9,
        y = 104 + (i % 3) * 14
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(x - 5, y + 18)
      g.stroke()
    }
    g.restore()
    doll(g, 190, 236, 1, C.blue)
    // 油纸伞
    lay(
      g,
      path(p => {
        p.moveTo(150, 172)
        p.quadraticCurveTo(190, 120, 230, 172)
        p.quadraticCurveTo(220, 166, 210, 172)
        p.quadraticCurveTo(200, 166, 190, 172)
        p.quadraticCurveTo(180, 166, 170, 172)
        p.quadraticCurveTo(160, 166, 150, 172)
      }),
      C.red,
      1.1,
    )
    lay(g, box(189, 150, 2.5, 30), C.wood2, 0.3)
    for (let i = 0; i < 3; i++) {
      g.save()
      g.translate(272 + i * 32, 214)
      g.fillStyle = C.white
      g.beginPath()
      g.moveTo(-8, -9)
      g.lineTo(8, 0)
      g.lineTo(-8, 9)
      g.closePath()
      g.fill()
      g.restore()
    }
  },
  home(g) {
    lay(g, box(0, 246, PIC_W, 60), '#b7ad98', 0.3)
    house(g, 80, 248, 120, 96, '#e3d6bd', '#4f575b')
    house(g, 330, 248, 120, 110, '#d8c9a8', '#4f575b')
    // 路牌：十字街
    lay(g, box(197, 108, 7, 142), C.wood2, 0.8)
    g.save()
    g.translate(200, 118)
    g.rotate(-0.12)
    lay(g, box(-58, -16, 116, 32), C.blue, 1.1)
    g.restore()
    glyph(g, '十字街', 200, 112, 24, C.white, -0.12)
    // 一阵风卷着人往回飞
    g.save()
    g.strokeStyle = 'rgba(255,255,255,.9)'
    g.lineWidth = 3
    g.lineCap = 'round'
    for (let i = 0; i < 3; i++) {
      g.beginPath()
      g.arc(286, 170, 22 + i * 12, Math.PI * (0.9 + i * 0.1), Math.PI * (2.2 + i * 0.1))
      g.stroke()
    }
    g.restore()
    g.save()
    g.translate(286, 196)
    g.rotate(0.5)
    doll(g, 0, 0, 0.8, C.red, 'up')
    g.restore()
  },
  talisman(g) {
    lay(
      g,
      range(260, [
        [70, 130, 160],
        [330, 140, 170],
      ]),
      '#4a443d',
      0.8,
    )
    lay(
      g,
      path(p => p.ellipse(200, 262, 70, 90, 0, Math.PI, 0)),
      '#1f1b18',
      0.3,
    )
    const gr = g.createRadialGradient(200, 150, 10, 200, 150, 120)
    gr.addColorStop(0, 'rgba(255,220,130,.7)')
    gr.addColorStop(1, 'rgba(255,220,130,0)')
    g.fillStyle = gr
    g.fillRect(80, 30, 240, 240)
    g.save()
    g.translate(200, 148)
    g.rotate(-0.08)
    lay(g, box(-34, -104, 68, 208), '#f2cf5c', 1.6)
    g.fillStyle = C.red
    g.fillRect(-26, -96, 52, 4)
    g.fillRect(-26, 92, 52, 4)
    g.restore()
    glyph(g, '出', 196, 100, 46, C.red, -0.08)
    glyph(g, '洞', 204, 158, 46, C.red, -0.08)
    sparkle(g, 128, 70, 8)
    sparkle(g, 280, 210, 6)
  },
  'gold-pass'(g) {
    g.save()
    g.strokeStyle = 'rgba(255,230,160,.6)'
    g.lineWidth = 6
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU
      g.beginPath()
      g.moveTo(200 + Math.cos(a) * 80, 140 + Math.sin(a) * 80)
      g.lineTo(200 + Math.cos(a) * 150, 140 + Math.sin(a) * 150)
      g.stroke()
    }
    g.restore()
    // 如意头金牌
    lay(
      g,
      path(p => {
        p.moveTo(140, 90)
        p.bezierCurveTo(140, 50, 180, 58, 200, 40)
        p.bezierCurveTo(220, 58, 260, 50, 260, 90)
        p.lineTo(260, 220)
        p.quadraticCurveTo(260, 236, 244, 236)
        p.lineTo(156, 236)
        p.quadraticCurveTo(140, 236, 140, 220)
        p.closePath()
      }),
      C.gold,
      1.6,
    )
    lay(g, box(156, 90, 88, 132), '#c48a2e', 0.3)
    glyph(g, '免', 200, 126, 50, C.gold2)
    glyph(g, '单', 200, 186, 50, C.gold2)
    lay(g, box(196, 236, 8, 26), C.red, 0.5)
    lay(
      g,
      path(p => {
        p.moveTo(186, 258)
        p.lineTo(214, 258)
        p.lineTo(220, 290)
        p.lineTo(180, 290)
      }),
      C.red,
      0.8,
    )
  },
  // ── 奇遇 ──
  'song-duel'(g) {
    lay(
      g,
      range(228, [
        [200, 120, 140],
        [40, 90, 100],
        [370, 100, 110],
      ]),
      C.jade,
      0.7,
    )
    lay(g, waves(222, 5, 9), C.water, 0.5)
    raft(g, 110, 248, 120)
    doll(g, 112, 242, 1.05, C.blue, 'open', true)
    lay(g, box(260, 230, 120, 80), '#a69d89', 0.6)
    doll(g, 310, 236, 1.05, C.red, 'open')
    glyph(g, '哎', 170, 120, 40, C.red, -0.2)
    glyph(g, '嘞', 246, 96, 34, C.red, 0.18)
    glyph(g, '哟', 206, 150, 28, C.deep, 0.05)
    sparkle(g, 214, 60, 9, C.gold2)
  },
  xiuqiu(g) {
    lay(g, box(0, 248, PIC_W, 60), '#b7ad98', 0.3)
    doll(g, 200, 256, 1.2, C.blue, 'up')
    // 绣球 + 彩带尾
    g.save()
    g.lineCap = 'round'
    g.lineWidth = 6
    for (const [col, dx] of [
      [C.red, -10],
      [C.gold, 0],
      ['#5b8f3a', 10],
    ] as const) {
      g.strokeStyle = col
      g.beginPath()
      g.moveTo(210 + dx * 0.3, 104)
      g.bezierCurveTo(250 + dx, 60, 290 + dx, 80, 330 + dx, 30)
      g.stroke()
    }
    g.restore()
    lay(g, circ(200, 112, 40), C.red, 1.5)
    g.save()
    g.beginPath()
    g.arc(200, 112, 40, 0, TAU)
    g.clip()
    const bands = [C.gold, '#5b8f3a', C.gold2, C.blue, C.gold]
    bands.forEach((c, i) => {
      g.strokeStyle = c
      g.lineWidth = 5
      g.beginPath()
      g.ellipse(200, 112, 40, 12 + i * 7, 0.5, 0, TAU)
      g.stroke()
    })
    g.restore()
    sparkle(g, 150, 70, 9, C.gold2)
    sparkle(g, 252, 150, 6, C.gold2)
  },
  carp(g, r) {
    lay(
      g,
      range(200, [
        [60, 90, 150],
        [330, 110, 130],
      ]),
      C.jade3,
      0.5,
    )
    lay(g, waves(214, 7, 8), C.water, 0.6)
    // 鲤鱼弓身跃起
    g.save()
    g.translate(205, 140)
    g.rotate(-0.35)
    lay(
      g,
      path(p => {
        p.moveTo(-80, 10)
        p.bezierCurveTo(-50, -44, 50, -44, 72, -4)
        p.bezierCurveTo(50, 30, -40, 34, -80, 10)
      }),
      C.red,
      1.6,
    )
    lay(
      g,
      path(p => {
        p.moveTo(68, -4)
        p.lineTo(110, -36)
        p.lineTo(98, -2)
        p.lineTo(112, 30)
      }),
      '#e06a3a',
      1,
    )
    lay(
      g,
      path(p => {
        p.moveTo(-10, -30)
        p.lineTo(16, -58)
        p.lineTo(30, -28)
      }),
      C.gold,
      0.8,
    )
    g.fillStyle = 'rgba(240,207,126,.85)'
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 2; j++) {
        g.beginPath()
        g.arc(-36 + i * 22, -10 + j * 14, 7, 0, Math.PI)
        g.fill()
      }
    lay(g, circ(-62, -2, 5), C.white, 0.2)
    g.fillStyle = C.ink
    g.beginPath()
    g.arc(-62, -2, 2.4, 0, TAU)
    g.fill()
    g.restore()
    for (let i = 0; i < 14; i++) lay(g, circ(110 + r() * 200, 190 + r() * 40, 2 + r() * 4), C.white, 0.3)
    lay(g, waves(244, 6, 7), C.water2, 0.5)
  },
  crane(g) {
    lay(g, cloud(40, 240, 1.6), C.white, 0.8)
    lay(g, cloud(270, 250, 1.8), C.white, 0.8)
    // 折纸鹤：几片三角纸
    const tri = (pts: number[], col: string, d = 1) =>
      lay(
        g,
        path(p => {
          p.moveTo(pts[0], pts[1])
          p.lineTo(pts[2], pts[3])
          p.lineTo(pts[4], pts[5])
        }),
        col,
        d,
      )
    tri([120, 150, 220, 160, 180, 190], '#e9e2d0', 1.2)
    tri([180, 150, 250, 60, 230, 160], C.white, 1.6)
    tri([200, 156, 300, 96, 250, 170], '#efe8d6', 1.3)
    tri([120, 150, 86, 96, 140, 156], C.white, 1)
    tri([86, 96, 72, 104, 92, 108], C.red, 0.6)
    tri([220, 160, 290, 150, 236, 176], '#e9e2d0', 1)
    g.save()
    g.translate(184, 150)
    doll(g, 0, 0, 0.75, C.red, 'open')
    g.restore()
    sparkle(g, 320, 60, 8)
  },
  'moon-gate'(g) {
    lay(g, circ(206, 120, 34), '#fbf1d2', 0.2)
    // 月亮山：山腰一个圆洞，透出月亮
    lay(
      g,
      path(p => {
        peak(p, 200, 262, 260, 230)
        p.moveTo(244, 120)
        p.arc(206, 120, 38, 0, TAU, true)
      }),
      C.jade2,
      1.3,
      'evenodd',
    )
    lay(
      g,
      range(262, [
        [40, 90, 90],
        [370, 90, 110],
      ]),
      C.jade,
      0.8,
    )
    doll(g, 206, 150, 0.7, C.red, 'open')
    for (const [x, y, s] of [
      [160, 90, 7],
      [256, 150, 6],
      [240, 80, 5],
    ])
      sparkle(g, x, y, s, '#fff6dc')
  },
  'petal-rain'(g, r) {
    lay(g, box(0, 236, PIC_W, 70), '#a69d89', 0.3)
    house(g, 70, 240, 100, 70, '#e3d6bd', '#4f575b')
    house(g, 200, 240, 120, 90, '#d8c9a8', '#4f575b')
    house(g, 330, 240, 100, 80, '#e3d6bd', '#4f575b')
    // 桂枝从左上伸进来
    g.save()
    g.strokeStyle = C.wood2
    g.lineWidth = 6
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(-10, 20)
    g.bezierCurveTo(60, 40, 110, 30, 160, 60)
    g.stroke()
    g.restore()
    for (let i = 0; i < 9; i++) lay(g, ell(20 + i * 16, 34 + Math.sin(i) * 10, 10, 4, 0.5 + i * 0.2), '#4f7a3a', 0.6)
    for (let i = 0; i < 46; i++) osmanthus(g, r() * 400, 40 + r() * 200, 1 + r())
  },
  harvest(g) {
    lay(g, circ(320, 60, 26), '#f7d98a', 0.3)
    // 梯田：一层层弯弯的金黄色带
    const cols = ['#e8c35a', '#d9a441', '#e9cf72', '#c99a36', '#e2bd56', '#cfa53f', '#e8c35a']
    cols.forEach((c, i) => {
      const y = 96 + i * 26
      lay(
        g,
        path(p => {
          p.moveTo(-10, y + 20)
          p.bezierCurveTo(100, y - 10 - i * 2, 260, y + 30, 410, y)
          p.lineTo(410, 320)
          p.lineTo(-10, 320)
          p.closePath()
        }),
        c,
        0.9,
      )
    })
    house(g, 300, 118, 40, 26, '#8a5a36', '#4a443d')
    for (const [x, y] of [
      [80, 70],
      [130, 50],
      [180, 76],
    ])
      coin(g, x, y, 13)
  },
  'trunk-jet'(g) {
    lay(g, waves(236, 4, 8), C.water, 0.4)
    elephantHill(g, 150, 240, 1.05, C.jade2)
    // 喷泉从鼻子冲上天
    g.save()
    g.strokeStyle = 'rgba(220,240,240,.95)'
    g.lineCap = 'round'
    for (let i = 0; i < 3; i++) {
      g.lineWidth = 14 - i * 4
      g.beginPath()
      g.moveTo(240 + i * 3, 236)
      g.bezierCurveTo(250, 150, 300, 90, 330, 70)
      g.stroke()
    }
    g.restore()
    for (let i = 0; i < 8; i++) lay(g, circ(300 + i * 8, 60 + (i % 3) * 10, 3), C.white, 0.2)
    g.save()
    g.translate(336, 56)
    g.rotate(0.7)
    doll(g, 0, 0, 0.7, C.red, 'up')
    g.restore()
  },
  feast(g) {
    lay(g, box(0, 0, PIC_W, PIC_H), '#2c3a52', 0)
    // 王城城门楼
    lay(g, box(80, 150, 240, 110), '#a8392b', 1)
    lay(
      g,
      path(p => p.ellipse(200, 262, 36, 64, 0, Math.PI, 0)),
      '#1f1b18',
      0.3,
    )
    lay(g, box(110, 118, 180, 34), '#8a3326', 0.8)
    lay(
      g,
      path(p => {
        p.moveTo(70, 122)
        p.quadraticCurveTo(110, 110, 130, 86)
        p.lineTo(270, 86)
        p.quadraticCurveTo(290, 110, 330, 122)
        p.closePath()
      }),
      '#3a3632',
      1.2,
    )
    g.save()
    g.strokeStyle = 'rgba(240,207,126,.6)'
    g.lineWidth = 1.5
    g.beginPath()
    g.moveTo(10, 40)
    g.quadraticCurveTo(200, 90, 390, 40)
    g.stroke()
    g.restore()
    for (let i = 0; i < 7; i++) lantern(g, 30 + i * 56, 58 + Math.sin((i / 6) * Math.PI) * 22, 1)
    for (const x of [140, 260]) {
      lay(
        g,
        path(p => {
          p.moveTo(x - 12, 268)
          p.lineTo(x + 12, 268)
          p.lineTo(x + 6, 286)
          p.lineTo(x - 6, 286)
        }),
        C.gold,
        0.8,
      )
    }
  },
  whirlwind(g) {
    lay(g, box(0, 250, PIC_W, 60), '#a69d89', 0.3)
    house(g, 170, 252, 130, 110, '#ece6d8', '#4a5254')
    // 屋顶被掀飞
    g.save()
    g.translate(270, 90)
    g.rotate(0.45)
    lay(
      g,
      path(p => {
        p.moveTo(-70, 20)
        p.quadraticCurveTo(-60, 10, -46, -22)
        p.lineTo(46, -22)
        p.quadraticCurveTo(60, 10, 70, 20)
      }),
      '#4a5254',
      1.8,
    )
    g.restore()
    g.save()
    g.strokeStyle = 'rgba(90,96,100,.85)'
    g.lineWidth = 4
    g.lineCap = 'round'
    for (let i = 0; i < 4; i++) {
      g.beginPath()
      g.arc(310, 160, 16 + i * 14, Math.PI * (0.2 + i * 0.3), Math.PI * (1.6 + i * 0.3))
      g.stroke()
    }
    g.restore()
    for (const [x, y, a] of [
      [230, 50, 0.4],
      [330, 60, -0.6],
      [360, 120, 1.1],
    ] as const)
      lay(g, ell(x, y, 10, 5, a), '#4f575b', 0.8)
  },
  sanhua(g) {
    // 三花酒坛
    lay(
      g,
      path(p => {
        p.moveTo(160, 100)
        p.bezierCurveTo(90, 130, 100, 250, 150, 262)
        p.lineTo(250, 262)
        p.bezierCurveTo(300, 250, 310, 130, 240, 100)
        p.closePath()
      }),
      '#8a5a36',
      1.5,
    )
    lay(g, box(168, 82, 64, 22), '#6d4428', 1)
    lay(g, ell(200, 80, 38, 10), C.red, 0.8)
    g.save()
    g.translate(200, 176)
    g.rotate(0.06)
    lay(g, box(-34, -40, 68, 80), C.red, 0.8)
    g.restore()
    glyph(g, '三花', 200, 176, 28, C.gold2, 0.06)
    // 倒着的小酒杯、绕圈的星
    g.save()
    g.translate(320, 236)
    g.rotate(1.9)
    lay(
      g,
      path(p => {
        p.moveTo(-12, -10)
        p.lineTo(12, -10)
        p.lineTo(7, 12)
        p.lineTo(-7, 12)
      }),
      C.white,
      0.8,
    )
    g.restore()
    g.save()
    g.strokeStyle = 'rgba(255,255,255,.8)'
    g.lineWidth = 2.5
    g.beginPath()
    g.ellipse(200, 52, 60, 16, 0, 0, TAU)
    g.stroke()
    g.restore()
    for (let i = 0; i < 5; i++) sparkle(g, 200 + Math.cos(i * 1.26) * 60, 52 + Math.sin(i * 1.26) * 16, 7, C.gold2)
  },
  'three-dice'(g) {
    die(g, 130, 170, 42, 6, -0.2)
    die(g, 210, 128, 46, 5, 0.12)
    die(g, 284, 190, 40, 4, 0.3)
    for (const [x, y, s] of [
      [80, 90, 9],
      [330, 100, 8],
      [210, 250, 7],
    ])
      sparkle(g, x, y, s, C.gold2)
  },
}

/** 卡面窗里的天色和远山：机会暖、奇遇青 */
export function drawBackdrop(g: G, deck: CardDeck): void {
  const sky = g.createLinearGradient(0, 0, 0, PIC_H)
  const warm = deck === 'chance'
  sky.addColorStop(0, warm ? '#f7e4bd' : '#e8efe8')
  sky.addColorStop(0.6, warm ? '#eec48c' : '#bcd4ca')
  sky.addColorStop(1, warm ? '#e3ab72' : '#96b8ad')
  g.fillStyle = sky
  g.fillRect(0, 0, PIC_W, PIC_H)
  g.fillStyle = warm ? 'rgba(255,246,222,.75)' : 'rgba(250,248,236,.7)'
  g.beginPath()
  g.arc(318, 70, warm ? 30 : 24, 0, TAU)
  g.fill()
  g.fillStyle = warm ? 'rgba(170,120,80,.22)' : 'rgba(70,110,100,.22)'
  g.fill(
    range(210, [
      [50, 80, 90],
      [120, 70, 60],
      [250, 90, 100],
      [360, 80, 80],
    ]),
  )
  g.fillStyle = warm ? 'rgba(150,100,60,.18)' : 'rgba(50,90,80,.2)'
  g.fill(
    range(240, [
      [0, 90, 60],
      [180, 100, 70],
      [310, 110, 90],
    ]),
  )
}

/** 画插画；没有这张卡的画就画一枚大铜钱 */
export function drawPic(g: G, id: string): void {
  const pic = PICS[id] ?? PICS_2[id]
  const r = rng(id.length * 131 + id.charCodeAt(0))
  if (pic) pic(g, r)
  else coin(g, 200, 150, 60)
}
