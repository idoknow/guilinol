/**
 * 笑满天天穹园区本地补丁：只在入园时对共享 sky() 材质的片元源码做一次字符串补丁（与原 uDiscGain 补丁合并成同一次重编译，
 * 不新增 shader 程序），不改 look/**。出园把全部 uniform 复位成中性值，主城画面逐像素不变。
 *
 * - uDiscGain：fallback 天穹的太阳盘 / 月晕（夜场 → 0）；
 * - uMldSun  [大日轮增益, 日冕增益, cos(日轮半径), 朝阳 Mie 泛白倍率]：中午大太阳、黄昏贴地红日；
 * - uMldGrade[天色饱和度, 日轮金黄, 动漫蓝渐变权重, 动漫白云权重]：云之下的天色饱和度、白天按园区天顶 / 地平线色重画渐变；
 * - uMldFlash[rgb, -] + uMldFlashDir[xyz, 聚拢指数]：烟花闪光把整片天空染成烟花色（朝烟花方向最亮）。
 * 锚点找不到（主城关了 sky overhaul）时对应补丁跳过，uniform 照样声明，读写安全。
 */
import * as THREE from 'three'

export interface ParkSkyUniforms {
  readonly uDiscGain: {value: number}
  readonly uMldSun: {value: THREE.Vector4}
  readonly uMldGrade: {value: THREE.Vector4}
  readonly uMldFlash: {value: THREE.Vector4}
  readonly uMldFlashDir: {value: THREE.Vector4}
}

/** 中性值：与未打补丁的天穹完全一致。 */
export function resetParkSky(u: ParkSkyUniforms): void {
  u.uDiscGain.value = 1
  u.uMldSun.value.set(0, 0, 1, 1)
  u.uMldGrade.value.set(1, 0, 0, 0)
  u.uMldFlash.value.set(0, 0, 0, 0)
  u.uMldFlashDir.value.set(0, 1, 0, 4)
}

const FALLBACK_DISC = 'float disc = smoothstep(0.9993, 0.9997, toward);'
const FALLBACK_HALO = 'col += vec3(0.5, 0.56, 0.7) * pow(toward, 400.0) * uNight * 0.5;'
const MIE = 'clamp(mieDay, 0.0, 0.52)'
const SUN = 'col += sCol * (sDisc * mix(1.30, 0.58, dawn) + sHalo) * sunVis * smoothstep(-0.005, 0.022, dir.y);'
const CLOUDS = 'float totalCloudTrans = 1.0;'
const RAY = 'vec3 col = mix(moodHorizon, targetZenith, rayT);'
const CLOUD_SHD = 'cShd = mix(cShd, uDayCloudShd.rgb, uDayCloudShd.a * (1.0 - storm * 0.90));'
const EXCESS = 'vec3 excess = max(col - vec3(0.90), vec3(0.0));'

/** 对 sky() 片元源码打补丁（纯字符串函数，单测直接调）；返回 null = 关键锚点缺失（源码已变），不打。 */
export function patchSkySource(src: string): string | null {
  if (!src.includes(FALLBACK_DISC) || !src.includes(FALLBACK_HALO)) return null
  let out =
    'uniform float uDiscGain;\nuniform vec4 uMldSun;\nuniform vec4 uMldGrade;\nuniform vec4 uMldFlash;\nuniform vec4 uMldFlashDir;\n' +
    src
      .replace(FALLBACK_DISC, 'float disc = smoothstep(0.9993, 0.9997, toward) * uDiscGain;')
      .replace(FALLBACK_HALO, 'col += vec3(0.5, 0.56, 0.7) * pow(toward, 400.0) * uNight * 0.5 * uDiscGain;')
  out = out.replace(MIE, 'clamp(mieDay * uMldSun.w, 0.0, 0.52)')
  // 大日轮（≈2.6°，软边）+ 三层日冕：主城原生小日轮之上再叠，云照常遮挡（云在后面画）
  out = out.replace(
    SUN,
    SUN +
      '\n    { float mldDisc = smoothstep(uMldSun.z - 0.0004, uMldSun.z + 0.00002, toward) * uMldSun.x;' +
      '\n      float mldCor = (pow(toward, 320.0) * 0.9 + pow(toward, 40.0) * 0.30 + pow(toward, 8.0) * 0.07) * uMldSun.y;' +
      '\n      float mldV = sunVis * smoothstep(-0.005, 0.022, dir.y);' +
      '\n      col += sCol * (mldDisc + mldCor) * mldV * (1.0 - uMldGrade.y);' +
      // 正午金黄：日轮 / 日冕处把天色「换成」金色而不是往蓝天上叠白（叠加只会发白）
      '\n      col = mix(col, vec3(1.0, 0.8, 0.34) * (1.0 + mldDisc * 0.15), clamp((mldDisc + mldCor * 1.4) * mldV, 0.0, 1.0) * uMldGrade.y); }',
  )
  // 动漫蓝：只在贴地一窄条亮青白，抬头 6° 就是饱和蓝（常规视角画面里的天几乎都在 up < 0.35）
  out = out.replace(
    RAY,
    `${RAY}\n  col = mix(col, mix(uDayHorizon.rgb, uDayZenith.rgb, 1.0 - exp(-up * 14.0)), uMldGrade.z);`,
  )
  // 动漫白云：亮顶更白、中间调奶白、暗部淡蓝（不发灰）
  out = out.replace(
    CLOUD_SHD,
    `${CLOUD_SHD}\n    cLit *= 1.0 + 0.14 * uMldGrade.w;\n    cMid = mix(cMid, vec3(0.98, 1.03, 1.12), uMldGrade.w * 0.8);\n    cShd = mix(cShd, vec3(0.44, 0.58, 0.86), uMldGrade.w * 0.75);`,
  )
  out = out.replace(
    CLOUDS,
    `{ float mldL = dot(col, vec3(0.2126, 0.7152, 0.0722)); col = max(mix(vec3(mldL), col, uMldGrade.x), 0.0); }\n  ${CLOUDS}`,
  )
  out = out.replace(
    EXCESS,
    'col += uMldFlash.rgb * (0.14 + 0.86 * pow(max(dot(dir, uMldFlashDir.xyz), 0.0), uMldFlashDir.w)) * (0.55 + 0.45 * (1.0 - up));\n  ' +
      EXCESS,
  )
  return out
}

/** 给园区天穹材质打补丁（幂等）；材质已打过则直接返回已有 uniform。 */
export function patchParkSky(dm: THREE.ShaderMaterial): ParkSkyUniforms | null {
  const has = dm.uniforms.uMldSun
  if (has) return dm.uniforms as unknown as ParkSkyUniforms
  const next = patchSkySource(dm.fragmentShader)
  if (next === null) return null
  dm.fragmentShader = next
  dm.uniforms.uDiscGain = {value: 1}
  dm.uniforms.uMldSun = {value: new THREE.Vector4()}
  dm.uniforms.uMldGrade = {value: new THREE.Vector4()}
  dm.uniforms.uMldFlash = {value: new THREE.Vector4()}
  dm.uniforms.uMldFlashDir = {value: new THREE.Vector4()}
  const u = dm.uniforms as unknown as ParkSkyUniforms
  resetParkSky(u)
  dm.needsUpdate = true
  return u
}

/** applyParkSky 读的 preset 字段（结构类型，免得反向依赖 mood-presets）。 */
export interface ParkSkyPreset {
  readonly skyNight: number
  readonly sunDisc: number
  readonly sunCorona: number
  readonly mieScale: number
  readonly skySat: number
  readonly sunWarm: number
  readonly skyAnime: number
}

/** 每帧把园区 preset 写进天穹补丁 uniform（festival-mood applyEnv 调）；fr/fg/fb = 上一帧烟花闪光（线性 RGB），flashDir = 闪光朝向。 */
export function applyParkSky(
  u: ParkSkyUniforms,
  p: ParkSkyPreset,
  fr: number,
  fg: number,
  fb: number,
  flashDir: THREE.Vector3 | null,
): void {
  u.uDiscGain.value = Math.min(1, Math.max(0, 1 - p.skyNight * 1.6))
  u.uMldSun.value.set(p.sunDisc, p.sunCorona, SUN_DISC_COS, p.mieScale)
  u.uMldGrade.value.set(p.skySat, p.sunWarm, p.skyAnime, p.skyAnime)
  u.uMldFlash.value.set(fr * 0.5, fg * 0.5, fb * 0.5, 0)
  if (flashDir) u.uMldFlashDir.value.set(flashDir.x, flashDir.y, flashDir.z, 6)
}

/** 大日轮半径（度）→ uMldSun.z。 */
export const SUN_DISC_COS = Math.cos((2.6 * Math.PI) / 180)
