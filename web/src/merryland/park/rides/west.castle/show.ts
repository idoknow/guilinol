// 魔术城堡整场演出（three 侧）：台上活体魔术师（主城捏人管线烘焙，每帧摆臂 / 走位 / 谢幕鞠躬）、GLOL 助手（走位 / 悬浮 / 消失现身）、
// 合批道具（五顶礼帽、帽位金圈、白鸽、丝绒幕）、飞牌大牌、悬浮铜环、彩纸。节目单在 program.ts，各幕规则在 act-*.ts（纯逻辑）；
// 这里只按本场时钟摆姿势、收操作、结算发券、放音效。整组挂在大厅局部系（hall 平移 + 转角），不在本项目演出段时隐藏。
// 绘制：道具 1 + 魔术师 1 + 助手 1 + 彩纸 1 + 大牌 / 铜环各 1（只在本幕显示）= 同屏 ≤ 5 DC，只在玩家坐进大厅时画。
import {
  Color, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Vector3,
} from 'three'
import { figureRest } from '../../life/glol-bake.ts'
import { glolCrowdTemplates } from '../../life/glol-people.ts'
import { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE } from '../../life/guest-codes.ts'
import type { ModCtx, ModKey } from '../../mods/host.ts'
import {
  CARD_FACES, cardPhase, cardPose, createCardPlan, createCardScore, pressStop, riffleAt, riffleIndex, riffleTo, settleCard,
  showFrom, type CardPlan, type CardPose, type CardScore,
} from './act-card.ts'
import {
  DOVE_ROUNDS, MAX_HATS, OPEN, createDoveGuesses, createDovePlan, doveAnswer, doveBeat, dovePalm, dovePose, doveSeconds,
  guessS, hatPose, pickHat, settleDove, spotX, type DoveBeat, type DoveGuesses, type DovePlan, type DovePose, type HatPose,
} from './act-dove.ts'
import {
  FLOAT, H0, PASS, WAIST, createFloatPlan, createFloatState, floatBase, floaterPose, hoopPose, insideRatio, playFrom, playTo, settleFloat, stepFloat,
  type FloatPlan, type FloatState, type FloaterPose, type HoopPose,
} from './act-float.ts'
import { createCardMesh, createHoopMesh } from './act-meshes.ts'
import {
  DRUM, VANISH, appearAt, clothPose, finaleDove, perch, vanisherPose, type ClothPose, type FinaleDove, type VanisherPose,
} from './act-vanish.ts'
import type { CastleAudio } from './audio.ts'
import { liftDecals } from './decal-lift.ts'
import type { CastleEconomy } from './economy.ts'
import { stageMaterial } from './hall.ts'
import type { Figure } from './magician.ts'
import {
  CARD_ITEM, FLOAT_ITEM, TOTAL_ITEMS, act, beat, finishAt, magicianSpot, showSeconds, type ActId, type MagicianSpot,
} from './program.ts'
import { hall } from './seat.ts'
import { buildProps, createPoser, liveFigure, magicianWithProps, type LiveFigure, type Piece } from './show-props.ts'
import { chair, clamp01, columns, helperHome, magician, rng, rows, smooth, stageTop, table } from './stage.ts'

const id = 'west.castle'

/** 当前互动：hats = 押帽、stop = 喊停、hold = 按住穿环。 */
export type CastleMode = 'none' | 'hats' | 'stop' | 'hold'

/** 本场在大厅里的进度给 UI 的快照。 */
export interface CastleShowState {
  readonly riding: boolean
  readonly clock: number
  readonly act: ActId
  readonly mode: CastleMode
  /** 现在能操作（押帽窗内 / 换牌中且没喊过 / 穿环计分中）。 */
  readonly live: boolean
  /** 桌上几顶帽（押帽键个数）。 */
  readonly hats: number
  /** 藏鸽第几轮（-1 = 不在藏鸽）。 */
  readonly round: number
  /** 当前计分项（0..4，-1 = 没有）。 */
  readonly item: number
  /** 窗口剩余 / 总长（秒）：押帽倒计时、穿环倒计时。 */
  readonly left: number
  readonly window: number
  /** 本轮已押位置（-1 = 没押）；揭晓后白鸽所在位置（揭晓前 = -1）。 */
  readonly pick: number
  readonly answer: number
  /** 穿环：环里占比 0..1、此刻在环里、此刻按住、及格线。 */
  readonly ratio: number
  readonly inside: boolean
  readonly holding: boolean
  readonly pass: number
  /** 五项结果：null 未揭晓、true 成、false 没成。 */
  readonly results: readonly (boolean | null)[]
  readonly earned: number
  /** 底中字幕与染色：hit 成、miss 没成、gold 五项全成；null 普通。 */
  readonly line: string
  readonly tone: 'hit' | 'miss' | 'gold' | null
}

export interface ShowDeps {
  economy: CastleEconomy
  audio: CastleAudio
}

export type CastleShow = ReturnType<typeof mountShow>

/** 第 i 个位置（观众看去从左数）的叫法。 */
const spotName = (i: number) => `左数第 ${i + 1} 顶`

export function mountShow(ctx: ModCtx, deps: ShowDeps) {
  const { economy, audio } = deps
  const D = ctx.tier === 'desktop'
  const material = stageMaterial(ctx)

  const stage = new Group()
  stage.name = 'west.castle:show'
  stage.position.set(hall.x, 0, hall.z)
  stage.rotation.y = hall.yaw
  stage.visible = false

  const props = buildProps(ctx.tier)
  const poser = createPoser(props)
  const propMesh = new Mesh(props.geometry, material)
  propMesh.name = 'west.castle:hats'
  propMesh.frustumCulled = false
  stage.add(propMesh)

  const card = createCardMesh(ctx.tier)
  const hoop = createHoopMesh(ctx.tier)
  stage.add(card.mesh, hoop.mesh)

  // 彩纸：每成一项从那件道具上方撒一小把，落幕 / 现身各一把，五项全成从台口往观众席撒一大把。
  const confettiN = D ? 72 : 32
  const confettiGeo = new PlaneGeometry(0.05, 0.034)
  const confettiMat = new MeshBasicMaterial({ side: DoubleSide })
  const confetti = new InstancedMesh(confettiGeo, confettiMat, confettiN)
  confetti.name = 'west.castle:confetti'
  confetti.instanceMatrix.setUsage(DynamicDrawUsage)
  confetti.frustumCulled = false
  confetti.visible = false
  const palette = [new Color(0xe8c070), new Color(0xf4ead0), new Color(0xc23a4c), new Color(0xd9a441)]
  for (let i = 0; i < confettiN; i++) confetti.setColorAt(i, palette[i % palette.length])
  const bits = Array.from({ length: confettiN }, () => ({ life: 0, p: new Vector3(), v: new Vector3(), spin: 0, ax: 0, ph: 0 }))
  stage.add(confetti)

  const mat = new Matrix4()
  const sub = new Matrix4()
  const dummy = new Object3D()

  // ── 人形：魔术师（异步烘好后 setMagician）、助手（园区 GLOL 路人模板） ──
  let magicianFig: LiveFigure | null = null
  let wandArm = LIMB_NONE
  let helperFig: LiveFigure | null = null
  let disposed = false
  const mAngles = new Float32Array(5)
  const hAngles = new Float32Array(5)
  let mWave = 0, mFree = 0, hArmR = 0, hArmL = 0

  void glolCrowdTemplates().then(list => {
    if (disposed || list.length === 0) return
    const t = list.find(x => x.age === 1) ?? list.find(x => x.age === 2) ?? list[0]
    const src = ctx.tier === 'mobile' ? t.geometry : t.nearGeometry ?? t.geometry
    const helperRest = figureRest(src)
    liftDecals(helperRest)
    helperFig = liveFigure(helperRest, material, 'west.castle:assistant')
    // 路人模板与人群实例一样面朝 +z（观众），不补 π
    helperFig.mesh.position.set(helperHome.x, stageTop, helperHome.z)
    helperFig.mesh.rotation.y = helperHome.yaw
    stage.add(helperFig.mesh)
  }).catch(() => {})

  // ── 本场状态 ──
  let dPlan: DovePlan = createDovePlan(0)
  let cPlan: CardPlan = createCardPlan(0)
  let fPlan: FloatPlan = createFloatPlan(0)
  let guesses: DoveGuesses = createDoveGuesses()
  let score: CardScore = createCardScore()
  let fs: FloatState = createFloatState()
  let holding = false
  let active = false
  let clock = 0
  let earned = 0
  let finished = false
  let toast: string | null = null
  /** 已放过的音效 / 事件边沿（同一键只放一次）。 */
  const fired = new Set<string>()
  let sparkle = rng(1)
  const results: (boolean | null)[] = Array.from({ length: TOTAL_ITEMS }, () => null)
  const grants: number[] = Array.from({ length: TOTAL_ITEMS }, () => 0)
  let cardFace = -1
  let floatRatio = 0
  const hat: HatPose = { x: 0, y: 0, z: 0, spin: 0, lift: 0, scale: 0, tilt: 0 }
  const dp: DovePose = { x: 0, y: 0, z: 0, yaw: 0, flap: 0, visible: false }
  const fd: FinaleDove = { x: 0, y: 0, z: 0, yaw: 0, flap: 0, visible: true }
  const cp: CardPose = { x: 0, y: 0, z: 0, yaw: 0, scale: 0, face: -1, snap: 0 }
  const fp: FloaterPose = { x: 0, y: 0, z: 0, yaw: 0, walk: 0, arms: 0 }
  const hp: HoopPose = { x: 0, y: 0, z: 0, scale: 0, inside: false }
  const cl: ClothPose = { x: 0, y: 0, z: 0, drop: 0, sway: 0, scale: 0 }
  const vp: VanisherPose = { x: 0, y: 0, z: 0, yaw: 0, visible: true, arms: 0, bow: 0, wave: 0, scale: 1 }
  const ms: MagicianSpot = { x: 0, z: 0, yaw: 0, walk: false }
  const seatEye = new Vector3()
  /** 道具件上一帧是否已写成隐藏（缩放 0），隐藏件不重复回写顶点。 */
  const hidden = new Map<Piece, boolean>()

  const now = () => ctx.ride?.()
  const riding = () => {
    const r = now()
    return !!r && r.id === id && r.stage === 'ride'
  }
  const local = (a: ActId) => clock - act(a).from
  const once = (key: string) => (fired.has(key) ? false : (fired.add(key), true))
  const hits = () => results.filter(r => r === true).length

  function burst(n: number, x: number, y: number, z: number, spread: number, up: number) {
    let k = 0
    for (const b of bits) {
      if (k >= n) break
      if (b.life > 0) continue
      b.life = 3.2 + sparkle() * 1.2
      b.p.set(x + (sparkle() - 0.5) * spread, y + sparkle() * 0.3, z + (sparkle() - 0.5) * spread)
      b.v.set((sparkle() - 0.5) * 1.6, up * (0.4 + sparkle() * 0.8), (sparkle() - 0.5) * 1.6)
      b.spin = 4 + sparkle() * 8
      b.ax = sparkle() * Math.PI
      b.ph = sparkle() * Math.PI * 2
      k++
    }
    confetti.visible = true
  }

  function stepConfetti(dt: number) {
    if (!confetti.visible) return
    let any = false
    for (let i = 0; i < bits.length; i++) {
      const b = bits[i]
      if (b.life <= 0) {
        dummy.scale.setScalar(0)
      } else {
        any = true
        b.life -= dt
        // 纸片：重力 + 强阻尼（末速 ≈ 0.7 m/s）+ 左右飘
        b.v.y -= 3.2 * dt
        b.v.multiplyScalar(Math.exp(-dt * 2.6))
        b.ph += dt * 3
        b.p.addScaledVector(b.v, dt)
        b.p.x += Math.sin(b.ph) * 0.25 * dt
        if (b.p.y < 0.05) b.life = 0
        dummy.position.copy(b.p)
        dummy.rotation.set(b.ax + b.ph * b.spin * 0.2, b.ph * b.spin * 0.13, b.ax)
        dummy.scale.setScalar(Math.min(1, b.life * 2))
      }
      dummy.updateMatrix()
      confetti.setMatrixAt(i, dummy.matrix)
    }
    confetti.instanceMatrix.needsUpdate = true
    confetti.visible = any
  }

  /** 本机玩家座位眼位（大厅局部系）：五项全成时白鸽飞到这前面。 */
  function playerEye(out: Vector3) {
    const slot = Math.max(0, now()?.slot ?? 0)
    const c = chair(Math.floor(slot / columns) % rows, slot % columns)
    return out.set(c.x, c.y + 0.82, c.z)
  }

  /** 写一件道具；缩放 0 且上一帧已隐藏就跳过（省掉整件顶点回写）。 */
  function put(p: Piece, m: Matrix4, s: number) {
    const off = s <= 0
    if (off && hidden.get(p)) return
    hidden.set(p, off)
    poser.apply(p, m)
  }

  function paintDove(t: number) {
    const a = beat(clock).act
    let x: number, y: number, z: number, yaw: number, flap: number, on: boolean
    if (a === 'walk' || a === 'dove') {
      dovePose(dPlan, local('dove'), perch, dp)
      x = dp.x
      y = dp.y
      z = dp.z
      yaw = dp.yaw
      flap = dp.flap
      on = dp.visible
    } else if (a === 'vanish') {
      const perfect = hits() === TOTAL_ITEMS
      finaleDove(local('vanish'), perfect ? playerEye(seatEye) : null, fd)
      x = fd.x
      y = fd.y
      z = fd.z
      yaw = fd.yaw
      flap = fd.flap
      on = true
    } else {
      // 飞牌、穿环、散场：歇在侧幕束带上东张西望
      x = perch.x
      y = perch.y
      z = perch.z
      yaw = -0.5 + 0.4 * Math.sin(t * 0.6) * Math.sin(t * 0.23)
      flap = 0
      on = true
    }
    const s = on ? 1 : 0
    poser.compose(mat, x, y, z, yaw, 0, 0, s)
    put(props.body, mat, s)
    const wing = flap > 0 ? 0.15 + 0.95 * flap * (0.5 + 0.5 * Math.sin(t * 34)) : -0.08
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1
      poser.compose(sub, side * 0.035, 0.11, 0, 0, 0, side * wing)
      put(props.wings[i], sub.premultiply(mat), s)
    }
  }

  function paintProps(t: number) {
    const td = local('dove')
    const db = doveBeat(td)
    const inDove = td < doveSeconds + 0.9
    for (let h = 0; h < MAX_HATS; h++) {
      if (inDove) hatPose(dPlan, td, h, hat)
      else hat.scale = 0
      poser.compose(mat, hat.x, hat.y, hat.z, hat.spin, hat.tilt, 0, hat.scale)
      put(props.hats[h], mat, hat.scale)
    }
    // 帽位金圈：白鸽扣帽时亮出，随帽数挪位，帽子收走时一起收
    const r = db.round
    const n = r >= 0 ? DOVE_ROUNDS[r].hats : 3
    const shown = clamp01((td - OPEN.coverTo + 0.8) / 0.5) * (1 - clamp01((td - doveSeconds) / 0.6))
    for (let i = 0; i < MAX_HATS; i++) {
      let x = spotX(n, Math.min(i, n - 1))
      let s = i < n ? shown : 0
      if (db.phase === 'respace' && r > 0) {
        const pn = DOVE_ROUNDS[r - 1].hats
        if (i < pn) x = spotX(pn, i) + (spotX(n, i) - spotX(pn, i)) * smooth(db.u / 0.7)
        else s *= smooth((db.u - 0.3) / 0.7)
      }
      poser.compose(mat, x, table.top + 0.016, table.z, 0, 0, 0, s)
      put(props.rings[i], mat, s)
    }
    paintDove(t)
    // 大变活人丝绒幕 + 幕杆
    clothPose(local('vanish'), cl)
    poser.compose(mat, cl.x, cl.y, cl.z, 0, 0, cl.sway, cl.scale, Math.max(0.02, cl.drop))
    put(props.cloth, mat, cl.scale)
    poser.compose(mat, cl.x, cl.y, cl.z, 0, 0, cl.sway, cl.scale)
    put(props.rod, mat, cl.scale)
    props.pos.needsUpdate = true
    props.nor.needsUpdate = true
  }

  function paintCard() {
    const tc = local('card')
    const on = beat(clock).act === 'card'
    card.mesh.visible = on
    if (!on) {
      cardFace = -1
      return
    }
    cardPose(cPlan, score, tc, cp)
    card.mesh.position.set(cp.x, cp.y, cp.z)
    card.mesh.rotation.set(0, cp.yaw, 0)
    card.mesh.scale.setScalar(Math.max(1e-3, cp.scale * (1 + 0.07 * cp.snap)))
    card.setFace(cp.face)
    cardFace = cp.face
  }

  function paintHoop() {
    const on = beat(clock).act === 'float'
    if (on) hoopPose(fs, fPlan, local('float'), hp)
    hoop.mesh.visible = on && hp.scale > 0.01
    if (!hoop.mesh.visible) return
    hoop.mesh.position.set(hp.x, hp.y, hp.z)
    hoop.mesh.scale.setScalar(hp.scale)
    hoop.setInside(hp.inside)
  }

  /**
   * 魔术师：开场亮空手变鸽；洗帽时举杖手随每手点一下、身子转向正在动的帽；猜测时摊手请观众选；揭晓甩杖；
   * 飞牌让到桌左后、每换一张点一下杖；穿环双手往上引；大变活人随鼓点挥杖、落幕双手高举；台下现身后鞠躬。
   */
  function paintMagician(t: number, dt: number) {
    if (!magicianFig) return
    const b = beat(clock)
    magicianSpot(clock, ms)
    const other = wandArm === LIMB_ARM_R ? LIMB_ARM_L : LIMB_ARM_R
    let wave = 0.04 * Math.sin(t * 1.7)
    let free = -0.03 * Math.sin(t * 1.7)
    let turn = 0
    let bow = 0
    if (b.act === 'dove') {
      const d = doveBeat(b.local)
      if (d.phase === 'open') {
        // 亮空手（掌心朝上托在胸前）→ 一团烟白鸽站上来 → 托着送它飞去桌心
        free = -0.95 * smooth(b.local / 0.6) * (1 - smooth((b.local - OPEN.leave - 0.3) / 0.5))
        wave = b.local > OPEN.puff - 0.25 && b.local < OPEN.puff + 0.2 ? -0.5 : -0.12
      } else if (d.phase === 'shuffle') {
        const m = dPlan.rounds[d.round].moves[d.move]
        const n = DOVE_ROUNDS[d.round].hats
        const pulse = Math.sin(Math.PI * d.u)
        wave = -0.18 * pulse
        free = -0.1 * pulse
        let mid = 0
        for (const l of m.legs) mid += spotX(n, l.from) + spotX(n, l.to)
        turn = (0.24 * mid) / (m.legs.length * 2)
      } else if (d.phase === 'respace') {
        wave = -0.35 * Math.sin(Math.PI * d.u)
      } else if (d.phase === 'guess') {
        free = -0.45 - 0.04 * Math.sin(t * 3)
        bow = 0.06
      } else if (d.phase === 'reveal') {
        wave = -0.24 * Math.sin(Math.PI * Math.min(1, d.u / 0.35))
        turn = 0.24 * spotX(DOVE_ROUNDS[d.round].hats, doveAnswer(dPlan, d.round))
      } else if (d.phase === 'perch') {
        free = -0.5 * Math.sin(Math.PI * d.u)
      }
    } else if (b.act === 'card') {
      const ph = cardPhase(b.local)
      if (ph === 'rise' || ph === 'show') free = -0.7
      else if (ph === 'riffle') {
        const i = riffleIndex(b.local)
        const since = i >= 0 ? b.local - riffleAt[i] : 1
        wave = score.at >= 0 ? -0.1 : -0.3 * (1 - clamp01(since / 0.2))
        free = -0.25
      } else if (ph === 'reveal') {
        free = -0.8 * Math.sin(Math.PI * clamp01((b.local - riffleTo) / 1.2))
      }
    } else if (b.act === 'float') {
      // 双手往上引：她随杖升
      wave = -1.1 - 0.25 * Math.sin(t * 1.4)
      free = -0.9 - 0.2 * Math.sin(t * 1.4 + 1)
    } else if (b.act === 'vanish') {
      const l = b.local
      if (l < VANISH.dropFrom) {
        let k = -1
        for (let i = 0; i < DRUM.length; i++) if (DRUM[i] <= l) k = i
        const since = k >= 0 ? l - DRUM[k] : 1
        wave = -0.4 - 0.35 * (1 - clamp01(since / 0.12))
        free = -0.6
      } else if (l < VANISH.appear) {
        wave = -1.4
        free = -1.2
      } else {
        free = -0.9 * Math.sin(Math.PI * clamp01((l - VANISH.appear) / 0.9))
        bow = 0.42 * Math.sin(Math.PI * clamp01((l - VANISH.bowFrom) / (VANISH.bowTo - VANISH.bowFrom)))
      }
    } else if (b.act === 'out') {
      bow = 0.3 * Math.sin(Math.PI * clamp01(b.local / 1.4))
      wave = -0.5 - 0.2 * Math.sin(t * 6)
    }
    const kf = 1 - Math.exp(-dt * 10)
    mWave += (wave - mWave) * kf
    mFree += (free - mFree) * kf
    mAngles.fill(0)
    if (wandArm !== LIMB_NONE) {
      mAngles[wandArm] = mWave
      mAngles[other] = mFree
    }
    if (ms.walk) {
      mAngles[LIMB_LEG_R] = 0.4 * Math.sin(t * 9)
      mAngles[LIMB_LEG_L] = -0.4 * Math.sin(t * 9)
    }
    magicianFig.pose(mAngles)
    const m = magicianFig.mesh
    m.position.set(ms.x, stageTop + 0.008 * Math.sin(t * 2.2), ms.z)
    m.rotation.y += (ms.yaw + turn - m.rotation.y) * kf
    m.rotation.x += (bow - m.rotation.x) * kf
  }

  /** 助手：候场时随揭晓抬手亮相；穿环一幕走到桌后飘起（高度归玩家）；大变活人在桌上消失、台下现身鞠躬挥手。 */
  function paintHelper(t: number, dt: number) {
    if (!helperFig) return
    const b = beat(clock)
    const m = helperFig.mesh
    let x = helperHome.x, y = stageTop, z = helperHome.z, yaw = helperHome.yaw
    let armR = 0, armL = 0, legs = 0, bow = 0, scale = 1, on = true
    if (b.act === 'dove') {
      const d = doveBeat(b.local)
      if (d.phase === 'open' && b.local > OPEN.land) armR = armL = -0.6 * Math.sin(Math.PI * clamp01((b.local - OPEN.land) / 1.2))
      else if (d.phase === 'reveal') armR = armL = -0.5 * Math.sin(Math.PI * Math.min(1, d.u / 0.6))
    } else if (b.act === 'card') {
      if (cardPhase(b.local) === 'reveal') armR = armL = -0.5 * Math.sin(Math.PI * clamp01((b.local - riffleTo) / 1.0))
    } else if (b.act === 'float') {
      floaterPose(fs, fPlan, b.local, fp)
      x = fp.x
      y = fp.y
      z = fp.z
      yaw = fp.yaw
      legs = fp.walk
      armR = armL = -1.5 * fp.arms
    } else if (b.act === 'vanish' || b.act === 'out') {
      vanisherPose(b.act === 'vanish' ? b.local : VANISH.bowTo + 1 + b.local, vp)
      x = vp.x
      y = vp.y
      z = vp.z
      yaw = vp.yaw
      on = vp.visible
      scale = vp.scale
      bow = vp.bow
      armR = armL = -2.3 * vp.arms
      if (vp.wave > 0) {
        armR = -2.5 + 0.35 * Math.sin(t * 7)
        armL = -0.15
      }
    }
    m.visible = on
    const kf = 1 - Math.exp(-dt * 12)
    hArmR += (armR - hArmR) * kf
    hArmL += (armL - hArmL) * kf
    hAngles.fill(0)
    hAngles[LIMB_ARM_R] = hArmR
    hAngles[LIMB_ARM_L] = hArmL
    if (legs > 0) {
      hAngles[LIMB_LEG_R] = 0.45 * Math.sin(t * 10)
      hAngles[LIMB_LEG_L] = -0.45 * Math.sin(t * 10)
    }
    helperFig.pose(hAngles)
    m.position.set(x, y, z)
    m.scale.setScalar(scale)
    m.rotation.y = yaw
    m.rotation.x += (bow - m.rotation.x) * kf
  }

  function resetRun() {
    clock = 0
    earned = 0
    finished = false
    holding = false
    cardFace = -1
    floatRatio = 0
    mWave = mFree = hArmR = hArmL = 0
    fired.clear()
    results.fill(null)
    grants.fill(0)
    guesses = createDoveGuesses()
    score = createCardScore()
    fs = createFloatState()
    hidden.clear()
    for (const b of bits) b.life = 0
  }

  function start() {
    active = true
    resetRun()
    // 同一 10 s 内开场的玩家（同一班）看到同一套洗帽 / 翻牌 / 环路：种子 = 墙钟 10 s 桶。
    const seed = Math.floor(Date.now() / 10000)
    dPlan = createDovePlan(seed)
    cPlan = createCardPlan(seed)
    fPlan = createFloatPlan(seed)
    sparkle = rng(seed ^ 0x5bd1e995)
    stage.visible = true
    audio.curtainRise()
  }

  function stop() {
    active = false
    holding = false
    stage.visible = false
    confetti.visible = false
  }

  /** 押帽：位置 0..帽数-1（观众看去从左数）；不在猜测窗返回 false。窗内可改押。 */
  function choose(pos: number): boolean {
    if (!active || !riding()) return false
    const td = local('dove')
    const r = doveBeat(td).round
    const before = r >= 0 ? guesses.picks[r] : -1
    if (!pickHat(guesses, td, pos)) return false
    if (before !== pos) audio.cardLock()
    return true
  }

  /** 喊停（只在换牌中、只认第一下）。 */
  function shout(): boolean {
    if (!active || !riding()) return false
    if (!pressStop(score, cPlan, local('card'))) return false
    audio.cardLock()
    return true
  }

  /** 按住 / 松开（只在穿环一幕生效）。 */
  function hold(v: boolean) {
    holding = v && active && riding() && beat(clock).act === 'float'
  }

  /** 给一项结果记账、发券、撒彩纸。 */
  function settleItem(i: number, hit: boolean, x: number, y: number, z: number) {
    results[i] = hit
    if (!hit) {
      audio.reveal('N', false)
      return
    }
    const g = economy.hit()
    grants[i] = g.tickets
    earned += g.tickets
    audio.reveal('SR', false)
    if (g.tickets > 0) audio.coinUpgrade('gold')
    burst(D ? 18 : 10, x, y, z, 0.3, 1)
  }

  /** 推进声音 / 结算 / 发券（每帧一次，按本场时钟边沿触发）。 */
  function events() {
    const b = beat(clock)
    const td = local('dove')
    const d = doveBeat(td)
    if (b.act === 'dove') {
      if (td >= OPEN.puff && once('puff')) {
        audio.candleLight(0)
        burst(D ? 10 : 6, dovePalm.x, dovePalm.y, dovePalm.z, 0.15, 0.6)
      }
      if (td >= OPEN.coverTo - 0.2 && once('cover')) audio.hatTap()
      if (d.phase === 'respace' && d.u > 0.9 && once(`add${d.round}`)) audio.hatTap()
      if (d.phase === 'shuffle' && once(`mv${d.round}:${d.move}`)) audio.cardFlip((d.round * 3 + d.move) % 10)
      if (d.phase === 'guess') {
        const k = Math.ceil(d.left)
        if (k <= 3 && once(`tick${d.round}:${k}`)) audio.chargePulse(1 - d.left / guessS)
      }
    }
    const sd = settleDove(guesses, dPlan, td)
    if (sd) settleItem(sd.round, sd.hit, spotX(DOVE_ROUNDS[sd.round].hats, sd.answer), table.top + 0.9, table.z)

    const tc = local('card')
    if (b.act === 'card') {
      if (tc >= showFrom - 0.2 && once('cardShow')) audio.candleLight(1)
      const i = riffleIndex(tc)
      if (i >= 0 && score.at < 0 && once(`rf${i}`)) audio.cardFlip(i % 10)
    }
    const sc = settleCard(score, cPlan, tc)
    if (sc) settleItem(CARD_ITEM, sc.hit, table.x, table.top + 1.3, table.z + 0.1)

    const tf = local('float')
    if (b.act === 'float') {
      stepFloat(fs, fPlan, tf, holding)
      floatRatio = insideRatio(fs)
      if (tf >= playFrom && once('floatGo')) audio.candleLight(2)
      if (tf >= playFrom && tf < playTo) {
        const k = Math.floor((tf - playFrom) / 2)
        if (once(`fl${k}`)) audio.chargePulse(k / 4)
      }
    } else if (tf >= playTo && !fs.settled) {
      // 帧跳过整幕（后台切回）：补满步长再结算
      stepFloat(fs, fPlan, playTo, false)
      floatRatio = insideRatio(fs)
    }
    const sf = settleFloat(fs, tf)
    if (sf) {
      holding = false
      settleItem(FLOAT_ITEM, sf.hit, floatBase.x, floatBase.y + WAIST + H0, floatBase.z)
    }

    const tv = local('vanish')
    if (b.act === 'vanish') {
      if (tv >= VANISH.pose && once('clothUp')) audio.curtainRise()
      for (let k = 0; k < DRUM.length; k++) if (tv >= DRUM[k] && once(`drum${k}`)) audio.chargePulse(k / Math.max(1, DRUM.length - 1))
      if (tv >= VANISH.dropTo && once('drop')) {
        audio.hatTap()
        burst(D ? 16 : 8, table.x, table.top + 0.3, table.z + 0.3, 0.6, 0.8)
      }
    }
    if (!finished && clock >= finishAt) {
      finished = true
      const h = hits()
      const fin = economy.finish(h)
      if (fin.grant) earned += fin.grant.tickets
      const perfect = h === TOTAL_ITEMS
      burst(D ? 24 : 12, appearAt.x, appearAt.y + 1.0, appearAt.z, 0.5, 1)
      if (perfect) {
        audio.reveal('UR', true)
        if (fin.grant && fin.grant.tickets > 0) audio.coinUpgrade('astral')
        burst(confettiN, 0, 3.6, -2.2, 3.2, 0.2)
      } else {
        audio.reveal('SSR', false)
      }
      const tail = fin.firstPerfect ? ' · 成就「魔术知音」' : fin.best && !perfect ? ' · 个人最好' : ''
      toast = `魔术城堡 ${h}/${TOTAL_ITEMS} · +${earned} 券${tail}`
    }
  }

  function doveLine(d: DoveBeat, td: number): { text: string; tone: CastleShowState['tone'] } {
    const r = d.round
    if (d.phase === 'hover') return { text: '入座 · 今晚五个戏法', tone: null }
    if (d.phase === 'open') {
      if (td < OPEN.puff) return { text: '空手出鸽 · 魔术师亮出空手……', tone: null }
      if (td < OPEN.land) return { text: '空手变出一只白鸽！', tone: null }
      return { text: '白鸽藏进中间那顶 · 盯住它', tone: null }
    }
    const n = DOVE_ROUNDS[Math.max(0, r)].hats
    if (d.phase === 'respace') return { text: `第 ${r + 1} 轮 · 再加一顶，${n} 顶帽`, tone: null }
    if (d.phase === 'shuffle') return { text: r === 0 ? '第 1 轮 · 盯住白鸽那顶' : `第 ${r + 1} 轮 · ${n} 顶帽 · 当心假动作`, tone: null }
    if (d.phase === 'guess') return { text: '白鸽在哪顶帽下？', tone: null }
    if (d.phase === 'reveal' || d.phase === 'gap') {
      if (d.phase === 'reveal' && d.u < 0.2) return { text: '揭帽……', tone: null }
      const a = doveAnswer(dPlan, r)
      if (results[r]) return { text: grants[r] > 0 ? `猜中！白鸽在${spotName(a)} · +${grants[r]} 券` : `猜中！白鸽在${spotName(a)} · 今日券已领满`, tone: 'hit' }
      return { text: guesses.picks[r] < 0 ? `没押 · 白鸽在${spotName(a)}` : `差一点 · 白鸽在${spotName(a)}`, tone: 'miss' }
    }
    return { text: '白鸽飞上侧幕 · 下一个：飞牌喊停', tone: null }
  }

  function line(): { text: string; tone: CastleShowState['tone'] } {
    const b = beat(clock)
    if (b.act === 'walk' || b.act === 'dove') return doveLine(doveBeat(local('dove')), local('dove'))
    if (b.act === 'card') {
      const target = CARD_FACES[cPlan.target]
      const ph = cardPhase(b.local)
      if (ph === 'rise' || ph === 'show') return { text: `飞牌喊停 · 记住这张：${target}`, tone: null }
      if (ph === 'shuffle') return { text: '洗牌……', tone: null }
      if (ph === 'riffle' && score.at < 0) return { text: `${target}一出现就喊停！`, tone: null }
      const r = results[CARD_ITEM]
      if (r === null) return { text: `停在${CARD_FACES[Math.max(0, score.face)]}……`, tone: null }
      if (r) return { text: grants[CARD_ITEM] > 0 ? `喊中${target}！+${grants[CARD_ITEM]} 券` : `喊中${target}！今日券已领满`, tone: 'hit' }
      return { text: score.at < 0 ? `没喊停 · 是${target}` : `停在${CARD_FACES[score.face]} · 不是它`, tone: 'miss' }
    }
    if (b.act === 'float') {
      if (b.local < playFrom) return { text: '悬浮穿环 · 按住她升、松开她落', tone: null }
      if (b.local < playTo) return { text: `把她的腰留在环里 · ${Math.round(floatRatio * 100)}% / ${Math.round(PASS * 100)}%`, tone: null }
      const r = results[FLOAT_ITEM]
      if (r) return { text: grants[FLOAT_ITEM] > 0 ? `穿环成功 ${Math.round(floatRatio * 100)}% · +${grants[FLOAT_ITEM]} 券` : '穿环成功 · 今日券已领满', tone: 'hit' }
      return { text: `环里 ${Math.round(floatRatio * 100)}% · 差一点`, tone: 'miss' }
    }
    if (b.act === 'vanish' && b.local < VANISH.dropTo) return { text: '压轴 · 大变活人', tone: null }
    if (b.act === 'vanish' && b.local < VANISH.appear) return { text: '桌上空了！', tone: null }
    if (b.act === 'vanish' || b.local < 2.5) {
      const h = hits()
      if (h === TOTAL_ITEMS) return { text: `五关全成！共 +${earned} 券`, tone: 'gold' }
      return { text: `五关成 ${h}/${TOTAL_ITEMS} · 共 +${earned} 券`, tone: h > 0 ? 'hit' : null }
    }
    return { text: '谢幕 · 从右侧幕门离场', tone: null }
  }

  return {
    group: stage,
    on: () => active,
    /** 已在大厅里（开场后、散场前）。 */
    inside: () => active && clock > 0.3 && clock < showSeconds - 0.2,
    busy: () => active && riding(),
    keys(): readonly ModKey[] | null {
      if (!active || !riding()) return null
      const b = beat(clock)
      if (b.act === 'dove') {
        const d = doveBeat(b.local)
        const n = DOVE_ROUNDS[Math.max(0, d.round)].hats
        return [{ k: Array.from({ length: n }, (_, i) => i + 1).join(' '), label: '押帽' }]
      }
      if (b.act === 'card') return [{ k: 'F', label: '喊停' }]
      if (b.act === 'float') return [{ k: '空格', label: '按住上升' }]
      return null
    },
    /** F（或触屏 F 键）：藏鸽猜测窗里轮换押帽（中 → 右 → … → 左）、飞牌喊停；其余时间吞掉（不让 F 把人带下座）。 */
    press(): boolean {
      if (!active || !riding()) return false
      const b = beat(clock)
      if (b.act === 'dove') {
        const d = doveBeat(b.local)
        if (d.phase === 'guess') {
          const n = DOVE_ROUNDS[d.round].hats
          const cur = guesses.picks[d.round]
          choose(cur < 0 ? Math.floor(n / 2) : (cur + 1) % n)
        }
      } else if (b.act === 'card') shout()
      return true
    },
    choose,
    shout,
    hold,
    setMagician(fig: Figure | null) {
      if (disposed) return
      magicianFig?.mesh.removeFromParent()
      magicianFig?.dispose()
      magicianFig = null
      if (!fig) return
      const mp = magicianWithProps(fig)
      wandArm = mp.wandArm
      liftDecals(mp.rest)
      magicianFig = liveFigure(mp.rest, material, 'west.castle:magician')
      magicianFig.mesh.position.set(magician.x, stageTop, magician.z)
      magicianFig.mesh.rotation.y = magician.yaw
      stage.add(magicianFig.mesh)
    },
    takeToast() {
      const t = toast
      toast = null
      return t
    },
    state(): CastleShowState {
      const b = beat(clock)
      const l = line()
      const d = doveBeat(local('dove'))
      let mode: CastleMode = 'none', live = false, left = 0, win = 0, item = -1
      if (b.act === 'dove') {
        item = Math.max(0, d.round)
        if (d.round >= 0 && (d.phase === 'guess' || d.phase === 'reveal' || d.phase === 'gap')) {
          mode = 'hats'
          live = d.phase === 'guess'
          left = live ? d.left : 0
          win = guessS
        }
      } else if (b.act === 'card') {
        item = CARD_ITEM
        const ph = cardPhase(b.local)
        if (ph === 'riffle' || ph === 'reveal') mode = 'stop'
        live = ph === 'riffle' && score.at < 0
      } else if (b.act === 'float') {
        item = FLOAT_ITEM
        if (b.local >= playFrom - FLOAT.ready && b.local < playTo + FLOAT.result) mode = 'hold'
        live = b.local >= playFrom && b.local < playTo
        left = live ? playTo - b.local : 0
        win = FLOAT.play
      }
      const showRound = b.act === 'dove' && d.round >= 0
      return {
        riding: active && riding(),
        clock,
        act: b.act,
        mode,
        live,
        hats: showRound ? DOVE_ROUNDS[d.round].hats : 3,
        round: showRound ? d.round : -1,
        item,
        left,
        window: win,
        pick: showRound ? guesses.picks[d.round] : -1,
        answer: showRound && (d.phase === 'reveal' || d.phase === 'gap') ? doveAnswer(dPlan, d.round) : -1,
        ratio: floatRatio,
        inside: live && mode === 'hold' && hp.inside,
        holding,
        pass: PASS,
        results,
        earned,
        line: l.text,
        tone: l.tone,
      }
    },
    /** 调试 / 单测：当前大牌牌面（-1 = 背面或不在本幕）。 */
    cardFace: () => cardFace,
    /** 调试 / 单测：本场三份方案（同一 10 s 开场同一套）与穿环状态。 */
    plans: () => ({ dove: dPlan, card: cPlan, float: fPlan }),
    floatState: () => fs as Readonly<FloatState>,
    step(dt: number, t: number) {
      const on = riding()
      if (on && !active) start()
      else if (!on && active) stop()
      if (!active) return
      clock += dt
      events()
      paintProps(t)
      paintCard()
      paintHoop()
      paintMagician(t, dt)
      paintHelper(t, dt)
      stepConfetti(dt)
    },
    reset() {
      stop()
      resetRun()
      toast = null
    },
    dispose() {
      disposed = true
      stop()
      props.geometry.dispose()
      card.dispose()
      hoop.dispose()
      confettiGeo.dispose()
      confettiMat.dispose()
      confetti.dispose()
      magicianFig?.dispose()
      helperFig?.dispose()
      stage.clear()
    },
  }
}
