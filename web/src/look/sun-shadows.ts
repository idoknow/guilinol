import * as THREE from 'three'
import {env} from './time'
import type {Options,Tier} from './gfx-state'

const blockerFilter=`
  if(uGfxShadow.x>0.5){
    float blockers=0.0,count=0.0;
    for(int i=0;i<8;i++){
      float angle=float(i)*2.399963;
      vec2 offset=vec2(cos(angle),sin(angle))*sqrt(float(i)+0.5)*shadowRadius/shadowMapSize;
      float depth=unpackRGBAToDepth(texture2D(shadowMap,shadowCoord.xy+offset));
      if(depth<shadowCoord.z){blockers+=depth;count+=1.0;}
    }
    if(count==0.0)return 1.0;
    float radius=clamp((shadowCoord.z-blockers/count)*160.0*shadowRadius,1.0,12.0);
    float coverage=0.0;
    for(int i=0;i<12;i++){
      float angle=float(i)*2.399963;
      vec2 delta=vec2(cos(angle),sin(angle))*sqrt((float(i)+0.5)/12.0)*radius/shadowMapSize;
      coverage+=texture2DCompare(shadowMap,shadowCoord.xy+delta,shadowCoord.z);
    }
    return mix(1.0,coverage/12.0,uGfxShadow.y);
  }`
/*
 * IDOK-1218: the contact-hardening filter used to be patched into each material when the shadow pass first saw it,
 * i.e. after the material had already been drawn once, so every shadow receiver (streets, buildings: the 3-6 s
 * programs on Windows/fxc) was linked twice on the way into the game. The chunk is now patched once, before anything
 * compiles, and every lit material shares one uniform: x = PCSS on (high tier / fine shadows), y = shadow strength.
 * The value is a plain object on purpose: UniformsUtils.cloneUniforms copies it by reference, so the per-material
 * uniform clones all follow it. Materials without the uniform (custom ShaderMaterials) read 0 = three's own filter.
 */
const gfxShadow={x:0,y:.5}
THREE.ShaderChunk.shadowmap_pars_fragment=`uniform vec2 uGfxShadow;\n${THREE.ShaderChunk.shadowmap_pars_fragment.replace('if ( frustumTest ) {',`if ( frustumTest ) {${blockerFilter}`)}`
for(const lib of ['standard','physical','phong','lambert','toon','shadow'] as const)THREE.ShaderLib[lib].uniforms.uGfxShadow={value:gfxShadow}
let shadowRestoreEpoch=0

/** Force shadow map redraw on the very next frame (e.g. after WebGL context restoration). */
export function invalidateSunShadows(){
  shadowRestoreEpoch++
}

export function sunShadows(renderer:THREE.WebGLRenderer,scene:THREE.Scene,camera:THREE.PerspectiveCamera,light:THREE.DirectionalLight){
  const shadow=light.shadow,anchor=light.target
  scene.add(anchor);renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false
  Object.assign(shadow.camera,{left:-100,right:100,top:100,bottom:-100,near:1,far:480});shadow.camera.updateProjectionMatrix()
  shadow.normalBias=.18;shadow.bias=-.00035
  let frames=Infinity,extent=0,casters=0,lastEpoch=shadowRestoreEpoch
  // fine（IDOK-1173 阴影精度·精细）= 高档的柔和阴影 + 每帧更新，可在中档单独打开。
  return (tier:Tier,settings:Options['shadow'],focus:THREE.Vector3,cabin=false,fine=false)=>{
    // IDOK-1173：是否画阴影由玩家设置（settings.enabled 已叠上 gfx-prefs.shadows）决定，不再死绑档位。
    const active=settings.enabled&&env.sunDir.y>0&&env.night<.99
    light.castShadow=renderer.shadowMap.enabled=active
    if(!active){frames=Infinity;return 0}
    gfxShadow.x=tier==='high'||fine?1:0;gfxShadow.y=shadow.intensity=settings.strength;shadow.radius=settings.softness
    if(shadow.mapSize.x!==settings.mapSize){shadow.map?.dispose();shadow.map=null;shadow.mapSize.setScalar(settings.mapSize)}
    const interval=cabin?Math.max(4,settings.updateEvery):tier==='high'||fine?1:settings.updateEvery
    const threshold=cabin?Math.max(settings.moveThreshold,settings.distance*.15):settings.moveThreshold
    const invalidated=lastEpoch!==shadowRestoreEpoch
    if(!invalidated&&++frames<interval&&anchor.position.distanceTo(focus)<threshold&&extent===settings.distance&&shadow.map)return casters
    lastEpoch=shadowRestoreEpoch
    frames=0;renderer.shadowMap.needsUpdate=true
    extent=settings.distance;anchor.position.copy(focus);light.position.copy(anchor.position).addScaledVector(env.sunDir,extent)
    Object.assign(shadow.camera,{left:-extent/2,right:extent/2,top:extent/2,bottom:-extent/2,far:extent*2});shadow.camera.updateProjectionMatrix()
    light.updateWorldMatrix(true,false);anchor.updateWorldMatrix(true,false);shadow.updateMatrices(light)
    const frustum=shadow.getFrustum()
    casters=0;scene.traverseVisible(object=>{
      const mesh=object as THREE.Mesh
      if(!mesh.isMesh)return
      const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material]
      if(!materials.some(mat=>!mat.transparent && ('isMeshStandardMaterial' in mat||'isMeshPhongMaterial' in mat||'isMeshLambertMaterial' in mat||'isMeshToonMaterial' in mat)))return
      mesh.receiveShadow=true
      mesh.castShadow=mesh.userData.noShadowCast!==true&&camera.layers.test(mesh.layers)&&frustum.intersectsObject(mesh)&&mesh.geometry.drawRange.count>0
      if(mesh.castShadow)casters++
    })
    return casters
  }
}
