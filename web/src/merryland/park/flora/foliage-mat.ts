/**
 * IDOK-644 吉卜力活体植物材质（`mld-foliage-shader`）：
 * - 基于 MeshLambertMaterial + Alpha-Cutout 程序化叶片图集（双面渲染），完全继承园区雾/光照/日夜节奏；
 * - GPU 世界空间双频风浪（uWindTime）：一阵风跨园区掠过树冠/柳帘/花灌，树干底部 aWind.x=0 纹丝不动、梢头自然轻摆；
 * - 逆光黄金次表面透光（SSS Rim Translucency）：逆光抬头看叶冠边缘泛起温暖金绿/樱粉透光晕，拍照自带电影感；
 * - 夜场微光（uMldNight × aWind.z）：金桂花簇与夜光花树入夜自动亮起温润星点暖光，不增额外 Draw Call；
 * - 兼容近镜头抖动让镜（CAM_CLEAR），人物钻进树荫/花丛绝不挡镜头。
 */
import * as THREE from 'three'
import { CAM_CLEAR, CAM_CLEAR_GLSL } from '../../kit.ts'
import type { MldTier } from '../core/types.ts'
import { createFloraAtlas } from './atlas.ts'

export interface FoliageMaterialHandle {
  readonly material: THREE.MeshLambertMaterial
  readonly texture: THREE.Texture
  readonly uniforms: {
    readonly uWindTime: THREE.IUniform<number>
    readonly uMldNight: THREE.IUniform<number>
    readonly uSunDir: THREE.IUniform<THREE.Vector3>
  }
}

const FOLIAGE_VERT_PARS = /* glsl */ `
attribute vec3 aWind;
uniform float uWindTime;
varying vec3 vFloraW;
varying float vFloraLeaf;
varying float vFloraGlow;
`

const FOLIAGE_VERT_BEGIN = /* glsl */ `
vec3 transformed = vec3( position );
vec4 mldInstW = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mldInstW = instanceMatrix * mldInstW;
#endif
mldInstW = modelMatrix * mldInstW;
float wAmp = aWind.x;
if ( wAmp > 0.001 ) {
  float ph = aWind.y * 6.2831853 + mldInstW.x * 0.14 + mldInstW.z * 0.11;
  // 大风浪跨园推涌 + 叶片高频细颤
  float wave = sin( uWindTime * 1.65 - mldInstW.x * 0.085 - mldInstW.z * 0.065 ) * 0.65
             + sin( uWindTime * 2.85 + ph ) * 0.35;
  float flutter = sin( uWindTime * 5.2 + ph * 1.9 + transformed.y * 2.4 ) * 0.28;
  transformed.x += ( wave + flutter * 0.5 ) * wAmp;
  transformed.z += ( cos( uWindTime * 1.35 + ph * 0.7 ) * 0.55 + flutter * 0.4 ) * wAmp;
  transformed.y += sin( uWindTime * 3.1 + ph ) * wAmp * 0.22;
}
`

const FOLIAGE_VERT_WORLD = /* glsl */ `
vec4 mldFw = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mldFw = instanceMatrix * mldFw;
#endif
mldFw = modelMatrix * mldFw;
vFloraW = mldFw.xyz;
vFloraLeaf = step( 0.005, aWind.x );
vFloraGlow = aWind.z;
`

const FOLIAGE_FRAG_PARS = /* glsl */ `
uniform float uMldNight;
uniform vec3 uSunDir;
varying vec3 vFloraW;
varying float vFloraLeaf;
varying float vFloraGlow;
`

const FOLIAGE_FRAG_SSS = /* glsl */ `
{
  // 吉卜力暖阳透叶次表面散射 + 鲜活色温提纯
  vec3 viewDirW = normalize( cameraPosition - vFloraW );
  float sunBack = pow( clamp( dot( -viewDirW, normalize( uSunDir ) ), 0.0, 1.0 ), 2.6 );
  float upLift = clamp( ( vFloraW.y - 1.2 ) * 0.14, 0.0, 1.0 );
  float dayK = 1.0 - uMldNight * 0.85;
  // 顺光保持润泽饱满、逆光叶缘透出金绿/暖金光晕
  vec3 sssTint = mix( vec3( 1.0, 0.92, 0.48 ), vec3( 1.0, 0.72, 0.82 ), vFloraGlow * 0.5 );
  reflectedLight.directDiffuse += diffuseColor.rgb * sssTint * ( 0.22 + 0.58 * sunBack ) * ( 0.45 + 0.55 * upLift ) * vFloraLeaf * dayK;
  // 温和暗部环境补光：树冠阴影偏清爽青绿/晚霞蓝，不发黑发脏
  vec3 softShadow = mix( vec3( 0.10, 0.16, 0.14 ), vec3( 0.05, 0.08, 0.15 ), uMldNight );
  reflectedLight.indirectDiffuse += diffuseColor.rgb * softShadow * vFloraLeaf;
  // 入夜金桂花树/梦幻树冠柔和微光灯海
  if ( vFloraGlow > 0.05 && uMldNight > 0.02 ) {
    float twinkle = 0.78 + 0.22 * sin( vFloraW.x * 2.1 + vFloraW.z * 1.7 + vFloraW.y * 3.1 );
    vec3 nightGlow = mix( vec3( 1.0, 0.80, 0.36 ), vec3( 1.0, 0.68, 0.86 ), step( 0.75, vFloraGlow ) );
    totalEmissiveRadiance += nightGlow * vFloraGlow * uMldNight * 0.58 * twinkle;
  }
}
`

export function createFoliageMaterial(tier: MldTier): FoliageMaterialHandle {
  const texture = createFloraAtlas()
  const uniforms = {
    uWindTime: { value: 0 },
    uMldNight: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.42).normalize() },
  }
  const material = new THREE.MeshLambertMaterial({
    map: texture,
    vertexColors: true,
    side: THREE.DoubleSide,
    alphaTest: 0.44,
  })
  material.name = `mld-foliage:${tier}`
  material.onBeforeCompile = (shader, renderer) => {
    THREE.Material.prototype.onBeforeCompile.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms, CAM_CLEAR)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FOLIAGE_VERT_PARS}`)
      .replace('#include <begin_vertex>', FOLIAGE_VERT_BEGIN)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${FOLIAGE_VERT_WORLD}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FOLIAGE_FRAG_PARS}\n${CAM_CLEAR_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif ( mldClearCut( vFloraW ) ) discard;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FOLIAGE_FRAG_SSS}`)
  }
  material.customProgramCacheKey = () => `mld-foliage-v1|${tier}`
  return { material, texture, uniforms }
}
