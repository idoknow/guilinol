/**
 * 主城桂林 OL（GLOL）带骨骼角色桥接层（玩家 + 近景 NPC）。
 *
 * - 对主城模块（walk/*、traffic/*、game/*、look/*）一律在浏览器环境下动态 import()，
 *   保持园区分包懒加载，且让 node --experimental-strip-types 单测零依赖跑通。
 * - 玩家两档均启用 GLOL 带骨骼角色（无存档用主城默认角色；加载失败 / node 环境回退方块小人）。
 * - 游客外形全部取主城路人：桌面 6 / 移动 4 个固定种子模板，每个烘成一份实例游客几何（glol-bake.ts，
 *   同捏脸同穿搭，全园同款共用一次绘制）；近景再由带骨骼真身接手（桌面 ≤ 2 个、≤ 14 m，> 9 m 隔帧推进动画；
 *   移动档不放真身）。真身与远处烘焙体同一模板，走近换身外形不跳。
 */
import * as THREE from 'three'
import { withCamClear, type DisposeCounts } from '../../kit.ts'
import { REFLECT_LAYER } from '../build.ts'
import type { MldTier } from '../core/types.ts'
import type { AvatarRig } from '../../../walk/avatar-rig.ts'
import { bakeGlolFigureTiers, glolFacing } from './glol-bake.ts'
import { CITY_RUN, cityClipKey, cityClipScale } from './gait-rules.ts'
import { HAIR_TONES, SKIN_TONES, TONE_STRIDE } from './mesh.ts'
import { TINT_SHIRT, TINT_PANTS, TINT_SKIN, TINT_HAIR } from './guest-codes.ts'
import type { ParkTemplate } from './glol-merge.ts'
import type { PasserbyGait, PasserbyTemplate } from '../../../traffic/crowd.ts'

/** 异步挂载 GLOL 对象后的资源账本登记回调（由 park.ts 注入）。 */
export type GlolTrackFn = (obj: THREE.Object3D, label: string) => void

/** 入园 warm() 等待 GLOL 角色与模板就绪的默认超时（毫秒）；超时保留方块兜底继续揭幕。 */
export const GLOL_WARM_TIMEOUT_MS = 4000

export interface GlolPeopleBudget {
  /** 玩家是否使用主城带骨骼角色。 */
  readonly player: boolean
  /** 玩家黑描边壳（与身体同面数，约 5k △ + 1 DC）；手机上约 1 px，移动档关掉保 160k 红线。 */
  readonly playerOutline: boolean
  /** 同屏带骨骼 NPC 上限。 */
  readonly maxRigged: number
  /** 建园时异步预建的路人外形模板数（每个烘一份实例游客几何，各占 1 次绘制）。 */
  readonly templates: number
  /** 烘焙实例游客的目标三角数。 */
  readonly bakeTris: number
  /** 近景高模档：身体中段离相机 nearDist 米内、在画面里、没拿到真身的最近 nearMax 人改画这一档（0 = 不烘）。让位第 4 级关（nearPeak 除外）。 */
  readonly nearTris: number
  readonly nearMax: number
  readonly nearDist: number
  /** 高模档在让位第 4 级 / 压力档下仍保满额（只用于贴镜头的小半径档：人少、每人都在画面大半）。 */
  readonly nearPeak: boolean
  /** 带骨骼 NPC 离相机最远显示距离（米）。 */
  readonly maxCamDist: number
  /** 离相机超过该距离（米）时隔帧更新骨骼动画。 */
  readonly halfRateDist: number
}

/** 按档位划分的 GLOL 人物预算表（便于后续调参）。 */
export const GLOL_PEOPLE_BUDGET: Readonly<Record<MldTier, GlolPeopleBudget>> = {
  desktop: {
    player: true,
    playerOutline: true,
    // 实测每个带骨骼 NPC ≈ 7 DC / 1.3 万 △（不进倒影后）；6 个时入园 139 DC。梦幻世界机位底数已 72 DC，只留 2 个、14 m 内。
    maxRigged: 2,
    templates: 6,
    // 近圈最多 96 人：每人 440 △ 时满圈约 4.2 万 △；再低脸和手开始糊。
    bakeTris: 440,
    // 反馈③：贴脸的人 440 △ 看得出面片。真身名额外的最近 8 人用 1100 △（+5.3k △，每个用到的模板 +1 DC）。
    nearTris: 1100,
    nearMax: 8,
    nearDist: 14,
    nearPeak: false,
    maxCamDist: 14,
    halfRateDist: 9,
  },
  mobile: {
    player: true,
    playerOutline: false,
    maxRigged: 0,
    templates: 4,
    // 主角真身已占约 1.3 万 △；近圈 34 人 × 210 △ ≈ 7.1k，保住 160k 红线。
    // QEM 出数贴满目标（聚类常欠几个 △），210 抵回换算法多出的量，四肢保留率同 220。
    bakeTris: 210,
    // V2-BLOCKFIX R3：210 △ 贴镜头头部尖刺、身体碎面。身体中段离镜头 3 m 内、在画面里的最近 8 人改画 1100 △（与桌面高模同档），
    // 最坏 +8 × 890 ≈ 7.1k △；每个用到的模板 +1 DC（≤ 4，只在贴镜头有人的帧）。
    nearTris: 1100,
    nearMax: 8,
    nearDist: 3,
    nearPeak: true,
    maxCamDist: 0,
    halfRateDist: 0,
  },
}

/** 淡变时长同主城 walk/index.ts（片段选择与 timeScale 见 gait-rules.ts）。 */
const CLIP_FADE = 0.12
const MOVE_SPEED_EPS = 0.15

/** 固定种子与年龄段搭配：模板可复现；前 4 个（移动档）即覆盖青年 / 中年 / 学生 / 老人。 */
const PASSERBY_SEED = 0x4d4c4436
const PARK_AGES = ['young', 'middle', 'student', 'elder', 'young', 'young'] as const

function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
}

/** 验证开关：`?verify&mldBake=off` 不起烘焙，园区停在「烘焙未就绪」态（截图 / 验收用）。 */
function bakeOffForVerify(): boolean {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '')
    return q.has('verify') && q.get('mldBake') === 'off'
  } catch {
    return false
  }
}

/** 等待异步加载，在 timeoutMs 后超时返回 false（不取消底层加载，并及时清定时器）。 */
export async function waitWithTimeout(
  pending: Promise<boolean> | null,
  alreadyReady: boolean,
  timeoutMs = GLOL_WARM_TIMEOUT_MS,
): Promise<boolean> {
  if (alreadyReady) return true
  if (!pending) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      pending,
      new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs))
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 统一开启水面倒影层、关动态投影防拖影，并禁 SkinnedMesh 误裁剪。 */
/** reflect：进水面倒影（只给玩家；方块人群不进倒影，带骨骼 NPC 跟它一致，省一遍绘制）。 */
export function prepareGlolCharacter(root: THREE.Object3D, receiveShadow: boolean, reflect = true): void {
  root.traverse(obj => {
    if (reflect) obj.layers.enable(REFLECT_LAYER)
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false
      obj.receiveShadow = receiveShadow
      if (obj instanceof THREE.SkinnedMesh) obj.frustumCulled = false
    }
  })
}

/**
 * NPC 模板材质挂近镜头让镜（kit.withCamClear：贴镜头 / 挡在相机与玩家之间的部分抖动渐隐，宿主着色器照跑）。
 * 只用于园区路人模板：每个模板由 buildPasserby 单独建材质，带骨骼克隆共享之；玩家角色另行加载、不经这里。
 */
export function clearNpcMaterials(root: THREE.Object3D): void {
  root.traverse(o => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
    if (!m) return
    for (const mat of Array.isArray(m) ? m : [m]) withCamClear(mat)
  })
}

function disposeSkeletons(root: THREE.Object3D): void {
  const skeletons = new Set<THREE.Skeleton>()
  root.traverse(obj => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) skeletons.add(obj.skeleton)
  })
  for (const sk of skeletons) sk.dispose()
}

function disposeGlolTree(
  root: THREE.Object3D,
  disposeParts?: (obj: THREE.Object3D) => void,
): { geometries: number; materials: number } {
  const geos = new Set<THREE.BufferGeometry>()
  const mats = new Set<THREE.Material>()
  const clonedSkinnedMats = new Set<THREE.Material>()

  const details = root.userData?.starterDetails as { dispose?: () => void } | undefined
  if (details && typeof details.dispose === 'function') details.dispose()
  if (root.userData) {
    delete root.userData.starterDetails
    delete root.userData.avatarRig
  }

  disposeSkeletons(root)
  root.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return
    if (obj.geometry instanceof THREE.BufferGeometry) geos.add(obj.geometry)
    const m = obj.material as THREE.Material | THREE.Material[] | undefined
    const list = Array.isArray(m) ? m : m ? [m] : []
    for (const item of list) {
      if (!(item instanceof THREE.Material)) continue
      mats.add(item)
      if (obj instanceof THREE.SkinnedMesh) clonedSkinnedMats.add(item)
    }
  })

  if (disposeParts) {
    disposeParts(root)
    // characterModel() 克隆了基础 SkinnedMesh 材质，disposeCharacterParts 未释放它，这里补释。
    for (const m of clonedSkinnedMats) m.dispose()
  } else {
    for (const g of geos) g.dispose()
    for (const m of mats) m.dispose()
  }
  return { geometries: geos.size, materials: mats.size }
}

// ── 玩家 GLOL 角色 ────────────────────────────────────────────────────────

/** 主角每帧移动状态（同主城 walk 的取值口径）。 */
export interface GlolMove {
  /** 身体朝向（rad，= 外层 rotation.y）。 */
  facing: number
  /** 输入摇杆幅度 0..1。 */
  input: number
  /** 朝向还差多少没转到（rad，目标 − 当前）。 */
  turn: number
}

export interface GlolPlayerHandle {
  readonly root: THREE.Group
  step(dt: number, speed: number, running: boolean, move?: GlolMove): void
  /** 坐姿（公交过场坐上座位）：放主城同款 sit 片段、撤掉步态层；没有该片段时站着。 */
  sit(dt: number): void
  snapIdle(): void
  dispose(): { geometries: number; materials: number }
}

/** 笑满天默认主角（没捏过脸时用）：鹅蛋脸 + 微分碎盖（m_crop）+ 第二档肤色 + 深棕黑发。 */
export const MLD_DEFAULT_HERO = { skin: 1, face: 0, brows: 0, eyes: 0, hair: 'm_crop', hairColor: 1, look: 'basic' } as const

/** 是否仍是出厂默认（与同 createdAt 的 defaultAvatar 逐字段相同，即从没捏过脸）。 */
export function isFactoryAvatar(a: object, factory: object): boolean {
  const o = a as Record<string, unknown>
  const f = factory as Record<string, unknown>
  return Object.keys(f).every(k => JSON.stringify(f[k]) === JSON.stringify(o[k]))
}

/** cityLook：主城一侧的公交过场，按主城步行同口径取形象（不换笑满天默认主角），与刚才走路的人一致。 */
export async function loadGlolPlayer(tier: MldTier = 'desktop', opts: { cityLook?: boolean } = {}): Promise<GlolPlayerHandle | null> {
  if (!GLOL_PEOPLE_BUDGET[tier].player || !isBrowserRuntime()) return null
  try {
    const [charMod, stateMod, rigMod, lookAvatarMod, avatarLib, locoMod] = await Promise.all([
      import('../../../walk/character.ts'),
      import('../../../game/state.ts'),
      import('../../../walk/avatar-rig.ts'),
      import('../../../look/avatar.ts'),
      import('../../../../../lib/avatar'),
      import('../../../walk/locomotion-anim.ts'),
    ])
    // 没捏过脸（游客 / 未登录 / 存的仍是出厂寸头）→ 笑满天默认主角：鹅蛋脸 + 微分碎盖 + 第二档肤色 + 深棕黑发（12-10 老板定）；捏过的照旧。
    const cur = charMod.currentAvatar()
    const av = opts.cityLook
      ? cur ?? avatarLib.defaultAvatar()
      : cur && !isFactoryAvatar(cur, avatarLib.defaultAvatar(cur.createdAt)) ? cur : { ...avatarLib.defaultAvatar(cur?.createdAt), ...MLD_DEFAULT_HERO }

    const equipped = stateMod.getState?.()?.wardrobe?.equipped
    const model = equipped
      ? await charMod.previewCharacter(av, equipped)
      : await charMod.previewCharacter(av)

    const root = model.scene
    root.name = 'mld-avatar-glol'
    root.position.set(0, 0, 0)
    root.rotation.set(0, 0, 0)
    root.scale.set(1, 1, 1)
    prepareGlolCharacter(root, true)
    if (!GLOL_PEOPLE_BUDGET[tier].playerOutline) {
      root.traverse(o => {
        if (o.name === 'creator-body-outline' || o.name === 'creator-outline') o.visible = false
      })
    }

    const rig: AvatarRig = rigMod.ensureAvatarRig(root)
    const mixer = new THREE.AnimationMixer(root)
    const clips = model.animations ?? []
    const names = lookAvatarMod.avatar.clips
    type Key = 'idle' | 'walk' | 'run' | 'sprint' | 'sit'
    const actions = new Map<Key, THREE.AnimationAction>()
    for (const key of ['idle', 'walk', 'run', 'sprint', 'sit'] as const) {
      const clip = clips.find(c => c.name === names[key]) ?? clips.find(c => c.name === key)
      if (clip) actions.set(key, mixer.clipAction(clip))
    }
    // 缺片段时同主城回退：sprint → run → walk，其余 → idle
    const resolve = (key: Key): THREE.AnimationAction | undefined =>
      actions.get(key) ?? (key === 'sprint' ? actions.get('run') ?? actions.get('walk') : key === 'run' ? actions.get('walk') : undefined) ?? actions.get('idle')
    // 主城程序化步态层（IDOK-602）：跑步前倾、摆臂、落脚弹性叠在片段上。
    const locomotion = locoMod.createLocomotionAnimator(root, av.body)
    const traveller = root.getObjectByName('Traveller') ?? rig.traveller ?? null

    let current: THREE.AnimationAction | undefined
    let disposed = false
    let bankLean = 0
    let strideLean = 0
    let prevSpeed = 0
    const disposeParts = charMod.disposeCharacterParts

    const play = (next: THREE.AnimationAction | undefined, fade: number) => {
      if (!next || next === current) return
      if (current && current.isRunning() && fade > 0) {
        current.fadeOut(fade)
        next.reset().setLoop(THREE.LoopRepeat, Infinity)
        next.setEffectiveWeight(1)
        next.fadeIn(fade).play()
      } else {
        for (const a of actions.values()) a.stop()
        next.reset().setLoop(THREE.LoopRepeat, Infinity)
        next.setEffectiveWeight(1)
        next.play()
      }
      current = next
    }

    // 首帧立即求值并同步骨骼姿态，杜绝揭幕闪 T-pose。
    play(resolve('idle'), 0)
    mixer.update(0)
    rig.syncPose()
    root.updateMatrixWorld(true)
    // 主城 figure.glb 面朝 −z，园区方块小人面朝 +z：按脚尖方向转正，不倒着走。
    if (glolFacing(root) < 0) {
      root.rotation.y = Math.PI
      root.updateMatrixWorld(true)
    }

    return {
      root,
      step(dt, speed, running, move) {
        if (disposed) return
        const input = move ? move.input : speed > 0.15 ? 1 : 0
        const key = cityClipKey(speed, input, running)
        // 同主城：上一帧程序层先撤（LIFO），再推片段、再叠程序层
        locomotion.reset()
        play(resolve(key), dt > 0 ? CLIP_FADE : 0)
        if (current) current.timeScale = cityClipScale(key, speed)
        const d = Math.max(0, dt)
        mixer.update(d)
        rig.syncPose()
        if (traveller && d > 0) {
          const cd = Math.min(0.12, Math.max(1e-4, d))
          const accelPulse = (speed - prevSpeed) / cd
          const goalBank = THREE.MathUtils.clamp(-(move?.turn ?? 0) * (speed / CITY_RUN) * 0.22, -0.14, 0.14)
          const goalStride = THREE.MathUtils.clamp(-accelPulse * 0.0018, -0.06, 0.05)
          bankLean = THREE.MathUtils.damp(bankLean, goalBank, 12, cd)
          strideLean = THREE.MathUtils.damp(strideLean, goalStride, 14, cd)
          traveller.rotation.z = bankLean
          traveller.rotation.x = strideLean
        }
        prevSpeed = speed
        const lf = locomotion.frame
        lf.enabled = true
        lf.speed = speed
        lf.vy = 0
        lf.grounded = true
        lf.moving = key !== 'idle'
        lf.crouching = false
        lf.facing = move?.facing ?? 0
        lf.jumped = false
        locomotion.update(d)
      },
      sit(dt) {
        if (disposed) return
        locomotion.halt()
        if (traveller) {
          traveller.rotation.z = 0
          traveller.rotation.x = 0
        }
        bankLean = strideLean = prevSpeed = 0
        play(resolve('sit'), dt > 0 ? 0.35 : 0)
        if (current) current.timeScale = 1
        mixer.update(Math.max(0, dt))
        rig.syncPose()
      },
      snapIdle() {
        if (disposed) return
        locomotion.halt()
        current = undefined
        play(resolve('idle'), 0)
        mixer.update(0)
        rig.syncPose()
      },
      dispose() {
        if (disposed) return { geometries: 0, materials: 0 }
        disposed = true
        mixer.stopAllAction()
        mixer.uncacheRoot(root)
        root.removeFromParent()
        return disposeGlolTree(root, disposeParts)
      },
    }
  } catch (err) {
    console.warn('Merryland GLOL player load failed, using blocky fallback', err)
    return null
  }
}

// ── 近景 GLOL NPC 池 ─────────────────────────────────────────────────────

export interface RiggedCandidate {
  agentId: number
  look: number
  /** 外形模板序号（与烘焙游客同一套）。 */
  tpl: number
  x: number
  y: number
  z: number
  yaw: number
  /** 带骨骼真身的整体缩放（模板已含主城身高，成人 ≈ 1，儿童 ≈ 0.7）。 */
  scale: number
  speed: number
  rX: number
  rZ: number
  camDistSq: number
  claimed: boolean
  /** IDOK-644 方案 B：坐姿候选（眼位 + 视线 + 身高系数）；sit = true 时槽位摆坐姿、根矩阵走 seatedSkinMatrix。 */
  sit?: boolean
  eyeX?: number
  eyeY?: number
  eyeZ?: number
  fwdX?: number
  fwdY?: number
  fwdZ?: number
  seatS?: number
  /** 上一帧坐姿偏航（池写回本帧值；fwd 为零时沿用）。 */
  prevYaw?: number
  /** IDOK-644 方案 B：按人换色（线性 rgb + 肤发档），缺省白。 */
  shirtR?: number
  shirtG?: number
  shirtB?: number
  pantsR?: number
  pantsG?: number
  pantsB?: number
  tone?: number
}

/** 一个主城路人模板烘成的园区实例游客几何（全园同款外形共用一次绘制）。 */
export interface GlolBakedTemplate {
  readonly geometry: THREE.BufferGeometry
  /** 近景高模档几何（预算 nearTris = 0 时为 null）。 */
  readonly nearGeometry: THREE.BufferGeometry | null
  /** 对应的带骨骼模板序号（RiggedCandidate.tpl）。 */
  readonly tpl: number
  /** 年龄档：0 学生 / 1 青年 / 2 中年 / 3 老人（与 crowd.ts AGES 前四档同序）。 */
  readonly age: number
  /** 主城身高系数（randomPasserby().height，已烘进几何）。 */
  readonly height: number
  /** 上衣 / 裤子按面积平均的线性色（中圈色块用，远近一致）。 */
  readonly shirt: readonly [number, number, number]
  readonly pants: readonly [number, number, number]
  /** aShirt.w：肤色档 + TONE_STRIDE × 发色档。 */
  readonly tone: number
  readonly tris: number
}

interface RiggedSlot {
  readonly index: number
  readonly root: THREE.Group
  gait: PasserbyGait | null
  tpl: number
  agentId: number
  animAcc: number
}

export interface GlolCrowdPool {
  readonly ready: boolean
  readonly maxRigged: number
  readonly maxCamDist: number
  /** 近景高模档：名额与离相机距离（米）；0 = 不开。 */
  readonly nearMax: number
  readonly nearDist: number
  /** 让位第 4 级 / 压力档下高模档保底名额（0 = 峰值档整档关）。 */
  readonly nearPeak: number
  /** 烘焙好的实例游客模板（未就绪 / 失败时为空，人群退回方块游客）。 */
  readonly baked: readonly GlolBakedTemplate[]
  start(onTrack?: GlolTrackFn): void
  wait(timeoutMs?: number): Promise<boolean>
  /** warm() 期间临时展开全部槽位以便 compileAsync 编译着色器。 */
  setWarmVisible(on: boolean): void
  /** 为近景候选分配带骨骼槽位并推进动画；返回实际启用人数（被选中者 claimed = true）。 */
  sync(cands: readonly RiggedCandidate[], count: number, maxActive: number, dt: number, frame: number): number
  /** V2-DIG（寻宝挖铲）：本帧占着真身槽的这位游客的 GLOL 实例（骨名同主城 UE）；没占 = null。只读查，不改分配。 */
  instanceOf(agentId: number): THREE.Object3D | null
  hideAll(): void
  dispose(): DisposeCounts
}

const AGE_INDEX: Readonly<Record<string, number>> = { student: 0, young: 1, middle: 2, elder: 3 }

/** 主城路人外形 → 园区人群色档（肤色档同 lib/avatar skinTones；老人花白发按色值落 4–6 档）。 */
function toneOf(look: { skin: number; hairColor: number; hairTint?: string }): number {
  let hair = Math.max(0, Math.min(3, look.hairColor | 0))
  if (look.hairTint) {
    const hex = new THREE.Color(look.hairTint).getHex()
    const at = HAIR_TONES.indexOf(hex)
    if (at >= 0) hair = at
  }
  return Math.max(0, Math.min(4, look.skin | 0)) + TONE_STRIDE * hair
}

const yieldFrame = () => new Promise<void>(r => setTimeout(r, 0))

interface TemplatesDeferred {
  readonly promise: Promise<readonly GlolBakedTemplate[]>
  readonly resolve: (list: readonly GlolBakedTemplate[]) => void
  owner: object | null
}

function makeTemplatesDeferred(owner: object | null): TemplatesDeferred {
  let resolve!: (list: readonly GlolBakedTemplate[]) => void
  const promise = new Promise<readonly GlolBakedTemplate[]>(r => {
    resolve = r
  })
  return { promise, resolve, owner }
}

let crowdTemplatesDeferred: TemplatesDeferred = makeTemplatesDeferred(null)

/** 园区游客烘焙模板共享出口（城堡助手 / 碰碰车司机 / 丢沙包小孩 / 节庆小贩合并进自家网格用）。
 *  基线人群 createGlolCrowdPool 全部模板烘完（baked.push 之后）resolve 同一份 baked 数组；
 *  方案 A1 由 createProtoALoader 认领同一期约，模板就绪后公布合并模板转出的高模烘焙体（bakedTemplatesOfPark）。
 *  Node / 加载失败 / 本档不开 / `?verify&mldBake=off` / 池先被 dispose 时一直 pending（调用方就不画人，不回退积木人）。
 *  每建一个人群池换一个新期约；该池 dispose 时若期约还是它的，就换回一个新的 pending 期约。 */
export function glolCrowdTemplates(): Promise<readonly GlolBakedTemplate[]> {
  return crowdTemplatesDeferred.promise
}

export interface CrowdTemplatesClaim {
  /** 模板就绪后一次性公布（空数组不公布，保持 pending）。 */
  publish(list: readonly GlolBakedTemplate[]): void
  /** 释放认领：期约还是自己的就换回新 pending 期约（同池 dispose 语义）。 */
  release(): void
}

/** 方案 A1 认领共享期约（与 createGlolCrowdPool 同一套 owner 语义）：未认领直接认领，已有池占着则换新期约。 */
export function claimCrowdTemplates(): CrowdTemplatesClaim {
  const owner = {}
  const deferred =
    crowdTemplatesDeferred.owner === null
      ? ((crowdTemplatesDeferred.owner = owner), crowdTemplatesDeferred)
      : (crowdTemplatesDeferred = makeTemplatesDeferred(owner))
  let released = false
  return {
    publish: list => {
      if (!released && list.length > 0) deferred.resolve(list)
    },
    release: () => {
      if (released) return
      released = true
      if (crowdTemplatesDeferred.owner === owner) crowdTemplatesDeferred = makeTemplatesDeferred(null)
    },
  }
}

/**
 * 方案 A1 合并模板 → 共享烘焙模板（设施 NPC 用）：全量合并几何转非索引，按 aPart 落最终线性色
 * （固定色原样 / 上衣裤裙 × 默认衣裤色 / 肤发 × 主城色档），并用 anim 待机第 0 帧骨骼矩阵把 T-Pose 皮肤烘焙成自然站姿（同时对齐 +Z 朝向），
 * 只留 position / normal / color / aLimb，直接 figureRest / swingLimbs。不做 QEM 减面（440△ 锯齿档不要）。
 */
export function bakedTemplatesOfPark(
  templates: readonly ParkTemplate[],
  anim?: { readonly data: Float32Array; readonly width: number; readonly framesPerBody: number },
): GlolBakedTemplate[] {
  const out: GlolBakedTemplate[] = []
  for (let i = 0; i < templates.length; i++) {
    const t = templates[i]!
    const m = t.merged
    const g = m.geometry.toNonIndexed()
    const P = g.getAttribute('position') as THREE.BufferAttribute
    const N = g.getAttribute('normal') as THREE.BufferAttribute
    const C = g.getAttribute('color') as THREE.BufferAttribute
    const L = g.getAttribute('aLimb') as THREE.BufferAttribute
    const A = g.getAttribute('aPart') as THREE.BufferAttribute
    const SI = g.getAttribute('aSkinIdx') as THREE.BufferAttribute | undefined
    const SW = g.getAttribute('skinWeight') as THREE.BufferAttribute | undefined
    const useSkin = Boolean(anim && SI && SW)
    const row = anim ? (t.spec.body === 'f' ? anim.framesPerBody : 0) : 0
    const shirt = new THREE.Color(m.defaultShirt[0], m.defaultShirt[1], m.defaultShirt[2])
    const pants = new THREE.Color(m.defaultPants[0], m.defaultPants[1], m.defaultPants[2])
    const skin = new THREE.Color(SKIN_TONES[Math.max(0, Math.min(4, t.spec.skin))]!)
    const hair = new THREE.Color(HAIR_TONES[Math.max(0, Math.min(6, t.spec.hairColor))]!)
    let top = 0
    for (let v = 0; v < P.count; v++) {
      const part = Math.round(A.getX(v))
      const tint = part === TINT_SHIRT ? shirt : part === TINT_PANTS ? pants : part === TINT_SKIN ? skin : part === TINT_HAIR ? hair : null
      if (tint) C.setXYZ(v, C.getX(v) * tint.r, C.getY(v) * tint.g, C.getZ(v) * tint.b)
      if (useSkin && anim && SI && SW) {
        const px = P.getX(v), py = P.getY(v), pz = P.getZ(v)
        const nx = N.getX(v), ny = N.getY(v), nz = N.getZ(v)
        let sx = 0, sy = 0, sz = 0, snx = 0, sny = 0, snz = 0, wSum = 0
        for (let k = 0; k < 4; k++) {
          const w = k === 0 ? SW.getX(v) : k === 1 ? SW.getY(v) : k === 2 ? SW.getZ(v) : SW.getW(v)
          if (w <= 1e-4) continue
          const bi = Math.round(k === 0 ? SI.getX(v) : k === 1 ? SI.getY(v) : k === 2 ? SI.getZ(v) : SI.getW(v))
          const o = (row * anim.width + bi * 3) * 4
          const d = anim.data
          sx += w * (d[o]! * px + d[o + 1]! * py + d[o + 2]! * pz + d[o + 3]!)
          sy += w * (d[o + 4]! * px + d[o + 5]! * py + d[o + 6]! * pz + d[o + 7]!)
          sz += w * (d[o + 8]! * px + d[o + 9]! * py + d[o + 10]! * pz + d[o + 11]!)
          snx += w * (d[o]! * nx + d[o + 1]! * ny + d[o + 2]! * nz)
          sny += w * (d[o + 4]! * nx + d[o + 5]! * ny + d[o + 6]! * nz)
          snz += w * (d[o + 8]! * nx + d[o + 9]! * ny + d[o + 10]! * nz)
          wSum += w
        }
        if (wSum > 1e-4) {
          P.setXYZ(v, sx, sy, sz)
          const nl = Math.hypot(snx, sny, snz) || 1
          N.setXYZ(v, snx / nl, sny / nl, snz / nl)
        }
        if (t.facing < 0) {
          L.setX(v, -L.getX(v))
          L.setZ(v, -L.getZ(v))
        }
      } else if (t.facing < 0) {
        P.setX(v, -P.getX(v))
        P.setZ(v, -P.getZ(v))
        N.setX(v, -N.getX(v))
        N.setZ(v, -N.getZ(v))
        L.setX(v, -L.getX(v))
        L.setZ(v, -L.getZ(v))
      }
      if (P.getY(v) > top) top = P.getY(v)
    }
    g.deleteAttribute('skinIndex')
    g.deleteAttribute('aSkinIdx')
    g.deleteAttribute('skinWeight')
    g.deleteAttribute('aPart')
    g.computeBoundingSphere()
    out.push({
      geometry: g,
      nearGeometry: null,
      tpl: i,
      age: AGE_INDEX[t.spec.age] ?? 1,
      height: top,
      shirt: m.defaultShirt,
      pants: m.defaultPants,
      tone: m.defaultTone,
      tris: m.tris,
    })
  }
  return out
}

export function createGlolCrowdPool(tier: MldTier, parent: THREE.Object3D): GlolCrowdPool {
  const owner = {}
  // 设施若早于人群池挂载并订阅了未认领期约，直接认领；已有池占着则换新期约。
  const templatesDeferred =
    crowdTemplatesDeferred.owner === null
      ? ((crowdTemplatesDeferred.owner = owner), crowdTemplatesDeferred)
      : (crowdTemplatesDeferred = makeTemplatesDeferred(owner))
  const budget = GLOL_PEOPLE_BUDGET[tier]
  const halfRateDistSq = budget.halfRateDist * budget.halfRateDist
  const group = new THREE.Group()
  group.name = 'mld-crowd-glol'

  let ready = false
  let disposed = false
  let loading: Promise<boolean> | null = null
  let syncGaitFn: ((view: PasserbyGait, speed: number, dt: number) => void) | null = null
  let instanceFn: ((t: PasserbyTemplate, speed: number) => PasserbyGait) | null = null
  let disposePartsFn: ((root: THREE.Object3D) => void) | undefined

  const templates: PasserbyTemplate[] = []
  const facings: number[] = []
  const baked: GlolBakedTemplate[] = []
  const slots: RiggedSlot[] = []
  /** 换下来的带骨骼克隆按模板留着复用（克隆共享模板几何与材质，不新编着色器）。 */
  const spare: PasserbyGait[][] = []
  const candByAgent = new Map<number, number>()
  const keptSlots: RiggedSlot[] = []
  const freeSlots: RiggedSlot[] = []
  const unclaimed: number[] = []
  const receiveShadow = tier === 'desktop'
  let trackFn: GlolTrackFn | undefined

  const makeInstance = (t: number): PasserbyGait | null => {
    const tpl = templates[t]
    if (!tpl || !instanceFn) return null
    const gait = instanceFn(tpl, 0)
    gait.instance.rotation.y = facings[t] < 0 ? Math.PI : 0
    prepareGlolCharacter(gait.instance, receiveShadow, false)
    // 换身时才克隆的模板也要入账（克隆共享模板几何 / 材质）。
    trackFn?.(gait.instance, 'crowd-glol')
    return gait
  }

  /** 槽位换成模板 t 的克隆（同模板不换）。 */
  const wear = (slot: RiggedSlot, t: number) => {
    if (slot.tpl === t && slot.gait) return
    if (slot.gait) {
      slot.root.remove(slot.gait.instance)
      ;(spare[slot.tpl] ??= []).push(slot.gait)
    }
    const gait = spare[t]?.pop() ?? makeInstance(t)
    slot.gait = gait
    slot.tpl = gait ? t : -1
    if (gait) slot.root.add(gait.instance)
  }

  const updateSlot = (slot: RiggedSlot, c: RiggedCandidate, dt: number, frame: number, newlyAssigned: boolean) => {
    const gait = slot.gait
    if (!gait) return
    slot.root.position.set(c.x, c.y, c.z)
    slot.root.rotation.y = c.yaw
    slot.root.scale.setScalar(c.scale)
    slot.root.visible = true

    if (newlyAssigned) {
      const moving = c.speed > MOVE_SPEED_EPS
      gait.moving = moving
      gait.walkWeight = moving ? 1 : 0
      syncGaitFn?.(gait, c.speed, 0)
      gait.mixer.update(0)
      slot.animAcc = 0
      return
    }

    slot.animAcc += dt
    if (c.camDistSq > halfRateDistSq && ((frame + slot.index) & 1) !== 0) {
      return
    }
    const stepDt = Math.min(0.15, slot.animAcc)
    slot.animAcc = 0
    syncGaitFn?.(gait, c.speed, stepDt)
    gait.mixer.update(stepDt)
  }

  const hideAll = () => {
    for (const slot of slots) {
      slot.agentId = -1
      slot.animAcc = 0
      slot.root.visible = false
    }
  }

  const releaseGait = (g: PasserbyGait) => {
    g.mixer.stopAllAction()
    g.mixer.uncacheRoot(g.instance)
    disposeSkeletons(g.instance)
    g.instance.removeFromParent()
  }

  return {
    get ready() {
      return ready
    },
    maxRigged: budget.maxRigged,
    maxCamDist: budget.maxCamDist,
    nearMax: budget.nearTris > 0 ? budget.nearMax : 0,
    nearDist: budget.nearDist,
    nearPeak: budget.nearTris > 0 && budget.nearPeak ? budget.nearMax : 0,
    baked,
    start(onTrack) {
      if (disposed || loading || budget.templates <= 0 || !isBrowserRuntime() || bakeOffForVerify()) return
      trackFn = onTrack
      loading = (async () => {
        try {
          const [trafficMod, charMod] = await Promise.all([
            import('../../../traffic/crowd.ts'),
            import('../../../walk/character.ts'),
          ])
          if (disposed) return false
          syncGaitFn = trafficMod.passerbyGait
          instanceFn = trafficMod.passerbyInstance
          disposePartsFn = charMod.disposeCharacterParts

          const rng = mulberry32(PASSERBY_SEED)
          const looks = Array.from({ length: budget.templates }, (_, i) =>
            trafficMod.randomPasserby(rng, PARK_AGES[i % PARK_AGES.length]),
          )
          const built = await Promise.allSettled(looks.map(look => trafficMod.buildPasserby(look, rng)))
          if (disposed) {
            for (const item of built) {
              if (item.status === 'fulfilled') disposeGlolTree(item.value.scene, disposePartsFn)
            }
            return false
          }

          // 烘焙：每个模板取一份待机姿势克隆，CPU 求蒙皮后减面成实例游客几何（逐个让出主线程）。
          const ok: { tpl: PasserbyTemplate; look: (typeof looks)[number] }[] = []
          built.forEach((item, i) => {
            if (item.status === 'fulfilled') ok.push({ tpl: item.value, look: looks[i] })
          })
          const done: GlolBakedTemplate[] = []
          for (const { tpl, look } of ok) {
            if (disposed) break
            const t = templates.length
            templates.push(tpl)
            clearNpcMaterials(tpl.scene)
            const probe = trafficMod.passerbyInstance(tpl, 0)
            const facing = glolFacing(probe.instance)
            facings[t] = facing
            if (facing < 0) {
              probe.instance.rotation.y = Math.PI
              probe.instance.updateMatrixWorld(true)
            }
            try {
              const [b, hd] = bakeGlolFigureTiers(probe.instance, budget.nearTris > 0 ? [budget.bakeTris, budget.nearTris] : [budget.bakeTris])
              done.push({
                geometry: b.geometry,
                nearGeometry: hd?.geometry ?? null,
                tpl: t,
                age: AGE_INDEX[look.age] ?? 1,
                height: look.height,
                shirt: b.shirt,
                pants: b.pants,
                tone: toneOf(look),
                tris: b.tris,
              })
            } catch (err) {
              console.warn('Merryland GLOL bake failed for one template', err)
            }
            probe.mixer.stopAllAction()
            probe.mixer.uncacheRoot(probe.instance)
            await yieldFrame()
          }
          if (disposed) {
            for (const b of done) {
              b.geometry.dispose()
              b.nearGeometry?.dispose()
            }
            return false
          }
          // 一次性公布：人群只在全部模板烘完后整体切换，不会半套模板分配外观。
          baked.push(...done)
          if (done.length > 0 && !disposed) templatesDeferred.resolve(baked)

          for (let t = 0; t < templates.length && slots.length < budget.maxRigged; t++) {
            const slotRoot = new THREE.Group()
            slotRoot.name = `mld-crowd-glol-${slots.length}`
            slotRoot.visible = false
            group.add(slotRoot)
            const slot: RiggedSlot = { index: slots.length, root: slotRoot, gait: null, tpl: -1, agentId: -1, animAcc: 0 }
            wear(slot, t)
            slots.push(slot)
          }

          if (slots.length > 0) {
            parent.add(group)
            onTrack?.(group, 'crowd-glol')
            ready = true
          }
          return ready || baked.length > 0
        } catch (err) {
          console.warn('Merryland GLOL crowd load failed, using instanced crowd only', err)
          return false
        }
      })()
    },
    wait(timeoutMs = GLOL_WARM_TIMEOUT_MS) {
      return waitWithTimeout(loading, ready || baked.length > 0, timeoutMs)
    },
    setWarmVisible(on) {
      if (disposed || !ready) return
      for (const slot of slots) {
        slot.root.visible = on ? true : slot.agentId >= 0
      }
    },
    sync(cands, count, maxActive, dt, frame) {
      const limit = Math.min(maxActive, slots.length)
      if (disposed || !ready || limit <= 0 || count <= 0) {
        hideAll()
        return 0
      }
      const nT = templates.length

      candByAgent.clear()
      for (let i = 0; i < count; i++) {
        cands[i].claimed = false
        candByAgent.set(cands[i].agentId, i)
      }

      // 优先保持仍在候选集内的已有槽位，避免在边界或相近距离处频繁闪切。
      keptSlots.length = 0
      freeSlots.length = 0
      for (const slot of slots) {
        if (slot.agentId >= 0) {
          if (candByAgent.has(slot.agentId)) {
            keptSlots.push(slot)
            continue
          }
          slot.agentId = -1
          slot.animAcc = 0
          slot.root.visible = false
        }
        freeSlots.push(slot)
      }

      if (keptSlots.length > limit) {
        keptSlots.sort((a, b) => cands[candByAgent.get(a.agentId)!].camDistSq - cands[candByAgent.get(b.agentId)!].camDistSq)
        while (keptSlots.length > limit) {
          const evicted = keptSlots.pop()!
          evicted.agentId = -1
          evicted.animAcc = 0
          evicted.root.visible = false
          freeSlots.push(evicted)
        }
      }

      let active = 0
      for (const slot of keptSlots) {
        const c = cands[candByAgent.get(slot.agentId)!]
        c.claimed = true
        updateSlot(slot, c, dt, frame, false)
        active++
      }

      if (active < limit && freeSlots.length > 0) {
        unclaimed.length = 0
        for (let i = 0; i < count; i++) {
          if (!cands[i].claimed) unclaimed.push(i)
        }
        unclaimed.sort((ia, ib) => cands[ia].camDistSq - cands[ib].camDistSq)

        for (let u = 0; u < unclaimed.length && active < limit && freeSlots.length > 0; u++) {
          const c = cands[unclaimed[u]]
          // 与远处烘焙游客同一模板：走近换成带骨骼真身时外形不跳。
          const want = ((c.tpl % nT) + nT) % nT
          let pick = freeSlots.findIndex(s => s.tpl === want)
          if (pick < 0) pick = 0
          const slot = freeSlots.splice(pick, 1)[0]
          wear(slot, want)
          if (!slot.gait) {
            freeSlots.push(slot)
            continue
          }
          slot.agentId = c.agentId
          slot.animAcc = 0
          c.claimed = true
          updateSlot(slot, c, dt, frame, true)
          active++
        }
      }

      for (const slot of freeSlots) slot.root.visible = false
      return active
    },
    instanceOf(agentId) {
      if (disposed || agentId < 0) return null
      for (const slot of slots) if (slot.agentId === agentId && slot.gait && slot.root.visible) return slot.gait.instance
      return null
    },
    hideAll,
    dispose() {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      ready = false
      if (crowdTemplatesDeferred.owner === owner) crowdTemplatesDeferred = makeTemplatesDeferred(null)
      let geometries = 0
      let materials = 0

      for (const slot of slots) {
        if (slot.gait) releaseGait(slot.gait)
        slot.gait = null
        slot.root.removeFromParent()
      }
      for (const list of spare) for (const g of list ?? []) releaseGait(g)
      spare.length = 0
      for (const tpl of templates) {
        const c = disposeGlolTree(tpl.scene, disposePartsFn)
        geometries += c.geometries
        materials += c.materials
      }
      for (const b of baked) {
        b.geometry.dispose()
        geometries++
        if (b.nearGeometry) {
          b.nearGeometry.dispose()
          geometries++
        }
      }
      baked.length = 0
      group.removeFromParent()
      slots.length = 0
      templates.length = 0
      candByAgent.clear()
      keptSlots.length = 0
      freeSlots.length = 0
      unclaimed.length = 0
      syncGaitFn = null
      instanceFn = null
      return { geometries, materials, textures: 0 }
    },
  }
}
