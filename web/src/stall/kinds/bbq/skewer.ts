import * as THREE from 'three'
import {type StallLamps, stallMaterial} from '../luosifen/kit/lit'
import {Mesher, hash01} from '../luosifen/kit/mesher'
import {ITEM, type ItemId, SKEWER} from './layout'

/**
 * 一串烧烤：本地坐标里签子沿 z（签把在 -z，朝摊主），食材中心在原点，+y 是「A 面」。
 * 翻面 = 绕 z 转 180°。食材着色由材质里的几个 uniform 决定：
 *   两面各自的熟度（生 → 刚好 → 焦）、刷油（发亮）、孜然 / 辣椒面（表面斑点）。
 */
export interface SkewerLook {
  /** A 面（+y）与 B 面的熟度：0 生，1 刚好，2 焦。 */
  cookA: number
  cookB: number
  /** 0..1 刷油程度。 */
  oil: number
  cumin: number
  chili: number
}

export interface Skewer {
  readonly id: ItemId
  readonly mesh: THREE.Mesh
  set(look: Partial<SkewerLook>): void
  dispose(): void
}

const STICK = 0xd9bf8a
const STICK_TIP = 0x8a6a3a

/** 签子 + 食材（顶点色是生的颜色）。 */
export function skewerGeometry(id: ItemId, seed: number, k = 1): THREE.BufferGeometry {
  const m = new Mesher()
  const half = SKEWER.food / 2
  const raw = ITEM[id].raw
  const r = (n: number) => hash01(seed * 31 + n)
  if (id !== 'qiezi') {
    // 竹签：签把那头粗一点、颜色深一点（手捏的地方）
    m.rod([0, 0, -SKEWER.len + half + 0.02], [0, 0, half + 0.05], 0.0035 * k, STICK, 5)
    m.rod([0, 0, -SKEWER.len + half + 0.02], [0, 0, -SKEWER.len + half + 0.07], 0.0045 * k, STICK_TIP, 5)
  }
  switch (id) {
    case 'yangrou': {
      // 五块肉夹两块肥油，块块歪一点
      for (let i = 0; i < 6; i++) {
        const z = -half + 0.016 + i * 0.031
        const fat = i === 1 || i === 4
        const s = fat ? 0.019 : 0.027
        m.box(
          s * k,
          s * 0.92 * k,
          (fat ? 0.016 : 0.024) * k,
          fat ? 0xeadfc8 : shade(raw, r(i) * 0.12 - 0.06),
          [0, 0, z],
          {rot: [r(i + 9) * 0.5, r(i + 3) * 0.8, r(i + 5) * 0.4]},
        )
      }
      break
    }
    case 'jichi': {
      // 鸡翅：两节扁圆，一节大一节小，带一点弯
      m.ball(0.034 * k, raw, [0, 0, -0.03], 1, {scale: [1.25, 0.55, 1.5], rot: [0, 0.25, 0]})
      m.ball(0.028 * k, shade(raw, -0.03), [0.012, 0, 0.045], 1, {scale: [1.1, 0.5, 1.4], rot: [0, -0.35, 0]})
      m.ball(0.012 * k, 0xf0dcc4, [0.02, 0, 0.085], 0, {scale: [1, 0.6, 1.3]})
      break
    }
    case 'jiucai': {
      // 韭菜：三把横着穿的叶子
      for (let b = 0; b < 3; b++)
        for (let i = 0; i < 6; i++) {
          const z = -0.06 + b * 0.06 + (i - 2.5) * 0.004
          m.box(
            0.12 * k,
            0.0025 * k,
            0.006 * k,
            shade(raw, r(b * 10 + i) * 0.16 - 0.08),
            [(r(b * 7 + i) - 0.5) * 0.012, (i % 2) * 0.003, z],
            {rot: [0, (r(i + b) - 0.5) * 0.15, 0]},
          )
        }
      break
    }
    case 'qiezi': {
      // 烤茄子：锡纸盘里剖开的半只茄子，铺蒜蓉
      m.boxOn(0.075 * k, 0.012 * k, 0.21 * k, 0xc9cdd0, [0, -0.02, 0])
      m.ball(0.035 * k, 0x3b1f3d, [0, -0.008, 0], 1, {scale: [1, 0.45, 2.7]})
      m.ball(0.03 * k, raw, [0, -0.002, 0], 1, {scale: [1, 0.3, 2.7]})
      for (let i = 0; i < 14; i++)
        m.box(0.008 * k, 0.004 * k, 0.008 * k, 0xf3eed2, [(r(i) - 0.5) * 0.04, 0.008, (r(i + 30) - 0.5) * 0.15])
      for (let i = 0; i < 6; i++)
        m.box(0.006 * k, 0.004 * k, 0.012 * k, 0x5aa23a, [(r(i + 50) - 0.5) * 0.04, 0.009, (r(i + 60) - 0.5) * 0.14])
      break
    }
    case 'yumi': {
      // 玉米：粒粒分明（八棱 + 每棱一排凸粒）
      m.add(new THREE.CylinderGeometry(0.024 * k, 0.022 * k, 0.15 * k, 8).rotateX(Math.PI / 2), raw, [0, 0, 0])
      for (let a = 0; a < 8; a++)
        for (let i = 0; i < 9; i++) {
          const ang = ((a + 0.5) / 8) * Math.PI * 2
          m.box(
            0.012 * k,
            0.006 * k,
            0.013 * k,
            shade(raw, r(a * 9 + i) * 0.1 - 0.05),
            [Math.cos(ang) * 0.024, Math.sin(ang) * 0.024, -0.064 + i * 0.016],
            {rot: [0, 0, ang + Math.PI / 2]},
          )
        }
      break
    }
    case 'xiangchang': {
      // 香肠：一根，两头圆，斜划几刀
      m.add(new THREE.CapsuleGeometry(0.014 * k, 0.13 * k, 3, 8).rotateX(Math.PI / 2), raw, [0, 0, 0])
      for (let i = 0; i < 5; i++)
        m.box(0.022 * k, 0.003 * k, 0.003 * k, 0xe7b39a, [0, 0.013, -0.05 + i * 0.025], {rot: [0, 0.6, 0]})
      break
    }
    case 'mantou': {
      // 馒头片：三片
      for (let i = 0; i < 3; i++)
        m.box(0.052 * k, 0.05 * k, 0.014 * k, raw, [0, 0, -0.05 + i * 0.05], {rot: [0, 0, (r(i) - 0.5) * 0.2]})
      break
    }
    case 'youyu': {
      // 鱿鱼：扁身子 + 一把须
      m.ball(0.04 * k, raw, [0, 0, -0.02], 1, {scale: [0.9, 0.12, 2.1]})
      for (let i = 0; i < 6; i++) {
        const x = (i - 2.5) * 0.008
        m.rod([x, 0, 0.06], [x + (r(i) - 0.5) * 0.03, 0, 0.11 + r(i + 9) * 0.02], 0.004 * k, shade(raw, -0.05), 4)
      }
      break
    }
  }
  return m.build()
}

function shade(hex: number, d: number): number {
  const c = new THREE.Color(hex)
  c.offsetHSL(0, 0, d)
  return c.getHex()
}

/** 生 → 刚好 → 焦的着色乘子（按主色换算，各部位跟着一起变）。 */
export function cookTint(id: ItemId, cook: number, out: THREE.Color): THREE.Color {
  const it = ITEM[id]
  const raw = tmpA.setHex(it.raw)
  const ratio = (hex: number) =>
    tmpB
      .setHex(hex)
      .multiply(tmpC.setRGB(1 / Math.max(raw.r, 0.02), 1 / Math.max(raw.g, 0.02), 1 / Math.max(raw.b, 0.02)))
  if (cook <= 1) return out.setRGB(1, 1, 1).lerp(ratio(it.done), Math.max(0, cook))
  const done = tmpD.copy(ratio(it.done))
  return out.copy(done).lerp(ratio(it.burnt), Math.min(1, cook - 1))
}
const tmpA = new THREE.Color()
const tmpB = new THREE.Color()
const tmpC = new THREE.Color()
const tmpD = new THREE.Color()

/**
 * 烤串材质：在摊位标准材质上加两面熟度、油光、撒料。每串一份（uniform 各自的），
 * 着色器程序所有串共用一个。
 */
export function skewerMaterial(lamps: StallLamps): {mat: THREE.MeshStandardMaterial; u: SkewerUniforms} {
  const mat = stallMaterial(lamps, {roughness: 0.7})
  const u: SkewerUniforms = {
    uTintA: {value: new THREE.Color(1, 1, 1)},
    uTintB: {value: new THREE.Color(1, 1, 1)},
    uOil: {value: 0},
    uCumin: {value: 0},
    uChili: {value: 0},
    uFoodHalf: {value: SKEWER.food / 2 + 0.012},
  }
  const base = mat.onBeforeCompile.bind(mat)
  mat.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer)
    Object.assign(shader.uniforms, u)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSk;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSk = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vSk;\nuniform vec3 uTintA;\nuniform vec3 uTintB;\nuniform float uOil;\nuniform float uCumin;\nuniform float uChili;\nuniform float uFoodHalf;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float skFood = 1.0 - step(uFoodHalf, abs(vSk.z));
{ float side = smoothstep(-0.004, 0.004, vSk.y);
  diffuseColor.rgb *= mix(vec3(1.0), mix(uTintB, uTintA, side), skFood);
  vec3 cell = floor(vSk * 260.0);
  float n = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float n2 = fract(n * 7.137 + 0.31);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.25, 0.1), skFood * step(1.0 - uCumin * 0.32, n));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.07, 0.03), skFood * step(1.0 - uChili * 0.3, n2)); }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.22, uOil * skFood);',
      )
  }
  mat.customProgramCacheKey = () => 'glol-stall-c-skewer'
  return {mat, u}
}

export interface SkewerUniforms {
  uTintA: {value: THREE.Color}
  uTintB: {value: THREE.Color}
  uOil: {value: number}
  uCumin: {value: number}
  uChili: {value: number}
  uFoodHalf: {value: number}
}

/** 炭架上那种单独一串（会被翻、刷、撒、取）。几何按品种共用，由调用方缓存传入。 */
export function createSkewer(id: ItemId, geo: THREE.BufferGeometry, lamps: StallLamps): Skewer {
  const {mat, u} = skewerMaterial(lamps)
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = `bbq-skewer-${id}`
  const look: SkewerLook = {cookA: 0, cookB: 0, oil: 0, cumin: 0, chili: 0}
  return {
    id,
    mesh,
    set(l) {
      Object.assign(look, l)
      cookTint(id, look.cookA, u.uTintA.value)
      cookTint(id, look.cookB, u.uTintB.value)
      u.uOil.value = look.oil
      u.uCumin.value = look.cumin
      u.uChili.value = look.chili
    },
    dispose() {
      mesh.removeFromParent()
      mat.dispose()
    },
  }
}
