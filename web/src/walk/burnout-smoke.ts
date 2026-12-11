import * as T from 'three'

/**
 * 原地烧胎的彩色胎烟（docs/emoto-mod.md）。两层 InstancedMesh（浓 / 淡），一共 2 个 draw call，
 * 没烟时整层隐藏。网格挂在车模根节点下随车显隐，但自己的 matrixWorld 锁成单位阵，实例坐标直接写世界坐标，
 * 车开走烟留在原地。项目雾会弄坏 Sprite / Points，这里只用 MeshBasic。
 */
export const SMOKE_COLORS = {white: 0xe9e6de, jade: 0x5fc9a4, osmanthus: 0xf2b53a, cinnabar: 0xe0453a} as const
export type BurnoutSmokeColor = keyof typeof SMOKE_COLORS

const POOL = 44
const LAYERS = [0.4, 0.17] as const
/** Tinted smoke is still mostly smoke: every colour is pulled this far toward warm grey. */
const HAZE = new T.Color(0xd9d5cc)
const YOUNG = 0.38

interface Puff {
  age: number
  life: number
  size: number
  pos: T.Vector3
  vel: T.Vector3
  color: T.Color
}

export interface BurnoutSmoke {
  meshes: readonly T.InstancedMesh[]
  /** intensity 0..1 (burnoutSpin); at = rear contact point (world); back = unit vector toward the bike's tail. */
  step(dt: number, intensity: number, at: T.Vector3, back: T.Vector3, color: BurnoutSmokeColor, rateMul: number): void
  clear(): void
  dispose(): void
}

export function createBurnoutSmoke(): BurnoutSmoke {
  const geo = new T.IcosahedronGeometry(0.26, 1)
  // Baked top-lit gradient gives each flat-shaded puff some volume without a lit material.
  const pos = geo.getAttribute('position')
  const shade = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) shade.fill(0.72 + 0.28 * (pos.getY(i) / 0.26 + 1) * 0.5, i * 3, i * 3 + 3)
  geo.setAttribute('color', new T.BufferAttribute(shade, 3))
  const meshes = LAYERS.map(opacity => {
    const mat = new T.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
    })
    const mesh = new T.InstancedMesh(geo, mat, POOL)
    mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(POOL * 3), 3)
    mesh.count = 0
    mesh.visible = false
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.renderOrder = 3
    mesh.name = 'ebike-burnout-smoke'
    return mesh
  })
  const puffs: Puff[] = Array.from({length: POOL}, () => ({
    age: 1,
    life: 0,
    size: 1,
    pos: new T.Vector3(),
    vel: new T.Vector3(),
    color: new T.Color(),
  }))
  const m4 = new T.Matrix4()
  const q = new T.Quaternion()
  const sc = new T.Vector3()
  const base = new T.Color()
  let cursor = 0
  let carry = 0
  let prevIntensity = 0

  function spawn(at: T.Vector3, back: T.Vector3, kick: number) {
    const p = puffs[cursor++ % POOL]
    const side = (Math.random() - 0.5) * 1.6 // rng:visual
    p.age = 0
    p.life = 0.85 + Math.random() * 0.6 // rng:visual
    p.size = 0.75 + Math.random() * 0.5 // rng:visual
    p.pos.set(at.x + back.x * 0.12, at.y + 0.06, at.z + back.z * 0.12)
    p.vel.set(
      back.x * (1.1 + kick) - back.z * side,
      0.6 + Math.random() * 0.7, // rng:visual
      back.z * (1.1 + kick) + back.x * side,
    )
    p.color.copy(base).multiplyScalar(0.9 + Math.random() * 0.16) // rng:visual
  }

  return {
    meshes,
    step(dt, intensity, at, back, color, rateMul) {
      // 同步摆位（dt = 0）不推进烟：否则松开爆的那团会冻在空中
      if (dt <= 0) return
      const [dense, thin] = meshes
      if (intensity <= 0.01 && prevIntensity <= 0.3 && dense.count + thin.count === 0) {
        prevIntensity = intensity
        return
      }
      base.setHex(SMOKE_COLORS[color] ?? SMOKE_COLORS.white).lerp(HAZE, 0.42)
      if (intensity > 0.01) {
        carry += dt * intensity * 30 * rateMul
        while (carry >= 1) {
          carry -= 1
          spawn(at, back, intensity * 1.3)
        }
      } else if (prevIntensity > 0.3) {
        // Released: one fat burst rolls off the tyre as the bike leaves.
        for (let i = 0; i < 9; i++) spawn(at, back, 2.4)
      }
      prevIntensity = intensity

      let nd = 0
      let nt = 0
      const drag = Math.exp(-1.7 * dt)
      for (const p of puffs) {
        if (p.age >= p.life) continue
        p.age += dt
        if (p.age >= p.life) continue
        p.vel.multiplyScalar(drag)
        p.vel.y += 0.5 * dt
        p.pos.addScaledVector(p.vel, dt)
        const t = p.age / p.life
        const grow = 0.3 + 1.25 * (1 - (1 - t) * (1 - t))
        const s = p.size * grow * (t > 0.78 ? 1 - (t - 0.78) * 2.6 : 1)
        m4.compose(p.pos, q, sc.set(s, s * 0.82, s))
        const mesh = t < YOUNG ? dense : thin
        const i = t < YOUNG ? nd++ : nt++
        mesh.setMatrixAt(i, m4)
        mesh.setColorAt(i, p.color)
      }
      dense.count = nd
      thin.count = nt
      for (const mesh of meshes) {
        mesh.visible = mesh.count > 0
        if (!mesh.visible) continue
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      }
    },
    clear() {
      for (const p of puffs) p.age = p.life
      for (const mesh of meshes) {
        mesh.count = 0
        mesh.visible = false
      }
      carry = prevIntensity = 0
    },
    dispose() {
      geo.dispose()
      for (const mesh of meshes) {
        mesh.dispose()
        ;(mesh.material as T.Material).dispose()
      }
    },
  }
}
