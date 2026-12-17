/**
 * 七彩溶洞的渲染：自建 WebGL 画布（不借主城渲染器），把洞壁、沉积、彩幔、湖水、机关、光束、灯光、后期装起来。
 * 帧由玩法模块 update 驱动（render(dt)），不起自己的循环。
 */
import * as THREE from 'three'
import {floorY} from './cave/field'
import {BEAM_H, COLORS, TARGETS, ZONE_FLOODS, type FloodDef} from './cave/layout'
import {buildCaveGrid, buildCaveMesh, type CaveGrid} from './cave/mesh'
import {createBeams} from './render/beam'
import {buildCurtains} from './render/curtain'
import {buildFormations, type Obstacle} from './render/formations'
import {MAX_BEAMS, MAX_LIGHTS} from './render/glsl'
import {createLightRig, type CaveLight} from './render/lights'
import {createPost} from './render/post'
import {buildProps} from './render/props'
import {rockMaterial} from './render/rock'
import {buildWater} from './render/water'

export type ZoneId = 't-red' | 't-green' | 't-violet' | 'finale'
export type CaveScene = ReturnType<typeof createCaveScene>

interface Zone {
  floods: {l: CaveLight; def: FloodDef; delay: number}[]
  t: number
}

export function createCaveScene(canvas: HTMLCanvasElement, opts: {lowPower: boolean}) {
  const lowPower = opts.lowPower
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    stencil: false,
    powerPreference: 'high-performance',
  })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x020203)
  // 不开 scene.fog：城里 look/atmosphere.ts 全局换了 fog chunk；洞里的雾和光晕都在自己的着色器里算
  const camera = new THREE.PerspectiveCamera(60, 1, 0.08, 140)

  const maxLights = lowPower ? MAX_LIGHTS.low : MAX_LIGHTS.high
  const rig = createLightRig(maxLights)
  const U = rig.uniforms
  const matOpts = {maxLights, maxBeams: MAX_BEAMS}

  // ── 洞体 ──
  const grid: CaveGrid = buildCaveGrid()
  const cm = buildCaveMesh(grid)
  const caveGeo = new THREE.BufferGeometry()
  caveGeo.setAttribute('position', new THREE.BufferAttribute(cm.positions, 3))
  caveGeo.setAttribute('normal', new THREE.BufferAttribute(cm.normals, 3))
  caveGeo.setAttribute('aAO', new THREE.BufferAttribute(cm.ao, 1))
  caveGeo.setIndex(new THREE.BufferAttribute(cm.indices, 1))
  caveGeo.computeBoundingSphere()
  const caveMat = rockMaterial(U, {...matOpts, kind: 'wall', detail: !lowPower, ao: true})
  const cave = new THREE.Mesh(caveGeo, caveMat)
  cave.frustumCulled = false
  scene.add(cave)

  const formations = buildFormations(U, {...matOpts, detail: !lowPower, lowPower})
  scene.add(formations.group)
  const curtains = buildCurtains(U, matOpts)
  scene.add(curtains.group)
  const water = buildWater(U, matOpts)
  scene.add(water.group)
  const props = buildProps(U, {...matOpts, lowPower})
  scene.add(props.group)
  const beams = createBeams(U, MAX_BEAMS)
  scene.add(beams.group)

  // ── 灯 ──
  // 洞口天光、天窗、光台：一直亮着；灯芯、各灯区泛光：点亮后依次开
  rig.add([0, 3.4, -49.2], [0.72, 0.84, 1.0], 1.9, 12, 0.5)
  rig.add([0, 0.9, -40], [0.6, 0.72, 0.85], 1.4, 10)
  rig.add([0.4, 8, -6.3], [0.78, 0.87, 1.0], 3.4, 14).halo = false
  // 天窗光打到大厅四壁的一点反光：一进大厅就看得出洞有多大
  rig.add([0, 10, 6], [0.62, 0.7, 0.86], 0.55, 28).halo = false
  const srcLight = rig.add([0, floorY(0, -6) + BEAM_H, -5.6], [1, 0.78, 0.5], 1.8, 7)
  const targetLights = TARGETS.map(t => {
    const c = COLORS[t.color]
    return rig.add([t.p[0], floorY(t.p[0], t.p[1]) + BEAM_H + 0.2, t.p[1]], c, 5, 10, 0, 0)
  })
  const zones = new Map<ZoneId, Zone>()
  for (const id of ['t-red', 't-green', 't-violet', 'finale'] as const) {
    const floods = ZONE_FLOODS[id].map((def, i) => ({
      l: rig.add(def.p, def.color, def.intensity, def.r, def.up, 0),
      def,
      delay: 0.25 + i * 0.42,
    }))
    zones.set(id, {floods, t: -1})
  }

  /** 点亮一个灯区：泛光按顺序一盏盏起，起的时候像老灯丝一样闪两下 */
  function lightZone(id: ZoneId, instant = false): void {
    const z = zones.get(id)
    if (!z || z.t >= 0) return
    z.t = instant ? 99 : 0
    const ti = TARGETS.findIndex(t => t.id === id)
    if (ti >= 0) {
      if (instant) targetLights[ti].on = 1
      litTarget[ti] = instant ? 1 : Math.max(litTarget[ti], 0.001)
    }
  }
  const litTarget = TARGETS.map(() => 0)
  const hintTarget = TARGETS.map(() => 0)

  function zoneUpdate(dt: number, time: number): void {
    for (const [id, z] of zones) {
      if (z.t < 0) continue
      z.t += dt
      for (const f of z.floods) {
        const k = z.t - f.delay
        if (k <= 0) {
          f.l.on = 0
          continue
        }
        // 前 0.35 s 闪烁着起来
        const flick = k < 0.35 ? (Math.sin(k * 70) > 0.1 ? 1 : 0.25) : 1
        f.l.on = Math.min(1, k / 0.6) * flick
        if (id === 'finale') {
          // 终章：七彩慢慢转
          const hue = (time * 0.05 + f.delay * 0.37) % 1
          f.l.color.setHSL(hue, 0.85, 0.55).multiplyScalar(1.4)
        }
      }
    }
    TARGETS.forEach((_, i) => {
      if (litTarget[i] > 0 && litTarget[i] < 1) litTarget[i] = Math.min(1, litTarget[i] + dt * 1.6)
      targetLights[i].on = litTarget[i]
      props.setTarget(i, litTarget[i], hintTarget[i] * (0.6 + 0.4 * Math.sin(time * 2.2 + i)))
    })
    // 光台随天窗光微微呼吸
    srcLight.on = 0.85 + Math.sin(time * 1.3) * 0.08
  }

  // ── 后期与尺寸 ──
  const post = createPost(renderer, {lowPower})
  let W = 0,
    H = 0
  function resize(): void {
    const w = canvas.clientWidth || innerWidth,
      h = canvas.clientHeight || innerHeight
    if (w === W && h === H) return
    W = w
    H = h
    const budget = Math.sqrt((lowPower ? 0.95e6 : 2.3e6) / (w * h))
    renderer.setPixelRatio(Math.max(0.7, Math.min(devicePixelRatio || 1, 2, budget)))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    const buf = renderer.getDrawingBufferSize(new THREE.Vector2())
    post.setSize(buf.x, buf.y)
  }
  resize()

  let time = 0
  const lampPos = new THREE.Vector3(0, -100, 0)
  let lampK = 0
  function render(dt: number): void {
    time += dt
    resize()
    U.rdTime.value = time
    zoneUpdate(dt, time)
    // 提灯：火苗一样轻微闪
    const flick = 0.92 + Math.sin(time * 9.1) * 0.035 + Math.sin(time * 23.7) * 0.025
    U.rdLamp.value.set(lampPos.x, lampPos.y, lampPos.z, 7.5)
    U.rdLampC.value.setRGB(1.0, 0.6, 0.28).multiplyScalar(1.15 * lampK * flick)
    beams.update(dt)
    water.update(time)
    rig.pack(camera.position)
    post.render(scene, camera, time)
  }

  /** 某点的灯光情况（给卡通人物调色用）：最亮那盏的方向、颜色，总亮度 */
  const probeDir = new THREE.Vector3()
  const probeCol = new THREE.Color()
  function probe(p: THREE.Vector3): {dir: THREE.Vector3; color: THREE.Color; level: number} {
    let best = 0
    let total = 0
    probeCol.setRGB(0, 0, 0)
    for (const l of rig.lights) {
      const e = l.intensity * l.on
      if (e < 0.01) continue
      const d = l.p.distanceTo(p)
      if (d > l.r) continue
      const x = 1 - (d / l.r) ** 4
      const s = (e * x * x) / (1 + 0.16 * d * d)
      total += s
      probeCol.r += l.color.r * s
      probeCol.g += l.color.g * s
      probeCol.b += l.color.b * s
      if (s > best) {
        best = s
        probeDir.copy(l.p).sub(p).normalize()
      }
    }
    if (total > 0) probeCol.multiplyScalar(1 / total)
    return {dir: probeDir, color: probeCol, level: total}
  }

  return {
    renderer,
    scene,
    camera,
    grid,
    obstacles: formations.obstacles as readonly Obstacle[],
    get size() {
      return {w: W, h: H}
    },
    get time() {
      return time
    },
    meshStats: {verts: cm.positions.length / 3, tris: cm.indices.length / 3, gridMs: grid.ms, meshMs: cm.ms},
    setLamp(p: THREE.Vector3, k: number): void {
      lampPos.copy(p)
      lampK = k
    },
    setMirror: props.setMirror,
    setBeam: beams.set,
    get beamReveal() {
      return beams.reveal
    },
    get beamTotal() {
      return beams.total
    },
    lightZone,
    /** 灯芯提示：照到它的光颜色对了就微微亮 */
    hintTarget(i: number, k: number): void {
      hintTarget[i] = k
    },
    setSky: props.setSky,
    set exposure(v: number) {
      renderer.toneMappingExposure = v
    },
    set fade(v: number) {
      post.fade = v
    },
    set bloom(v: number) {
      post.bloom = v
    },
    probe,
    render,
    /** 进洞前把所有着色器编好，免得第一眼卡一下 */
    async compile(): Promise<void> {
      resize()
      rig.pack(camera.position)
      await renderer.compileAsync(scene, camera)
    },
    dispose(): void {
      caveGeo.dispose()
      caveMat.dispose()
      formations.dispose()
      curtains.dispose()
      water.dispose()
      props.dispose()
      beams.dispose()
      post.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
