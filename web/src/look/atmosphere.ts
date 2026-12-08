import * as THREE from 'three'
import {look} from './config'
import {AAA_SKY_FRAGMENT_SHADER, AAA_SKY_VERTEX_SHADER, isSkyOverhaulEnabled, onSkyOverhaulToggle, skyOverhaulUniforms} from './sky-overhaul'
import {atmo, env} from './time'

// Layered aerial perspective (M1) driven by time-of-day uniforms (M3): exponential distance fog,
// analytic height fog integrated along the view ray (so 晨雾 pools in the valleys and peaks rise out
// of it), colour walking from near haze → far 石青 blue → sky horizon. Fog is applied after tone
// mapping + sRGB encode, so atmo colours are uploaded in display space (time.ts).
export function installAtmosphere() {
  const chunk = THREE.ShaderChunk
  chunk.fog_pars_vertex = `#ifdef USE_FOG\nvarying float vFogDepth;\nvarying vec3 vFogWorld;\n#endif`
  chunk.fog_vertex = `#ifdef USE_FOG\nvFogDepth = - mvPosition.z;\nmat4 fogModel = modelMatrix;\n#ifdef USE_BATCHING\nfogModel = fogModel * batchingMatrix;\n#endif\n#ifdef USE_INSTANCING\nfogModel = fogModel * instanceMatrix;\n#endif\nvFogWorld = (fogModel * vec4(transformed, 1.0)).xyz;\n#endif`
  chunk.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor; varying float vFogDepth; varying vec3 vFogWorld;
    uniform vec3 uHazeNear; uniform vec3 uHazeFar; uniform vec3 uHorizon; uniform vec4 uFog; uniform vec4 uFogBands; uniform vec2 uGrade;
    float fogLayer(float y) { return exp(-max(y - uFog.z, 0.0) / uFog.w); }
  #endif`
  chunk.fog_fragment = `#ifdef USE_FOG
    // Phase 2 street grade (saturation, contrast) in display space, before the air washes it out.
    { float gradeL = dot(gl_FragColor.rgb, vec3(.2126, .7152, .0722));
      gl_FragColor.rgb = clamp((mix(vec3(gradeL), gl_FragColor.rgb, uGrade.x) - .5) * uGrade.y + .5, 0., 1.); }
    float fogDist = length(vFogWorld - cameraPosition);
    float fogDy = vFogWorld.y - cameraPosition.y;
    float fogValley = abs(fogDy) < 1.0 ? fogLayer(0.5 * (vFogWorld.y + cameraPosition.y))
      : clamp(uFog.w * (fogLayer(cameraPosition.y) - fogLayer(vFogWorld.y)) / fogDy, 0.0, 1.0);
    float fogLow = 0.5 * (vFogWorld.y + cameraPosition.y) - uFog.z;
    float fogDensity2 = (1.0 + uFog.y * fogValley) * exp(-max(fogLow, 0.0) / ${look.airScaleHeight.toFixed(1)});
    float fogFactor = 1.0 - exp(-fogDist * fogDensity2 / uFog.x);
    vec3 fogTint = mix(uHazeNear, uHazeFar, smoothstep(uFogBands.x, uFogBands.y, fogDist));
    float fogEdge = smoothstep(uFogBands.z, uFogBands.w, fogDist);
    fogTint = mix(fogTint, uHorizon, fogEdge);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogTint, max(fogFactor, fogEdge));
  #endif`
  // Every built-in material shares the same atmo uniform objects, so one update per frame retints the world.
  THREE.Material.prototype.onBeforeCompile = function(shader) { shareAtmosphere(shader) }
}
export function shareAtmosphere(shader:{uniforms:Record<string,THREE.IUniform>}) { Object.assign(shader.uniforms,atmo) }

export function sky() {
  const uniforms = {zenith:{value:env.zenith},horizon:{value:env.horizon},glow:{value:env.glow},
    cloudLit:{value:env.cloudLit},cloudShade:{value:env.cloudShade},sunUp:{value:0},cover:{value:0},
    uSun:atmo.uSun,uNight:atmo.uNight,uTime:atmo.uTime,...skyOverhaulUniforms}
  const material = new THREE.ShaderMaterial({
    glslVersion:THREE.GLSL3,
    side:THREE.BackSide, depthWrite:false, depthFunc:THREE.LessEqualDepth, fog:false, toneMapped:false, uniforms,
    vertexShader:AAA_SKY_VERTEX_SHADER,
    fragmentShader:AAA_SKY_FRAGMENT_SHADER,
    defines:isSkyOverhaulEnabled()?{SKY_OVERHAUL:''}:{},
  })
  // IDOK-1198: overhaul on/off picks the compiled path (one starfield per program keeps fxc compile time down).
  onSkyOverhaulToggle(on=>{material.defines=on?{SKY_OVERHAUL:''}:{};material.needsUpdate=true})
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(9000,32,16),material)
  mesh.frustumCulled=false; mesh.renderOrder=1
  // Re-centre on whichever camera is rendering (main or water mirror) and refresh the matrix now —
  // matrixWorld was computed before this pass started.
  mesh.onBeforeRender=(_r,_s,camera)=>{mesh.position.copy(camera.position);mesh.updateMatrixWorld()}
  // coverScale: 3D 云场开启时调低圆顶上的 2D fbm 假云，避免两套云叠加糊成一片（IDOK-真实世界）。
  return Object.assign(mesh,{update(coverScale = 1){uniforms.sunUp.value=env.sunUp;uniforms.cover.value=env.clouds*coverScale}})
}

export function outerGround(extent:[number,number,number,number]) {
  const [left,top,width,depth] = extent
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(40000,40000).rotateX(-Math.PI/2),
    new THREE.MeshLambertMaterial({color:look.outerGround}))
  plane.position.set(left+width/2,look.outerGroundY,top+depth/2)
  return plane
}
