/**
 * 镭射战船 `pacific.laser`（南太平洋）项目插件。
 *
 * V1：西岸弧形浮桥、航标试射柱（彩蛋「航标回信」）、出口照片夹，合一个 cutout 网格。
 * V2 对战（12-05，./battle.ts 纯逻辑 + ./view.ts 场景件）：玩家本班乘坐段接住 F 与输入轴——WASD / 摇杆开自己那条船，
 * 对准别的船按 F 开炮；空船 NPC 驾驶也开炮；岛顶灯笼匾计分；回港后 landed 起让出 busy 与轴，结算 toast + 第一名记「舰长」。
 * 船体位姿经 seat.ts laserHelm 交给片区 laserPose（座位、乘客、船体网格同一处读），不在本班乘坐段一律照旧绕岛。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight, WATER_Y } from '../../terrain.ts'
import { rect, sweep } from '../../lands/pacific/track.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { berthAngle, LASER_CAPACITY, LASER_FLEET, LASER_RADIUS, laserHelm } from './seat.ts'
import { bgBoatAt, createBattle, FIRE_T, type Battle } from './battle.ts'
import { createBattleView } from './view.ts'
import flow from './flow.ts'

export const RIDE_ID = 'pacific.laser'
export const ACH_ID = 'merryland.laser.captain'
/** 乘坐中要轴时按键提示的动作词。 */
export const STEER_WORD = '开船'

const pool = MLD_SITES.laserPool
// 牌坊东侧路肩，避开队列与牌坊正前方的通道。
const signal = { x: 85.6, z: 95.1 }
const photo = { x: 93.8, z: 84.8, kind: 'photo' }
const signalColors = [0x2aff6a, 0xffda39, 0xff4a32]

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  // 西岸弧形浮桥：八个泊位沿外圈排开，踏面与原木台齐平。
  const arc: THREE.Vector3[] = []
  const pierRadius = LASER_RADIUS + 2.4
  for (let i = 0; i <= LASER_CAPACITY; i++) {
    const a = berthAngle(i - 0.5)
    arc.push(new THREE.Vector3(pool.x + pierRadius * Math.sin(a), WATER_Y, pool.z + pierRadius * Math.cos(a)))
  }
  k.geo(0x97643e, sweep(arc, rect(-1.25, 1.25, 0.71, 0.89)), 0, 0, 0)

  // 航标式试射柱与照片夹，使用与黄艇一致的黄黑色带。
  const post = k.at(signal.x, groundHeight(signal.x, signal.z), signal.z)
  post.cyl(0x805337, 0.24, 0.18, 1.35, 6)
  post.cyl(0xefbd35, 0.24, 0.23, 0.14, 6, 0, 0.85)
  post.cyl(0x343436, 0.21, 0.21, 0.16, 6, 0, 1.35)
  const rack = k.at(photo.x, groundHeight(photo.x, photo.z), photo.z, -0.45)
  rack.block(0x774832, 0.18, 1.2, 0.18)
  rack.box(0xeebf47, 0.82, 0.54, 0.08, 0, 1.25, 0)
  rack.box(0xfff1c9, 0.28, 0.36, 0.03, 0, 1.25, 0.05, 0, 0, -0.1)

  // 两只信号灯连续写在合并几何末尾，互动只更新灯珠顶点色。
  const firstLamp = bucket.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  post.ball(signalColors[0], 0.21, 0, 1.68, 0, mobile ? 5 : 8, 4)
  k.ball(signalColors[0], 0.42, pool.x, WATER_Y + 3.55, pool.z, mobile ? 6 : 8, 5)
  const geo = bucket.build()!
  const mesh = new THREE.Mesh(geo, ctx.toon.slot('cutout', geo))
  const group = new THREE.Group()
  group.add(mesh)
  // V2 对战件：平时隐藏
  const view = createBattleView(ctx, pool.x, pool.z)
  if (view.mesh) group.add(view.mesh)
  group.userData.exitHook = photo
  group.userData.easterEgg = { ...signal, kind: 'target-salute' }
  group.userData.budget = { dc: 1, tri: geo.attributes.position.count / 3, battle: { dc: view.mesh ? 1 : 0, tri: view.tri } }
  const colors = geo.getAttribute('color') as THREE.BufferAttribute
  let phase = 0
  let toast: string | null = null
  const setPhase = (next: number) => {
    phase = next
    const color = new THREE.Color(signalColors[next])
    for (let i = firstLamp; i < colors.count; i++) colors.setXYZ(i, color.r, color.g, color.b)
    colors.needsUpdate = true
  }
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - signal.x, ctx.player.z - signal.z) <= 2
  const visibility = () => {
    group.visible = Math.hypot(ctx.player.x - flow.stationBox.x, ctx.player.z - flow.stationBox.z) <= (mobile ? 40 : 70)
  }
  visibility()

  // ── V2 对战 ──
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  const fleet = LASER_FLEET[ctx.tier]
  let battle: Battle | null = null
  let axisX = 0
  let axisY = 0
  let clock = 0
  let rounds = 0
  let last: { hits: number; rank: number; captain: boolean } | null = null
  const M = new THREE.Matrix4()
  const riding = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  /** 船体位姿（片区 laserPose 经 laserHelm 来问）：对战坐标 + 池心，水上起伏随航行，停稳时归零（与绕岛终点同位姿）。 */
  const helmPose = (i: number, out: THREE.Matrix4): boolean => {
    if (!battle) return false
    if (i >= LASER_CAPACITY) {
      // 背景艇：照绕岛式子开，只把半径收到贴岛（tight 0 时与 laserPose 逐位一致）
      const g = bgBoatAt(clock, i, fleet, battle.tight())
      out.makeRotationY(g.yaw)
      out.multiply(M.makeRotationX(0.018 * Math.sin(clock + i)))
      out.setPosition(pool.x + g.x, WATER_Y + 0.05 + 0.025 * Math.sin(2 * clock + i), pool.z + g.z)
      return true
    }
    const b = battle.boats[i]
    if (!b) return false
    const ph = battle.phase()
    const k = ph === 'still' ? 0 : ph === 'home' ? 1 - (battle.T - battle.homeT) / (battle.arriveT - battle.homeT) : Math.min(1, battle.T / 1.5)
    const wob = b.wob * 0.14 * Math.sin(battle.T * 15 + i)
    out.makeRotationY(b.yaw)
    out.multiply(M.makeRotationZ(wob))
    out.multiply(M.makeRotationX(k * 0.018 * Math.sin(clock + i)))
    out.setPosition(pool.x + b.x, WATER_Y + 0.05 + k * 0.025 * Math.sin(2 * clock + i), pool.z + b.z)
    return true
  }
  const endBattle = () => {
    if (!battle) return
    const res = battle.result()
    last = res
    if (res.captain) link.achievement(ACH_ID)
    toast = `命中 ${res.hits} · 第 ${res.rank} 名${res.captain ? ' · 舰长' : ''}`
    battle = null
    if (laserHelm.pose === helmPose) laserHelm.pose = null
    view.hide()
    axisX = axisY = 0
  }
  const steering = () => !!battle && riding() && (battle.phase() === 'launch' || battle.phase() === 'fight')
  /** 对战状态（验收 / Agent 探针用，只读）。 */
  const battleState = () => {
    const b = battle
    return {
      on: !!b, rounds, T: b ? +b.T.toFixed(2) : 0, phase: b?.phase() ?? null, slot: b?.slot ?? -1,
      hits: b ? b.boats.map(x => x.hits) : null, rank: b && b.slot >= 0 ? b.rank(b.slot) : null,
      me: b && b.slot >= 0 ? { x: +b.boats[b.slot].x.toFixed(2), z: +b.boats[b.slot].z.toFixed(2), yaw: +b.boats[b.slot].yaw.toFixed(3) } : null,
      boats: b ? b.boats.map(x => [+x.x.toFixed(2), +x.z.toFixed(2)]) : null,
      shots: b?.shots.length ?? 0, axis: [axisX, axisY], steer: steering(), last, visible: view.mesh?.visible ?? false,
      budget: { dc: view.mesh ? 1 : 0, tri: view.tri },
    }
  }
  group.userData.battleState = battleState
  const verify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()
  if (verify) (globalThis as Record<string, unknown>).__mldLaser = { battleState }

  return {
    group,
    busy: riding,
    steer: () => (steering() ? STEER_WORD : null),
    axis(x, y) {
      axisX = x
      axisY = y
    },
    hud() {
      if (riding()) {
        const b = battle
        if (!b) return { prompt: '开出码头，准备开炮', act: '开炮' }
        const me = b.slot >= 0 ? b.boats[b.slot] : null
        const score = me ? `中 ${me.hits} · 第 ${b.rank(b.slot)} 名` : ''
        const ph = b.phase()
        if (ph === 'launch') return { prompt: '开出码头，准备开炮', act: '开炮' }
        if (ph === 'home' || ph === 'still') return { prompt: `收船回码头 · ${score}`, act: '开炮' }
        if (me && me.stun > 0) return { prompt: `被打中了 · ${score}`, act: '开炮' }
        return { prompt: b.T < FIRE_T + 4 && me?.hits === 0 ? '对准别的船，按 F 开炮' : `F 开炮 · ${score}`, act: '开炮' }
      }
      return near() ? { prompt: '镭射靶灯', act: '试射' } : null
    },
    interact() {
      if (riding()) {
        // 乘坐段 F 全归开炮（冷却中 / 回港时按了也接住，免得落回乘坐流程）
        battle?.fire()
        return true
      }
      if (!near()) return false
      setPhase((phase + 1) % signalColors.length)
      toast = '靶岛亮起了同色回信。'
      return true
    },
    step(dt, t) {
      clock = t
      visibility()
      if (riding()) {
        if (!battle) {
          const r = ctx.ride!()
          battle = createBattle({ slot: Math.max(0, Math.min(LASER_CAPACITY - 1, r.slot | 0)), fleet, seed: (rounds + 1) * 7919 + (r.slot | 0) })
          rounds++
          laserHelm.pose = helmPose
        }
        battle.step(dt, t, steering() ? { x: axisX, y: axisY } : { x: 0, y: 0 })
        view.update(battle, pool.x, pool.z)
      } else if (battle) endBattle()
    },
    takeToast() {
      const message = toast
      toast = null
      return message
    },
    reset() {
      setPhase(0)
      toast = null
      battle = null
      if (laserHelm.pose === helmPose) laserHelm.pose = null
      view.hide()
    },
    dispose() {
      if (laserHelm.pose === helmPose) laserHelm.pose = null
      geo.dispose()
      view.dispose()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
