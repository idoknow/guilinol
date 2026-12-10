/**
 * 把角色配饰挂到捏人骨骼上，并让它们在动画里站得住。
 * 每帧顺序：pre() 撤掉上一帧叠上去的胳膊姿势 → 混合器出动画 → update() 叠「端着 / 举起」姿势 → 手里、腰上的东西扶正带摆。
 * 头上、背上、肩上的东西跟骨头走；手提的东西扶成竖直，按手的加速度晃一点、自己回正，跳格时不乱飘。
 */
import * as THREE from 'three'
import type {AvatarRig} from '../../walk/avatar-rig'
import type {RoleId} from '../roles'
import type {Bit, GearModels, Mount, PartSpec} from './gear-models'

export interface Worn {
  role: RoleId
  bits: Partial<Record<Bit, THREE.Object3D>>
  /** 0 平时 … 1 举到胸前给人看（拍胸像、放绝技时补间） */
  raise: number
  /** 小臂额外上下甩（弧度）：摇签筒、晃马灯 */
  shake: number
  /** 手提、腰挂的东西被拨一下（弧度/秒）：钥匙叮当、马灯一晃 */
  nudge(bit: Bit, wx: number, wz?: number): void
  /** 混合器 update 之前调：撤掉上一帧叠的胳膊姿势 */
  pre(): void
  /** 混合器 update 之后调 */
  update(dt: number): void
  remove(): void
}

const AX = new THREE.Vector3(1, 0, 0),
  AZ = new THREE.Vector3(0, 0, 1)
const _F = new THREE.Quaternion(),
  _Fi = new THREE.Quaternion(),
  _P = new THREE.Quaternion(),
  _q = new THREE.Quaternion(),
  _r = new THREE.Quaternion(),
  _s = new THREE.Quaternion(),
  _w = new THREE.Quaternion()
const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3()
const ID = new THREE.Quaternion()

/** 绕骨头自己的关节转一个世界系的旋转 */
function turn(bone: THREE.Object3D, rw: THREE.Quaternion): void {
  const p = bone.parent
  if (!p) return
  p.getWorldQuaternion(_P)
  _q.copy(_P).invert().multiply(rw).multiply(_P)
  bone.quaternion.premultiply(_q)
}
/** 角色坐标系里绕 axis 转 ang，换成世界系 */
function charTurn(axis: THREE.Vector3, ang: number): THREE.Quaternion {
  return _w.setFromAxisAngle(axis, ang).premultiply(_F).multiply(_Fi)
}
/** 让一节骨头（bone → child）指向世界方向 dir，k 是跟到几成 */
function aim(bone: THREE.Object3D, child: THREE.Object3D, dir: THREE.Vector3, k: number): void {
  bone.getWorldPosition(_a)
  child.getWorldPosition(_b)
  _c.subVectors(_b, _a)
  if (_c.lengthSq() < 1e-8) return
  _r.setFromUnitVectors(_c.normalize(), dir)
  _s.slerpQuaternions(ID, _r, k)
  turn(bone, _s)
}

interface Pivot {
  bit?: Bit
  node: THREE.Group
  item: THREE.Object3D
  kind: 'hang' | 'hold'
  hangPos: THREE.Vector3
  hangQ: THREE.Quaternion
  showPos: THREE.Vector3
  showQ: THREE.Quaternion
  last: THREE.Vector3 | null
  vel: THREE.Vector3
  ax: number
  az: number
  wx: number
  wz: number
}

const quatOf = (r?: THREE.Vector3Tuple) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...(r ?? [0, 0, 0])))

export function createGear(models: GearModels) {
  /** 给一个人挂上一套；figure 是捏人管线出的那个 scene（面朝 -Z 的本地系） */
  function wear(figure: THREE.Object3D, rig: AvatarRig, role: RoleId): Worn {
    const spec = models.spec(role)
    const head = rig.attachments.head
    // 女款比男款矮一截：按头骨高度等比缩
    figure.updateMatrixWorld(true)
    const headY = head ? figure.worldToLocal(head.getWorldPosition(new THREE.Vector3())).y : 1.52
    const s = headY > 0.5 ? headY / 1.52 : 1
    const anchorOf = (m: Mount): THREE.Object3D | undefined => (m === 'head' ? head : rig.attachmentAt?.(m))

    const bits: Worn['bits'] = {}
    const nodes: THREE.Object3D[] = []
    const pivots: Pivot[] = []
    for (const p of spec.parts) {
      const anchor = anchorOf(p.mount)
      if (!anchor) continue
      const item = p.make()
      item.scale.setScalar(s)
      if (p.bit) bits[p.bit] = item
      if (p.pivot) pivots.push(pivotOf(anchor, item, p, s))
      else {
        item.position.set(p.pos[0] * s, p.pos[1] * s, p.pos[2] * s)
        if (p.rot) item.rotation.set(...p.rot)
        anchor.add(item)
        nodes.push(item)
      }
    }
    for (const v of pivots) nodes.push(v.node)
    if (bits.bird) bits.birdHead = bits.bird.getObjectByName('bird-head')

    // 头上戴了东西：主城衣服里的帽子先收起来，头发露出来；摘了再还原
    const restore: [THREE.Object3D, boolean][] = []
    if (spec.headwear && head)
      for (const c of head.children) {
        if (c.name.startsWith('outfit_hat')) {
          restore.push([c, c.visible])
          c.visible = false
        } else if (c.name === 'creator-hair') {
          restore.push([c, c.visible])
          c.visible = true
        }
      }

    // 拿东西的胳膊
    const hold = spec.hold
    const side = hold?.side ?? 'r'
    const other = side === 'l' ? 'r' : 'l'
    const bone = (n: string) => figure.getObjectByName(n)
    const upper = bone(`upperarm_${side}`),
      lower = bone(`lowerarm_${side}`),
      hand = bone(`hand_${side}`),
      otherUpper = bone(`upperarm_${other}`)
    const saved = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
    let dirty = false
    const dirUp = new THREE.Vector3(),
      dirFore = new THREE.Vector3()
    const mirror = side === 'l' ? -1 : 1

    // 鸬鹚：隔一会儿转转头
    let birdT = 0,
      birdYaw = 0,
      birdWant = 0,
      birdNext = 1.5
    let clock = 0
    const lampGlow = bits.lamp?.getObjectByName('gear-glow') as THREE.Sprite | undefined
    const lanternGlow = bits.lantern?.getObjectByName('gear-glow') as THREE.Sprite | undefined

    const worn: Worn = {
      role,
      bits,
      raise: 0,
      shake: 0,
      nudge(bit, wx, wz = 0) {
        for (const p of pivots)
          if (p.bit === bit) {
            p.wx += wx
            p.wz += wz
          }
      },
      pre() {
        if (!dirty || !upper || !lower || !otherUpper) return
        upper.quaternion.copy(saved[0])
        lower.quaternion.copy(saved[1])
        otherUpper.quaternion.copy(saved[2])
        dirty = false
      },
      update(dt) {
        clock += dt
        figure.getWorldQuaternion(_F)
        _Fi.copy(_F).invert()
        if (hold && upper && lower && hand && otherUpper) {
          saved[0].copy(upper.quaternion)
          saved[1].copy(lower.quaternion)
          saved[2].copy(otherUpper.quaternion)
          dirty = true
          const k = worn.raise
          if (hold.bend) turn(lower, charTurn(AX, hold.bend * (1 - k * 0.5)))
          if (hold.spread) turn(otherUpper, charTurn(AZ, -mirror * hold.spread))
          if (k > 0.001) {
            dirUp
              .set(hold.up[0] * mirror, hold.up[1], hold.up[2])
              .normalize()
              .applyQuaternion(_F)
            dirFore
              .set(hold.fore[0] * mirror, hold.fore[1], hold.fore[2])
              .normalize()
              .applyQuaternion(_F)
            aim(upper, lower, dirUp, k)
            aim(lower, hand, dirFore, k)
          }
          if (worn.shake) turn(lower, charTurn(AX, worn.shake))
        }
        for (const p of pivots) steady(p, dt, worn.raise)
        // 鸟头
        const bh = bits.birdHead
        if (bh) {
          birdT += dt
          if (birdT > birdNext) {
            birdT = 0
            birdNext = 1.4 + Math.random() * 2.6 // rng:visual
            birdWant = (Math.random() * 2 - 1) * 0.9 // rng:visual
          }
          birdYaw += (birdWant - birdYaw) * Math.min(1, dt * 7)
          // 拍胸像时侧脸朝镜头，钩嘴看得清
          if (worn.raise > 0.99) bh.rotation.set(0, 0.35, 0)
          else bh.rotation.set(Math.sin(clock * 1.7) * 0.06, birdYaw, Math.sin(clock * 0.9) * 0.05)
        }
        if (lampGlow) lampGlow.material.opacity = 0.7 + Math.sin(clock * 2.3) * 0.06
        if (lanternGlow) lanternGlow.material.opacity = 0.62 + Math.sin(clock * 9) * 0.04 + Math.sin(clock * 3.1) * 0.05
      },
      remove() {
        worn.pre()
        for (const n of nodes) n.removeFromParent()
        for (const [o, v] of restore) o.visible = v
      },
    }
    return worn
  }

  function pivotOf(anchor: THREE.Object3D, item: THREE.Object3D, p: PartSpec, s: number): Pivot {
    const node = new THREE.Group()
    node.name = 'gear-pivot'
    // 左手挂点在手腕，握点再往指尖走一截；右手挂点本来就在掌心
    if (p.mount === 'hand_l') node.position.set(-0.075, 0, 0)
    anchor.add(node)
    node.add(item)
    const hangPos = new THREE.Vector3(...p.pos).multiplyScalar(s)
    const hangQ = quatOf(p.rot)
    const showPos = p.show ? new THREE.Vector3(...p.show.pos).multiplyScalar(s) : hangPos.clone()
    const showQ = p.show ? quatOf(p.show.rot) : hangQ.clone()
    item.position.copy(hangPos)
    item.quaternion.copy(hangQ)
    return {
      bit: p.bit,
      node,
      item,
      kind: p.pivot ?? 'hang',
      hangPos,
      hangQ,
      showPos,
      showQ,
      last: null,
      vel: new THREE.Vector3(),
      ax: 0,
      az: 0,
      wx: 0,
      wz: 0,
    }
  }

  const _acc = new THREE.Vector3(),
    _v = new THREE.Vector3(),
    _x = new THREE.Quaternion()
  /** 扶正：世界系里竖直，按握点的加速度摆一下再回正 */
  function steady(p: Pivot, dt: number, raise: number): void {
    p.node.getWorldPosition(_a)
    if (dt > 0 && p.last) {
      _v.subVectors(_a, p.last).divideScalar(dt)
      _acc.subVectors(_v, p.vel).divideScalar(dt)
      p.vel.copy(_v)
      // 瞬移、落地那一下不算
      if (_acc.lengthSq() > 900) _acc.setLength(30)
      _acc.applyQuaternion(_Fi)
      const hang = p.kind === 'hang'
      const k = hang ? 42 : 140,
        c = hang ? 5.5 : 16,
        g = hang ? 0.09 : 0.03
      const calm = raise > 0.5 ? 3 : 1
      p.wx += (-k * p.ax - c * calm * p.wx + _acc.z * g) * dt
      p.wz += (-k * p.az - c * calm * p.wz - _acc.x * g) * dt
      p.ax = THREE.MathUtils.clamp(p.ax + p.wx * dt, -0.7, 0.7)
      p.az = THREE.MathUtils.clamp(p.az + p.wz * dt, -0.7, 0.7)
    } else if (!p.last) p.vel.set(0, 0, 0)
    p.last = (p.last ?? new THREE.Vector3()).copy(_a)
    // 世界目标朝向 = 角色朝向 × 摆角；换成挂点下的本地旋转
    _x.setFromEuler(new THREE.Euler(p.ax, 0, p.az))
    _r.copy(_F).multiply(_x)
    const parent = p.node.parent
    if (parent) parent.getWorldQuaternion(_P)
    else _P.identity()
    p.node.quaternion.copy(_P.invert()).multiply(_r)
    p.item.position.lerpVectors(p.hangPos, p.showPos, raise)
    p.item.quaternion.slerpQuaternions(p.hangQ, p.showQ, raise)
  }

  return {wear}
}

export type Gear = ReturnType<typeof createGear>
