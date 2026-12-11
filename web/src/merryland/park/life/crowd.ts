/**
 * 生命层人群（L2）：life/sim 纯模拟 + 近景主城带骨骼 NPC（桌面 ≤ 2，≤ 14 m）+ 近圈主城路人烘焙游客 + 中圈色块 + 接地圆影 + 吉祥物巡游。
 *
 * - 只在「已迁移片区卡」的区（R3：gate / china）内模拟：园路图截子图（去渡船），目的地全部来自片区卡
 *   （设施排队、crowd.linger 驻足点、photo / look / buy / rest 节拍）。
 * - 渲染：near ≤ 60 m（移动 42 m）画主城路人烘焙游客（glol-bake.ts：桌面 6 / 移动 4 个模板 × ≈ 520 / 320 △，
 *   按年龄档分给游客；烘好前 / 失败时近圈不画人；中圈色块只画在离相机 MID_CLEAR.m 外），mid ≤ 190 m（移动 130 m）画 28 △ 色块（衣色取模板）；
 *   ride 中的流程游客（V2-A）按真实座位画成坐姿（life/seated.ts，同模板 / 同名额），上下座过渡隐去。桌面档离相机 ≤ 14 m 的最多 2 位升级为同模板的带骨骼真身，并从实例化近圈剔除不重复画。
 * - 同舱画全（V2 seatx）：玩家那一班（ride-groups playerBatch）在座、离玩家 ≤ CREW_M 的乘客最先发近模名额（LIFE_DRAW.crew 人，同舱在前），
 *   园里的行人随后按剩下的名额排；玩家不在车上 / 船上（最近的在座同班乘客 > CREW_ON_M；连着两帧找不到时 CREW_RETRY 帧才再查一次）时这一步不做，名额与以前一致。
 * - R3b 视锥选取：近 / 中名额只发给相机视锥内的人（镜头背后的不占名额、不出三角形）。
 * - 避镜（12-04 老板反馈⑤ 改）：CPU 只做视锥选取，不再整人剔除；贴镜头（≤ 1.2 m）与挡在相机 → 玩家视锥里的部分
 *   由游客材质的 kit.mldClearCut 逐片元抖动渐隐（烘焙游客 / 吉祥物走 toon clear 槽，带骨骼真身材质包 withCamClear），
 *   站在玩家身后 / 身侧的人照画，带骨骼名额也照常分配。
 * - 驻足 / 拍照的人散开：驻足 = 三人一组围聊（向日葵排布），拍照 = 摆拍者 + 3 m 外举机者成对，方向背向地标。
 *   散点先推出障碍，落水 / 高差 > 0.45 m 则退回模拟位置。
 * - 实例化 DC：近 ≤ 模板数（同屏出现的模板各 1）+ 圆影 1（移动档不画圆影）+ 中 1 + 吉祥物 1；桌面另增至多 2 位带骨骼 NPC。
 */
import * as THREE from 'three'
import { floorAt, isWater, pushOutObstacles, type MldExtraObstacles } from '../../collision.ts'
import { footFloor, makeFootState } from './crowd-feet.ts'
import type { DisposeCounts } from '../../kit.ts'
import { createPathQuery } from '../core/paths.ts'
import { QUEUE_ROUNDS, type Crowd, type GuestAgent, type LandSpec, type MldTier, type PathEdge, type PathGraph, type PathNode, type PathQuery, type StreamView } from '../core/types.ts'
import type { ToonSet } from '../style/toon.ts'
import type { XZ } from '../survey.ts'
import { templateOfLook } from './glol-bake.ts'
import { GLOL_WARM_TIMEOUT_MS, createGlolCrowdPool, type GlolBakedTemplate, type GlolCrowdPool, type GlolTrackFn, type RiggedCandidate } from './glol-people.ts'
import { FRAMES_PER_BODY, createGpuSkinMaterial, createProtoALoader, seatedSkinMatrix, writeAnimRow, type ProtoALoader } from './glol-gpu-skin.ts'
import { PROTO_B_MAX_DIST, createProtoBPool, matchProtoTemplate, type ProtoBPool } from './glol-proto-b.ts'
import {
  createMascot,
  getExtraMascot,
  type MascotLandmark,
  type MascotPlayerLike,
  type MascotStepContext,
  type MascotWalker,
} from './mascot.ts'
import { addGuestAttributes, blobTexture, crowdMaterial, figureGeometry, shadowMesh, writeMatrix } from './mesh.ts'
import { buildLooks } from './looks.ts'
import { createCrowdSim, type CrowdDestination, type CrowdFlow } from './sim.ts'
import { playerBatch } from './ride-groups.ts'
import { SEATED_RIDES, SEAT_CAM_M, SEAT_SAME_M, SEAT_STAND_EYE_M, nearAdmit, nearAny, pickCrew, readRiderSeat, seatedMatrix, seatedMidMatrix, type CrewBatch, type CrewPick, type FlowSeatBuf, type FlowSeatInfo, type RiderSeatCtx, type RiderSeatFn } from './seated.ts'
import { sceneLook, type SceneRider } from './seats.ts'
import { photoFullHold } from '../../photo/hold.ts'

/**
 * seatX（V2-A）：近圈名额收紧（峰值档 / 压力下）后，近圈半径内座上的乘客还能借几个近模名额（不超实例容量 near），
 * 免得转起来的大摆 / 海盗船上离得近的人降成中圈色块。满借：桌面 8 × 440 ≈ 3.5k △、移动 4 × 210 ≈ 0.8k △。
 * crew（V2 seatx）：玩家坐着时，同班同舱 / 近旁乘客最多几位先发近模（画舫一舱 7 位 + 邻舱近旁）；他们占的是行人的名额，
 * 近模总数不超过以前（≤ max(名额, crew) ≤ near），三角形 / DC 不加。
 * seatR（V2 上下客收三角）：座上乘客（非 crew）画近模的半径，比行人 nearR 小 —— 远处车上的人身子大半被车 / 座舱挡住，
 * 圈外降成中圈色块（≈ 32 △）；秋千 / 木马入流程后同屏多出的远处乘客（机位 9 桌面 +1.8k △）靠它收回。
 */
export const LIFE_DRAW: Readonly<Record<MldTier, { near: number; mid: number; nearR: number; midR: number; blob: boolean; seatX: number; crew: number; seatR: number }>> = {
  desktop: { near: 96, mid: 150, nearR: 60, midR: 190, blob: true, seatX: 8, crew: 16, seatR: 30 },
  // R1b-5b：移动档近圈 40 → 34（≈ −0.9k △；中圈色块便宜，保 80 撑「人多」）
  mobile: { near: 34, mid: 80, nearR: 42, midR: 130, blob: false, seatX: 4, crew: 12, seatR: 24 },
}

/**
 * 近景清色块（V2-BLOCKFIX）：中圈色块离相机至少 m 米（竖向 FOV 62°，1.7 m 的人在 30 / 24 m 处约占画面高 1/21、1/17）；
 * 更近的人只画烘焙近模——近模名额（峰值档 16）满了每帧最多借 x 个，且不超烘焙近模实例容量 size；借不到 / 模板没到就不画。
 * size ≥ LIFE_DRAW.near：多出的实例只给阈值内借位用，近圈 / 座位名额仍按 LIFE_DRAW.near 算。
 * - 桌面 x = 8、size = 96（8 × 440 ≈ 3.5k △，守三角峰值；29 机位与飞翔台面实测 0 人不画）。
 * - 移动（第三轮）size 34 → 60、x = 44 = size − 峰值档 16：秋千上座帧 24 m 内实测最多 53 人（34 画 + 19 不画），留 ≈ 13% 余量；
 *   多画的人每人 210 △，最坏 +26 × 210 ≈ +5.5k △，DC 不变（同一组模板环）。
 */
export const MID_CLEAR: Readonly<Record<MldTier, { m: number; x: number; size: number }>> = {
  desktop: { m: 30, x: 8, size: 96 },
  mobile: { m: 24, x: 44, size: 60 },
}

/** 离相机 < MID_CLEAR.m 的人能否画近模：模板没到 0（不画）；常规近模名额有空 1；满了按 x 借位 2（调用方借数 + 1，不超实例容量）。 */
/**
 * IDOK-644 阶段 2：NPC 原型 URL 参数（缺省 a = 方案 A1 全量默认，老板已验收）。
 * - 缺省 / mldNpcMode=a：GPU 实例化蒙皮（12/8 模板环，近景上限 16/8，45/32 m 外走远景）；
 * - mldNpcMode=baseline：基线零变化对照；mldNpcMode=b：单材质真 SkinnedMesh 池（20/14 槽，35 m 内由近到远）；
 * - mldClearFix：缺省在 a/b 下开启（npc 让镜），显式 0|1 可切换对比；
 * - mldNpcCap：可选正整数，覆盖 a/b 近景人数上限。
 */
export interface NpcProtoParams {
  readonly mode: 'base' | 'a' | 'b'
  readonly clearFix: boolean
  readonly cap: number | null
}
export function readNpcProtoParams(): NpcProtoParams {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '')
    const raw = q.get('mldNpcMode')
    const mode = raw === 'baseline' || raw === 'base' ? 'base' : raw === 'b' ? 'b' : 'a'
    const cf = q.get('mldClearFix')
    const clearFix = cf === null ? mode !== 'base' : cf === '1'
    const capRaw = Number(q.get('mldNpcCap'))
    const cap = Number.isInteger(capRaw) && capRaw > 0 ? capRaw : null
    return { mode, clearFix, cap }
  } catch {
    return { mode: 'a', clearFix: true, cap: null }
  }
}
/** 方案 A 下近景全走 GPU 实例环，不需要基线带骨骼池：零值桩。 */
const PROTO_A_GLOL_STUB: GlolCrowdPool = {
  ready: false,
  maxRigged: 0,
  maxCamDist: 0,
  nearMax: 0,
  nearDist: 0,
  nearPeak: 0,
  baked: [],
  start() {},
  wait: async () => false,
  setWarmVisible() {},
  sync: () => 0,
  instanceOf: () => null,
  hideAll() {},
  dispose: () => ({ geometries: 0, materials: 0, textures: 0 }),
}
/**
 * 近景高模档本帧名额：峰值档（让位第 4 级）整档关、压力下按 k 收；nearPeak 是贴镜头小半径档的保底（移动 3 m 档 = 满额）。
 */
export function hdCap(peak: boolean, k: number, nearMax: number, nearPeak: number): number {
  return peak ? nearPeak : Math.max(nearPeak, Math.round(nearMax * k))
}
export function clearAdmit(baked: boolean, used: number, cap: number, size: number, lent: number, x: number): 0 | 1 | 2 {
  return baked ? nearAdmit('seat', used, cap, size, lent, x) : 0
}

/** 视锥选取用的人体包围球（相对脚底 0.9 m 高、半径 1.2 m）。 */
const BODY_Y = 0.9
const BODY_R = 1.2
/** 高模档判定点：头肩（脚底上 HD_Y × 体型）离相机下限（m）与「在画面里」判定球半径（m），见 hdAt。 */
const HD_Y = 1.45
const HD_MIN = 0.8
const HD_HEAD_R = 0.3
/** 上座点叠人：同一上座点 STACK_M 内只画编号最小的一位；离玩家脚底 STACK_M 内的不画（站在玩家身体里）。 */
const STACK_M = 0.3
const STACK_MAX = 64
/** 显示位与模拟位偏差：超过 CHASE_M 改为「走过去」（限速追），超过 SNAP_M 才视为真瞬移（重生 / 换区）。 */
const CHASE_M = 1.2
const SNAP_M = 30
/** 走进设施入口后多近算「进去了」（隐去；人仍在模拟里，出来时从入口走出）。 */
const BOARD_M = 0.8
/** 名额缩放速率（每秒）：降慢、升更慢，远处人一个个淡出而不是整片消失。 */
const SCALE_DOWN_PER_S = 0.3
const SCALE_UP_PER_S = 0.12
/**
 * 附加 pass 让位第 4 级（R4 预算收尾）的近圈名额上限：超出的人降成中圈色块（≈ 32 △），人还在。
 * 正门北望（机位 13）近圈 36 人 × 440 △ ≈ 1.6 万 △，封顶 16 人省约 0.9 万 △。
 */
const PEAK_NEAR = 16

const GOLDEN = 2.399963
/** 玩家不在车上时，同班乘客隔这么多帧再查一次。 */
const CREW_RETRY = 15
const SLOTS = 24
const TAU = Math.PI * 2

export interface CrowdOptions {
  readonly tier: MldTier
  /** 已迁移的片区卡（registry.landSpecs()）。 */
  readonly specs: readonly LandSpec[]
  /** 全园园路图（截 specs 所在区的子图）。 */
  readonly paths: PathQuery
  readonly toon: ToonSet
  /** 园区局部系父节点（root）。 */
  readonly parent: THREE.Object3D
  /** 构建期附加障碍（b.extra：树干 / 栏杆 / 摆件）。 */
  readonly obstacles: MldExtraObstacles
  /** 贴图入账（b.textures）。 */
  readonly textures: THREE.Texture[]
  /** 重生点（下车点）与离园点（返程站）。 */
  readonly spawn: readonly XZ[]
  readonly exits: readonly XZ[]
  /** 吉祥物巡游折线（可多条；R3 只有正门一条）。 */
  readonly mascots: readonly (readonly XZ[])[]
  /** 主相机（视锥选取 + 避镜）；缺省则不做两者。 */
  readonly camera?: THREE.Camera
  /** V1 乘坐流程项目（attractionId → 围合几何）：这些项目的游客走排队 → 闸 → 车 → 出口通道，不瞬移。 */
  readonly flows?: ReadonlyMap<string, CrowdFlow>
  /** 园区动画时钟（atmo.uTime），大设施停稳窗按它放行。 */
  readonly rideClock?: () => number
  /**
   * 玩家此刻坐在哪个项目上（人流会话 seating / ride / landed 阶段的项目 id；不在座 = null）。
   * 给了：同班先画只看它，不在座一个座都不读；没给：按同班坐稳乘客离玩家远近推断（seated.ts CREW_ON_M）。
   */
  readonly playerRide?: () => string | null
}

/**
 * V2-DIG 姿态桥（寻宝挖铲，12-06）：插件在 mods.postCrowd（crowd.step 之后、渲染之前）里摆借来 NPC 的手、把铲子贴到手上。
 * 为什么在这里登记：ModCtx 只给 crowd.sim.agents、拿不到人群实例，park.ts / host.ts 按拍板只加 postCrowd 一行、不加 ctx 字段，
 * 所以按 agents 数组（ModCtx.agents 就是它）登记，插件 crowdPoseOf(ctx.agents) 取；人群 dispose 时注销。
 * 只读本帧画法 + 改本帧已写好的那一格 aGait（左臂抬角），不改人流 / 名额 / 画法；不调用就零开销（每格近模多记 3 个数）。
 */
export interface CrowdNearPose {
  /** 烘焙近模网格（geometry 带 aLimb：肢体枢轴 xyz + 部位码）。 */
  readonly mesh: THREE.InstancedMesh
  /** 同网格的 aGait（x 步相、y 摆幅、z 左臂前抬、w 左臂侧抬，rad；见 mesh.ts mldLimbRot）。 */
  readonly gait: THREE.InstancedBufferAttribute
  /** 本帧这位游客在网格里的下标。 */
  readonly index: number
}

export interface CrowdPoseBridge {
  /** 本帧这位游客的带骨骼真身（GLOL 实例）；没占到真身槽 = null。postCrowd 里可改骨，下一帧 crowd.step 之前须还原（隔帧求值时 mixer 不冲）。 */
  rigOf(agentId: number): THREE.Object3D | null
  /** 本帧这位游客画成烘焙近模的那一格（返回对象复用，下次调用前有效）；没画近模 = null。 */
  nearOf(agentId: number): CrowdNearPose | null
}

const poseBridges = new WeakMap<readonly GuestAgent[], CrowdPoseBridge>()

/** 插件拿画这批游客（ModCtx.agents）的人群姿态桥；人群没建 / 已释放返回 null。 */
export function crowdPoseOf(agents: readonly GuestAgent[]): CrowdPoseBridge | null {
  return poseBridges.get(agents) ?? null
}

export interface CrowdHandle extends Crowd {
  /** 入园前预跑模拟（让人流先落到排队 / 广场上）。 */
  warm(seconds: number, focus: XZ): void
  /** V2-A 真人乘客：座位回调（项目 id → 片区登记座位）；接上后 ride 阶段的流程游客坐到真实座位上，null = 照旧隐去。 */
  setSeats(fn: RiderSeatFn | null): void
  /** V2-A 场景乘客（卡丁车绕圈车手、蹦极跳客等设施演示人物）：同模板 / LOD 画，见 life/seats.ts SceneRider。 */
  setSceneRiders(list: readonly SceneRider[]): void
  /** 帧压力护栏：近 / 中 / 带骨骼名额乘以 s（0.3–1），下一帧生效。 */
  setDrawScale(s: number): void
  /** 附加 pass 让位第 4 级（core/pass-yield.ts peakAt）：人群峰值上限，不画带骨骼 NPC、近圈名额封顶 PEAK_NEAR，下一帧生效。 */
  setPeak(on: boolean): void
  /** 异步预建主城带骨骼 NPC 模板池（移动档 / node 环境为空操作）。 */
  startGlol(onTrack?: GlolTrackFn): void
  /** 等待 GLOL NPC 模板池就绪（默认 4 s 超时）。 */
  waitGlol(timeoutMs?: number): Promise<boolean>
  /** warm() 期间临时展开全部带骨骼 NPC 槽位以便 compileAsync 编译着色器。 */
  setGlolWarmVisible(on: boolean): void
  /**
   * seated = 本帧画成坐姿的乘客（近 + 中圈）；crew = 其中玩家同班同舱 / 近旁、先发近模的人数（玩家不在座上 = 0）；
   * baked = 已接管近圈的烘焙模板数（0 = 未就绪 / 失败）；clear = 近景借用近模人数；cut = 近景借不到近模而隐去人数；
   * midMin = 本帧画出的中圈色块离相机最近距离（m；−1 = 本帧未画中圈）；hd = 本帧画成近景高模档的人数；
   * stack = 本帧因叠在同一上座点 / 站进玩家身体里而不画的等上座者人数。
   */
  stats(): { simulated: number; near: number; mid: number; rigged: number; seated: number; crew: number; baked: number; clear: number; cut: number; midMin: number; hd: number; stack: number }
  /** IDOK-644 诊断：本帧画出的全部活跃 NPC 世界位置（园区局部系）+ 活动标签；只读快照。 */
  debugPositions(): { x: number; y: number; z: number; yaw: number; activity: string }[]
  /** 实体碰撞：把玩家位置 (x, z, r) 柔和推出近处地面 NPC 与巡游皮索的实体圆柱（零分配写 out，返回是否发生推离）。 */
  pushOutPeople(x: number, z: number, r: number, out: { x: number; z: number }): boolean
  /** 供出站口三辊闸驱动：收集离玩家 maxDist 米内的地面活跃 NPC 列表（零分配复用 out）。 */
  nearbyWalkers(out: { id: number; x: number; z: number }[], maxDist: number, px: number, pz: number): number
  /** 同步园区合影 / 占用状态给巡游皮索。 */
  setMascotState(photoActive: boolean, blocked: boolean): void
  /** 巡游皮索近身 F 互动提示（击掌 / 同框合影）。 */
  mascotHud(px: number, pz: number, blocked: boolean): { prompt: string; act: string } | null
  /** 触发最近巡游皮索的 F 互动。 */
  mascotInteract(player: MascotPlayerLike): boolean
  /** 空格切皮索合影 Pose（巡游与全园偶遇皮索统一接管）。 */
  cycleMascotPose(px: number, pz: number): string | null
  /** 拍票根前调用：若附近/画面内有皮索，立刻切定格 Pose + 粒子迸发并返回票根彩蛋信息。 */
  snapNearbyMascot(px: number, pz: number, camX: number, camZ: number, fwdX: number, fwdZ: number): { poseLabel: string; line: string } | null
  /** 取出巡游皮索待弹 toast（无则返回 null）。 */
  takeMascotToast(): string | null
}

// ── 子图 ────────────────────────────────────────────────────────────────

function subGraph(g: PathGraph, lands: ReadonlySet<string>): PathGraph {
  const map = new Int32Array(g.nodes.length).fill(-1)
  const nodes: PathNode[] = []
  const edges: PathEdge[] = []
  const take = (id: number): number => {
    if (map[id] < 0) {
      map[id] = nodes.length
      nodes.push({ ...g.nodes[id], id: nodes.length })
    }
    return map[id]
  }
  for (const e of g.edges) {
    if (e.kind === 'ferry') continue
    const na = g.nodes[e.a]
    const nb = g.nodes[e.b]
    if (!na || !nb) continue
    if (!lands.has(e.land) && !(lands.has(na.land) && lands.has(nb.land))) continue
    const a = take(e.a)
    const b = take(e.b)
    edges.push({ ...e, id: edges.length, a, b })
  }
  const adjacency: number[][] = nodes.map(() => [])
  for (const e of edges) {
    adjacency[e.a].push(e.id)
    if (e.b !== e.a) adjacency[e.b].push(e.id)
  }
  return { nodes, edges, adjacency }
}

// ── 目的地 ──────────────────────────────────────────────────────────────

function destinationsOf(specs: readonly LandSpec[], exits: readonly XZ[], flows?: ReadonlyMap<string, CrowdFlow>): CrowdDestination[] {
  const out: CrowdDestination[] = []
  for (const spec of specs) {
    const draw = spec.crowd.draw
    const land = spec.id
    for (const a of spec.attractions) {
      if (a.queue.length < 2 || a.capacity <= 0) continue
      const w = 2.2 * draw * (a.kind === 'transport' ? 1.5 : 1) * (1 + 0.15 * a.thrill)
      const flow = flows?.get(a.id)
      // 流程项目：排队折线 = 围合迷宫（[0] 队头闸 … 末点牌坊）
      const queue = flow ? flow.geo.queue : a.queue
      out.push({ id: a.id, at: a.entrance, weight: w, kind: 'attraction', queue, capacity: a.capacity, rounds: QUEUE_ROUNDS[a.kind], cycleS: a.cycleS, land, flow })
    }
    spec.crowd.linger.forEach((p, i) => out.push({ id: `${land}.linger-${i}`, at: p, weight: 1.2 * draw, kind: 'linger', land }))
    for (const b of spec.beats) {
      // lands/beats.fillRoadBeats 补的沿路节拍（`${land}.road-n`）很多：权重压低，只让少数人在路边驻足
      const filler = /\.road-\d+$/.test(b.id)
      if (b.kind === 'photo') out.push({ id: b.id, at: b.at, weight: 1.5 * draw, kind: 'photo', land })
      else if (b.kind === 'look' || b.kind === 'buy') out.push({ id: b.id, at: b.at, weight: (filler ? 0.12 : 0.5) * draw, kind: 'linger', land })
      else if (b.kind === 'rest') out.push({ id: b.id, at: b.at, weight: 0.6 * draw, kind: 'bench', land })
    }
  }
  exits.forEach((p, i) => out.push({ id: `exit-${i}`, at: p, weight: 0.4, kind: 'exit' }))
  return out
}

/** 烘焙游客：模板 → 一个实例化网格。 */
interface BakedRing {
  readonly mesh: THREE.InstancedMesh
  readonly arr: Float32Array
  readonly attrs: ReturnType<typeof addGuestAttributes>
  n: number
  /** 同模板的近景高模档（桌面；没烘时为 null）。 */
  readonly hd: BakedRing | null
  /** IDOK-644 方案 A：GPU 蒙皮环（aAnim 逐实例行号 + 性别行偏移 + 烘焙坐姿髋高；flip = 烘焙转正 π 翻转记号，供握铲肢旋）。 */
  readonly proto?: { anim: THREE.InstancedBufferAttribute; bodyOffset: number; tpl: number; sitHipY: number; flip: number }
}

// ── 散点 ────────────────────────────────────────────────────────────────

interface DestInfo {
  readonly at: XZ
  readonly kind: CrowdDestination['kind']
  readonly phase: number
  /** 拍照：举机者相对摆拍者的方向；alt = 两侧交替（找不到地标侧）。 */
  readonly shoot: XZ
  readonly alt: boolean
  next: number
}

function hashStr(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function shootDir(at: XZ, paths: PathQuery, obstacles: MldExtraObstacles): { dir: XZ; alt: boolean } {
  const hit = paths.nearest(at[0], at[1], 14)
  if (!hit) return { dir: [1, 0], alt: true }
  const pt = paths.pointAt(hit.edge, hit.s)
  const ox = pt.x - at[0]
  const oz = pt.z - at[1]
  const off = Math.hypot(ox, oz)
  // 锚点在路外：举机者站到路上
  if (off > 1.5) return { dir: [ox / off, oz / off], alt: false }
  // 锚点在路上：探路两侧，被障碍推开 / 落水的一侧是地标，举机者站另一侧
  const nx = -pt.dz
  const nz = pt.dx
  for (const sg of [1, -1]) {
    for (const d of [2.5, 4, 6]) {
      const px = at[0] + nx * sg * d
      const pz = at[1] + nz * sg * d
      const q = pushOutObstacles(px, pz, 0.3, obstacles)
      if (isWater(px, pz) || Math.hypot(q.x - px, q.z - pz) > 0.05) return { dir: [-nx * sg, -nz * sg], alt: false }
    }
  }
  return { dir: [nx, nz], alt: true }
}

// ── 人群 ────────────────────────────────────────────────────────────────

export function createCrowd(opts: CrowdOptions): CrowdHandle {
  const { tier, specs, obstacles } = opts
  const proto = readNpcProtoParams()
  const protoOn = proto.mode !== 'base'
  const nearCap = proto.cap ?? (proto.mode === 'a' ? (tier === 'desktop' ? 16 : 8) : tier === 'desktop' ? 20 : 14)
  const cfg = protoOn
    ? { ...LIFE_DRAW[tier], near: nearCap, nearR: proto.mode === 'a' ? (tier === 'desktop' ? 45 : 32) : PROTO_B_MAX_DIST, seatR: proto.mode === 'a' ? (tier === 'desktop' ? 45 : 32) : PROTO_B_MAX_DIST }
    : LIFE_DRAW[tier]
  const lands = new Set<string>(specs.map(s => s.id))
  const paths = createPathQuery(subGraph(opts.paths.graph, lands))
  const dests = destinationsOf(specs, opts.exits, opts.flows)
  const sim = createCrowdSim({ paths, destinations: dests, tier, spawn: opts.spawn, rideClock: opts.rideClock })
  /** 流程游客在车上（隐去）→ 出站时显示位直接落到下客站台，不从车里穿过去。 */
  const hidRide = new Uint8Array(sim.agents.length)
  // V2-A 坐着的流程游客：座位读数 + 上一帧偏航（座位视线为零时沿用）
  let seatFn: RiderSeatFn | null = null
  const seatEye = new THREE.Vector3()
  const seatFwd = new THREE.Vector3()
  const seatCtx: RiderSeatCtx = { stage: 'ride', rideT: 0, slot: 0, npc: true, pose: 'sit' }
  const flowSeatOut: FlowSeatBuf = { id: '', stage: '', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0, h: 0 }
  const seatYaw = new Float32Array(sim.agents.length)
  /** 本帧已占的座（眼位 xyz）：同座只画一人。 */
  const SEAT_TAKEN_MAX = 512
  const seatTaken = new Float32Array(SEAT_TAKEN_MAX * 3)
  let nTaken = 0
  let nSeated = 0
  /**
   * 本帧原地等上座（board 且没在走）的人：上一帧显示位 x / z 与编号（V2-BLOCKFIX R3）。
   * sim 让 load 段的人都等在同一上座点（秋千上座帧实测 2 m 处厘米内叠 13 人），近处叠成头发 / 衣角互相穿插的碎面尖刺。
   */
  const stackPts = new Float32Array(STACK_MAX * 3)
  let nStackPts = 0
  let nStack = 0
  /** 本帧乘客借走的近模名额（LIFE_DRAW.seatX）。 */
  let nSeatX = 0
  // V2 seatx 同舱画全：玩家这一班的同舱 / 近旁乘客（pickCrew）本帧已先画（crewMark = frame），主循环跳过
  const crewPicks: CrewPick[] = []
  /** 名单上的人都已离开本项目的班（不再读座）。 */
  const crewDone = new WeakSet<CrewBatch>()
  /** 上一帧玩家坐的项目（先查它）。 */
  let crewRide: string | null = null
  /** 连着两帧没找到同班乘客（玩家不在车上）后，到这一帧再查（CREW_RETRY 帧一查，不每帧扫全部坐姿项目读座）。 */
  let crewNext = 0
  /** 上一帧入选的同班乘客数（车上偶有一帧 0 不进节流，下一帧照查）。 */
  let crewLast = 0
  /** 本帧先发近模的同班乘客数。 */
  let nCrew = 0
  /** V2-A 场景乘客与各人上一帧偏航（按登记顺序摊平）。 */
  let scene: readonly SceneRider[] = []
  let sceneYaw = new Float32Array(0)
  const sceneM = new THREE.Matrix4()
  const looks = buildLooks(protoOn)
  const N = sim.agents.length
  const crewMark = new Int32Array(N).fill(-1)
  /** pickCrew 读过的座（眼位 xyz + 视线 xyz + 身姿），drawCrew 直接用，不再读第二遍。 */
  const crewSeat = new Float32Array(N * 6)
  const crewPose = new Uint8Array(N)
  const POSES = ['sit', 'stand', 'walk'] as const

  const destInfo = new Map<string, DestInfo>()
  for (const d of dests) {
    if (d.kind !== 'linger' && d.kind !== 'photo') continue
    const s = d.kind === 'photo' ? shootDir(d.at, paths, obstacles) : { dir: [1, 0] as XZ, alt: false }
    destInfo.set(d.id, { at: d.at, kind: d.kind, phase: (hashStr(d.id) % 6283) / 1000, shoot: s.dir, alt: s.alt, next: 0 })
  }

  // ── 网格 ──
  const { material, lift } = crowdMaterial(opts.toon)
  const figGeo = figureGeometry()
  const figAttrs = addGuestAttributes(figGeo, cfg.mid)
  const mid = new THREE.InstancedMesh(figGeo, material, cfg.mid)
  mid.name = 'mld-crowd-mid'
  mid.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mid.frustumCulled = false
  mid.castShadow = false
  mid.receiveShadow = tier === 'desktop'
  mid.count = 0
  mid.visible = false
  const blob = blobTexture()
  opts.textures.push(blob)
  /** 烘焙近模实例容量（≥ cfg.near；多出的只给离相机 MID_CLEAR.m 内的借位用）。 */
  const nearSize = Math.max(cfg.near, protoOn ? cfg.near : MID_CLEAR[tier].size)
  const shadows = shadowMesh(nearSize + opts.mascots.length, blob)
  const shadowMat = shadows.material as THREE.MeshBasicMaterial
  const mascots: MascotWalker[] = opts.mascots
    .filter(r => r.length >= 2)
    .map((r, idx) => createMascot(opts.toon, r, { tier, name: `mld-mascot-${idx}` }))
  const mascotLandmarks: MascotLandmark[] = opts.specs.flatMap(l => l.landmarks.map(lm => ({ x: lm.site.x, z: lm.site.z })))
  let mascotPhotoActive = false
  let mascotBlocked = false
  opts.parent.add(mid, shadows, ...mascots.map(w => w.root))

  // ── 近景主城带骨骼 NPC 池（基线桌面 ≤ 2 / 移动 0；方案 A 零值桩 + GPU 环；方案 B 真 SkinnedMesh 池） ──
  const protoA: ProtoALoader | null = proto.mode === 'a' ? createProtoALoader(tier) : null
  const glol: GlolCrowdPool = proto.mode === 'b'
    ? createProtoBPool(tier, opts.parent, opts.toon, proto.clearFix, proto.cap, lift)
    : proto.mode === 'a'
      ? PROTO_A_GLOL_STUB
      : createGlolCrowdPool(tier, opts.parent)
  const protoB: ProtoBPool | null = proto.mode === 'b' ? (glol as ProtoBPool) : null
  let protoBMatched = false
  let gpuMat: THREE.MeshLambertMaterial | null = null
  const maxRigDistSq = glol.maxCamDist * glol.maxCamDist
  const closePool: RiggedCandidate[] = []

  // ── 主城路人烘焙游客（模板就绪后接管近圈；外观 → 模板 / 缩放 / 中圈衣色一次算好） ──
  const baked: BakedRing[] = []
  let bakedOn = false
  /** 账本登记（startGlol 传入）：烘焙网格建好就入账，离园自检不漏。 */
  let trackGlol: GlolTrackFn | undefined
  const tplOfLook = new Int16Array(256).fill(-1)
  const tplScale = new Float32Array(256).fill(1)
  const tplHeight = new Float32Array(256).fill(1)
  const tplShirt = new Float32Array(256 * 4)
  const tplPants = new Float32Array(256 * 4)
  const setupBaked = (tpls: readonly GlolBakedTemplate[]) => {
    const ages = tpls.map(t => t.age)
    for (let l = 0; l < 256; l++) {
      const t = templateOfLook(looks.age[l], l, ages)
      const tpl = tpls[t]
      tplOfLook[l] = t
      // 模板几何已含主城身高：成人只留 ±5% 个体差，儿童按园区身高缩学生模板。
      const k = looks.scale[l] / tpl.height
      tplScale[l] = looks.age[l] === 4 ? k : Math.min(1.05, Math.max(0.95, k))
      tplHeight[l] = tpl.height
      tplShirt.set([tpl.shirt[0], tpl.shirt[1], tpl.shirt[2], tpl.tone], l * 4)
      tplPants.set([tpl.pants[0], tpl.pants[1], tpl.pants[2], -1], l * 4)
    }
    const ring = (geo: THREE.BufferGeometry, cap: number, name: string, hd: BakedRing | null): BakedRing => {
      const attrs = addGuestAttributes(geo, cap)
      const mesh = new THREE.InstancedMesh(geo, material, cap)
      mesh.name = name
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.castShadow = false
      mesh.receiveShadow = tier === 'desktop'
      mesh.count = 0
      mesh.visible = false
      opts.parent.add(mesh)
      trackGlol?.(mesh, 'crowd-glol-baked')
      return { mesh, arr: mesh.instanceMatrix.array as Float32Array, attrs, n: 0, hd }
    }
    for (const tpl of tpls) {
      const i = baked.length
      const hd = tpl.nearGeometry && glol.nearMax > 0 ? ring(tpl.nearGeometry, glol.nearMax, `mld-crowd-glol-baked-hd-${i}`, null) : null
      baked.push(ring(tpl.geometry, nearSize, `mld-crowd-glol-baked-${i}`, hd))
    }
    bakedOn = true
  }
  /** 模板就绪后的有效身高系数（中圈 / 圆影同口径）。 */
  const bodyScale = (look: number) => (bakedOn ? tplScale[look] * tplHeight[look] : looks.scale[look])
  /** IDOK-644 方案 A：GPU 蒙皮环接管近圈（合并几何未缩放，身高 / 体型全在实例矩阵）。 */
  const setupProtoA = (loader: ProtoALoader) => {
    const anim = loader.anim
    if (!anim) return
    const tpls = loader.templates
    for (let l = 0; l < 256; l++) {
      const t = matchProtoTemplate(tpls, looks.sex[l], looks.age[l], l, looks.kind[l], looks.acc[l])
      tplOfLook[l] = t
      tplScale[l] = looks.scale[l]
      tplHeight[l] = 1
      const l4 = l * 4
      tplShirt.set([looks.shirt[l4], looks.shirt[l4 + 1], looks.shirt[l4 + 2], looks.shirt[l4 + 3]], l4)
      tplPants.set([looks.pants[l4], looks.pants[l4 + 1], looks.pants[l4 + 2], -1], l4)
    }
    const mat = createGpuSkinMaterial(opts.toon, anim.texture, proto.clearFix, lift)
    gpuMat = mat
    tpls.forEach((tpl, i) => {
      const geo = tpl.merged.geometry
      const attrs = addGuestAttributes(geo, nearSize)
      const animAttr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, nearSize) * 4), 4)
      animAttr.setUsage(THREE.DynamicDrawUsage)
      geo.setAttribute('aAnim', animAttr)
      const mesh = new THREE.InstancedMesh(geo, mat, nearSize)
      mesh.name = `mld-crowd-gpu-skin-${i}`
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.castShadow = false
      mesh.receiveShadow = tier === 'desktop'
      mesh.count = 0
      mesh.visible = false
      opts.parent.add(mesh)
      trackGlol?.(mesh, 'crowd-gpu-skin')
      const female = tpl.spec.body === 'f'
      baked.push({
        mesh, arr: mesh.instanceMatrix.array as Float32Array, attrs, n: 0, hd: null,
        proto: { anim: animAttr, bodyOffset: female ? FRAMES_PER_BODY : 0, tpl: i, sitHipY: female ? anim.sitHipY.f : anim.sitHipY.m, flip: tpl.facing < 0 ? -1 : 1 },
      })
    })
    bakedOn = true
  }
  /** IDOK-644 方案 B：真身池就绪后按性别 + 年龄匹配模板（近圈全走槽位，bakedOn 保持 false）。 */
  const setupProtoBMatch = (pool: ProtoBPool) => {
    for (let l = 0; l < 256; l++) {
      const t = matchProtoTemplate(pool.templates, looks.sex[l], looks.age[l], l, looks.kind[l], looks.acc[l])
      tplOfLook[l] = t
      tplScale[l] = looks.scale[l]
      tplHeight[l] = 1
      const l4 = l * 4
      tplShirt.set([looks.shirt[l4], looks.shirt[l4 + 1], looks.shirt[l4 + 2], looks.shirt[l4 + 3]], l4)
      tplPants.set([looks.pants[l4], looks.pants[l4 + 1], looks.pants[l4 + 2], -1], l4)
    }
    protoBMatched = true
  }

  // ── 逐游客显示态（按 agent.id） ──
  const dispX = new Float32Array(N)
  const dispZ = new Float32Array(N)
  const dispYaw = new Float32Array(N)
  const feet = makeFootState(N)
  const gaitPh = new Float32Array(N)
  const gaitAmp = new Float32Array(N)
  const seen = new Int32Array(N).fill(-10)
  const slot = new Int16Array(N).fill(-1)
  const slotTarget: (string | undefined)[] = new Array(N).fill(undefined)
  const spreadX = new Float32Array(N)
  const spreadZ = new Float32Array(N)
  const spreadYaw = new Float32Array(N)
  /** 站着（排队 / 驻足）时各人朝向的固定小偏（±20°）：东张西望、侧身聊天，不齐刷刷一个方向。 */
  const idleYaw = Float32Array.from({ length: N }, (_, i) => ((Math.imul(i + 7, 0x9e3779b1) >>> 0) / 4294967296 - 0.5) * 0.7)
  const spreadRaiseX = new Float32Array(N)
  const spreadRaiseZ = new Float32Array(N)
  const spreadOk = new Uint8Array(N)

  /** V2-DIG 姿态桥：本帧每人写进哪个近模网格第几格（nearStamp === frame 才算本帧）。 */
  const nearMeshOf: (THREE.InstancedMesh | null)[] = new Array(N).fill(null)
  const nearGaitOf: (THREE.InstancedBufferAttribute | null)[] = new Array(N).fill(null)
  const nearIdx = new Int32Array(N)
  const nearStamp = new Int32Array(N).fill(-1)
  const nearOut = { mesh: null as unknown as THREE.InstancedMesh, gait: null as unknown as THREE.InstancedBufferAttribute, index: 0 }

  let frame = 0
  let clock = 0
  /** IDOK-644 诊断：本帧画出的全部活跃 NPC 位置（debugPositions 只读导出，npc-diag 找密集排队用）。 */
  const dbgPos: { x: number; y: number; z: number; yaw: number; activity: string }[] = []
  /** 近处地面非乘坐活跃 NPC 快照（供玩家实体碰撞与出站口三辊闸联动旋转，零每帧分配）。 */
  const SOLID_CAP = 128
  const solidId = new Int32Array(SOLID_CAP)
  const solidX = new Float32Array(SOLID_CAP)
  const solidY = new Float32Array(SOLID_CAP)
  const solidZ = new Float32Array(SOLID_CAP)
  let nSolid = 0
  let nN = 0
  let nM = 0
  let nR = 0
  let nClose = 0
  let ns = 0
  let capNear = cfg.near
  let capMid = cfg.mid
  let capRigged = glol.maxRigged
  /** 近景高模档：本帧已用 / 上限；离相机距离门限（平方，世界坐标）。 */
  let nH = 0
  let capHd = glol.nearMax
  const hdDistSq = glol.nearDist * glol.nearDist
  let drawScale = 1
  let drawScaleWant = 1
  let peak = false
  /** 拍票根满血（photo/hold.ts）：开着时名额按满档算、峰值档先记下不生效。 */
  let held = false
  let heldPeak = false
  let nearR2 = cfg.nearR * cfg.nearR
  /** 座上乘客近模半径²（≤ 行人近圈，压力下随近圈一起收）。 */
  let seatR2 = Math.min(nearR2, cfg.seatR * cfg.seatR)
  const applyScale = (k: number) => {
    if (held) k = 1
    capNear = peak ? Math.min(PEAK_NEAR, Math.round(cfg.near * k)) : Math.round(cfg.near * k)
    // 中圈色块 ≈ 32 △ / 人：压力下只收一点（满压 87.5%），近圈降级下来的人照样有位置，不凭空消失
    capMid = Math.round(cfg.mid * (0.75 + 0.25 * k))
    // 峰值档：带骨骼 NPC 每个约 1.3 万 △ / 7 DC，是主画面里最大的单项，先收
    capRigged = peak ? 0 : Math.min(capNear, Math.round(glol.maxRigged * k))
    // 高模档同口径：峰值档整档关，压力下按比例收（移动 3 m 档保满额，见 hdCap）
    capHd = hdCap(peak, k, glol.nearMax, glol.nearPeak)
    // 压力下近圈半径一起收（满压 85%）：圈边的人降成中圈色块，人还在、只是更省
    const f = 0.7 + 0.3 * k
    const r = cfg.nearR * f
    const sr = cfg.seatR * f
    nearR2 = r * r
    seatR2 = Math.min(nearR2, sr * sr)
  }
  let glolActive = false
  const focus: [number, number] = [0, 0]
  const drawFocus: [number, number] = [0, 0]
  const facing: [number, number] = [0, -1]
  let list: GuestAgent[] = []

  /** 为刚到驻足 / 拍照点的游客分配散点（缓存；目标变了才重算）。 */
  const assign = (a: GuestAgent, info: DestInfo) => {
    const i = a.id
    const k = info.next % SLOTS
    info.next++
    slot[i] = k
    slotTarget[i] = a.target
    let x: number
    let z: number
    let faceX: number
    let faceZ: number
    let rX = 0
    let rZ = 0
    if (info.kind === 'photo') {
      const p = k >> 1
      const flip = info.alt && p % 2 === 1 ? -1 : 1
      const dx = info.shoot[0] * flip
      const dz = info.shoot[1] * flip
      const lat = ((p % 3) - 1) * 1.3 + (p >= 3 ? 0.45 : 0)
      const row = Math.floor(p / 3) * 0.35
      const px = info.at[0] - dz * lat - dx * row
      const pz = info.at[1] + dx * lat - dz * row
      const dist = 3 + 0.4 * (p % 2)
      if ((k & 1) === 0) {
        // 摆拍者：面朝举机者，一半比「耶」
        x = px
        z = pz
        faceX = px + dx
        faceZ = pz + dz
        rZ = p % 2 === 0 ? 2.4 : 0
      } else {
        x = px + dx * dist
        z = pz + dz * dist
        faceX = px
        faceZ = pz
        rX = -1.45
      }
    } else {
      const g = Math.floor(k / 3)
      const m = k % 3
      const ga = info.phase + g * GOLDEN
      const gr = 1.6 + 1.5 * Math.sqrt(g)
      const cx = info.at[0] + Math.cos(ga) * gr
      const cz = info.at[1] + Math.sin(ga) * gr
      const ma = m * 2.094 + g
      x = cx + Math.cos(ma) * 0.55
      z = cz + Math.sin(ma) * 0.55
      faceX = cx
      faceZ = cz
    }
    const q = pushOutObstacles(x, z, 0.3, obstacles)
    const ok = !isWater(q.x, q.z) && Math.abs(floorAt(q.x, q.z) - floorAt(info.at[0], info.at[1])) <= 0.45
    spreadOk[i] = ok ? 1 : 0
    spreadX[i] = q.x
    spreadZ[i] = q.z
    spreadYaw[i] = Math.atan2(faceX - q.x, faceZ - q.z)
    spreadRaiseX[i] = rX
    spreadRaiseZ[i] = rZ
  }

  const shadowArr = shadows.instanceMatrix.array as Float32Array
  const midArr = mid.instanceMatrix.array as Float32Array

  // ── 相机：视锥选取（避镜交给材质 mldClearCut 逐片元渐隐） ──
  const cam = opts.camera
  const frustum = new THREE.Frustum()
  const projView = new THREE.Matrix4()
  const sphere = new THREE.Sphere()
  const camPos = new THREE.Vector3()
  let camOn = false
  let offX = 0
  let offY = 0
  let offZ = 0
  const syncCamera = () => {
    camOn = !!cam
    if (!cam) return
    cam.updateMatrixWorld()
    projView.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projView)
    camPos.setFromMatrixPosition(cam.matrixWorld)
    // 父节点（园区 root）静止：直接读上一次的世界矩阵平移，不在这里整树 updateMatrixWorld。
    const pe = opts.parent.matrixWorld.elements
    offX = pe[12]
    offY = pe[13]
    offZ = pe[14]
  }
  /**
   * 高模档名额（V2-BLOCKFIX R3）：头肩离相机 nearDist 内、且头肩在画面里（判定球 HD_HEAD_R）——尖刺出在头上，只露腿脚的不占；
   * 离相机 HD_MIN 内的人被材质让镜（≤ 1.2 m 片元抖动丢弃）挖得只剩边角，不占名额。x / y / z = 园区局部头肩点。
   */
  const hdAt = (x: number, y: number, z: number): boolean => {
    if (nH >= capHd || !camOn) return false
    const wx = x + offX
    const wy = y + offY
    const wz = z + offZ
    const cdx = wx - camPos.x
    const cdy = wy - camPos.y
    const cdz = wz - camPos.z
    const d2 = cdx * cdx + cdy * cdy + cdz * cdz
    if (d2 > hdDistSq || d2 < HD_MIN * HD_MIN) return false
    sphere.center.set(wx, wy, wz)
    sphere.radius = HD_HEAD_R
    return frustum.intersectsSphere(sphere)
  }
  /** 只剔视锥外的（镜头背后的不占名额）。贴镜头 / 挡玩家的照常入名额，由材质逐片元渐隐。x / y / z = 园区局部脚底。 */
  const onCamera = (x: number, y: number, z: number, s: number): boolean => {
    if (!camOn) return true
    sphere.center.set(x + offX, y + offY + BODY_Y * s, z + offZ)
    sphere.radius = BODY_R * s
    return frustum.intersectsSphere(sphere)
  }

  // 原型档：A 的中圈门槛 = 近圈半径（45/32 m）；B 提到 35 m 且不借位——35 m 内绝不出八面体色块。
  const clear = proto.mode === 'a'
    ? { m: cfg.nearR, x: MID_CLEAR[tier].x, size: nearSize }
    : proto.mode === 'b'
      ? { m: PROTO_B_MAX_DIST, x: 0, size: nearSize }
      : MID_CLEAR[tier]
  const clearR2 = clear.m * clear.m
  /** 本帧近景借位数 / 因离相机太近又借不到近模而不画的人数 / 本帧画出的中圈色块离相机最近距离²。 */
  let nClear = 0
  let nCut = 0
  let midMin2 = Infinity
  /** 离相机够远、许画中圈色块（x/y/z = 园区局部脚底；没相机不判）。 */
  const midFar = (x: number, y: number, z: number): boolean => {
    if (!camOn) return true
    const dx = x + offX - camPos.x
    const dy = y + offY + BODY_Y - camPos.y
    const dz = z + offZ - camPos.z
    return dx * dx + dy * dy + dz * dz > clearR2
  }
  /** 记录本帧中圈色块离相机最近距离²（x/y/z = 园区局部脚底）。 */
  const noteMid = (x: number, y: number, z: number) => {
    if (!camOn) return
    const dx = x + offX - camPos.x
    const dy = y + offY + BODY_Y - camPos.y
    const dz = z + offZ - camPos.z
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 < midMin2) midMin2 = d2
  }
  /** 离相机太近、不进近圈的人借近模：常规名额有空先用，满了按 clear.x 借位（clearAdmit）。 */
  const borrowNear = (): boolean => {
    const r = clearAdmit(bakedOn, nN + nClose, capNear, nearSize, nClear, clear.x)
    if (r === 2) nClear++
    return r > 0
  }
  /** 显示位向目标位 (tx, tz) 的本帧阻尼系数：近圈内 12 / s、外 4 / s（draw 与叠人预扫共用）。 */
  const settleK = (tx: number, tz: number, view: StreamView, d: number): number => {
    const dxv = tx - view.x
    const dzv = tz - view.z
    return 1 - Math.exp(-d * (dxv * dxv + dzv * dzv <= cfg.nearR * cfg.nearR ? 12 : 4))
  }
  /** 原地等上座的 i 号站在 (x, z)：离玩家脚底 STACK_M 内，或同一点有编号更小的等上座者（stackPts）→ 不画。 */
  const stackedAt = (i: number, x: number, z: number, view: StreamView): boolean => {
    const r2 = STACK_M * STACK_M
    const px = x - view.x
    const pz = z - view.z
    if (px * px + pz * pz < r2) return true
    for (let k = 0; k < nStackPts; k++) {
      const o = k * 3
      if (stackPts[o + 2] >= i) continue
      const dx = stackPts[o] - x
      const dz = stackPts[o + 1] - z
      if (dx * dx + dz * dz < r2) return true
    }
    return false
  }
  /** 近模 / 中圈名额都满后还有没有借位可用（主循环 / 场景乘客据此决定要不要提前收工）。 */
  const canBorrow = (): boolean =>
    bakedOn && ((nN + nClose < nearSize && nClear < clear.x) || (nN + nClose < cfg.near && seatFn !== null && nSeatX < cfg.seatX))

  /** 方案 A 环：逐实例衣裤色 + 肤发档（aPart 分区染色用）。 */
  const writeProtoTint = (r: BakedRing, look: number) => {
    const l4 = look * 4
    r.attrs.shirt.setXYZW(r.n, looks.shirt[l4], looks.shirt[l4 + 1], looks.shirt[l4 + 2], looks.shirt[l4 + 3])
    r.attrs.pants.setXYZW(r.n, looks.pants[l4], looks.pants[l4 + 1], looks.pants[l4 + 2], -1)
  }

  const writeNearInstance = (agentId: number, look: number, x: number, y: number, z: number, yaw: number, rX: number, rZ: number): boolean => {
    if (!bakedOn) {
      if (midFar(x, y, z) && nM < capMid) {
        const l4 = look * 4
        writeMatrix(midArr, nM, x, y, z, yaw, bodyScale(look))
        figAttrs.shirt.setXYZW(nM, looks.shirt[l4], looks.shirt[l4 + 1], looks.shirt[l4 + 2], looks.shirt[l4 + 3])
        figAttrs.pants.setXYZW(nM, looks.pants[l4], looks.pants[l4 + 1], looks.pants[l4 + 2], -1)
        noteMid(x, y, z)
        nM++
        return true
      }
      nCut++
      return false
    }
    writeMatrix(shadowArr, ns++, x, y + 0.025, z, 0, 0.95 * bodyScale(look), 1)
    nN++
    let r = baked[tplOfLook[look]]
    if (r.proto) {
      // GPU 蒙皮环：身高 × 体型（xz 横向 girth），衣裤色逐实例。
      writeMatrix(r.arr, r.n, x, y, z, yaw, tplScale[look] * looks.girth[look], tplScale[look])
      writeProtoTint(r, look)
    } else {
      // 离相机 nearDist 内、真身名额外、身体中段在画面里的人按到达顺序（离相机由近到远）先占高模档
      if (r.hd && hdAt(x, y + HD_Y * tplScale[look], z)) {
        r = r.hd
        nH++
      }
      writeMatrix(r.arr, r.n, x, y, z, yaw, tplScale[look])
    }
    r.attrs.gait.setXYZW(r.n, gaitPh[agentId], gaitAmp[agentId], rX, rZ)
    nearMeshOf[agentId] = r.mesh
    nearGaitOf[agentId] = r.attrs.gait
    nearIdx[agentId] = r.n
    nearStamp[agentId] = frame
    r.n++
    return true
  }

  /** V2-A：ride 阶段的流程游客按真实座位画成坐姿（同模板 / 同 LOD；不投圆影，不进带骨骼名额）；座位回调报走位 / 站乘就画站立。 */
  /** 座上的人能不能画近模：名额内照常；名额满了按 seatX 借位（不超实例容量 cfg.near）；crew = 玩家同班同舱，只受实例容量限。 */
  const seatNear = (crew: boolean): boolean => {
    const r = nearAdmit(crew ? 'crew' : 'seat', nN + nClose, capNear, cfg.near, nSeatX, cfg.seatX)
    if (r === 2) nSeatX++
    return r > 0
  }
  /** crew = 玩家同班同舱 / 近旁（drawCrew 先画）：不看近圈半径、先拿近模名额。 */
  const drawSeated = (a: GuestAgent, view: StreamView, d: number) => {
    if (!readRiderSeat(sim.flowSeat(a.id, flowSeatOut), seatFn, opts.rideClock?.() ?? clock, seatEye, seatFwd, seatCtx, floorAt)) return
    drawSeatRead(a, view, d, false)
  }
  /** 座位已读进 seatEye / seatFwd / seatCtx.pose 后画这一位。 */
  const drawSeatRead = (a: GuestAgent, view: StreamView, d: number, crew: boolean) => {
    const i = a.id
    if (nearAny(seatTaken, nTaken, seatEye.x, seatEye.y, seatEye.z, SEAT_SAME_M)) return
    if (nTaken < SEAT_TAKEN_MAX) {
      seatTaken[nTaken * 3] = seatEye.x
      seatTaken[nTaken * 3 + 1] = seatEye.y
      seatTaken[nTaken++ * 3 + 2] = seatEye.z
    }
    if (camOn) {
      const cdx = seatEye.x + offX - camPos.x
      const cdy = seatEye.y + offY - camPos.y
      const cdz = seatEye.z + offZ - camPos.z
      if (cdx * cdx + cdy * cdy + cdz * cdz < SEAT_CAM_M * SEAT_CAM_M) return
    }
    const look = a.look & 255
    const s = bodyScale(look)
    if (seatCtx.pose !== 'sit') {
      // 进场 / 散场走位、站着乘：脚底 = 站姿眼位 − SEAT_STAND_EYE_M，朝座位视线，走位带步态
      const x = seatEye.x
      const y = seatEye.y - SEAT_STAND_EYE_M
      const z = seatEye.z
      if (Math.hypot(seatFwd.x, seatFwd.z) > 1e-4) seatYaw[i] = Math.atan2(seatFwd.x, seatFwd.z)
      if (!onCamera(x, y, z, s)) return
      const wx = x - view.x
      const wz = z - view.z
      const walk = seatCtx.pose === 'walk'
      // 走位（进场 / 散场）按行人近圈：下车走到地面就是行人，同一半径免得在 seatR 外换模一跳
      if ((crew || wx * wx + wz * wz <= (walk ? nearR2 : seatR2)) && seatNear(crew)) {
        gaitAmp[i] = walk ? 0.42 : 0
        if (walk) gaitPh[i] = (gaitPh[i] + (d * TAU * 1.6) / (1.35 * s)) % TAU
        if (writeNearInstance(i, look, x, y, z, seatYaw[i], 0, 0)) nSeated++
      } else if (!midFar(x, y, z)) {
        if (borrowNear()) {
          gaitAmp[i] = walk ? 0.42 : 0
          if (walk) gaitPh[i] = (gaitPh[i] + (d * TAU * 1.6) / (1.35 * s)) % TAU
          if (writeNearInstance(i, look, x, y, z, seatYaw[i], 0, 0)) nSeated++
        } else {
          nCut++
        }
      } else if (nM < capMid) {
        const l4 = look * 4
        const sh = bakedOn ? tplShirt : looks.shirt
        const pa = bakedOn ? tplPants : looks.pants
        writeMatrix(midArr, nM, x, y, z, seatYaw[i], s)
        figAttrs.shirt.setXYZW(nM, sh[l4], sh[l4 + 1], sh[l4 + 2], sh[l4 + 3])
        figAttrs.pants.setXYZW(nM, pa[l4], pa[l4 + 1], pa[l4 + 2], -1)
        noteMid(x, y, z)
        nM++
        nSeated++
      }
      return
    }
    const y = drawSit(look, view, seatYaw[i], crew, i)
    if (y === y) seatYaw[i] = y
  }

  /** 坐姿烘焙近模写入（调用前已确保 bakedOn）。 */
  const writeSitBaked = (look: number, s: number, prevYaw: number): number => {
    nN++
    let r = baked[tplOfLook[look]]
    let yaw: number
    if (r.proto) {
      // GPU 蒙皮环：坐姿行由 flush 的 writeAnimRow 按 aGait.y = −1 选；贴座用烘焙量出的髋高。
      yaw = seatedSkinMatrix(r.arr, r.n * 16, seatEye, seatFwd, s, tplScale[look], r.proto.sitHipY, prevYaw)
      writeProtoTint(r, look)
    } else {
      // 坐姿头肩 ≈ 眼位下 0.15 m
      if (r.hd && hdAt(seatEye.x, seatEye.y - 0.15 * s, seatEye.z)) {
        r = r.hd
        nH++
      }
      yaw = seatedMatrix(r.arr, r.n * 16, seatEye, seatFwd, s, tplScale[look], prevYaw)
    }
    r.attrs.gait.setXYZW(r.n, 0, -1, 0, 0)
    r.n++
    nSeated++
    return yaw
  }
  /** 坐姿中圈色块写入（调用前已确保 midFar 且 nM < capMid）。 */
  const writeSitMid = (look: number, s: number, fy: number, prevYaw: number): number => {
    const l4 = look * 4
    const sh = bakedOn ? tplShirt : looks.shirt
    const pa = bakedOn ? tplPants : looks.pants
    const yaw = seatedMidMatrix(midArr, nM * 16, seatEye, seatFwd, s, prevYaw)
    figAttrs.shirt.setXYZW(nM, sh[l4], sh[l4 + 1], sh[l4 + 2], sh[l4 + 3])
    figAttrs.pants.setXYZW(nM, pa[l4], pa[l4 + 1], pa[l4 + 2], -1)
    noteMid(seatEye.x, fy, seatEye.z)
    nM++
    nSeated++
    return yaw
  }
  /** 坐姿一人（眼位 / 视线 = seatEye / seatFwd）：近模 / 中圈色块；返回本帧偏航，没画 = NaN。 */
  const drawSit = (look: number, view: StreamView, prevYaw: number, crew = false, agentId = -1): number => {
    // 包围球心 = 眼位下约 0.5 m（onCamera 以脚底 + BODY_Y 为心）
    const s = bodyScale(look)
    const fy = seatEye.y - (0.5 + BODY_Y) * s
    if (!onCamera(seatEye.x, fy, seatEye.z, s)) return NaN
    dbgPos.push({ x: seatEye.x, y: fy, z: seatEye.z, yaw: prevYaw, activity: 'sit' })
    const ex = seatEye.x - view.x
    const ez = seatEye.z - view.z
    // 方案 B：座上乘客也进真身候选（35 m 内由近到远抢槽位；抢不到 > 35 m 才落中圈）。
    if (protoB && glolActive) {
      let camDistSq = ex * ex + ez * ez
      if (camOn) {
        const cdx = seatEye.x + offX - camPos.x
        const cdy = seatEye.y + offY - camPos.y
        const cdz = seatEye.z + offZ - camPos.z
        camDistSq = cdx * cdx + cdy * cdy + cdz * cdz
      }
      if (camDistSq <= maxRigDistSq && (crew || ex * ex + ez * ez <= seatR2) && seatNear(crew)) {
        let c = closePool[nClose]
        if (!c) {
          c = { agentId: 0, look: 0, tpl: 0, x: 0, y: 0, z: 0, yaw: 0, scale: 1, speed: 0, rX: 0, rZ: 0, camDistSq: 0, claimed: false }
          closePool.push(c)
        }
        c.agentId = agentId
        c.look = look
        c.tpl = tplOfLook[look]
        c.x = seatEye.x
        c.y = seatEye.y
        c.z = seatEye.z
        c.yaw = prevYaw
        c.scale = tplScale[look]
        c.speed = 0
        c.rX = 0
        c.rZ = 0
        c.camDistSq = camDistSq
        c.claimed = false
        c.sit = true
        c.eyeX = seatEye.x
        c.eyeY = seatEye.y
        c.eyeZ = seatEye.z
        c.fwdX = seatFwd.x
        c.fwdY = seatFwd.y
        c.fwdZ = seatFwd.z
        c.seatS = s
        c.prevYaw = prevYaw
        const l4 = look * 4
        c.shirtR = looks.shirt[l4]
        c.shirtG = looks.shirt[l4 + 1]
        c.shirtB = looks.shirt[l4 + 2]
        c.pantsR = looks.pants[l4]
        c.pantsG = looks.pants[l4 + 1]
        c.pantsB = looks.pants[l4 + 2]
        c.tone = looks.shirt[l4 + 3]
        nClose++
        return prevYaw
      }
      // 抢不到槽位：35 m 内不画（绝不出八面体），> 35 m 落中圈。
      if (midFar(seatEye.x, fy, seatEye.z) && nM < capMid) return writeSitMid(look, s, fy, prevYaw)
      nCut++
      return NaN
    }
    if ((crew || ex * ex + ez * ez <= seatR2) && seatNear(crew)) {
      if (bakedOn) return writeSitBaked(look, s, prevYaw)
      if (midFar(seatEye.x, fy, seatEye.z) && nM < capMid) return writeSitMid(look, s, fy, prevYaw)
      nCut++
      return NaN
    }
    if (!midFar(seatEye.x, fy, seatEye.z)) {
      if (borrowNear()) return writeSitBaked(look, s, prevYaw)
      nCut++
      return NaN
    }
    if (nM < capMid) return writeSitMid(look, s, fy, prevYaw)
    return NaN
  }

  /** 4×4 列主序矩阵按列单位化后乘 k 写进 out[o..o+15]（场景乘客整块照搬，去掉设施矩阵里的缩放）。 */
  const putFull = (out: Float32Array, o: number, e: ArrayLike<number>, k: number) => {
    for (let c = 0; c <= 8; c += 4) {
      const l = Math.hypot(e[c], e[c + 1], e[c + 2]) || 1
      out[o + c] = (e[c] / l) * k
      out[o + c + 1] = (e[c + 1] / l) * k
      out[o + c + 2] = (e[c + 2] / l) * k
      out[o + c + 3] = 0
    }
    out[o + 12] = e[12]
    out[o + 13] = e[13]
    out[o + 14] = e[14]
    out[o + 15] = 1
  }
  /** 场景乘客站姿（脚底矩阵任意朝向，可倒挂）：不投圆影、不晃步态；返回是否画出。 */
  const drawStandFull = (look: number, e: ArrayLike<number>, near: boolean): boolean => {
    if (near) {
      if (bakedOn) {
        nN++
        let r = baked[tplOfLook[look]]
        if (r.proto) {
          putFull(r.arr, r.n * 16, e, tplScale[look])
          writeProtoTint(r, look)
        } else {
          // 头肩 = 脚底沿身体上方 HD_Y × 体型（可倒挂；同 putFull 先把矩阵 Y 列单位化）
          const ts = tplScale[look]
          const h = (HD_Y * ts) / (Math.hypot(e[4], e[5], e[6]) || 1)
          if (r.hd && hdAt(e[12] + e[4] * h, e[13] + e[5] * h, e[14] + e[6] * h)) {
            r = r.hd
            nH++
          }
          putFull(r.arr, r.n * 16, e, ts)
        }
        r.attrs.gait.setXYZW(r.n, 0, 0, 0, 0)
        r.n++
        return true
      }
      if (!midFar(e[12], e[13], e[14]) || nM >= capMid) {
        nCut++
        return false
      }
    }
    const l4 = look * 4
    const sh = bakedOn ? tplShirt : looks.shirt
    const pa = bakedOn ? tplPants : looks.pants
    putFull(midArr, nM * 16, e, bodyScale(look))
    figAttrs.shirt.setXYZW(nM, sh[l4], sh[l4 + 1], sh[l4 + 2], sh[l4 + 3])
    figAttrs.pants.setXYZW(nM, pa[l4], pa[l4 + 1], pa[l4 + 2], -1)
    noteMid(e[12], e[13], e[14])
    nM++
    return true
  }
  /** V2-A 场景乘客：设施演示人物按登记位姿画（坐姿走 drawSit，站姿整块矩阵）；计入 seated。 */
  const drawScene = (view: StreamView) => {
    const t = opts.rideClock?.() ?? clock
    let j = 0
    for (const r of scene) {
      const lim = Math.min(r.maxM ?? cfg.midR, cfg.midR)
      for (let k = 0; k < r.n; k++, j++) {
        if (nN + nClose >= capNear && nM >= capMid && !canBorrow()) return
        if (!r.pose(t, k, sceneM)) continue
        const e = sceneM.elements
        const dx = e[12] - view.x
        const dz = e[14] - view.z
        const d2 = dx * dx + dz * dz
        if (d2 > lim * lim) continue
        const look = sceneLook(r.seed, k)
        if (r.sit) {
          seatEye.set(e[12], e[13], e[14])
          seatFwd.set(e[8], e[9], e[10])
          const y = drawSit(look, view, sceneYaw[j], false, -(j + 1))
          if (y === y) sceneYaw[j] = y
          continue
        }
        // 包围球心 = 脚底沿身体上方 BODY_Y（onCamera 自己在 y 上加 BODY_Y·s）
        const s = bodyScale(look)
        const ul = Math.hypot(e[4], e[5], e[6]) || 1
        const h = (BODY_Y * s) / ul
        if (!onCamera(e[12] + e[4] * h, e[13] + e[5] * h - BODY_Y * s, e[14] + e[6] * h, s)) continue
        if (d2 <= nearR2 && seatNear(false)) {
          if (!drawStandFull(look, e, true)) continue
        } else if (!midFar(e[12], e[13], e[14])) {
          if (borrowNear()) drawStandFull(look, e, true)
          else {
            nCut++
            continue
          }
        } else if (nM < capMid) {
          drawStandFull(look, e, false)
        } else {
          continue
        }
        nSeated++
      }
    }
  }

  /** 读座（pickCrew 用，和 drawSeated 同一口径）：结果按游客下标存进 crewSeat / crewPose，drawCrew 不再读第二遍。 */
  let crewT = 0
  const crewSeatAt = (info: FlowSeatInfo, i: number) => {
    if (!readRiderSeat(info, seatFn, crewT, seatEye, seatFwd, seatCtx, floorAt)) return null
    const o = i * 6
    crewSeat[o] = seatEye.x
    crewSeat[o + 1] = seatEye.y
    crewSeat[o + 2] = seatEye.z
    crewSeat[o + 3] = seatFwd.x
    crewSeat[o + 4] = seatFwd.y
    crewSeat[o + 5] = seatFwd.z
    crewPose[i] = POSES.indexOf(seatCtx.pose)
    return seatEye
  }
  const flowSeatOf = (i: number) => sim.flowSeat(i, flowSeatOut)
  /** 这个项目上玩家那一班离玩家 ≤ CREW_M 的在座乘客数（写进 crewPicks）；这班散了记 crewDone。 */
  const crewOf = (id: string, view: StreamView, aboard = false): number => {
    const b = playerBatch(id)
    if (!b || crewDone.has(b)) return 0
    const n = pickCrew(id, b, flowSeatOf, crewSeatAt, view.x, view.z, crewPicks, aboard)
    if (n < 0) crewDone.add(b)
    return n > 0 ? n : 0
  }
  /**
   * V2 seatx：玩家在自己那一班的车上 / 船上 → 同舱 / 近旁的乘客先画（近模名额只受实例容量限，最多 cfg.crew 位落进画面）。
   * 先查上一帧那个项目，没有再扫全部坐姿项目（名单都散了的班记 crewDone，不再读座）；都没有 → CREW_RETRY 帧后再查。
   */
  const drawCrew = (view: StreamView, d: number) => {
    nCrew = 0
    if (!seatFn || frame < crewNext) return
    crewT = opts.rideClock?.() ?? clock
    let n = 0
    if (opts.playerRide) {
      const id = opts.playerRide()
      if (id && SEATED_RIDES.has(id)) n = crewOf(id, view, true)
    } else if ((n = crewRide ? crewOf(crewRide, view) : 0) === 0) {
      for (const id of SEATED_RIDES) {
        if (id === crewRide) continue
        n = crewOf(id, view)
        if (n > 0) {
          crewRide = id
          break
        }
      }
      if (n === 0 && crewLast === 0) crewNext = frame + CREW_RETRY
    }
    crewLast = n
    for (let k = 0; k < n && nCrew < cfg.crew; k++) {
      const i = crewPicks[k].id
      const a = sim.agents[i]
      if (!a || a.id !== i) continue
      crewMark[i] = frame
      hidRide[i] = 1
      const o = i * 6
      seatEye.set(crewSeat[o], crewSeat[o + 1], crewSeat[o + 2])
      seatFwd.set(crewSeat[o + 3], crewSeat[o + 4], crewSeat[o + 5])
      seatCtx.pose = POSES[crewPose[i]] ?? 'sit'
      const n0 = nN
      drawSeatRead(a, view, d, true)
      nCrew += nN - n0
    }
  }

  const draw = (a: GuestAgent, d: number, view: StreamView) => {
    const i = a.id
    const act = a.activity
    // 目标位姿（mesh 面朝 +z：rotation.y = atan2(dx, dz) = sim.yaw + π）
    let tx = a.x
    let tz = a.z
    let tyaw = a.yaw + Math.PI
    let rX = 0
    let rZ = 0
    let walking = act === 'walk' || act === 'leave' || ((act === 'queue' || act === 'board' || act === 'exit') && sim.flowMoving?.(i) === true)
    let walkSpeed = a.speed
    if (act === 'linger' || act === 'photo') {
      const info = a.target ? destInfo.get(a.target) : undefined
      if (info && Math.hypot(a.x - info.at[0], a.z - info.at[1]) <= 1.0) {
        if (slot[i] < 0 || slotTarget[i] !== a.target) assign(a, info)
        if (spreadOk[i]) {
          tx = spreadX[i]
          tz = spreadZ[i]
          tyaw = spreadYaw[i]
          rX = spreadRaiseX[i]
          rZ = spreadRaiseZ[i]
        }
      }
    } else if (slot[i] >= 0) {
      slot[i] = -1
      slotTarget[i] = undefined
    }
    if (!walking && (act === 'queue' || act === 'linger')) tyaw += idleYaw[i]

    const fresh = seen[i] !== frame - 1
    seen[i] = frame
    const riding = act === 'ride'
    if (riding && sim.flowStage?.(i)) {
      // 流程游客：上座到离座全程在设施上；V2-A 起坐到真实座位上，上下座过渡走进 / 走出座位（不在坐姿项目表里的照旧隐去）
      hidRide[i] = 1
      if (seatFn && crewMark[i] !== frame) drawSeated(a, view, d)
      return
    }
    if (hidRide[i]) {
      hidRide[i] = 0
      dispX[i] = tx
      dispZ[i] = tz
      dispYaw[i] = tyaw
    }
    const err = Math.hypot(tx - dispX[i], tz - dispZ[i])
    if (fresh || err > SNAP_M) {
      dispX[i] = tx
      dispZ[i] = tz
      dispYaw[i] = tyaw
      gaitAmp[i] = walking ? 0.42 : 0
      // 没在画面上就已在设施里：直接算进去了
      if (riding) return
    } else if (err > CHASE_M || (riding && err > BOARD_M)) {
      // 排队前移 / 走进入口 / 低频更新的远处人：按步速走过去，不瞬移
      const v = Math.min(5, Math.max(1.3, a.speed * 1.15 + err * 0.12))
      const stepM = Math.min(err, v * d)
      const ux = (tx - dispX[i]) / err
      const uz = (tz - dispZ[i]) / err
      dispX[i] += ux * stepM
      dispZ[i] += uz * stepM
      let dy = Math.atan2(ux, uz) - dispYaw[i]
      dy = Math.atan2(Math.sin(dy), Math.cos(dy))
      dispYaw[i] += dy * Math.min(1, d * 8)
      walking = true
      walkSpeed = v
    } else if (riding) {
      // 已走进入口：隐去，但保留连续性，出来时从入口走出
      return
    } else {
      const k = settleK(tx, tz, view, d)
      dispX[i] += (tx - dispX[i]) * k
      dispZ[i] += (tz - dispZ[i]) * k
      let dy = tyaw - dispYaw[i]
      dy = Math.atan2(Math.sin(dy), Math.cos(dy))
      dispYaw[i] += dy * Math.min(1, d * 8)
    }
    let x = dispX[i]
    let z = dispZ[i]
    if (act === 'board' && !walking && stackedAt(i, x, z, view)) {
      gaitAmp[i] = 0
      nStack++
      return
    }
    const info = act === 'board' || act === 'exit' ? sim.flowSeat(i, flowSeatOut) : null
    const y = footFloor(feet, i, x, z, floorAt) + (info?.h ?? 0)
    // 实体防重叠：地面非乘坐 NPC 与玩家保持 ≥ 0.68 m 实体圆柱间距（合影模式下自动退到 2.3 m 外不闯镜），
    // 并与同帧附近 NPC 保持 ≥ 0.52 m 间距；同步记入近处实体表供玩家圆柱碰撞与三辊闸旋转。
    const distViewSq = (x - view.x) * (x - view.x) + (z - view.z) * (z - view.z)
    if (distViewSq <= 16 * 16) {
      const py = floorAt(view.x, view.z)
      if (Math.abs(y - py) < 1.15) {
        const pd = Math.sqrt(distViewSq)
        const minClear = mascotPhotoActive ? 2.35 : 0.68
        if (pd < minClear && act !== 'board') {
          const ux = pd > 1e-3 ? (x - view.x) / pd : Math.cos(i * 1.618)
          const uz = pd > 1e-3 ? (z - view.z) / pd : Math.sin(i * 1.618)
          const push = mascotPhotoActive ? Math.min(2.4, minClear - pd) : minClear - pd + 0.02
          const nx = x + ux * push
          const nz = z + uz * push
          const safe = pushOutObstacles(nx, nz, 0.26, obstacles)
          if (!isWater(safe.x, safe.z)) {
            x = dispX[i] = safe.x
            z = dispZ[i] = safe.z
          }
        }
        // 与同帧附近已落位的其他 NPC 保持最小实体间距（避免队列/广场重影叠成一人）
        for (let k = 0; k < nSolid; k++) {
          const sx = x - solidX[k]
          const sz = z - solidZ[k]
          const sd2 = sx * sx + sz * sz
          if (sd2 > 1e-6 && sd2 < 0.52 * 0.52 && Math.abs(y - solidY[k]) < 1.0) {
            const sd = Math.sqrt(sd2)
            const sep = (0.52 - sd) * 0.85
            const nx = x + (sx / sd) * sep
            const nz = z + (sz / sd) * sep
            const safe = pushOutObstacles(nx, nz, 0.25, obstacles)
            if (!isWater(safe.x, safe.z) && Math.hypot(safe.x - x, safe.z - z) < 0.45) {
              x = dispX[i] = safe.x
              z = dispZ[i] = safe.z
            }
          }
        }
        if (nSolid < SOLID_CAP) {
          solidId[nSolid] = i
          solidX[nSolid] = x
          solidY[nSolid] = y
          solidZ[nSolid] = z
          nSolid++
        }
      }
    }
    const look = a.look & 255
    const sc = bodyScale(look)
    if (!onCamera(x, y, z, sc)) return
    dbgPos.push({ x, y, z, yaw: dispYaw[i], activity: act })
    const ex = x - view.x
    const ez = z - view.z
    if (ex * ex + ez * ez <= nearR2 && nN + nClose < capNear) {
      gaitAmp[i] += ((walking ? 0.42 : 0) - gaitAmp[i]) * Math.min(1, d * 6)
      if (walking) gaitPh[i] = (gaitPh[i] + (d * TAU * Math.max(0.6, walkSpeed)) / (1.35 * sc)) % TAU
      if (glolActive) {
        let camDistSq = ex * ex + ez * ez
        if (camOn) {
          const cdx = x + offX - camPos.x
          const cdy = y + offY - camPos.y
          const cdz = z + offZ - camPos.z
          camDistSq = cdx * cdx + cdy * cdy + cdz * cdz
        }
        if (camDistSq <= maxRigDistSq) {
          let c = closePool[nClose]
          if (!c) {
            c = { agentId: 0, look: 0, tpl: 0, x: 0, y: 0, z: 0, yaw: 0, scale: 1, speed: 0, rX: 0, rZ: 0, camDistSq: 0, claimed: false }
            closePool.push(c)
          }
          c.agentId = i
          c.look = look
          c.tpl = protoB ? tplOfLook[look] : bakedOn ? glol.baked[tplOfLook[look]].tpl : look
          c.x = x
          c.y = y
          c.z = z
          c.yaw = dispYaw[i]
          c.scale = bakedOn || protoB ? tplScale[look] : 1
          c.speed = walking ? Math.max(0.6, walkSpeed) : 0
          c.rX = rX
          c.rZ = rZ
          c.camDistSq = camDistSq
          c.claimed = false
          c.sit = false
          if (protoB) {
            const l4 = look * 4
            c.shirtR = looks.shirt[l4]
            c.shirtG = looks.shirt[l4 + 1]
            c.shirtB = looks.shirt[l4 + 2]
            c.pantsR = looks.pants[l4]
            c.pantsG = looks.pants[l4 + 1]
            c.pantsB = looks.pants[l4 + 2]
            c.tone = looks.shirt[l4 + 3]
          }
          nClose++
          return
        }
      }
      writeNearInstance(i, look, x, y, z, dispYaw[i], rX, rZ)
    } else if (!midFar(x, y, z)) {
      if (borrowNear()) {
        gaitAmp[i] += ((walking ? 0.42 : 0) - gaitAmp[i]) * Math.min(1, d * 6)
        if (walking) gaitPh[i] = (gaitPh[i] + (d * TAU * Math.max(0.6, walkSpeed)) / (1.35 * sc)) % TAU
        writeNearInstance(i, look, x, y, z, dispYaw[i], rX, rZ)
      } else {
        nCut++
      }
    } else if (nM < capMid) {
      const l4 = look * 4
      const sh = bakedOn ? tplShirt : looks.shirt
      const pa = bakedOn ? tplPants : looks.pants
      writeMatrix(midArr, nM, x, y, z, dispYaw[i], sc)
      figAttrs.shirt.setXYZW(nM, sh[l4], sh[l4 + 1], sh[l4 + 2], sh[l4 + 3])
      figAttrs.pants.setXYZW(nM, pa[l4], pa[l4 + 1], pa[l4 + 2], -1)
      noteMid(x, y, z)
      nM++
    }
  }

  const flushRing = (r: BakedRing) => {
    r.mesh.count = r.n
    r.mesh.visible = r.n > 0
    if (r.n > 0) {
      r.mesh.instanceMatrix.needsUpdate = true
      r.attrs.gait.needsUpdate = true
      if (r.proto) {
        // 步态 / 坐姿 / 拍照举机 / 合影挥手 → 动画纹理真骨骼行号（零肩部撕裂），衣裤色逐实例上传。
        const g = r.attrs.gait
        for (let i = 0; i < r.n; i++) {
          const gx = g.getX(i)
          const gy = g.getY(i)
          const gz = g.getZ(i)
          const gw = g.getW(i)
          // 寻宝握铲把步相锁 π/2（gripBaked）：强制待机行，握铲时不播走路；aAnim.w 带烘焙 π 翻转记号。
          const grip = Math.abs(gx - Math.PI / 2) < 1e-6
          const bonePose = !grip && gy >= -0.5 && gy <= 0.08 && (gw > 0.5 || gz < -0.5)
          writeAnimRow(
            r.proto.anim,
            i,
            grip ? 0 : gx,
            grip ? 0 : gy,
            clock,
            r.proto.bodyOffset,
            bonePose ? gz : 0,
            bonePose ? gw : 0,
          )
          // 拍照 / 挥手已走真骨骼动画行，清掉顶点着色器的刚体肩部补旋，彻底消除脱臼与肩缝撕裂。
          if (bonePose) {
            g.setZ(i, 0)
            g.setW(i, 0)
          }
          r.proto.anim.setW(i, r.proto.flip)
        }
        r.proto.anim.needsUpdate = true
        r.attrs.shirt.needsUpdate = true
        r.attrs.pants.needsUpdate = true
      }
    }
  }

  const flush = () => {
    for (const b of baked) {
      flushRing(b)
      if (b.hd) flushRing(b.hd)
    }
    mid.count = nM
    mid.visible = nM > 0
    mid.instanceMatrix.needsUpdate = true
    figAttrs.shirt.needsUpdate = true
    figAttrs.pants.needsUpdate = true
    shadows.instanceMatrix.needsUpdate = true
  }

  let disposed = false

  poseBridges.set(sim.agents, {
    rigOf: agentId => (disposed ? null : glol.instanceOf(agentId)),
    nearOf(agentId) {
      if (disposed || agentId < 0 || agentId >= N || nearStamp[agentId] !== frame) return null
      const mesh = nearMeshOf[agentId]
      const gait = nearGaitOf[agentId]
      if (!mesh || !gait) return null
      nearOut.mesh = mesh
      nearOut.gait = gait
      nearOut.index = nearIdx[agentId]
      return nearOut
    },
  })

  return {
    sim,
    setDrawScale(s) {
      drawScaleWant = Math.min(1, Math.max(0.3, s))
    },
    setPeak(on) {
      if (held) {
        heldPeak = on
        return
      }
      if (peak === on) return
      peak = on
      applyScale(drawScale)
    },
    startGlol(onTrack) {
      trackGlol = onTrack
      if (disposed) return
      if (protoA) protoA.start()
      else glol.start(onTrack)
    },
    waitGlol(timeoutMs = GLOL_WARM_TIMEOUT_MS) {
      return protoA ? protoA.wait(timeoutMs) : glol.wait(timeoutMs)
    },
    setGlolWarmVisible(on) {
      if (protoA) {
        if (protoA.ready && !bakedOn) setupProtoA(protoA)
        for (const r of baked) r.mesh.visible = on ? true : r.n > 0
        return
      }
      glol.setWarmVisible(on)
    },
    debugPositions() {
      return dbgPos.map(p => ({ ...p }))
    },
    pushOutPeople(x, z, r, out) {
      let cx = x
      let cz = z
      let hit = false
      const py = floorAt(x, z)
      const npcMin = r + 0.36
      const npcMin2 = npcMin * npcMin
      for (let k = 0; k < nSolid; k++) {
        if (Math.abs(solidY[k] - py) > 1.15) continue
        const dx = cx - solidX[k]
        const dz = cz - solidZ[k]
        const d2 = dx * dx + dz * dz
        if (d2 >= npcMin2) continue
        hit = true
        if (d2 < 1e-6) {
          cx += npcMin
        } else {
          const d = Math.sqrt(d2)
          const push = npcMin - d
          cx += (dx / d) * push
          cz += (dz / d) * push
        }
      }
      const mascotMin = r + 0.42
      const mascotMin2 = mascotMin * mascotMin
      for (const w of mascots) {
        if (w.photoActive || Math.abs(w.y - py) > 1.3) continue
        const dx = cx - w.x
        const dz = cz - w.z
        const d2 = dx * dx + dz * dz
        if (d2 >= mascotMin2) continue
        hit = true
        if (d2 < 1e-6) {
          cx += mascotMin
        } else {
          const d = Math.sqrt(d2)
          const push = mascotMin - d
          cx += (dx / d) * push
          cz += (dz / d) * push
        }
      }
      const extraM = getExtraMascot(sim.agents)
      if (extraM && !extraM.photoActive) {
        const ey = floorAt(extraM.x, extraM.z)
        if (Math.abs(ey - py) <= 1.3) {
          const dx = cx - extraM.x
          const dz = cz - extraM.z
          const d2 = dx * dx + dz * dz
          if (d2 < mascotMin2) {
            hit = true
            if (d2 < 1e-6) {
              cx += mascotMin
            } else {
              const d = Math.sqrt(d2)
              const push = mascotMin - d
              cx += (dx / d) * push
              cz += (dz / d) * push
            }
          }
        }
      }
      if (hit) {
        out.x = cx
        out.z = cz
      }
      return hit
    },
    nearbyWalkers(out, maxDist, px, pz) {
      const r2 = maxDist * maxDist
      let n = 0
      for (let k = 0; k < nSolid; k++) {
        const dx = solidX[k] - px
        const dz = solidZ[k] - pz
        if (dx * dx + dz * dz > r2) continue
        let rec = out[n]
        if (!rec) {
          rec = { id: 0, x: 0, z: 0 }
          out.push(rec)
        }
        rec.id = solidId[k]
        rec.x = solidX[k]
        rec.z = solidZ[k]
        n++
      }
      out.length = n
      return n
    },
    setMascotState(photoActive, blocked) {
      mascotPhotoActive = photoActive
      mascotBlocked = blocked
    },
    mascotHud(px, pz, blocked) {
      let best: { prompt: string; act: string } | null = null
      let bestD = Infinity
      for (const w of mascots) {
        const h = w.hud(px, pz, blocked)
        if (!h) continue
        const d = Math.hypot(px - w.x, pz - w.z)
        if (d < bestD) {
          bestD = d
          best = h
        }
      }
      return best
    },
    mascotInteract(player) {
      let best: MascotWalker | null = null
      let bestD = Infinity
      for (const w of mascots) {
        const d = Math.hypot(player.x - w.x, player.z - w.z)
        if (d < 4.2 && d < bestD) {
          bestD = d
          best = w
        }
      }
      return best ? best.interact(player, mascotLandmarks) : false
    },
    cycleMascotPose(px, pz) {
      const extraM = getExtraMascot(sim.agents)
      let best: { cyclePose(): string | null } | null = null
      let bestRank = Infinity
      for (const w of mascots) {
        const d = Math.hypot(px - w.x, pz - w.z)
        if (d > 20) continue
        const rank = (w.photoActive ? 0 : 100) + d
        if (rank < bestRank) {
          bestRank = rank
          best = w
        }
      }
      if (extraM) {
        const d = Math.hypot(px - extraM.x, pz - extraM.z)
        if (d <= 20) {
          const rank = (extraM.photoActive ? 0 : 100) + d
          if (rank < bestRank) {
            bestRank = rank
            best = extraM
          }
        }
      }
      return best ? best.cyclePose() : null
    },
    snapNearbyMascot(px, pz, camX, camZ, fwdX, fwdZ) {
      const extraM = getExtraMascot(sim.agents)
      type SnapTarget = {
        readonly x: number
        readonly z: number
        readonly photoActive: boolean
        snapPose(cx: number, cz: number): { poseLabel: string; line: string } | null
      }
      const listM: SnapTarget[] = [...mascots]
      if (extraM) listM.push(extraM)
      let best: SnapTarget | null = null
      let bestRank = Infinity
      for (const m of listM) {
        const dp = Math.hypot(px - m.x, pz - m.z)
        if (dp > 18) continue
        const vx = m.x - camX
        const vz = m.z - camZ
        const dc = Math.hypot(vx, vz)
        const inFront = dc < 1.2 || (vx * fwdX + vz * fwdZ) / Math.max(dc, 1e-4) > 0.22
        if (!m.photoActive && !inFront) continue
        const rank = (m.photoActive ? 0 : 100) + dp
        if (rank < bestRank) {
          bestRank = rank
          best = m
        }
      }
      return best ? best.snapPose(camX, camZ) : null
    },
    takeMascotToast() {
      for (const w of mascots) {
        const s = w.takeToast()
        if (s) return s
      }
      return null
    },
    setSeats(fn) {
      seatFn = fn
    },
    setSceneRiders(list) {
      scene = list
      sceneYaw = new Float32Array(list.reduce((n, r) => n + r.n, 0))
    },
    warm(seconds, at) {
      focus[0] = at[0]
      focus[1] = at[1]
      for (let t = 0; t < seconds; t += 0.5) sim.step(0.5, focus, 0)
    },
    step(dt, view, night) {
      if (disposed) return
      const d = Math.min(Math.max(dt, 0), 0.1)
      frame++
      clock += d
      if (drawScale !== drawScaleWant) {
        const lim = (drawScaleWant < drawScale ? SCALE_DOWN_PER_S : SCALE_UP_PER_S) * d
        drawScale += Math.max(-lim, Math.min(lim, drawScaleWant - drawScale))
        applyScale(drawScale)
      }
      if (photoFullHold.on !== held) {
        if (photoFullHold.on) heldPeak = peak
        held = photoFullHold.on
        peak = held ? false : heldPeak
        applyScale(drawScale)
      }
      focus[0] = view.x
      focus[1] = view.z
      facing[0] = -Math.sin(view.yaw)
      facing[1] = -Math.cos(view.yaw)
      sim.step(d, focus, night, facing)
      lift.value = 0.16 * night
      shadowMat.opacity = 0.38 * (1 - 0.55 * night)

      if (!bakedOn && glol.baked.length > 0) setupBaked(glol.baked)
      if (!bakedOn && protoA?.ready) setupProtoA(protoA)
      if (protoB && protoB.ready && !protoBMatched) setupProtoBMatch(protoB)
      dbgPos.length = 0
      nSolid = 0
      nN = 0
      for (const r of baked) {
        r.n = 0
        if (r.hd) r.hd.n = 0
      }
      nH = 0
      nM = 0
      nR = 0
      nClose = 0
      ns = 0
      nTaken = 0
      nSeated = 0
      nSeatX = 0
      nClear = 0
      nCut = 0
      midMin2 = Infinity
      glolActive = glol.ready && capRigged > 0
      syncCamera()
      // 玩家这一班的同舱 / 近旁乘客先发近模名额，园里的人再按剩下的排
      drawCrew(view, d)
      // 视锥外的人不占名额：按离相机距离取半径内全部，逐个判可见后再分近 / 中
      drawFocus[0] = view.camX ?? view.x
      drawFocus[1] = view.camZ ?? view.z
      list = sim.nearAgents(drawFocus, cfg.midR, N, list)
      // 先按 draw 同口径算出原地等上座的人本帧显示位（刚进视野 / 出车 / 瞬移 = 贴目标位；追位走动的跳过），draw 里同一点只留编号最小的
      nStackPts = 0
      nStack = 0
      for (const a of list) {
        if (nStackPts >= STACK_MAX) break
        const id = a.id
        if (a.activity !== 'board' || sim.flowMoving?.(id) === true) continue
        let sx = a.x
        let sz = a.z
        if (seen[id] === frame - 1 && !hidRide[id]) {
          const err = Math.hypot(sx - dispX[id], sz - dispZ[id])
          if (err > CHASE_M && err <= SNAP_M) continue
          if (err <= CHASE_M) {
            const k = settleK(sx, sz, view, d)
            sx = dispX[id] + (sx - dispX[id]) * k
            sz = dispZ[id] + (sz - dispZ[id]) * k
          }
        }
        const o = nStackPts++ * 3
        stackPts[o] = sx
        stackPts[o + 1] = sz
        stackPts[o + 2] = id
      }
      for (const a of list) {
        if (nN + nClose >= capNear && nM >= capMid && !canBorrow()) break
        draw(a, d, view)
      }
      if (scene.length) drawScene(view)
      if (glolActive) {
        nR = glol.sync(closePool, nClose, capRigged, d, frame)
        for (let k = 0; k < nClose; k++) {
          const c = closePool[k]
          if (c.claimed) {
            if (c.sit) {
              // 方案 B 真身坐姿：不投圆影；偏航由池写回。
              nSeated++
              if (c.agentId >= 0 && c.prevYaw !== undefined) seatYaw[c.agentId] = c.prevYaw
            } else {
              writeMatrix(shadowArr, ns++, c.x, c.y + 0.025, c.z, 0, 0.95 * bodyScale(c.look), 1)
            }
          } else if (c.sit) {
            const fy = (c.eyeY ?? c.y) - (0.5 + BODY_Y) * (c.seatS ?? bodyScale(c.look))
            if (midFar(c.x, fy, c.z) && nM < capMid) {
              seatEye.set(c.eyeX ?? c.x, c.eyeY ?? c.y, c.eyeZ ?? c.z)
              seatFwd.set(c.fwdX ?? 0, c.fwdY ?? 0, c.fwdZ ?? 1)
              const yaw = writeSitMid(c.look, c.seatS ?? bodyScale(c.look), fy, c.prevYaw ?? c.yaw)
              if (c.agentId >= 0) seatYaw[c.agentId] = yaw
            } else {
              nCut++
            }
          } else {
            writeNearInstance(c.agentId, c.look, c.x, c.y, c.z, c.yaw, c.rX, c.rZ)
          }
        }
      } else {
        glol.hideAll()
      }
      const extraM = getExtraMascot(sim.agents)
      const mascotCtx: MascotStepContext = {
        photoActive: mascotPhotoActive,
        camX: view.camX ?? view.x,
        camZ: view.camZ ?? view.z,
        hasBalloon: extraM?.hasBalloon() ?? false,
        blocked: mascotBlocked,
      }
      for (const w of mascots) {
        w.step(d, clock, view.x, view.z, night, mascotCtx)
        const vis = Math.hypot(w.x - view.x, w.z - view.z) <= cfg.midR && onCamera(w.x, w.y + 1.0, w.z, 1.9)
        w.root.visible = vis
        if (vis) writeMatrix(shadowArr, ns++, w.x, w.y + 0.025, w.z, 0, 1.65, 1)
      }
      shadows.count = ns
      shadows.visible = cfg.blob && ns > 0
      flush()
    },
    stats: () => ({
      simulated: N,
      near: nN + nR,
      mid: nM,
      rigged: nR,
      seated: nSeated,
      crew: nCrew,
      baked: bakedOn ? baked.length : 0,
      clear: nClear,
      cut: nCut,
      midMin: midMin2 === Infinity ? -1 : Math.round(Math.sqrt(midMin2) * 100) / 100,
      hd: nH,
      stack: nStack,
    }),
    dispose(): DisposeCounts {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      poseBridges.delete(sim.agents)
      nearMeshOf.fill(null)
      nearGaitOf.fill(null)
      const glolCounts = glol.dispose()
      const protoACounts = protoA ? protoA.dispose() : { geometries: 0, materials: 0, textures: 0 }
      const bakedMeshes = baked.flatMap(r => (r.hd ? [r.mesh, r.hd.mesh] : [r.mesh]))
      opts.parent.remove(mid, shadows, ...mascots.map(w => w.root), ...bakedMeshes)
      for (const m of bakedMeshes) m.dispose()
      baked.length = 0
      gpuMat?.dispose()
      let mascotGeos = 0
      let mascotMats = 0
      for (const w of mascots) {
        const mc = w.dispose()
        mascotGeos += mc.geometries
        mascotMats += mc.materials
      }
      const geos = [figGeo, shadows.geometry]
      for (const g of geos) g.dispose()
      for (const m of [mid, shadows]) m.dispose()
      shadowMat.dispose()
      blob.dispose()
      list = []
      closePool.length = 0
      dbgPos.length = 0
      return {
        geometries: geos.length + mascotGeos + glolCounts.geometries + protoACounts.geometries,
        materials: 1 + mascotMats + glolCounts.materials + protoACounts.materials + (gpuMat ? 1 : 0),
        textures: 1 + glolCounts.textures + protoACounts.textures,
      }
    },
  }
}
