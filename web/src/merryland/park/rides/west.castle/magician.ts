// 台上魔术师：桂林OL 角色，与园区人流同一套主城捏人管线（walk/character previewCharacter → life/glol-bake 烘焙）。
// 摆好姿势后烘成一份静态几何，并进大厅网格（不加绘制）；高礼帽、魔杖按烘焙时的头顶、手骨位置挂上。
// 浏览器里异步加载；加载前和 node 单测里没有魔术师（帽、牌、灯照常演），不退回方块人。
import { AnimationMixer, Quaternion, Vector3, type BufferGeometry, type Object3D } from 'three'
import { bakeGlolFigure, glolFacing } from '../../life/glol-bake.ts'

type P3 = readonly [number, number, number]

/** 烘好的魔术师（脚底为原点、面朝 +z 的局部系）。 */
export interface Figure {
  readonly geometry: BufferGeometry
  readonly tris: number
  /** 头顶正中（礼帽落在这里）。 */
  readonly crown: P3
  /** 握杖手心、杖尖。 */
  readonly grip: P3
  readonly tip: P3
}

/** 烘焙目标面数：台上近看，比园区近景路人（1,100 / 无）高一档，仍在本单 +3k / +1.5k 以内。 */
export const figureTris = { desktop: 1600, mobile: 800 } as const
/** 礼帽 + 魔杖的面数（hall.ts 里按此建）。 */
export const propTris = 104

// 黑底金边朱红里的立领外套 + 黑长裤 + 深色鞋：主城现成配色，换色凑出燕尾服的黑金红。
const outfit = { top: 'top_guochao_pankou', bottom: 'bottom_guochao_drape', shoes: 'shoes_guochao_sneaker', hat: 'hat_none', bag: 'bag_none' }
const look = { v: 1, body: 'm', skin: 1, face: 2, brows: 1, eyes: 1, hair: 'm_buzz', hairColor: 0, look: 'office', createdAt: 1 } as const

/**
 * 举杖姿势（Figure 局部系方向，−x = 远离帽子一侧，+z = 面朝台上助手）：大臂向外前斜上、肘略弯，
 * 小臂竖起前倾，手到眉高；手腕顺直，魔杖斜指帽上方的悬球（stage.ts orb 在魔术师右前上方）。
 * 手比头低一截、偏向助手：台上第一视角选牌时举杖手仍在画里（stage.test 取景）。
 */
export const wave = {
  upper: new Vector3(-0.35, 0.5, 0.8),
  fore: new Vector3(0.2, 0.85, 0.45),
  wand: new Vector3(0.5, 0.65, 0.55),
}

/** 骨骼 bone 转到使「bone → child」朝世界方向 dir（只改这一节，子节点跟着走）。 */
function aim(root: Object3D, bone: string, child: string, dir: Vector3) {
  const b = root.getObjectByName(bone), c = root.getObjectByName(child)
  if (!b?.parent || !c) return false
  const from = c.getWorldPosition(new Vector3()).sub(b.getWorldPosition(new Vector3())).normalize()
  const turn = new Quaternion().setFromUnitVectors(from, dir.clone().normalize())
  const world = turn.multiply(b.getWorldQuaternion(new Quaternion()))
  b.quaternion.copy(b.parent.getWorldQuaternion(new Quaternion()).invert().multiply(world))
  root.updateMatrixWorld(true)
  return true
}

const at = (root: Object3D, name: string) => root.getObjectByName(name)?.getWorldPosition(new Vector3()) ?? null

/**
 * 执杖手型（指挥棒式）：食指顺杖伸直、轻压在杖上，中指卷进掌心，拇指顺杖贴在另一侧。
 * 举杖的是身体右侧（−x）那只手：掌心 = lat × fw（lat = 中指根 → 食指根，拇指一侧）。
 * 返回掌心方向（杖顺着掌心一侧走）；没有手指骨返回 null，手型保持待机。
 */
function pointerGrip(root: Object3D, s: string, fw: Vector3): Vector3 | null {
  const m1 = at(root, `middle_01_${s}`), i1 = at(root, `index_01_${s}`)
  if (!m1 || !i1) return null
  const f = fw.clone().normalize()
  const lat = i1.sub(m1)
  lat.addScaledVector(f, -lat.dot(f)).normalize()
  const palm = new Vector3().crossVectors(lat, f)
  const curl = (deg: number) => f.clone().multiplyScalar(Math.cos((deg * Math.PI) / 180)).addScaledVector(palm, Math.sin((deg * Math.PI) / 180))
  const finger = (n: string, degs: readonly number[]) => {
    const c = ['01', '02', '03', '04_leaf'].map(k => `${n}_${k}_${s}`)
    degs.forEach((d, k) => aim(root, c[k], c[k + 1], curl(d)))
  }
  finger('index', [8, 14, 20])
  finger('middle', [80, 165, 235])
  const thumb = f.clone().addScaledVector(palm, 0.25).addScaledVector(lat, -0.3).normalize()
  aim(root, `thumb_02_${s}`, `thumb_03_${s}`, thumb)
  aim(root, `thumb_03_${s}`, `thumb_04_leaf_${s}`, thumb)
  return palm
}

/**
 * 头顶：头骨正上方 r 以内顶点里最高的一圈（顶下 cap 米内）的平面中心 + 最高点。
 * 整身最高点是举起的手，不能拿来戴帽。
 */
export function crownOf(geometry: BufferGeometry, head: { x: number; y: number; z: number }, r = 0.12, cap = 0.05): P3 {
  const p = geometry.getAttribute('position')
  const near = (i: number) => Math.hypot(p.getX(i) - head.x, p.getZ(i) - head.z) < r && p.getY(i) > head.y
  let top = head.y
  for (let i = 0; i < p.count; i++) if (near(i)) top = Math.max(top, p.getY(i))
  let sx = 0, sz = 0, n = 0
  for (let i = 0; i < p.count; i++) {
    if (near(i) && p.getY(i) > top - cap) {
      sx += p.getX(i)
      sz += p.getZ(i)
      n++
    }
  }
  return n ? [sx / n, top, sz / n] : [head.x, top, head.z]
}

/** 浏览器里异步建好魔术师；node / 加载失败返回 null（不显示，不兜底方块人）。 */
export async function loadMagician(tier: 'desktop' | 'mobile'): Promise<Figure | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null
  try {
    const [character, avatar] = await Promise.all([import('../../../../walk/character.ts'), import('../../../../look/avatar.ts')])
    const model = await character.previewCharacter(look as unknown as Parameters<typeof character.previewCharacter>[0], outfit)
    const root = model.scene
    const mixer = new AnimationMixer(root)
    const idle = model.animations.find(c => c.name === avatar.avatar.clips.idle)
    if (idle) mixer.clipAction(idle).play()
    mixer.update(0)
    root.updateMatrixWorld(true)
    if (glolFacing(root) < 0) {
      root.rotation.y = Math.PI
      root.updateMatrixWorld(true)
    }
    // 远离帽子一侧（局部 −x）的手臂扬起：大臂向外斜上、肘略弯，小臂竖起，手腕顺直，指挥棒式握杖，杖尖斜指帽上方的悬球；
    // 靠帽一侧垂手，不挡牌扇。
    const side = (at(root, 'upperarm_l')?.x ?? 0) < (at(root, 'upperarm_r')?.x ?? 0) ? 'l' : 'r'
    aim(root, `upperarm_${side}`, `lowerarm_${side}`, wave.upper)
    aim(root, `lowerarm_${side}`, `hand_${side}`, wave.fore)
    aim(root, `hand_${side}`, `middle_01_${side}`, wave.wand)
    const palm = pointerGrip(root, side, wave.wand)
    const hand = at(root, `hand_${side}`), head = at(root, 'head')
    const baked = bakeGlolFigure(root, figureTris[tier])
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
    ;(root.userData.starterDetails as { dispose?: () => void } | undefined)?.dispose?.()
    character.disposeCharacterParts(root)
    if (!hand || !head) {
      baked.geometry.dispose()
      return null
    }
    const dir = wave.wand.clone().normalize()
    const grip = hand.clone().addScaledVector(dir, 0.06)
    if (palm) grip.addScaledVector(palm, 0.02)
    const tip = grip.clone().addScaledVector(dir, 0.36)
    return { geometry: baked.geometry, tris: baked.tris, crown: crownOf(baked.geometry, head), grip: [grip.x, grip.y, grip.z], tip: [tip.x, tip.y, tip.z] }
  } catch (err) {
    console.warn('west.castle magician load failed', err)
    return null
  }
}
