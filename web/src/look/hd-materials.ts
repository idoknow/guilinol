// IDOK-1156: Single-pool CC0 Poly Haven 1K 3-channel KTX2 PBR loader (`public/hd/materials/`).
// Shared across streets, buildings, urban ground, tree bark, riverbank boulders, and hero timber
// with 0 extra draw calls, lazy per-kind registration, and clean WebGL context-loss recovery.
import * as THREE from 'three'
import type {KTX2Loader} from 'three/examples/jsm/loaders/KTX2Loader.js'
import {isMaterialOverhaulEnabled} from './material-overhaul'

export type HdMaterialKind =
  | 'asphalt'
  | 'granite'
  | 'bluestone'
  | 'limestone'
  | 'plaster'
  | 'roof'
  | 'wood'
  | 'bark'
  | 'foliage'

export interface HdMaterialUniforms {
  color: {value: THREE.Texture | null}
  normal: {value: THREE.Texture | null}
  arm: {value: THREE.Texture | null}
  ready: {value: boolean}
}

const CHANNELS = ['color', 'normal', 'arm'] as const
const registry = new Map<HdMaterialKind, HdMaterialUniforms>()

let dispatchLoad: ((kind: HdMaterialKind) => void) | undefined
let generation = 0
let boundCanvas: HTMLCanvasElement | null = null
let activeRenderer: THREE.WebGLRenderer | null = null
let activeLoader: KTX2Loader | null = null

function createBundle(): HdMaterialUniforms {
  return {
    color: {value: null},
    normal: {value: null},
    arm: {value: null},
    ready: {value: false},
  }
}

function anisotropyCap(renderer: THREE.WebGLRenderer): number {
  const cap = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 4 : 8
  return Math.min(cap, Math.max(1, renderer.capabilities.getMaxAnisotropy()))
}

export function hdMaterialSet(kind: HdMaterialKind): HdMaterialUniforms {
  let set = registry.get(kind)
  if (!set) {
    set = createBundle()
    registry.set(kind, set)
    dispatchLoad?.(kind)
  }
  return set
}

export function loadHdMaterials(renderer: THREE.WebGLRenderer, loader: KTX2Loader): void {
  if (!isMaterialOverhaulEnabled()) return
  activeRenderer = renderer
  activeLoader = loader
  if (boundCanvas !== renderer.domElement) {
    boundCanvas = renderer.domElement
    boundCanvas.addEventListener('webglcontextlost', () => {
      resetHdMaterials()
    })
    boundCanvas.addEventListener('webglcontextrestored', () => {
      if (activeRenderer && activeLoader) loadHdMaterials(activeRenderer, activeLoader)
    })
  }
  if (dispatchLoad) return

  const gen = ++generation
  const aniso = anisotropyCap(renderer)
  dispatchLoad = (kind: HdMaterialKind) => {
    const bundle = registry.get(kind)
    if (!bundle) return
    void Promise.allSettled(
      CHANNELS.map(async channel => {
        const tex = await loader.loadAsync(`./hd/materials/${kind}-${channel}.ktx2`)
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping
        tex.colorSpace = channel === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace
        tex.anisotropy = aniso
        return tex
      }),
    ).then(results => {
      if (gen !== generation || results.some(r => r.status === 'rejected')) {
        for (const r of results) {
          if (r.status === 'fulfilled') r.value.dispose()
        }
        if (gen === generation) console.warn('HD PBR material unavailable:', kind)
        return
      }
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') bundle[CHANNELS[idx]].value = r.value
      })
      bundle.ready.value = true
    })
  }
  for (const kind of registry.keys()) dispatchLoad(kind)
}

export function resetHdMaterials(): void {
  generation++
  dispatchLoad = undefined
  for (const bundle of registry.values()) {
    for (const channel of CHANNELS) {
      bundle[channel].value?.dispose()
      bundle[channel].value = null
    }
    bundle.ready.value = false
  }
}
