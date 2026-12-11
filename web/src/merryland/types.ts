/**
 * 笑满天宿主桥与探针类型（仅类型，打包后为空；entry.ts 只从这里取类型，不把运行时拉进主城首屏 chunk）。
 */
import type * as THREE from 'three'
import type { MldZoneId } from './contract.ts'
import type { MldScheduleSnapshot } from './schedule.ts'
import type { MldUi, MldUiHandlers } from './ui.ts'

export type { MldScheduleSnapshot }

export interface MldWalkerSnapshot {
  /** y = 脚底。 */
  position: { x: number; y: number; z: number }
  yaw: number
  pitch?: number
  onFoot: boolean
}

export interface MldObstacleBox {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  minY?: number
  maxY?: number
  walkable?: boolean
  label?: string
}

/** main.ts 落地的宿主能力。 */
export interface MldHostContext {
  readonly renderer: THREE.WebGLRenderer
  /** 主城场景：只挂旅游专线站台与大巴（轻量常驻）。 */
  readonly worldScene: THREE.Scene
  readonly worldCamera: THREE.PerspectiveCamera
  /** 步行 / 骑行中返回玩家（y = 脚底）；飞行、未落地返回 null。 */
  getWalker(): MldWalkerSnapshot | null
  /** 主城地面高度（找不到返回 undefined）。 */
  groundAt(x: number, z: number, refY?: number): number | undefined
  /** 传送到主城某点（宿主 walkTo，带转场遮罩）。 */
  walkTo(x: number, z: number, yaw: number, name: string): Promise<boolean>
  /** 世界可交互（已过开屏、未在换场、步行就绪；执勤中、小香港 / 上海街室内一律 false）。 */
  isWorldReady(): boolean
  /** 能否用宿主 walkTo 传送到站台：仅漫游模式且不在执勤中（单人模式 / 执勤中只能步行、骑车前往）。 */
  canTravel(): boolean
  /** 可选：canTravel() 为 false 时给玩家的提示（缺省按单人模式提示）。 */
  travelBlockedHint?(): string
  /** 暂停主城：停步行输入与物理、藏人物。 */
  suspendWorld(): void
  /** 恢复主城，把玩家放回站台（站台周边区块一直在内存里）；footY = 站台铺装面，宿主据此无缝续步。 */
  resumeWorldAt(point: { x: number; z: number; yaw: number; footY?: number }): Promise<boolean>
  /** 站台 / 大巴的步行碰撞（宿主 walker.setObstacleBoxes / removeObstacleVolume）。 */
  setObstacles?(id: string, boxes: readonly MldObstacleBox[], origin: readonly [number, number, number], rotationY: number): void
  removeObstacles?(id: string): void
  toast?(text: string, ms?: number): void
  /** 园区期间宿主键盘、触屏处理要让路：runtime 设 document.body.dataset.merrylandActive = '1'。 */
  readonly bodyFlag: 'merrylandActive'
}

/** 'direct'：`?merryland=direct` 直达模式（merryland/direct.ts 自带宿主，不启动主城；无主城可回，返程入口全部关闭）。 */
export type MldAutostart = 'park' | 'stop' | 'rehearsal' | 'direct' | null

export interface MldRuntimeOptions {
  /** `?merryland=1|park`：DEV / `?verify` 直达园区（'park'）；`?merryland=bus`：DEV / `?verify` 彩排（'rehearsal'）；线上一律 'stop'（只去站台，不绕过时刻表与站台距离）。 */
  autostart?: MldAutostart
  /** 显式彩排偏移（秒到发车）；undefined 不偏移。 */
  rehearsalLeadS?: number
  /** 调试探针是否暴露 enter() 直达（DEV / verify）。 */
  debug?: boolean
  /** 直达模式：宿主先建好 UI、票根幕已挂上，runtime 接手这一套（不另建，幕不重播）。缺省 runtime 自建。 */
  createUi?: (handlers: MldUiHandlers) => MldUi
}

export type MldState = 'unmounted' | 'city' | 'aboard' | 'entering' | 'park' | 'exiting' | 'disposed'

export interface MldEnterOptions {
  /** 跳过票根仪式（自动化验收用），仍然走遮罩换场。 */
  instant?: boolean
  /** 园区内落点（默认下车点）。 */
  at?: { x: number; z: number; yaw?: number }
}

export interface MldMetrics {
  drawCalls: number
  triangles: number
  textureBytes: number
  /** 园区资源是否常驻（离开后必须为 false）。 */
  parkResident: boolean
  parkBuilds: number
  parkDisposes: number
  lastBuildMs: number
  lastSwapMs: number
  /** 最近一次离开释放的资源数。 */
  lastDisposed: { geometries: number; materials: number; textures: number }
  /** 渲染器全局资源计数（宿主 + 园区），用来核对离开后回落。 */
  rendererGeometries: number
  rendererTextures: number
  /** 园区最近 1 s 平均帧率。 */
  fps: number
  budget: { drawCalls: number; triangles: number; textureBytes: number }
  /** R2b 流式驻留（园区存续期）：各圈驻留簇数、待建作业数、上一帧构建耗时（ms）。 */
  stream?: { near: number; mid: number; far: number; pending: number; buildMsLastFrame: number }
  /** 画质档（style/toon.detectTier）。 */
  tier?: 'desktop' | 'mobile'
  /** 最近一次离园的资源账本对账：园区自有资源残留（应全 0）+ 渲染器计数在 dispose 前后的回落（宿主残留取证）。 */
  leak?: MldLeakReport
  /** R3 生命层（园区存续期）：模拟游客总数 / 近圈实例 / 中圈色块。 */
  crowd?: { simulated: number; near: number; mid: number }
  /** R1b-5 十秒判定（园区存续期，当前机位）：视锥内会动的大设施、可闻声音线索、视锥内陈设类、画面里的人数。 */
  atmos?: MldAtmos
  /** R1b-5b 上一帧分项（园区存续期）：各 pass DC / △ + 远圈总表 △ + 主画面 △ 前 10 名。 */
  frame?: MldFrameDiag
  /** IDOK-644 V1 乘坐流程（园区存续期，玩家侧）：当前阶段（idle = 不在流程里）/ 项目 / 乘坐视角 / 座位号。截图验收按 stage 等机位。 */
  flow?: { stage: string; id: string | null; camera: 'first' | 'orbit' | null; slot: number }
}

/** 预算排查：上一帧各 pass 计数（主画面 tris 已含在 MldMetrics.triangles）。 */
export interface MldFrameDiag {
  mainCalls: number
  mainTris: number
  mirrorCalls: number
  /** 本帧倒影 △（R1b-7；门控没画 = 0）。 */
  mirrorTris: number
  shadowCalls: number
  shadowTris: number
  /** 远圈总表本帧绘制 △（视锥压缩后）/ 全表 △。 */
  farTris: number
  farTotal: number
  /** 树实例距离上限（米；0 = 不截）与帧压力 0–1。 */
  treeMaxM: number
  pressure: number
  /** 附加 pass 让位档（R1b-7，park/core/pass-yield.ts）：0 全量 / 1 阴影收近 / 2 倒影去角色与地标代理 / 3 倒影只剩天际线层。 */
  yieldStage: number
  /** 主画面可见 △ 前 10 名（网格名 → △）。 */
  top: Array<[string, number]>
  /** 内容三角形占比（R4，park/core/content-share.ts；验收读 share ≥ 0.55）。 */
  content?: MldContentShare
}

/** 内容 / 基建三角形分账（视锥内主画面按网格名分类；倒影、阴影 pass 记在基建一侧）。 */
export interface MldContentShare {
  /** 主画面内容 △。 */
  contentTris: number
  /** 主画面基建 △（地形、驳岸、铺装、跨水桥、群峰、远圈、水面、天空、阴影代理）。 */
  infraTris: number
  /** 倒影 + 阴影 △。 */
  passTris: number
  /** 验收值：内容 △ ÷（主画面 △ + 倒影 △ + 阴影 △），0–1。 */
  share: number
  /** 辅助读数：内容 △ ÷ 主画面 △，0–1。 */
  shareMain: number
  /** 没登记的网格名的 △（已按内容计入；> 0 时去 content-share.ts 补登记）。 */
  strayTris: number
}

/** 「玩家下车 10 秒就知道到游乐场了」可机检口径（宿主 t = 10 机位：≥ 2 / ≥ 3 / ≥ 4 / ≥ 30）。 */
export interface MldAtmos {
  /** 视锥内且正在运转的大设施 id（高空飞翔 / 蹦极 / 海盗船 / 轰天雷 / 过山车 / 极限旋转 / 疯狂秋千 / 旋转木马）。 */
  ridesMovingInView: string[]
  /** 听者此刻可闻的声音线索种类（声源 kind 在半径内 + 分区 BGM + 人声底 + 12 s 内触发过的尖叫 / 欢呼）。 */
  soundCues: string[]
  /** 视锥内陈设类别（旗 / 气球 / 泡泡 / 彩纸 / 摊位 / 吉祥物 / 灯笼 …）。 */
  propKinds: string[]
  /** 画面里的游客数（视锥 + 避镜后实际绘制的近圈 + 中圈）。 */
  peopleInView: number
}

/** 验收机位编号（contract.MLD_SHOTS_PROBE_28；1–9 = R3 验收，10–16 = R1b-5 样板分镜 t = 0 … 30 s，17–22 = R1b-6a 西部 / 梦幻 / 海盗，23–28 = R1b-6b 南太平洋 / 欧洲 / 曼陀罗，各 2 格，29 = V2 火山观景台 → 全园）。 */
export type MldShotNo = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29

export interface MldLeakReport {
  /** dispose 前场景树里未入账的几何 / 材质 / 贴图（应 0）。 */
  untracked: { geometries: number; materials: number; textures: number }
  /** releaseAll 后账本仍存活的园区资源（应 0）。 */
  leakedGeom: number
  leakedTex: number
  leakedMat: number
  leakedRT: number
  clean: boolean
  /** renderer.info.memory 在 park.dispose() 前 → 后（只差园区释放量；之后宿主恢复渲染新增的属宿主）。 */
  rendererBefore: { geometries: number; textures: number }
  rendererAfter: { geometries: number; textures: number }
  /** 未释放条目（owner:label，最多 12 条，排查用）。 */
  unreleased: string[]
}

export interface MldStateSnapshot {
  state: MldState
  loaded: boolean
  parkResident: boolean
  zone: MldZoneId | null
  zoneName: string | null
  player: { x: number; y: number; z: number; yaw: number; pitch: number } | null
  schedule: MldScheduleSnapshot | null
  rehearsalOffsetMs: number
  nearStop: number | null
  night: number
}

export interface MldProbe {
  getState(): MldStateSnapshot
  getMetrics(): MldMetrics
  getSchedule(): MldScheduleSnapshot | null
  enter(opts?: MldEnterOptions): Promise<boolean>
  exit(): Promise<boolean>
  /** 回站台：园区内先离园；主城内 DEV / `?verify` 可直传，线上严守 canTravel（单人 / 执勤中只提示，不传送）。 */
  teleportToStop(): Promise<boolean>
  teleportInPark(x: number, z: number, yaw?: number): boolean
  /** 固定验收机位（contract.MLD_SHOTS_PROBE_28[n − 1]，1–29 见 MldShotNo）：仅园区内有效，直接落位角色 + 吊臂 + 俯仰。 */
  shot(n: MldShotNo): boolean
  /** 秒到发车；不传 = 默认彩排（马上进站候客），null = 清除偏移。 */
  setRehearsalOffset(sec?: number | null): Promise<MldScheduleSnapshot>
  boardBus(): Promise<boolean>
  /** 带仪式离园（返程大巴进站运镜）；exit() 走 instant。 */
  leaveBus(): Promise<boolean>
}

export interface MldInteractCandidate {
  shopId: string
  brandName: string
  displayName: string
  distance: number
}

export interface MldRuntime {
  readonly state: MldState
  step(dt: number): void
  render(): boolean
  isActive(): boolean
  getInteractCandidate(): MldInteractCandidate | null
  interact(): boolean
  probe: MldProbe
  dispose(): void
}
