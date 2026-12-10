/**
 * 机会 / 奇遇卡：卡面、卡背贴图，和抽卡时贴在镜头前的 3D 卡。
 * 抽卡：卡从角色头顶翻着飞到眼前 → 插画像立体书一样从卡面立起来 → 停一会 → 合上飞走。
 * 卡面窗里只印天色远山；插画是单独一层纸，立起来才看得出前后。
 */
import * as THREE from 'three'
import type {CardDeck, CardDef} from '../cards'
import {DECK_NAME} from '../cards'
import {PIC_H, PIC_W, drawBackdrop, drawPic} from './card-pics'
import {SERIF} from './textures'
import {type Bin, type Tweens, backOut, easeIn, easeInOut, easeOut, must, rng} from './util'

const W = 600,
  H = 900
const WIN = {x: 48, y: 48, w: 504, h: 378}
const DECK_COL: Record<CardDeck, {main: string; dark: string; gold: string}> = {
  chance: {main: '#a7322a', dark: '#7d1f1a', gold: '#d9a441'},
  venture: {main: '#2c4566', dark: '#1d2f48', gold: '#d9b45a'},
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, must(c.getContext('2d'), '2d canvas')]
}
function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function rice(g: CanvasRenderingContext2D, w: number, h: number, seed: number, base = '#f3ead6'): void {
  const r = rng(seed)
  g.fillStyle = base
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 2200; i++) {
    g.fillStyle = `rgba(120,96,60,${r() * 0.05})`
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 7)
  }
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = `rgba(150,120,80,${0.04 + r() * 0.05})`
    g.lineWidth = 0.8
    g.beginPath()
    const x = r() * w,
      y = r() * h
    g.moveTo(x, y)
    g.bezierCurveTo(x + r() * 40, y + r() * 20, x - r() * 30, y + r() * 50, x + r() * 30, y + r() * 70)
    g.stroke()
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rad: number): void {
  g.beginPath()
  g.moveTo(x + rad, y)
  g.arcTo(x + w, y, x + w, y + h, rad)
  g.arcTo(x + w, y + h, x, y + h, rad)
  g.arcTo(x, y + h, x, y, rad)
  g.arcTo(x, y, x + w, y, rad)
  g.closePath()
}

function wrapLines(g: CanvasRenderingContext2D, text: string, w: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of text) {
    if (g.measureText(line + ch).width > w && line) {
      // 标点不放行首
      if ('，。、：！？'.includes(ch)) {
        line += ch
        continue
      }
      lines.push(line)
      line = ch
    } else line += ch
  }
  if (line) lines.push(line)
  return lines
}

/** 卡面：宣纸、牌色双框、天色窗、朱印、标题、正文；道具卡底下一条「留在身上」 */
export function drawCardFace(g: CanvasRenderingContext2D, card: CardDef, withPic: boolean): void {
  const col = DECK_COL[card.deck]
  rice(g, W, H, card.id.length * 97 + card.id.charCodeAt(1))
  // 外框：牌色宽边 + 金线
  g.strokeStyle = col.main
  g.lineWidth = 16
  roundRect(g, 14, 14, W - 28, H - 28, 26)
  g.stroke()
  g.strokeStyle = col.gold
  g.lineWidth = 2.5
  roundRect(g, 30, 30, W - 60, H - 60, 16)
  g.stroke()
  // 窗：天色远山（插画另起一层）
  g.save()
  roundRect(g, WIN.x, WIN.y, WIN.w, WIN.h, 12)
  g.clip()
  g.translate(WIN.x, WIN.y)
  g.scale(WIN.w / PIC_W, WIN.h / PIC_H)
  drawBackdrop(g, card.deck)
  if (withPic) drawPic(g, card.id)
  g.restore()
  g.strokeStyle = col.gold
  g.lineWidth = 3
  roundRect(g, WIN.x, WIN.y, WIN.w, WIN.h, 12)
  g.stroke()
  // 朱印：压在窗右下角
  const sx = WIN.x + WIN.w - 104,
    sy = WIN.y + WIN.h - 50
  g.save()
  g.translate(sx + 48, sy + 48)
  g.rotate(-0.06)
  g.fillStyle = card.deck === 'chance' ? '#b8322a' : '#a12f2a'
  roundRect(g, -48, -48, 96, 96, 8)
  g.fill()
  g.strokeStyle = 'rgba(255,240,220,.85)'
  g.lineWidth = 3
  roundRect(g, -40, -40, 80, 80, 5)
  g.stroke()
  g.fillStyle = '#fbefd9'
  g.font = `900 34px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const name = DECK_NAME[card.deck]
  g.fillText(name[0], 0, -16)
  g.fillText(name[1], 0, 20)
  g.restore()
  // 标题
  g.fillStyle = '#2a2019'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `900 66px ${SERIF}`
  g.fillText(card.title, W / 2, 516)
  g.fillStyle = col.gold
  g.fillRect(W / 2 - 46, 566, 92, 3)
  g.beginPath()
  g.arc(W / 2, 567.5, 6, 0, Math.PI * 2)
  g.fill()
  // 正文
  const item = card.effect.kind === 'item'
  const body = item ? card.text.replace(/^留在身上：/, '') : card.text
  g.fillStyle = '#4a3b2e'
  g.font = `600 36px ${SERIF}`
  const lines = wrapLines(g, body, 452).slice(0, 3)
  const y0 = item ? 632 : 650
  lines.forEach((l, i) => {
    g.fillText(l, W / 2, y0 + i * 54)
  })
  if (item) {
    g.fillStyle = col.main
    roundRect(g, 120, 790, 360, 56, 28)
    g.fill()
    g.fillStyle = '#fbefd9'
    g.font = `800 28px ${SERIF}`
    g.fillText('留在身上 · 到时自动生效', W / 2, 819)
  }
}

/** 卡背：机会是朱底金钱纹，奇遇是靛底祥云 */
export function drawCardBack(g: CanvasRenderingContext2D, deck: CardDeck): void {
  const col = DECK_COL[deck]
  g.fillStyle = col.main
  g.fillRect(0, 0, W, H)
  const r = rng(deck === 'chance' ? 3 : 7)
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = `rgba(0,0,0,${r() * 0.06})`
    g.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 5)
  }
  g.strokeStyle = col.gold
  g.lineWidth = 6
  roundRect(g, 28, 28, W - 56, H - 56, 20)
  g.stroke()
  g.lineWidth = 2
  roundRect(g, 46, 46, W - 92, H - 92, 12)
  g.stroke()
  // 底纹：一格一格的小纹样
  g.globalAlpha = 0.16
  g.strokeStyle = col.gold
  g.lineWidth = 2
  for (let y = 90; y < H - 60; y += 64)
    for (let x = 90; x < W - 60; x += 64) {
      g.beginPath()
      if (deck === 'chance') {
        g.arc(x, y, 14, 0, Math.PI * 2)
        g.rect(x - 5, y - 5, 10, 10)
      } else {
        g.arc(x - 8, y, 9, Math.PI, Math.PI * 2.2)
        g.arc(x + 8, y - 2, 11, Math.PI * 1.1, Math.PI * 2.3)
      }
      g.stroke()
    }
  g.globalAlpha = 1
  // 中心大纹章
  const cx = W / 2,
    cy = H / 2 - 40
  g.fillStyle = col.dark
  g.beginPath()
  g.arc(cx, cy, 150, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = col.gold
  g.lineWidth = 5
  g.beginPath()
  g.arc(cx, cy, 138, 0, Math.PI * 2)
  g.stroke()
  g.fillStyle = col.gold
  if (deck === 'chance') {
    g.beginPath()
    g.arc(cx, cy, 98, 0, Math.PI * 2)
    g.rect(cx + 30, cy - 30, -60, 60)
    g.fill('evenodd')
  } else {
    for (const [dx, dy, s] of [
      [-40, 10, 1],
      [30, -20, 1.2],
      [44, 40, 0.8],
    ]) {
      g.beginPath()
      g.arc(cx + dx, cy + dy, 34 * s, Math.PI * 0.9, Math.PI * 2.1)
      g.arc(cx + dx + 30 * s, cy + dy + 6 * s, 22 * s, Math.PI * 1.2, Math.PI * 2.4)
      g.lineTo(cx + dx - 34 * s, cy + dy + 18 * s)
      g.closePath()
      g.fill()
    }
  }
  g.font = `900 92px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = col.gold
  g.fillText(DECK_NAME[deck], cx, H - 190)
}

export function cardFaceTexture(card: CardDef, withPic = false): THREE.CanvasTexture {
  const [c, g] = canvas(W, H)
  drawCardFace(g, card, withPic)
  return tex(c)
}
export function cardBackTexture(deck: CardDeck): THREE.CanvasTexture {
  const [c, g] = canvas(W, H)
  drawCardBack(g, deck)
  return tex(c)
}
/** 插画单独一层：透明底 */
export function picTexture(id: string): THREE.CanvasTexture {
  const [c, g] = canvas(PIC_W * 2, PIC_H * 2)
  g.scale(2, 2)
  drawPic(g, id)
  return tex(c)
}

/** 卡下面一团软影 */
function shadowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 160)
  g.filter = 'blur(14px)'
  g.fillStyle = 'rgba(20,12,4,.55)'
  roundRect(g, 26, 26, 76, 108, 10)
  g.fill()
  return tex(c)
}

export interface Card3dCtx {
  camera: THREE.PerspectiveCamera
  tweens: Tweens
  bin: Bin
  /** 角色头顶的世界坐标：卡从这里飞出来 */
  from(seat: number): THREE.Vector3
}

/** 镜头前的 3D 卡 */
export function createCard3d(ctx: Card3dCtx) {
  const {camera, tweens, bin} = ctx
  const CW = 2.4,
    CH = 3.6
  const geo = bin.add(new THREE.PlaneGeometry(CW, CH))
  const backs = {chance: bin.add(cardBackTexture('chance')), venture: bin.add(cardBackTexture('venture'))}
  const shadowTex = bin.add(shadowTexture())
  const faces = new Map<string, THREE.CanvasTexture>()
  const pics = new Map<string, THREE.CanvasTexture>()
  const DEPTH = 7

  // 全部走透明队列，才能按 renderOrder 压在地上的光圈、粒子上面；不吃雾
  const mat = (map: THREE.Texture, _alpha = false) =>
    new THREE.MeshBasicMaterial({
      map,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      fog: false,
      side: THREE.FrontSide,
    })

  /** 镜头前能放下的卡大小 */
  function fit(): number {
    const vh = 2 * DEPTH * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const vw = vh * camera.aspect
    return Math.min(1, (vw * 0.8) / CW, (vh * 0.66) / CH)
  }

  async function show(seat: number, card: CardDef, hold: number): Promise<void> {
    let face = faces.get(card.id)
    if (!face) {
      face = bin.add(cardFaceTexture(card))
      faces.set(card.id, face)
    }
    let pic = pics.get(card.id)
    if (!pic) {
      pic = bin.add(picTexture(card.id))
      pics.set(card.id, pic)
    }
    const root = new THREE.Group()
    root.renderOrder = 50
    const flip = new THREE.Group()
    const front = new THREE.Mesh(geo, mat(face))
    const back = new THREE.Mesh(geo, mat(backs[card.deck]))
    back.rotation.y = Math.PI
    // 插画层：铰链在窗下沿，从贴着卡面翻起来
    const winW = (CW * WIN.w) / W,
      winH = (CH * WIN.h) / H
    const winCx = -CW / 2 + (CW * (WIN.x + WIN.w / 2)) / W
    const winBottom = CH / 2 - (CH * (WIN.y + WIN.h)) / H
    const hinge = new THREE.Group()
    hinge.position.set(winCx, winBottom, 0.004)
    const popGeo = new THREE.PlaneGeometry(winW * 0.96, winH * 0.96)
    popGeo.translate(0, (winH * 0.96) / 2, 0)
    const pop = new THREE.Mesh(popGeo, mat(pic, true))
    hinge.add(pop)
    const shade = new THREE.Mesh(geo, mat(shadowTex, true))
    shade.position.set(0.16, -0.22, -0.05)
    shade.scale.set(1.25, 1.18, 1)
    ;(shade.material as THREE.MeshBasicMaterial).opacity = 0
    for (const [m, o] of [
      [shade, 0],
      [back, 1],
      [front, 2],
      [pop, 3],
    ] as const)
      m.renderOrder = 50 + o
    flip.add(front, back, hinge)
    root.add(shade, flip)
    camera.add(root)

    // 起点：角色头顶投到镜头前这一深度
    const start = ctx.from(seat).clone()
    camera.worldToLocal(start)
    if (start.z > -1) start.set(0, -2, -DEPTH)
    start.multiplyScalar(DEPTH / Math.max(1, -start.z))
    const s = fit()
    const end = new THREE.Vector3(0, 0.1, -DEPTH)
    const shadeMat = shade.material as THREE.MeshBasicMaterial
    await tweens.add(720, k => {
      const e = easeOut(k)
      root.position.lerpVectors(start, end, e)
      root.position.y += Math.sin(Math.PI * k) * 0.9
      root.scale.setScalar(Math.max(0.001, s * (0.18 + 0.82 * e)))
      flip.rotation.y = Math.PI * (1 - easeInOut(k)) + Math.sin(Math.PI * k) * 0.2
      flip.rotation.z = (1 - e) * 0.5
      flip.rotation.x = -0.18 * e
      shadeMat.opacity = e * 0.9
      hinge.rotation.x = 0
    })
    // 立体书：插画层立起来，卡面往后仰一点
    await tweens.add(560, k => {
      const e = backOut(k, 1.5)
      hinge.rotation.x = 0.72 * e
      flip.rotation.x = -0.18 - 0.36 * easeOut(k)
      root.position.y = 0.1 - 0.42 * easeOut(k)
    })
    // 停一会：轻轻呼吸
    await tweens.add(hold, k => {
      flip.rotation.y = Math.sin(k * Math.PI * 2) * 0.05
      hinge.rotation.x = 0.72 + Math.sin(k * Math.PI * 3) * 0.03
    })
    // 合上，往上飞走
    await tweens.add(260, k => {
      hinge.rotation.x = 0.72 * (1 - easeIn(k))
    })
    const p1 = root.position.clone()
    await tweens.add(380, k => {
      const e = easeIn(k)
      root.position.set(p1.x, p1.y + e * 3.4, p1.z - e * 2)
      root.scale.setScalar(Math.max(0.001, s * (1 - e * 0.7)))
      flip.rotation.z = -e * 0.4
      shadeMat.opacity = 0.9 * (1 - k)
    })
    camera.remove(root)
    popGeo.dispose()
    for (const m of [front, back, pop, shade]) (m.material as THREE.Material).dispose()
  }

  return {show}
}
