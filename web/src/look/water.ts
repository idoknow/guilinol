import * as THREE from 'three'
import {atmo, env} from './time'
import {look} from './config'
import {GroundMirrorGate} from './mirror-gate'
import {materialOverhaulUniforms, setOverhaulWaterLevel} from './material-overhaul'
import {skyOverhaulUniforms} from './sky-overhaul'
import {isRendererContextLost} from '../shader-warmup'
import {isStrictMobileDevice} from '../render-config'
import {stepSwimFlowPhase, type SwimFlowPhaseState} from '../swim/water-query'

// M3 水是镜子 (docs/style.md 原则 3): a planar mirror of the whole scene, sampled through gentle
// ripples and mixed with a jade body colour by Fresnel. Water meshes live on layer 1 so the mirror
// camera (layer 0 only) never sees them. The mirror target is flagged as an "XR" target so three
// tone-maps and sRGB-encodes into it exactly like the screen — that keeps display-space fog correct
// inside the reflection, and the water shader can mix everything in display space.
export const WATER_LAYER = 1

const mirrorTarget = new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:true})
mirrorTarget.texture.colorSpace = THREE.SRGBColorSpace
;(mirrorTarget as unknown as {isXRRenderTarget:boolean}).isXRRenderTarget = true
const textureMatrix = new THREE.Matrix4()
const body = {value:new THREE.Color()}, sunLight = {value:new THREE.Color()}

const swimPosUniform = {value: new THREE.Vector4(0, 0, 0, 0)}
const swimFlowPhaseUniform = {value: new THREE.Vector4(0, 0, 0, 0)}
const swimDirUniform = {value: new THREE.Vector4(0, -1, 0, 0)}
const swimWakeUniform = {
  value: [
    new THREE.Vector4(0, 0, 9, 0),
    new THREE.Vector4(0, 0, 9, 0),
    new THREE.Vector4(0, 0, 9, 0),
    new THREE.Vector4(0, 0, 9, 0),
  ],
}
let swimFlowState: SwimFlowPhaseState = {phase1: 0, phase2: 0, weight: 0}
let swimDirX = 0
let swimDirZ = -1
let swimSpeedNorm = 0
let swimWakeIdx = 0
let swimWakeLastX = Infinity
let swimWakeLastZ = Infinity
let swimWakeLastMs = 0

/**
 * IDOK-951: zero-allocation interactive ripple/V-wake & periodic river-flow phase feed into the planar water shader.
 * Uses CPU-accumulated periodic phases (`stepSwimFlowPhase`) so river current never snaps or reverses on bank gradients
 * and never leaks into distant calm lakes. On land (`strength <= 0`), the shader skips swimmer loops via uniform branches.
 */
export function setSwimWaterRipple(
  x: number,
  y: number,
  z: number,
  strength: number,
  flowX = 0,
  flowZ = 0,
  velX = 0,
  velZ = 0,
  strokePhase = 0,
) {
  const s = Math.max(0, Math.min(1, Number.isFinite(strength) ? strength : 0))
  const nowMs = typeof performance !== 'undefined' ? performance.now() : 0
  const dt = swimWakeLastMs > 0 ? Math.min(0.1, Math.max(0, (nowMs - swimWakeLastMs) / 1000)) : 0
  swimWakeLastMs = nowMs

  for (let i = 0; i < 4; i++) {
    const w = swimWakeUniform.value[i]
    if (w.w > 0.005) {
      w.z += dt
      w.w = Math.max(0, w.w - dt * 0.58)
    }
  }

  swimPosUniform.value.set(x, y, z, s)
  swimFlowState = stepSwimFlowPhase(swimFlowState, flowX, flowZ, s, dt)
  swimFlowPhaseUniform.value.set(swimFlowState.phase1, swimFlowState.phase2, swimFlowState.weight, 0)

  const vx = Number.isFinite(velX) ? velX : 0
  const vz = Number.isFinite(velZ) ? velZ : 0
  const spd = Math.hypot(vx, vz)
  const blend = 1 - Math.exp(-8 * dt)
  if (s > 0.02 && spd > 0.15) {
    const ux = vx / spd
    const uz = vz / spd
    swimDirX += (ux - swimDirX) * blend
    swimDirZ += (uz - swimDirZ) * blend
    const dLen = Math.hypot(swimDirX, swimDirZ) || 1
    swimDirX /= dLen
    swimDirZ /= dLen
    swimSpeedNorm += (Math.min(1, spd / 3.2) - swimSpeedNorm) * blend
  } else {
    swimSpeedNorm += (0 - swimSpeedNorm) * (1 - Math.exp(-5 * dt))
    if (swimSpeedNorm < 0.005) swimSpeedNorm = 0
  }
  const phaseVal = Number.isFinite(strokePhase) ? strokePhase : 0
  swimDirUniform.value.set(swimDirX, swimDirZ, swimSpeedNorm, phaseVal)

  if (s > 0.05) {
    const movedSq = (x - swimWakeLastX) ** 2 + (z - swimWakeLastZ) ** 2
    if (movedSq >= 0.75 * 0.75 || !Number.isFinite(swimWakeLastX)) {
      const slot = swimWakeUniform.value[swimWakeIdx]
      swimWakeIdx = (swimWakeIdx + 1) & 3
      slot.set(x, z, 0, Math.min(1, s * 0.85))
      swimWakeLastX = x
      swimWakeLastZ = z
    }
  } else {
    swimWakeLastX = Infinity
    swimWakeLastZ = Infinity
  }
}

// IDOK-1156 月华水光：天空大修开启时月光在涟漪上的碎银光路与镜面高光，legacy 与物理水两条路径共用。
const moonGlitter = `if (uSkyOverhaul > 0.5) {
        float moonVisW = clamp(smoothstep(.25, .75, uNight) + uSkyMood.z * .78, 0.0, 1.0) * (1.0 - .88 * uRain) * smoothstep(0.04, 0.14, uLunarParams.x);
        if (moonVisW > 0.01) {
          vec3 mDir = normalize(uMoonDir);
          vec2 viewHor = normalize(vec2(-v.x, -v.z) + vec2(1e-4));
          vec2 moonHor = normalize(mDir.xz + vec2(1e-4));
          float azAlign = max(dot(normalize(viewHor + n.xz * .75), moonHor), 0.0);
          float pathWide = pow(azAlign, 42.0) * .20;
          float pathSparkle = pow(azAlign, 220.0) * .95 * smoothstep(.012, .085, length(n.xz));
          float moonDistFade = smoothstep(8.0, 42.0, dist) * (1.0 - smoothstep(180.0, 520.0, dist));
          float mDirect = pow(max(dot(reflect(-v, n), mDir), 0.0), 160.0) * .65;
          vec3 moonSpecCol = mix(vec3(.72, .84, 1.0), vec3(.86, .90, 1.0), uSkyMood.z * .4);
          col += moonSpecCol * ((pathWide + pathSparkle) * moonDistFade + mDirect) * moonVisW;
        }
      }`

export const waterMaterial = new THREE.ShaderMaterial({
  fog:true, side:THREE.DoubleSide, polygonOffset:true, polygonOffsetFactor:0, polygonOffsetUnits:-4,
  uniforms:THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{
    tMirror:{value:null},textureMatrix:{value:null},uMirrorLevel:{value:148},uMirrorReady:{value:0},
  }]),
  vertexShader:`attribute float aDepth; uniform mat4 textureMatrix; uniform float uMirrorLevel; varying vec4 vProj; varying float vMismatch; varying float vDepth;
    #include <fog_pars_vertex>
    void main(){
      vec3 transformed = position;
      vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
      vec4 world = modelMatrix * vec4(transformed, 1.0);
      vProj = textureMatrix * world;
      vDepth = aDepth;
      // Ponds sit 2–9 m above the 148 m 漓江 mirror plane; their own banks block that mirror, so they
      // fall back to a soft sky reflection instead of a wrong image.
      vMismatch = smoothstep(.4, 1.5, abs(world.y - uMirrorLevel));
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader:`uniform sampler2D tMirror; uniform vec3 uBody; uniform vec3 uSunLight; uniform vec3 uSun;
    uniform float uTime; uniform float uRain; uniform float uNight; uniform float uMirrorReady;
    uniform float uMaterialOverhaul; uniform float uTwilight;
    uniform float uSkyOverhaul; uniform vec3 uMoonDir; uniform vec4 uSkyMood; uniform vec4 uLunarParams;
    uniform vec4 uSwimPos; uniform vec4 uSwimFlowPhase; uniform vec4 uSwimDir; uniform vec4 uSwimWake[4];
    varying vec4 vProj; varying float vMismatch; varying float vDepth;
    #include <fog_pars_fragment>
    float rh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
    float wn(vec2 p){
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(rh(i), rh(i + vec2(1.0, 0.0)), f.x),
                 mix(rh(i + vec2(0.0, 1.0)), rh(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    vec2 wave(vec2 p, vec2 d, float f, float a, float s){ float k = dot(p, d) * f + uTime * s; return d * (a * f * cos(k)); }
    vec2 waveP(vec2 p, vec2 d, float f, float a, float s, float ph){ float k = dot(p, d) * f + uTime * s + ph; return d * (a * f * cos(k)); }
    void main(){
      vec2 p = vFogWorld.xz;
      float dist = length(vFogWorld - cameraPosition);
      float fp = fwidth(p.x) + fwidth(p.y);
      // Calm 漓江: long slow swells plus fine wind ripples; local swimmer-channel flow uses bounded periodic phase.
      vec2 d3 = normalize(vec2(.7, -.8)), d4 = normalize(vec2(-.9, -.2));
      vec2 g = wave(p, normalize(vec2(1.0, .3)), .21, .06, .55) + wave(p, normalize(vec2(-.45, 1.0)), .37, .035, .8);
      vec2 gFine = waveP(p, d3, 1.3, .009, 1.7, 0.0) + waveP(p, d4, 2.9, .004, 2.6, 0.0);
      if (uSwimFlowPhase.z > .001) {
        float fDist = length(p - uSwimPos.xz);
        float flowMask = uSwimFlowPhase.z * (1.0 - smoothstep(26.0, 68.0, fDist));
        if (flowMask > .001) {
          vec2 gAdv = waveP(p, d3, 1.3, .009, 1.7, uSwimFlowPhase.x) + waveP(p, d4, 2.9, .004, 2.6, uSwimFlowPhase.y);
          gFine = mix(gFine, gAdv, flowMask);
        }
      }
      g += gFine;
      float fine = 1.0 - smoothstep(.15, .9, fp);
      if (uMaterialOverhaul > .5) {
        // IDOK-1156 v3: Nyquist-guarded domain-warped capillary wind ripples (ZERO periodic diamond moire!)
        float capMid = 1.0 - smoothstep(.04, .18, fp);
        float capHi  = 1.0 - smoothstep(.015, .085, fp);
        if (capMid > .005) {
          float w1 = wn(p * .28 + vec2(uTime * .06, -uTime * .05));
          float w2 = wn(p * .61 + vec2(-uTime * .04, uTime * .07) + 4.3);
          vec2 pw = p + vec2(w1 - .5, w2 - .5) * 1.15;
          float windMod = .55 + .55 * wn(p * .042 + vec2(uTime * .03, uTime * .02));
          vec2 gCap = (wave(pw, normalize(vec2(.89, .45)), 3.1, .0036, 1.8)
            + wave(pw, normalize(vec2(-.41, .91)), 4.7, .0022, 2.4)) * capMid;
          if (capHi > .005) {
            gCap += wave(pw + vec2(w2 * .6, -w1 * .6), normalize(vec2(.61, -.79)), 7.6, .0010, 3.1) * capHi;
          }
          g += gCap * windMod;
        }
      }
      g *= mix(.35, 1.0, fine);
      // Rain: expanding rings in a jittered 1.6 m grid.
      if (uRain > .01) {
        for (int i = 0; i < 2; i++) {
          vec2 q = p / 1.6 + float(i) * .5, cell = floor(q);
          vec2 c = cell + .2 + .6 * vec2(rh(cell), rh(cell + 7.1));
          float life = fract(uTime * .9 + rh(cell + 3.3)), r = life * .9;
          vec2 dv = q - c; float d = length(dv);
          float ring = sin((d - r) * 28.0) * exp(-abs(d - r) * 14.0) * (1.0 - life);
          g += (dv / max(d, 1e-3)) * ring * .22 * uRain * fine;
        }
      }
      // Separate calm ambient surface slope gAmb from swimmer-driven ripples gSwim so untouched water ahead stays
      // glass-calm while the swimmer's bow wave, shoulder collar, stroke rings, and Kelvin V-wake physically bend reflections.
      // Every spatial envelope is smoothly windowed to 0.0 strictly inside its bounding guard (zero straight cutoff seams).
      vec2 gAmb = g;
      vec2 gSwim = vec2(0.0);
      float swimFoam = 0.0;
      if (uSwimPos.w > .01) {
        vec2 sd = p - uSwimPos.xz;
        float sr = length(sd);
        float moveAmt = uSwimDir.z;
        float strokePulse = mix(.68, 1.0, .5 + .5 * sin(uSwimDir.w * 2.0));
        if (sr < 4.5) {
          float collarWin = 1.0 - smoothstep(2.4, 4.3, sr);
          float ang = atan(sd.y, sd.x);
          float n1 = wn(p * 2.0 + vec2(uTime * .45, -uTime * .38));
          float n2 = wn(p * 4.4 - vec2(uTime * .62, uTime * .51));
          float srWarp = sr + (n1 - .5) * .42 + sin(ang * 3.0 + uSwimDir.w) * .10;
          float envR = exp(-sr * 1.25) * collarWin * uSwimPos.w * (.50 + .50 * n2);
          float sw = sin(srWarp * 7.2 - uSwimDir.w * 2.2 - uTime * 2.4);
          float collarAmp = mix(.065, .20 * strokePulse, moveAmt);
          gSwim += (sd / max(sr, .12)) * sw * collarAmp * envR * fine;
          // Delicate organic waterline collar shimmer around shoulders/hands (no foggy blob).
          float collar = exp(-sr * 2.45) * collarWin * smoothstep(.42, .88, n2 * .64 + (.5 + .5 * sw) * .36);
          swimFoam += collar * uSwimPos.w * mix(.22, .38, moveAmt);
        }
        if (moveAmt > .04 && sr < 9.5) {
          float wakeOuterWin = 1.0 - smoothstep(6.8, 9.2, sr);
          vec2 fwd = uSwimDir.xy;
          vec2 right = vec2(-fwd.y, fwd.x);
          float along = dot(-sd, fwd);
          float signedAcross = dot(sd, right);
          float across = abs(signedAcross);
          // Smooth centerline sign avoids any hard discontinuity right down across == 0.
          float sideSign = smoothstep(-.24, .24, signedAcross) * 2.0 - 1.0;
          vec2 outDir = right * sideSign;
          float nW = wn(p * 3.0 - fwd * (uTime * 1.9));
          float nW2 = wn(p * 6.2 + right * (uTime * .7));

          // 1) Forward curved bow wave pushed ahead of chest & shoulders (smoothly windowed, zero hard chop).
          float bowWin = smoothstep(-1.35, -.75, along) * (1.0 - smoothstep(.35, 1.25, along))
            * (1.0 - smoothstep(1.15, 2.15, across)) * wakeOuterWin;
          if (bowWin > .001) {
            float bowCenter = -.32 + across * across * .26;
            float bowEnv = exp(-pow((along - bowCenter) * 2.6, 2.0)) * exp(-across * across * .85) * bowWin * moveAmt;
            float bowWave = sin((along - bowCenter) * 12.5 - uTime * 3.8 + nW * 1.5);
            vec2 bowSlopeDir = normalize(fwd * .62 + outDir * (.78 * smoothstep(.05, .45, across)));
            gSwim += bowSlopeDir * bowWave * .26 * bowEnv * strokePulse * fine;
            swimFoam += bowEnv * smoothstep(.44, .86, nW) * .28;
          }

          // 2) Crisp twin Kelvin V-wake arms + subtle centerline kick turbulence trailing behind swimmer.
          float trailWin = smoothstep(-.45, .28, along) * (1.0 - smoothstep(5.2, 8.2, along)) * wakeOuterWin;
          if (trailWin > .001) {
            float alongPos = max(along, 0.0);
            float wakeW = .30 + alongPos * .37;
            float armDist = abs(across - wakeW);
            float armFade = trailWin * exp(-alongPos * .32);
            // Multi-crest Kelvin wave train along each V-arm for crisp undulating reflection ripples
            float vArm = exp(-armDist * armDist * 7.5) * armFade * moveAmt;
            float vWave = sin(armDist * 13.5 - uTime * 5.2 + nW * 1.5);
            gSwim += outDir * vWave * .30 * vArm * (.60 + .40 * nW) * fine;

            // Narrow centerline kick trail behind feet
            float kickEnv = exp(-(across * across) / (.11 + alongPos * .09)) * smoothstep(.22, .72, along) * exp(-alongPos * .44) * trailWin * moveAmt;
            float kickWave = sin(along * 9.0 - uTime * 7.0 + nW2 * 2.4);
            gSwim += (outDir * kickWave + fwd * cos(along * 6.8 - uTime * 5.8)) * .15 * kickEnv * fine;

            // Crisp lacy V-crest & narrow slipstream foam (never a muddy solid patch)
            float vCrestFoam = exp(-armDist * armDist * 16.0) * armFade * moveAmt * smoothstep(.42, .86, nW) * .42;
            float slipFoam = exp(-(across * across) / (.08 + alongPos * .06)) * armFade * moveAmt * smoothstep(.46, .88, nW * .60 + nW2 * .40) * .30;
            swimFoam += vCrestFoam + slipFoam;
          }
        }
        for (int i = 0; i < 4; i++) {
          vec4 wk = uSwimWake[i];
          if (wk.w > .01) {
            vec2 wd = p - wk.xy;
            float wr = length(wd);
            float rad = .24 + wk.z * 1.35;
            if (wr < rad + 1.25) {
              float ringWin = 1.0 - smoothstep(rad + .65, rad + 1.20, wr);
              float nK = wn(p * 3.1 + float(i) * 1.7);
              float band = exp(-pow(wr - rad, 2.0) * 6.5) * ringWin * wk.w * (.42 + .58 * nK);
              if (band > .005) {
                gSwim += (wd / max(wr, .10)) * sin((wr - rad) * 10.0 + nK * 2.0) * .17 * band * fine;
                swimFoam += band * smoothstep(.48, .88, nK) * .18;
              }
            }
          }
        }
        g += gSwim;
      }
      vec3 v = normalize(cameraPosition - vFogWorld);
      if (!gl_FrontFacing) {
        vec3 nUp = normalize(vec3(g.x * 2.1, -1.0, g.y * 2.1));
        float upDot = clamp(dot(nUp, v), 0.0, 1.0);
        // Smoothly fade Snell's window near shallow shoreline edges so the water-mesh boundary never shows a hard cut underwater.
        float shoreUwFade = smoothstep(.08, .65, max(vDepth, 0.0));
        float windowMask = smoothstep(.22, .68, upDot) * shoreUwFade;
        // Non-orthogonal domain-warped organic caustics (no sin*cos checkerboard grid) with crisp liquid filigree.
        vec2 cp = p * .62 + g * 2.4;
        float nWarp = wn(cp * 1.35 + vec2(uTime * .24, -uTime * .19));
        float c1 = sin(dot(cp, vec2(2.15, .68)) + uTime * 1.7 + nWarp * 3.4);
        float c2 = sin(dot(cp, vec2(-1.28, 2.34)) - uTime * 1.45 + c1 * .78);
        float c3 = sin(dot(cp, vec2(.52, -2.46)) + uTime * 1.95 + c2 * .68);
        float ridge = 1.0 - abs(c1 * .44 + c2 * .36 + c3 * .20);
        float caustic = pow(clamp(ridge, 0.0, 1.0), 3.6) * smoothstep(.14, .74, wn(cp * 2.0 - vec2(uTime * .32, uTime * .24)));
        vec3 uwFogCol = mix(vec3(.08, .31, .31), vec3(.025, .085, .105), uNight);
        vec3 deepWater = mix(vec3(.07, .28, .29), vec3(.02, .08, .10), uNight);
        vec3 skyThrough = mix(vec3(.48, .84, .82), uHorizon * .92 + vec3(.18, .34, .32), .40) * (1.0 - uNight * .72);
        vec3 underCol = mix(deepWater, skyThrough, windowMask * .90);
        underCol += vec3(.36, .76, .70) * caustic * (.26 + .74 * windowMask) * shoreUwFade * (1.0 - uNight * .75);
        underCol += uSunLight * pow(max(dot(reflect(-v, nUp), -uSun), 0.0), 32.0) * .82 * windowMask;
        float uwFog = 1.0 - exp(-dist * .11);
        float horizonBlend = 1.0 - smoothstep(0.0, .18, upDot);
        underCol = mix(underCol, uwFogCol, clamp(max(uwFog, horizonBlend * .96), 0.0, 1.0));
        gl_FragColor = vec4(underCol, 1.0);
        return;
      }
      vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
      vec2 nAmbXZ = normalize(vec3(-gAmb.x, 1.0, -gAmb.y)).xz;
      float cosT = clamp(dot(n, v), 0.0, 1.0);
      // Calm ambient grazing sway near the swimmer so undisturbed water ahead stays quiet while wake bends reflections.
      float calmSwim = 1.0 - uSwimPos.w * .58 * (1.0 - smoothstep(6.0, 34.0, dist));
      float distFade = mix(1.0, .32, smoothstep(55.0, 820.0, dist));
      vec2 swimReflN = vec2(-gSwim.x, -gSwim.y) * (.17 * distFade);
      if (uMaterialOverhaul < .5) {
        float fresnel = mix(.3, 1.0, pow(1.0 - cosT, 3.0)) * (1.0 - .25 * uRain);
        float reflDistort = (.044 + .05 * uRain) * calmSwim;
        vec2 uv = vProj.xy / vProj.w + nAmbXZ * reflDistort * mix(1.0, .35, smoothstep(60.0, 900.0, dist)) + swimReflN;
        vec3 refl = texture2D(tMirror, clamp(uv, .001, .999)).rgb;
        refl = mix(refl, mix(uHorizon, uBody, .35), max(vMismatch, 1.0 - uMirrorReady));
        vec3 col = mix(uBody, refl, fresnel * .94);
        col = mix(col, mix(vec3(.92, .98, .96), uBody, .20 + uNight * .55), clamp(swimFoam, 0.0, .48));
        // Sun / moon glitter on the ripples.
        float spec = pow(max(dot(reflect(-v, n), uSun), 0.0), 220.0);
        col += uSunLight * spec * 1.4;
        ${moonGlitter}
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
        return;
      }

      // IDOK-1156 Module C: Physical Guilin Optical Water (calibrated to real Li River & Shanhu refs)
      float depth = max(vDepth, 0.0);
      float shoreNoise = wn(p * .55 + vec2(uTime * .08, -uTime * .06));
      float effDepth = max(depth + (shoreNoise - .5) * .22, 0.0);

      // True Schlick Fresnel (F0 = 0.025) so grazing angles mirror sharply (70-92%) while steeper angles reveal depth
      float schlick = .025 + .975 * pow(1.0 - cosT, 4.4);
      // Slight gentle boost at mid angles so Guilin's iconic "水是镜子" silhouette reflections remain clear
      float fresnel = clamp(mix(schlick, .22 + .78 * pow(1.0 - cosT, 3.2), .36), .04, .96) * (1.0 - .26 * uRain);
      // Suppress grazing reflection right at the 0..0.18m shoreline wet edge so shallow rocks/meniscus read cleanly
      float shoreReflAtten = smoothstep(.02, .30, effDepth);
      fresnel *= mix(.35, 1.0, shoreReflAtten);

      // Anisotropic reflection distortion: calm undisturbed water ahead, strong wake-coupled refraction along swimmer path
      float duskNight = max(uNight, uTwilight * .85);
      float reflDistort = (.036 + .048 * uRain) * calmSwim * distFade;
      vec2 anisoN = vec2(nAmbXZ.x * mix(1.0, .72, duskNight), nAmbXZ.y * mix(1.0, 1.38, duskNight));
      vec2 uv = vProj.xy / vProj.w + anisoN * reflDistort + swimReflN;
      vec3 refl = texture2D(tMirror, clamp(uv, .002, .998)).rgb;
      // Dusk/night 碎金碎银: 4-tap vertical ripple-refraction drag strictly on true light sources (>0.76 dusk / >0.56 night),
      // broken into organic rotated-noise horizontal liquid shards (ZERO Cartesian grid artifacts).
      if (duskNight > .05 && uMirrorReady > .5 && vMismatch < .5) {
        float sFade = mix(1.0, .38, smoothstep(40.0, 340.0, dist)) * (1.0 - smoothstep(.10, .42, fp));
        float sv = (.0042 + abs(n.z) * .016) * duskNight * sFade;
        float jx = (wn(p * 1.4 + vec2(uTime * .6, 0.0)) - .5) * .0038 * sFade;
        vec3 t1 = texture2D(tMirror, clamp(uv + vec2( jx, sv), .002, .998)).rgb;
        vec3 t2 = texture2D(tMirror, clamp(uv + vec2(-jx, -sv), .002, .998)).rgb;
        vec3 t3 = texture2D(tMirror, clamp(uv + vec2(-jx * 1.5, sv * 2.1), .002, .998)).rgb;
        vec3 t4 = texture2D(tMirror, clamp(uv + vec2( jx * 1.5, -sv * 2.1), .002, .998)).rgb;
        float hotThr = mix(.76, .56, uNight);
        vec3 hot = (max(t1 - hotThr, 0.0) + max(t2 - hotThr, 0.0)) * .72 + (max(t3 - hotThr, 0.0) + max(t4 - hotThr, 0.0)) * .44;
        vec2 vdir = normalize(p - cameraPosition.xz + 1e-4);
        vec2 vacross = vec2(-vdir.y, vdir.x);
        float aCoord = dot(p, vacross), dCoord = dot(p, vdir);
        float warpS = wn(p * .27 + vec2(uTime * .08, -uTime * .07));
        float sh1 = wn(vec2(aCoord * .42 + warpS * 1.8, dCoord * 2.1 + uTime * .75));
        float sh2 = wn(vec2(aCoord * .78 - warpS * 1.4, dCoord * 3.8 - uTime * .55) + 7.3);
        float shardMask = mix(.38, 1.55, smoothstep(.34, .76, sh1 * .58 + sh2 * .42));
        vec3 selfHot = max(refl - hotThr, 0.0);
        refl += (hot * shardMask * .92 + selfHot * (shardMask - 1.0) * .45) * duskNight * sFade;
      }
      refl = mix(refl, mix(uHorizon * .88, uBody * .85, .38), max(vMismatch, 1.0 - uMirrorReady));

      // Dusk/night physical darkening of the water body toward deep ink-jade #0D1816 (display space)
      float darkK = mix(1.0, .42, uTwilight * (1.0 - uNight)) * mix(1.0, .22, uNight);
      vec3 inkJade = vec3(.051, .094, .086) * mix(1.0, .62, uNight);

      // Beer-Lambert optical water volume: damp dark cobble shelf -> mid Guilin jade-olive -> deep ink-jade
      float dayLit = (1.0 - uNight * .82) * (1.0 - .32 * uRain);
      // Sober wet grey-brown river cobbles (darkened right at edge so shoreline merges seamlessly with damp rock)
      vec3 shallowBedCol = mix(vec3(.14, .16, .12), vec3(.24, .23, .17), wn(p * 1.45) * .65 + wn(p * 4.8) * .35);
      float pebble = wn(p * 6.8 + n.xz * .6) * .55 + wn(p * 15.5 + n.xz * .8) * .45;
      shallowBedCol *= (.78 + .36 * pebble) * darkK * (1.0 - .22 * uRain);
      // Animated shallow-water sunlight caustics peak in 0.25..0.95m water (fade to 0 at shoreline edge!)
      float shallowMask = smoothstep(.08, .32, effDepth) * exp(-effDepth * 1.95) * (1.0 - smoothstep(28.0, 120.0, dist));
      if (shallowMask > .01 && dayLit > .15) {
        vec2 cp = p * .92 + g * 3.1;
        float nw = wn(cp * 1.4 + vec2(uTime * .28, -uTime * .22));
        float c1 = sin(dot(cp, vec2(2.3, .85)) + uTime * 1.85 + nw * 3.2);
        float c2 = sin(dot(cp, vec2(-1.4, 2.2)) - uTime * 1.55 + c1 * .75);
        float caustic = pow(clamp(1.0 - abs(c1 * .52 + c2 * .48), 0.0, 1.0), 3.4);
        shallowBedCol += uSunLight * caustic * .20 * shallowMask * dayLit * (1.0 - .75 * uRain);
      }

      // Mid & deep Guilin water body calibrated to real refs (#08/#01: desaturated subtropical olive-jade, not neon teal)
      vec3 midJade = mix(vec3(.25, .39, .34), uBody * .84, .48) * darkK;
      vec3 deepJade = mix(vec3(.11, .21, .19), uBody * .44, .42) * darkK;
      midJade = mix(midJade, inkJade * 1.35, duskNight * .45);
      deepJade = mix(deepJade, inkJade, duskNight * .70);
      vec3 waterVol = mix(midJade, deepJade, 1.0 - exp(-effDepth * .68));
      // Soft Beer-Lambert wavelength transmittance (red absorbs first) dissolving the cobble shelf into jade
      vec3 trans = exp(-effDepth * vec3(1.25, .75, .90));
      vec3 refracted = mix(waterVol, shallowBedCol, clamp(trans, vec3(0.0), vec3(1.0)));

      // Subtle forward backlit jade subsurface scatter when looking toward low sun across gentle ripples
      float backScatter = pow(max(dot(v, -uSun), 0.0), 4.0) * (1.0 - cosT) * smoothstep(.2, 1.4, effDepth);
      refracted += vec3(.08, .22, .16) * backScatter * dayLit * .55;

      vec3 col = mix(refracted, refl, fresnel);

      // No shoreline foam outline (it traced the 4 m grid). Instead: natural wet-dark contact falloff over
      // effDepth < 0.35 m so the bank nestles into damp stone and the low-poly edge disappears.
      float shoreContact = 1.0 - smoothstep(.0, .35, effDepth);
      col *= 1.0 - .30 * shoreContact * shoreContact;
      vec3 foamTint = mix(vec3(.88, .92, .89), uBody * .9 + vec3(.14), .24 + uNight * .55);
      col = mix(col, foamTint, clamp(swimFoam, 0.0, .52));

      // Crisp dual-lobe sun/moon glitter (pinpoint diamond sparkle + soft directional water sheen)
      vec3 rDir = reflect(-v, n);
      float rSun = max(dot(rDir, uSun), 0.0);
      float specSharp = pow(rSun, 420.0) * 1.85 * (1.0 - .75 * uRain);
      float specBroad = pow(rSun, 44.0) * .18 * (1.0 - .55 * uRain);
      col += uSunLight * (specSharp + specBroad) * mix(.35, 1.0, shoreReflAtten);
      ${moonGlitter}
      gl_FragColor = vec4(col, 1.0);
      #include <fog_fragment>
    }`,
})
Object.assign(waterMaterial.uniforms,atmo,{
  uBody:body,
  uSunLight:sunLight,
  uMaterialOverhaul:materialOverhaulUniforms.uMaterialOverhaul,
  uTwilight:materialOverhaulUniforms.uTwilight,
  uSkyOverhaul:skyOverhaulUniforms.uSkyOverhaul,
  uMoonDir:skyOverhaulUniforms.uMoonDir,
  uSkyMood:skyOverhaulUniforms.uSkyMood,
  uLunarParams:skyOverhaulUniforms.uLunarParams,
  uSwimPos:swimPosUniform,
  uSwimFlowPhase:swimFlowPhaseUniform,
  uSwimDir:swimDirUniform,
  uSwimWake:swimWakeUniform,
})
waterMaterial.uniforms.tMirror.value = mirrorTarget.texture
waterMaterial.uniforms.textureMatrix.value = textureMatrix

type WaterPatch = {x:number; z:number; level:number; box:THREE.Box3; probes:THREE.Vector3[]}
type FarWaterPatch = {box:THREE.Box3; hidden:boolean; start:number; count:number}
const live = new Set<WaterPatch>()
let farPatches:FarWaterPatch[] = []

function finish(positions:Float32Array, level:number, x:number, z:number, depths?:Float32Array) {
  if(!positions.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3))
  const vCount = positions.length / 3
  const dAttr = depths && depths.length === vCount ? depths : new Float32Array(vCount).fill(4.5)
  geometry.setAttribute('aDepth',new THREE.BufferAttribute(dAttr,1))
  geometry.computeBoundingSphere()
  const mesh = new THREE.Mesh(geometry,waterMaterial)
  mesh.layers.set(WATER_LAYER); mesh.userData.level = level; mesh.position.set(x,0,z)
  return mesh
}

export function chunkWater(water:Int16Array, bed:Int16Array, x:number, z:number) {
  const positions:number[] = [], depths:number[] = [], counts = new Map<number,number>()
  let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity, minZ=Infinity, maxZ=-Infinity
  for(let row=0;row<64;row++) for(let col=0;col<64;col++) {
    let level = -Infinity, wet = 0
    const corner=row*65+col, corners=[corner,corner+65,corner+1,corner+66]
    for(const at of corners) if(water[at]!==-32768) {wet++; level = Math.max(level,water[at]/10)}
    if(!wet) continue
    counts.set(level,(counts.get(level)??0)+1)
    const x0=x+col*4,z0=z+row*4,x1=x0+4,z1=z0+4
    if(x0<minX) minX=x0; if(x1>maxX) maxX=x1
    if(level<minY) minY=level; if(level>maxY) maxY=level
    if(z0<minZ) minZ=z0; if(z1>maxZ) maxZ=z1
    if(wet===4&&corners.every(at=>water[at]===water[corner]&&water[at]>bed[at])){
      const d00=Math.max(0,(water[corner]-bed[corner])/10)
      const d01=Math.max(0,(water[corner+65]-bed[corner+65])/10)
      const d10=Math.max(0,(water[corner+1]-bed[corner+1])/10)
      const d11=Math.max(0,(water[corner+66]-bed[corner+66])/10)
      positions.push(x0,level,z0, x0,level,z1, x1,level,z0, x1,level,z0, x0,level,z1, x1,level,z1)
      depths.push(d00, d01, d10, d10, d01, d11)
      continue
    }
    for(const triangle of [[corner,corner+65,corner+1],[corner+1,corner+65,corner+66]]){
      const levels=triangle.map(at=>water[at]).filter(value=>value!==-32768)
      if(!levels.length)continue
      const shoreLevel=Math.min(...levels)
      const vertices=triangle.map(at=>{
        const height=water[at]===-32768?shoreLevel:water[at]
        return {x:x+4*(at%65),z:z+4*Math.floor(at/65),y:height/10,depth:height-bed[at]}
      })
      const clipped:{x:number;y:number;z:number;depthM:number}[]=[]
      for(let index=0;index<3;index++){
        const start=vertices[index],end=vertices[(index+1)%3]
        if(start.depth>0)clipped.push({x:start.x,y:start.y,z:start.z,depthM:start.depth/10})
        if((start.depth>0)!==(end.depth>0)){
          const t=start.depth/(start.depth-end.depth)
          clipped.push({x:start.x+t*(end.x-start.x),y:start.y+t*(end.y-start.y),z:start.z+t*(end.z-start.z),depthM:0})
        }
      }
      for(let index=2;index<clipped.length;index++)for(const vertex of [clipped[0],clipped[index-1],clipped[index]]){
        positions.push(vertex.x,vertex.y,vertex.z);depths.push(vertex.depthM);minY=Math.min(minY,vertex.y)
      }
    }
  }
  if(!positions.length) return null
  const dominant = [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0] ?? 0
  const box = new THREE.Box3(new THREE.Vector3(minX,minY-.5,minZ),new THREE.Vector3(maxX,maxY+.5,maxZ))
  const probes=new Map<number,THREE.Vector3>()
  for(let offset=0;offset<positions.length;offset+=9){
    const px=(positions[offset]+positions[offset+3]+positions[offset+6])/3
    const pz=(positions[offset+2]+positions[offset+5]+positions[offset+8])/3
    const cell=Math.floor((pz-z)/12)*32+Math.floor((px-x)/12)
    if(!probes.has(cell))probes.set(cell,new THREE.Vector3(px,positions[offset+1],pz))
  }
  const patch:WaterPatch = {x, z, level:dominant, box,probes:[...probes.values()]}
  live.add(patch)
  return {positions:Float32Array.from(positions), depths:Float32Array.from(depths), level:dominant, dispose(){live.delete(patch)}}
}

const srgbLut = Float32Array.from({length:256},(_,i)=>{
  const c = i/255
  return c<=.04045 ? c/12.92 : Math.pow((c+.055)/1.055,2.4)
})

// Far water under the overview terrain: water pixels of overview.png (4 m/px) decide which 32 m cells
// hold water; the underlay grid equals the water level there. Cells under a loaded chunk are hidden.
function bitmapWater(bitmap:ImageBitmap,width:number) {
  const canvas = new OffscreenCanvas(bitmap.width,bitmap.height), ctx = canvas.getContext('2d',{willReadFrequently:true})!
  ctx.drawImage(bitmap,0,0); bitmap.close()
  const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data, px = canvas.width/width
  const target = new THREE.Color(look.waterBaked), tr = target.r, tg = target.g, tb = target.b
  const cw = canvas.width, ch = canvas.height
  const wet = (x:number,z:number)=>{
    const i = ((z*px|0)<ch ? (z*px|0) : ch-1)*cw + ((x*px|0)<cw ? (x*px|0) : cw-1) << 2
    return Math.abs(srgbLut[pixels[i]]-tr)+Math.abs(srgbLut[pixels[i+1]]-tg)+Math.abs(srgbLut[pixels[i+2]]-tb)<.06
  }
  return (x:number,z:number)=>wet(x+2,z+2)||wet(x+6,z+6)
}

export async function farWater(manifest:{extent:[number,number,number,number],chunkSize:number,overview:{step:number}}, water:ImageBitmap|Uint8Array, underlay:Int16Array) {
  const [left,top,width,depth] = manifest.extent, step = manifest.overview.step, cols = width/step, rows = depth/step
  const wet = water instanceof Uint8Array ? (x:number,z:number)=>{
    const bit=(z/8)*(width/8)+x/8
    return (water[bit>>3] & (1<<(bit%8)))!==0
  } : bitmapWater(water,width)
  const per = manifest.chunkSize/step, positions:number[] = [], ranges = new Map<string,FarWaterPatch>()
  const nextFar:FarWaterPatch[] = []
  for(let tz=0;tz<rows;tz+=per) for(let tx=0;tx<cols;tx+=per) {
    const start = positions.length/3
    let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity, minZ=Infinity, maxZ=-Infinity
    const endX=Math.min(cols,tx+per)*step
    let previous = new Map<string,number>()
    for(let z0=tz*step;z0<Math.min(rows,tz+per)*step;z0+=8){
      const current = new Map<string,number>()
      const row=Math.floor(z0/step),z1=z0+8
      let startX=tx*step,level=NaN
      for(let x1=tx*step;x1<=endX;x1+=8){
        let next=NaN
        if(x1<endX&&wet(x1,z0)){
          const cell=row*(cols+1)+Math.floor(x1/step),below=cell+cols+1
          next=Math.min(underlay[cell],underlay[cell+1],underlay[below],underlay[below+1])/10
        }
        if(Object.is(level,next))continue
        const x0=startX;startX=x1
        if(Number.isFinite(level)){
          minX=Math.min(minX,left+x0);maxX=Math.max(maxX,left+x1)
          minY=Math.min(minY,level);maxY=Math.max(maxY,level)
          minZ=Math.min(minZ,top+z0);maxZ=Math.max(maxZ,top+z1)
          const key=x0+','+x1+','+level
          const offset=previous.get(key)
          if(offset===undefined){
            current.set(key,positions.length)
            positions.push(x0,level,z0, x0,level,z1, x1,level,z0, x1,level,z0, x0,level,z1, x1,level,z1)
          }else{
            current.set(key,offset)
            positions[offset+5]=positions[offset+14]=positions[offset+17]=z1
          }
        }
        level=next
      }
      previous=current
    }
    const count = positions.length/3-start
    if(count){
      const box = new THREE.Box3(new THREE.Vector3(minX,minY-.5,minZ),new THREE.Vector3(maxX,maxY+.5,maxZ))
      const patch = {box, hidden:false, start, count}
      nextFar.push(patch)
      ranges.set(`${left+tx*step},${top+tz*step}`,patch)
    }
  }
  farPatches = nextFar
  const mesh = finish(Float32Array.from(positions),148,left,top)!
  const indices = new THREE.BufferAttribute(new Uint32Array(positions.length/3),1)
  indices.setUsage(THREE.DynamicDrawUsage)
  mesh.geometry.setIndex(indices)
  const frustum=new THREE.Frustum(), projection=new THREE.Matrix4(), previousProj=new THREE.Matrix4()
  const previousPos=new THREE.Vector3(Infinity,0,0), previousQuat=new THREE.Quaternion()
  let dirty=true
  return {mesh,update(camera:THREE.PerspectiveCamera){
    camera.updateMatrixWorld()
    const moved=dirty ||
      !previousProj.equals(camera.projectionMatrix) ||
      camera.position.distanceToSquared(previousPos)>=.0625 ||
      previousQuat.angleTo(camera.quaternion)>=.002
    if(!moved)return
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    previousProj.copy(camera.projectionMatrix); previousPos.copy(camera.position); previousQuat.copy(camera.quaternion); dirty=false
    frustum.setFromProjectionMatrix(projection)
    // Only wet cells participate. Each run has an immutable, unique source start.
    // Reuse a matching prefix and mark just the rewritten suffix for upload.
    const data=indices.array
    let cursor=0, changed=-1
    for(const patch of nextFar){
      if(patch.hidden || !frustum.intersectsBox(patch.box))continue
      const {start,count}=patch
      if(changed<0 && cursor<mesh.geometry.drawRange.count && data[cursor]===start && indices.version>0){
        cursor+=count
        continue
      }
      if(changed<0)changed=cursor
      for(let i=start;i<start+count;i++)data[cursor++]=i
    }
    if(changed>=0){
      // A culled mesh may still have an earlier unconsumed update range.
      const first=indices.updateRanges.length ? Math.min(indices.updateRanges[0].start,changed) : changed
      indices.clearUpdateRanges()
      indices.addUpdateRange(first,cursor-first)
      indices.needsUpdate=true
    }
    mesh.geometry.setDrawRange(0,cursor)
    mesh.visible=cursor>0
  },toggle(tile:{x:number,z:number},show:boolean){
    const patch=ranges.get(`${tile.x},${tile.z}`)
    if(patch){patch.hidden=!show;dirty=true}
  }}

}

// Mirror pass: reflect the camera in the plane y = level of the nearest loaded water, oblique-clip
// below it, render at half resolution into the mirror target.
const mirrorCamera = new THREE.PerspectiveCamera(), clip = new THREE.Plane(), q = new THREE.Vector4(), c4 = new THREE.Vector4()
const size = new THREE.Vector2(), target = new THREE.Vector3(), forward = new THREE.Vector3()
const mainFrustum = new THREE.Frustum(), mainProj = new THREE.Matrix4()
let level = 148
const lastView=new THREE.Matrix4(), lastProjection=new THREE.Matrix4()
let lastReflection=-Infinity, lastLevel=NaN, lastWaterFrame=0
const lastSun=new THREE.Vector3()
const lastPosition=new THREE.Vector3(),lastRotation=new THREE.Quaternion()
const groundGate=new GroundMirrorGate()
let groundLevel=148
export function isWaterInView(camera:THREE.PerspectiveCamera, blocked?:(eye:THREE.Vector3,water:THREE.Vector3)=>boolean) {
  camera.updateMatrixWorld()
  mainFrustum.setFromProjectionMatrix(mainProj.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
  for(const patch of live){
    if(!mainFrustum.intersectsBox(patch.box))continue
    if(!blocked)return true
    const eye=camera.position, {min,max}=patch.box
    const radiusSq=groundGate.radius**2
    if(Math.max(min.x-eye.x,0,eye.x-max.x)**2+Math.max(min.z-eye.z,0,eye.z-max.z)**2>radiusSq)continue
    for(const probe of patch.probes){
      if((probe.x-eye.x)**2+(probe.z-eye.z)**2<=radiusSq && mainFrustum.containsPoint(probe) && !blocked(eye,probe)){
        groundLevel=probe.y
        return true
      }
    }
  }
  if(blocked)return false
  for(const fp of farPatches) if(!fp.hidden && mainFrustum.intersectsBox(fp.box)) return true
  return false
}
export function currentMirrorLevel(camera:THREE.PerspectiveCamera) {
  let best = Infinity
  for(const patch of live) {
    const d = patch.x+128-camera.position.x, e = patch.z+128-camera.position.z, dist = d*d+e*e
    if(dist<best){best=dist;level=patch.level}
  }
  return level
}

/**
 * IDOK-447: zero-allocation horizontal distance (m) from (x, z) to the nearest live/far water surface,
 * capped at `maxDist` so ambient water audio reads world water data directly without duplicating polygons.
 */
export function distanceToWater(x:number, z:number, maxDist=96):number {
  let bestSq = maxDist * maxDist
  for (const patch of live) {
    const {min, max} = patch.box
    const dx = x < min.x ? min.x - x : x > max.x ? x - max.x : 0
    const dz = z < min.z ? min.z - z : z > max.z ? z - max.z : 0
    if (dx * dx + dz * dz >= bestSq) continue
    for (const probe of patch.probes) {
      const pdx = probe.x - x
      const pdz = probe.z - z
      const dSq = pdx * pdx + pdz * pdz
      if (dSq < bestSq) bestSq = dSq
    }
  }
  if (bestSq < maxDist * maxDist) {
    // Probes sit on 12 m cell centers (~6 m half-cell radius to shoreline).
    return Math.max(0, Math.sqrt(bestSq) - 6)
  }
  for (const fp of farPatches) {
    if (fp.hidden) continue
    const {min, max} = fp.box
    const dx = x < min.x ? min.x - x : x > max.x ? x - max.x : 0
    const dz = z < min.z ? min.z - z : z > max.z ? z - max.z : 0
    const dSq = dx * dx + dz * dz
    if (dSq < bestSq) bestSq = dSq
  }
  return Math.sqrt(bestSq)
}
// skip: the first frame is budgeted (≤2 s), so the mirror starts one frame later with a sky-tint fallback.
export function prepareMirror(camera:THREE.PerspectiveCamera,skip:boolean,blocked?:(eye:THREE.Vector3,water:THREE.Vector3)=>boolean){
  const now=performance.now()
  const visible=!skip && camera.position.y<=4000 && isWaterInView(camera,blocked)
  const plane=blocked?groundLevel:visible?currentMirrorLevel(camera):level
  const hardSkip=skip||camera.position.y>4000||camera.position.y<plane+.2
  if(!blocked||hardSkip){
    groundGate.reset(now)
    waterMaterial.uniforms.uMirrorReady.value=visible&&!hardSkip?1:0
    return visible&&!hardSkip?plane:-Infinity
  }
  groundGate.step(now,visible)
  waterMaterial.uniforms.uMirrorReady.value=groundGate.ready
  return groundGate.active?plane:-Infinity
}

/** Invalidate cached reflection reuse state after WebGL context restoration (Three recreates the RT internally). */
export function resetWaterMirror() {
  lastReflection = -Infinity
  lastLevel = NaN
  lastWaterFrame = 0
  groundGate.reset(0)
  waterMaterial.uniforms.uMirrorReady.value = 0
}

/** 反射精度（IDOK-1173）：1 = 均衡（半分辨率），1.5 = 精细。 */
let mirrorScale=1
export function setMirrorScale(value:number){mirrorScale=value}
export function renderMirror(renderer:THREE.WebGLRenderer, scene:THREE.Scene, camera:THREE.PerspectiveCamera, level:number, allowReuse:boolean, ground:boolean) {
  if(isRendererContextLost(renderer)){
    lastReflection=-Infinity
    waterMaterial.uniforms.uMirrorReady.value=0
    return
  }
  body.value.copy(env.water).convertLinearToSRGB()
  sunLight.value.copy(atmo.uSunColor.value).convertLinearToSRGB()
  if(env.night>.5) sunLight.value.setRGB(.5,.55,.65).multiplyScalar(env.night*.6)
  if(!Number.isFinite(level)){lastReflection=-Infinity;return}
  waterMaterial.uniforms.uMirrorLevel.value = level
  setOverhaulWaterLevel(level)
  renderer.getDrawingBufferSize(size)
  const scale=(ground ? .375 : .5)*mirrorScale
  const w = Math.max(1,Math.round(size.x*scale)), h = Math.max(1,Math.round(size.y*scale))
  camera.updateMatrixWorld()
  const resized=mirrorTarget.width!==w||mirrorTarget.height!==h
  const now=performance.now()
  // Keep the clear-sky reflection for roughly two frames at low FPS.
  // While actively swimming right above the water on desktop, refresh every frame with tight tolerances
  // so reflections track the swimmer smoothly instead of jumping every 55 ms / 0.75 m.
  const swimmingActive = swimPosUniform.value.w > .01
  const reuseMs = ground
    ? (isStrictMobileDevice() ? 120 : (swimmingActive ? 0 : 55))
    : Math.min(2500, Math.max(60, 2 * (now - lastWaterFrame)))
  const posTolSq = ground ? (swimmingActive ? .015 ** 2 : .75 ** 2) : .04
  const rotTol = ground ? (swimmingActive ? .0015 : Math.PI / 60) : .0015
  lastWaterFrame=now
  if(allowReuse && !resized && now-lastReflection<reuseMs && level===lastLevel &&
     lastSun.distanceToSquared(env.sunDir)<.00001 &&
     camera.projectionMatrix.equals(lastProjection) &&
     lastPosition.distanceToSquared(camera.position)<posTolSq &&
     lastRotation.angleTo(camera.quaternion)<rotTol)return
  if(resized)mirrorTarget.setSize(w,h)
  lastSun.copy(env.sunDir)
  lastReflection=now;lastLevel=level
  lastView.copy(camera.matrixWorld);lastProjection.copy(camera.projectionMatrix)
  lastPosition.copy(camera.position);lastRotation.copy(camera.quaternion)
  mirrorCamera.position.set(camera.position.x,2*level-camera.position.y,camera.position.z)
  camera.getWorldDirection(forward)
  target.copy(camera.position).add(forward); target.y = 2*level-target.y
  mirrorCamera.up.set(0,1,0).applyQuaternion(camera.quaternion); mirrorCamera.up.y *= -1
  mirrorCamera.lookAt(target)
  mirrorCamera.far = camera.far; mirrorCamera.updateMatrixWorld()
  mirrorCamera.projectionMatrix.copy(camera.projectionMatrix)
  textureMatrix.set(.5,0,0,.5, 0,.5,0,.5, 0,0,.5,.5, 0,0,0,1)
  textureMatrix.multiply(mirrorCamera.projectionMatrix).multiply(mirrorCamera.matrixWorldInverse)
  // Oblique near plane = water plane (Lengyel), so nothing below the surface leaks into the reflection.
  clip.set(new THREE.Vector3(0,1,0),-level-.05).applyMatrix4(mirrorCamera.matrixWorldInverse)
  c4.set(clip.normal.x,clip.normal.y,clip.normal.z,clip.constant)
  const m = mirrorCamera.projectionMatrix.elements
  q.set((Math.sign(c4.x)+m[8])/m[0],(Math.sign(c4.y)+m[9])/m[5],-1,(1+m[10])/m[14])
  c4.multiplyScalar(2/c4.dot(q))
  m[2]=c4.x; m[6]=c4.y; m[10]=c4.z+1; m[14]=c4.w
  mirrorCamera.projectionMatrixInverse.copy(mirrorCamera.projectionMatrix).invert()
  mirrorCamera.layers.set(0)
  const previous = renderer.getRenderTarget()
  let rendered = false
  try{
    if(isRendererContextLost(renderer))return
    renderer.setRenderTarget(mirrorTarget); renderer.clear(); renderer.render(scene,mirrorCamera)
    rendered = true
  }finally{
    if(!rendered){
      lastReflection=-Infinity
      waterMaterial.uniforms.uMirrorReady.value=0
    }
    try{renderer.setRenderTarget(previous)}catch{/**/}
  }
}