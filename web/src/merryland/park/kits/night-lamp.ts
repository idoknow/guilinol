/**
 * 移动档夜灯（IDOK-644 V2-NIGHT）：rides/* 与 extras / 小游戏的灯串在移动档并进项目静态桶（省每项目一个 night 网格的 DC），
 * 修前因此入夜不亮。这里不加网格、不加三角：画灯的画笔把部件 aPat 记成 LAMP_PAT（负数 = 夜灯标记，MldToon 纹样按 id ≤ 0 取均色），
 * 静态网格换成「同槽 + 夜灯顶点自发光」共享变体 —— 标记片元自发光 = 共享 uMldNight × 调色后的顶点色，
 * 与 night 槽同一条公式、同一个 uniform（白天 0 → 全夜 0.9，park syncNight → ToonSet.setNight 驱动）。
 * 灯串仍跟静态网格一起按距离整组显隐、视锥剔除；顶点动画（照片屏 / 挑灯）照旧改静态几何。桌面档不走这里（灯串照旧单独进 night 槽网格）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../kit.ts'
import type { ToonOptions, ToonSet } from '../style/toon.ts'

/** 夜灯部件的 aPat 值（负数：不占纹样 id，纹样照旧取均色）。 */
export const LAMP_PAT = -1

export type LampBase = 'toon' | 'cutout'

/** 同 style/toon.ts 的 toon / cutout 槽选项（night-lamp.test 逐字比对着色器，防两边漂移）。 */
const BASE: Readonly<Record<LampBase, Omit<ToonOptions, 'key'>>> = {
  toon: { ink: true, footAO: true, soffit: true, clear: true },
  cutout: { ink: true, footAO: true, soffit: true, side: THREE.DoubleSide, clear: true },
}

/** 共享夜间强度（night 槽才声明；本变体自己补）。 */
export const LAMP_PARS = /* glsl */ `
#ifndef MLD_NIGHT_SHARED
uniform float uMldNight;
#endif
`

/** albedo 钩子在调色前执行：按调色同式（饱和度 + 亮度上限）先算出反照率，只给夜灯标记片元加自发光。 */
export const LAMP_EMIT = /* glsl */ `
#ifdef MLD_PAT
float mldLamp = step( vMldPat, ${(LAMP_PAT + 0.5).toFixed(1)} );
vec3 mldE = max( diffuseColor.rgb, vec3( 0.0 ) );
float mldEl = dot( mldE, MLD_LUMA );
mldE = max( mix( vec3( mldEl ), mldE, MLD_SAT ), vec3( 0.0 ) );
mldEl = dot( mldE, MLD_LUMA );
totalEmissiveRadiance += ( mldLamp * uMldNight * min( 1.0, MLD_ALBEDO_MAX / max( mldEl, 1e-4 ) ) ) * mldE;
#endif
`

/** 夜灯画笔：从桶新开，或从画笔派生（同桶、同变换）；on 时之后画的部件都带夜灯标记，否则就是普通画笔。 */
export function lampKit(src: Bucket | Kit, on = true): Kit {
  const k = src instanceof Kit ? src.at() : new Kit(src)
  if (on) k.pat = LAMP_PAT
  return k
}

/** 几何里带夜灯标记的顶点数。 */
export function lampVertexCount(geo: THREE.BufferGeometry | null | undefined): number {
  const a = geo?.getAttribute('aPat')
  if (!a) return 0
  let n = 0
  for (let i = 0; i < a.count; i++) if (a.getX(i) < LAMP_PAT + 0.5) n++
  return n
}

/** 「base 槽 + 夜灯顶点自发光」共享变体（按 aAO 分变体，同组合全园一份）；几何没 aPat 时就是普通槽。 */
export function lampMaterial(toon: ToonSet, base: LampBase, geo: THREE.BufferGeometry | null | undefined): THREE.MeshLambertMaterial {
  if (!geo?.hasAttribute('aPat')) return toon.slot(base, geo)
  const ao = geo.hasAttribute('aAO')
  return toon.make({ ...BASE[base], key: `${base}+pat${ao ? '+ao' : ''}+lamp`, pattern: true, aoAttr: ao, fragmentPars: LAMP_PARS, albedo: LAMP_EMIT })
}

/** 移动档：静态网格里有夜灯标记顶点就换夜灯变体；返回原网格（便于 `mobile ? lightLamps(…) : add(…)`）。 */
export function lightLamps(toon: ToonSet, mesh: THREE.Mesh | null, base: LampBase): THREE.Mesh | null {
  if (mesh && lampVertexCount(mesh.geometry) > 0) mesh.material = lampMaterial(toon, base, mesh.geometry)
  return mesh
}
