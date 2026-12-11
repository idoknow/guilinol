/**
 * 内容三角形占比（IDOK-644 R4 C 组，审计 R4-AUDIT.md §3）：纯函数，零 THREE。
 *
 * 目标（ARCHITECTURE.md §0 第 3 条、§A2、R3 验收）：基建从约 65% 压下来，内容三角形占比 ≥ 55%。
 * 输入是 core/park.ts `liveTriangles()` 按网格名（`obj.name || parent.name`）累加出的「网格名 → △」表，
 * 再加上同一帧倒影 pass、阴影 pass 的 △。
 *
 * 分类口径（§A2 的基建清单，其余全部算内容）：
 * - 基建：地形 `mld-terrain`、驳岸 `mld-shore-walls`、远景地盘 `mld-far-ground`、群峰剪影 `mld-skyline`、
 *   远圈总表 `mld-far`、水面 `mld-water`、铺装 `mld-pave`、跨水桥 `mld-bridges:*` / `mld-bridges-mirror`
 *   （未路由旧管线的 `mld-solid-bridges` 同属桥）、天空穹顶 `merryland-sky`，以及任何阴影投射代理（名字以 caster 结尾）。
 * - 内容：片区簇与网格散件簇（流式器命名 `${簇 key}:near|mid`）、`mld-solid-*`、人群、festive、树、路边带、
 *   设施动件、吉祥物、招牌、霓虹 / 跑马灯 / 夜灯实体、接地影、光池、玩家与返程巴士。
 * - 树按内容算（§A2 没有明说；如老板另定口径，只改本文件 `INFRA_*` 表一处）。
 *
 * 倒影、阴影两个附加 pass 的 △ 全部记在基建一侧（§0 第 3 条「把预算从基建（含倒影、阴影）还给内容」）。
 */

/** 验收线：内容 △ ÷（主画面 △ + 倒影 △ + 阴影 △）。 */
export const MLD_CONTENT_SHARE_MIN = 0.55

export type TriClass = 'infra' | 'content'

/** 整名匹配的基建网格。 */
export const INFRA_EXACT: readonly string[] = [
  'mld-terrain',
  'mld-shore-walls',
  'mld-far-ground',
  'mld-skyline',
  'mld-far',
  'mld-water',
  'mld-pave',
  'mld-bridges-mirror',
  'mld-solid-bridges',
  'merryland-sky',
]

/** 前缀匹配的基建网格（跨水桥按 120 m 分块：`mld-bridges:${块 key}`）。 */
export const INFRA_PREFIX: readonly string[] = ['mld-bridges:']

/** 名字以此结尾的一律算基建：阴影 pass 代理（`mld-caster` / `mld-trees-caster` / `mld-bus-caster` / `${簇}:near:caster`）。 */
export const INFRA_SUFFIX: readonly string[] = ['caster']

/**
 * 已知的内容网格（只用于标记「没登记的名字」，不影响分类）：
 * 运行时出现既不在基建表、也不在这里的名字，就记进 `strayTris`，提醒补登记，防止新网格悄悄漂进错误的一类。
 */
export const CONTENT_PREFIX: readonly string[] = [
  'mld-solid-',
  'mld-crowd-',
  'mld-festive',
  'mld-trees-',
  'mld-mascot',
  'mld-exit-turnstile-rotors',
  'mld-flora-',
  'mld-balloon-',
  'eggs:',
  'mld-ride-rig',
  'mld-avatar',
  'mld-return-bus',
  'mld-cloth',
  'mld-neon',
  'mld-chase',
  'mld-signs',
  'mld-contact-shadows',
  'mld-pools',
  'mld-china-',
  'mld-dream-',
  'mld-europe-',
  // 海盗村 / 南太平洋的设施细节件（kits/ride-parts-pirate-pacific.ts partRig：`mld-pp-${组名}`）
  'mld-pp-',
  // 桂林 OL 同款角色（玩家与带骨骼 NPC）的子网格：头发、描边壳、裙摆等（walk/creator-* 管线命名）
  'creator-',
  // 同上角色的骨骼挂点配件（walk/avatar-rig.ts：`attach_${骨名}`）
  'attach_',
]

/**
 * 整名登记的内容网格：桂林 OL 角色模型自带的网格名（身体 `Walker`、表情脸 `rest-face`（见 walk/creator-face.ts）、路人背包），
 * 不是园区命名，只能整名登记。
 */
export const CONTENT_EXACT: readonly string[] = ['Walker', 'rest-face', 'passer-by backpack']

/** 流式簇 / 网格散件簇：`${片区}/${簇 id}:near`、`dress/cell:i:j:mid`、`…:near:toon`。 */
const CLUSTER_RING = /:(near|mid)(:toon)?$/

export function classifyTriKey(name: string): TriClass {
  if (INFRA_EXACT.includes(name)) return 'infra'
  for (const p of INFRA_PREFIX) if (name.startsWith(p)) return 'infra'
  for (const s of INFRA_SUFFIX) if (name.endsWith(s)) return 'infra'
  return 'content'
}

/** 名字是否已在任一张表里登记（基建表或内容表）。 */
export function isKnownTriKey(name: string): boolean {
  if (classifyTriKey(name) === 'infra') return true
  if (CLUSTER_RING.test(name)) return true
  if (CONTENT_EXACT.includes(name)) return true
  for (const p of CONTENT_PREFIX) if (name.startsWith(p)) return true
  return false
}

export interface PassTris {
  /** 本帧倒影 △（门控没画 = 0）。 */
  readonly mirrorTris: number
  /** 本帧阴影 △（入夜跳过 = 0）。 */
  readonly shadowTris: number
}

export interface ContentShare {
  /** 主画面内容 △。 */
  contentTris: number
  /** 主画面基建 △（不含附加 pass）。 */
  infraTris: number
  /** 倒影 + 阴影 △。 */
  passTris: number
  /** 验收值：内容 △ ÷（主画面 △ + 倒影 △ + 阴影 △），0–1，保留 3 位。 */
  share: number
  /** 辅助读数：内容 △ ÷ 主画面 △，0–1，保留 3 位。 */
  shareMain: number
  /** 主画面里没登记的网格名的 △（已按内容计入；> 0 时去补 `INFRA_*` 或 `CONTENT_PREFIX`）。 */
  strayTris: number
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000
const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0)

export function contentShare(byName: ReadonlyMap<string, number>, pass: PassTris): ContentShare {
  let content = 0
  let infra = 0
  let stray = 0
  for (const [name, tris] of byName) {
    const t = nonNeg(tris)
    if (classifyTriKey(name) === 'infra') infra += t
    else {
      content += t
      if (!isKnownTriKey(name)) stray += t
    }
  }
  const passTris = nonNeg(pass.mirrorTris) + nonNeg(pass.shadowTris)
  const main = content + infra
  const all = main + passTris
  return {
    contentTris: Math.round(content),
    infraTris: Math.round(infra),
    passTris: Math.round(passTris),
    share: all > 0 ? r3(content / all) : 0,
    shareMain: main > 0 ? r3(content / main) : 0,
    strayTris: Math.round(stray),
  }
}

/** 本帧是否达标（空帧不算达标）。 */
export function meetsContentShare(s: Pick<ContentShare, 'share'>, min = MLD_CONTENT_SHARE_MIN): boolean {
  return s.share >= min
}
