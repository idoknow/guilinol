/**
 * 极限旋转 `china.spin`（欢乐中国城）项目插件（12-10 重做）。
 *
 * 照真设备做：一台 24 座朝外的大摆锤（车盘 + 摆臂 + A 字架画在 lands/china/rides.ts extremeSpin，时钟 spec.ts spinState）。
 * 1. 停稳才上下：rideMovingHook 挂 gameplay.ts spinMoving —— 刹停后到下一趟起摆前 4 s 是上客窗，车在甩时玩家 / NPC 都在台上等；
 *    乘坐段 = 整趟摆完（约 84 s），落地 1.5 s 自动松压杠起身。
 * 2. 骑手本人（./rider.ts）：借玩家角色坐进座位随摆随转；F（触屏互动键）切「握杠 / 举手」，大摆时举手计秒。
 * 3. 车上抓拍：满摆顶点里挑骑手外向最平、离地最高的一个，倒数三声后快门 → 横版票根（photo/ticket-api.ts），
 *    票面写快门那一刻的手、摆角和本趟举手秒数；只记进票根册，不在甩的时候弹窗。
 * 4. 声音（./audio.ts）：开机铃、压杠气缸、过最低点风声、抓拍倒数与快门、不倒翁铜铃；尖叫走园区声景（spec.ts SPIN_SCREAM_ID）。
 * 5. 场边（./props.ts）：重檐花伞廊、出口「极限留影」取相车、陪转不倒翁（拨一下晃、连拨三下转晕，纯彩蛋不发东西）。
 *
 * 不卖座位、不发券、不打分：没有付费档、G 值面板、能量条、胆王榜、海报弹窗（12-10 投诉清单）。
 * 镜头：乘坐默认环绕、吊在骑手正前方回看（能看见自己举手），C 切第一视角（角色藏起来，免得眼前一团头发）。
 */
import * as THREE from 'three'
import {MLD_SITES, type MldObstacle} from '../../../contract.ts'
import {insideObstacle, isWater} from '../../../collision.ts'
import {Bucket, Kit} from '../../../kit.ts'
import {requestTicket} from '../../../photo/ticket-api.ts'
import {getPathQuery} from '../../core/paths.ts'
import {pathEdgeDist} from '../../dress/queue-maze.ts'
import {SPIN_RIG, spinState} from '../../lands/china/spec.ts'
import type {ModCtx, ModInstance, ModToast, ParkMod} from '../../mods/host.ts'
import {rideMovingHook} from '../../play/ride-flow.ts'
import {groundHeight} from '../../terrain.ts'
import {createSpinAudio} from './audio.ts'
import flow from './flow.ts'
import {
  SHOT_TITLE,
  SPIN_BELL_LEAD,
  SPIN_BOARD_CLOSE,
  SPIN_START,
  SPIN_STOP,
  createSpinRideTally,
  pickShot,
  shotCount,
  shotDue,
  shotLine,
  shotPeaks,
  shotStamp,
  spinBoardWait,
  spinMoving,
  spinTau,
} from './gameplay.ts'
import {spinRideKeys, spinRidePrompt} from './hud.ts'
import {
  DIZZY_S,
  MOD_LABEL,
  PUSH_CHAIN_S,
  RIDE_ID,
  SPIN_C,
  SPIN_ROT,
  TILT_K,
  deriveArch,
  deriveExitGate,
  dizzy,
  pickCart,
  pickParasols,
  pickTumbler,
  pushTilt,
  type PlaceCtx,
  type XZ,
} from './layout.ts'
import {
  PLINTH_H,
  SPIN_PAL,
  createPropSignMesh,
  drawParasolCorridor,
  drawPhotoStageCart,
  drawTumblerPlinth,
} from './props.ts'
import {createSpinRider, type SpinRider} from './rider.ts'
import {spinNpcWalk, spinOrbitYaw, spinUnseatPath} from './seat.ts'

const HIDE_M = {desktop: 72, mobile: 42} as const
const PUSH_M = 2.05
/** 环绕臂长（m）：骑手正前方这么远回看，车盘、摆臂在身后。 */
const ORBIT_M = 5.5
/** 落地多久自动松压杠起身（s）。 */
const AUTO_UNSEAT_S = 1.5
/** 快门前后强制显示角色（第一视角也拍得到自己）。 */
const SHOT_HOLD_S = 0.9
/** 风声：摆速占满摆最大摆速的比例；满摆角速度峰值 = maxPhi · 2π / 10.6。 */
const PEAK_W = (SPIN_RIG.maxPhi * Math.PI * 2) / 10.6

/** 陪转不倒翁配色（本文件在 no-blocky.test.mjs 白名单，SKIN 只给玩偶圆脸）。 */
const SKIN = 0xf3d2b4
const ROBE = 0xc8262a
const LACQUER = 0xb52a24
const GOLD = 0xd9a53f
const GOLD_HI = 0xf4cc68
const JADE = 0x1b6d54
const INK = 0x241f24

/** 不倒翁本体（k 原点 = 圆底着地点，正脸朝 +z）：锦袍圆身 + 云肩 + 玉带 + 瓷白脸 + 双翅冠。 */
function drawTumbler(k: Kit, mobile: boolean): void {
  const w = mobile ? 6 : 8
  k.ball(ROBE, 0.34, 0, 0.33, 0, w, mobile ? 4 : 6, 0.94)
  k.ball(GOLD, 0.355, 0, 0.36, 0, w, 2, 0.14)
  k.ball(JADE, 0.345, 0, 0.43, 0, w, 2, 0.12)
  k.cone(GOLD_HI, 0.28, 0.12, w, 0, 0.56, 0)
  if (!mobile) k.ball(GOLD_HI, 0.06, 0, 0.45, 0.31, 6, 4, 1, 1, 0.4)
  k.ball(SKIN, 0.205, 0, 0.77, 0, w, mobile ? 4 : 5)
  k.box(INK, 0.055, 0.042, 0.02, -0.072, 0.8, 0.195)
  k.box(INK, 0.055, 0.042, 0.02, 0.072, 0.8, 0.195)
  if (!mobile) {
    k.box(LACQUER, 0.1, 0.028, 0.02, 0, 0.71, 0.195)
    k.ball(0xe46b66, 0.032, -0.115, 0.74, 0.175, 5, 3)
    k.ball(0xe46b66, 0.032, 0.115, 0.74, 0.175, 5, 3)
  }
  k.cyl(GOLD, 0.17, 0.15, 0.11, 6, 0, 0.91, 0)
  k.cone(GOLD_HI, 0.15, 0.2, 6, 0, 1.02, 0)
  k.ball(ROBE, 0.055, 0, 1.21, 0, 5, 3)
  for (const sx of [-1, 1]) {
    k.box(GOLD_HI, 0.22, 0.055, 0.03, sx * 0.2, 0.98, -0.02, 0, 0, sx * 0.28)
    k.box(SPIN_PAL.lacquer, 0.08, 0.04, 0.035, sx * 0.3, 1.02, -0.02, 0, 0, sx * 0.35)
  }
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** 环绕首选角的现役来源（挂着的实例；flow 配置是模块级，经它取到骑手座位）。 */
let liveOrbit: ((t: number) => number | null) | null = null

/** tau 从 a 走到 b（同一帧前后，可能跨周期）时是否经过 x。 */
function crossed(a: number, b: number, x: number): boolean {
  return a <= b ? a < x && x <= b : a < x || x <= b
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const pc: PlaceCtx = {
    edgeDist,
    blocked: (x, z, r) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null,
    water: isWater,
  }
  const arch = deriveArch(ctx.extra)
  const gate = deriveExitGate(ctx.extra)
  const sb = new Bucket()
  const k = new Kit(sb)
  const lb = new Bucket()
  const lit = new Kit(lb)

  const tumbler = arch ? pickTumbler(pc, arch) : null
  if (tumbler) {
    drawTumblerPlinth(k, lit, tumbler, mobile)
    own.push({kind: 'circle', x: tumbler.x, z: tumbler.z, r: 0.65, label: MOD_LABEL})
  }

  const parasols = pickParasols(ctx.extra, pc, mobile ? 3 : 6)
  for (const s of parasols) {
    drawParasolCorridor(k, lit, s, mobile)
    own.push({kind: 'circle', x: s.x, z: s.z, r: 0.34, label: MOD_LABEL})
  }

  const cart = gate ? pickCart(pc, gate, tumbler ? [[tumbler.x, tumbler.z]] : []) : null
  if (cart) own.push(drawPhotoStageCart(k, lit, cart, mobile))

  // 不倒翁顶点放最后（逐帧改写，0 额外 DC）
  const top = tumbler
    ? new THREE.Vector3(tumbler.x, groundHeight(tumbler.x, tumbler.z) + PLINTH_H + 0.02, tumbler.z)
    : null
  const tv0 = vcount(sb)
  if (top) drawTumbler(k.at(top.x, top.y, top.z), mobile)
  const tv1 = vcount(sb)
  const staticTri = Math.round((tv1 + vcount(lb)) / 3)

  const group = new THREE.Group()
  const meshes: THREE.Mesh[] = []
  const g = sb.build()
  const stat = g ? new THREE.Mesh(g, ctx.toon.slot('cutout', g)) : null
  if (stat) {
    stat.name = `${RIDE_ID}-dress`
    stat.matrixAutoUpdate = false
    stat.castShadow = false
    group.add(stat)
    meshes.push(stat)
  }
  const litGeo = lb.build()
  const litMesh = litGeo ? new THREE.Mesh(litGeo, ctx.toon.slot('night', litGeo)) : null
  if (litMesh) {
    litMesh.name = `${RIDE_ID}-night-lit`
    litMesh.matrixAutoUpdate = false
    litMesh.castShadow = false
    group.add(litMesh)
    meshes.push(litMesh)
  }
  const signMesh = createPropSignMesh(cart)
  if (signMesh) {
    group.add(signMesh)
    meshes.push(signMesh)
  }
  const signTri = signMesh ? 2 : 0

  // 根组 = 场边陈设（按距离藏）+ 骑手（独立挂，陈设藏起来时车上的人不能跟着消失）
  const riderRoot = new THREE.Group()
  riderRoot.name = `${RIDE_ID}-rider`
  const rider: SpinRider = createSpinRider({ctx, group: riderRoot, mobile})
  const root = new THREE.Group()
  root.name = `mod:${RIDE_ID}`
  group.name = `${RIDE_ID}-props`
  root.add(group, riderRoot)

  ctx.extra.push(...own)
  root.userData.exitHook = cart ? {x: cart.x, z: cart.z, yaw: cart.ry, kind: 'photo', gate} : null
  root.userData.budget = {
    dc: meshes.length,
    tri: staticTri + signTri,
    static: {dc: meshes.length, tri: staticTri + signTri},
  }
  root.userData.easterEgg = tumbler ? {x: tumbler.x, z: tumbler.z, kind: 'tumbler'} : null

  // ── 钩子、声音 ──
  const audio = createSpinAudio()
  const moving = (_slot: number, t: number) => spinMoving(t)
  rideMovingHook.set(RIDE_ID, moving)
  const orbit = (t: number) => rider.orbitYaw(t)
  liveOrbit = orbit

  const site = MLD_SITES.extremeSpin
  const toasts: ModToast[] = []
  const tally = createSpinRideTally()
  let clock = 0
  let lastTau = NaN
  let lastPhi = 0
  let lastStage: string | null = null
  let inRide = false
  let shotT = NaN
  let lastCount = -1
  let shotDone = false
  let photos = 0
  let rides = 0

  // ── 彩蛋：陪转不倒翁 ──
  const P = stat ? (stat.geometry.attributes.position as THREE.BufferAttribute) : null
  let base: Float32Array | null = null
  if (P && top && tv1 > tv0) {
    base = (P.array as Float32Array).slice(tv0 * 3, tv1 * 3)
    for (let i = 0; i < base.length; i += 3) {
      base[i] -= top.x
      base[i + 1] -= top.y
      base[i + 2] -= top.z
    }
    P.setUsage(THREE.DynamicDrawUsage)
  }
  const M = new THREE.Matrix4()
  const T = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const faceYaw = tumbler?.ry ?? 0
  const writeTumbler = (tilt: number, spin: number, push: number, pushYaw: number) => {
    if (!P || !base || !top) return
    M.makeTranslation(top.x, top.y, top.z)
    M.multiply(T.makeRotationY(pushYaw)).multiply(T.makeRotationX(push)).multiply(T.makeRotationY(-pushYaw))
    M.multiply(T.makeRotationY(SPIN_ROT))
      .multiply(T.makeRotationZ(tilt))
      .multiply(T.makeRotationY(spin + faceYaw - SPIN_ROT))
    const a = P.array as Float32Array
    for (let i = 0; i < tv1 - tv0; i++) {
      v.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]).applyMatrix4(M)
      const j = (tv0 + i) * 3
      a[j] = v.x
      a[j + 1] = v.y
      a[j + 2] = v.z
    }
    P.clearUpdateRanges()
    P.addUpdateRange(tv0 * 3, (tv1 - tv0) * 3)
    P.needsUpdate = true
  }
  let pushT = -Infinity
  let pushYaw = 0
  let chain = 0
  let dizzyT = -Infinity
  let pushes = 0
  let dizzies = 0

  const distTo = (x: number, z: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z)
  const stageNow = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r.stage : null
  }
  const riding = () => stageNow() === 'ride'
  const canPush = () => tumbler !== null && !ctx.blocked() && distTo(tumbler.x, tumbler.z) <= PUSH_M

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [SPIN_C]
  if (arch) keys.push([arch.x, arch.z])
  for (const s of parasols) keys.push([s.x, s.z])
  if (cart) keys.push([cart.x, cart.z])

  const startRide = (t: number) => {
    rides++
    tally.reset()
    shotDone = false
    lastCount = -1
    shotT = pickShot(shotPeaks(t), t, p => rider.shotScoreAt(p))
  }
  const endRide = () => {
    shotT = NaN
    lastCount = -1
    const secs = Math.round(tally.handsS)
    const deg = Math.round(tally.maxDeg)
    if (deg >= 10)
      toasts.push({text: secs >= 1 ? `最高摆角 ${deg}° · 双手离把 ${secs} 秒` : `最高摆角 ${deg}°`, prio: 'self'})
  }
  const shoot = (t: number) => {
    shotDone = true
    tally.snap(t, rider.handsUp)
    rider.holdVisible(SHOT_HOLD_S)
    const frame = rider.shotFrame(t)
    audio.shutter()
    const ok = requestTicket({
      source: 'china-spin',
      title: SHOT_TITLE,
      line: shotLine(tally),
      stamp: shotStamp(tally),
      tag: {deg: tally.shot?.deg ?? 0, hands: tally.shot?.hands ?? false, handsS: Math.round(tally.handsS)},
      open: false,
      ...(frame ? {frame} : {}),
    })
    if (ok) photos++
  }

  /** 验收探针（只读）；?verify 下挂 globalThis.__mldSpin。 */
  const eggState = () => ({
    at: tumbler ? [tumbler.x, tumbler.z] : null,
    pushes,
    dizzies,
    dizzy: clock - dizzyT <= DIZZY_S,
    cart: cart ? [cart.x, cart.z] : null,
    parasols: parasols.length,
  })
  const probe = () => {
    const ss = spinState(clock)
    return {
      stage: stageNow(),
      riding: inRide,
      seated: rider.seated,
      tau: spinTau(clock),
      moving: spinMoving(clock),
      boardWait: spinBoardWait(clock),
      phi: ss.phi,
      amp: ss.amp,
      handsUp: rider.handsUp,
      handsS: tally.handsS,
      maxDeg: tally.maxDeg,
      shot: tally.shot,
      shotIn: Number.isFinite(shotT) ? shotT - clock : null,
      photos,
      rides,
      budget: root.userData.budget,
    }
  }
  root.userData.eggState = eggState
  root.userData.spinState = probe
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldSpin = {
      eggState,
      spinState: probe,
      setHandsUp: (up: boolean) => {
        rider.setHandsUp(up)
        return rider.handsUp
      },
    }
  }

  return {
    group: root,
    busy: () => riding(),
    keys: () => (riding() ? spinRideKeys(rider.handsUp) : null),
    hud() {
      if (riding()) {
        const tau = spinTau(clock)
        return spinRidePrompt({
          handsUp: rider.handsUp,
          count: shotCount(clock, shotT),
          waiting: tau >= SPIN_BOARD_CLOSE && tau < SPIN_START,
        })
      }
      if (canPush())
        return {prompt: chain >= 2 && clock - pushT <= PUSH_CHAIN_S ? '再拨一下不倒翁' : '拨一下不倒翁', act: '拨'}
      return null
    },
    interact() {
      if (riding()) {
        if (rider.seated) rider.setHandsUp(!rider.handsUp)
        return true
      }
      if (canPush() && tumbler) {
        chain = clock - pushT <= PUSH_CHAIN_S ? chain + 1 : 1
        pushT = clock
        pushYaw = Math.atan2(tumbler.x - ctx.player.x, tumbler.z - ctx.player.z)
        pushes++
        const dizzyNow = chain >= 3
        if (dizzyNow) {
          chain = 0
          dizzyT = clock
          dizzies++
        }
        audio.tumblerBell(dizzyNow, distTo(tumbler.x, tumbler.z))
        return true
      }
      return false
    },
    clearAt: () => rider.clearAt(),
    step(dt, t) {
      clock = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM

      // 乘坐段：起止、举手计时、抓拍倒数
      const st = stageNow()
      const nowRide = st === 'ride'
      if (nowRide && !inRide) startRide(t)
      else if (!nowRide && inRide) endRide()
      inRide = nowRide
      if (st === 'load' && lastStage !== 'load' && spinMoving(t)) {
        toasts.push({text: `车在甩 · 约 ${Math.ceil(spinBoardWait(t))} 秒后停稳上客`, prio: 'self'})
      }
      lastStage = st
      rider.step(dt, t)

      const ss = spinState(t)
      if (nowRide) {
        tally.step(dt, t, rider.handsUp)
        const c = shotDone ? -1 : shotCount(t, shotT)
        if (c > 0 && c !== lastCount) audio.beep(c === 1)
        if (!shotDone && shotDue(t, shotT)) shoot(t)
        lastCount = c
        // 过最低点（摆角过零）一声风
        if (dt > 0 && dt < 0.5 && Math.sign(ss.phi) !== Math.sign(lastPhi) && ss.amp > 0.15) {
          audio.rush(Math.abs(ss.phi - lastPhi) / dt / PEAK_W)
        }
      }
      lastPhi = ss.phi

      // 开机铃、压杠落锁 / 松开（站台附近都听得到）
      const tau = spinTau(t)
      if (Number.isFinite(lastTau) && dt > 0 && dt < 0.5) {
        const dm = Math.hypot(px - site.x, pz - site.z)
        if (dm < 60) {
          if (crossed(lastTau, tau, SPIN_START - SPIN_BELL_LEAD)) audio.startBell(dm)
          if (crossed(lastTau, tau, SPIN_BOARD_CLOSE) || crossed(lastTau, tau, SPIN_STOP + 0.5)) audio.lockHiss(dm)
        }
      }
      lastTau = tau

      if (!group.visible || !base) return
      // 不倒翁跟车盘同拍摆转
      const dz = dizzy(t - dizzyT)
      writeTumbler(
        ss.phi * TILT_K,
        ss.psi + (t - dizzyT <= DIZZY_S ? dz.spin : 0),
        pushTilt(t - pushT) + dz.wob,
        pushYaw,
      )
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      pushT = -Infinity
      dizzyT = -Infinity
      chain = 0
      inRide = false
      lastStage = null
      shotT = NaN
      lastCount = -1
      shotDone = false
      tally.reset()
      rider.setHandsUp(false)
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldSpin
      if (rideMovingHook.get(RIDE_ID) === moving) rideMovingHook.delete(RIDE_ID)
      if (liveOrbit === orbit) liveOrbit = null
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      if (signMesh) {
        const mat = signMesh.material as THREE.MeshBasicMaterial
        mat.map?.dispose()
        mat.dispose()
      }
      for (const m of meshes) m.geometry.dispose()
      rider.dispose()
      audio.dispose()
      root.clear()
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {
    ...flow,
    unseatPath: spinUnseatPath,
    npcWalk: spinNpcWalk,
    autoUnseatS: AUTO_UNSEAT_S,
    camera: {
      ...flow.camera,
      mode: 'orbit',
      orbitM: ORBIT_M,
      orbitYaw: (slot: number, t: number) => liveOrbit?.(t) ?? spinOrbitYaw(slot, t),
    },
  },
  mount,
}
export default mod
