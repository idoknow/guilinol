/**
 * 洞里的人：玩家在主城捏的角色，右手提一盏小油灯。人物是卡通着色，不吃洞里的灯，
 * 每帧按身边最亮那盏灯给它调主光方向和颜色（walk/character-light.ts），退出时还原。
 */
import * as THREE from 'three'
import {type Avatar, defaultAvatar, starterOutfit} from '../../../lib/avatar'
import {getActiveSaveSnapshot} from '../game/save'
import {ensureAvatarRig} from '../walk/avatar-rig'
import {characterModel, currentAvatar, disposeCharacterParts, styleCharacter} from '../walk/character'
import {resetCharacterLight, setCharacterLight} from '../walk/character-light'

export type Hero = Awaited<ReturnType<typeof createHero>>

function lantern(): {group: THREE.Group; flame: THREE.Mesh; dispose(): void} {
  const group = new THREE.Group()
  const frameM = new THREE.MeshBasicMaterial({color: 0x17120e})
  const glassM = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.5, 0.82, 0.36),
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  })
  const flameM = new THREE.MeshBasicMaterial({color: new THREE.Color(6, 3.1, 1.1)})
  for (const m of [frameM, glassM, flameM]) m.onBeforeCompile = () => {}
  const geos: THREE.BufferGeometry[] = []
  const g = <G extends THREE.BufferGeometry>(x: G): G => {
    geos.push(x)
    return x
  }
  // 提环
  const ring = new THREE.Mesh(g(new THREE.TorusGeometry(0.035, 0.006, 6, 14, Math.PI)), frameM)
  ring.position.y = 0.012
  group.add(ring)
  const cap = new THREE.Mesh(g(new THREE.CylinderGeometry(0.018, 0.05, 0.03, 10)), frameM)
  cap.position.y = -0.012
  group.add(cap)
  const glass = new THREE.Mesh(g(new THREE.CylinderGeometry(0.042, 0.048, 0.1, 12, 1, true)), glassM)
  glass.position.y = -0.077
  group.add(glass)
  const base = new THREE.Mesh(g(new THREE.CylinderGeometry(0.055, 0.05, 0.03, 12)), frameM)
  base.position.y = -0.14
  group.add(base)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    const bar = new THREE.Mesh(g(new THREE.CylinderGeometry(0.004, 0.004, 0.11, 4)), frameM)
    bar.position.set(Math.cos(a) * 0.047, -0.077, Math.sin(a) * 0.047)
    group.add(bar)
  }
  const flame = new THREE.Mesh(g(new THREE.SphereGeometry(0.016, 8, 6)), flameM)
  flame.scale.set(1, 1.7, 1)
  flame.position.y = -0.085
  group.add(flame)
  return {
    group,
    flame,
    dispose() {
      for (const x of geos) x.dispose()
      frameM.dispose()
      glassM.dispose()
      flameM.dispose()
    },
  }
}

export async function createHero() {
  const root = new THREE.Group()
  const body = new THREE.Group()
  root.add(body)
  const lamp = lantern()
  let figure: THREE.Group | null = null
  let mixer: THREE.AnimationMixer | null = null
  let idle: THREE.AnimationAction | null = null
  let walk: THREE.AnimationAction | null = null
  let walking = false

  let avatar: Avatar
  try {
    avatar = currentAvatar() ?? defaultAvatar(0)
  } catch {
    avatar = defaultAvatar(0)
  }
  let outfit = starterOutfit(avatar.look)
  try {
    outfit = {...outfit, ...getActiveSaveSnapshot().wardrobe.equipped}
  } catch {
    /* 存档没读到就穿默认那套 */
  }
  try {
    const model = await characterModel(avatar)
    const scene = model.scene as THREE.Group
    const rig = ensureAvatarRig(scene)
    styleCharacter(scene, rig, avatar).applyEquipped(outfit)
    scene.traverse(o => {
      if ((o as THREE.Mesh).isMesh) o.frustumCulled = false
    })
    scene.position.y = rig.soleOffset
    // 捏人管线面朝 -Z；洞里约定面朝 +Z（yaw = 0 朝里走）
    scene.rotation.y = Math.PI
    body.add(scene)
    figure = scene
    const hand = rig.attachmentAt?.('hand_r') ?? scene.getObjectByName('hand_r')
    if (hand) {
      // 挂点在骨骼空间里，按世界尺寸摆：先抵消骨骼链的缩放
      hand.add(lamp.group)
      hand.updateWorldMatrix(true, false)
      const s = new THREE.Vector3()
      hand.getWorldScale(s)
      lamp.group.scale.setScalar(1 / Math.max(1e-3, s.y))
      lamp.group.position.set(0, -0.04 / Math.max(1e-3, s.y), 0)
    } else {
      lamp.group.position.set(0.28, 0.82, 0.12)
      body.add(lamp.group)
    }
    mixer = new THREE.AnimationMixer(scene)
    const clip = (n: string) => model.animations.find(c => c.name === n)
    const ci = clip('idle'),
      cw = clip('walk')
    idle = ci ? mixer.clipAction(ci) : null
    walk = cw ? mixer.clipAction(cw) : null
    idle?.play()
  } catch (error) {
    console.warn('[rongdong] avatar failed', error)
    lamp.group.position.set(0.28, 0.82, 0.12)
    body.add(lamp.group)
  }

  const lampWorld = new THREE.Vector3()
  const keyFrom: THREE.Vector3Tuple = [0, 1, 0]
  const rimFrom: THREE.Vector3Tuple = [0, 0.5, -1]
  const litC = new THREE.Color()
  const shadeC = new THREE.Color()
  const rimC = new THREE.Color()

  return {
    root,
    body,
    get loaded() {
      return !!figure
    },
    /** 灯焰的世界坐标（提灯光源） */
    lampPosition(): THREE.Vector3 {
      lamp.flame.getWorldPosition(lampWorld)
      if (!Number.isFinite(lampWorld.y)) lampWorld.copy(root.position).add(new THREE.Vector3(0, 1, 0))
      return lampWorld
    },
    /** speed：水平速度（米/秒） */
    update(dt: number, speed: number, time: number): void {
      const want = speed > 0.25
      if (want !== walking && idle && walk) {
        walking = want
        if (want) {
          walk.enabled = true
          if (!walk.isRunning()) walk.reset().play()
          walk.setEffectiveWeight(1)
          idle.crossFadeTo(walk, 0.2, false)
        } else {
          idle.enabled = true
          idle.setEffectiveWeight(1)
          idle.play()
          walk.crossFadeTo(idle, 0.25, false)
        }
      }
      if (walk) walk.timeScale = Math.max(0.6, speed / 1.55)
      mixer?.update(dt)
      const f = 0.85 + Math.sin(time * 13) * 0.1 + Math.sin(time * 29) * 0.05
      lamp.flame.scale.set(f, 1.7 * f, f)
    },
    /** 按环境光给卡通人物调色。probe：身边最亮那盏灯（方向、颜色、总亮度） */
    light(probe: {dir: THREE.Vector3; color: THREE.Color; level: number}, lampK: number): void {
      const env = Math.min(1, probe.level * 0.22)
      // 环境暗时主光来自手里的灯（右下前方），亮处跟着最亮那盏灯
      const d = probe.dir
      const w = env
      const kx = d.x * w + 0.35 * (1 - w),
        ky = d.y * w + 0.25 * (1 - w),
        kz = d.z * w + 0.3 * (1 - w)
      keyFrom[0] = kx
      keyFrom[1] = Math.max(0.05, ky)
      keyFrom[2] = kz
      litC.setRGB(1, 0.72, 0.46).lerp(probe.color, w)
      shadeC.copy(litC).lerp(new THREE.Color(0.35, 0.4, 0.6), 0.6)
      rimC.copy(probe.color).lerp(new THREE.Color(0.7, 0.8, 1), 0.4)
      rimFrom[0] = -kx
      rimFrom[1] = 0.6
      rimFrom[2] = -kz
      setCharacterLight({
        keyFrom,
        lit: litC.getHex(),
        shade: shadeC.getHex(),
        rim: 0.15 + env * 0.45,
        rimColor: rimC.getHex(),
        rimFrom,
        contrast: 0.42,
        sheen: 0.12,
        level: 0.16 + lampK * 0.14 + env * 0.5,
      })
    },
    dispose(): void {
      mixer?.stopAllAction()
      if (figure) disposeCharacterParts(figure)
      lamp.dispose()
      root.removeFromParent()
      resetCharacterLight()
    },
  }
}
