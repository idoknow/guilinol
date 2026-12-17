/**
 * 岩石材质：洞壁、钟乳石、石笋、石柱、穴珠共用一个着色器，按 define 区分。
 * 底色是钙华的奶白，带竖向流痕和铁锈色条带；地面和低处偏湿、偏暗、更亮的湿面高光；偶尔一颗晶体闪点。
 * 彩灯、提灯、光束都在这里算（见 glsl.ts），最后叠一层视线内散射，灯就有了光晕。
 */
import * as THREE from 'three'
import {RD_BUMP_GLSL, RD_HEAD_GLSL} from './glsl'
import type {LightUniforms} from './lights'

export type RockKind = 'wall' | 'drip' | 'pearl' | 'stone'

const VERT = /* glsl */ `
attribute float aAO;
varying vec3 vW;
varying vec3 vN;
varying float vAO;
varying float vT;
void main() {
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
#ifdef USE_INSTANCING
  lp = instanceMatrix * lp;
  ln = mat3(instanceMatrix) * ln;
#endif
  vec4 wp = modelMatrix * lp;
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * ln);
#ifdef RD_HAS_AO
  vAO = aAO;
#else
  vAO = 1.0;
#endif
  // uv.y = 沿钟乳石长度 0（根）→ 1（尖）
#ifdef RD_HAS_UV
  vT = uv.y;
#else
  vT = 0.0;
#endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const FRAG = /* glsl */ `
${RD_HEAD_GLSL}
${RD_BUMP_GLSL}
uniform float rdBumpK;
uniform float rdTint;
varying vec3 vW;
varying vec3 vN;
varying float vAO;
varying float vT;
void main() {
  vec3 P = vW;
  vec3 V = normalize(cameraPosition - P);
  float dist = length(cameraPosition - P);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float streak = rdNoise(vec3(P.x * 0.9, P.y * 0.11, P.z * 0.9));
  float fine = rdNoise(vec3(P.x * 5.0, P.y * 1.1, P.z * 5.0));
  float h = rdNoise(P * 1.4) * 0.5 + fine * 0.35;
#ifdef RD_DETAIL
  h += rdNoise(P * 12.0) * 0.15;
#endif
  float fade = 1.0 - smoothstep(6.0, 26.0, dist);
  N = rdBump(P, N, h * rdBumpK * fade);
  float iron = smoothstep(0.58, 0.82, rdNoise(vec3(P.x * 0.32, P.y * 0.06, P.z * 0.32) + 3.1));
  vec3 cream = vec3(0.78, 0.71, 0.58);
  vec3 bone = vec3(0.92, 0.88, 0.8);
  vec3 ochre = vec3(0.52, 0.32, 0.17);
  vec3 alb = mix(cream, bone, smoothstep(0.35, 0.85, streak));
  alb = mix(alb, ochre, iron * 0.55);
  alb *= 0.85 + fine * 0.25;
  float floorish = smoothstep(0.55, 0.92, N.y);
  float wet = clamp(floorish * 0.75 + (1.0 - smoothstep(-0.6, 1.8, P.y)) * 0.35 + (rdNoise(P * 0.6) - 0.5) * 0.5, 0.0, 1.0);
#if defined(RD_DRIP)
  wet = max(wet, smoothstep(0.35, 1.0, vT));
  alb = mix(alb, bone * 1.05, smoothstep(0.5, 1.0, vT) * 0.6);
#elif defined(RD_PEARL)
  alb = vec3(0.96, 0.94, 0.9);
  wet = 1.0;
#elif defined(RD_STONE)
  alb = mix(vec3(0.34, 0.31, 0.28), alb * 0.6, 0.4);
  wet = 0.35;
#endif
  vec3 mud = vec3(0.3, 0.25, 0.2) * (0.8 + fine * 0.4);
  alb = mix(alb, mud, floorish * 0.75);
  float puddle = smoothstep(0.62, 0.7, rdNoise(vec3(P.x * 0.45, 0.0, P.z * 0.45) + 11.0)) * floorish;
  wet = max(wet, puddle);
  alb *= mix(1.0, 0.72, wet);
  float gloss = mix(0.18, 0.9, wet);
  float shin = mix(10.0, 96.0, wet);
  vec3 col = rdLit(P, N, V, alb, gloss, shin, vAO);
  col *= mix(1.0, vAO, 0.6);
  // 晶体闪点：随视角一闪一闪，只在被照亮处出现
  vec3 cell = floor(P * 34.0);
  float g = rdHash13(cell);
  float lum = dot(col, vec3(0.3, 0.59, 0.11));
  if (g > 0.985) {
    vec3 gd = normalize(vec3(rdHash13(cell + 7.1), rdHash13(cell + 3.3), rdHash13(cell + 5.9)) - 0.5);
    float tw = pow(max(dot(reflect(-V, N), gd), 0.0), 40.0);
    col += vec3(1.0, 0.97, 0.92) * tw * min(lum * 30.0, 6.0) * fade;
  }
  col = rdAtmos(col * rdTint, P);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function rockMaterial(
  lights: LightUniforms,
  opts: {kind?: RockKind; maxLights: number; maxBeams: number; detail: boolean; ao?: boolean; uv?: boolean},
): THREE.ShaderMaterial {
  const defines: Record<string, string | number> = {RD_MAX_LIGHTS: opts.maxLights, RD_MAX_BEAMS: opts.maxBeams}
  if (opts.detail) defines.RD_DETAIL = 1
  if (opts.ao) defines.RD_HAS_AO = 1
  if (opts.uv) defines.RD_HAS_UV = 1
  if (opts.kind === 'drip') defines.RD_DRIP = 1
  if (opts.kind === 'pearl') defines.RD_PEARL = 1
  if (opts.kind === 'stone') defines.RD_STONE = 1
  const m = new THREE.ShaderMaterial({
    defines,
    uniforms: {...lights, rdBumpK: {value: opts.kind === 'pearl' ? 0.004 : 0.07}, rdTint: {value: 1}},
    vertexShader: VERT,
    fragmentShader: FRAG,
  })
  // 不吃城里的全局大气改写（look/atmosphere.ts 改了 Material.prototype.onBeforeCompile）
  m.onBeforeCompile = () => {}
  return m
}
