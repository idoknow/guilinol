import * as THREE from 'three'
import {BlendFunction,Effect,EffectAttribute,EffectPass} from 'postprocessing'

/**
 * Temporal anti-aliasing for the high tier (IDOK-923).
 *
 * Standard temporal resolve: sub-pixel jitter applied to the projection for the scene draw,
 * reprojection through the depth buffer with the previous view-projection, and a 3x3
 * neighbourhood clamp that keeps history from pulling colour across edges. No motion vectors:
 * static geometry reprojects exactly, moving geometry is contained by the clamp.
 *
 * History is the previous final image (already tone-mapped and display-encoded), copied from
 * the drawing buffer at the end of the frame and decoded back to linear for the blend. That
 * keeps the resolve inside the existing composer instead of adding a second scene render; the
 * trade-off is an 8-bit sRGB history, which the 3x3 clamp and the ~0.9 feedback hide.
 *
 * Reset the history when the frame is discontinuous: tier/AA change, buffer resize, a camera
 * teleport, or a new time-of-day segment (grading changes with the sun).
 */

const FRAGMENT=`
uniform sampler2D tHistory;
uniform mat4 uInverseProjection, uCameraWorld, uPrevViewProjection, uPrevProjection, uPrevViewMatrix;
uniform vec2 uResolution;
uniform float uValid, uFeedback;

vec3 historyLinear(vec3 encoded) { return sRGBTransferEOTF(vec4(encoded, 1.0)).rgb; }

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec2 texel = 1.0 / uResolution;
  vec3 low = inputColor.rgb, high = inputColor.rgb;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec3 sampleColor = texture2D(inputBuffer, uv + vec2(float(x), float(y)) * texel).rgb;
      low = min(low, sampleColor);
      high = max(high, sampleColor);
    }
  }
  vec3 current = inputColor.rgb;
  if (uValid < 0.5) { outputColor = vec4(current, inputColor.a); return; }

  vec4 view = uInverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  view.xyz /= view.w;

  vec2 previousUv;
  if (depth >= 0.99999) {
    // Far plane / sky: the world position moves with the camera, so reproject the view
    // direction into the previous view instead of a world point.
    vec3 worldDirection = mat3(uCameraWorld) * normalize(view.xyz);
    vec3 previousDirection = mat3(uPrevViewMatrix) * worldDirection;
    vec4 clip = uPrevProjection * vec4(previousDirection, 0.0);
    previousUv = clip.xy / clip.w * 0.5 + 0.5;
  } else {
    vec3 world = (uCameraWorld * view).xyz;
    vec4 clip = uPrevViewProjection * vec4(world, 1.0);
    previousUv = clip.xy / clip.w * 0.5 + 0.5;
  }

  if (previousUv.x < 0.0 || previousUv.x > 1.0 || previousUv.y < 0.0 || previousUv.y > 1.0) {
    outputColor = vec4(current, inputColor.a);
    return;
  }
  vec3 history = clamp(historyLinear(texture2D(tHistory, previousUv).rgb), low, high);
  outputColor = vec4(mix(current, history, uFeedback), inputColor.a);
}
`

function halton(index: number, base: number) {
  let value = 0
  let fraction = 1
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    fraction /= base
    value += fraction * (i % base)
  }
  return value
}

// Halton (2,3) in [-0.5, 0.5] pixels; eight samples repeat.
const JITTER: ReadonlyArray<readonly [number, number]> = Array.from({length: 8}, (_, i) =>
  [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5] as const)

export function createTemporalAA(camera: THREE.PerspectiveCamera) {
  const resolution = new THREE.Vector2(1, 1)
  let historyWidth = 1
  let historyHeight = 1
  let history = createHistory(1, 1)

  function createHistory(width: number, height: number) {
    const texture = new THREE.FramebufferTexture(width, height)
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.generateMipmaps = false
    texture.colorSpace = THREE.NoColorSpace
    return texture
  }

  const uniforms = {
    history: new THREE.Uniform<THREE.Texture>(history),
    valid: new THREE.Uniform(0),
    feedback: new THREE.Uniform(0.9),
    resolution: new THREE.Uniform(new THREE.Vector2(1, 1)),
    inverseProjection: new THREE.Uniform(new THREE.Matrix4()),
    cameraWorld: new THREE.Uniform(new THREE.Matrix4()),
    prevViewProjection: new THREE.Uniform(new THREE.Matrix4()),
    prevProjection: new THREE.Uniform(new THREE.Matrix4()),
    prevViewMatrix: new THREE.Uniform(new THREE.Matrix4()),
  }
  const effect = new Effect('TemporalAA', FRAGMENT, {
    attributes: EffectAttribute.DEPTH,
    blendFunction: BlendFunction.SRC,
    uniforms: new Map<string, THREE.Uniform>([
      ['tHistory', uniforms.history],
      ['uValid', uniforms.valid],
      ['uFeedback', uniforms.feedback],
      ['uResolution', uniforms.resolution],
      ['uInverseProjection', uniforms.inverseProjection],
      ['uCameraWorld', uniforms.cameraWorld],
      ['uPrevViewProjection', uniforms.prevViewProjection],
      ['uPrevProjection', uniforms.prevProjection],
      ['uPrevViewMatrix', uniforms.prevViewMatrix],
    ]),
  })
  const pass = new EffectPass(camera, effect)

  const savedProjection = [0, 0]
  const prevViewProjection = new THREE.Matrix4()
  const prevProjection = new THREE.Matrix4()
  const prevViewMatrix = new THREE.Matrix4()
  const lastPosition = new THREE.Vector3()
  let hasPosition = false
  let lastSegment = Number.NaN
  let jitterIndex = 0
  let valid = false
  let prepared = false

  function ensureHistory(width: number, height: number) {
    if (historyWidth === width && historyHeight === height) return
    historyWidth = width
    historyHeight = height
    history.dispose()
    history = createHistory(width, height)
    uniforms.history.value = history
    valid = false
  }

  function reset() {
    valid = false
  }

  /** Jitter the scene projection for this frame and publish the resolve uniforms. */
  function prepare(renderer: THREE.WebGLRenderer, segment: number) {
    renderer.getDrawingBufferSize(resolution)
    ensureHistory(Math.max(1, Math.round(resolution.x)), Math.max(1, Math.round(resolution.y)))
    const moved = hasPosition && lastPosition.distanceToSquared(camera.position) > 900
    if (segment !== lastSegment || moved) reset()
    lastSegment = segment

    camera.updateMatrixWorld()
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
    const [jx, jy] = JITTER[jitterIndex++ % JITTER.length]
    savedProjection[0] = camera.projectionMatrix.elements[8]
    savedProjection[1] = camera.projectionMatrix.elements[9]
    camera.projectionMatrix.elements[8] += jx * 2 / resolution.x
    camera.projectionMatrix.elements[9] += jy * 2 / resolution.y
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()

    uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse)
    uniforms.cameraWorld.value.copy(camera.matrixWorld)
    uniforms.resolution.value.copy(resolution)
    uniforms.valid.value = valid ? 1 : 0
    prepared = true
  }

  /** Undo the jitter and remember this frame's matrices for the next reprojection. */
  function restore() {
    if (!prepared) return
    prepared = false
    camera.projectionMatrix.elements[8] = savedProjection[0]
    camera.projectionMatrix.elements[9] = savedProjection[1]
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    prevViewProjection.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
    prevProjection.copy(camera.projectionMatrix)
    prevViewMatrix.copy(camera.matrixWorldInverse)
    uniforms.prevViewProjection.value.copy(prevViewProjection)
    uniforms.prevProjection.value.copy(prevProjection)
    uniforms.prevViewMatrix.value.copy(prevViewMatrix)
    lastPosition.copy(camera.position)
    hasPosition = true
  }

  /** Copy the final image into the history texture. Call with the drawing buffer bound. */
  function capture(renderer: THREE.WebGLRenderer) {
    if (historyWidth !== Math.round(resolution.x) || historyHeight !== Math.round(resolution.y)) return
    renderer.copyFramebufferToTexture(history)
    valid = true
  }

  return {pass, prepare, restore, capture, reset}
}
