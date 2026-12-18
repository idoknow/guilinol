/**
 * 小剧场：抽到卡后，卡上的剪纸插画在角色身边像立体书一样立起来，再配一段这张卡自己的戏
 * （米粉冒热气、绣球从天上落进怀里、山歌音符飞向对手、王城放天灯、三花酒转晕……）；
 * 落到格子上的气氛（十字街放炮、芦笛岩彩光、银子岩银光、漓江溅水花）；道具拿到 / 用掉。
 */
import * as THREE from 'three'
import type {Item} from '../cards'
import type {TileDef} from '../contract'
import type {Actors} from './actors'
import {picTexture} from './card-art'
import type {Carriers} from './carriers'
import type {Fx} from './fx'
import {LOT_POS, WATER_Y, heightAt} from './layout'
import {SERIF} from './textures'
import {type Bin, type Tweens, backOut, clamp, easeIn, easeInOut, easeOut, must, smooth} from './util'

export interface DramaCtx {
  tweens: Tweens
  fx: Fx
  bin: Bin
  group: THREE.Group
  camera: THREE.PerspectiveCamera
  actors: Actors
  carriers: Carriers
  tiles: readonly TileDef[]
  /** seat 名下的地块 */
  owned(seat: number): number[]
  follow(p: THREE.Vector3 | null, near?: number): void
  calm: boolean
  /** 一颗青玉骰（共用几何材质，用完摘下即可） */
  die(): THREE.Mesh
  /** 某格房子屋脊的世界坐标，没房子 null */
  roof(tile: number): THREE.Vector3 | null
}

const ITEM_PIC: Record<Item, string> = {
  escape: 'talisman',
  freeRent: 'gold-pass',
  tripleDice: 'three-dice',
  fixedDie: 'chess-tip',
  halfRent: 'half-coupon',
  fengshui: 'compass',
}
const TAU = Math.PI * 2

function spriteTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = must(c.getContext('2d'), '2d canvas')
  draw(g)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function createDrama(ctx: DramaCtx) {
  const {tweens, fx, bin, group, camera, actors, carriers} = ctx
  const pics = new Map<string, THREE.CanvasTexture>()
  const picOf = (id: string) => {
    let t = pics.get(id)
    if (!t) {
      t = bin.add(picTexture(id))
      pics.set(id, t)
    }
    return t
  }

  // ── 精灵贴图 ──
  const noteTex = bin.add(
    spriteTex(128, 128, g => {
      g.font = `900 104px ${SERIF}`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = '#fff4dc'
      g.fillText('♪', 64, 70)
    }),
  )
  const starTex = bin.add(
    spriteTex(64, 64, g => {
      g.fillStyle = '#ffe08a'
      g.beginPath()
      g.moveTo(32, 2)
      g.quadraticCurveTo(32, 32, 62, 32)
      g.quadraticCurveTo(32, 32, 32, 62)
      g.quadraticCurveTo(32, 32, 2, 32)
      g.quadraticCurveTo(32, 32, 32, 2)
      g.fill()
    }),
  )
  const lanternTex = bin.add(
    spriteTex(64, 96, g => {
      const grd = g.createRadialGradient(32, 50, 4, 32, 50, 30)
      grd.addColorStop(0, '#ffd27a')
      grd.addColorStop(0.55, '#e0532e')
      grd.addColorStop(1, '#9e2a1c')
      g.fillStyle = grd
      g.beginPath()
      g.ellipse(32, 50, 24, 30, 0, 0, TAU)
      g.fill()
      g.fillStyle = '#d9a441'
      g.fillRect(20, 16, 24, 6)
      g.fillRect(20, 78, 24, 6)
      g.fillRect(31, 84, 2, 10)
    }),
  )
  const glowTex = bin.add(
    spriteTex(128, 128, g => {
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64)
      grd.addColorStop(0, 'rgba(255,255,255,1)')
      grd.addColorStop(0.3, 'rgba(255,255,255,.55)')
      grd.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grd
      g.fillRect(0, 0, 128, 128)
    }),
  )
  const ballTex = bin.add(
    spriteTex(256, 128, g => {
      const cols = ['#b8322a', '#d9a441', '#3f8f7f', '#f0cf7e', '#3d5a8a', '#b8322a', '#d9a441', '#3f8f7f']
      cols.forEach((c, i) => {
        g.fillStyle = c
        g.fillRect(i * 32, 0, 32, 128)
      })
      g.strokeStyle = 'rgba(255,240,200,.7)'
      g.lineWidth = 3
      for (let y = 16; y < 128; y += 24) {
        g.beginPath()
        g.moveTo(0, y)
        g.lineTo(256, y)
        g.stroke()
      }
    }),
  )

  function sprite(map: THREE.Texture, size: number, color = 0xffffff, glow = 1): THREE.Sprite {
    const m = new THREE.SpriteMaterial({
      map,
      color: new THREE.Color(color).multiplyScalar(glow),
      transparent: true,
      depthWrite: false,
      toneMapped: glow <= 1,
    })
    const s = new THREE.Sprite(m)
    s.scale.setScalar(size)
    group.add(s)
    return s
  }
  const kill = (s: THREE.Sprite) => {
    group.remove(s)
    s.material.dispose()
  }

  const toCam = (p: THREE.Vector3) => {
    const v = new THREE.Vector3(camera.position.x - p.x, 0, camera.position.z - p.z)
    return v.lengthSq() < 1e-6 ? v.set(0, 0, 1) : v.normalize()
  }

  // ── 世界里的立体书：插画从地上翻起来立在角色身边 ──
  const standeeGeo = bin.add(new THREE.PlaneGeometry(5.6, 4.2))
  standeeGeo.translate(0, 2.1, 0)
  function standee(seat: number, id: string): {close(): Promise<void>} {
    const p = actors.pos(seat).clone()
    const c = toCam(p)
    const right = new THREE.Vector3(c.z, 0, -c.x)
    const at = p.clone().addScaledVector(right, 3.6).addScaledVector(c, -0.8)
    at.y = Math.max(heightAt(at.x, at.z), p.y - 0.3)
    const mat = new THREE.MeshBasicMaterial({
      map: picOf(id),
      transparent: true,
      alphaTest: 0.04,
      side: THREE.DoubleSide,
      color: new THREE.Color(0.95, 0.93, 0.9),
    })
    const hinge = new THREE.Group()
    hinge.position.copy(at)
    hinge.rotation.order = 'YXZ'
    hinge.rotation.y = Math.atan2(c.x, c.z) - 0.25
    const m = new THREE.Mesh(standeeGeo, mat)
    hinge.add(m)
    hinge.rotation.x = -Math.PI / 2
    group.add(hinge)
    fx.burst(at.clone().setY(at.y + 0.2), '#fff3d6', 14, {speed: 3, up: 1.2, life: 0.7, size: 0.3, dust: true})
    void tweens.add(560, k => {
      hinge.rotation.x = -Math.PI / 2 + (Math.PI / 2) * backOut(k, 1.6)
      m.scale.setScalar(0.6 + 0.4 * easeOut(k))
    })
    return {
      async close() {
        await tweens.add(360, k => {
          hinge.rotation.x = (-Math.PI / 2) * easeIn(k)
          mat.opacity = 1 - k * 0.6
        })
        group.remove(hinge)
        mat.dispose()
      },
    }
  }

  // ── 各张卡的戏 ──
  async function steam(seat: number, ms: number): Promise<void> {
    let n = 0
    await tweens.add(ms, k => {
      if (k * 14 > n) {
        n++
        const h = actors.head(seat)
        fx.burst(h.setY(h.y + 0.4), '#ffffff', 3, {speed: 0.5, up: 2.2, life: 1.1, size: 0.7, dust: true, grav: -0.6})
      }
    })
  }

  async function notes(seat: number): Promise<void> {
    const from = actors.head(seat)
    const targets = actors.list.filter(a => a.seat !== seat && !a.out).map(a => actors.head(a.seat))
    const cols = ['#ffd27a', '#ff9e7a', '#fff4dc']
    const jobs: Promise<void>[] = []
    targets.forEach((to, ti) => {
      for (let i = 0; i < 4; i++) {
        const s = sprite(noteTex, 0.9, new THREE.Color(cols[(i + ti) % 3]).getHex(), 1.6)
        s.visible = false
        const lift = 3 + i * 0.6
        jobs.push(
          tweens
            .add(
              1100,
              k => {
                s.visible = true
                const e = easeInOut(k)
                s.position.lerpVectors(from, to, e)
                s.position.y += Math.sin(Math.PI * k) * lift + Math.sin(k * 18 + i) * 0.2
                s.material.rotation = Math.sin(k * 10 + i) * 0.4
                s.scale.setScalar(0.7 + Math.sin(Math.PI * k) * 0.5)
              },
              ti * 160 + i * 140,
            )
            .then(() => {
              fx.burst(to, '#ffd27a', 5, {speed: 2, up: 2, life: 0.5, size: 0.24})
              kill(s)
            }),
        )
      }
    })
    await Promise.all(jobs)
  }

  const ballGeo = bin.add(new THREE.SphereGeometry(0.5, 24, 16))
  async function xiuqiu(seat: number): Promise<void> {
    const mat = new THREE.MeshStandardMaterial({map: ballTex, roughness: 0.6, emissive: 0x3a1608})
    const ball = new THREE.Mesh(ballGeo, mat)
    ball.castShadow = true
    group.add(ball)
    const to = actors.chest(seat)
    const from = to.clone().add(new THREE.Vector3(6, 20, -4))
    ctx.follow(to, 0.85)
    let trail = 0
    await tweens.add(1500, k => {
      const e = easeIn(k) * 0.4 + easeInOut(k) * 0.6
      ball.position.lerpVectors(from, to, e)
      ball.position.x += Math.sin(k * 9) * (1 - k) * 1.6
      ball.rotation.set(k * 9, k * 6, 0)
      if (k * 30 > trail) {
        trail++
        fx.burst(ball.position.clone(), ['#ffd27a', '#ff8a5c', '#7fd0b0'][trail % 3], 2, {
          speed: 0.4,
          up: 0,
          life: 0.8,
          size: 0.26,
          grav: 0.5,
        })
      }
    })
    fx.burst(to, '#ffd27a', 40, {speed: 5, up: 4, life: 1.1, size: 0.32})
    void actors.cheer(seat)
    await tweens.add(900, k => {
      ball.position.copy(actors.chest(seat)).setY(actors.chest(seat).y + Math.sin(k * Math.PI * 2) * 0.4 + 0.3)
      ball.scale.setScalar(Math.max(0.001, 1 - clamp((k - 0.7) / 0.3)))
    })
    group.remove(ball)
    mat.dispose()
    ctx.follow(null)
  }

  function lanterns(at: THREE.Vector3, n: number, spread: number): void {
    for (let i = 0; i < n; i++) {
      const s = sprite(lanternTex, 1.1, 0xffffff, 2.2)
      s.scale.set(0.8, 1.2, 1)
      const a = (i / n) * TAU + Math.random() * 0.5 // rng:visual
      const r0 = 1.4 + Math.random() * spread // rng:visual
      const p0 = at.clone().add(new THREE.Vector3(Math.cos(a) * r0, 0.6, Math.sin(a) * r0))
      void tweens
        .add(
          3600,
          k => {
            s.position.set(
              p0.x + Math.sin(k * 5 + i) * 0.6,
              p0.y + easeIn(k) * 9 + k * 9,
              p0.z + Math.cos(k * 4 + i) * 0.5,
            )
            s.material.opacity = Math.min(1, k * 6) * (1 - clamp((k - 0.75) / 0.25))
          },
          i * 120,
        )
        .then(() => kill(s))
    }
  }

  async function dizzy(seat: number, ms: number): Promise<void> {
    const stars = [0, 1, 2].map(() => sprite(starTex, 0.5, 0xffffff, 1.8))
    void actors.spin(seat, 1.5, 1100)
    await tweens.add(ms, k => {
      const h = actors.head(seat)
      stars.forEach((s, i) => {
        const a = k * TAU * 3 + (i / 3) * TAU
        s.position.set(h.x + Math.cos(a) * 0.7, h.y + 0.1 + Math.sin(a * 2) * 0.08, h.z + Math.sin(a) * 0.7)
        s.material.opacity = 1 - clamp((k - 0.85) / 0.15)
      })
    })
    for (const s of stars) kill(s)
  }

  async function flash(seat: number, col: number, times: number): Promise<void> {
    const s = sprite(glowTex, 3, col, 3)
    await tweens.add(times * 380, k => {
      s.position.copy(actors.head(seat)).setY(actors.head(seat).y + 1.2)
      s.material.opacity = Math.max(0, Math.sin(k * times * Math.PI))
    })
    kill(s)
  }

  async function harvest(seat: number): Promise<void> {
    const list = ctx.owned(seat)
    for (let i = 0; i < list.length; i++) {
      const lot = LOT_POS[list[i]]
      const p = new THREE.Vector3(lot.x, heightAt(lot.x, lot.z) + 0.4, lot.z)
      void tweens.wait(i * 140).then(() => {
        fx.burst(p, '#f2c75a', 24, {speed: 3, up: 4.5, life: 1.1, size: 0.36})
        fx.burst(p, '#e8c35a', 12, {speed: 4, up: 0.6, life: 0.9, size: 0.5, dust: true})
      })
    }
    await tweens.wait(Math.min(1400, 400 + list.length * 140))
  }

  async function repairs(seat: number): Promise<void> {
    const list = ctx.owned(seat)
    for (let i = 0; i < list.length; i++) {
      const lot = LOT_POS[list[i]]
      const p = new THREE.Vector3(lot.x, heightAt(lot.x, lot.z) + 1.2, lot.z)
      void tweens.wait(i * 120).then(() => {
        fx.burst(p, '#cfc6b4', 16, {speed: 2.4, up: 1.4, life: 0.9, size: 0.6, dust: true})
      })
    }
    await actors.sigh(seat)
  }

  async function petals(): Promise<void> {
    let n = 0
    const c = new THREE.Vector3()
    await tweens.add(2400, k => {
      if (k * 40 > n) {
        n++
        for (const a of actors.list) {
          if (a.out) continue
          c.copy(a.root.position)
          c.x += (Math.random() - 0.5) * 14 // rng:visual
          c.z += (Math.random() - 0.5) * 14 // rng:visual
          c.y += 9 + Math.random() * 4 // rng:visual
          fx.burst(c, n % 3 ? '#f2b23a' : '#ffd98a', 3, {speed: 0.8, up: -0.6, life: 2.6, size: 0.22, grav: 0.6})
        }
      }
    })
  }

  async function wind(seat: number): Promise<void> {
    const p = actors.pos(seat)
    fx.swirl(p.clone())
    await actors.spin(seat, 1, 700)
  }

  async function card(seat: number, id: string): Promise<void> {
    const st = standee(seat, id)
    const head = actors.head(seat)
    switch (id) {
      case 'noodle':
        void actors.cheer(seat)
        await steam(seat, 1400)
        break
      case 'osmanthus-cake':
        void actors.cheer(seat)
        fx.burst(head, '#f2b23a', 30, {speed: 3, up: 3, life: 1.4, size: 0.22, grav: 1})
        await steam(seat, 1100)
        break
      case 'moon-photo':
        await flash(seat, 0xfff6dc, 1)
        fx.burst(head, '#ffffff', 26, {speed: 4, up: 2, life: 0.7, size: 0.3})
        await actors.cheer(seat)
        break
      case 'taro':
        fx.burst(head, '#a77fb0', 20, {speed: 3, up: 3, life: 1, size: 0.3})
        await actors.cheer(seat)
        break
      case 'raft-fare':
        await actors.sigh(seat)
        break
      case 'ebike-ticket':
        await Promise.all([flash(seat, 0xff3c28, 3), actors.sigh(seat)])
        break
      case 'old-street':
        await repairs(seat)
        break
      case 'good-rain':
        carriers.rainCloud(seat, 4200)
        await actors.wave(seat, 900)
        break
      case 'song-duel':
        actors.list[seat].anim('wave')
        await notes(seat)
        actors.list[seat].anim('idle')
        break
      case 'xiuqiu':
        await xiuqiu(seat)
        break
      case 'petal-rain':
        for (const a of actors.list) if (!a.out) void actors.cheer(a.seat)
        await petals()
        break
      case 'harvest':
        void actors.cheer(seat)
        await harvest(seat)
        break
      case 'feast':
        lanterns(actors.pos(seat).clone(), ctx.calm ? 5 : 12, 3)
        await actors.wave(seat, 1400)
        break
      case 'whirlwind':
        await wind(seat)
        break
      case 'sanhua':
        await dizzy(seat, 2000)
        break
      case 'talisman':
      case 'gold-pass':
      case 'three-dice':
      case 'chess-tip':
      case 'half-coupon':
      case 'compass':
        fx.burst(head, '#ffd27a', 30, {speed: 3.4, up: 3, life: 1, size: 0.3})
        await actors.wave(seat, 900)
        break
      default:
        await actors.wave(seat, 800)
    }
    await st.close()
  }

  // ── 道具：拿到时飞进身上，用掉时在头顶亮一下炸开；新三样用掉时各有一出 ──
  async function item(seat: number, it: Item, use: boolean): Promise<void> {
    if (use && it === 'fixedDie') return pinDie(seat)
    if (use && it === 'halfRent') return foldNote(seat)
    if (use && it === 'fengshui') return luopan(seat)
    const s = sprite(picOf(ITEM_PIC[it]), 2.2, 0xffffff, 1.3)
    const halo = sprite(glowTex, 3.4, 0xffd27a, 1.8)
    ctx.follow(actors.pos(seat), 0.85)
    const place = (k: number, lift: number) => {
      const h = actors.head(seat)
      s.position.set(h.x, h.y + lift, h.z)
      halo.position.copy(s.position)
      halo.material.opacity = 0.7 * Math.sin(Math.PI * k)
    }
    if (use) {
      await tweens.add(520, k => {
        place(k, 1.6)
        s.scale.setScalar(Math.max(0.001, 2.2 * backOut(k)))
      })
      fx.burst(s.position.clone(), '#ffd27a', 46, {speed: 5, up: 3, life: 1, size: 0.34})
      await tweens.add(380, k => {
        place(1, 1.6)
        s.scale.setScalar(2.2 * (1 + k * 0.6))
        s.material.opacity = 1 - k
        halo.material.opacity = 0.8 * (1 - k)
      })
    } else {
      await tweens.add(1100, k => {
        const lift = 1.8 * (1 - clamp((k - 0.6) / 0.4))
        place(k, lift)
        s.material.rotation = Math.sin(k * 6) * 0.15
        s.scale.setScalar(
          Math.max(0.001, 2.2 * Math.min(1, backOut(Math.min(1, k * 3))) * (1 - clamp((k - 0.7) / 0.3))),
        )
      })
      fx.burst(actors.chest(seat), '#ffd27a', 24, {speed: 2.6, up: 2, life: 0.8, size: 0.26})
    }
    kill(s)
    kill(halo)
    ctx.follow(null)
  }

  // ── 棋摊指点：一颗骰在头顶翻滚，一根纸手指按住它，定住、发光 ──
  const fingerTex = bin.add(spriteTex(96, 160, drawFinger))
  async function pinDie(seat: number): Promise<void> {
    const die = ctx.die()
    die.scale.setScalar(0.001)
    group.add(die)
    const finger = sprite(fingerTex, 1, 0xffffff, 1)
    finger.scale.set(0.72, 1.2, 1)
    finger.material.opacity = 0
    const halo = sprite(glowTex, 2.4, 0xffd27a, 2)
    halo.material.opacity = 0
    ctx.follow(actors.pos(seat), 0.8)
    const lift = 1.5
    const at = () => actors.head(seat).setY(actors.head(seat).y + lift)
    const c = toCam(actors.pos(seat))
    const rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, Math.atan2(c.x, c.z), 0, 'YXZ'))
    const spinQ = new THREE.Quaternion()
    let from: THREE.Quaternion | null = null
    let pressed = false
    await tweens.add(ctx.calm ? 700 : 1300, k => {
      const p = at()
      die.position.copy(p)
      const pop = backOut(clamp(k / 0.18), 1.6) * (1 - easeIn(clamp((k - 0.86) / 0.14)))
      die.scale.setScalar(Math.max(0.001, 0.42 * pop))
      // 前半翻滚；手指落下按住后定格到正面朝人
      if (k < 0.46) {
        die.rotation.set(k * 19, k * 13, k * 7)
      } else {
        from ??= die.quaternion.clone()
        spinQ.slerpQuaternions(from, rest, easeOut(clamp((k - 0.46) / 0.12)))
        die.quaternion.copy(spinQ)
      }
      const fall = easeIn(clamp((k - 0.28) / 0.18)),
        leave = easeIn(clamp((k - 0.72) / 0.16))
      finger.position.set(p.x, p.y + 0.55 + (1 - fall) * 1.6 + leave * 1.4, p.z)
      finger.material.opacity = Math.min(fall * 3, 1) * (1 - leave)
      if (!pressed && k >= 0.46) {
        pressed = true
        fx.burst(p.clone().setY(p.y + 0.36), '#ffe6a0', ctx.calm ? 10 : 20, {
          speed: 2.4,
          up: 1.4,
          life: 0.6,
          size: 0.24,
        })
      }
      halo.position.copy(p)
      halo.material.opacity = smooth(0.46, 0.54, k) * (0.65 + 0.35 * Math.sin(k * 30)) * (1 - smooth(0.82, 0.95, k))
    })
    fx.burst(actors.chest(seat), '#ffd27a', 18, {speed: 2.4, up: 1.8, life: 0.7, size: 0.24})
    die.removeFromParent()
    kill(finger)
    kill(halo)
    ctx.follow(null)
  }

  // ── 半价帖：一张红纸帖子在胸前展开，再对折收起 ──
  const halfTex = bin.add(spriteTex(256, 360, drawHalfNote))
  const halfGeo = bin.add(new THREE.PlaneGeometry(0.9, 0.63))
  halfGeo.translate(0, 0.315, 0)
  const lowGeo = bin.add(halfGeo.clone())
  {
    // 上半张取贴图上半，下半张取下半
    const up = halfGeo.attributes.uv,
      lo = lowGeo.attributes.uv
    for (let i = 0; i < up.count; i++) {
      up.setY(i, 0.5 + up.getY(i) * 0.5)
      lo.setY(i, up.getY(i) - 0.5)
    }
    lowGeo.translate(0, -0.63, 0)
  }
  async function foldNote(seat: number): Promise<void> {
    const front = new THREE.MeshStandardMaterial({map: halfTex, roughness: 0.85, side: THREE.FrontSide})
    const back = new THREE.MeshStandardMaterial({color: '#a42c22', roughness: 0.85, side: THREE.BackSide})
    const card = new THREE.Group()
    const flap = new THREE.Group()
    flap.add(new THREE.Mesh(halfGeo, front), new THREE.Mesh(halfGeo, back))
    card.add(flap, new THREE.Mesh(lowGeo, front), new THREE.Mesh(lowGeo, back))
    const c = toCam(actors.pos(seat))
    card.rotation.y = Math.atan2(c.x, c.z)
    card.scale.setScalar(0.001)
    group.add(card)
    ctx.follow(actors.pos(seat), 0.8)
    void actors.wave(seat, 700)
    const place = () => {
      const p = actors.chest(seat)
      card.position.set(p.x + c.x * 0.9, p.y + 0.55, p.z + c.z * 0.9)
    }
    let flashed = false
    await tweens.add(ctx.calm ? 700 : 1250, k => {
      place()
      const pop = backOut(clamp(k / 0.2), 1.5)
      card.scale.setScalar(Math.max(0.001, 1.4 * pop))
      // 上半张往前翻下来盖住下半张
      flap.rotation.x = Math.PI * easeInOut(clamp((k - 0.32) / 0.28)) * 0.98
      if (!flashed && k > 0.6) {
        flashed = true
        fx.burst(card.position.clone(), '#ffd27a', 16, {speed: 2, up: 1.2, life: 0.6, size: 0.24})
      }
      // 折好了往怀里一收
      const tuck = easeIn(clamp((k - 0.75) / 0.25))
      card.position.lerp(actors.chest(seat), tuck)
      if (tuck > 0) card.scale.setScalar(Math.max(0.001, 1.4 * (1 - tuck)))
    })
    group.remove(card)
    front.dispose()
    back.dispose()
    ctx.follow(null)
  }

  // ── 风水罗盘：胸前浮起一只罗盘，指针飞转后定住；下一次拆楼先在那栋楼顶落一道光 ──
  const plateTex = bin.add(spriteTex(256, 256, drawLuopan))
  const plateGeo = bin.add(new THREE.CylinderGeometry(0.5, 0.52, 0.09, 36))
  const needleGeo = bin.add(new THREE.ConeGeometry(0.05, 0.62, 4))
  needleGeo.rotateZ(-Math.PI / 2)
  needleGeo.scale(1, 0.4, 1)
  const woodMat = bin.add(new THREE.MeshStandardMaterial({color: '#7a4a24', roughness: 0.55}))
  const plateMat = bin.add(new THREE.MeshStandardMaterial({map: plateTex, roughness: 0.6}))
  const needleMat = bin.add(new THREE.MeshStandardMaterial({color: '#b8322a', roughness: 0.4, metalness: 0.2}))
  let aim = 0
  async function luopan(seat: number): Promise<void> {
    const disc = new THREE.Group()
    const plate = new THREE.Mesh(plateGeo, [woodMat, plateMat, woodMat])
    const needle = new THREE.Mesh(needleGeo, needleMat)
    needle.position.y = 0.07
    disc.add(plate, needle)
    const c = toCam(actors.pos(seat))
    const tilt = new THREE.Group()
    tilt.rotation.order = 'YXZ'
    tilt.rotation.y = Math.atan2(c.x, c.z)
    tilt.rotation.x = 0.95
    tilt.add(disc)
    tilt.scale.setScalar(0.001)
    group.add(tilt)
    ctx.follow(actors.pos(seat), 0.8)
    actors.list[seat].anim('wave', 0.1)
    let glint = false
    const turns = TAU * 5 + 2.3
    await tweens.add(ctx.calm ? 800 : 1350, k => {
      const p = actors.chest(seat)
      tilt.position.set(p.x + c.x * 0.85, p.y + 0.35 + Math.sin(k * Math.PI) * 0.15, p.z + c.z * 0.85)
      const pop = backOut(clamp(k / 0.18), 1.5) * (1 - easeIn(clamp((k - 0.85) / 0.15)))
      tilt.scale.setScalar(Math.max(0.001, 1.25 * pop))
      // 指针：飞转、减速，过头一点再摆回来停住
      const u = clamp((k - 0.12) / 0.55)
      needle.rotation.y =
        turns * easeOut(u) + Math.sin(clamp((k - 0.67) / 0.18) * Math.PI * 2) * 0.18 * (1 - clamp((k - 0.67) / 0.18))
      if (!glint && k > 0.7) {
        glint = true
        fx.burst(tilt.position.clone(), '#ffe6a0', 18, {speed: 2.2, up: 1.6, life: 0.7, size: 0.24})
      }
    })
    actors.list[seat].anim('idle', 0.2)
    group.remove(tilt)
    ctx.follow(null)
    // 规则层紧跟着播拆楼：留 8 秒等那一拍来认领
    const mine = ++aim
    void tweens.wait(8000).then(() => {
      if (aim === mine) aim = 0
    })
  }

  /** 拆楼前：刚用过风水罗盘的话，先在那栋楼顶落一道金白光 */
  async function strike(tile: number): Promise<void> {
    if (!aim) return
    aim = 0
    const top = ctx.roof(tile)
    if (!top) return
    ctx.follow(top, 0.7)
    const sky = top.clone().setY(top.y + 0.2)
    const beam = fx.pillar(sky, '#fff1c4', 14)
    let hit = false
    await tweens.add(ctx.calm ? 400 : 720, k => {
      beam.set(Math.sin(Math.PI * clamp(k / 0.9)) * (k < 0.35 ? easeOut(k / 0.35) : 1))
      if (!hit && k > 0.3) {
        hit = true
        fx.burst(sky, '#ffe6a0', ctx.calm ? 14 : 30, {speed: 3.4, up: 2.4, life: 0.8, size: 0.3})
      }
    })
    beam.remove()
  }

  // ── 落地气氛 ──
  async function arrive(seat: number, tile: number): Promise<void> {
    const t = ctx.tiles[tile]
    const p = actors.pos(seat).clone()
    const up = p.clone().setY(p.y + 1.6)
    switch (t.id) {
      case 'shizijie':
        for (let i = 0; i < 3; i++)
          void tweens.wait(i * 160).then(() =>
            fx.burst(up.clone().add(new THREE.Vector3((i - 1) * 1.6, 1, 0)), i % 2 ? '#ffd27a' : '#ff5a3c', 18, {
              speed: 4,
              up: 3,
              life: 0.7,
              size: 0.26,
            }),
          )
        void actors.wave(seat, 900)
        return tweens.wait(500)
      case 'ludi':
        for (const c of ['#d65ca0', '#50bec8', '#f0be50'])
          fx.burst(up, c, 14, {speed: 3, up: 3.5, life: 1.2, size: 0.3})
        return tweens.wait(400)
      case 'yinziyan':
        fx.burst(up, '#e8eef6', 40, {speed: 4, up: 3, life: 1.3, size: 0.26})
        fx.burst(up, '#ffffff', 16, {speed: 6, up: 1, life: 0.6, size: 0.4})
        void actors.cheer(seat)
        return tweens.wait(500)
      case 'night-cruise':
        lanterns(p, ctx.calm ? 2 : 5, 2)
        return tweens.wait(400)
      case 'twin-pagodas':
        fx.burst(up, '#ffd27a', 20, {speed: 3, up: 4, life: 1, size: 0.3})
        fx.burst(up, '#dfe8ff', 20, {speed: 3, up: 4, life: 1, size: 0.3})
        return tweens.wait(300)
      case 'xiangbi': {
        const c = toCam(p)
        for (let i = 0; i < 10; i++) {
          const k = i / 9
          const q = p.clone().addScaledVector(c, -2 + k * 4)
          q.y += 1 + Math.sin(Math.PI * k) * 3
          void tweens
            .wait(i * 50)
            .then(() => fx.burst(q, '#dff2f2', 4, {speed: 1, up: 0, life: 0.7, size: 0.4, dust: true}))
        }
        return tweens.wait(400)
      }
      case 'mifen-mill':
        return steam(seat, 900)
      case 'sanhua':
        fx.burst(up, '#e0a64a', 18, {speed: 2, up: 3, life: 1, size: 0.24, grav: -0.5})
        return tweens.wait(300)
      case 'longji':
        fx.burst(p, '#e8c35a', 30, {speed: 5, up: 0.8, life: 1, size: 0.5, dust: true})
        return tweens.wait(300)
      case 'west-street':
        lanterns(p, 3, 1.5)
        return tweens.wait(300)
      default:
        if (t.water) {
          const w = p.clone().setY(WATER_Y + 0.15)
          fx.burst(w, '#e6f6f4', 20, {speed: 3, up: 3, life: 0.8, size: 0.3, dust: true})
          return tweens.wait(250)
        }
        if (t.kind === 'land') fx.burst(up, '#f2b23a', 10, {speed: 2, up: 2, life: 1.1, size: 0.2, grav: 0.8})
        return Promise.resolve()
    }
  }

  return {card, item, arrive, lanterns, strike}
}

export type Drama = ReturnType<typeof createDrama>

/** 纸剪手指：袖口 + 握拳，食指朝下 */
function drawFinger(g: CanvasRenderingContext2D): void {
  const shape = () => {
    g.beginPath()
    g.roundRect(26, 0, 44, 46, 6)
    g.roundRect(20, 40, 56, 50, 18)
    g.roundRect(39, 80, 17, 74, 8)
  }
  g.lineJoin = 'round'
  g.strokeStyle = '#7a5434'
  g.lineWidth = 6
  shape()
  g.stroke()
  g.fillStyle = '#f1dcbc'
  shape()
  g.fill()
  // 袖口一道朱边
  g.fillStyle = '#b8322a'
  g.fillRect(26, 30, 44, 12)
  // 指节
  g.strokeStyle = 'rgba(122,84,52,.55)'
  g.lineWidth = 2.5
  g.beginPath()
  g.moveTo(42, 112)
  g.lineTo(53, 112)
  g.moveTo(30, 66)
  g.lineTo(66, 66)
  g.stroke()
}

/** 半价帖：大红洒金纸，上半「半」下半「价」，金线框 */
function drawHalfNote(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#b8322a'
  g.fillRect(0, 0, 256, 360)
  let s = 7
  const r = () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
  g.fillStyle = 'rgba(236,200,117,.55)'
  for (let i = 0; i < 70; i++) g.fillRect(r() * 256, r() * 360, 1.5 + r() * 2.5, 1.5 + r() * 2.5)
  g.strokeStyle = '#ecc875'
  g.lineWidth = 5
  g.strokeRect(12, 12, 232, 336)
  g.lineWidth = 1.5
  g.strokeRect(22, 22, 212, 316)
  // 中线（折痕）
  g.strokeStyle = 'rgba(80,16,12,.35)'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(22, 180)
  g.lineTo(234, 180)
  g.stroke()
  g.fillStyle = '#ecc875'
  g.font = `900 118px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('半', 128, 98)
  g.fillText('价', 128, 268)
}

/** 罗盘盘面：木色底、几圈刻线、八卦方位字、中心天池 */
function drawLuopan(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#d9b77a'
  g.fillRect(0, 0, 256, 256)
  g.translate(128, 128)
  g.strokeStyle = '#4a2a16'
  for (const [rad, w] of [
    [122, 4],
    [100, 2],
    [74, 2],
    [44, 3],
  ] as const) {
    g.lineWidth = w
    g.beginPath()
    g.arc(0, 0, rad, 0, Math.PI * 2)
    g.stroke()
  }
  g.lineWidth = 1.2
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2
    g.beginPath()
    g.moveTo(Math.cos(a) * 100, Math.sin(a) * 100)
    g.lineTo(Math.cos(a) * 122, Math.sin(a) * 122)
    g.stroke()
  }
  g.fillStyle = '#2a1a10'
  g.font = `700 22px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const gua = '乾坎艮震巽离坤兑'
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2
    g.save()
    g.translate(Math.cos(a) * 87, Math.sin(a) * 87)
    g.rotate(a + Math.PI / 2)
    g.fillText(gua[i], 0, 0)
    g.restore()
  }
  g.fillStyle = '#b8322a'
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2
    g.beginPath()
    g.arc(Math.cos(a) * 59, Math.sin(a) * 59, 4, 0, Math.PI * 2)
    g.fill()
  }
  g.fillStyle = '#efe4cc'
  g.beginPath()
  g.arc(0, 0, 42, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = '#b8322a'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(-40, 0)
  g.lineTo(40, 0)
  g.moveTo(0, -40)
  g.lineTo(0, 40)
  g.stroke()
}
