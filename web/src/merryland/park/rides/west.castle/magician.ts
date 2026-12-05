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
    // 远离帽子一侧（局部 −x）的手臂高举，杖朝上微向帽子；靠帽一侧垂手，不挡牌扇。
    const side = (at(root, 'upperarm_l')?.x ?? 0) < (at(root, 'upperarm_r')?.x ?? 0) ? 'l' : 'r'
    aim(root, `upperarm_${side}`, `lowerarm_${side}`, new Vector3(-0.12, 0.98, 0.1))
    aim(root, `lowerarm_${side}`, `hand_${side}`, new Vector3(0.08, 0.98, 0.16))
    const elbow = at(root, `lowerarm_${side}`), hand = at(root, `hand_${side}`), head = at(root, 'head')
    const baked = bakeGlolFigure(root, figureTris[tier])
    mixer.stopAllAction()
    mixer.uncacheRoot(root)
    ;(root.userData.starterDetails as { dispose?: () => void } | undefined)?.dispose?.()
    character.disposeCharacterParts(root)
    if (!elbow || !hand || !head) {
      baked.geometry.dispose()
      return null
    }
    const dir = hand.clone().sub(elbow).normalize()
    const grip = hand.clone().addScaledVector(dir, 0.05)
    const tip = grip.clone().addScaledVector(dir, 0.36)
    return { geometry: baked.geometry, tris: baked.tris, crown: [head.x, baked.top, head.z], grip: [grip.x, grip.y, grip.z], tip: [tip.x, tip.y, tip.z] }
  } catch (err) {
    console.warn('west.castle magician load failed', err)
    return null
  }
}
