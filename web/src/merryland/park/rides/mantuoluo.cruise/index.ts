import { Color, Group, Matrix4, Mesh, Vector3, type BufferAttribute, type Points } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { floorAt } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { playerBatch } from '../../life/ride-groups.ts'
import type { ModCtx, ModInstance, ParkMod, RideNow } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import type { RideStage } from '../../play/ride-flow.ts'
import { boatFor, boatLights, ID } from './boat.ts'
import {
  cabinCrew,
  cabinOf,
  CruiseShot,
  flashK,
  inWindow,
  ORBIT_SHOT_PITCH,
  ORBIT_SHOT_PITCH_HIGH,
  SEAT_X,
  seatLookYaw,
  SHOT_S,
  shotHud,
  shotPick,
  shotResult,
  shotToast,
  shotWeight,
  type CrewSeat,
} from './crew.ts'
import { boatMatrix } from './seat.ts'
import flow from './flow.ts'

const paddle = { x: -61, z: -173.3 }
const photo = { x: -55.5, z: -185, yaw: 1.76, kind: 'photo' }
const vertexCount = (b: Bucket) =>
  b.parts.reduce((sum, p) => sum + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()
const TAU = Math.PI * 2
const wrapPi = (a: number) => a - TAU * Math.round(a / TAU)
/** 各舱中心（船体局部 z）：闪光提亮这一段的凳、柱、栏、檐。 */
const CABIN_Z = [4.4, 0, -4.4]
/** 闪光目标色（线性，偏暖的灯笼光，略超 1 显得亮；红多蓝少，朱漆不至于洗成灰白）。 */
const FLASH = [1.7, 1.3, 0.9]
/** 闪光最多往目标色拉多少。 */
const FLASH_MIX = 0.6
/** 相片台上本舱合影的色块。 */
const PIC = { sky: 0xcfe3ea, shore: 0x58865a, water: 0x3c8790, skin: 0xe8b48a, me: 0xc8402f, real: 0xe0a33a }
const NPC_TONES = [0x3f6f9a, 0x6c9a4e, 0xb9763f, 0x9a4d5c, 0x4d8a86]
/** 走出离相片台多远收起小相框（米）。 */
const PHOTO_KEEP_M = 30

type Range = readonly [number, number]
type RideCam = RideNow & { readonly camera?: 'first' | 'orbit' | null }

function mount(ctx: ModCtx): ModInstance {
  const boat = boatFor(ctx.toon)
  if (!boat) throw new Error('游湖码头未建造')
  const { bucket, run, root } = boat
  const mobile = ctx.tier === 'mobile'
  const range = mobile ? 40 : 70
  const firstPier = vertexCount(bucket)
  // 闪光提亮的船体部件：四盏灯笼 + 每舱座位段的凳、柱、栏、檐（按部件中心归舱）。
  const lampRanges: Range[] = []
  const cabinRanges: Range[][] = CABIN_Z.map(() => [])
  {
    const c = new Vector3()
    let off = 0
    for (const p of bucket.parts) {
      const n = p.geo.index?.count ?? p.geo.attributes.position.count
      if (!p.geo.boundingBox) p.geo.computeBoundingBox()
      p.geo.boundingBox!.getCenter(c).applyMatrix4(p.m)
      if (Math.abs(Math.abs(c.x) - 2.56) < 0.08 && Math.abs(Math.abs(c.z) - 7.2) < 0.08) lampRanges.push([off, n])
      else if (c.y > 1.4 && Math.abs(c.x) < 3.2) {
        const cabin = CABIN_Z.findIndex(z => Math.abs(c.z - z) <= 2.2)
        if (cabin >= 0) cabinRanges[cabin].push([off, n])
      }
      off += n
    }
  }
  const k = new Kit(bucket)
  const stand = k.at(paddle.x, floorAt(paddle.x, paddle.z), paddle.z, 0.78)
  // 船桨架：朱漆双脚、原木横梁。鱼形铜桨绕销翻转，露出金鳞。
  for (const x of [-0.47, 0.47]) stand.block(0x914736, 0.12, 0.95, 0.14, x, 0, 0)
  stand.box(0x6c432e, 1.23, 0.12, 0.18, 0, 0.91, 0)
  const booth = k.at(photo.x, floorAt(photo.x, photo.z), photo.z, photo.yaw)
  booth.block(0x6c432e, 0.9, 0.82, 0.46)
  booth.box(0xd9ac4e, 1.04, 0.09, 0.59, 0, 0.85, 0)
  booth.box(0x924334, 0.7, 0.55, 0.1, 0, 1.11, -0.15)
  booth.box(0xe2cca3, 0.54, 0.4, 0.04, 0, 1.11, -0.08)
  booth.box(0x215d53, 0.34, 0.08, 0.05, 0, 1.04, -0.05)
  const firstFish = vertexCount(bucket)
  const pivot = new Vector3(paddle.x, floorAt(paddle.x, paddle.z) + 1.14, paddle.z)
  // 鱼形桨，底面贴一条金鳞；翻桨时从人行侧可见。
  const fish = k.at(pivot.x, pivot.y, pivot.z, 0.78)
  fish.box(0x985c36, 0.95, 0.12, 0.22)
  fish.box(0xdca13d, 0.4, 0.08, 0.32, 0.28, 0, 0)
  fish.box(0xffcf50, 0.38, 0.025, 0.21, 0.23, -0.073, 0)
  fish.box(0x84452e, 0.18, 0.08, 0.28, -0.5, 0, 0, 0.62)
  // V2 本舱合影：挂在相片台样片前的小相框（天 / 岸 / 水三条 + 本舱 8 座小人色块）。放在网格末尾，没拍到时 drawRange 裁掉。
  const firstFrame = vertexCount(bucket)
  booth.box(0x5a2c1d, 0.44, 0.32, 0.02, 0, 1.17, -0.012)
  booth.box(PIC.sky, 0.38, 0.09, 0.006, 0, 1.255, 0.002)
  booth.box(PIC.shore, 0.38, 0.05, 0.006, 0, 1.185, 0.002)
  booth.box(PIC.water, 0.38, 0.11, 0.006, 0, 1.105, 0.002)
  /** 舱内 8 座：[身, 头] 顶点段；前排在下、后排小一号在上；照片里左右与乘客朝向相反。 */
  const figures: { body: Range; head: Range; back: boolean }[] = []
  for (let i = 0; i < 8; i++) {
    const back = i >= 4
    const x = -SEAT_X[i % 4] * (back ? 0.066 : 0.075)
    const z = back ? 0.007 : 0.01
    const b0 = vertexCount(bucket)
    if (back) booth.box(PIC.shore, 0.045, 0.05, 0.006, x, 1.165, z)
    else booth.box(PIC.water, 0.055, 0.06, 0.006, x, 1.1, z)
    const h0 = vertexCount(bucket)
    if (back) booth.box(PIC.shore, 0.03, 0.03, 0.006, x, 1.205, z)
    else booth.box(PIC.water, 0.036, 0.036, 0.006, x, 1.15, z)
    figures.push({ body: [b0, h0 - b0], head: [h0, vertexCount(bucket) - h0], back })
  }

  const geo = bucket.build()!
  const total = geo.getAttribute('position').count
  const mesh = new Mesh(geo, ctx.toon.slot('toon', geo))
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  const group = new Group()
  group.add(mesh)
  group.userData.exitHook = photo
  const pos = geo.getAttribute('position') as BufferAttribute
  const nor = geo.getAttribute('normal') as BufferAttribute
  const col = geo.getAttribute('color') as BufferAttribute
  const pierPos = pos.array.slice(firstPier * 3)
  const pierNor = nor.array.slice(firstPier * 3)
  const boatCol = col.array.slice(0, firstPier * 3)
  const lights = boatLights(root.getObjectByName('mld-glows') as Points | undefined)
  const inv = new Matrix4()
  const spin = new Matrix4()
  const v = new Vector3()
  const tint = new Color()
  let swing = 0
  const toasts: string[] = []
  const previous = new Matrix4().makeScale(0, 0, 0)
  let previousAngle = NaN
  let previousVisible = false

  // ── V2 同舱合影 ──
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  let stage: RideStage = 'idle'
  let camMode: 'first' | 'orbit' | null = null
  /** 第一视角上座 / 切回时的玩家 yaw（ride-camera 同口径：镜头相对船头偏航 = player.yaw − yaw0）。 */
  let yaw0 = 0
  let slot = 0
  let crew: CrewSeat[] = []
  let shot: CruiseShot | null = null
  let lastResult: ReturnType<typeof shotResult> | null = null
  /** 船时钟（乘坐段外 −1）。 */
  let rt = -1
  let clock = 0
  let flash = 0
  let flashLit = false
  let glowLit = false
  /** 合影镜头：drive = 还在替玩家转镜头（玩家一拖动就交还）。 */
  let anim: { t0: number; y0: number; p0: number; dy: number; p1: number; yaw: number; pitch: number; drive: boolean } | null = null
  /** 相片台小相框亮着（本趟拍到了，走远或再上船收起）。 */
  let framed = false

  const myRide = (): RideCam | null => {
    const r = ctx.ride?.()
    return r && r.id === ID ? (r as RideCam) : null
  }
  const riding = () => myRide()?.stage === 'ride'
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - paddle.x, ctx.player.z - paddle.z) < 2

  function paintFlash(kf: number) {
    if (kf <= 0 && !flashLit) return
    const a = col.array as Float32Array
    for (const [s, n] of [...lampRanges, ...(cabinRanges[cabinOf(slot)] ?? [])])
      for (let i = s * 3; i < (s + n) * 3; i++) a[i] = boatCol[i] + (FLASH[i % 3] - boatCol[i]) * kf * FLASH_MIX
    col.addUpdateRange(0, firstPier * 3)
    col.needsUpdate = true
    flashLit = kf > 0
  }

  function paintFrame(people: readonly CrewSeat[]) {
    const a = col.array as Float32Array
    const fill = ([s, n]: Range, hex: number) => {
      tint.setHex(hex)
      for (let i = s; i < s + n; i++) tint.toArray(a, i * 3)
    }
    const base = cabinOf(slot) * 8
    let tone = 0
    for (let i = 0; i < 8; i++) {
      const who = people.find(p => p.seat === base + i)
      const f = figures[i]
      const bg = f.back ? PIC.shore : PIC.water
      fill(f.body, !who ? bg : who.kind === 'player' ? PIC.me : who.kind === 'remote' ? PIC.real : NPC_TONES[tone++ % NPC_TONES.length])
      fill(f.head, who ? PIC.skin : bg)
    }
    col.addUpdateRange(firstFrame * 3, (total - firstFrame) * 3)
    col.needsUpdate = true
  }

  function startShot() {
    const P = ctx.player
    if (typeof P.yaw !== 'number' || typeof P.pitch !== 'number') return
    let y1 = P.yaw
    let p1 = P.pitch
    let drive = true
    // 船上所有有人的座位（含别舱）：近景淡出不分舱，选方向时都要躲开
    const occupied = playerBatch(ID)?.seats.map(s => s.seat) ?? crew.map(c => c.seat)
    const pick = camMode ? shotPick(crew, slot, occupied, camMode) : null
    if (!pick) drive = false
    else if (camMode === 'first') {
      // 座位视线带靠窗偏航（seatLookYaw）：合影方位按船头口径，扣回偏航
      y1 = yaw0 + pick.yaw - seatLookYaw(slot)
      p1 = 0
    } else {
      const m = mesh.matrix.elements
      y1 = pick.yaw + Math.atan2(m[8], m[10])
      p1 = pick.fade.length ? ORBIT_SHOT_PITCH_HIGH : ORBIT_SHOT_PITCH
    }
    anim = { t0: clock, y0: P.yaw, p0: P.pitch, dy: wrapPi(y1 - P.yaw), p1, yaw: P.yaw, pitch: P.pitch, drive }
  }

  function stepShot() {
    if (!anim) return
    const P = ctx.player
    const te = clock - anim.t0
    if (anim.drive && typeof P.yaw === 'number' && typeof P.pitch === 'number') {
      // 玩家拖动 / R 回正 / C 换视角都会改 yaw / pitch：立刻交还，不再抢。
      if (Math.abs(wrapPi(P.yaw - anim.yaw)) > 1e-5 || Math.abs(P.pitch - anim.pitch) > 1e-5) anim.drive = false
      else {
        const w = shotWeight(te)
        anim.yaw = P.yaw = anim.y0 + anim.dy * w
        anim.pitch = P.pitch = anim.p0 + (anim.p1 - anim.p0) * w
      }
    }
    flash = flashK(te)
    if (te >= SHOT_S) anim = null
  }

  function finish() {
    if (!shot) return
    const res = shotResult(shot.shot, crew)
    lastResult = res
    const fresh = res.awards.filter(a => link.achievement(a))
    toasts.push(shotToast(res, fresh))
    if (res.shot) {
      paintFrame(crew)
      framed = true
    }
    shot = null
  }

  /** 合影状态（验收 / Agent 探针，只读）；?verify 下另挂 globalThis.__mldCruise。 */
  const cruiseState = () => ({
    stage,
    rt: +rt.toFixed(2),
    window: rt >= 0 && inWindow(rt),
    shot: shot ? (shot.shot ? +shot.at.toFixed(2) : null) : (lastResult?.shot ?? null),
    slot,
    cabin: cabinOf(slot),
    crew: crew.map(c => `${c.seat}:${c.kind}`),
    cam: camMode,
    anim: anim ? { t: +(clock - anim.t0).toFixed(2), drive: anim.drive, aim: +wrapPi(anim.y0 + anim.dy - yaw0).toFixed(2) } : null,
    flash: +flash.toFixed(2),
    framed,
    result: lastResult,
    budget: { frameTri: (total - firstFrame) / 3 },
  })
  group.userData.cruiseState = cruiseState
  if (verify) (globalThis as Record<string, unknown>).__mldCruise = { cruiseState, batch: () => playerBatch(ID) }

  function step(dt: number, t: number) {
    clock = t
    const now = myRide()
    const st: RideStage = now ? now.stage : 'idle'
    const mode = now?.camera ?? null
    if (mode === 'first' && camMode !== 'first' && typeof ctx.player.yaw === 'number') yaw0 = ctx.player.yaw
    camMode = mode
    if (now && st === 'seating' && stage !== 'seating') {
      slot = now.slot
      crew = cabinCrew(playerBatch(ID), slot)
      shot = new CruiseShot()
      lastResult = null
      framed = false
      anim = null
    }
    if (now && st === 'ride' && stage !== 'ride') {
      slot = now.slot
      crew = cabinCrew(playerBatch(ID), slot)
      shot ??= new CruiseShot()
    }
    if (stage === 'ride' && st !== 'ride') finish()
    stage = st
    rt = st === 'ride' ? Math.min(40, Math.max(0, run.elapsed(t))) : -1
    stepShot()
    if (st !== 'ride') anim = null
    if (!anim) flash = 0
    if (framed && st === 'idle' && Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) > PHOTO_KEEP_M) framed = false

    boatMatrix(run.elapsed(t), mesh.matrix)
    mesh.matrixWorldNeedsUpdate = true
    const p = mesh.matrix.elements
    const shipVisible = Math.hypot(ctx.player.x - p[12], ctx.player.z - p[14]) <= range
    const pierVisible = Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) <= range
    group.visible = shipVisible || pierVisible
    const start = shipVisible ? 0 : firstPier
    const end = pierVisible ? (framed ? total : firstFrame) : firstPier
    geo.setDrawRange(start, Math.max(0, end - start))
    paintFlash(flash)
    swing = Math.max(0, swing - dt)
    const angle = Math.PI * 2 * (1 - swing / 2.4)
    const moved = !previous.equals(mesh.matrix)
    if (moved || shipVisible !== previousVisible || flash > 0 || glowLit) lights(mesh.matrix, shipVisible, flash)
    glowLit = flash > 0
    if (moved || angle !== previousAngle) {
      // 同一网格：船只动模型矩阵；几十个岸上陈设顶点做逆变换，保持原位。
      inv.copy(mesh.matrix).invert()
      spin.makeRotationX(angle)
      for (let i = firstPier; i < pos.count; i++) {
        const off = (i - firstPier) * 3
        const fishPart = i >= firstFish && i < firstFrame
        v.fromArray(pierPos, off)
        if (fishPart) v.sub(pivot).applyMatrix4(spin).add(pivot)
        v.applyMatrix4(inv)
        pos.setXYZ(i, v.x, v.y, v.z)
        v.fromArray(pierNor, off)
        if (fishPart) v.transformDirection(spin)
        v.transformDirection(inv)
        nor.setXYZ(i, v.x, v.y, v.z)
      }
      pos.clearUpdateRanges()
      nor.clearUpdateRanges()
      pos.addUpdateRange(firstPier * 3, pierPos.length)
      nor.addUpdateRange(firstPier * 3, pierNor.length)
      pos.needsUpdate = nor.needsUpdate = true
    }
    previous.copy(mesh.matrix)
    previousAngle = angle
    previousVisible = shipVisible
  }
  step(0, 0)
  group.userData.easterEgg = { ...paddle, kind: 'fish-paddle' }
  const props: MldObstacle[] = [paddle, photo].map(({ x, z }) => ({
    kind: 'circle',
    x,
    z,
    r: 0.55,
    label: ID + '-prop',
  }))
  ctx.extra.push(...props)
  return {
    group,
    step,
    // 只在湖心合影窗里（及按下后转镜头那 2 秒）占 F；其余乘坐段交回框架的视角提示。
    busy: () => riding() && (anim !== null || (rt >= 0 && inWindow(rt))),
    hud() {
      if (riding()) return shot ? shotHud(shot, rt, crew.length) : null
      return near() ? { prompt: '翻动鱼形船桨', act: '翻桨' } : null
    },
    interact() {
      if (riding()) {
        // 窗内第一下 = 合影；窗外 / 再按不算，也不扣分。
        if (shot?.press(rt) === 'shot') startShot()
        return true
      }
      if (!near()) return false
      swing = 2.4
      toasts.push('木桨翻身，桨底闪出一尾金鳞。')
      return true
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      run.reset()
      swing = 0
      toasts.length = 0
      stage = 'idle'
      camMode = null
      shot = null
      anim = null
      flash = 0
      framed = false
      lastResult = null
      step(0, 0)
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldCruise
      for (const prop of props) {
        const i = ctx.extra.indexOf(prop)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      geo.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: ID, flow, mount }
export default mod
