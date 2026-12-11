/**
 * 店里的客人：用主城路人同一套人物（randomPasserby → previewCharacter），先建几个模板再克隆。
 * 走路用 walk/idle 片段；坐下后停片段、直接摆关节（坐姿、端碗、点头、扭头）。
 * 只管人怎么动；谁坐哪、喝几口、给多少钱由玩法层定。
 */
import * as THREE from 'three'
import {clone as cloneSkinned} from 'three/addons/utils/SkeletonUtils.js'
import {avatar as figureSpec} from '../../look/avatar'
import {blendPasserbyWeights, syncPasserbyActions} from '../../traffic/crowd-anim'
import type {Age} from '../../traffic/crowd'
import type {AvatarRig} from '../../walk/avatar-rig'
import {hashRng} from './kit'
import {BENCH_H, GUEST_SPEED, type Seat} from './layout'

interface Template {
  scene: THREE.Group
  clips: THREE.AnimationClip[]
  height: number
  girth: number
}

const WALK_STRIDE = 1.65
const WALK_SPEED = GUEST_SPEED
/** 坐下后骨盆离地 */
const SEAT_PELVIS = BENCH_H + 0.075

export class Guest {
  readonly root = new THREE.Group()
  private readonly holder = new THREE.Group()
  private readonly mixer: THREE.AnimationMixer
  private readonly walk?: THREE.AnimationAction
  private readonly idle?: THREE.AnimationAction
  private readonly rig: AvatarRig
  private readonly pelvisY: number
  readonly hand: THREE.Object3D
  readonly head: THREE.Object3D
  private walkW = 0
  private path: [number, number][] = []
  private onArrive: (() => void) | null = null
  private seated = false
  private sitK = 0
  private faceYaw = 0
  /** 喝（0–1 端到嘴边）、点头（0–1 一下）、看灶台（0–1） */
  drinkK = 0
  nodK = 0
  lookK = 0
  private phase: number
  private disposed = false

  constructor(t: Template, mods: {ensureAvatarRig(root: THREE.Group): AvatarRig}, phase: number) {
    const body = cloneSkinned(t.scene) as THREE.Group
    this.rig = mods.ensureAvatarRig(body)
    this.holder.rotation.y = Math.PI
    this.holder.scale.set(t.girth * t.height, t.height, t.girth * t.height)
    this.holder.add(body)
    this.root.add(this.holder)
    this.mixer = new THREE.AnimationMixer(body)
    const clip = (name: string) => t.clips.find(c => c.name === name)
    const w = clip(figureSpec.clips.walk),
      i = clip(figureSpec.clips.idle)
    this.walk = w ? this.mixer.clipAction(w).setLoop(THREE.LoopRepeat, Infinity) : undefined
    this.idle = i ? this.mixer.clipAction(i).setLoop(THREE.LoopRepeat, Infinity) : undefined
    this.phase = phase
    if (this.walk) this.walk.time = phase * this.walk.getClip().duration
    if (this.idle) this.idle.time = phase * this.idle.getClip().duration
    syncPasserbyActions(this.walk, this.idle, 0)
    this.mixer.update(0)
    this.root.updateMatrixWorld(true)
    const pelvis = body.getObjectByName('pelvis')
    this.pelvisY = pelvis ? pelvis.getWorldPosition(new THREE.Vector3()).y : 0.95 * t.height
    this.hand = this.rig.attachmentAt?.('hand_r') ?? body.getObjectByName('hand_r') ?? body
    this.head = this.rig.attachments.head ?? body.getObjectByName('head') ?? body
    body.traverse(n => {
      const m = n as THREE.Mesh
      if (m.isMesh) {
        m.castShadow = true
        m.receiveShadow = false
      }
    })
  }

  get walking(): boolean {
    return this.path.length > 0
  }

  place(x: number, z: number, yaw: number): void {
    this.root.position.set(x, 0, z)
    this.faceYaw = yaw
    this.root.rotation.y = yaw
  }

  walkTo(points: [number, number][], onArrive?: () => void): void {
    if (this.seated) this.standUp()
    this.path = points.slice()
    this.onArrive = onArrive ?? null
  }

  sit(seat: Seat): void {
    this.path = []
    this.root.position.set(seat.x, 0, seat.z)
    this.faceYaw = seat.yaw
    this.seated = true
  }

  standUp(): void {
    if (!this.seated) return
    this.seated = false
    this.drinkK = this.nodK = this.lookK = 0
    this.rig.clearPose()
  }

  /** 头顶（气泡锚点） */
  headWorld(out: THREE.Vector3): THREE.Vector3 {
    this.head.getWorldPosition(out)
    out.y += 0.32
    return out
  }

  update(dt: number, t: number): void {
    if (this.disposed) return
    // 走
    let speed = 0
    if (this.path.length) {
      const [tx, tz] = this.path[0]
      const dx = tx - this.root.position.x,
        dz = tz - this.root.position.z
      const d = Math.hypot(dx, dz)
      const step = WALK_SPEED * dt
      if (d <= step) {
        this.root.position.x = tx
        this.root.position.z = tz
        this.path.shift()
        if (!this.path.length) {
          const cb = this.onArrive
          this.onArrive = null
          cb?.()
          if (this.disposed) return
        }
      } else {
        this.root.position.x += (dx / d) * step
        this.root.position.z += (dz / d) * step
        this.faceYaw = Math.atan2(dx, dz)
      }
      speed = WALK_SPEED
    }
    // 转身：最短角插值
    let dy = this.faceYaw - this.root.rotation.y
    dy = Math.atan2(Math.sin(dy), Math.cos(dy))
    this.root.rotation.y += dy * Math.min(1, dt * 8)

    this.sitK += ((this.seated ? 1 : 0) - this.sitK) * Math.min(1, dt * 7)
    if (this.seated && this.sitK > 0.5) {
      this.posePose(t)
    } else {
      this.walkW = blendPasserbyWeights(this.walkW, speed > 0.15, dt)
      this.walk?.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / WALK_STRIDE, 0.45, 1.25))
      syncPasserbyActions(this.walk, this.idle, this.walkW)
      this.mixer.update(dt)
    }
    this.holder.position.y = this.sitK * (SEAT_PELVIS - this.pelvisY)
  }

  private posePose(t: number): void {
    const j = this.rig.joints
    const breath = Math.sin(t * 1.7 + this.phase * 6) * 0.02
    const d = this.drinkK
    const nod = Math.sin(this.nodK * Math.PI) * 0.32
    this.rig.batch?.(true)
    j.Hips?.rotation.set(0, 0, 0)
    j.Torso?.rotation.set(-0.06 + breath + d * 0.05 + nod * 0.25, 0, 0)
    j.Head?.rotation.set(0.05 - d * 0.28 + nod, this.lookK * 0.35 * Math.sin(this.phase * 9), 0)
    j.ThighL?.rotation.set(Math.PI * 0.47, 0, 0.05)
    j.ThighR?.rotation.set(Math.PI * 0.47, 0, -0.05)
    j.ShinL?.rotation.set(-Math.PI * 0.47, 0, 0)
    j.ShinR?.rotation.set(-Math.PI * 0.47, 0, 0)
    j.ArmL?.rotation.set(0.5 + d * 0.5, 0, 0.06 + d * 0.15)
    j.ForearmL?.rotation.set(0.85 + d * 0.75, 0, 0)
    j.ArmR?.rotation.set(0.5 + d * 0.65, 0, -0.06 - d * 0.15)
    j.ForearmR?.rotation.set(0.85 + d * 0.8, 0, 0)
    this.rig.batch?.(false)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.mixer.getRoot())
    this.root.traverse(n => {
      const s = n as THREE.SkinnedMesh
      if (s.isSkinnedMesh && s.skeleton) s.skeleton.dispose()
    })
    this.root.removeFromParent()
  }
}

const READY_AT = 4
const PLAN: Age[] = ['elder', 'middle', 'young', 'elder', 'student', 'middle', 'young', 'elder']

export interface GuestPool {
  /** 模板建好了没 */
  readonly ready: boolean
  make(n: number): Guest | null
  dispose(): void
}

/** 进店后在后台慢慢建模板（每个一帧左右），建好一个就能用一个 */
export function createGuestPool(onReady?: () => void): GuestPool {
  const templates: Template[] = []
  let disposed = false
  let loaded = false
  let mods: {ensureAvatarRig(root: THREE.Group): AvatarRig} | null = null
  const rng = hashRng(1211)
  void (async () => {
    try {
      const [character, rigMod, crowd] = await Promise.all([
        import('../../walk/character'),
        import('../../walk/avatar-rig'),
        import('../../traffic/crowd'),
      ])
      mods = {ensureAvatarRig: r => rigMod.ensureAvatarRig(r)}
      for (const age of PLAN) {
        if (disposed) return
        const look = crowd.randomPasserby(rng, age)
        const model = await character.previewCharacter({...look, npc: true})
        if (disposed) return
        const tint = look.hairTint
        if (tint)
          model.scene.getObjectByName('creator-hair')?.traverse(n => {
            const m = n as THREE.Mesh
            if (m.isMesh) for (const mat of [m.material].flat()) (mat as THREE.MeshStandardMaterial).color?.set(tint)
          })
        model.scene.userData = {}
        templates.push({scene: model.scene, clips: model.animations, height: look.height, girth: look.girth})
        if (templates.length === READY_AT) onReady?.()
        await new Promise(r => setTimeout(r, 30))
      }
      loaded = true
    } catch (error) {
      console.warn('[youcha] guest figures failed', error)
    }
  })()
  return {
    get ready() {
      // 攒够几个模板再上人，免得头一桌全是同一张脸
      return !!mods && (templates.length >= READY_AT || (loaded && templates.length > 0))
    },
    make(n) {
      if (!mods || !(templates.length >= READY_AT || (loaded && templates.length > 0))) return null
      return new Guest(templates[n % templates.length], mods, (n * 0.37) % 1)
    },
    dispose() {
      disposed = true
      // 模板的几何、材质是 previewCharacter 克隆出来的，克隆体与之共享；这里去重统一释放。贴图是主城共享的，不动。
      const geos = new Set<THREE.BufferGeometry>()
      const mats = new Set<THREE.Material>()
      for (const t of templates)
        t.scene.traverse(n => {
          const m = n as THREE.SkinnedMesh
          if (!m.isMesh) return
          if (m.geometry) geos.add(m.geometry)
          for (const mat of [m.material].flat()) if (mat) mats.add(mat)
          if (m.isSkinnedMesh) m.skeleton?.dispose()
        })
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
      templates.length = 0
    },
  }
}
