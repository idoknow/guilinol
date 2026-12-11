/**
 * 灶台一角：柴火灶、黑铁油茶锅（左嘴右柄）、锅里的东西（油、茶叶姜片、茶泥、茶汤）、
 * 茶槌、铝水壶、滤网、托盘与碗、四只料碗一碟粑粑、柴堆。
 * 静物合成一个网格；会动的（锅、槌、壶、滤网、碗、要塞进灶膛的那根柴）各自一组，由玩法层摆。
 */
import * as THREE from 'three'
import type {Sprinkle} from '../rules'
import {box, cyl, lathe, merge, paint} from './kit'
import {BOWL_R, KETTLE, POT, STOVE, TOPPING_BOWLS, TRAY, TRAY_BOWLS, WOOD} from './layout'

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}`

/** 锅里那一层：油、茶泥、茶汤共用一个着色器，靠 uniform 变 */
export function contentsMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: {value: new THREE.Color(0x2a1a08)},
      uGrain: {value: 0},
      uBoil: {value: 0},
      uFoam: {value: 0},
      uSheen: {value: 0.8},
      uTime: {value: 0},
      uLight: {value: new THREE.Color(1.0, 0.82, 0.62)},
      uSwirl: {value: 0},
    },
    vertexShader: /* glsl */ `
      varying vec2 vP; varying vec3 vV; varying vec3 vN;
      void main() {
        vP = position.xz;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vV = normalize(-mv.xyz);
        vN = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uGrain; uniform float uBoil; uniform float uFoam; uniform float uSheen;
      uniform float uTime; uniform vec3 uLight; uniform float uSwirl;
      varying vec2 vP; varying vec3 vV; varying vec3 vN;
      ${NOISE}
      void main() {
        float r = length(vP);
        float a = atan(vP.y, vP.x) + uSwirl + r * 6.0 * uBoil * sin(uTime * 0.7);
        vec2 q = vec2(cos(a), sin(a)) * r;
        float g = noise(q * 90.0) * 0.6 + noise(q * 260.0) * 0.4;
        vec3 col = uColor * (1.0 - uGrain * 0.45 + g * uGrain * 0.7);
        // 翻滚的泡：细胞噪声里的亮圈
        vec2 bq = q * 11.0 + vec2(0.0, uTime * 0.35);
        vec2 cell = floor(bq); vec2 f = fract(bq);
        float best = 1.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 o = vec2(float(i), float(j));
          vec2 h = vec2(hash(cell + o), hash(cell + o + 3.1));
          vec2 c = o + 0.5 + 0.4 * sin(uTime * (1.5 + h * 2.0) + h * 6.28);
          best = min(best, length(f - c));
        }
        float bubble = smoothstep(0.24, 0.1, best);
        float pop = step(0.55, hash(cell + floor(uTime * 1.3)));
        col += vec3(0.3, 0.26, 0.15) * bubble * uBoil * pop;
        // 锅边一圈细沫：越滚越宽
        col = mix(col, col * 1.35 + vec3(0.06, 0.05, 0.02), smoothstep(0.97 - uBoil * 0.18, 1.0, r) * uBoil);
        // 油花
        float spec = pow(max(0.0, dot(reflect(-vV, vN), normalize(vec3(0.2, 0.9, 0.4)))), 30.0);
        float oil = smoothstep(0.55, 0.8, noise(q * 26.0 + uTime * 0.1));
        col += vec3(1.0, 0.85, 0.6) * spec * uSheen * (0.5 + oil);
        col = mix(col, vec3(0.92, 0.86, 0.72), uFoam * smoothstep(0.3, 0.7, noise(q * 40.0 + uTime)));
        gl_FragColor = vec4(col * uLight, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

/** 锅里的茶叶姜片：不吃场景灯（点光源没阴影，会透过锅壁把叶子照白），按朝上程度自己算明暗 */
export function leafMaterial(light: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {uLight: {value: light}, uScorch: {value: 0}, uWet: {value: 0}},
    vertexShader: /* glsl */ `
      varying vec3 vC; varying float vUp; varying vec3 vV; varying vec3 vN;
      void main() {
        vec4 p = vec4(position, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
          n = mat3(instanceMatrix) * n;
        #endif
        vC = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #endif
        vec3 wn = normalize(mat3(modelMatrix) * n);
        vUp = wn.y;
        vec4 mv = modelViewMatrix * p;
        vV = normalize(-mv.xyz);
        vN = normalize(normalMatrix * n);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight; uniform float uScorch; uniform float uWet;
      varying vec3 vC; varying float vUp; varying vec3 vV; varying vec3 vN;
      void main() {
        vec3 c = mix(vC, vec3(0.05, 0.035, 0.02), uScorch);
        float d = 0.35 + 0.75 * max(vUp, 0.0);
        float spec = pow(max(0.0, dot(normalize(vN), normalize(vV + vec3(0.0, 0.6, 0.0)))), 24.0) * (0.25 + uWet * 0.6);
        gl_FragColor = vec4((c * d + spec * vec3(1.0, 0.85, 0.6)) * uLight, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

export interface Bowl {
  group: THREE.Group
  tea: THREE.Mesh
  bits: THREE.InstancedMesh
  /** 0–1.1 茶面高度 */
  setFill(f: number): void
  setToppings(items: Iterable<Sprinkle>): void
  /** 收碗：清空茶和料 */
  reset(): void
}

const BITS_PER = 10
const BIT_STYLE: Record<Sprinkle, {color: number; scale: [number, number, number]}> = {
  mihua: {color: 0xf3ead2, scale: [1.2, 1.0, 1.2]},
  peanut: {color: 0xb67a45, scale: [1.5, 0.9, 1.05]},
  scallion: {color: 0x66b23a, scale: [1.1, 0.45, 1.1]},
  cilantro: {color: 0x2f7b2a, scale: [1.8, 0.25, 1.3]},
}
const ORDER: Sprinkle[] = ['mihua', 'peanut', 'scallion', 'cilantro']

export interface Stove {
  group: THREE.Group
  /** 锅：枢轴在锅口中心；滤茶时整组抬起、往左倾 */
  pot: THREE.Group
  potSpout: THREE.Object3D
  contents: THREE.Mesh
  contentsMat: THREE.ShaderMaterial
  /** 茶叶姜片：锅内局部坐标，玩法层摆 */
  leaves: THREE.InstancedMesh
  leafMat: THREE.ShaderMaterial
  /** 锅、壶这类金属件的材质：渲染层给它们挂环境图 */
  metals: THREE.MeshStandardMaterial[]
  mallet: THREE.Group
  kettle: THREE.Group
  kettleSpout: THREE.Object3D
  strainer: THREE.Group
  log: THREE.Mesh
  bowls: Bowl[]
  baba: THREE.Group
  /** 点选用的代理体 */
  picks: {
    pot: THREE.Object3D
    kettle: THREE.Object3D
    wood: THREE.Object3D
    toppings: THREE.Object3D[]
    tray: THREE.Object3D
  }
  /** 锅口内半径随高度 */
  innerRadius(level: number): number
  dispose(): void
}

export function buildStove(): Stove {
  const group = new THREE.Group()
  group.name = 'youcha-stove'
  const disposables: {dispose(): void}[] = []
  const keep = <T extends {dispose(): void}>(x: T) => {
    disposables.push(x)
    return x
  }

  // ── 静物 ──
  const parts: THREE.BufferGeometry[] = []
  const {x: sx, z: sz, w: sw, d: sd, h: sh} = STOVE
  // 灶身：白灰抹面，下沿熏黑
  parts.push(box(sw, sh - 0.06, sd, sx, (sh - 0.06) / 2, sz, 0xc8bba2, {bottom: 0x6e6152, shade: 0.06}))
  // 台面：青石板，前沿倒一道
  parts.push(box(sw + 0.06, 0.06, sd + 0.06, sx, sh - 0.03, sz, 0x4a4b46, {shade: 0.1}))
  parts.push(box(sw + 0.06, 0.02, 0.04, sx, sh - 0.005, sz + sd / 2 + 0.01, 0x5a5b55))
  // 灶圈：黑铁圈，内圈熏黑
  parts.push(
    lathe(
      [
        [POT.r + 0.015, 0.0],
        [POT.r + 0.075, 0.0],
        [POT.r + 0.07, 0.022],
        [POT.r + 0.02, 0.026],
      ],
      0x1c1b1a,
      40,
    ).translate(POT.x, sh, POT.z),
  )
  parts.push(cyl(POT.r + 0.012, POT.r + 0.012, 0.2, POT.x, sh - 0.1, POT.z, 0x0a0705, 32, {open: true}))
  // 托盘（木）
  parts.push(box(0.78, 0.025, 0.42, TRAY.x, sh + 0.012, TRAY.z, 0x564030, {shade: 0.08}))
  parts.push(box(0.78, 0.035, 0.02, TRAY.x, sh + 0.03, TRAY.z - 0.2, 0x45311f))
  parts.push(box(0.78, 0.035, 0.02, TRAY.x, sh + 0.03, TRAY.z + 0.2, 0x45311f))
  // 料碗：粗陶，装满
  const mound: Record<number, number> = {0: 0xeee2c4, 1: 0xa8703e, 2: 0x5ea836, 3: 0x2c7028}
  TOPPING_BOWLS.forEach(([x, z], i) => {
    if (i === 4) {
      // 粑粑碟
      parts.push(
        lathe(
          [
            [0, 0],
            [0.1, 0],
            [0.13, 0.02],
            [0.135, 0.025],
            [0, 0.012],
          ],
          0xe6e0d0,
          24,
        ).translate(x, sh, z),
      )
      for (let k = 0; k < 3; k++)
        parts.push(
          cyl(
            0.042,
            0.042,
            0.022,
            x - 0.04 + k * 0.04,
            sh + 0.03 + k * 0.006,
            z + (k % 2) * 0.03 - 0.015,
            0xf0e2b8,
            16,
            {bottom: 0xc99a58},
          ),
        )
      return
    }
    parts.push(
      lathe(
        [
          [0, 0],
          [0.05, 0],
          [0.085, 0.045],
          [0.095, 0.075],
          [0.09, 0.078],
          [0.08, 0.05],
          [0, 0.04],
        ],
        0x5a3524,
        20,
        0x3e2418,
      ).translate(x, sh, z),
    )
    const m = paint(new THREE.SphereGeometry(0.082, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mound[i], undefined, 0.25)
    m.scale(1, 0.42, 1)
    parts.push(m.translate(x, sh + 0.062, z))
  })
  // 柴堆：劈柴横码，树皮灰褐，朝镜头一头是浅色锯口
  for (let k = 0; k < 6; k++) {
    const row = Math.floor(k / 3),
      col = k % 3
    const x = WOOD.x - 0.02 + col * 0.075 - row * 0.035,
      y = sh + 0.04 + row * 0.07,
      r = 0.034 + ((k * 7) % 3) * 0.003
    parts.push(cyl(r, r + 0.004, 0.42, x, y, WOOD.z, 0x4e4236, 7, {rotX: Math.PI / 2, bottom: 0x3a2f26}))
    parts.push(
      cyl(r - 0.003, r - 0.003, 0.004, x, y, WOOD.z + 0.211, 0xb08c62, 7, {rotX: Math.PI / 2, bottom: 0x8a6a46}),
    )
  }
  // 灶台背后的竹筒（插勺、筷子）
  parts.push(cyl(0.05, 0.05, 0.18, 1.42, sh + 0.09, -0.02, 0x7a7a48, 12))
  const staticMesh = new THREE.Mesh(
    keep(merge(parts)),
    keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.82})),
  )
  staticMesh.castShadow = true
  staticMesh.receiveShadow = true
  group.add(staticMesh)

  // 料碗上撒一层颗粒，看着是一碗碗真东西
  const bitGeo = keep(new THREE.IcosahedronGeometry(0.0075, 0))
  const bitMat = keep(new THREE.MeshStandardMaterial({roughness: 0.6}))
  const heap = new THREE.InstancedMesh(bitGeo, bitMat, 4 * 26)
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const v = new THREE.Vector3()
  const s3 = new THREE.Vector3()
  const c = new THREE.Color()
  let seed = 3
  const rnd = () => {
    seed = (seed * 16807) % 2147483647 // rng:visual
    return seed / 2147483647
  }
  let n = 0
  for (let i = 0; i < 4; i++) {
    const [x, z] = TOPPING_BOWLS[i]
    const st = BIT_STYLE[ORDER[i]]
    for (let k = 0; k < 26; k++) {
      const a = rnd() * Math.PI * 2,
        r = Math.sqrt(rnd()) * 0.07
      v.set(x + Math.cos(a) * r, sh + 0.064 + 0.034 * (1 - (r / 0.07) ** 2), z + Math.sin(a) * r)
      q.setFromEuler(e.set(rnd() * 3, rnd() * 3, rnd() * 3))
      s3.set(...st.scale).multiplyScalar(1.2 + rnd() * 0.6)
      heap.setMatrixAt(n, m4.compose(v, q, s3))
      heap.setColorAt(n, c.setHex(st.color, THREE.SRGBColorSpace).multiplyScalar(0.8 + rnd() * 0.35))
      n++
    }
  }
  heap.castShadow = true
  group.add(heap)

  // ── 锅 ──
  const pot = new THREE.Group()
  pot.position.set(POT.x, POT.y, POT.z)
  const D = POT.depth
  const outer: [number, number][] = [
    [0.0, -D - 0.012],
    [0.12, -D - 0.008],
    [0.21, -D + 0.03],
    [0.265, -D + 0.08],
    [POT.r + 0.006, -0.01],
    [POT.r + 0.014, 0.004],
  ]
  const inner: [number, number][] = [
    [POT.r + 0.004, 0.006],
    [POT.r - 0.006, -0.01],
    [0.255, -D + 0.085],
    [0.2, -D + 0.038],
    [0.11, -D + 0.006],
    [0.0, -D + 0.004],
  ]
  const shell = paint(
    new THREE.LatheGeometry(
      [...outer, ...inner].map(([r, y]) => new THREE.Vector2(r, y)),
      48,
    ),
    0x151413,
    undefined,
    0.02,
  )
  // 嘴：锅沿往左（-X）捏出一个尖
  const spout = paint(new THREE.ConeGeometry(0.045, 0.09, 12, 1, true, 0, Math.PI), 0x151413)
  spout.rotateZ(Math.PI / 2)
  spout.rotateY(Math.PI / 2)
  spout.translate(-POT.r - 0.03, -0.006, 0)
  // 柄：铁杆 + 木把，往右后伸
  const handle = merge([
    cyl(0.012, 0.012, 0.22, POT.r + 0.1, 0.01, 0, 0x262422, 8, {rotZ: -(Math.PI / 2 - 0.12)}),
    cyl(0.022, 0.026, 0.26, POT.r + 0.33, 0.04, 0, 0x3a2414, 10, {rotZ: -(Math.PI / 2 - 0.12)}),
  ])
  const potMat = keep(
    new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.48, metalness: 0.35, side: THREE.DoubleSide}),
  )
  const potMesh = new THREE.Mesh(keep(merge([shell, spout, handle])), potMat)
  potMesh.castShadow = true
  pot.add(potMesh)
  pot.rotation.y = -0.32
  const potSpout = new THREE.Object3D()
  potSpout.position.set(-POT.r - 0.07, -0.01, 0)
  pot.add(potSpout)
  group.add(pot)

  const innerRadius = (level: number) => {
    // level 0 = 锅底，1 = 锅口
    const y = -D + 0.006 + level * (D - 0.006)
    for (let i = inner.length - 1; i > 0; i--) {
      const [r0, y0] = inner[i],
        [r1, y1] = inner[i - 1]
      if (y >= y0 && y <= y1) return r0 + ((y - y0) / Math.max(1e-4, y1 - y0)) * (r1 - r0)
    }
    return POT.r - 0.01
  }

  const contentsMat = keep(contentsMaterial())
  const contents = new THREE.Mesh(keep(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2)), contentsMat)
  contents.visible = false
  pot.add(contents)

  // 茶叶、姜片、蒜
  const leafGeo = keep(new THREE.SphereGeometry(0.018, 8, 5))
  leafGeo.scale(1.0, 0.22, 0.55)
  const leafMat = keep(leafMaterial(contentsMat.uniforms.uLight.value as THREE.Color))
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, 64)
  leaves.count = 0
  leaves.frustumCulled = false
  pot.add(leaves)

  // ── 茶槌：一根直把，头上横一截（「7」字），木色 ──
  const mallet = new THREE.Group()
  const malletMesh = new THREE.Mesh(
    keep(
      merge([
        cyl(0.017, 0.02, 0.4, 0, 0.2, 0, 0x3e3228, 10, {bottom: 0x2c221a}),
        cyl(0.034, 0.03, 0.12, 0.04, 0.0, 0, 0x30261c, 12, {rotZ: Math.PI / 2}),
      ]),
    ),
    keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.88})),
  )
  malletMesh.position.x = -0.04
  malletMesh.castShadow = true
  mallet.add(malletMesh)
  group.add(mallet)

  // ── 铝水壶 ──
  const kettleMat = keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.3, metalness: 0.8}))
  const kettle = new THREE.Group()
  const kettleMesh = new THREE.Mesh(
    keep(
      merge([
        lathe(
          [
            [0, 0],
            [0.1, 0],
            [0.12, 0.03],
            [0.125, 0.08],
            [0.1, 0.14],
            [0.05, 0.16],
            [0.045, 0.175],
            [0, 0.18],
          ],
          0xb7b9b8,
          28,
        ),
        cyl(0.012, 0.022, 0.17, 0.15, 0.11, 0, 0xa9abaa, 10, {rotZ: -0.9}),
        paint(new THREE.TorusGeometry(0.085, 0.008, 6, 20, Math.PI), 0x2a2a2a).translate(0, 0.17, 0),
      ]),
    ),
    kettleMat,
  )
  kettleMesh.castShadow = true
  kettle.add(kettleMesh)
  const kettleSpout = new THREE.Object3D()
  kettleSpout.position.set(0.215, 0.165, 0)
  kettle.add(kettleSpout)
  kettle.position.set(KETTLE.x, sh, KETTLE.z)
  kettle.rotation.y = Math.PI * 0.85
  group.add(kettle)

  // ── 滤网：竹圈 + 铁丝网 + 把 ──
  const strainer = new THREE.Group()
  strainer.add(
    new THREE.Mesh(
      keep(
        merge([
          paint(new THREE.TorusGeometry(0.085, 0.006, 6, 28), 0x9c7a44).rotateX(Math.PI / 2),
          cyl(0.008, 0.008, 0.18, 0.17, 0.0, 0, 0x9c7a44, 6, {rotZ: Math.PI / 2}),
        ]),
      ),
      keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.6})),
    ),
  )
  const mesh = new THREE.Mesh(
    keep(new THREE.SphereGeometry(0.084, 20, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)),
    keep(
      new THREE.MeshStandardMaterial({
        color: 0x3a3a38,
        roughness: 0.5,
        metalness: 0.6,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    ),
  )
  mesh.scale.y = 0.6
  strainer.add(mesh)
  strainer.position.set(TRAY.x + 0.34, sh + 0.02, TRAY.z - 0.08)
  group.add(strainer)

  // ── 要塞进灶膛的那根柴 ──
  const log = new THREE.Mesh(
    keep(cyl(0.035, 0.04, 0.42, 0, 0, 0, 0x4e4236, 7, {rotX: Math.PI / 2, bottom: 0x3a2f26})),
    staticMesh.material,
  )
  log.visible = false
  group.add(log)

  // ── 碗：白瓷青边；池子 12 只（托盘 3 只 + 桌上） ──
  const bowlGeo = keep(
    lathe(
      [
        [0.0, 0.0],
        [0.04, 0.0],
        [0.045, 0.012],
        [0.07, 0.03],
        [BOWL_R - 0.004, 0.07],
        [BOWL_R, 0.074],
        [BOWL_R - 0.006, 0.075],
        [BOWL_R - 0.01, 0.068],
        [0.066, 0.034],
        [0.0, 0.016],
      ],
      0xf2efe6,
      28,
      0xe6e2d6,
    ),
  )
  // 青边：给口沿那圈顶点染蓝
  {
    const pos = bowlGeo.getAttribute('position'),
      col = bowlGeo.getAttribute('color')
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.06 && pos.getY(i) < 0.071) col.setXYZ(i, 0.16, 0.28, 0.55)
  }
  const bowlMat = keep(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.22, metalness: 0}))
  const teaGeo = keep(new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2))
  const teaMat = keep(
    new THREE.MeshStandardMaterial({color: 0x8a6a2c, roughness: 0.18, metalness: 0.05, emissive: 0x1a0d02}),
  )
  const bowls: Bowl[] = []
  for (let i = 0; i < 12; i++) {
    const g = new THREE.Group()
    const b = new THREE.Mesh(bowlGeo, bowlMat)
    b.castShadow = true
    g.add(b)
    const tea = new THREE.Mesh(teaGeo, teaMat)
    tea.visible = false
    g.add(tea)
    const bits = new THREE.InstancedMesh(bitGeo, bitMat, BITS_PER * 4)
    bits.count = 0
    g.add(bits)
    g.visible = false
    let fill = 0
    const placeBits = (items: Iterable<Sprinkle>) => {
      const set = new Set(items)
      let k = 0
      let sd = 7 + i * 13
      const r = () => {
        sd = (sd * 16807) % 2147483647 // rng:visual
        return sd / 2147483647
      }
      for (const s of ORDER) {
        if (!set.has(s)) continue
        const st = BIT_STYLE[s]
        for (let j = 0; j < BITS_PER; j++) {
          const a = r() * Math.PI * 2,
            rr = Math.sqrt(r()) * 0.06
          const y = 0.016 + Math.min(1, fill) * 0.052 + 0.004
          v.set(Math.cos(a) * rr, y, Math.sin(a) * rr)
          q.setFromEuler(e.set(r() * 0.5, r() * 6, r() * 0.5))
          s3.set(...st.scale)
          bits.setMatrixAt(k, m4.compose(v, q, s3))
          bits.setColorAt(k, c.setHex(st.color, THREE.SRGBColorSpace).multiplyScalar(0.85 + r() * 0.3))
          k++
        }
      }
      bits.count = k
      bits.instanceMatrix.needsUpdate = true
      if (bits.instanceColor) bits.instanceColor.needsUpdate = true
    }
    let last: Sprinkle[] = []
    bowls.push({
      group: g,
      tea,
      bits,
      setFill(f) {
        fill = Math.max(0, f)
        tea.visible = fill > 0.01
        const y = 0.016 + Math.min(1.05, fill) * 0.052
        const rr = 0.066 + (BOWL_R - 0.01 - 0.066) * Math.min(1, (y - 0.016) / 0.052) + 0.002
        tea.position.y = y
        tea.scale.set(rr, 1, rr)
        if (last.length) placeBits(last)
      },
      setToppings(items) {
        last = [...items]
        placeBits(last)
      },
      reset() {
        last = []
        bits.count = 0
        this.setFill(0)
      },
    })
    group.add(g)
  }
  for (const [i, [x, z]] of TRAY_BOWLS.entries()) bowls[i].group.position.set(x, sh + 0.025, z)

  // 粑粑一碟（另端）
  const baba = new THREE.Group()
  baba.add(
    new THREE.Mesh(
      keep(
        merge([
          lathe(
            [
              [0, 0],
              [0.08, 0],
              [0.1, 0.016],
              [0.104, 0.02],
              [0, 0.01],
            ],
            0xe6e0d0,
            20,
          ),
          cyl(0.036, 0.036, 0.02, -0.03, 0.022, 0, 0xf0e2b8, 14, {bottom: 0xc99a58}),
          cyl(0.036, 0.036, 0.02, 0.03, 0.028, 0.01, 0xf0e2b8, 14, {bottom: 0xc99a58}),
        ]),
      ),
      bowlMat,
    ),
  )
  baba.visible = false
  baba.position.set(TRAY.x, sh + 0.025, TRAY.z + 0.1)
  group.add(baba)

  // ── 点选代理：看不见，只给射线 ──
  const ghost = keep(new THREE.MeshBasicMaterial({visible: false}))
  const pick = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(keep(geo), ghost)
    m.position.set(x, y, z)
    group.add(m)
    return m
  }
  const picks = {
    pot: pick(new THREE.CylinderGeometry(POT.r + 0.08, POT.r + 0.08, 0.3, 16), POT.x, POT.y - 0.05, POT.z),
    kettle: pick(new THREE.BoxGeometry(0.34, 0.3, 0.3), KETTLE.x, sh + 0.12, KETTLE.z),
    wood: pick(new THREE.BoxGeometry(0.34, 0.24, 0.5), WOOD.x + 0.05, sh + 0.08, WOOD.z),
    tray: pick(new THREE.BoxGeometry(0.84, 0.2, 0.5), TRAY.x, sh + 0.08, TRAY.z),
    toppings: TOPPING_BOWLS.map(([x, z]) => pick(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 12), x, sh + 0.08, z)),
  }

  return {
    group,
    pot,
    potSpout,
    contents,
    contentsMat,
    leaves,
    leafMat,
    metals: [potMat, kettleMat],
    mallet,
    kettle,
    kettleSpout,
    strainer,
    log,
    bowls,
    baba,
    picks,
    innerRadius,
    dispose() {
      heap.dispose()
      leaves.dispose()
      for (const b of bowls) b.bits.dispose()
      for (const d of disposables) d.dispose()
    },
  }
}
