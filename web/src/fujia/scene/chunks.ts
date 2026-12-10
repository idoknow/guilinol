import * as THREE from 'three'
import fogFragment from 'three/src/renderers/shaders/ShaderChunk/fog_fragment.glsl.js'
import fogParsFragment from 'three/src/renderers/shaders/ShaderChunk/fog_pars_fragment.glsl.js'
import fogParsVertex from 'three/src/renderers/shaders/ShaderChunk/fog_pars_vertex.glsl.js'
import fogVertex from 'three/src/renderers/shaders/ShaderChunk/fog_vertex.glsl.js'
import shadowmapParsFragment from 'three/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js'

/**
 * 主城的 look/atmosphere.ts、look/sun-shadows.ts 全局改写了 THREE.ShaderChunk（城市雾、街景调色、PCSS 阴影）。
 * 从主城进馆时桌游和主城共用这一份 THREE：雾按城市尺度算，整盘发灰；自带 onBeforeCompile 的材质拿不到城市雾
 * uniform，直接变黑。桌游渲染器每次 render / compile 时换回 three 原版片段，结束还原，主城不受影响。
 * 渲染器的程序缓存各管各的，桌游的程序始终按原版编译。独立页没有改写，换了等于没换。
 */
const PURE: Record<string, string> = {
  fog_fragment: fogFragment,
  fog_pars_fragment: fogParsFragment,
  fog_pars_vertex: fogParsVertex,
  fog_vertex: fogVertex,
  shadowmap_pars_fragment: shadowmapParsFragment,
}
const KEYS = Object.keys(PURE)

export function pureChunks(renderer: THREE.WebGLRenderer): void {
  const chunk = THREE.ShaderChunk as unknown as Record<string, string>
  const wrap =
    <A extends unknown[], R>(fn: (...a: A) => R) =>
    (...a: A): R => {
      const saved = KEYS.map(k => chunk[k])
      for (const k of KEYS) chunk[k] = PURE[k]
      try {
        return fn(...a)
      } finally {
        for (const [i, k] of KEYS.entries()) chunk[k] = saved[i]
      }
    }
  // compileAsync 和 PMREM、后期合成都经这两个入口，包住它们就包住了桌游所有的着色器编译。
  renderer.render = wrap(renderer.render.bind(renderer))
  renderer.compile = wrap(renderer.compile.bind(renderer))
}
