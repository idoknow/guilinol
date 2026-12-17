/**
 * 后期：场景先画进半浮点缓冲，再做多级降采样泛光（亮处溢出彩光）+ 暗角 + 细颗粒 + ACES 调色出屏。
 * 低画质档：泛光降到 3 级、关颗粒；画不了半浮点的机器直接出屏（renderer 自己调色）。
 */
import * as THREE from 'three'

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uPrefilter;
uniform float uThreshold;
varying vec2 vUv;
vec3 pick(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 c = pick(vec2(0.0)) * 0.25;
  c += (pick(vec2(-1.0, -1.0)) + pick(vec2(1.0, -1.0)) + pick(vec2(-1.0, 1.0)) + pick(vec2(1.0, 1.0))) * 0.125;
  c += (pick(vec2(-2.0, 0.0)) + pick(vec2(2.0, 0.0)) + pick(vec2(0.0, -2.0)) + pick(vec2(0.0, 2.0))) * 0.0625;
  if (uPrefilter > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(uThreshold * 0.55, uThreshold * 1.7, l);
  }
  gl_FragColor = vec4(c, 1.0);
}
`

const UP_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform vec2 uTexel;
uniform float uMix;
varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(tSrc, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
  c += texture2D(tSrc, vUv + vec2(0.0, -1.0) * uTexel).rgb * 2.0;
  c += texture2D(tSrc, vUv + vec2(1.0, -1.0) * uTexel).rgb;
  c += texture2D(tSrc, vUv + vec2(-1.0, 0.0) * uTexel).rgb * 2.0;
  c += texture2D(tSrc, vUv).rgb * 4.0;
  c += texture2D(tSrc, vUv + vec2(1.0, 0.0) * uTexel).rgb * 2.0;
  c += texture2D(tSrc, vUv + vec2(-1.0, 1.0) * uTexel).rgb;
  c += texture2D(tSrc, vUv + vec2(0.0, 1.0) * uTexel).rgb * 2.0;
  c += texture2D(tSrc, vUv + vec2(1.0, 1.0) * uTexel).rgb;
  gl_FragColor = vec4(texture2D(tBase, vUv).rgb + c / 16.0 * uMix, 1.0);
}
`

const COMP_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uGrain;
uniform float uTime;
uniform float uVignette;
uniform float uFade;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 c = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloom;
  vec2 d = vUv - 0.5;
  c *= mix(1.0, smoothstep(0.85, 0.2, length(d * vec2(1.1, 1.0))), uVignette);
  c *= uFade;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (hash(vUv * 917.0 + uTime) - 0.5) * uGrain;
}
`

export function createPost(renderer: THREE.WebGLRenderer, o: {lowPower: boolean}) {
  const gl = renderer.getContext()
  const half =
    renderer.capabilities.isWebGL2 &&
    (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
  const enabled = !!half
  const levels = o.lowPower ? 4 : 6
  const rtOpts: THREE.RenderTargetOptions = {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  }
  const scene = new THREE.WebGLRenderTarget(1, 1, {...rtOpts, depthBuffer: true, samples: o.lowPower ? 0 : 4})
  const down: THREE.WebGLRenderTarget[] = []
  const up: THREE.WebGLRenderTarget[] = []
  for (let i = 0; i < levels; i++) {
    down.push(new THREE.WebGLRenderTarget(1, 1, rtOpts))
    up.push(new THREE.WebGLRenderTarget(1, 1, rtOpts))
  }
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
  quad.frustumCulled = false
  const fsScene = new THREE.Scene()
  fsScene.add(quad)
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const mk = (frag: string, uniforms: Record<string, THREE.IUniform>, toneMapped = false) => {
    const m = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: FS_VERT,
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
    })
    m.toneMapped = toneMapped
    m.onBeforeCompile = () => {}
    return m
  }
  const downMat = mk(DOWN_FRAG, {
    tSrc: {value: null},
    uTexel: {value: new THREE.Vector2()},
    uPrefilter: {value: 0},
    uThreshold: {value: 1.25},
  })
  const upMat = mk(UP_FRAG, {
    tSrc: {value: null},
    tBase: {value: null},
    uTexel: {value: new THREE.Vector2()},
    uMix: {value: 1},
  })
  const compMat = mk(
    COMP_FRAG,
    {
      tScene: {value: scene.texture},
      tBloom: {value: null},
      uBloom: {value: 0.42},
      uGrain: {value: o.lowPower ? 0 : 0.018},
      uTime: {value: 0},
      uVignette: {value: 0.55},
      uFade: {value: 1},
    },
    true,
  )
  let W = 0,
    H = 0
  function setSize(w: number, h: number): void {
    if (w === W && h === H) return
    W = w
    H = h
    scene.setSize(w, h)
    let lw = Math.max(1, w >> 1),
      lh = Math.max(1, h >> 1)
    for (let i = 0; i < levels; i++) {
      down[i].setSize(lw, lh)
      up[i].setSize(lw, lh)
      lw = Math.max(1, lw >> 1)
      lh = Math.max(1, lh >> 1)
    }
  }
  const blit = (m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void => {
    quad.material = m
    renderer.setRenderTarget(target)
    renderer.render(fsScene, cam)
  }
  function render(s: THREE.Scene, c: THREE.Camera, t: number): void {
    if (!enabled) {
      renderer.setRenderTarget(null)
      renderer.render(s, c)
      return
    }
    renderer.setRenderTarget(scene)
    renderer.render(s, c)
    let src: THREE.Texture = scene.texture
    for (let i = 0; i < levels; i++) {
      downMat.uniforms.tSrc.value = src
      const img = src.image as {width: number; height: number}
      downMat.uniforms.uTexel.value.set(1 / img.width, 1 / img.height)
      downMat.uniforms.uPrefilter.value = i === 0 ? 1 : 0
      blit(downMat, down[i])
      src = down[i].texture
    }
    // 由小往大一级级加回去
    let acc: THREE.Texture = down[levels - 1].texture
    for (let i = levels - 2; i >= 0; i--) {
      upMat.uniforms.tSrc.value = acc
      upMat.uniforms.tBase.value = down[i].texture
      const img = acc.image as {width: number; height: number}
      upMat.uniforms.uTexel.value.set(1 / img.width, 1 / img.height)
      blit(upMat, up[i])
      acc = up[i].texture
    }
    compMat.uniforms.tBloom.value = acc
    compMat.uniforms.uTime.value = t % 100
    blit(compMat, null)
  }
  return {
    enabled,
    setSize,
    render,
    set bloom(v: number) {
      compMat.uniforms.uBloom.value = v
    },
    set fade(v: number) {
      compMat.uniforms.uFade.value = v
    },
    set threshold(v: number) {
      downMat.uniforms.uThreshold.value = v
    },
    dispose(): void {
      scene.dispose()
      for (const r of [...down, ...up]) r.dispose()
      quad.geometry.dispose()
      downMat.dispose()
      upMat.dispose()
      compMat.dispose()
    },
  }
}
