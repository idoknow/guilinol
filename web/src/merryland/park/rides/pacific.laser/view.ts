/**
 * 镭射战船 V3 好莱坞级战斗特效与粒子视图（2 DC：1 个双面加色特效网格 + 1 个软光晕粒子点精灵池）。
 *
 * - 特效网格（mesh，挂作 group.children[1]，平时隐藏 0 DC / 0△）：
 *   1) 最多 16 束双层高能激光（彩色等离子外鞘 + 纯白高能芯；支持三叉齐射、太阳神 3.4× 粗穿透巨炮与直击火山核心）；
 *   2) 命中爆炸星芒 + 水平扩散电浆环；
 *   3) 最多 4 个海面自转 3D 道具（熔岩晶核 / 三叉武装棱晶 / 海神金盾 / 黄金赏金宝箱带冲天金柱）；
 *   4) 拥有海神金盾战船的环绕能量护罩 + 当前榜首船头顶 2.75m 悬浮鎏金王冠标；
 *   5) 玩家船头前 4 级动态战术锁敌引导光标（瞄中敌船或火山核心瞬变炽亮菱框）。
 * - 粒子系统（points，作为 mesh 子节点同生共隐，1 DC / 0△）：
 *   命中火花溅射、火山核心爆裂漫天金雨、涡轮冲刺蓝金尾焰、火山口上升火星、凯旋礼花雨。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { LASER_CAPACITY } from './seat.ts'
import { ISLAND_R, RANGE, SHOT_KEEP, aim, segCircle, type Battle, type BattleEvent } from './battle.ts'
import { skinById, type SkinId } from './catalog.ts'

/** 保留旧导出常量，确保向后兼容。 */
export const ROWS = { desktop: 10, mobile: 6 } as const
export const BOARD_Y = 4.3

const MAX_BEAMS = 16
const MAX_PICKUPS = 4
const SIGHT_AT = [3.2, 6.2, 9.4, 12.6] as const
const ALTAR_CORE_Y = WATER_Y + 5.25

const C = (hex: number) => new THREE.Color(hex)
const WHITE = C(0xffffff)
const COL_NPC_BEAM = C(0xff4a32)
const COL_TRIPLE = C(0x38f2d4)
const COL_OVERDRIVE = C(0xffb824)
const COL_OVERDRIVE_RED = C(0xff4818)
const COL_HIT = C(0xfff1b0)
const COL_SIGHT_ON = C(0x4aff9a)
const COL_SIGHT_VOLC = C(0xff7224)
const COL_SIGHT_OFF = C(0x9a7a42)
const COL_SHIELD = C(0x4ef5d2)
const COL_CROWN = C(0xffd84a)
const COL_CORE = C(0xff6e28)
const COL_BOUNTY = C(0xffe45c)

export interface BattleViewUpdateOpts {
  readonly dt?: number
  readonly t?: number
  readonly night?: number
  readonly skinId?: SkinId
  readonly events?: readonly BattleEvent[]
}

export interface BattleView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  readonly rows: number
  readonly dc: number
  /** 逐帧更新（兼容旧 3 参签名；传第 4 参驱动粒子与皮肤光束色）。 */
  update(b: Battle, px: number, pz: number, opts?: BattleViewUpdateOpts): void
  hide(): void
  dispose(): void
}

interface Particle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  r: number
  g: number
  b: number
  size: number
  life: number
  maxLife: number
  grav: number
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = color;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(aSize * 260.0 / max(0.6, -mv.z), 0.0, 96.0);
  }
`

const PARTICLE_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 7.5);
    float halo = exp(-r2 * 2.1) * 0.48;
    float a = (core + halo) * vAlpha;
    gl_FragColor = vec4(vColor * a, a);
    #include <colorspace_fragment>
  }
`

export function createBattleView(ctx: ModCtx, cx: number, cz: number): BattleView {
  const mobile = ctx.tier === 'mobile'
  const rows = ROWS[ctx.tier]
  const bucket = new Bucket()
  const k = new Kit(bucket).at(cx, WATER_Y + 1.0, cz)

  // ── 预分配全部动态四边形槽（严控总面数：桌面 ≤ 1.3k△，移动 ≤ 0.78k△！） ──
  // 1) 激光光束 + 命中星芒：每束 4 片（2 外鞘 + 1 纯白核心 + 1 命中交叉光/超载环）
  const beamSlots = mobile ? 10 : MAX_BEAMS
  const beam0 = vcount(bucket)
  for (let i = 0; i < beamSlots * 5; i++) k.plane(0xffffff, 0.01, 0.01, 0, 0, 0)

  // 2) 海面 3D 道具（4 个，每个 4 片：2 交叉旋转晶面 + 1 底座水平光环 + 1 垂直光柱）
  const pickup0 = vcount(bucket)
  for (let i = 0; i < MAX_PICKUPS * 4; i++) k.plane(0xffffff, 0.01, 0.01, 0, 0, 0)

  // 3) 船体海神金盾护罩（最多 4 个同时生效，每个 4 片环绕护盾面）
  const shieldSlots = mobile ? 2 : 4
  const shield0 = vcount(bucket)
  for (let i = 0; i < shieldSlots * 4; i++) k.plane(0xffffff, 0.01, 0.01, 0, 0, 0)

  // 4) 榜首 3D 悬浮鎏金王冠标（4 片交叉三叉冠）
  const crown0 = vcount(bucket)
  for (let i = 0; i < 4; i++) k.plane(0xffffff, 0.01, 0.01, 0, 0, 0)

  // 5) 玩家船头 4 级战术锁敌光轨（每级 2 片交叉菱标）
  const sight0 = vcount(bucket)
  for (let i = 0; i < SIGHT_AT.length * 2; i++) k.plane(0xffffff, 0.01, 0.01, 0, 0, 0)

  const total = vcount(bucket)
  const g = bucket.build()
  let mesh: THREE.Mesh | null = null
  let fxMat: THREE.Material | null = null

  if (g) {
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, WATER_Y + 3.0, cz), 22)
    ;(g.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    fxMat = new THREE.MeshBasicMaterial({
      name: 'pacific-laser-battle-vfx',
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    mesh = new THREE.Mesh(g, fxMat)
    mesh.name = 'pacific.laser-battle'
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.renderOrder = 5
    mesh.visible = false
  }

  // ── 软光晕粒子点精灵池（挂载为 mesh 子对象，1 DC / 0△） ──
  const maxP = mobile ? 72 : 168
  const pPos = new Float32Array(maxP * 3)
  const pCol = new Float32Array(maxP * 3)
  const pSize = new Float32Array(maxP)
  const pAlpha = new Float32Array(maxP)
  const pGeo = new THREE.BufferGeometry()
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage))
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage))
  pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage))
  pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(pAlpha, 1).setUsage(THREE.DynamicDrawUsage))
  pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, WATER_Y + 4, cz), 24)

  const pMat = new THREE.ShaderMaterial({
    name: 'pacific-laser-particles',
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
  })
  const points = new THREE.Points(pGeo, pMat)
  points.name = 'pacific.laser-particles'
  points.frustumCulled = false
  points.renderOrder = 6
  if (mesh) mesh.add(points)

  const poolP: Particle[] = Array.from({ length: maxP }, () => ({
    x: cx, y: WATER_Y - 5, z: cz, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, size: 0, life: 0, maxLife: 1, grav: 0,
  }))
  let pCursor = 0
  let pSeed = 0x51a7

  const prand = () => {
    pSeed = (Math.imul(pSeed, 1664525) + 1013904223) >>> 0
    return pSeed / 4294967296
  }

  const spawn = (
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    col: THREE.Color, size: number, life: number, grav = 5.5,
  ) => {
    const p = poolP[pCursor]!
    pCursor = (pCursor + 1) % maxP
    p.x = x; p.y = y; p.z = z
    p.vx = vx; p.vy = vy; p.vz = vz
    p.r = col.r; p.g = col.g; p.b = col.b
    p.size = size; p.life = life; p.maxLife = life; p.grav = grav
  }

  const burst = (x: number, y: number, z: number, count: number, col: THREE.Color, speed: number, size: number, life: number, grav = 6.0) => {
    const n = mobile ? Math.max(3, Math.round(count * 0.5)) : count
    for (let i = 0; i < n; i++) {
      const a = prand() * Math.PI * 2
      const sp = speed * (0.35 + prand() * 0.85)
      const vy = speed * (0.35 + prand() * 0.95)
      spawn(x, y, z, Math.cos(a) * sp, vy, Math.sin(a) * sp, col, size * (0.65 + prand() * 0.65), life * (0.6 + prand() * 0.6), grav)
    }
  }

  const pos = g ? (g.attributes.position as THREE.BufferAttribute) : null
  const col = g ? (g.attributes.color as THREE.BufferAttribute) : null
  const posArr = pos ? (pos.array as Float32Array) : null
  const colArr = col ? (col.array as Float32Array) : null

  const collapse = (from: number, n: number) => {
    if (!posArr) return
    for (let v = from; v < from + n; v++) {
      const j = v * 3
      posArr[j] = cx
      posArr[j + 1] = WATER_Y - 10
      posArr[j + 2] = cz
    }
  }
  collapse(0, total)

  const paint = (v0: number, n: number, c: THREE.Color, gain = 1) => {
    if (!colArr) return
    const r = c.r * gain
    const g2 = c.g * gain
    const b2 = c.b * gain
    for (let v = v0; v < v0 + n; v++) {
      const j = v * 3
      colArr[j] = r
      colArr[j + 1] = g2
      colArr[j + 2] = b2
    }
  }

  const quad = (
    v0: number,
    px: number, py: number, pz: number,
    qx: number, qy: number, qz: number,
    ux: number, uy: number, uz: number,
    w: number,
  ) => {
    if (!posArr) return
    const p0x = px - ux * w, p0y = py - uy * w, p0z = pz - uz * w
    const p1x = px + ux * w, p1y = py + uy * w, p1z = pz + uz * w
    const p2x = qx + ux * w, p2y = qy + uy * w, p2z = qz + uz * w
    const p3x = qx - ux * w, p3y = qy - uy * w, p3z = qz - uz * w
    const pts = [p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p0x, p0y, p0z, p2x, p2y, p2z, p3x, p3y, p3z]
    const base = v0 * 3
    for (let i = 0; i < 18; i++) posArr[base + i] = pts[i]!
  }

  const tmpC = new THREE.Color()
  const skinBeamCol = new THREE.Color(0x5cff8a)
  let prevT = 0
  let lavaAccum = 0

  return {
    mesh,
    tri: Math.round(total / 3),
    rows,
    dc: mesh ? 2 : 0,
    update(b, px, pz, opts) {
      if (!mesh || !pos || !col) return
      mesh.visible = true
      const T = b.T
      const dt = opts?.dt ?? Math.max(0, Math.min(0.08, T - prevT))
      prevT = T
      const clock = opts?.t ?? T
      const skin = skinById(opts?.skinId ?? 'totem')
      skinBeamCol.setHex(skin.palette.beam)

      // ── 1. 处理本帧事件流 -> 触发粒子爆发 ──
      if (opts?.events && opts.events.length > 0) {
        for (const ev of opts.events) {
          if (ev.type === 'hit') {
            const v = b.boats[ev.victim]
            if (v) burst(px + v.x, WATER_Y + 0.9, pz + v.z, 14, ev.boat === b.slot ? skinBeamCol : COL_HIT, 4.4, 0.34, 0.55)
          } else if (ev.type === 'overdrive') {
            const me = b.boats[ev.boat]
            if (me) burst(px + me.x + Math.sin(me.yaw) * 1.4, WATER_Y + 1.0, pz + me.z + Math.cos(me.yaw) * 1.4, 22, COL_OVERDRIVE, 6.2, 0.44, 0.65, 3.2)
          } else if (ev.type === 'volcanoHit') {
            burst(px, ALTAR_CORE_Y, pz, 14, COL_OVERDRIVE_RED, 5.2, 0.42, 0.6, 2.5)
          } else if (ev.type === 'volcanoKill') {
            burst(px, ALTAR_CORE_Y, pz, 46, COL_BOUNTY, 9.5, 0.62, 1.25, 4.2)
            burst(px, ALTAR_CORE_Y - 0.5, pz, 24, COL_OVERDRIVE_RED, 7.2, 0.55, 1.05, 3.0)
          } else if (ev.type === 'shieldBreak') {
            const v = b.boats[ev.boat]
            if (v) burst(px + v.x, WATER_Y + 1.0, pz + v.z, 18, COL_SHIELD, 5.0, 0.38, 0.55, 2.0)
          } else if (ev.type === 'pickup') {
            const v = b.boats[ev.boat]
            if (v) {
              const pc = ev.kind === 'bounty' ? COL_BOUNTY : ev.kind === 'shield' ? COL_SHIELD : ev.kind === 'triple' ? COL_TRIPLE : COL_CORE
              burst(px + v.x, WATER_Y + 0.9, pz + v.z, ev.kind === 'bounty' ? 22 : 12, pc, 4.2, 0.36, 0.65, 3.5)
            }
          } else if (ev.type === 'ram') {
            const v = b.boats[ev.victim]
            if (v) burst(px + v.x, WATER_Y + 0.5, pz + v.z, 16, WHITE, 5.2, 0.36, 0.52, 7.5)
          }
        }
      }

      // 持续环境粒子：冲刺船蓝金尾焰、火山沸腾上升火星、凯旋礼花
      if (dt > 0) {
        for (let i = 0; i < b.boats.length; i++) {
          const bt = b.boats[i]!
          if (bt.boostT > 0) {
            const fx = Math.sin(bt.yaw), fz = Math.cos(bt.yaw)
            spawn(
              px + bt.x - fx * 1.25 + (prand() - 0.5) * 0.4,
              WATER_Y + 0.42,
              pz + bt.z - fz * 1.25 + (prand() - 0.5) * 0.4,
              -fx * 2.8 + (prand() - 0.5) * 0.9,
              0.9 + prand() * 1.1,
              -fz * 2.8 + (prand() - 0.5) * 0.9,
              i === b.slot ? skinBeamCol : COL_TRIPLE,
              0.38,
              0.38,
              3.2,
            )
          }
        }
        if (b.erupting) {
          lavaAccum += dt * (mobile ? 8 : 22)
          while (lavaAccum >= 1) {
            lavaAccum -= 1
            const a = prand() * Math.PI * 2
            const r = prand() * 2.2
            spawn(
              px + Math.sin(a) * r,
              ALTAR_CORE_Y - 1.2,
              pz + Math.cos(a) * r,
              Math.sin(a) * (0.8 + prand() * 1.2),
              3.4 + prand() * 3.2,
              Math.cos(a) * (0.8 + prand() * 1.2),
              prand() < 0.5 ? COL_OVERDRIVE : COL_OVERDRIVE_RED,
              0.32 + prand() * 0.24,
              0.85 + prand() * 0.55,
              1.4,
            )
          }
        }
        if (b.phase() === 'home' && prand() < dt * (mobile ? 6 : 16)) {
          // 凯旋期在领先船周围放金色礼花粒子
          let lead = 0
          for (let i = 1; i < b.boats.length; i++) if (b.boats[i]!.score > b.boats[lead]!.score) lead = i
          const lb = b.boats[lead]!
          spawn(
            px + lb.x + (prand() - 0.5) * 1.8,
            WATER_Y + 1.8 + prand() * 1.5,
            pz + lb.z + (prand() - 0.5) * 1.8,
            (prand() - 0.5) * 2.4,
            2.2 + prand() * 2.0,
            (prand() - 0.5) * 2.4,
            COL_BOUNTY,
            0.34,
            0.75,
            3.8,
          )
        }
      }

      // 步进粒子池
      const pPosAttr = pGeo.attributes.position as THREE.BufferAttribute
      const pColAttr = pGeo.attributes.color as THREE.BufferAttribute
      const pSizeAttr = pGeo.attributes.aSize as THREE.BufferAttribute
      const pAlphaAttr = pGeo.attributes.aAlpha as THREE.BufferAttribute
      for (let i = 0; i < maxP; i++) {
        const p = poolP[i]!
        if (p.life > 0) {
          p.life = Math.max(0, p.life - dt)
          p.vy -= p.grav * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          p.z += p.vz * dt
          if (p.y < WATER_Y + 0.06) {
            p.y = WATER_Y + 0.06
            p.vy *= -0.25
            p.vx *= 0.6
            p.vz *= 0.6
          }
          const a = p.life / p.maxLife
          pPos[i * 3] = p.x; pPos[i * 3 + 1] = p.y; pPos[i * 3 + 2] = p.z
          pCol[i * 3] = p.r; pCol[i * 3 + 1] = p.g; pCol[i * 3 + 2] = p.b
          pSize[i] = p.size * (0.45 + 0.55 * a)
          pAlpha[i] = a * a
        } else {
          pAlpha[i] = 0
          pSize[i] = 0
        }
      }
      pPosAttr.needsUpdate = true
      pColAttr.needsUpdate = true
      pSizeAttr.needsUpdate = true
      pAlphaAttr.needsUpdate = true

      // ── 2. 激光光束（最多 beamSlots 条最近活光束，双层外鞘 + 纯白内核 + 命中星芒） ──
      const liveShots = b.shots
      const startShot = Math.max(0, liveShots.length - beamSlots)
      for (let slotIdx = 0; slotIdx < beamSlots; slotIdx++) {
        const v = beam0 + slotIdx * 30
        const shot = liveShots[startShot + slotIdx]
        const keep = shot?.kind === 'overdrive' ? SHOT_KEEP * 1.45 : SHOT_KEEP
        const age = shot ? (T - shot.t) / keep : 1
        if (!shot || age < 0 || age >= 1) {
          collapse(v, 30)
          continue
        }
        const fade = 1 - age
        const isOd = shot.kind === 'overdrive'
        const isVolc = shot.kind === 'volcano'
        const isTrip = shot.kind === 'triple'
        // 视图层左右双联炮口交替出射（仅视觉偏移，不改变 battle.ts 中心线命中判定）
        const shooter = b.boats[shot.from]
        let ax = px + shot.ax
        let az = pz + shot.az
        let ay = WATER_Y + 1.08
        if (shooter) {
          const syaw = shooter.yaw
          const fwdX = Math.sin(syaw)
          const fwdZ = Math.cos(syaw)
          const rightX = Math.cos(syaw)
          const rightZ = -Math.sin(syaw)
          // 普攻左右炮口交替；三叉按同帧序号分落左/中/右；超载从双炮正中汇聚轰出
          const muzzleSide = isOd
            ? 0
            : isTrip
              ? (slotIdx % 3) - 1
              : (((Math.floor(shot.t * 20) + shot.from) & 1) === 0 ? 1 : -1)
          const lat = muzzleSide * 0.25
          ax = px + shooter.x + fwdX * 1.04 + rightX * lat
          az = pz + shooter.z + fwdZ * 1.04 + rightZ * lat
          ay = WATER_Y + (isOd ? 1.06 : 1.09)
        }
        const bx = isVolc ? px : px + shot.bx
        const bz = isVolc ? pz : pz + shot.bz
        const by = isVolc ? ALTAR_CORE_Y : shot.to >= 0 ? WATER_Y + 0.88 : WATER_Y + 0.96

        const dx = bx - ax
        const dy = by - ay
        const dz = bz - az
        const L = Math.hypot(dx, dy, dz) || 1
        const sx = -dz / Math.max(0.01, Math.hypot(dx, dz))
        const sz = dx / Math.max(0.01, Math.hypot(dx, dz))

        const outerW = (isOd ? 0.38 : isTrip ? 0.11 : 0.13) * fade
        const coreW = outerW * 0.38

        // 外鞘双十字面
        quad(v, ax, ay, az, bx, by, bz, 0, 1, 0, outerW)
        quad(v + 6, ax, ay, az, bx, by, bz, sx, 0, sz, outerW)
        // 纯白高能内芯
        quad(v + 12, ax, ay, az, bx, by, bz, 0, 1, 0, coreW)

        const beamCol = isOd
          ? COL_OVERDRIVE
          : isVolc
            ? COL_OVERDRIVE_RED
            : shot.from === b.slot
              ? (isTrip ? COL_TRIPLE : skinBeamCol)
              : COL_NPC_BEAM
        const gain = (isOd ? 1.55 : shot.crit ? 1.35 : 1.1) * fade
        paint(v, 12, beamCol, gain)
        paint(v + 12, 6, WHITE, 1.45 * fade)

        // 命中爆裂交叉星芒 + 水平正交扩散冲击片
        if (shot.to >= 0 || isVolc || isOd) {
          const s = (isOd ? 1.35 : isVolc ? 1.25 : 0.78) * (0.55 + age * 0.85)
          const hGain = 1.35 * fade
          const hLen = Math.max(0.01, Math.hypot(dx, dz))
          const fx = dx / hLen
          const fz = dz / hLen
          quad(v + 18, bx, by - s, bz, bx, by + s, bz, sx, 0, sz, s * 0.58)
          quad(v + 24, bx - sx * s, by, bz - sz * s, bx + sx * s, by, bz + sz * s, fx, 0.15, fz, s * 0.58)
          paint(v + 18, 12, isOd ? COL_OVERDRIVE : COL_HIT, hGain)
        } else {
          collapse(v + 18, 12)
        }
      }

      // ── 3. 海面实体 3D 旋转道具（最多 4 个） ──
      for (let i = 0; i < MAX_PICKUPS; i++) {
        const v = pickup0 + i * 24
        const pk = b.pickups[i]
        if (!pk) {
          collapse(v, 24)
          continue
        }
        const x = px + pk.x
        const z = pz + pk.z
        const bob = Math.sin(clock * 3.8 + pk.id) * 0.14
        const y = WATER_Y + 0.92 + bob
        const ang = clock * 2.4 + pk.id * 1.3
        const c1 = Math.cos(ang), s1 = Math.sin(ang)
        const c2 = Math.cos(ang + Math.PI / 2), s2 = Math.sin(ang + Math.PI / 2)
        const sz = pk.kind === 'bounty' ? 0.54 : 0.42
        const colP =
          pk.kind === 'bounty' ? COL_BOUNTY :
          pk.kind === 'triple' ? COL_TRIPLE :
          pk.kind === 'shield' ? COL_SHIELD : COL_CORE

        // 2 片交叉旋转悬浮晶体
        quad(v, x, y - sz, z, x, y + sz, z, c1, 0, s1, sz * 0.68)
        quad(v + 6, x, y - sz, z, x, y + sz, z, c2, 0, s2, sz * 0.68)
        // 水面底座光环片
        const rr = 0.68 + 0.12 * Math.sin(clock * 5.0 + pk.id)
        quad(v + 12, x - rr, WATER_Y + 0.12, z, x + rr, WATER_Y + 0.12, z, 0, 0, 1, rr)
        // 冲天引导光柱（黄金赏金箱格外耀眼高大！）
        const colH = pk.kind === 'bounty' ? 3.8 : 1.7
        quad(v + 18, x, WATER_Y + 0.15, z, x, WATER_Y + 0.15 + colH, z, c1, 0, s1, pk.kind === 'bounty' ? 0.24 : 0.11)

        paint(v, 12, colP, 1.25)
        paint(v + 12, 6, colP, 0.72)
        paint(v + 18, 6, pk.kind === 'bounty' ? COL_BOUNTY : WHITE, pk.kind === 'bounty' ? 0.95 : 0.45)
      }

      // ── 4. 海神金盾 3D 护罩 ──
      let shUsed = 0
      for (let i = 0; i < b.boats.length && shUsed < shieldSlots; i++) {
        const bt = b.boats[i]!
        if (bt.shield <= 0) continue
        const v = shield0 + shUsed * 24
        shUsed++
        const bx = px + bt.x
        const bz = pz + bt.z
        const by = WATER_Y + 0.85
        const R = 1.32
        for (let k4 = 0; k4 < 4; k4++) {
          const a = clock * 1.8 + (k4 * Math.PI) / 2
          const nx = Math.sin(a), nz = Math.cos(a)
          const tx = nz, tz = -nx
          quad(
            v + k4 * 6,
            bx + nx * R, by - 0.46, bz + nz * R,
            bx + nx * R, by + 0.46, bz + nz * R,
            tx, 0, tz,
            0.52,
          )
        }
        paint(v, 24, COL_SHIELD, 0.88 + 0.25 * Math.sin(clock * 7.0))
      }
      if (shUsed < shieldSlots) collapse(shield0 + shUsed * 24, (shieldSlots - shUsed) * 24)

      // ── 5. 榜首 3D 悬浮鎏金王冠标 ──
      let leaderIdx = -1
      let bestVal = 0
      for (let i = 0; i < b.boats.length; i++) {
        const val = b.boats[i]!.hits * 1000 + b.boats[i]!.score
        if (val > bestVal) {
          bestVal = val
          leaderIdx = i
        }
      }
      if (leaderIdx >= 0) {
        const lb = b.boats[leaderIdx]!
        const cx2 = px + lb.x
        const cz2 = pz + lb.z
        const cy2 = WATER_Y + 2.68 + 0.10 * Math.sin(clock * 4.5)
        const ca = clock * 2.2
        const c1 = Math.cos(ca), s1 = Math.sin(ca)
        const c2 = Math.cos(ca + Math.PI / 2), s2 = Math.sin(ca + Math.PI / 2)
        // 皇冠底座环 + 三叉光尖
        quad(crown0, cx2, cy2 - 0.12, cz2, cx2, cy2 + 0.14, cz2, c1, 0, s1, 0.34)
        quad(crown0 + 6, cx2, cy2 - 0.12, cz2, cx2, cy2 + 0.14, cz2, c2, 0, s2, 0.34)
        quad(crown0 + 12, cx2, cy2 + 0.08, cz2, cx2, cy2 + 0.42, cz2, c1, 0, s1, 0.16)
        quad(crown0 + 18, cx2, cy2 + 0.08, cz2, cx2, cy2 + 0.42, cz2, c2, 0, s2, 0.16)
        paint(crown0, 24, COL_CROWN, 1.35)
      } else {
        collapse(crown0, 24)
      }

      // ── 6. 玩家船头 4 级战术锁敌引导光标 ──
      if (b.slot >= 0 && (b.phase() === 'fight' || b.phase() === 'launch')) {
        const me = b.boats[b.slot]!
        const look = b.phase() === 'fight' ? aim(b.boats, b.slot) : { to: -1, dist: RANGE }
        const fx = Math.sin(me.yaw)
        const fz = Math.cos(me.yaw)
        const onBoat = look.to >= 0
        const onVolc =
          !onBoat &&
          b.erupting &&
          b.volcanoRespawn <= 0 &&
          segCircle(me.x, me.z, me.x + fx * RANGE, me.z + fz * RANGE, ISLAND_R) !== null
        const sc = onBoat ? COL_SIGHT_ON : onVolc ? COL_SIGHT_VOLC : COL_SIGHT_OFF
        const sg = onBoat || onVolc ? 1.35 : 0.65
        for (let s = 0; s < SIGHT_AT.length; s++) {
          const d = SIGHT_AT[s]!
          const v = sight0 + s * 12
          if (d > look.dist + 0.3) {
            collapse(v, 12)
            continue
          }
          const x = px + me.x + fx * d
          const z = pz + me.z + fz * d
          const r = (onBoat || onVolc ? 0.14 : 0.09) + s * 0.025
          quad(v, x, WATER_Y + 0.92 - r, z, x, WATER_Y + 0.92 + r, z, -fz, 0, fx, r)
          quad(v + 6, x - fx * r, WATER_Y + 0.92, z - fz * r, x + fx * r, WATER_Y + 0.92, z + fz * r, -fz, 0, fx, r * 0.45)
          paint(v, 12, sc, sg)
        }
      } else {
        collapse(sight0, total - sight0)
      }

      pos.needsUpdate = true
      col.needsUpdate = true
    },
    hide() {
      if (mesh) mesh.visible = false
      for (const p of poolP) p.life = 0
      prevT = 0
      lavaAccum = 0
    },
    dispose() {
      g?.dispose()
      fxMat?.dispose()
      pGeo.dispose()
      pMat.dispose()
    },
  }
}
