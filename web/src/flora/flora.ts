import * as THREE from 'three'
import {shareAtmosphere} from '../look/atmosphere'
import {floraAtlas, ATLAS_W, ATLAS_H, SIDE, TOP, TOP_ROW} from './atlas'
import {FLORA_STRIDE} from './record'
import {FLORA_SPECIES} from './species'

// Roadside shrubs and flowers (IDOK-1228). Every plant is four alpha-tested leaf cards in one instanced draw call.
// Plants have no collider: the vertex shader parts them around the player (uFloraPush) and lets them spring back
// behind a lagging trail point (uFloraTrail). Records are world-space [x, y, z, species, scale, seed].
export {FLORA_STRIDE}

interface Entry {
  data: Float32Array
  cx: number
  cz: number
}
const entries = new Map<object, Entry>()
let revision = 0

export function addFloraTile(key: object, data: Float32Array) {
  if (!data.length) return
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity
  for (let i = 0; i < data.length; i += FLORA_STRIDE) {
    minX = Math.min(minX, data[i])
    maxX = Math.max(maxX, data[i])
    minZ = Math.min(minZ, data[i + 2])
    maxZ = Math.max(maxZ, data[i + 2])
  }
  entries.set(key, {data, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2})
  revision++
}

export function removeFloraTile(key: object) {
  if (entries.delete(key)) revision++
}

// Plants within 12 m of the last rebuild focus as [x, z, half width], for the rustle sound and tests.
const NEAR_MAX = 768
const near = new Float32Array(NEAR_MAX * 3)
let nearCount = 0

/** How deep (x, z) stands in foliage: each plant adds 1 at its centre, fading to 0 a hand's width past its edge. */
export function floraDensityAt(x: number, z: number): number {
  let n = 0
  for (let i = 0; i < nearCount; i++) {
    const dx = near[i * 3] - x,
      dz = near[i * 3 + 1] - z,
      r = near[i * 3 + 2] + 0.3
    const d2 = dx * dx + dz * dz
    if (d2 < r * r) n += 1 - Math.sqrt(d2) / r
  }
  return n
}

function cardGeometry() {
  const geometry = new THREE.InstancedBufferGeometry()
  const positions: number[] = [],
    uvs: number[] = [],
    cards: number[] = [],
    index: number[] = []
  const quad = (corners: number[][], top: number) => {
    const base = positions.length / 3
    for (const [x, y, z, u, v] of corners) {
      positions.push(x, y, z)
      uvs.push(u, v)
      cards.push(top)
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3,
      c = Math.cos(a) * 0.5,
      s = Math.sin(a) * 0.5
    quad(
      [
        [-c, 0, -s, 0, 0],
        [c, 0, s, 1, 0],
        [c, 1, s, 1, 1],
        [-c, 1, -s, 0, 1],
      ],
      0,
    )
  }
  const r = 0.46,
    y = 0.8
  quad(
    [
      [-r, y, r, 0, 0],
      [r, y, r, 1, 0],
      [r, y, -r, 1, 1],
      [-r, y, -r, 0, 1],
    ],
    1,
  )
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('floraCard', new THREE.Float32BufferAttribute(cards, 1))
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  )
  geometry.setIndex(index)
  return geometry
}

export interface FloraOptions {
  mobile: boolean
}

export function floraRenderer(scene: THREE.Scene, {mobile}: FloraOptions) {
  const capacity = mobile ? 7000 : 14000
  const geometry = cardGeometry()
  const place = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const shape = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('floraPos', place)
  geometry.setAttribute('floraShape', shape)
  geometry.instanceCount = 0
  const uniforms = {
    uFloraPush: {value: new THREE.Vector4(0, -1e4, 0, 0.9)},
    uFloraTrail: {value: new THREE.Vector4(0, -1e4, 0, 0.75)},
    uFloraView: {value: new THREE.Vector4(0, 0, 80, 100)},
  }
  const material = new THREE.MeshLambertMaterial({map: floraAtlas(), alphaTest: 0.5, side: THREE.DoubleSide})
  material.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, uniforms)
    const timeDecl = shader.vertexShader.includes('uniform float uTime') ? '' : 'uniform float uTime;\n'
    shader.vertexShader =
      `attribute vec4 floraPos;attribute vec4 floraShape;attribute float floraCard;uniform vec4 uFloraPush;uniform vec4 uFloraTrail;uniform vec4 uFloraView;\n${timeDecl}varying vec2 vFloraShade;\n` +
      shader.vertexShader
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
        float fyaw=floraPos.w;mat2 frot=mat2(cos(fyaw),-sin(fyaw),sin(fyaw),cos(fyaw));
        float fsp=floraShape.z;vec2 fuv=clamp(uv,.012,.988);
        vec2 fcell=floraCard<.5?vec2(mod(fsp,4.)*${SIDE}.,floor(fsp/4.)*${SIDE}.):vec2(fsp*${TOP}.,${TOP_ROW}.);
        float fsize=floraCard<.5?${SIDE}.:${TOP}.;
        vMapUv=vec2((fcell.x+fuv.x*fsize)/${ATLAS_W}.,1.-(fcell.y+(1.-fuv.y)*fsize)/${ATLAS_H}.);`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `vec3 objectNormal=normalize(vec3(position.x,(position.y-.35)*.8+.55,position.z));objectNormal.xz=frot*objectNormal.xz;`,
        )
        .replace(
          '#include <begin_vertex>',
          `
        float fw=floraShape.x,fh=floraShape.y,fseed=floraShape.w,fhn=position.y;
        float fgrow=1.-smoothstep(uFloraView.z,uFloraView.w,distance(floraPos.xz,uFloraView.xy));
        vec3 transformed=vec3(position.x*fw,position.y*fh,position.z*fw)*fgrow;
        transformed.xz=frot*transformed.xz;
        transformed.xz+=vec2(sin(uTime*1.6+floraPos.x*.37+fseed*6.28),cos(uTime*1.3+floraPos.z*.41+fseed*3.1))*.028*fhn*fh;
        vec3 fworld=floraPos.xyz+transformed;
        vec2 fpush=vec2(0.);float fsink=0.;
        for(int i=0;i<2;i++){
          vec4 p=i==0?uFloraPush:uFloraTrail;
          vec2 d=mix(floraPos.xz,fworld.xz,.55)-p.xz;float dist=length(d);
          float k=(1.-smoothstep(p.w*.3,p.w+fw*.5,dist))*(1.-smoothstep(1.,2.2,abs(floraPos.y-p.y)));
          fpush+=d/max(dist,.08)*k*(i==0?1.:.7);fsink=max(fsink,k*(i==0?1.:.7));
        }
        float fpl=length(fpush);if(fpl>1.)fpush/=fpl;
        fworld.xz+=fpush*fhn*(.32+.45*fw);fworld.y-=fsink*fhn*fh*.38;
        transformed=fworld;
        vFloraShade=vec2(mix(.56,.98,fhn),mix(.9,1.06,fseed));`,
        )
    shader.fragmentShader =
      'varying vec2 vFloraShade;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\ndiffuseColor.rgb*=vFloraShade.x*vFloraShade.y;',
        )
        .replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;')
  }
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'roadside-flora'
  mesh.frustumCulled = false
  mesh.visible = false
  scene.add(mesh)

  const sizes = FLORA_SPECIES.map(s => [s.width, s.height])
  const trail = new THREE.Vector3(0, -1e4, 0)
  let lastX = Infinity,
    lastZ = Infinity,
    built = -1,
    radius = 0

  function rebuild(x: number, z: number) {
    lastX = x
    lastZ = z
    built = revision
    nearCount = 0
    const fade = radius,
      reach = fade + 182,
      pos = place.array as Float32Array,
      shp = shape.array as Float32Array
    let n = 0
    for (const {data, cx, cz} of entries.values()) {
      if (Math.abs(cx - x) > reach || Math.abs(cz - z) > reach) continue
      for (let i = 0; i < data.length && n < capacity; i += FLORA_STRIDE) {
        const px = data[i],
          pz = data[i + 2],
          dx = px - x,
          dz = pz - z,
          d2 = dx * dx + dz * dz
        if (d2 > fade * fade) continue
        const sp = data[i + 3],
          scale = data[i + 4],
          seed = data[i + 5],
          [w, h] = sizes[sp] ?? sizes[0]
        pos[n * 4] = px
        pos[n * 4 + 1] = data[i + 1]
        pos[n * 4 + 2] = pz
        pos[n * 4 + 3] = seed * Math.PI * 2
        shp[n * 4] = w * scale
        shp[n * 4 + 1] = h * scale * (0.9 + seed * 0.2)
        shp[n * 4 + 2] = sp
        shp[n * 4 + 3] = seed
        if (d2 < 144 && nearCount < NEAR_MAX) {
          near[nearCount * 3] = px
          near[nearCount * 3 + 1] = pz
          near[nearCount * 3 + 2] = w * scale * 0.5
          nearCount++
        }
        n++
      }
    }
    geometry.instanceCount = n
    place.needsUpdate = true
    shape.needsUpdate = true
    place.addUpdateRange(0, n * 4)
    shape.addUpdateRange(0, n * 4)
  }

  /** focus: the walker's feet (or camera when flying); pushRadius 0 turns parting off (e.g. inside a car). */
  return (
    focus: THREE.Vector3,
    view: THREE.Vector3,
    dt: number,
    visible: boolean,
    reach: number,
    pushRadius: number,
  ) => {
    mesh.visible = visible && entries.size > 0
    if (!mesh.visible) {
      nearCount = 0
      built = -1
      return
    }
    if (reach !== radius) {
      radius = reach
      built = -1
    }
    if (built !== revision || Math.hypot(focus.x - lastX, focus.z - lastZ) > 4) rebuild(focus.x, focus.z)
    uniforms.uFloraView.value.set(view.x, view.z, radius - 22, radius - 4)
    if (trail.y < -1e3 || trail.distanceTo(focus) > 8) trail.copy(focus)
    trail.lerp(focus, 1 - Math.exp(-dt / 0.4))
    const off = pushRadius > 0 ? 0 : -1e4
    uniforms.uFloraPush.value.set(focus.x, focus.y + off, focus.z, pushRadius)
    uniforms.uFloraTrail.value.set(trail.x, trail.y + off, trail.z, pushRadius * 0.85)
  }
}
