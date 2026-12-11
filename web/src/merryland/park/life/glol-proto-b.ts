/**
 * IDOK-644 阶段 1 模块三（方案 B 对照）：近景单材质真 SkinnedMesh 池。
 *
 * - 复用 glol-merge.ts 的 12 / 8 套合并几何与 26 核骨结构；每槽位 SkeletonUtils.clone 模板骨骼树，
 *   原网格全部隐藏（保留骨骼 / 挂件锚点供 ensureAvatarRig），只挂 1 个单材质 SkinnedMesh
 *   （bindMatrix = Identity、bindMode attached、frustumCulled = false → 1 DC / 人）。
 * - 真 AnimationMixer 播 idle / walk 交叉淡变（同主城 passerbyGait 口径）；坐姿用 ensureAvatarRig
 *   关节摆坐姿（同动画纹理烘焙角度），槽位根矩阵 = seatedSkinMatrix · Ry(π)（几何 bind-world 面朝 −Z）。
 * - 材质走 MldToon（ink + uMldCrowdLift + clearFix npc 让镜）；每槽位轻量 clone 传
 *   uNpcShirt / uNpcPants / uNpcTone，customProgramCacheKey 与基础材质同键 → 零重复编译。
 * - 槽位上限桌面 20 / 移动 14（?mldNpcCap 覆盖），离相机 35 m 内由近到远分配；超出槽位的人不画
 *   （crowd.ts 把 MID_CLEAR.m 提到 35 m，35 m 内绝不出八面体色块）。
 * - Node 安全：主城 avatar-rig / character 只在 start() 里动态 import。
 */
import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import type { DisposeCounts } from '../../kit.ts'
import type { MldTier } from '../core/types.ts'
import { createToonMaterial, type ToonSet } from '../style/toon.ts'
import type { AvatarRig } from '../../../walk/avatar-rig.ts'
import { buildParkTemplates, parkTemplateIndex, type ParkTemplate } from './glol-merge.ts'
import { parkSeason } from './looks.ts'
import { isBrowserRuntime, waitWithTimeout, type GlolBakedTemplate, type GlolCrowdPool, type GlolTrackFn, type RiggedCandidate } from './glol-people.ts'
import { HAIR_TONES, SKIN_TONES, TONE_STRIDE, paletteFn } from './mesh.ts'
import { seatedSkinMatrix } from './glol-gpu-skin.ts'

export const PROTO_B_MAX_DIST = 35
const CLIP_FADE = 0.12
const MOVE_SPEED_EPS = 0.15
/** 远槽隔帧推进动画的距离阈值（m）。 */
const HALF_RATE_DIST = 18

const FLIP_Y = new THREE.Matrix4().makeRotationY(Math.PI)

const B_VERT_PARS = /* glsl */ `
attribute float aPart;
uniform vec3 uNpcShirt;
uniform vec3 uNpcPants;
uniform float uNpcTone;
${paletteFn('mldSkinTone', SKIN_TONES)}
${paletteFn('mldHairTone', HAIR_TONES)}
`

const B_VERT_TINT = /* glsl */ `
{
  int mldPart = int( aPart + 0.5 );
  if ( mldPart == 1 ) vColor.rgb *= uNpcShirt;
  else if ( mldPart == 2 ) vColor.rgb *= uNpcPants;
  else if ( mldPart == 3 || mldPart == 5 ) {
    int mldTone = int( max( uNpcTone, 0.0 ) + 0.5 );
    int mldHair = mldTone / ${TONE_STRIDE};
    vColor.rgb *= mldPart == 3 ? mldSkinTone( mldTone - mldHair * ${TONE_STRIDE} ) : mldHairTone( mldHair );
  }
}
`

function inject(src: string, anchor: string, after: string): string {
  if (!src.includes(anchor)) {
    console.warn(`[mld-proto-b] 着色器锚点缺失：${anchor}`)
    return src
  }
  return src.replace(anchor, () => `${anchor}${after}`)
}

interface BSlot {
  readonly index: number
  root: THREE.Group
  mesh: THREE.SkinnedMesh | null
  rig: AvatarRig | null
  mixer: THREE.AnimationMixer | null
  idle: THREE.AnimationAction | null
  walk: THREE.AnimationAction | null
  mat: THREE.MeshLambertMaterial | null
  uShirt: THREE.IUniform<THREE.Color>
  uPants: THREE.IUniform<THREE.Color>
  uTone: THREE.IUniform<number>
  tpl: number
  agentId: number
  animAcc: number
  moving: boolean
  sitting: boolean
  sitHipY: number
}

export interface ProtoBPool extends GlolCrowdPool {
  readonly templates: readonly ParkTemplate[]
}

/** 坐姿关节角（同 glol-gpu-skin.bakeBody / 任务包规定）。 */
function applySitPose(rig: AvatarRig): void {
  rig.joints.ThighL?.rotation.set(1.42, 0, -0.05)
  rig.joints.ThighR?.rotation.set(1.42, 0, 0.05)
  rig.joints.ShinL?.rotation.set(-1.38, 0, 0)
  rig.joints.ShinR?.rotation.set(-1.38, 0, 0)
  rig.joints.ArmL?.rotation.set(0.32, 0, -0.1)
  rig.joints.ArmR?.rotation.set(0.32, 0, 0.1)
  rig.joints.ForearmL?.rotation.set(0.55, 0, 0)
  rig.joints.ForearmR?.rotation.set(0.55, 0, 0)
  rig.joints.Torso?.rotation.set(-0.06, 0, 0)
  rig.syncPose()
}

/**
 * 外观 → 模板匹配：同性别池里按「轮廓愿望得分 − 年龄距离」挑（下装 kind 一致 +2、帽 / 包各 +1；
 * 年龄轴 学生 0 · 青年 1 · 中年 3 · 老人 5，学生与青年最可互换；儿童落学生），得分在最高分 1 分以内的都算候选，
 * 候选按 look 散列轮换避免撞衫。crowd.ts 在池就绪后用它填 tplOfLook / tplScale / tplShirt / tplPants。
 */
export function matchProtoTemplate(templates: readonly ParkTemplate[], sex: number, age: number, look: number, kind = 0, acc = 0): number {
  if (templates.length === 0) return -1
  const wantBody = sex ? 'f' : 'm'
  const wantPos = AGE_POS[age === 4 ? 0 : Math.min(3, age)]
  const sameSex: number[] = []
  templates.forEach((t, i) => {
    if (t.spec.body === wantBody) sameSex.push(i)
  })
  const pool = sameSex.length > 0 ? sameSex : templates.map((_, i) => i)
  const score = (i: number) => {
    const t = templates[i]
    const fit = t.fit
    const fitScore = fit ? (fit.kind === kind ? 2 : 0) + ((fit.acc & 1) === (acc & 1) ? 1 : 0) + ((fit.acc & 2) === (acc & 2) ? 1 : 0) : 0
    return fitScore - Math.abs(AGE_POS[PARK_AGE_IDX[t.spec.age]] - wantPos)
  }
  let best = -99
  for (const i of pool) best = Math.max(best, score(i))
  const hits = pool.filter(i => score(i) >= best - 1)
  return hits[((look * 2654435761) >>> 0) % hits.length]
}
const PARK_AGE_IDX: Readonly<Record<string, number>> = { student: 0, young: 1, middle: 2, elder: 3 }
const AGE_POS = [0, 1, 3, 5] as const

/** 方案 B 池：baked 恒空（近圈全走真身槽位，中圈色块只在 > 35 m 兜底）。 */
export function createProtoBPool(
  tier: MldTier,
  parent: THREE.Object3D,
  toon: ToonSet,
  clearFix: boolean,
  cap: number | null,
  lift: THREE.IUniform<number>,
): ProtoBPool {
  const index = parkTemplateIndex(tier)
  const maxRigged = Math.max(1, cap ?? (tier === 'desktop' ? 20 : 14))
  const group = new THREE.Group()
  group.name = 'mld-crowd-protob'

  let ready = false
  let disposed = false
  let loading: Promise<boolean> | null = null
  let ensureRigFn: ((root: THREE.Group) => AvatarRig) | null = null
  let disposePartsFn: ((root: THREE.Object3D) => void) | undefined
  let baseKey = ''

  const templates: ParkTemplate[] = []
  const sitHip: number[] = []
  const slots: BSlot[] = []
  const spare: BSlot[][] = []
  const candByAgent = new Map<number, number>()
  const keptSlots: BSlot[] = []
  const freeSlots: BSlot[] = []
  const unclaimed: number[] = []
  const baked: GlolBakedTemplate[] = []
  const tmpM = new THREE.Matrix4()
  const tmpQ = new THREE.Quaternion()
  const tmpV = new THREE.Vector3()
  const tmpS = new THREE.Vector3()
  const sitArr = new Float32Array(16)

  const makeSlotMat = (): THREE.MeshLambertMaterial => {
    const uShirt: THREE.IUniform<THREE.Color> = { value: new THREE.Color(1, 1, 1) }
    const uPants: THREE.IUniform<THREE.Color> = { value: new THREE.Color(1, 1, 1) }
    const uTone: THREE.IUniform<number> = { value: 0 }
    // 注意：three.Material.clone() 不拷贝 onBeforeCompile，且 toon.make() 按 key 缓存单例会叠加注入导致重定义编译失败；
    // 每槽用 createToonMaterial 建独立材质并共享 baseKey（零重复编译 + 各自独立 uNpcShirt/uNpcPants/uNpcTone）。
    const m = createToonMaterial(
      tier,
      {
        key: clearFix ? 'crowd-protob-fix' : 'crowd-protob',
        ink: true,
        clear: true,
        clearMode: clearFix ? 'npc' : 'default',
        side: THREE.DoubleSide,
        uniforms: { uMldCrowdLift: lift, uNpcShirt: uShirt, uNpcPants: uPants, uNpcTone: uTone },
      },
      toon.uniforms,
    )
    const baseOBC = m.onBeforeCompile
    m.onBeforeCompile = (shader, renderer) => {
      baseOBC.call(m, shader, renderer)
      let v = shader.vertexShader
      v = inject(v, '#include <common>', `\n${B_VERT_PARS}`)
      v = inject(v, '#include <color_vertex>', `\n${B_VERT_TINT}`)
      shader.vertexShader = v
      let f = shader.fragmentShader
      f = inject(f, '#include <common>', '\nuniform float uMldCrowdLift;\n')
      f = inject(f, '#include <aomap_fragment>', '\ntotalEmissiveRadiance += diffuseColor.rgb * uMldCrowdLift;\n')
      shader.fragmentShader = f
    }
    if (!baseKey) baseKey = `${m.customProgramCacheKey()}|protob-v1`
    m.customProgramCacheKey = () => baseKey
    m.needsUpdate = true
    m.userData.mldProtoB = { uShirt, uPants, uTone }
    return m
  }

  const buildSlotClone = (t: number): BSlot | null => {
    const tpl = templates[t]
    if (!tpl || !ensureRigFn) return null
    const root = cloneSkinned(tpl.scene) as THREE.Group
    root.name = `mld-crowd-protob-clone-${t}`
    // 克隆可能带着模板的 avatarRig / starterDetails 缓存：清掉重建。
    root.userData = {}
    root.position.set(0, 0, 0)
    root.rotation.set(0, 0, 0)
    root.scale.set(1, 1, 1)
    root.traverse(o => {
      if (o instanceof THREE.Mesh) o.visible = false
    })
    root.updateMatrixWorld(true)
    const rig = ensureRigFn(root)
    const byName = new Map<string, THREE.Bone>()
    root.traverse(o => {
      if ((o as THREE.Bone).isBone) byName.set(o.name, o as THREE.Bone)
    })
    const coreClones: THREE.Bone[] = []
    for (const name of tpl.merged.coreBoneNames) {
      const b = byName.get(name)
      if (!b) return null
      coreClones.push(b)
    }
    const skeleton = new THREE.Skeleton(coreClones, tpl.merged.coreInverses.map(m => m.clone()))
    const mat = makeSlotMat()
    const mesh = new THREE.SkinnedMesh(tpl.merged.geometry, mat)
    mesh.name = `mld-crowd-protob-${t}`
    mesh.frustumCulled = false
    mesh.castShadow = false
    mesh.receiveShadow = tier === 'desktop'
    mesh.bind(skeleton, new THREE.Matrix4())
    root.add(mesh)
    const mixer = new THREE.AnimationMixer(root)
    let idle: THREE.AnimationAction | null = null
    let walk: THREE.AnimationAction | null = null
    for (const clip of tpl.clips) {
      if (clip.name === 'idle') idle = mixer.clipAction(clip)
      else if (clip.name === 'walk') walk = mixer.clipAction(clip)
    }
    const u = mat.userData.mldProtoB as { uShirt: THREE.IUniform<THREE.Color>; uPants: THREE.IUniform<THREE.Color>; uTone: THREE.IUniform<number> }
    const slot: BSlot = {
      index: slots.length, root, mesh, rig, mixer, idle, walk, mat,
      uShirt: u.uShirt, uPants: u.uPants, uTone: u.uTone,
      tpl: t, agentId: -1, animAcc: 0, moving: false, sitting: false, sitHipY: sitHip[t] ?? 0.5,
    }
    root.matrixAutoUpdate = false
    root.visible = false
    return slot
  }

  /** 槽位换成模板 t 的克隆（同模板不换；换下的按模板留着复用）。 */
  const wear = (slot: BSlot, t: number) => {
    if (slot.tpl === t && slot.mesh) return
    if (slot.mesh) {
      slot.root.removeFromParent()
      slot.mixer?.stopAllAction()
      ;(spare[slot.tpl] ??= []).push({ ...slot })
    }
    const next = spare[t]?.pop() ?? buildSlotClone(t)
    if (!next) {
      slot.mesh = null
      slot.tpl = -1
      return
    }
    slot.root = next.root
    slot.mesh = next.mesh
    slot.rig = next.rig
    slot.mixer = next.mixer
    slot.idle = next.idle
    slot.walk = next.walk
    slot.mat = next.mat
    slot.uShirt = next.uShirt
    slot.uPants = next.uPants
    slot.uTone = next.uTone
    slot.sitHipY = next.sitHipY
    slot.tpl = t
    slot.sitting = false
    slot.moving = false
    slot.root.visible = false
    group.add(slot.root)
  }

  const tmpE = new THREE.Euler()
  const updateSlot = (slot: BSlot, c: RiggedCandidate, dt: number, frame: number, newlyAssigned: boolean) => {
    if (!slot.mesh || !slot.mixer || !slot.rig) return
    slot.root.visible = true
    const k = c.scale
    if (c.sit) {
      if (!slot.sitting || newlyAssigned) {
        slot.mixer.stopAllAction()
        applySitPose(slot.rig)
        slot.sitting = true
      }
      const yaw = seatedSkinMatrix(
        sitArr, 0,
        { x: c.eyeX ?? c.x, y: c.eyeY ?? c.y, z: c.eyeZ ?? c.z },
        { x: c.fwdX ?? 0, y: c.fwdY ?? 0, z: c.fwdZ ?? 1 },
        c.seatS ?? k, k, slot.sitHipY, c.prevYaw ?? c.yaw,
      )
      c.prevYaw = yaw
      tmpM.fromArray(sitArr).multiply(FLIP_Y)
      slot.root.matrix.copy(tmpM)
      slot.root.matrixWorldNeedsUpdate = true
      return
    }
    if (slot.sitting) {
      slot.rig.clearPose()
      slot.sitting = false
      slot.moving = false
      slot.idle?.stop()
      slot.walk?.stop()
    }
    tmpQ.setFromEuler(tmpE.set(0, c.yaw + Math.PI, 0))
    tmpM.compose(tmpV.set(c.x, c.y, c.z), tmpQ, tmpS.set(k, k, k))
    slot.root.matrix.copy(tmpM)
    slot.root.matrixWorldNeedsUpdate = true

    const moving = c.speed > MOVE_SPEED_EPS
    if (newlyAssigned) {
      slot.idle?.stop()
      slot.walk?.stop()
      const a = moving ? slot.walk : slot.idle
      a?.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1).play()
      slot.moving = moving
      slot.mixer.update(0)
      slot.rig.syncPose()
      slot.animAcc = 0
      return
    }
    if (moving !== slot.moving) {
      const from = moving ? slot.idle : slot.walk
      const to = moving ? slot.walk : slot.idle
      if (to) {
        if (from && from.isRunning()) {
          from.fadeOut(CLIP_FADE)
          to.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1).fadeIn(CLIP_FADE).play()
        } else {
          to.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1).play()
        }
      }
      slot.moving = moving
    }
    slot.animAcc += dt
    if (c.camDistSq > HALF_RATE_DIST * HALF_RATE_DIST && ((frame + slot.index) & 1) !== 0) return
    const stepDt = Math.min(0.15, slot.animAcc)
    slot.animAcc = 0
    if (slot.walk && slot.moving) slot.walk.timeScale = Math.max(0.5, c.speed / 1.4)
    slot.mixer.update(stepDt)
    slot.rig.syncPose()
  }

  const hideAll = () => {
    for (const slot of slots) {
      slot.agentId = -1
      slot.animAcc = 0
      slot.root.visible = false
    }
  }

  return {
    get ready() {
      return ready
    },
    maxRigged,
    maxCamDist: PROTO_B_MAX_DIST,
    nearMax: 0,
    nearDist: 0,
    nearPeak: 0,
    baked,
    templates,
    start(onTrack?: GlolTrackFn) {
      if (disposed || loading || !isBrowserRuntime()) return
      loading = (async () => {
        try {
          const [rigMod, charMod] = await Promise.all([import('../../../walk/avatar-rig.ts'), import('../../../walk/character.ts')])
          if (disposed) return false
          ensureRigFn = rigMod.ensureAvatarRig
          disposePartsFn = charMod.disposeCharacterParts
          const built = await buildParkTemplates(index, parkSeason())
          if (disposed) {
            for (const t of built) {
              t.merged.geometry.dispose()
              charMod.disposeCharacterParts(t.scene)
            }
            return false
          }
          templates.push(...built)
          // 坐姿髋高：模板在原点单位变换下摆一次坐姿量 thigh_l 世界 y（同动画纹理烘焙口径）。
          for (const t of templates) {
            const rig = ensureRigFn(t.scene as THREE.Group)
            applySitPose(rig)
            t.scene.updateMatrixWorld(true)
            const thigh = t.scene.getObjectByName('thigh_l')
            sitHip.push(thigh ? thigh.getWorldPosition(new THREE.Vector3()).y : 0.5)
            rig.clearPose()
            t.scene.updateMatrixWorld(true)
          }
          baseKey = ''
          for (let t = 0; t < maxRigged; t++) {
            const slot = buildSlotClone(t % templates.length)
            if (!slot) continue
            group.add(slot.root)
            slots.push(slot)
          }
          if (slots.length > 0) {
            parent.add(group)
            onTrack?.(group, 'crowd-protob')
            ready = true
          }
          return ready
        } catch (err) {
          console.warn('Merryland proto-B load failed', err)
          return false
        }
      })()
    },
    wait(timeoutMs) {
      return waitWithTimeout(loading, ready, timeoutMs)
    },
    setWarmVisible(on) {
      if (disposed || !ready) return
      for (const slot of slots) slot.root.visible = on ? true : slot.agentId >= 0
    },
    sync(cands, count_, maxActive, dt, frame) {
      const limit = Math.min(maxActive, slots.length)
      if (disposed || !ready || limit <= 0 || count_ <= 0) {
        hideAll()
        return 0
      }
      const nT = templates.length
      candByAgent.clear()
      for (let i = 0; i < count_; i++) {
        cands[i].claimed = false
        candByAgent.set(cands[i].agentId, i)
      }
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
        slot.uShirt.value.setRGB(c.shirtR ?? 1, c.shirtG ?? 1, c.shirtB ?? 1)
        slot.uPants.value.setRGB(c.pantsR ?? 1, c.pantsG ?? 1, c.pantsB ?? 1)
        slot.uTone.value = c.tone ?? 0
        updateSlot(slot, c, dt, frame, false)
        active++
      }
      if (active < limit && freeSlots.length > 0) {
        unclaimed.length = 0
        for (let i = 0; i < count_; i++) if (!cands[i].claimed) unclaimed.push(i)
        unclaimed.sort((ia, ib) => cands[ia].camDistSq - cands[ib].camDistSq)
        for (let u = 0; u < unclaimed.length && active < limit && freeSlots.length > 0; u++) {
          const c = cands[unclaimed[u]]
          const want = ((c.tpl % nT) + nT) % nT
          let pick = freeSlots.findIndex(s => s.tpl === want)
          if (pick < 0) pick = 0
          const slot = freeSlots.splice(pick, 1)[0]
          wear(slot, want)
          if (!slot.mesh) {
            freeSlots.push(slot)
            continue
          }
          slot.agentId = c.agentId
          slot.animAcc = 0
          c.claimed = true
          slot.uShirt.value.setRGB(c.shirtR ?? 1, c.shirtG ?? 1, c.shirtB ?? 1)
          slot.uPants.value.setRGB(c.pantsR ?? 1, c.pantsG ?? 1, c.pantsB ?? 1)
          slot.uTone.value = c.tone ?? 0
          updateSlot(slot, c, dt, frame, true)
          active++
        }
      }
      for (const slot of freeSlots) slot.root.visible = false
      return active
    },
    instanceOf(agentId) {
      if (disposed || agentId < 0) return null
      for (const slot of slots) if (slot.agentId === agentId && slot.mesh && slot.root.visible) return slot.root
      return null
    },
    hideAll,
    dispose(): DisposeCounts {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      ready = false
      let geometries = 0
      let materials = 0
      const all = [...slots]
      for (const list of spare) for (const s of list ?? []) all.push(s)
      const seenRoots = new Set<THREE.Object3D>()
      for (const slot of all) {
        slot.mixer?.stopAllAction()
        if (seenRoots.has(slot.root)) continue
        seenRoots.add(slot.root)
        if (slot.mesh) slot.mixer?.uncacheRoot(slot.root)
        // 克隆树里的几何 / 材质与模板共享：按唯一集入账，dispose 幂等。
        const geos = new Set<THREE.BufferGeometry>()
        const mats = new Set<THREE.Material>()
        const skeletons = new Set<THREE.Skeleton>()
        slot.root.traverse(o => {
          if (o instanceof THREE.Mesh) {
            geos.add(o.geometry)
            for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m)
          }
          if (o instanceof THREE.SkinnedMesh) skeletons.add(o.skeleton)
        })
        for (const sk of skeletons) sk.dispose()
        const details = slot.root.userData?.starterDetails as { dispose?: () => void } | undefined
        details?.dispose?.()
        disposePartsFn?.(slot.root)
        for (const g of geos) g.dispose()
        for (const m of mats) m.dispose()
        geometries += geos.size
        materials += mats.size
        slot.root.removeFromParent()
        slot.mesh = null
        slot.mat = null
        slot.mixer = null
      }
      spare.length = 0
      for (const t of templates) {
        const geos = new Set<THREE.BufferGeometry>()
        const mats = new Set<THREE.Material>()
        t.scene.traverse(o => {
          if (o instanceof THREE.Mesh) {
            geos.add(o.geometry)
            for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m)
          }
          if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose()
        })
        disposePartsFn?.(t.scene)
        for (const g of geos) g.dispose()
        for (const m of mats) m.dispose()
        geometries += geos.size
        materials += mats.size
        t.merged.geometry.dispose()
        geometries++
      }
      group.removeFromParent()
      slots.length = 0
      templates.length = 0
      sitHip.length = 0
      candByAgent.clear()
      keptSlots.length = 0
      freeSlots.length = 0
      unclaimed.length = 0
      ensureRigFn = null
      return { geometries, materials, textures: 0 }
    },
  }
}