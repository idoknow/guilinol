/**
 * IDOK-644 阶段 1 模块一：共用单材质合并几何 + 26 核骨折叠 + ④ 多样模板池（方案 A / B 共用）。
 *
 * - PARK_TEMPLATE_SPECS：桌面 16 套（男女各 8，覆盖主城 12 类穿搭 × 4 年龄档 × 12 发型）；移动取 PARK_MOBILE_INDEX 10 套
 *   （男女各 5，4 年龄档齐）。每套按季节（short / long / outer，同主城 streetSeason）换主城衣橱单品：
 *   夏天短袖 + 短裤 / 五分裤 / 半裙、帽、斜挎包；春秋卫衣衬衫；冬天夹克冲锋衣——同一批人四季轮廓不同。
 * - 模板用 previewCharacter 在 scale(1,1,1) 下建（身高 / 体型在实例 / 槽位矩阵里施加），同性别模板共享同一套骨骼动画。
 * - mergeGlolCharacter：去描边 / 笑脸 / 背包（可选留），66 骨过滤 40 手指骨 → 26 核骨，手指权重按 _l/_r 折叠进 hand_l/r，
 *   前 4 骨降序归一化；蒙皮顶点 × bindMatrix、刚性挂件 × (invBind · invBoneRest · meshWorld) 精确落 bind-world 空间；
 *   保留 active index + drawRange（女装 skirtIndex 隐藏腿部三角的效果不丢）；输出单份紧凑索引几何，
 *   aPart 分区码（0 固定 / 1 上衣 / 2 裤裙 / 3 肤 / 5 发）供按实例换衣色。
 * - 朝向：几何保持 bind-world（figure.glb 面朝 −Z）；方案 A 的动画纹理烘焙时绕 Y 转 π 对齐 +Z，
 *   方案 B 的骨骼克隆根同转 π——两边都不在几何里翻面，避免双重旋转。
 * - aLimb（xyz = 关节枢轴 bind-world 位，w = 10 × 肢码）：与 glol-bake 同规则（最大权重核骨 → 肢码，裙不摆），
 *   供 bakedTemplatesOfPark 转非索引后直接 figureRest / swingLimbs（城堡助手 / 碰碰车 / 丢沙包 / 节庆小贩）。
 * - Node 可测：顶层只依赖 THREE + guest-codes + glol-bake 纯函数（limbOfBone）；主城角色只在 buildParkTemplates 里动态 import。
 */
import * as THREE from 'three'
import type { Avatar } from '../../../../../lib/avatar'
import type { MldTier } from '../core/types.ts'
import { TINT_FIXED, TINT_SHIRT, TINT_PANTS, TINT_SKIN, TINT_HAIR, LIMB_NONE, LIMB_LEG_R, LIMB_LEG_L, LIMB_ARM_R, LIMB_ARM_L } from './guest-codes.ts'
import { limbOfBone } from './glol-bake.ts'

export const FINGER_BONE = /^(index|middle|pinky|ring|thumb)_/
const SKIP_MESH = new Set(['creator-body-outline', 'creator-outline', 'laugh-face'])
const BACKPACK_NAME = 'passer-by backpack'

export type ParkLook = 'basic' | 'sport' | 'outdoor' | 'chinese' | 'office' | 'campus' | 'hoodie' | 'shell' | 'denim' | 'plaid' | 'knit' | 'track'
export type ParkAge = 'student' | 'young' | 'middle' | 'elder'
export const PARK_AGE_INDEX: Readonly<Record<ParkAge, number>> = { student: 0, young: 1, middle: 2, elder: 3 }

/** 季节（同主城 traffic/street-wardrobe streetSeason）：5–9 月短袖、12–2 月外套、其余长袖。 */
export type ParkSeason = 'short' | 'long' | 'outer'
/** 主城衣橱单品 id（缺省槽位 = 该 look 的入门套 starterOutfit）。 */
export interface ParkWear {
  readonly top?: string
  readonly bottom?: string
  readonly hat?: string
  readonly bag?: string
}

export interface ParkTemplateSpec {
  readonly body: 'm' | 'f'
  readonly age: ParkAge
  readonly look: ParkLook
  readonly hair: string
  readonly skin: number
  readonly hairColor: number
  /** 按季节换的单品；缺省季节 = 入门套。 */
  readonly wear?: Partial<Record<ParkSeason, ParkWear>>
}

/** 下装轮廓：0 长裤 / 1 短裤（含五分） / 2 半裙（女装 FEMALE_SKIRT 三款）；配饰位 1 帽 / 2 包。 */
const SHORTS_IDS = new Set(['bottom_daily_denim_shorts', 'bottom_daily_cargo_five'])
const SKIRT_IDS = new Set(['bottom_starter_outdoor', 'bottom_starter_knit', 'bottom_daily_plaid_campus'])
export interface ParkFit {
  readonly kind: number
  readonly acc: number
  readonly wear: ParkWear
}
/** 模板本季实际穿搭与轮廓（纯函数，Node 可测）。 */
export function parkFitOf(spec: ParkTemplateSpec, season: ParkSeason): ParkFit {
  const wear = spec.wear?.[season] ?? {}
  const bottom = wear.bottom ?? (spec.look === 'basic' ? 'bottom_default_pants' : `bottom_starter_${spec.look}`)
  const kind = spec.body === 'f' && SKIRT_IDS.has(bottom) ? 2 : SHORTS_IDS.has(bottom) ? 1 : 0
  const acc = (wear.hat && wear.hat !== 'hat_none' ? 1 : 0) | (wear.bag && wear.bag !== 'bag_none' ? 2 : 0)
  return { kind, acc, wear }
}

const CAP = 'hat_guilin_cap'
const SLING = 'bag_lijiang_sling'
const TOTE = 'bag_linen_tote'
const SATCHEL = 'bag_guochao_satchel'
/**
 * 0–7 + 12–13 = 移动档（男女各 5、4 年龄档齐全）；桌面再加 8–11、14–15。发型均落在主城 AGE_PROFILES 对应年龄档的可选列表里。
 * 季节衣橱只换版型（短袖 / 短裤 / 半裙 / 外套 / 帽 / 包），颜色由 life/looks.ts 搭配库逐人给。
 * 学生模板默认不去背包（mergeGlolCharacter keepBackpack=false 省 826△）；斜挎包 / 托特包是衣橱单品，照留。
 */
export const PARK_TEMPLATE_SPECS: readonly ParkTemplateSpec[] = [
  { body: 'm', age: 'young', look: 'denim', hair: 'm_perm', skin: 2, hairColor: 0, wear: {
    short: { top: 'top_daily_droptee', bottom: 'bottom_daily_denim_shorts', hat: CAP },
    long: { top: 'top_guilin_hoodie', bottom: 'bottom_daily_raw_straight' },
    outer: { bottom: 'bottom_daily_raw_straight' } } },
  { body: 'm', age: 'student', look: 'hoodie', hair: 'm_fade', skin: 1, hairColor: 1, wear: {
    short: { top: 'top_starter_sport', bottom: 'bottom_starter_sport' },
    long: { bottom: 'bottom_starter_track' },
    outer: { top: 'top_daily_varsity', bottom: 'bottom_starter_track' } } },
  { body: 'm', age: 'middle', look: 'office', hair: 'm_part', skin: 2, hairColor: 0, wear: {
    short: { top: 'top_daily_knitpolo', bottom: 'bottom_daily_cargo_five' },
    long: { top: 'top_daily_halfzip', bottom: 'bottom_daily_drape_crop' },
    outer: { top: 'top_daily_utility', bottom: 'bottom_default_pants', bag: SLING } } },
  { body: 'm', age: 'elder', look: 'chinese', hair: 'm_buzz', skin: 3, hairColor: 2, wear: {
    short: { top: 'top_linen_shirt' },
    outer: { top: 'top_guochao_pankou', bottom: 'bottom_default_pants', hat: CAP } } },
  { body: 'f', age: 'young', look: 'basic', hair: 'f_long', skin: 1, hairColor: 1, wear: {
    short: { top: 'top_daily_droptee', bottom: 'bottom_daily_plaid_campus', bag: TOTE },
    long: { top: 'top_daily_layered', bottom: 'bottom_daily_plaid_campus' },
    outer: { top: 'top_starter_knit', bottom: 'bottom_daily_cream_straight', bag: TOTE } } },
  { body: 'f', age: 'student', look: 'track', hair: 'f_pony', skin: 2, hairColor: 0, wear: {
    short: { top: 'top_starter_sport', bottom: 'bottom_starter_sport' },
    long: { top: 'top_starter_campus', bottom: 'bottom_starter_campus' } } },
  { body: 'f', age: 'middle', look: 'knit', hair: 'f_lob', skin: 2, hairColor: 2, wear: {
    short: { top: 'top_daily_knitpolo', bottom: 'bottom_daily_linen_wide' },
    outer: { top: 'top_daily_halfzip', bottom: 'bottom_daily_cord_wide', bag: SATCHEL } } },
  { body: 'f', age: 'elder', look: 'outdoor', hair: 'f_bun', skin: 3, hairColor: 1, wear: {
    short: { bottom: 'bottom_daily_linen_wide' },
    long: { top: 'top_daily_neochinese', bottom: 'bottom_starter_chinese' },
    outer: { top: 'top_lijiang_shell', bottom: 'bottom_starter_chinese', hat: CAP } } },
  { body: 'm', age: 'student', look: 'campus', hair: 'm_crop', skin: 0, hairColor: 0, wear: {
    short: { top: 'top_daily_droptee', bottom: 'bottom_daily_cargo_five' } } },
  { body: 'm', age: 'young', look: 'shell', hair: 'm_mullet', skin: 3, hairColor: 3, wear: {
    short: { top: 'top_starter_outdoor', bottom: 'bottom_daily_denim_shorts', hat: CAP, bag: SLING },
    long: { top: 'top_daily_halfzip', bottom: 'bottom_guilin_cargo' },
    outer: { bottom: 'bottom_guilin_cargo', bag: SLING } } },
  { body: 'f', age: 'young', look: 'sport', hair: 'f_bangs', skin: 0, hairColor: 2, wear: {
    short: { bottom: 'bottom_daily_denim_shorts', hat: CAP },
    long: { top: 'top_guilin_hoodie', bottom: 'bottom_starter_track' },
    outer: { top: 'top_daily_varsity', bottom: 'bottom_daily_raw_straight' } } },
  { body: 'f', age: 'young', look: 'plaid', hair: 'f_wolf', skin: 4, hairColor: 1, wear: {
    short: { top: 'top_linen_shirt', bottom: 'bottom_starter_outdoor', bag: SATCHEL },
    long: { bottom: 'bottom_daily_drape_crop' },
    outer: { bottom: 'bottom_daily_raw_straight', bag: TOTE } } },
  // 12–15：带娃爸妈 / 背包学生 / 遛弯老人（帽、包、五分裤、半裙轮廓补齐）
  { body: 'm', age: 'middle', look: 'outdoor', hair: 'm_crop', skin: 3, hairColor: 0, wear: {
    short: { top: 'top_linen_shirt', bottom: 'bottom_daily_cargo_five', hat: CAP, bag: SLING },
    long: { top: 'top_daily_utility', bottom: 'bottom_guilin_cargo', hat: CAP, bag: SLING },
    outer: { top: 'top_lijiang_shell', bottom: 'bottom_lijiang_tech', hat: CAP, bag: SLING } } },
  { body: 'f', age: 'student', look: 'hoodie', hair: 'f_bun', skin: 1, hairColor: 0, wear: {
    short: { top: 'top_daily_droptee', bottom: 'bottom_starter_knit', hat: CAP },
    long: { bottom: 'bottom_starter_knit' },
    outer: { bottom: 'bottom_daily_cream_straight' } } },
  { body: 'f', age: 'middle', look: 'chinese', hair: 'f_long', skin: 2, hairColor: 1, wear: {
    short: { top: 'top_linen_shirt', bottom: 'bottom_daily_drape_crop', bag: SATCHEL },
    long: { top: 'top_daily_neochinese', bottom: 'bottom_daily_linen_wide', bag: SATCHEL },
    outer: { top: 'top_guochao_pankou', bottom: 'bottom_guochao_drape', bag: SATCHEL } } },
  { body: 'm', age: 'elder', look: 'office', hair: 'm_part', skin: 4, hairColor: 2, wear: {
    short: { top: 'top_daily_knitpolo', hat: CAP },
    long: { top: 'top_daily_neochinese', bottom: 'bottom_default_pants', hat: CAP },
    outer: { top: 'top_daily_utility', hat: CAP } } },
]
/** 移动档模板下标（10 套；近圈上限 8 人，最坏 draw call 不变）。 */
export const PARK_MOBILE_INDEX: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 12, 13]
export const PARK_MOBILE_COUNT = PARK_MOBILE_INDEX.length
/** 档位 → 模板下标表（桌面全量 / 移动 PARK_MOBILE_INDEX）。 */
export function parkTemplateIndex(tier: MldTier): readonly number[] {
  return tier === 'desktop' ? PARK_TEMPLATE_SPECS.map((_, i) => i) : PARK_MOBILE_INDEX
}

export interface GlolMergeMeta {
  readonly body: 'm' | 'f'
  readonly age: ParkAge
  readonly skin: number
  readonly hairColor: number
}

export interface MergedGlol {
  readonly geometry: THREE.BufferGeometry
  readonly tris: number
  readonly verts: number
  readonly indexedBytes: number
  readonly coreBoneNames: readonly string[]
  readonly coreBones: readonly THREE.Bone[]
  readonly coreInverses: readonly THREE.Matrix4[]
  readonly body: 'm' | 'f'
  readonly age: ParkAge
  readonly defaultShirt: readonly [number, number, number]
  readonly defaultPants: readonly [number, number, number]
  readonly defaultTone: number
}

interface ClothUniforms {
  sleeve?: { value: number }
  shortHem?: { value: number }
  sandal?: { value: number }
  schoolTop?: { value: number }
  schoolBlue?: { value: THREE.Color }
  skinTone?: { value: THREE.Color }
  pattern?: { value: number }
  legStripe?: { value: number }
  patA?: { value: THREE.Color }
  patB?: { value: THREE.Color }
}

const LEG_STRIPE = new THREE.Color(0.93, 0.93, 0.9)
/** starterDetails 里随上衣换色的件（帽兜 / 牛仔翻领 / 格子翻领）；其余（白抽绳 / 白领 / 校服蓝领 / 深色领）保留原色。 */
const DETAIL_SHIRT_HEX = new Set([0xceb6ba, 0x9fb8c8, 0x8f918d, 0x62809d, 0x8a382f])
const luma = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

/** Walker 三角分区（复刻 glol-bake.clothColor 的露肤 / 拼色规则，输出 aPart + 相对明度 / 固定色）。 */
function classifyWalker(
  zone: number, rx: number, ry: number, rz: number, u: ClothUniforms, base: THREE.Color, out: THREE.Color,
): { part: number; shade: number } {
  const x = Math.abs(rx)
  const sleeve = u.sleeve?.value ?? 1
  const shortHem = u.shortHem?.value ?? 0
  const pat = Math.round(u.pattern?.value ?? 0)
  const front = rz > 0 && x < 0.2
  const neck = sleeve < 0.2 && rz > -0.015 && ry > 1.365 + 0.102 * Math.pow(Math.min(1, x / 0.074), 2)
  if (zone === 0 || (zone === 1 && (x > sleeve || neck)) || (zone === 2 && ry < shortHem)) return { part: TINT_SKIN, shade: 1 }
  if (zone === 3) {
    if ((u.sandal?.value ?? 0) > 0.5 && ry > 0.026) {
      const strap = Math.abs(rz - 0.1 + Math.abs(x - 0.092) * 0.7)
      if (strap >= 0.013) return { part: TINT_SKIN, shade: 1 }
      out.setRGB(0.13, 0.12, 0.1)
      return { part: TINT_FIXED, shade: 1 }
    }
    out.copy(base)
    return { part: TINT_FIXED, shade: 1 }
  }
  if (zone === 2) {
    if ((u.legStripe?.value ?? 0) > 0.5 && x > 0.15 && Math.abs(rz + 0.014) < 0.022) {
      out.copy(LEG_STRIPE)
      return { part: TINT_FIXED, shade: 1 }
    }
    return { part: TINT_PANTS, shade: 1 }
  }
  // zone 1 上衣
  if ((u.schoolTop?.value ?? 0) > 0.5 && (x > 0.19 || ry > 1.37) && u.schoolBlue) {
    out.copy(u.schoolBlue.value)
    return { part: TINT_FIXED, shade: 1 }
  }
  if (pat > 0) {
    if ((pat === 1 || pat === 2) && front && ry < 1.4 && u.patA) {
      if (x < 0.05) {
        out.copy(u.patA.value)
        return { part: TINT_FIXED, shade: 1 }
      }
      if (x < 0.062) return { part: TINT_SHIRT, shade: 0.78 }
    }
    if (pat === 3 && u.patA && ((x > 0.2 && ry > 1.475) || (front && x < 0.006))) {
      out.copy(u.patA.value)
      return { part: TINT_FIXED, shade: 1 }
    }
    if (pat === 4 && u.patA && ((ry > 1.31 && x < 0.34) || (front && x < 0.007))) {
      out.copy(u.patA.value)
      return { part: TINT_FIXED, shade: 1 }
    }
    if (pat === 5 && front && x < 0.105 && ry > 1.0 && ry < 1.13) return { part: TINT_SHIRT, shade: ry > 1.118 ? 0.7 : 0.88 }
    if (pat === 6 && u.patB) {
      const arm = x > 0.2
      if ((!arm && (ry < 0.968 || (x < 0.085 && ry > 1.445))) || (arm && x > 0.705)) {
        out.copy(u.patB.value).multiplyScalar(0.95)
        return { part: TINT_FIXED, shade: 1 }
      }
    }
    if (pat === 2 && u.patB) {
      // 整件淡格纹：只保留相对明度，色相随实例上衣色
      const mixed = base.clone().lerp(u.patB.value, 0.18)
      const lb = luma(base)
      const shade = lb > 1e-4 ? THREE.MathUtils.clamp(luma(mixed) / lb, 0.7, 1.1) : 1
      return { part: TINT_SHIRT, shade }
    }
  }
  return { part: TINT_SHIRT, shade: 1 }
}

/**
 * 合并单材质几何（26 核骨 + bind-world 对齐 + aPart 分区）。root 须已 updateMatrixWorld；
 * 调用方负责把 root 摆到原点 / 单位缩放（模板建出来即是）。keepBackpack = true 留学生背包。
 */
export function mergeGlolCharacter(root: THREE.Object3D, keepBackpack = false, meta?: GlolMergeMeta): MergedGlol {
  root.position.set(0, 0, 0)
  root.rotation.set(0, 0, 0)
  root.scale.set(1, 1, 1)
  root.updateMatrixWorld(true)

  const skinned: THREE.SkinnedMesh[] = []
  root.traverse(o => {
    if (o instanceof THREE.SkinnedMesh) skinned.push(o)
  })
  skinned.sort((a, b) => b.skeleton.bones.length - a.skeleton.bones.length)
  const body = skinned[0]
  if (!body) throw new Error('mergeGlolCharacter: no SkinnedMesh')

  const coreBones: THREE.Bone[] = []
  const coreInverses: THREE.Matrix4[] = []
  body.skeleton.bones.forEach((b, i) => {
    if (!FINGER_BONE.test(b.name)) {
      coreBones.push(b)
      coreInverses.push(body.skeleton.boneInverses[i])
    }
  })
  const coreIndex = new Map<string, number>(coreBones.map((b, i) => [b.name, i]))
  /** 任意骨骼（含手指）→ 核骨下标：手指按 _l/_r 折叠进 hand_l / hand_r。 */
  const boneCore = new Map<THREE.Bone, number>()
  body.skeleton.bones.forEach(b => {
    const name = FINGER_BONE.test(b.name) ? 'hand_' + (b.name.endsWith('_l') ? 'l' : 'r') : b.name
    const c = coreIndex.get(name)
    if (c !== undefined) boneCore.set(b, c)
  })
  const pelvisCore = coreIndex.get('pelvis') ?? 0

  // 肢枢轴 = thigh / upperarm 的 bind-world 位（boneInverse 的逆 = 绑定姿势骨世界阵），与蒙皮顶点同空间。
  const limbPivots = new Map<number, readonly [number, number, number]>()
  for (const [code, name] of [[LIMB_LEG_R, 'thigh_r'], [LIMB_LEG_L, 'thigh_l'], [LIMB_ARM_R, 'upperarm_r'], [LIMB_ARM_L, 'upperarm_l']] as const) {
    const c = coreIndex.get(name)
    if (c === undefined) continue
    const p = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(coreInverses[c]).invert())
    limbPivots.set(code, [p.x, p.y, p.z])
  }

  const sources: THREE.Mesh[] = []
  root.traverseVisible(o => {
    if (!(o instanceof THREE.Mesh) || SKIP_MESH.has(o.name)) return
    if (!keepBackpack && o.name === BACKPACK_NAME) return
    sources.push(o)
  })

  const pos: number[] = [], norm: number[] = [], col: number[] = []
  const si: number[] = [], sw: number[] = [], part: number[] = [], limbAttr: number[] = [], indices: number[] = []
  const v = new THREE.Vector3(), n = new THREE.Vector3()
  const fixed = new THREE.Color(), base = new THREE.Color(), white = new THREE.Color(1, 1, 1)
  const shirtAcc = [0, 0, 0], pantsAcc = [0, 0, 0]
  let shirtArea = 0, pantsArea = 0
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3()

  for (const mesh of sources) {
    const g = mesh.geometry
    const P = g.getAttribute('position') as THREE.BufferAttribute | undefined
    if (!P) continue
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    const N = g.getAttribute('normal') as THREE.BufferAttribute
    const C = g.getAttribute('color') as THREE.BufferAttribute | undefined
    const SI = g.getAttribute('skinIndex') as THREE.BufferAttribute | undefined
    const SW = g.getAttribute('skinWeight') as THREE.BufferAttribute | undefined
    const zoneAttr = g.getAttribute('clothZone') as THREE.BufferAttribute | undefined
    const isSkinned = mesh instanceof THREE.SkinnedMesh && !!SI && !!SW
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material & { color?: THREE.Color; userData: Record<string, unknown> }
    const matColor = mat.color ?? white
    const cloth = (mat.userData?.clothing ?? {}) as ClothUniforms

    let rel: THREE.Matrix4
    let rigidCore = -1
    if (isSkinned) {
      rel = body.bindMatrix
    } else {
      let anc: THREE.Object3D | null = mesh.parent
      while (anc && !(anc as THREE.Bone).isBone) anc = anc.parent
      const c = (anc && boneCore.get(anc as THREE.Bone)) ?? pelvisCore
      rigidCore = c
      const invBoneRest = new THREE.Matrix4().copy((anc as THREE.Bone ?? coreBones[c]).matrixWorld).invert()
      const invBind = new THREE.Matrix4().copy(coreInverses[c]).invert()
      rel = new THREE.Matrix4().multiplyMatrices(invBind, invBoneRest).multiply(mesh.matrixWorld)
    }
    const nmat = new THREE.Matrix3().getNormalMatrix(rel)

    // 每源顶点的蒙皮权重（手指折叠 + 前 4 降序归一化），与三角分区无关，缓存一次。
    const weightCache = new Map<number, readonly [number, number, number, number, number, number, number, number]>()
    const weightsOf = (i: number): readonly [number, number, number, number, number, number, number, number] => {
      const hit = weightCache.get(i)
      if (hit) return hit
      let top: [number, number][]
      if (isSkinned && SI && SW) {
        const acc = new Map<number, number>()
        for (let k = 0; k < 4; k++) {
          const w = SW.getComponent(i, k)
          if (w <= 0) continue
          const b = (mesh as THREE.SkinnedMesh).skeleton.bones[Math.round(SI.getComponent(i, k))]
          const c = b && boneCore.get(b)
          if (c === undefined) continue
          acc.set(c, (acc.get(c) ?? 0) + w)
        }
        top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
      } else {
        top = [[rigidCore, 1]]
      }
      const sum = top.reduce((s, [, w]) => s + w, 0) || 1
      const out: [number, number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 0, 0]
      for (let k = 0; k < 4; k++) {
        out[k] = top[k]?.[0] ?? 0
        out[4 + k] = top[k] ? top[k][1] / sum : 0
      }
      weightCache.set(i, out)
      return out
    }

    const idxAttr = g.getIndex()
    const total = idxAttr ? idxAttr.count : P.count
    const from = Math.max(0, g.drawRange.start)
    let end = Math.min(total, from + g.drawRange.count)
    if (!Number.isFinite(end)) end = total

    const isWalker = mesh === body
    const isSkirt = mesh.name === 'creator-skirt'
    const isHair = mesh.name === 'creator-hair'
    const isFace = mesh.name === 'rest-face'
    const detailShirt = !isWalker && !isSkirt && !isHair && !isFace && mesh.name !== BACKPACK_NAME && DETAIL_SHIRT_HEX.has(matColor.getHex())

    const remap = new Map<string, number>()
    for (let t = from; t + 2 < end; t += 3) {
      const ia = idxAttr ? idxAttr.getX(t) : t
      const ib = idxAttr ? idxAttr.getX(t + 1) : t + 1
      const ic = idxAttr ? idxAttr.getX(t + 2) : t + 2
      // 分区按三角：zone 取 provoked 顶点（第三角，同 glol-bake），坐标用绑定姿势质心。
      let triPart = TINT_FIXED
      let shade = 1
      // 换色区（上衣 / 裤裙）的三角基准亮度：逐顶点保留原布料明暗比例，避免平涂泛白。
      let tintLum = 0
      let cr = matColor.r, cg = matColor.g, cb = matColor.b
      if (C) {
        cr = matColor.r * C.getX(ic)
        cg = matColor.g * C.getY(ic)
        cb = matColor.b * C.getZ(ic)
      }
      if (isWalker) {
        const zone = zoneAttr ? zoneAttr.getX(ic) : 0
        const rx = (P.getX(ia) + P.getX(ib) + P.getX(ic)) / 3
        const ry = (P.getY(ia) + P.getY(ib) + P.getY(ic)) / 3
        const rz = (P.getZ(ia) + P.getZ(ib) + P.getZ(ic)) / 3
        base.setRGB(cr, cg, cb)
        const cls = classifyWalker(zone, rx, ry, rz, cloth, base, fixed)
        triPart = cls.part
        shade = cls.shade
        if (triPart === TINT_FIXED) {
          cr = fixed.r
          cg = fixed.g
          cb = fixed.b
        } else {
          cr = cg = cb = shade
          // 露肤区主城是平涂 skinTone（clothColor out.copy(skin)），不保留布料明暗；衣裤保留。
          if (C && triPart !== TINT_SKIN) tintLum = luma(base)
        }
        // 中圈色块 / 对照样张用的默认衣裤色：按面积累加原配方色。
        va.fromBufferAttribute(P, ia)
        vb.fromBufferAttribute(P, ib)
        vc.fromBufferAttribute(P, ic)
        ab.subVectors(vb, va)
        ac.subVectors(vc, va)
        const area = ab.cross(ac).length() * 0.5
        if (triPart === TINT_SHIRT) {
          shirtAcc[0] += base.r * area
          shirtAcc[1] += base.g * area
          shirtAcc[2] += base.b * area
          shirtArea += area
        } else if (triPart === TINT_PANTS) {
          pantsAcc[0] += base.r * area
          pantsAcc[1] += base.g * area
          pantsAcc[2] += base.b * area
          pantsArea += area
        }
      } else if (isSkirt) {
        triPart = TINT_PANTS
        cr = cg = cb = 1
        if (C) tintLum = 0.2126 * matColor.r * C.getX(ic) + 0.7152 * matColor.g * C.getY(ic) + 0.0722 * matColor.b * C.getZ(ic)
      } else if (isHair) {
        triPart = TINT_HAIR
        // 头发逐顶点取柔和发丝相对明暗（防黑发基底 c/base 头皮 lerp 除小分母爆成 >10 的白/黑棋盘格）。
        cr = cg = cb = 1
      } else if (detailShirt) {
        triPart = TINT_SHIRT
        cr = cg = cb = 0.95
      } else if (C) {
        cr = matColor.r * C.getX(ic)
        cg = matColor.g * C.getY(ic)
        cb = matColor.b * C.getZ(ic)
      }
      const ck = `${cr.toFixed(3)},${cg.toFixed(3)},${cb.toFixed(3)}`
      const pushVert = (i: number): number => {
        const key = isHair || isFace ? `${i}|${triPart}` : `${i}|${triPart}|${ck}`
        const hit = remap.get(key)
        if (hit !== undefined) return hit
        const out = pos.length / 3
        remap.set(key, out)
        v.fromBufferAttribute(P, i).applyMatrix4(rel)
        pos.push(v.x, v.y, v.z)
        n.fromBufferAttribute(N, i).applyMatrix3(nmat).normalize()
        norm.push(n.x, n.y, n.z)
        let vr = cr, vg = cg, vb = cb
        if (isHair && C) {
          const lum = 0.299 * C.getX(i) + 0.587 * C.getY(i) + 0.114 * C.getZ(i)
          const s = Math.min(1.12, Math.max(0.72, 0.72 + (Math.min(lum, 1.6) - 0.68) * 0.43))
          vr = vg = vb = s
        } else if (isFace && C) {
          vr = matColor.r * C.getX(i)
          vg = matColor.g * C.getY(i)
          vb = matColor.b * C.getZ(i)
        } else if (C && tintLum > 1e-4 && (triPart === TINT_SHIRT || triPart === TINT_PANTS)) {
          const vl = 0.2126 * matColor.r * C.getX(i) + 0.7152 * matColor.g * C.getY(i) + 0.0722 * matColor.b * C.getZ(i)
          const f = THREE.MathUtils.clamp(vl / tintLum, 0.7, 1.1)
          vr = vg = vb = cr * f
        }
        col.push(vr, vg, vb)
        const w = weightsOf(i)
        si.push(w[0], w[1], w[2], w[3])
        sw.push(w[4], w[5], w[6], w[7])
        part.push(triPart)
        // 肢码按最大权重核骨（裙不摆，同 glol-bake NO_SWING_MESH）；缺枢轴的肢降为 0。
        const rawLimb = isSkirt ? LIMB_NONE : limbOfBone(coreBones[w[0]]?.name ?? '')
        const limb = limbPivots.has(rawLimb) ? rawLimb : LIMB_NONE
        const pv = limbPivots.get(limb) ?? [0, 0, 0]
        limbAttr.push(pv[0], pv[1], pv[2], TINT_FIXED + 10 * limb)
        return out
      }
      indices.push(pushVert(ia), pushVert(ib), pushVert(ic))
    }
  }

  const verts = pos.length / 3
  if (verts > 65535) throw new Error(`mergeGlolCharacter: ${verts} verts exceed Uint16 index`)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4))
  // GPU 实例化路径（InstancedMesh 无 USE_SKINNING）读 aSkinIdx，真 SkinnedMesh 路径读 skinIndex，互不冲突。
  geometry.setAttribute('aSkinIdx', new THREE.Uint8BufferAttribute(si, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4))
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1))
  geometry.setAttribute('aLimb', new THREE.Float32BufferAttribute(limbAttr, 4))
  geometry.setIndex(new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeBoundingSphere()
  let indexedBytes = geometry.getIndex()!.array.byteLength
  for (const key of Object.keys(geometry.attributes)) indexedBytes += (geometry.attributes[key] as THREE.BufferAttribute).array.byteLength

  const avg = (acc: number[], area: number): [number, number, number] =>
    area > 1e-6 ? [acc[0] / area, acc[1] / area, acc[2] / area] : [1, 1, 1]
  const skin = Math.max(0, Math.min(4, meta?.skin ?? 2))
  const hair = Math.max(0, Math.min(6, meta?.hairColor ?? 0))
  return {
    geometry,
    tris: indices.length / 3,
    verts,
    indexedBytes,
    coreBoneNames: coreBones.map(b => b.name),
    coreBones,
    coreInverses,
    body: meta?.body ?? 'm',
    age: meta?.age ?? 'young',
    defaultShirt: avg(shirtAcc, shirtArea),
    defaultPants: avg(pantsAcc, pantsArea),
    defaultTone: skin + 8 * hair,
  }
}

export interface ParkTemplate {
  readonly spec: ParkTemplateSpec
  readonly scene: THREE.Object3D
  readonly clips: THREE.AnimationClip[]
  readonly merged: MergedGlol
  /** 原模型朝向（+1 面朝 +Z / −1 面朝 −Z）：动画烘焙与 B 克隆根按它转 π。 */
  readonly facing: 1 | -1
  /** 本季轮廓（下装 kind / 帽包 acc）：matchProtoTemplate 按游客愿望挑同轮廓模板。 */
  readonly fit: ParkFit
}

/** 按下标表建模板（桌面 16 / 移动 10），穿本季衣橱：previewCharacter 未缩放建型 → 26 核骨合并几何。浏览器专用（动态 import 主城模块）。 */
export async function buildParkTemplates(index: readonly number[], season: ParkSeason, keepBackpack = false): Promise<ParkTemplate[]> {
  const [charMod, bakeMod] = await Promise.all([import('../../../walk/character.ts'), import('./glol-bake.ts')])
  const out: ParkTemplate[] = []
  for (const i of index) {
    const spec = PARK_TEMPLATE_SPECS[i]
    if (!spec) continue
    const fit = parkFitOf(spec, season)
    const av = {
      v: 1, body: spec.body, skin: spec.skin, face: 0, brows: 0, eyes: 0,
      hair: spec.hair, hairColor: spec.hairColor, look: spec.look, createdAt: 1,
      age: spec.age, height: 1, girth: 1,
    } as unknown as Avatar
    // resolveAvatarOutfit 逐槽合并：缺省槽位落回入门套
    const model = await charMod.previewCharacter(av, fit.wear as Parameters<typeof charMod.previewCharacter>[1])
    model.scene.updateMatrixWorld(true)
    const facing = bakeMod.glolFacing(model.scene)
    const merged = mergeGlolCharacter(model.scene, keepBackpack, { body: spec.body, age: spec.age, skin: spec.skin, hairColor: spec.hairColor })
    out.push({ spec, scene: model.scene, clips: model.animations, merged, facing, fit })
  }
  return out
}