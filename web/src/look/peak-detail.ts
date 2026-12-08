import type * as THREE from 'three'

// IDOK-1215: per-pixel surface detail for the karst peaks. Vertex colours (2–4 m apart after
// peak-refine.ts) give the large rock/vegetation pattern; this adds what a vertex grid cannot:
// canopy clumps and leaf speckle on the vegetated faces, vertical water stains, bedding cracks and
// grain on the limestone, and a matching bump so the light catches them. It fades out by 700 m, so
// distant peaks keep the clean silhouette the atmosphere relies on.

type Shader = THREE.WebGLProgramParametersWithUniforms

const PARS = /* glsl */ `
varying vec3 vPeakWorld;
float pkHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pkNoise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(pkHash(i), pkHash(i + vec2(1, 0)), u.x), mix(pkHash(i + vec2(0, 1)), pkHash(i + vec2(1, 1)), u.x), u.y);
}
// Octaves fade out once a cell gets near pixel size, so distant rock never sparkles into "pixels".
float pkBand(vec2 p){ return 1. - smoothstep(.22, .7, max(fwidth(p.x), fwidth(p.y))); }
float pkOct(vec2 p){ return mix(.5, pkNoise(p), pkBand(p)); }
// Surface field in metres: (along-surface coordinate, height) on walls, (x, z) on tops.
float pkRock(vec2 w){
  float stain = pkOct(vec2(w.x * .5, w.y * .04));
  float seam = pkOct(vec2(w.x * .2, w.y * .05));
  float crack = smoothstep(.07, 0., abs(seam - .5));
  float grain = pkOct(w * .9) * .65 + pkOct(w * 2.3 + 3.7) * .35;
  return .6 * stain - .1 * crack + .22 * (grain - .5) + .2;
}
float pkLeaf(vec2 w){
  return .6 * pkOct(w * .42) + .3 * pkOct(w * 1.15 + 7.1) + .1 * pkOct(w * 3.1 - 2.3);
}
float pkDetailFade(){ return 1. - smoothstep(180., 700., distance(cameraPosition, vPeakWorld)); }
`

export function peakDetail(shader: Shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vPeakWorld;')
    .replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvPeakWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    )
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${PARS}\nfloat pkH; float pkRockness;`)
    .replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
{
  // Vegetation is strongly saturated green; limestone is near grey.
  vec3 c = diffuseColor.rgb;
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
  pkRockness = 1. - smoothstep(.28, .55, (hi - lo) / max(hi, 1e-4));
  vec3 wn = normalize(cross(dFdx(vPeakWorld), dFdy(vPeakWorld)));
  float wall = 1. - smoothstep(.55, .85, abs(wn.y));
  vec2 side = vec2(abs(wn.x) > abs(wn.z) ? vPeakWorld.z : vPeakWorld.x, vPeakWorld.y);
  vec2 w = mix(vPeakWorld.xz, side, wall);
  float fade = pkDetailFade();
  float rock = pkRock(w), leaf = pkLeaf(w);
  pkH = mix(leaf * .9, rock, pkRockness) * fade;
  // canopy: shadowed gaps and sunlit clumps; limestone: dark wet streaks and pale grain
  vec3 leafTint = mix(c * .62, c * vec3(1.18, 1.28, .95), smoothstep(.35, .78, leaf));
  vec3 rockTint = c * (.78 + .42 * rock) * mix(vec3(1.), vec3(.93, .94, .97), smoothstep(.45, .2, rock));
  diffuseColor.rgb = mix(c, mix(leafTint, rockTint, pkRockness), fade);
}`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `#include <normal_fragment_maps>
{
  vec3 sp = -vViewPosition;
  vec3 dpx = dFdx(sp), dpy = dFdy(sp);
  float hx = dFdx(pkH), hy = dFdy(pkH);
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (hx * r1 + hy * r2) * mix(1.4, 2.2, pkRockness);
  normal = normalize(abs(det) * normal - grad);
}`,
    )
}
