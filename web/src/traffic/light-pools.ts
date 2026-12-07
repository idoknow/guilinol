import * as THREE from 'three'
import {atmo} from '../look/time'

// IDOK-1042 车流夜间地面光池：一个共享 InstancedMesh（每个光池 2 个三角形），0 个动态光源。
// 相机 95 m 内的车（含路口排队等灯的车）：汽车车头前是 3.5 m × 8.5 m 的暖白宽光扇（左右两灯从保险杠处
// 约 ±0.56 m 起步、高斯宽度随距离线性放大，车前 1.5–2 m 处交汇成一片，无中缝），两轮车是 1.9 m 宽的
// 单灯冷白光扇（近窄远宽），车尾一小片高斯红色微映。
// 软衰减、加法混合、强度封顶，不爆白；白天（uNight < 0.08）整块隐藏，不进渲染。

const MAX_VEHICLES = 48,
  RANGE2 = 95 * 95

export interface PoolActor {
  kind: 'car' | 'scooter' | 'person'
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  halfLength?: number
  knock?: unknown
}

export interface TrafficLightPools {
  mesh: THREE.InstancedMesh
  /** Places pools for the vehicles near `camera` (moving or queued); `lag` extrapolates along the heading (s). */
  update(
    actors: readonly PoolActor[],
    camera: THREE.Vector3,
    lag: number,
    groundY?: (index: number) => number | undefined,
  ): void
  clear(): void
}

export function trafficLightPools(scene: THREE.Scene): TrafficLightPools {
  // Unit quad lying on the ground, near edge at local z = 0, reaching forward to z = 1 (uv.y along it).
  const geometry = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateX(Math.PI / 2)
  const material = new THREE.ShaderMaterial({
    uniforms: {uNight: atmo.uNight},
    vertexShader: /* glsl */ `
varying vec2 vUv; varying vec3 vTint;
void main() {
  vUv = uv;
  vTint = vec3(1.);
#ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
}`,
    fragmentShader: /* glsl */ `
uniform float uNight; varying vec2 vUv; varying vec3 vTint;
// One soft headlamp lobe: Gaussian across the beam (sigma in quad-width units).
float lobe(float x, float cx, float sigma) { float d = (x - cx) / sigma; return exp(-.5 * d * d); }
void main() {
  // Tint decodes the pool kind: red (low green) = tail glow; warm (blue < .95) = car twin beams; cool = two-wheeler.
  float rear = step(vTint.g, .45);
  float twin = (1. - rear) * step(vTint.b, .95);
  float y = vUv.y;
  float along = smoothstep(0., .12, y) * (1. - smoothstep(.24, .90, y));
  // Car (3.5 m wide pool): the two lamps start ±0.16 (≈ ±0.56 m) apart at the bumper and drift apart slowly
  // while each lobe widens fast (sigma 0.10 → 0.38), so they overlap into one seamless fan 1.5–2 m ahead:
  // no centre gap, no hard edge. Two-wheeler: one lamp, narrow at the wheel, wide further out.
  float sep = .16 + y * .1, sigma = .10 + y * .28;
  float pair = 1. - (1. - lobe(vUv.x, .5 - sep, sigma)) * (1. - lobe(vUv.x, .5 + sep, sigma));
  float single = lobe(vUv.x, .5, .09 + y * .26);
  float fan = mix(single, pair, twin) * along;
  // Fade to zero before the quad's side edges so no hard rectangle ever shows.
  float edge = smoothstep(0., .14, vUv.x) * smoothstep(1., .86, vUv.x);
  vec2 q = (vUv - .5) * vec2(2.2, 2.);
  float blob = exp(-dot(q, q) * 2.4);
  float a = mix(fan * edge, blob, rear) * smoothstep(.08, .5, uNight);
  gl_FragColor = vec4(vTint * a * mix(.26, .25, rear), 1.);
}`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, MAX_VEHICLES * 2)
  mesh.name = 'traffic-light-pools'
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const warm = new THREE.Color(0xfff1d6),
    cool = new THREE.Color(0xe6f0ff),
    red = new THREE.Color(0xff3a2a)
  for (let i = 0; i < MAX_VEHICLES * 2; i++) mesh.setColorAt(i, warm)
  mesh.count = 0
  mesh.visible = false
  scene.add(mesh)
  const pose = new THREE.Object3D()

  const place = (
    slot: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    width: number,
    length: number,
    color: THREE.Color,
  ) => {
    pose.position.set(x, y, z)
    pose.rotation.set(0, yaw, 0)
    pose.scale.set(width, 1, length)
    pose.updateMatrix()
    mesh.setMatrixAt(slot, pose.matrix)
    mesh.setColorAt(slot, color)
  }

  return {
    mesh,
    update(actors, camera, lag, groundY) {
      mesh.visible = atmo.uNight.value >= 0.08
      if (!mesh.visible) return
      let n = 0
      for (let i = 0; i < actors.length && n < MAX_VEHICLES * 2; i++) {
        const a = actors[i]
        // Cars queued at a red light keep their lamps on; only pedestrians and knocked-over riders are skipped.
        if (a.kind === 'person' || a.knock) continue
        const dx = a.x - camera.x,
          dz = a.z - camera.z
        if (dx * dx + dz * dz > RANGE2) continue
        const car = a.kind === 'car',
          sx = Math.sin(a.yaw),
          cz = Math.cos(a.yaw),
          ahead = a.speed * lag
        const x = a.x + sx * ahead,
          z = a.z + cz * ahead,
          y = (groundY?.(i) ?? a.y) + 0.05
        const half = a.halfLength ?? (car ? 2 : 0.9)
        place(
          n++,
          x + sx * (half - 0.1),
          y,
          z + cz * (half - 0.1),
          a.yaw,
          car ? 3.5 : 1.9,
          car ? 8.5 : 4.5,
          car ? warm : cool,
        )
        place(n++, x - sx * (half + 1.5), y, z - cz * (half + 1.5), a.yaw, car ? 2 : 0.9, 1.6, red)
      }
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
    clear() {
      mesh.count = 0
      mesh.visible = false
    },
  }
}
