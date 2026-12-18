import * as THREE from 'three'

/**
 * 贴脸淡出：入盘后镜头贴着山、树、楼、灯杆时，离镜头 2.2–3.4 内的部分按屏幕抖点淡掉，镜头不会钻进山里满屏是墙。
 * 不朝人挖洞：挡住就挡住，镜头换人时不透视。一组全局 uniform，所有打过补丁的材质共用；strength 为 0 时整段跳过。
 */
export const cut = {
  cam: {value: new THREE.Vector3()},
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
uniform vec3 uCutCam;
uniform float uCut;
varying vec3 vCutW;`
const FRAG_BODY = `
  if (uCut > .001) {
    float hole = 1. - smoothstep(2.2, 3.4, distance(vCutW, uCutCam));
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
