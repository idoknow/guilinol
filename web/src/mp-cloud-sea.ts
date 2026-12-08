import * as THREE from 'three'
import {atmo, env} from './look/time'

// 「上云」镜头的云海（联机进场 mp-arrival.ts、打车过场 taxi-ride/sky.ts 用）：两层水平噪声云面压在山腰，峰林从云里露出来（深度测试自然遮住）。
// 噪声按世界坐标取，云面每帧水平跟着相机走，飞过时云有视差、不会跟着镜头滑。只在等待和俯冲期间挂在场景里，
// 收回时 dispose，平时的 3D 云场（look/clouds.ts）不受影响。配色跟 env.cloudLit / cloudShade / horizon，夜里留一点月光底色。

const SIZE = 16000
const LAYERS = [
  {lift: 0, scale: 1 / 900, cover: 0.6, thickCover: 0.92, seed: 0, alpha: 1},
  {lift: 80, scale: 1 / 520, cover: 0.34, thickCover: 0.58, seed: 17.3, alpha: 0.85},
]

const vertexShader = `
  varying vec3 vWorld;
  void main(){
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`

const fragmentShader = `
  uniform vec3 uLit, uShade, uHorizon, uSun;
  uniform float uTime, uScale, uCover, uSeed, uAlpha, uOpacity, uNight;
  varying vec3 vWorld;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p){
    float v = 0.0, a = 0.5;
    for(int i = 0; i < 5; i++){ v += a * noise(p); p = p * 2.03 + vec2(11.7, 5.3); a *= 0.5; }
    return v;
  }
  void main(){
    vec2 p = vWorld.xz * uScale + vec2(uSeed, uSeed * 0.61) + vec2(uTime * 0.006, uTime * 0.0025);
    float n = fbm(p);
    float density = smoothstep(1.0 - uCover - 0.04, 1.0 - uCover + 0.1, n);
    if (density < 0.01) discard;
    // 假法线：顺着太阳方向错开一点再取一次，朝阳的一侧亮、背光的一侧暗，云海才有起伏
    vec2 toSun = normalize(uSun.xz + vec2(1e-4));
    float lit = clamp(0.5 + (n - fbm(p + toSun * 0.06)) * 9.0, 0.0, 1.0);
    // 云团中心厚、边缘薄：厚处亮、薄边透一点底色
    float body = smoothstep(1.0 - uCover, 1.0 - uCover + 0.3, n);
    vec3 col = mix(uShade, uLit, clamp(lit * 0.75 + body * 0.4, 0.0, 1.0));
    // 夜里按月光提亮成冷灰蓝，不至于成一片黑
    col = mix(col, mix(vec3(0.2, 0.23, 0.32), vec3(0.42, 0.46, 0.58), lit * 0.6 + body * 0.4), uNight * 0.85);
    // 远处融进天际线
    float dist = length(vWorld.xz - cameraPosition.xz);
    float haze = smoothstep(2200.0, 7600.0, dist);
    col = mix(col, uHorizon, haze * 0.8);
    float alpha = density * uAlpha * uOpacity * (1.0 - smoothstep(5200.0, 7800.0, dist));
    gl_FragColor = vec4(col, alpha);
  }`

export function createCloudSea(scene: THREE.Scene) {
  const group = new THREE.Group()
  group.name = 'mp-cloud-sea'
  const geometry = new THREE.PlaneGeometry(SIZE, SIZE, 1, 1).rotateX(-Math.PI / 2)
  const shared = {
    uTime: atmo.uTime,
    uSun: atmo.uSun,
    uNight: atmo.uNight,
    uLit: {value: env.cloudLit.clone()},
    uShade: {value: env.cloudShade.clone()},
    uHorizon: {value: env.horizon.clone()},
    uOpacity: {value: 0},
  }
  const materials = LAYERS.map((layer, index) => {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uScale: {value: layer.scale},
        uCover: {value: layer.cover},
        uSeed: {value: layer.seed},
        uAlpha: {value: layer.alpha},
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.y = layer.lift
    mesh.frustumCulled = false
    mesh.renderOrder = 2 + index
    group.add(mesh)
    return material
  })
  scene.add(group)
  scene.updateMatrixWorld()

  return {
    /** 每帧：云面高度、跟随相机、淡入淡出（0..1）；thick（0..1）把云缝补满，穿城赶路时地面整个遮住。 */
    update(camera: THREE.Camera, seaY: number, opacity: number, thick = 0) {
      group.position.set(camera.position.x, seaY, camera.position.z)
      group.updateMatrixWorld(true)
      group.visible = opacity > 0.002
      shared.uOpacity.value = opacity
      for (const [index, material] of materials.entries())
        material.uniforms.uCover.value = THREE.MathUtils.lerp(LAYERS[index].cover, LAYERS[index].thickCover, thick)
      shared.uLit.value.copy(env.cloudLit)
      shared.uShade.value.copy(env.cloudShade)
      shared.uHorizon.value.copy(env.horizon)
    },
    dispose() {
      group.removeFromParent()
      geometry.dispose()
      for (const material of materials) material.dispose()
    },
  }
}

export type CloudSea = ReturnType<typeof createCloudSea>
