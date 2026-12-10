import * as THREE from 'three'

/**
 * 透视挖空：跟拍时，镜头和人之间的山、树、楼、灯杆按屏幕抖点挖掉，人永远看得见。
 * 一组全局 uniform，所有打过补丁的材质共用；strength 为 0 时整段跳过。
 */
export const cut = {
  cam: {value: new THREE.Vector3()},
  target: {value: new THREE.Vector3()},
  strength: {value: 0},
}

const VERT_HEAD = 'varying vec3 vCutW;'
const VERT_BODY = `
  vec4 cutP = vec4(transformed, 1.);
  #ifdef USE_INSTANCING
  cutP = instanceMatrix * cutP;
  #endif
  vCutW = (modelMatrix * cutP).xyz;`

const FRAG_HEAD = `
uniform vec3 uCutCam, uCutTarget;
uniform float uCut;
varying vec3 vCutW;`
const FRAG_BODY = `
  if (uCut > .001) {
    vec3 ab = uCutTarget - uCutCam;
    float raw = dot(vCutW - uCutCam, ab) / max(dot(ab, ab), 1e-4);
    float t = clamp(raw, 0., 1.);
    float d = length(vCutW - (uCutCam + ab * t));
    // 镜头那头窄、人那头宽的锥：屏幕上是一个稳定的圆洞
    float r = mix(.9, 2.7, t);
    float hole = (1. - smoothstep(r * .78, r, d)) * step(raw, .96);
    // 贴脸的东西整片淡掉，免得镜头钻进山里
    hole = max(hole, 1. - smoothstep(2.2, 3.4, distance(vCutW, uCutCam)));
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    if (n < hole * uCut) discard;
  }`

/** 给材质挂上挖空；保留它原来的 onBeforeCompile */
export function seeThrough<M extends THREE.Material>(mat: M): M {
  const base = mat.onBeforeCompile.bind(mat)
  // 先取原来的 key：换掉 onBeforeCompile 之后默认 key 会变成同一段包装代码，不同材质会撞程序
  const baseKey = mat.customProgramCacheKey()
  mat.onBeforeCompile = (sh, r) => {
    base(sh, r)
    sh.uniforms.uCutCam = cut.cam
    sh.uniforms.uCutTarget = cut.target
    sh.uniforms.uCut = cut.strength
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_BODY}`)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${FRAG_BODY}`)
  }
  mat.customProgramCacheKey = () => `${baseKey}|cut`
  return mat
}
