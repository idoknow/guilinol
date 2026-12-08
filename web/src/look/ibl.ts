// IDOK-1156 Module A: Dynamic Guilin Sky-Mountain-River PMREM Environment (IBL).
// Reads `env` read-only from look/time.ts and bakes a lightweight procedural cube -> PMREM texture
// ONLY when sky/sun/weather state meaningfully shifts (~0 ms steady-state per frame).
import * as THREE from 'three'
import {isRendererContextLost} from '../shader-warmup'
import {isMaterialOverhaulEnabled, materialOverhaulUniforms, onMaterialOverhaulToggle} from './material-overhaul'
import {env} from './time'

export interface GuilinIbl {
  update(cameraY?: number): void
  reset(): void
  dispose(): void
}

const IBL_VERTEX = `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

// Procedural physical environment dome in linear radiance:
// - Upper dome: zenith -> horizon sky gradient + warm solar scattering glow + bounded HDR sun disc
//   so metallic bronze, glazed ceramic tiles, car paint, glass windows & wet shoreline stone catch
//   crisp physical specular highlights without blowing out matte diffuse surfaces.
// - Horizon ring: Guilin karst skyline silhouette band for realistic architectural reflections.
// - Lower dome: warm beige stone/ground bounce + desaturated water hint (no green cast on bronze).
const IBL_FRAGMENT = `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uGround;
uniform vec3 uWater;
uniform float uSunUp;
uniform float uNight;
uniform float uRain;
uniform float uTwilight;
varying vec3 vWorldDir;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float y = dir.y;
  float up = clamp(y, 0.0, 1.0);
  float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);

  // Sky gradient: clear, slightly saturated blue so bronze/gilt reflect a readable sky (not murky olive)
  vec3 zen = uZenith * 0.96;
  zen = max(mix(vec3(dot(zen, vec3(0.2126, 0.7152, 0.0722))), zen, 1.12), vec3(0.0));
  vec3 skyCol = mix(uHorizon * 0.95, zen, 1.0 - pow(1.0 - up, 2.6));
  float lift = smoothstep(-0.02, 0.14, y);
  skyCol = mix(skyCol, uGlow * 1.15, pow(sunDot, 5.0) * 0.62 * (1.0 - up * 0.55) * lift);

  // Bounded HDR sun corona + pinpoint disc (drives specular highlights on bronze, glass & wet rock)
  float clearAmt = 1.0 - 0.78 * uRain;
  float sunVis = uSunUp * (1.0 - uNight * 0.85) * clearAmt;
  // Warm-gold biased solar lobe (more energy) -> crisp gilt highlights on the Sun Pagoda
  vec3 sunWarm = uSunColor * vec3(1.06, 0.98, 0.84);
  vec3 sunLobe = sunWarm * (pow(sunDot, 48.0) * 1.85 + pow(sunDot, 420.0) * 8.0) * sunVis;
  // Subtle cool moon glint at night
  vec3 moonLobe = vec3(0.45, 0.56, 0.78) * pow(sunDot, 160.0) * 1.2 * uNight * clearAmt;

  // Soft overcast cloud luminance bands on upper dome
  float az = atan(dir.z, dir.x);
  float cloudRip = 0.5 + 0.5 * sin(az * 3.0 + y * 9.0) * cos(az * 2.0 - y * 6.0);
  skyCol *= mix(0.94, 1.06, cloudRip * smoothstep(0.05, 0.45, y));

  // Karst horizon mountain silhouette band (gives vertical glass & bronze a crisp reflection horizon)
  float ridge = 0.025 + 0.055 * (0.5 + 0.5 * sin(az * 7.0 + 0.8))
    + 0.032 * (0.5 + 0.5 * sin(az * 17.0 - 1.4))
    + 0.018 * (0.5 + 0.5 * cos(az * 29.0 + 2.1));
  float karstMask = smoothstep(-0.02, 0.015, y) * (1.0 - smoothstep(ridge - 0.012, ridge + 0.025, y));
  // Neutral warm misty blue-grey karst haze (no green cast: high metalness would turn it into dirty olive)
  float dayAmt = clamp(uSunUp, 0.0, 1.0) * (1.0 - uNight * 0.85);
  vec3 karstCol = mix(uHorizon * 0.66, vec3(0.30, 0.31, 0.33), 0.46) * (1.0 - 0.62 * uNight);

  // Lower hemisphere: warm beige stone/paving diffuse bounce + only a desaturated hint of river water
  float down = clamp(-y, 0.0, 1.0);
  vec3 waterNeutral = mix(vec3(dot(uWater, vec3(0.2126, 0.7152, 0.0722))), uWater, 0.30);
  vec3 warmStone = vec3(0.28, 0.24, 0.19) * (0.30 + 0.70 * dayAmt);
  vec3 groundWarm = uGround * vec3(1.04, 0.96, 0.85) * 0.36;
  vec3 bounce = mix(uHorizon * 0.48, mix(mix(groundWarm, warmStone, 0.55), waterNeutral * 0.42, 0.22), smoothstep(0.0, 0.35, down));
  vec3 cityWarm = vec3(0.46, 0.26, 0.11) * (0.32 * uTwilight + 0.44 * uNight) * (1.0 - smoothstep(0.0, 0.65, down));
  vec3 lowerCol = bounce + cityWarm;

  vec3 col = mix(lowerCol, skyCol + sunLobe + moonLobe, smoothstep(-0.04, 0.03, y));
  col = mix(col, karstCol, karstMask * 0.82);

  // Slight twilight horizon warmth around azimuth for golden-hour metallic reflection glow
  float horizonBand = exp(-abs(y) * 10.0);
  col += vec3(0.32, 0.17, 0.06) * horizonBand * uTwilight * (1.0 - uNight * 0.55) * (0.45 + 0.55 * pow(sunDot, 2.0));

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`

function colorDeltaSq(a: THREE.Color, b: THREE.Color): number {
  const dr = a.r - b.r
  const dg = a.g - b.g
  const db = a.b - b.b
  return dr * dr + dg * dg + db * db
}

export function createGuilinIbl(renderer: THREE.WebGLRenderer, scene: THREE.Scene): GuilinIbl {
  const envScene = new THREE.Scene()
  const uniforms = {
    uZenith: {value: new THREE.Color()},
    uHorizon: {value: new THREE.Color()},
    uGlow: {value: new THREE.Color()},
    uSunDir: {value: new THREE.Vector3(-0.55, 0.62, 0.56)},
    uSunColor: {value: new THREE.Color()},
    uGround: {value: new THREE.Color()},
    uWater: {value: new THREE.Color()},
    uSunUp: {value: 1.0},
    uNight: {value: 0.0},
    uRain: {value: 0.0},
    uTwilight: {value: 0.0},
  }
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    uniforms,
    vertexShader: IBL_VERTEX,
    fragmentShader: IBL_FRAGMENT,
  })

  // IDOK-1218: one PMREMGenerator for the life of the IBL. A fresh generator per bake compiled its blur shader again on
  // every re-bake (time of day, weather), and PMREM's own solid-colour background box is a new material each call, so
  // every bake linked 2 programs (13 bakes = 26 programs on the way into the game; each link stalls Windows/fxc).
  // The dome hides the background completely, so a 1x1 texture background makes PMREM skip its box and lets the
  // renderer's persistent background quad (compiled once) clear each face. Cost: the generator's ping-pong target
  // (~6 MB at size 256) stays resident.
  let pmrem: THREE.PMREMGenerator | null = null
  const bakeBackground = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  bakeBackground.needsUpdate = true
  envScene.background = bakeBackground
  let envRT: THREE.WebGLRenderTarget | null = null
  let dirty = true
  let lastCameraY = 160
  const lastSunDir = new THREE.Vector3(NaN, NaN, NaN)
  const lastZenith = new THREE.Color(-1, -1, -1)
  const lastHorizon = new THREE.Color(-1, -1, -1)
  let lastNight = NaN
  let lastRain = NaN
  let lastTwilight = NaN

  function releaseEnv(): void {
    envRT?.dispose()
    envRT = null
    scene.environment = null
    scene.environmentIntensity = 0
  }

  function applyIntensity(): void {
    if (!isMaterialOverhaulEnabled()) {
      scene.environment = null
      scene.environmentIntensity = 0
      return
    }
    // Restrained global IBL intensity prevents double-counting diffuse ambient on top of existing HemisphereLight
    // (preserves rich backlit dusk silhouettes, dark asphalt & grounded AO while letting glass/bronze/puddles gleam).
    const twilight = materialOverhaulUniforms.uTwilight.value
    const dayToDusk = THREE.MathUtils.lerp(0.38, 0.22, twilight * (1.0 - env.night))
    const base = THREE.MathUtils.lerp(dayToDusk, 0.14, env.night)
    scene.environmentIntensity = base * (1.0 + 0.18 * env.rain)
  }

  function bake(): void {
    if (isRendererContextLost(renderer)) return
    uniforms.uZenith.value.copy(env.zenith)
    uniforms.uHorizon.value.copy(env.horizon)
    uniforms.uGlow.value.copy(env.glow)
    uniforms.uSunDir.value.copy(env.sunDir)
    uniforms.uSunColor.value.copy(env.sunColor)
    uniforms.uGround.value.copy(env.hemiGround)
    uniforms.uWater.value.copy(env.water)
    uniforms.uSunUp.value = env.sunUp
    uniforms.uNight.value = env.night
    uniforms.uRain.value = env.rain
    uniforms.uTwilight.value = materialOverhaulUniforms.uTwilight.value

    const prevTarget = renderer.getRenderTarget()
    const prevToneMapping = renderer.toneMapping
    const prevExposure = renderer.toneMappingExposure
    const domeGeo = new THREE.SphereGeometry(20, 32, 16)
    const domeMesh = new THREE.Mesh(domeGeo, domeMat)
    pmrem ??= new THREE.PMREMGenerator(renderer)
    envScene.add(domeMesh)
    try {
      renderer.toneMapping = THREE.NoToneMapping
      renderer.toneMappingExposure = 1.0
      const nextRT = pmrem.fromScene(envScene, 0.018, 0.1, 60)
      envRT?.dispose()
      envRT = nextRT
      scene.environment = envRT.texture
      applyIntensity()
      lastSunDir.copy(env.sunDir)
      lastZenith.copy(env.zenith)
      lastHorizon.copy(env.horizon)
      lastNight = env.night
      lastRain = env.rain
      lastTwilight = materialOverhaulUniforms.uTwilight.value
      dirty = false
    } finally {
      envScene.remove(domeMesh)
      domeGeo.dispose()
      renderer.toneMapping = prevToneMapping
      renderer.toneMappingExposure = prevExposure
      try {
        renderer.setRenderTarget(prevTarget)
      } catch {
        // Ignore if context dropped mid-bake
      }
    }
  }

  const unsub = onMaterialOverhaulToggle(on => {
    if (!on) {
      scene.environment = null
      scene.environmentIntensity = 0
    } else {
      dirty = true
      if (lastCameraY <= 360) bake()
    }
  })

  return {
    update(cameraY = 160) {
      lastCameraY = cameraY
      if (!isMaterialOverhaulEnabled()) {
        if (scene.environment !== null) {
          scene.environment = null
          scene.environmentIntensity = 0
        }
        return
      }
      // High-altitude overview orbit (>360m) renders matte overview terrain/peaks only;
      // defer PMREM cube-map allocation until descending into city detail range.
      if (cameraY > 360) {
        if (envRT) {
          releaseEnv()
          dirty = true
        }
        return
      }
      if (isRendererContextLost(renderer)) return
      const tw = materialOverhaulUniforms.uTwilight.value
      const changed =
        dirty ||
        !envRT ||
        scene.environment !== envRT.texture ||
        lastSunDir.dot(env.sunDir) < 0.9985 ||
        colorDeltaSq(lastZenith, env.zenith) > 0.0005 ||
        colorDeltaSq(lastHorizon, env.horizon) > 0.0005 ||
        Math.abs(lastNight - env.night) > 0.02 ||
        Math.abs(lastRain - env.rain) > 0.03 ||
        Math.abs(lastTwilight - tw) > 0.03
      if (changed) bake()
      else applyIntensity()
    },
    reset() {
      releaseEnv()
      pmrem?.dispose()
      pmrem = null
      dirty = true
    },
    dispose() {
      unsub()
      releaseEnv()
      pmrem?.dispose()
      pmrem = null
      bakeBackground.dispose()
      domeMat.dispose()
    },
  }
}
