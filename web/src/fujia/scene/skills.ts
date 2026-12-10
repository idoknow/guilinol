/**
 * 角色绝技亮相：头顶翻起一块漆金招牌（角色名 + 绝技名），再配一段角色自己的戏：
 * 米粉阿姐端出一碗热米粉、艄公竹篙点地荡开水纹、山歌阿妹音符飘带绕身、溶洞向导脚下开洞；
 * 另外六个角色靠身上的配饰演，见 skills-gear.ts。
 */
import * as THREE from 'three'
import {ROLES, type RoleId} from '../roles'
import type {Actors} from './actors'
import type {Fx} from './fx'
import {TILE_POS, WATER_Y, heightAt, isWaterAt} from './layout'
import {createGearSkills} from './skills-gear'
import {SERIF} from './textures'
import {type Bin, type Tweens, backOut, clamp, easeIn, easeOut, lerp, must, smooth} from './util'

export interface SkillsCtx {
  tweens: Tweens
  fx: Fx
  bin: Bin
  group: THREE.Group
  camera: THREE.PerspectiveCamera
  actors: Actors
  follow(p: THREE.Vector3 | null, near?: number): void
  calm: boolean
  /** 当前画质档 0–4 */
  tier(): number
}

const TAU = Math.PI * 2
const ground = (x: number, z: number) => Math.max(heightAt(x, z), isWaterAt(x, z) ? WATER_Y : -9)

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(must(c.getContext('2d'), '2d canvas'))
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** 顶点色按高度分段刷（竹节、青花带） */
function bandColors(g: THREE.BufferGeometry, pick: (y: number) => string): THREE.BufferGeometry {
  const p = g.attributes.position
  const c = new Float32Array(p.count * 3)
  const col = new THREE.Color()
  for (let i = 0; i < p.count; i++) {
    col.set(pick(p.getY(i)))
    c[i * 3] = col.r
    c[i * 3 + 1] = col.g
    c[i * 3 + 2] = col.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3))
  return g
}

interface Sign {
  holder: THREE.Group
  seat: number
  lift: number
}

export function createSkills(ctx: SkillsCtx) {
  const {tweens, fx, bin, group, camera, actors} = ctx
  const calm = ctx.calm
  const ms = (v: number) => (calm ? Math.round(v * 0.6) : v)

  // ── 招牌：黑漆底、双金线框、金字，左边一方朱印 ──
  const signTex = new Map<RoleId, THREE.CanvasTexture>()
  const signGeo = bin.add(new THREE.PlaneGeometry(2.7, 1.02))
  function signOf(role: RoleId): THREE.CanvasTexture {
    let t = signTex.get(role)
    if (t) return t
    const def = ROLES[role]
    t = bin.add(
      canvasTex(540, 204, g => {
        g.fillStyle = '#231812'
        g.beginPath()
        g.roundRect(4, 4, 532, 196, 14)
        g.fill()
        // 漆面细纹
        g.globalAlpha = 0.06
        g.fillStyle = '#e8c38a'
        for (let y = 10; y < 196; y += 7) g.fillRect(10, y + ((y * 13) % 5), 520, 1)
        g.globalAlpha = 1
        g.strokeStyle = '#c9a04e'
        g.lineWidth = 5
        g.beginPath()
        g.roundRect(14, 14, 512, 176, 10)
        g.stroke()
        g.lineWidth = 1.5
        g.beginPath()
        g.roundRect(24, 24, 492, 156, 6)
        g.stroke()
        // 朱印
        g.fillStyle = '#b8322a'
        g.beginPath()
        g.roundRect(46, 62, 80, 80, 6)
        g.fill()
        g.fillStyle = '#f4e6c8'
        g.font = `700 56px ${SERIF}`
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(def.name[0], 86, 104)
        // 角色名（小字）
        g.fillStyle = '#b89a62'
        g.font = `500 28px ${SERIF}`
        g.textAlign = 'left'
        g.fillText(def.name, 152, 58)
        // 绝技名（大金字，下沿一道暗边做出刻金的厚度）
        const name = def.skill.name
        const size = name.length > 4 ? 64 : 74
        g.font = `900 ${size}px ${SERIF}`
        g.fillStyle = '#6e4e1c'
        g.fillText(name, 150, 128)
        g.fillStyle = '#ecc875'
        g.fillText(name, 150, 125)
      }),
    )
    signTex.set(role, t)
    return t
  }

  const signs: Sign[] = []
  function raiseSign(seat: number, role: RoleId): {close(): Promise<void>} {
    const mat = new THREE.MeshBasicMaterial({
      map: signOf(role),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    const plate = new THREE.Mesh(signGeo, mat)
    plate.renderOrder = 20
    // 铰链在下沿：从平躺翻起来
    const hinge = new THREE.Group()
    const inner = new THREE.Group()
    plate.position.y = 0.51
    inner.add(plate)
    hinge.add(inner)
    const holder = new THREE.Group()
    holder.add(hinge)
    group.add(holder)
    const sign: Sign = {holder, seat, lift: 0.5}
    signs.push(sign)
    placeSign(sign)
    void tweens.add(ms(420), k => {
      inner.rotation.x = -Math.PI / 2 + (Math.PI / 2) * backOut(k, 1.5)
      sign.lift = lerp(0.5, 0.95, easeOut(k))
      plate.scale.setScalar(0.7 + 0.3 * easeOut(k))
    })
    return {
      async close() {
        await tweens.add(ms(260), k => {
          inner.rotation.x = (-Math.PI / 2) * easeIn(k)
          mat.opacity = 1 - smooth(0.4, 1, k)
        })
        signs.splice(signs.indexOf(sign), 1)
        holder.removeFromParent()
        mat.dispose()
      },
    }
  }
  function placeSign(s: Sign): void {
    const h = actors.head(s.seat)
    s.holder.position.set(h.x, h.y + s.lift, h.z)
    s.holder.quaternion.copy(camera.quaternion)
  }

  const toCam = (p: THREE.Vector3) => {
    const v = new THREE.Vector3(camera.position.x - p.x, 0, camera.position.z - p.z)
    return v.lengthSq() < 1e-6 ? v.set(0, 0, 1) : v.normalize()
  }
  const rightOf = (c: THREE.Vector3) => new THREE.Vector3(c.z, 0, -c.x)
  const faceCam = (o: THREE.Object3D, c: THREE.Vector3) => {
    o.rotation.y = Math.atan2(c.x, c.z)
  }

  // ═════════ 米粉：一碗热米粉端出来，冒热气 ═════════
  const bowlGeo = bin.add(
    bandColors(
      new THREE.LatheGeometry(
        [
          [0.0, 0.0],
          [0.16, 0.0],
          [0.17, 0.05],
          [0.2, 0.08],
          [0.3, 0.16],
          [0.38, 0.27],
          [0.43, 0.37],
          [0.45, 0.42],
          [0.42, 0.42],
          [0.38, 0.33],
          [0.0, 0.33],
        ].map(([x, y]) => new THREE.Vector2(x, y)),
        28,
      ),
      y => (y > 0.36 && y < 0.405 ? '#2c4d86' : y > 0.29 && y < 0.31 ? '#3a5f98' : y < 0.06 ? '#365a92' : '#f2efe6'),
    ),
  )
  const bowlMat = bin.add(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.25, metalness: 0.05}))
  const soupGeo = bin.add(new THREE.CircleGeometry(0.4, 28))
  soupGeo.rotateX(-Math.PI / 2)
  soupGeo.translate(0, 0.36, 0)
  let soupMat: THREE.MeshStandardMaterial | null = null

  async function mifen(seat: number): Promise<void> {
    soupMat ??= bin.add(new THREE.MeshStandardMaterial({map: bin.add(noodleTex()), roughness: 0.5}))
    const p = actors.pos(seat)
    const c = toCam(p)
    const at = p.clone().addScaledVector(c, 0.95).addScaledVector(rightOf(c), 0.2)
    at.y = p.y + 0.95
    const bowl = new THREE.Group()
    bowl.add(new THREE.Mesh(bowlGeo, bowlMat), new THREE.Mesh(soupGeo, soupMat))
    bowl.position.copy(at)
    bowl.rotation.x = 0.35
    faceCam(bowl, c)
    bowl.scale.setScalar(0.001)
    group.add(bowl)
    actors.list[seat].anim('wave', 0.15)
    fx.burst(at, '#fff3d6', 8, {speed: 1.4, up: 1, life: 0.5, size: 0.24, dust: true})
    let puff = 0
    const every = calm ? 140 : 80
    await tweens.add(ms(1150), k => {
      const pop = backOut(clamp(k / 0.25), 1.8)
      const out = 1 - easeIn(smooth(0.82, 1, k))
      bowl.scale.setScalar(Math.max(0.001, 1.5 * pop * out))
      bowl.position.y = at.y + Math.sin(k * TAU * 1.5) * 0.04
      const t = k * ms(1150)
      if (k > 0.18 && k < 0.85 && t > puff * every) {
        puff++
        const s = bowl.position.clone()
        s.y += 0.55
        s.x += (Math.random() - 0.5) * 0.4 // rng:visual
        s.z += (Math.random() - 0.5) * 0.4 // rng:visual
        fx.burst(s, '#ffffff', 2, {speed: 0.25, up: 1.5, life: 1.3, size: 0.55, dust: true, grav: -0.4})
      }
    })
    actors.list[seat].anim('idle', 0.2)
    bowl.removeFromParent()
  }

  // ═════════ 竹筏：竹篙往地上一点，水纹一圈圈荡开 ═════════
  const poleGeo = bin.add(
    bandColors(new THREE.CylinderGeometry(0.035, 0.05, 3.4, 6, 28), y =>
      ((y + 1.7) % 0.55) / 0.55 < 0.07 ? '#6f6236' : '#a7955a',
    ),
  )
  poleGeo.translate(0, 1.7, 0)
  const poleMat = bin.add(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.6}))
  const rippleGeo = bin.add(new THREE.RingGeometry(0.9, 1, 48))
  rippleGeo.rotateX(-Math.PI / 2)

  function ripple(at: THREE.Vector3, delay: number, water: boolean): Promise<void> {
    const mat = new THREE.MeshBasicMaterial({
      color: water ? '#d8f3ee' : '#efe2c4',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: water ? THREE.AdditiveBlending : THREE.NormalBlending,
    })
    const m = new THREE.Mesh(rippleGeo, mat)
    m.position.copy(at)
    m.visible = false
    group.add(m)
    return tweens
      .add(
        ms(900),
        k => {
          m.visible = true
          m.scale.setScalar(0.3 + easeOut(k) * 2.9)
          mat.opacity = (water ? 0.75 : 0.5) * (1 - k) * smooth(0, 0.08, k)
        },
        delay,
      )
      .then(() => {
        m.removeFromParent()
        mat.dispose()
      })
  }

  async function raft(seat: number): Promise<void> {
    const a = actors.list[seat]
    const p = actors.pos(seat)
    const c = toCam(p)
    const r = rightOf(c)
    const tip = p.clone().addScaledVector(r, 0.75).addScaledVector(c, 0.35)
    tip.y = a.water ? WATER_Y + 0.04 : ground(tip.x, tip.z) + 0.04
    const pole = new THREE.Mesh(poleGeo, poleMat)
    pole.castShadow = true
    const pivot = new THREE.Group()
    pivot.add(pole)
    pivot.position.copy(tip)
    faceCam(pivot, c)
    pivot.scale.setScalar(0.001)
    group.add(pivot)
    a.anim('wave', 0.1)
    const lift = 0.9
    let hit = false
    const rings: Promise<void>[] = []
    await tweens.add(ms(1050), k => {
      // 举起 → 往下一戳 → 拔起收走
      const show = easeOut(clamp(k / 0.2)) * (1 - easeIn(smooth(0.82, 1, k)))
      pivot.scale.setScalar(Math.max(0.001, show))
      const down = smooth(0.25, 0.42, k) * (1 - smooth(0.6, 0.85, k) * 0.7)
      pivot.position.y = tip.y + lift * (1 - down)
      pivot.rotation.z = -0.32 + down * 0.1
      if (!hit && k > 0.42) {
        hit = true
        const water = a.water || isWaterAt(tip.x, tip.z)
        for (let i = 0; i < (calm ? 2 : 3); i++) rings.push(ripple(tip, i * ms(170), water))
        if (water) fx.burst(tip, '#e6f6f4', calm ? 8 : 16, {speed: 2.2, up: 2.4, life: 0.7, size: 0.26, dust: true})
        else fx.burst(tip, '#cfc2a2', 12, {speed: 2, up: 0.8, life: 0.6, size: 0.4, dust: true, grav: 2})
      }
    })
    a.anim('idle', 0.2)
    pivot.removeFromParent()
    await Promise.all(rings)
  }

  // ═════════ 山歌：音符和两条飘带绕身飞起 ═════════
  const noteTex = bin.add(
    canvasTex(96, 96, g => {
      g.font = `900 80px ${SERIF}`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = '#fff4dc'
      g.fillText('♪', 48, 52)
    }),
  )
  const ribbonGeo = bin.add(helixRibbon())
  async function singer(seat: number): Promise<void> {
    const a = actors.list[seat]
    a.anim('wave', 0.1)
    const spin = new THREE.Group()
    spin.position.copy(actors.pos(seat))
    group.add(spin)
    const mats = ['#c8402c', '#d9a441'].map(
      c =>
        new THREE.MeshStandardMaterial({
          color: c,
          side: THREE.DoubleSide,
          roughness: 0.6,
          transparent: true,
          emissive: new THREE.Color(c).multiplyScalar(0.25),
        }),
    )
    const ribbons = mats.map((m, i) => {
      const r = new THREE.Mesh(ribbonGeo, m)
      r.rotation.y = i * Math.PI
      spin.add(r)
      return r
    })
    const all = must(ribbonGeo.index, 'ribbon index').count
    const n = calm ? 3 : 6
    const notes = Array.from({length: n}, (_, i) => {
      const m = new THREE.SpriteMaterial({
        map: noteTex,
        color: new THREE.Color(['#ffd27a', '#ffb08a', '#fff4dc'][i % 3]).multiplyScalar(1.4),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        opacity: 0,
      })
      const s = new THREE.Sprite(m)
      s.scale.setScalar(0.55)
      group.add(s)
      return s
    })
    await tweens.add(ms(1250), k => {
      spin.position.copy(actors.pos(seat))
      spin.rotation.y = easeOut(k) * TAU * 1.2
      const grow = easeOut(clamp(k / 0.55))
      for (const r of ribbons) r.geometry.setDrawRange(0, Math.ceil((all * grow) / 6) * 6)
      for (const m of mats) m.opacity = 1 - smooth(0.75, 1, k)
      const base = actors.chest(seat)
      notes.forEach((s, i) => {
        const u = clamp((k - i * 0.07) / 0.7)
        const ang = u * TAU * 1.4 + (i / n) * TAU
        const rad = 0.8 + u * 0.5
        s.position.set(base.x + Math.cos(ang) * rad, base.y - 0.4 + u * 2.6, base.z + Math.sin(ang) * rad)
        s.material.opacity = smooth(0, 0.12, u) * (1 - smooth(0.7, 1, u))
        s.material.rotation = Math.sin(u * 9 + i) * 0.35
      })
    })
    a.anim('idle', 0.2)
    spin.removeFromParent()
    for (const m of mats) m.dispose()
    for (const s of notes) {
      s.removeFromParent()
      s.material.dispose()
    }
  }

  // ═════════ 溶洞：脚下开一个发光的岩洞口 ═════════
  const holeGeo = bin.add(new THREE.CircleGeometry(1.05, 28))
  holeGeo.rotateX(-Math.PI / 2)
  const holeMat = bin.add(new THREE.MeshBasicMaterial({color: '#0d0907'}))
  const rimGeo = bin.add(new THREE.TorusGeometry(1.12, 0.16, 6, 28))
  rimGeo.rotateX(Math.PI / 2)
  const rimMat = bin.add(new THREE.MeshStandardMaterial({color: '#857b6c', roughness: 0.95, flatShading: true}))
  const glowTex = bin.add(
    canvasTex(128, 128, g => {
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64)
      grd.addColorStop(0, 'rgba(255,255,255,1)')
      grd.addColorStop(0.45, 'rgba(255,255,255,.4)')
      grd.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grd
      g.fillRect(0, 0, 128, 128)
    }),
  )
  async function cave(seat: number, target?: number): Promise<void> {
    const p = actors.pos(seat).clone()
    const g = new THREE.Group()
    g.position.set(p.x, p.y + 0.03, p.z)
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: new THREE.Color('#ffb85a').multiplyScalar(1.8),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    })
    const glow = new THREE.Mesh(holeGeo, glowMat)
    glow.position.y = 0.02
    glow.scale.setScalar(0.9)
    g.add(new THREE.Mesh(holeGeo, holeMat), new THREE.Mesh(rimGeo, rimMat), glow)
    g.scale.setScalar(0.001)
    group.add(g)
    fx.burst(p, '#8a8070', calm ? 8 : 16, {speed: 2.4, up: 1.2, life: 0.7, size: 0.4, dust: true, grav: 3})
    const beam = ctx.tier() >= 3 ? null : fx.pillar(p.clone(), '#ffcf8a', 6)
    if (target !== undefined && TILE_POS[target]) {
      const t = TILE_POS[target]
      const q = new THREE.Vector3(t.x, ground(t.x, t.z) + 0.6, t.z)
      void tweens.wait(ms(420)).then(() => fx.burst(q, '#ffd98a', 14, {speed: 1.4, up: 2.4, life: 1, size: 0.28}))
    }
    await tweens.add(ms(1100), k => {
      const open = backOut(clamp(k / 0.3), 1.3) * (1 - easeIn(smooth(0.8, 1, k)))
      g.scale.setScalar(Math.max(0.001, open))
      glowMat.opacity = smooth(0.15, 0.4, k) * (0.75 + 0.25 * Math.sin(k * 18)) * (1 - smooth(0.7, 0.95, k))
      beam?.set(Math.sin(Math.PI * smooth(0.15, 0.9, k)) * 0.8)
    })
    beam?.remove()
    g.removeFromParent()
    glowMat.dispose()
  }

  const gearSkills = createGearSkills({...ctx, ms})

  // ═════════ 总入口 ═════════
  async function skill(seat: number, role: RoleId, target?: number): Promise<void> {
    const a = actors.list[seat]
    if (!a || a.out) return
    ctx.follow(actors.pos(seat), 0.75)
    const sign = raiseSign(seat, role)
    await tweens.wait(ms(220))
    switch (role) {
      case 'mifen':
        await mifen(seat)
        break
      case 'raft':
        await raft(seat)
        break
      case 'singer':
        await singer(seat)
        break
      case 'cave':
        await cave(seat, target)
        break
      case 'keeper':
      case 'ball':
      case 'cormorant':
        await gearSkills[role](seat, target)
        break
      case 'carpenter':
        await gearSkills.carpenter(seat, target)
        break
      case 'doctor':
      case 'oracle':
        await gearSkills[role](seat)
        break
    }
    await sign.close()
    ctx.follow(null)
  }

  // ═════════ 每帧 ═════════
  function update(_dt: number): void {
    for (const s of signs) placeSign(s)
  }

  function dispose(): void {
    for (const s of signs) s.holder.removeFromParent()
    signs.length = 0
  }

  return {skill, update, dispose}
}

export type Skills = ReturnType<typeof createSkills>

/** 两圈螺旋飘带：从脚边绕上去，drawRange 按顺序展开 */
function helixRibbon(): THREE.BufferGeometry {
  const seg = 72
  const pos: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= seg; i++) {
    const t = i / seg
    const a = t * TAU * 1.6
    const rad = 0.75 + Math.sin(t * Math.PI) * 0.15
    const y = 0.2 + t * 2.3
    const w = 0.07 + Math.sin(t * Math.PI) * 0.05
    const x = Math.cos(a) * rad,
      z = Math.sin(a) * rad
    pos.push(x, y - w, z, x, y + w, z)
    if (i < seg) {
      const k = i * 2
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** 一碗桂林米粉：卤水汤、米白粉条、葱花、酸豆角、红辣椒、花生、卤肉片 */
function noodleTex(): THREE.CanvasTexture {
  return canvasTex(128, 128, g => {
    let s = 17
    const r = () => {
      s = (s * 16807) % 2147483647
      return s / 2147483647
    }
    g.fillStyle = '#b77a35'
    g.beginPath()
    g.arc(64, 64, 64, 0, TAU)
    g.fill()
    g.strokeStyle = '#f2ead4'
    g.lineWidth = 3.5
    g.lineCap = 'round'
    for (let i = 0; i < 26; i++) {
      const y = 22 + r() * 84
      g.beginPath()
      g.moveTo(14 + r() * 10, y)
      g.bezierCurveTo(44, y - 14 + r() * 28, 84, y - 14 + r() * 28, 114 - r() * 10, y + (r() - 0.5) * 12)
      g.stroke()
    }
    // 卤肉片
    for (let i = 0; i < 4; i++) {
      g.save()
      g.translate(40 + r() * 50, 36 + r() * 50)
      g.rotate(r() * 3)
      g.fillStyle = '#8a4a2a'
      g.fillRect(-12, -7, 24, 14)
      g.fillStyle = '#c98a5a'
      g.fillRect(-12, -7, 24, 3)
      g.restore()
    }
    const dots = (n: number, c: string, rr: number) => {
      g.fillStyle = c
      for (let i = 0; i < n; i++) {
        g.beginPath()
        g.arc(20 + r() * 88, 20 + r() * 88, rr * (0.7 + r() * 0.6), 0, TAU)
        g.fill()
      }
    }
    dots(22, '#5f9a3a', 3)
    dots(10, '#8a9a3a', 3.5)
    dots(8, '#c8402c', 2.6)
    dots(9, '#c89a5a', 3.2)
  })
}
