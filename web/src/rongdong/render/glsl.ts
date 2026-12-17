/**
 * 七彩溶洞共用 GLSL：噪声、灯光窗口、光束照明、视线内散射（假体积光）。
 * 统一用 rd 前缀：城里 look/atmosphere.ts 全局改了 Material.onBeforeCompile，会往 uniforms 里塞同名大气参数。
 */

/** 灯数组上限（高 / 低画质），CPU 每帧按对镜头的影响挑前 N 盏塞进去 */
export const MAX_LIGHTS = {high: 16, low: 8}
export const MAX_BEAMS = 8

export const RD_UNIFORMS_GLSL = /* glsl */ `
uniform float rdTime;
uniform vec4 rdL[RD_MAX_LIGHTS];
uniform vec4 rdLC[RD_MAX_LIGHTS];
uniform int rdLN;
uniform vec4 rdLamp;
uniform vec3 rdLampC;
uniform vec4 rdBA[RD_MAX_BEAMS];
uniform vec4 rdBB[RD_MAX_BEAMS];
uniform vec4 rdBC[RD_MAX_BEAMS];
uniform int rdBN;
uniform float rdScatter;
uniform vec3 rdAmb;
uniform vec3 rdFogC;
uniform float rdFogD;
`

export const RD_NOISE_GLSL = /* glsl */ `
float rdHash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float rdNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float a = rdHash13(i);
  float b = rdHash13(i + vec3(1.0, 0.0, 0.0));
  float c = rdHash13(i + vec3(0.0, 1.0, 0.0));
  float d = rdHash13(i + vec3(1.0, 1.0, 0.0));
  float e = rdHash13(i + vec3(0.0, 0.0, 1.0));
  float g = rdHash13(i + vec3(1.0, 0.0, 1.0));
  float h = rdHash13(i + vec3(0.0, 1.0, 1.0));
  float k = rdHash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
`

export const RD_LIGHT_GLSL = /* glsl */ `
float rdWin(float d, float r) {
  float x = d / r;
  x = clamp(1.0 - x * x * x * x, 0.0, 1.0);
  return x * x;
}
vec3 rdSegClosest(vec3 p, vec3 a, vec3 b) {
  vec3 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  return a + ab * t;
}
// 一盏点灯对表面的贡献：wrap 漫反射（钙华透光的蜡质感）+ 湿面高光
vec3 rdShade(vec3 P, vec3 N, vec3 V, vec3 alb, float gloss, float shin, vec3 L, float r, vec3 C, float up) {
  vec3 Ld = L - P;
  float d = length(Ld);
  if (d > r) return vec3(0.0);
  vec3 l = Ld / d;
  float att = rdWin(d, r) / (1.0 + 0.16 * d * d);
  att *= mix(1.0, smoothstep(-0.35, 0.45, -l.y), up);
  float w = max(dot(N, l) * 0.62 + 0.38, 0.0);
  vec3 H = normalize(l + V);
  float s = pow(max(dot(N, H), 0.0), shin) * gloss * (shin + 8.0) * 0.03;
  return C * att * (alb * w * w + s);
}
// 视线 ro→ro+rd*t 穿过一盏点灯的光晕：∫ 1/(h²+s²) ds 的解析解
vec3 rdHalo(vec3 ro, vec3 rd, float t, vec3 L, float r, vec3 C) {
  vec3 oc = L - ro;
  float s0 = dot(oc, rd);
  float h2 = max(dot(oc, oc) - s0 * s0, 0.04);
  float h = sqrt(h2);
  if (h > r) return vec3(0.0);
  float a = (atan((t - s0) / h) - atan(-s0 / h)) / h;
  return C * a * rdWin(h, r * 0.7) * smoothstep(0.8, 4.5, length(oc));
}
vec3 rdLit(vec3 P, vec3 N, vec3 V, vec3 alb, float gloss, float shin, float ao) {
  vec3 col = rdAmb * alb * ao;
  for (int i = 0; i < RD_MAX_LIGHTS; i++) {
    if (i >= rdLN) break;
    col += rdShade(P, N, V, alb, gloss, shin, rdL[i].xyz, abs(rdL[i].w), rdLC[i].rgb, rdLC[i].w) * mix(0.35, 1.0, ao);
  }
  col += rdShade(P, N, V, alb, gloss, shin, rdLamp.xyz, rdLamp.w, rdLampC, 0.0) * mix(0.5, 1.0, ao);
  for (int i = 0; i < RD_MAX_BEAMS; i++) {
    if (i >= rdBN) break;
    vec3 q = rdSegClosest(P, rdBA[i].xyz, rdBB[i].xyz);
    vec3 Ld = q - P;
    float d = length(Ld);
    if (d > 5.0) continue;
    vec3 l = Ld / max(d, 1e-3);
    float att = rdWin(d, 4.5) * 0.35 / (0.35 + 4.0 * d * d);
    float w = max(dot(N, l) * 0.6 + 0.4, 0.0);
    float sp = pow(max(dot(N, normalize(l + V)), 0.0), shin * 0.5 + 4.0) * gloss * 0.6;
    col += rdBC[i].rgb * att * (alb * w + sp);
  }
  return col;
}
vec3 rdInscatter(vec3 ro, vec3 rd, float t) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < RD_MAX_LIGHTS; i++) {
    if (i >= rdLN) break;
    if (rdL[i].w < 0.0) continue;
    acc += rdHalo(ro, rd, t, rdL[i].xyz, rdL[i].w, rdLC[i].rgb);
  }
  acc += rdHalo(ro, rd, t, rdLamp.xyz, rdLamp.w * 0.8, rdLampC) * 0.35;
  return acc * rdScatter;
}
vec3 rdAtmos(vec3 col, vec3 P) {
  vec3 dv = P - cameraPosition;
  float dist = length(dv);
  col = mix(rdFogC, col, exp(-dist * rdFogD));
  return col + rdInscatter(cameraPosition, dv / max(dist, 1e-3), dist);
}
`

export const RD_BUMP_GLSL = /* glsl */ `
vec3 rdBump(vec3 pos, vec3 n, float h) {
  vec3 dpx = dFdx(pos), dpy = dFdy(pos);
  float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - g);
}
`

export const RD_HEAD_GLSL = RD_UNIFORMS_GLSL + RD_NOISE_GLSL + RD_LIGHT_GLSL
