/**
 * 洞里的灯：一份共享 uniforms（所有洞内材质引用同一批对象），每帧按对镜头的影响挑前 N 盏写进去。
 * 灯本身不是 three 的 Light：着色器自己算，省掉 three 每加一盏灯就重编译全部材质。
 */
import * as THREE from 'three'
import {MAX_BEAMS} from './glsl'

export interface CaveLight {
  p: THREE.Vector3
  color: THREE.Color
  /** 亮度（乘在颜色上） */
  intensity: number
  /** 照射半径（米），窗口外为 0 */
  r: number
  /** 0 = 四面照，1 = 只往上打 */
  up: number
  /** 开灯系数 0–1（渐亮、闪烁都写这里） */
  on: number
  /** 雾里要不要看得见光晕（天光这类大面光关掉，不然雾里挂一个白球） */
  halo: boolean
}

export type LightUniforms = ReturnType<typeof createLightRig>['uniforms']

export function createLightRig(max: number) {
  const uniforms = {
    rdTime: {value: 0},
    rdL: {value: Array.from({length: max}, () => new THREE.Vector4())},
    rdLC: {value: Array.from({length: max}, () => new THREE.Vector4())},
    rdLN: {value: 0},
    rdLamp: {value: new THREE.Vector4(0, -100, 0, 8)},
    rdLampC: {value: new THREE.Color(0, 0, 0)},
    rdBA: {value: Array.from({length: MAX_BEAMS}, () => new THREE.Vector4())},
    rdBB: {value: Array.from({length: MAX_BEAMS}, () => new THREE.Vector4())},
    rdBC: {value: Array.from({length: MAX_BEAMS}, () => new THREE.Vector4())},
    rdBN: {value: 0},
    rdScatter: {value: 0.014},
    rdAmb: {value: new THREE.Color(0.012, 0.014, 0.02)},
    rdFogC: {value: new THREE.Color(0.003, 0.0035, 0.005)},
    rdFogD: {value: 0.018},
  }
  const lights: CaveLight[] = []
  const pick: {l: CaveLight; s: number}[] = []

  function add(
    p: readonly number[],
    color: readonly number[] | THREE.Color,
    intensity: number,
    r: number,
    up = 0,
    on = 1,
  ): CaveLight {
    const l: CaveLight = {
      p: new THREE.Vector3(p[0], p[1], p[2]),
      color: color instanceof THREE.Color ? color.clone() : new THREE.Color(color[0], color[1], color[2]),
      intensity,
      r,
      up,
      on,
      halo: true,
    }
    lights.push(l)
    return l
  }

  /** 按镜头位置挑灯：离镜头越近、越亮越优先；镜头在灯半径内的一定入选 */
  function pack(eye: THREE.Vector3): void {
    pick.length = 0
    for (const l of lights) {
      const e = l.intensity * l.on
      if (e < 0.01) continue
      const d = Math.max(0, l.p.distanceTo(eye) - l.r)
      pick.push({l, s: (e * l.r) / (1 + d * d * 0.05)})
    }
    pick.sort((a, b) => b.s - a.s)
    const n = Math.min(max, pick.length)
    for (let i = 0; i < n; i++) {
      const l = pick[i].l
      const k = l.intensity * l.on
      // 半径记负数 = 不画光晕（着色器里照明取绝对值）
      uniforms.rdL.value[i].set(l.p.x, l.p.y, l.p.z, l.halo ? l.r : -l.r)
      uniforms.rdLC.value[i].set(l.color.r * k, l.color.g * k, l.color.b * k, l.up)
    }
    uniforms.rdLN.value = n
  }

  return {uniforms, lights, add, pack}
}
