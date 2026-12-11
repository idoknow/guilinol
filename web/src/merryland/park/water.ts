/**
 * 园区水面：烟波灵湖 / 双内湾 / 峡谷河道 / 月老阁内湖共用一块 y = WATER_Y 的平面。
 *
 * 独立平面镜像（不复用 look/water.ts，零触碰主城漓江的共享 waterMaterial / 贴图）：
 * - 镜像相机只渲染 REFLECT_LAYER（天空、地形、群峰、建筑、树、光晕），斜裁剪平面切掉水下几何；
 * - 半分辨率 HalfFloat RT；水面按菲涅尔混合倒影与深浅水色（岸距纹理 = terrainCache 有向岸距），叠太阳高光与细波纹；
 * - dispose()：先把 RT 贴图从 uniform 里摘掉（避免 disposeTree 只释放 texture 不释放 framebuffer），再 rt.dispose()，零泄漏。
 */
import * as THREE from 'three'
import { atmo, env } from '../../look/time'
import { MLD_PARK_Y } from '../contract.ts'
import { REFLECT_BRIDGE_LAYER, REFLECT_LAYER, REFLECT_LEAN_LAYER } from './build.ts'
import { GRID, WATER_Y, coarseLines, inFineGrid, surfaceAt, terrainCache } from './terrain.ts'
import { GATE_NDC_X, GATE_NDC_Y, MIRROR_MIN_HITS, MIRROR_NEAR_M, rayHitsWater, stepMirrorWeight } from './water-gate.ts'

const JADE = new THREE.Color(0x3f7f6c)
const DEEP = new THREE.Color(0x1d4a4a)

export interface ParkWater {
  readonly mesh: THREE.Mesh
  /** 自有 GPU 资源（R2b：入园区资源账本；释放仍走 dispose()，账本重复 dispose 无害）。 */
  readonly resources: { readonly renderTarget: THREE.WebGLRenderTarget; readonly textures: readonly THREE.Texture[] }
  /** 镜像 RT 字节数（预算核对）。 */
  textureBytes(): number
  /**
   * 先于主相机渲染倒影；返回本次 draw call 数。enabled = false（移动档）时不画，水面退回天色反射。
   * level（帧预算让位，core/pass-yield.ts）：0 全量 REFLECT_LAYER；1 天际线层 + 桥梁镜像；2 只天际线层。
   */
  /** photoPx（拍票根出片，12-09）：本次跳过门控按满权重画、倒影贴图用给定尺寸。 */
  renderMirror(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, enabled?: boolean, level?: 0 | 1 | 2, photoPx?: readonly [number, number]): number
  /** 出片后：平时不画倒影（live = false，移动档）就释放倒影贴图显存（下次用到时自动重建）。 */
  trimMirror?(live: boolean): void
  update(night: number): void
  /** 可选氛围滤镜水面色偏与烟花全彩波光倒影增益（festival-mood.ts 用，默认未启用时零影响）。 */
  setMoodTint?(sky: THREE.Color, glint: number, lampGlow: number, shallow?: THREE.Color, deep?: THREE.Color, fireworkRefl?: number): void
  /** 释放 RT 与岸距纹理（网格 / 材质随 disposeTree）。返回释放的贴图数。 */
  dispose(): number
}

function depthTexture(): THREE.DataTexture {
  const { sdf } = terrainCache()
  const { nx, nz } = GRID
  const data = new Uint8Array(nx * nz * 4)
  for (let k = 0; k < nx * nz; k++) {
    const d = sdf[k] < 0 ? Math.min(1, -sdf[k] / 8) : 0
    const v = Math.round(255 * d * d * (3 - 2 * d))
    data[k * 4] = v
    data[k * 4 + 1] = v
    data[k * 4 + 2] = v
    data[k * 4 + 3] = 255
  }
  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.colorSpace = THREE.NoColorSpace
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

/**
 * 水面网格：细网格整块 + 外圈粗网格里沾水的格子（按行并段）。只铺细网格时园外灵湖是粗网格留的洞，
 * 塔顶朝园外看透出天色浅蓝块（12-10）；粗网格湖底压在水下（landscape.ts buildCoarseRing），岸线由这块水面切出。
 */
function waterGeometry(): THREE.BufferGeometry {
  const rects: number[][] = [[GRID.x0, GRID.z0, GRID.x0 + (GRID.nx - 1) * GRID.step, GRID.z0 + (GRID.nz - 1) * GRID.step]]
  const xs = coarseLines('x')
  const zs = coarseLines('z')
  const wet = (i: number, j: number) => surfaceAt(xs[i], zs[j]) === 'water'
  for (let j = 0; j + 1 < zs.length; j++) {
    let run = -1
    for (let i = 0; i < xs.length; i++) {
      const on = i + 1 < xs.length && !(inFineGrid(xs[i], zs[j]) && inFineGrid(xs[i + 1], zs[j + 1])) && (wet(i, j) || wet(i + 1, j) || wet(i, j + 1) || wet(i + 1, j + 1))
      if (on && run < 0) run = i
      if (!on && run >= 0) {
        rects.push([xs[run], zs[j], xs[i], zs[j + 1]])
        run = -1
      }
    }
  }
  const pos = new Float32Array(rects.length * 18)
  rects.forEach(([x0, z0, x1, z1], k) => pos.set([x0, WATER_Y, z0, x0, WATER_Y, z1, x1, WATER_Y, z0, x1, WATER_Y, z0, x0, WATER_Y, z1, x1, WATER_Y, z1], k * 18))
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, q) => (q % 3 === 1 ? 1 : 0)), 3))
  return geo
}

export function createWater(root: THREE.Group): ParkWater {
  const geo = waterGeometry()

  const rt = new THREE.WebGLRenderTarget(512, 288, { type: THREE.HalfFloatType, depthBuffer: true })
  rt.texture.name = 'mld-mirror'
  rt.texture.generateMipmaps = false
  const depth = depthTexture()
  const texMat = new THREE.Matrix4()

  const uniforms = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    ...atmo,
    uTime: atmo.uTime,
    uSun: atmo.uSun,
    uSunColor: atmo.uSunColor,
    uMirror: { value: rt.texture as THREE.Texture | null },
    uHasMirror: { value: 0 },
    uDepth: { value: depth as THREE.Texture | null },
    // 节点 i 落在纹素中心：u = (x − x0 + step/2) / (step · nx)。
    uDepthRect: { value: new THREE.Vector4(GRID.x0 - GRID.step / 2, GRID.z0 - GRID.step / 2, 1 / (GRID.step * GRID.nx), 1 / (GRID.step * GRID.nz)) },
    uTexMat: { value: texMat },
    uDeep: { value: new THREE.Color() },
    uShallow: { value: new THREE.Color() },
    uSky: { value: new THREE.Color() },
    uGlint: { value: 1 },
    /** 黄昏 / 夜间暖光倒影增益（只放大倒影里亮且偏暖的像素，色相取 uMirror 原色）。 */
    uLampGlow: { value: 0 },
    /** 氛围模式全彩烟花/气球/追光灯拉丝倒影增益（默认 0，基线零变化）。 */
    uFireworkRefl: { value: 0 },
  }
  const mat = new THREE.ShaderMaterial({
    name: 'mld-water',
    fog: true,
    uniforms,
    vertexShader: /* glsl */ `
      uniform mat4 uTexMat;
      varying vec4 vMirror;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec3 transformed = position;
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vWorld = wp.xyz;
        vMirror = uTexMat * wp;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMirror;
      uniform sampler2D uDepth;
      uniform vec4 uDepthRect;
      uniform float uHasMirror, uTime, uGlint, uLampGlow, uFireworkRefl;
      uniform vec3 uDeep, uShallow, uSky, uSun, uSunColor;
      varying vec4 vMirror;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      float wH2( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
      float wNoise( vec2 p ) {
        vec2 i = floor( p );
        vec2 f = fract( p );
        vec2 u = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( wH2( i ), wH2( i + vec2( 1.0, 0.0 ) ), u.x ), mix( wH2( i + vec2( 0.0, 1.0 ) ), wH2( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
      }
      void main() {
        vec2 p = vWorld.xz;
        float t = uTime;
        vec2 g = vec2(0.0);
        g += vec2(0.8, 0.6) * cos(dot(p, vec2(0.8, 0.6)) * 0.9 + t * 1.1) * 0.03;
        g += vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.5, 0.86)) * 1.7 + t * 1.6) * 0.02;
        g += vec2(0.2, -0.98) * cos(dot(p, vec2(0.2, -0.98)) * 3.1 + t * 2.3) * 0.012;
        g += vec2(-0.93, -0.36) * cos(dot(p, vec2(-0.93, -0.36)) * 5.3 + t * 3.1) * 0.007;
        vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 toCam = cameraPosition - vWorld;
        float dist = length(toCam);
        vec3 V = toCam / dist;
        float cosT = clamp(dot(n, V), 0.0, 1.0);
        // M5 菲涅尔 2.0：远看掠射 → 近全反射平滑如镜；近看垂直 → 低反射透翡翠水色清澈见底
        float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
        // 细网格外（园外灵湖）岸距贴图取不到：出界 24 m 内渐变成深水色，不把贴图边缘一行拉成条纹
        vec2 duv = (p - uDepthRect.xy) * uDepthRect.zw;
        vec2 outM = max(-duv, duv - 1.0) / uDepthRect.zw;
        float depth = mix(texture2D(uDepth, duv).r, 1.0, smoothstep(0.0, 24.0, max(outM.x, outM.y)));
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 0.9, depth));
        vec2 muv = vMirror.xy / vMirror.w + n.xz * (0.03 / (1.0 + dist * 0.01));
        vec3 reflRaw = mix(uSky, texture2D(uMirror, clamp(muv, 0.001, 0.999)).rgb, uHasMirror);
        // 软压缩高亮度倒影（避免近岸喷泉叠加粒子把湖面洗成死白团，同时保住粉金烟花饱和度）
        vec3 refl = reflRaw / (vec3(1.0) + max(vec3(0.0), reflRaw - vec3(0.55)) * 0.85);
        float rw = clamp(fres * 0.96 + 0.05, 0.0, 0.985);
        vec3 col = mix(body, refl, rw);
        // 暖光倒影：亮度高 + 偏暖（R > B）的倒影像素按原色加亮，补足近垂直视角下 Fresnel 过低的灯笼 / 窗光倒影。
        float lum = dot(refl, vec3(0.299, 0.587, 0.114));
        float warm = clamp((refl.r - refl.b) * 2.5 + 0.25, 0.0, 1.0);
        col += refl * smoothstep(0.28, 0.85, lum) * warm * uLampGlow * (1.0 - rw) * uHasMirror;
        // 1000× 液态黄金/全彩波光倒影（仅氛围模式激活）：纵向波纹拉丝采样 + 柔和限幅，浓烈粉金但湖心绝不炸白。
        if (uFireworkRefl > 0.001 && uHasMirror > 0.01) {
          vec2 rip = vec2(n.x * 0.018, 0.015);
          vec3 rA = texture2D(uMirror, clamp(muv + rip, 0.001, 0.999)).rgb;
          vec3 rB = texture2D(uMirror, clamp(muv - rip, 0.001, 0.999)).rgb;
          vec3 streakRaw = max(reflRaw, max(rA, rB) * 0.85);
          vec3 streak = streakRaw / (vec3(1.0) + streakRaw * 0.65);
          float peakC = max(streak.r, max(streak.g, streak.b));
          float vivid = smoothstep(0.16, 0.58, peakC);
          float sh = 0.78 + 0.22 * sin(p.x * 2.2 + p.y * 1.8 + t * 3.6);
          vec3 reflGlow = streak * vivid * uFireworkRefl * (0.24 + 0.36 * (1.0 - rw)) * sh * uHasMirror;
          col += reflGlow / (vec3(1.0) + col * 1.6 + reflGlow * 1.1);
        }
        vec3 H = normalize(normalize(uSun + vec3(0.0, 1e-4, 0.0)) + V);
        col += uSunColor * pow(max(dot(n, H), 0.0), 260.0) * 2.4 * uGlint * step(0.0, uSun.y);
        col = mix(col, uShallow * 1.15, smoothstep(0.1, 0.0, depth) * 0.22);
        // M5 岸浪 2.0：uDepth 浅水近岸白色泡沫边（噪声碎边）+ 周期推进的水波拍岸线，夜里随天光收暗。
        float fn1 = wNoise(p * 1.9 + vec2(t * 0.22, t * 0.13));
        float fn2 = wNoise(p * 4.7 - vec2(t * 0.31, t * 0.17));
        float foamEdge = smoothstep(0.10, 0.015, depth + (fn1 - 0.5) * 0.045);
        float lap = sin(t * 0.9 - depth * 46.0 + fn1 * 5.0);
        float lapLine = smoothstep(0.45, 0.95, lap) * smoothstep(0.24, 0.03, depth);
        float foam = clamp(foamEdge * (0.45 + 0.55 * fn2) + lapLine * 0.45 * fn2, 0.0, 1.0);
        col = mix(col, vec3(0.93, 0.98, 0.97), foam * 0.6 * (0.35 + 0.65 * uGlint));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  }) as THREE.ShaderMaterial

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-water'
  mesh.renderOrder = 1
  mesh.receiveShadow = false
  root.add(mesh)

  // 遮挡查询：主相机画水面时有没有像素过深度测试。水面 renderOrder = 1 排在不透明物体之后，
  // 深度里已有门楼 / 建筑——射线采样只认地形，水被整片楼挡住时会误判「看得见水」。结果异步，晚 1–3 帧。
  let gl2: WebGL2RenderingContext | null = null
  let query: WebGLQuery | null = null
  let mainCam: THREE.Camera | null = null
  let queryOpen = false
  let queryPending = false
  let waterPix = true
  let frameNo = 0
  let drawnFrame = 0
  mesh.onBeforeRender = (_r, _s, camera) => {
    if (camera !== mainCam) return
    drawnFrame = frameNo
    if (!gl2 || !query || queryPending) return
    gl2.beginQuery(gl2.ANY_SAMPLES_PASSED_CONSERVATIVE, query)
    queryOpen = true
  }
  mesh.onAfterRender = () => {
    if (!queryOpen || !gl2) return
    gl2.endQuery(gl2.ANY_SAMPLES_PASSED_CONSERVATIVE)
    queryOpen = false
    queryPending = true
  }
  /** 读回上一次查询；主画面连续 3 帧没画水（整片在视锥外）也算看不见。WebGL1 / 无查询时恒 true。 */
  const pollWaterPix = (renderer: THREE.WebGLRenderer): boolean => {
    if (!gl2 && !query) {
      const ctx = renderer.getContext()
      if (typeof WebGL2RenderingContext !== 'undefined' && ctx instanceof WebGL2RenderingContext) {
        gl2 = ctx
        query = ctx.createQuery()
      }
    }
    if (gl2 && query && queryPending && gl2.getQueryParameter(query, gl2.QUERY_RESULT_AVAILABLE)) {
      waterPix = !!gl2.getQueryParameter(query, gl2.QUERY_RESULT)
      queryPending = false
    }
    const culled = frameNo - drawnFrame > 2
    frameNo++
    return !culled && waterPix
  }

  const mirrorCam = new THREE.PerspectiveCamera()
  mirrorCam.layers.set(REFLECT_LAYER)
  const planeY = MLD_PARK_Y + WATER_Y
  const normal = new THREE.Vector3(0, 1, 0)
  const planePoint = new THREE.Vector3(0, planeY, 0)
  const camPos = new THREE.Vector3()
  const lookAt = new THREE.Vector3()
  const target = new THREE.Vector3()
  const rot = new THREE.Matrix4()
  const plane = new THREE.Plane()
  const clip = new THREE.Vector4()
  const q = new THREE.Vector4()
  const size = new THREE.Vector2()
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
  let disposed = false
  // 倒影门控：画面里水太少（被山坡 / 堤岸挡住、背对湖面、只露一条水缝）就不画镜像 pass；
  // 看见过水后保持 0.6 s 防边缘闪烁，开关按 MIRROR_FADE_S 渐变（uHasMirror 是权重不是开关）。
  const toLocal = new THREE.Matrix4()
  const ro = new THREE.Vector3()
  const rd = new THREE.Vector3()
  let waterSeenAt = -Infinity
  let mirrorW = 0
  let mirrorAt = -Infinity
  /** 落水采样数，数到 MIRROR_MIN_HITS 即停。 */
  const waterHits = (camera: THREE.PerspectiveCamera): number => {
    root.updateWorldMatrix(true, false)
    toLocal.copy(root.matrixWorld).invert()
    ro.copy(camPos).applyMatrix4(toLocal)
    const maxT = Math.min(camera.far, MIRROR_NEAR_M)
    let hits = 0
    for (const ny of GATE_NDC_Y) {
      for (const nx of GATE_NDC_X) {
        rd.set(nx, ny, 0.5).unproject(camera).applyMatrix4(toLocal).sub(ro).normalize()
        if (rayHitsWater(ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, maxT) && ++hits >= MIRROR_MIN_HITS) return hits
      }
    }
    return hits
  }

  return {
    mesh,
    resources: { renderTarget: rt, textures: [rt.texture, depth] },
    textureBytes: () => rt.width * rt.height * (8 + 4) + GRID.nx * GRID.nz * 4,
    renderMirror(renderer, scene, camera, enabled = true, level = 0, photoPx) {
      if (disposed) return 0
      camPos.setFromMatrixPosition(camera.matrixWorld)
      if (!enabled || camPos.y <= planeY + 0.02) {
        mirrorW = 0
        uniforms.uHasMirror.value = 0
        return 0
      }
      const now = performance.now()
      mainCam = camera
      if (photoPx) {
        // 出片：各块同一口径（满权重），门控与渐变状态不动
        uniforms.uHasMirror.value = 1
      } else {
        const dt = Math.min(0.1, Math.max(0, (now - mirrorAt) / 1000))
        mirrorAt = now
        if (pollWaterPix(renderer) && waterHits(camera) >= MIRROR_MIN_HITS) waterSeenAt = now
        mirrorW = stepMirrorWeight(mirrorW, now - waterSeenAt <= 600, dt)
        uniforms.uHasMirror.value = mirrorW
        if (mirrorW <= 0) return 0
      }
      renderer.getDrawingBufferSize(size)
      const rw = photoPx ? Math.max(256, photoPx[0]) : Math.max(256, Math.round(size.x * 0.5))
      const rh = photoPx ? Math.max(144, photoPx[1]) : Math.max(144, Math.round(size.y * 0.5))
      if (rt.width !== rw || rt.height !== rh) rt.setSize(rw, rh)

      // 反射相机：位置 / 视线 / up 关于水面镜像。
      mirrorCam.position.set(camPos.x, 2 * planeY - camPos.y, camPos.z)
      rot.extractRotation(camera.matrixWorld)
      lookAt.set(0, 0, -1).applyMatrix4(rot).add(camPos)
      target.set(lookAt.x, 2 * planeY - lookAt.y, lookAt.z)
      mirrorCam.up.set(0, 1, 0).applyMatrix4(rot)
      mirrorCam.up.y = -mirrorCam.up.y
      mirrorCam.lookAt(target)
      mirrorCam.layers.set(level === 0 ? REFLECT_LAYER : REFLECT_LEAN_LAYER)
      if (level === 1) mirrorCam.layers.enable(REFLECT_BRIDGE_LAYER)
      mirrorCam.near = camera.near
      mirrorCam.far = camera.far
      mirrorCam.updateMatrixWorld()
      mirrorCam.projectionMatrix.copy(camera.projectionMatrix)
      mirrorCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse)

      texMat.copy(bias).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse)

      // 斜裁剪近平面 = 水面（Lengyel）。
      plane.setFromNormalAndCoplanarPoint(normal, planePoint).applyMatrix4(mirrorCam.matrixWorldInverse)
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
      const pm = mirrorCam.projectionMatrix.elements
      q.x = (Math.sign(clip.x) + pm[8]) / pm[0]
      q.y = (Math.sign(clip.y) + pm[9]) / pm[5]
      q.z = -1
      q.w = (1 + pm[10]) / pm[14]
      clip.multiplyScalar(2 / clip.dot(q))
      pm[2] = clip.x
      pm[6] = clip.y
      pm[10] = clip.z + 1 - 0.003
      pm[14] = clip.w

      const prevTarget = renderer.getRenderTarget()
      const prevXr = renderer.xr.enabled
      const prevAuto = renderer.shadowMap.autoUpdate
      const prevNeeds = renderer.shadowMap.needsUpdate
      renderer.xr.enabled = false
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = false
      mesh.visible = false
      renderer.setRenderTarget(rt)
      renderer.state.buffers.depth.setMask(true)
      if (renderer.autoClear === false) renderer.clear()
      const before = renderer.info.autoReset ? 0 : renderer.info.render.calls
      renderer.render(scene, mirrorCam)
      const calls = renderer.info.render.calls - before
      mesh.visible = true
      renderer.setRenderTarget(prevTarget)
      renderer.xr.enabled = prevXr
      renderer.shadowMap.autoUpdate = prevAuto
      renderer.shadowMap.needsUpdate = prevNeeds
      return calls
    },
    trimMirror(live) {
      uniforms.uHasMirror.value = mirrorW
      if (!live && !disposed) rt.dispose()
    },
    update(night) {
      uniforms.uShallow.value.copy(env.water).lerp(JADE, 0.5 * (1 - night * 0.7))
      uniforms.uDeep.value.copy(env.water).multiplyScalar(0.62).lerp(DEEP, 0.35 * (1 - night * 0.7))
      uniforms.uSky.value.copy(env.horizon)
      uniforms.uGlint.value = 1 - Math.min(1, night * 1.4)
      uniforms.uLampGlow.value = Math.min(1, Math.max(0, (night - 0.15) / 0.6)) * 1.3
      uniforms.uFireworkRefl.value = 0
    },
    setMoodTint(sky, glint, lampGlow, shallow, deep, fireworkRefl = 0) {
      uniforms.uSky.value.copy(sky)
      uniforms.uGlint.value = glint
      uniforms.uLampGlow.value = lampGlow
      uniforms.uFireworkRefl.value = fireworkRefl
      if (shallow) uniforms.uShallow.value.copy(shallow)
      if (deep) uniforms.uDeep.value.copy(deep)
    },
    dispose() {
      if (disposed) return 0
      disposed = true
      mesh.onBeforeRender = () => {}
      mesh.onAfterRender = () => {}
      if (gl2 && query) {
        if (queryOpen) gl2.endQuery(gl2.ANY_SAMPLES_PASSED_CONSERVATIVE)
        gl2.deleteQuery(query)
      }
      query = null
      uniforms.uMirror.value = null
      uniforms.uDepth.value = null
      rt.dispose()
      depth.dispose()
      return 2
    },
  }
}
