import * as THREE from 'three'
import railwayStyle from '../../../pipeline/railway-style.json'
import {shareAtmosphere} from './atmosphere'
import {cityUpgradeUniforms} from '../city-upgrade/state'
import {groundUpgradeUniforms,sharedGroundDetailTexture} from './urban-ground'
import {isMaterialOverhaulEnabled, materialOverhaulUniforms} from './material-overhaul'
import {hdMaterialSet, loadHdMaterials, type HdMaterialKind} from './hd-materials'
import {verifyKtx2Transcoder, type TranscoderAssets} from '../lib/rapier-wasm'
import {waitForAssetRetry} from '../ui/gl-lost'

// One sleeper interval across the full ballast bed (IDOK-843). Past ~55 m the
// sleeper boxes and rail strips are sub-pixel and shimmer into moiré; hardware
// mip levels average this texture instead.
let railBed:THREE.DataTexture|null=null
function railBedTexture(){
  if(railBed)return railBed
  const width=128,height=32,pixels=new Uint8Array(width*height*4),style=railwayStyle
  const colors=[style.ballast,style.sleeper,style.steel].map(s=>parseInt(s.slice(1),16))
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const across=Math.abs(((x+.5)/width*2-1)*style.ballastHalfWidth)
    const rail=across>=style.gauge/2 && across<=style.gauge/2+style.headWidth
    const tie=across<1.275 && Math.min(y+.5,height-y-.5)/height*style.sleeperSpacing<.11
    const color=colors[rail?2:tie?1:0]
    pixels.set([color>>16,(color>>8)&255,color&255,255],4*(y*width+x))
  }
  railBed=new THREE.DataTexture(pixels,width,height)
  railBed.wrapT=THREE.RepeatWrapping;railBed.colorSpace=THREE.SRGBColorSpace
  railBed.generateMipmaps=true;railBed.minFilter=THREE.LinearMipmapLinearFilter;railBed.magFilter=THREE.LinearFilter
  railBed.needsUpdate=true
  return railBed
}

export const tileConfig={enabled:true,radius:400,bump:.35,metres:{wall:4,roof:4,road:3,sidewalk:2,bank:3}}
type Channel=keyof typeof tileConfig.metres
const textures=Object.fromEntries(Object.keys(tileConfig.metres).map(key=>[key,{value:null}])) as Record<Channel,{value:THREE.Texture|null}>
const ready={value:false}
let ktx2Promise:Promise<import('three/addons/loaders/KTX2Loader.js').KTX2Loader>|null=null
export function sharedKtx2Loader(renderer:THREE.WebGLRenderer){
  return ktx2Promise??=(async()=>{
    const validated: Partial<TranscoderAssets> = {}
    let assets: TranscoderAssets
    for (let round = 0; ; round++) {
      try { assets = await verifyKtx2Transcoder('./basis/', {round, validated}); break }
      catch (error) {
        if (!(error instanceof Error) || !('assetFailure' in error)) throw error
        await waitForAssetRetry('texture')
      }
    }
    const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js')
    const urls = new Map([
      ['basis_transcoder.js', URL.createObjectURL(new Blob([assets.js]))],
      ['basis_transcoder.wasm', URL.createObjectURL(new Blob([assets.wasm]))],
    ])
    const manager = new THREE.LoadingManager().setURLModifier(url => urls.get(url) ?? url)
    try {
      const loader = new KTX2Loader(manager).setWorkerLimit(2).detectSupport(renderer)
      await loader.init()
      return loader
    } finally {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
    }
  })().catch(error=>{ktx2Promise=null;throw error})
}
export async function loadTiles(renderer:THREE.WebGLRenderer){
  if(!tileConfig.enabled)return
  const loader=await sharedKtx2Loader(renderer)
  // IDOK-635：走路 / 骑车时路面、人行道方砖、墙面都在贴地的掠射角上，只靠 mipmap 很快就糊成一片泥。
  // 4× 各向异性在移动 GPU 上几乎不花帧（同一条 mip 链上多采几次），不碰 DPR / 渲染循环；驱动不支持时取 1 = 原样。
  // 桌面端提升至 8×、移动端保持 4×，压住掠射角青石板与道路远处糊片，不碰 DPR / 渲染循环。
  const cap = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 4 : 8
  const aniso=Math.min(cap,Math.max(1,renderer.capabilities.getMaxAnisotropy()))
  await Promise.all((Object.keys(textures) as Channel[]).map(async key=>{
    const map=await loader.loadAsync(`./textures/${key}.ktx2`);map.wrapS=map.wrapT=THREE.RepeatWrapping;map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=aniso;textures[key].value=map
  }));ready.value=true
  loadHdMaterials(renderer,loader)
}

export function tileMaterial(material:THREE.Material,building:boolean){
  const previous=material.onBeforeCompile,cache=material.customProgramCacheKey()
  const stationFinish = building ? '' : `
    if (vSurface > 9.5) {
      vec2 cell = vFogWorld.xz / vec2(${railwayStyle.station.plazaSlabMetres.join(',')});
      cell.x += 0.5 * mod(floor(cell.y), 2.0);
      vec2 edge = min(fract(cell), 1.0 - fract(cell));
      vec2 line = 1.0 - smoothstep(vec2(0.008), vec2(0.008) + max(fwidth(cell), vec2(0.001)), edge);
      diffuseColor.rgb *= 1.0 - 0.21 * max(line.x, line.y);
    } else if(vSurface>8.5){float w=clamp(fwidth(vAlong),.015,.25);float line=1.-smoothstep(.09,.09+w,abs(vAlong-.85));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(${new THREE.Color(railwayStyle.station.platformWarning).toArray().join(',')}),line);}`
  // Ballast bed tops (12..244 = across-track position) fade to the mipmapped bed past 52 m;
  // rail steel (11) and sleeper boxes stop at 60 m.
  const railFar = building ? '' : `
    if (vSurface > 11.5) {
      vec3 bed = texture2D(uRailBed, vec2((vSurface - 12.) / 232., vAlong / ${railwayStyle.sleeperSpacing.toFixed(2)})).rgb;
      diffuseColor.rgb = mix(diffuseColor.rgb, bed, smoothstep(52., 60., stDist));
    } else if (vSurface > 10.5) {
      if (stDist > 60.) discard;
    } else`
  const hdMode = isMaterialOverhaulEnabled()
  const channels:Channel[]=hdMode?[]:(building?['wall','roof']:['road','sidewalk','bank'])
  // Respect WebGL2 MAX_TEXTURE_IMAGE_UNITS (16) with >=2 slots headroom (including IDOK-1039 bluestone sampler):
  // building=true replaces tile_wall/tile_roof with hd_roof + hd_plaster (14/16 max);
  // building=false replaces tile_road/tile_sidewalk/tile_bank with hd_asphalt + hd_granite (12/16, 13/16 w/ IDOK-1039).
  const hdLayers:Array<{kind:HdMaterialKind; test:string; uv:string}> = !hdMode
    ? []
    : building
      ? [
          {kind:'roof', test:'vRoof >= 0.5 && vRoof < 1.5 && !spActive', uv:'vFogWorld.xz / 3.2'},
          {kind:'plaster', test:'vRoof < 0.5 && mod(vKind, 64.0) < 15.5 && vFloor > 1.0 && winMask < 0.12', uv:'vec2(vFacade, vFloor * 3.1) / 4.0'},
        ]
      : [
          {kind:'asphalt', test:'vSurface < 0.5 && !stIsVertical', uv:'vFogWorld.xz / 3.3'},
          {kind:'granite', test:'((vSurface >= 0.5 && vSurface < 1.5 && !stIsMedianGrass && !stIsVertical) || (vSurface >= 2.5 && vSurface < 5.5))', uv:'(vSurface >= 2.5 ? vec2(vAlong, vFogWorld.y) : vFogWorld.xz) / 2.8'},
        ]
  material.customProgramCacheKey=()=>cache+(hdMode?(building?'-tiles-hd2':'-tiles-hd6'):(building?'-tiles':'-tiles-4'))
  if(!building && material instanceof THREE.MeshStandardMaterial) material.envMapIntensity = 0.36
  const legacyRoadColor = new THREE.Color(0x4a4d50)
  const legacySidewalkColor = new THREE.Color(0x8e8d89)
  const legacyMarkingColor = new THREE.Color(0xf1eee4)
  material.onBeforeCompile=function(shader,renderer){
    previous.call(this,shader,renderer);shader.uniforms.tilesReady=ready
    shader.uniforms.uMaterialOverhaul=materialOverhaulUniforms.uMaterialOverhaul
    const hdDecls = hdLayers.map(({kind})=>{
      const set = hdMaterialSet(kind)
      shader.uniforms[`hd_${kind}_color`] = set.color
      shader.uniforms[`hd_${kind}_normal`] = set.normal
      shader.uniforms[`hd_${kind}_arm`] = set.arm
      shader.uniforms[`hd_${kind}_ready`] = set.ready
      return `uniform bool hd_${kind}_ready; uniform sampler2D hd_${kind}_color, hd_${kind}_normal, hd_${kind}_arm;`
    }).join('\n')
    const hdBranch = hdLayers.map(({kind,test,uv})=>`if ((${test}) && hd_${kind}_ready) {
      hdUv = ${uv};
      vec3 hdAlb = texture2D(hd_${kind}_color, hdUv).rgb;
      hdNormal = texture2D(hd_${kind}_normal, hdUv).xyz * 2.0 - 1.0;
      hdArm = texture2D(hd_${kind}_arm, hdUv).rgb;
      float hdLum = dot(hdAlb, vec3(0.2126, 0.7152, 0.0722));
      // Mean-centered linear micro-contrast: extracts crisp 1K grit/grain while keeping V2's clean airy brightness
      vec3 hdGain = ${
        kind === 'asphalt'
          ? 'vec3(clamp(0.98 + (hdLum - 0.055) * 3.0, 0.84, 1.18))'
          : kind === 'granite'
            ? 'vec3(clamp(1.04 + (hdLum - 0.16) * 1.35, 0.88, 1.22))'
            : kind === 'plaster'
              ? 'mix(vec3(1.0), vec3(clamp(1.03 + (hdLum - 0.28) * 0.72, 0.90, 1.16)), 0.65)'
              : 'vec3(clamp(1.01 + (hdLum - 0.14) * 1.4, 0.85, 1.20))'
      };
      diffuseColor.rgb *= mix(vec3(1.0), hdGain, hdWeight);
      hdCoverage = hdWeight;
    }`).join(' else ')
    if(!building){
      shader.uniforms.uCityUpgradeEnabled=cityUpgradeUniforms.uCityUpgradeEnabled
      shader.uniforms.uGroundUpgrade=groundUpgradeUniforms.uGroundUpgrade
      shader.uniforms.uStreetMicroTex={value:sharedGroundDetailTexture()}
      shader.uniforms.uLegacyRoad={value:legacyRoadColor}
      shader.uniforms.uLegacySidewalk={value:legacySidewalkColor}
      shader.uniforms.uLegacyMarking={value:legacyMarkingColor}
      shader.uniforms.uRailBed={value:railBedTexture()}
      shader.uniforms.uWaterLevel=materialOverhaulUniforms.uWaterLevel
      shareAtmosphere(shader)
    }
    for(const key of channels)shader.uniforms['tile_'+key]=textures[key]
    if(!building)shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float aSurface; attribute float aAlong; varying float vSurface; varying float vAlong;').replace('#include <begin_vertex>','#include <begin_vertex>\nvSurface=aSurface; vAlong=aAlong;')
    // Tiles are greyscale: keep the sample in gDetail so roughness and bump below can reuse it (IDOK-291).
    const sample=(key:Channel,uv:string)=>`vec3(gDetail=texture2D(tile_${key},(${uv})/${tileConfig.metres[key].toFixed(2)}).r)`
    const roadMacro = building ? '' : `
float spRoadMacro = 0.0;
float stDist = 9999.0;
bool stIsMedianGrass = false;
bool stIsVertical = false;
vec3 stGeoC = vec3(0.0, 1.0, 0.0);
#ifdef USE_FOG
stDist = distance(vFogWorld, cameraPosition);
stIsMedianGrass = vSurface >= 0.5 && vSurface < 1.5 && (diffuseColor.g > diffuseColor.b * 1.14);
stGeoC = cross(dFdx(vFogWorld), dFdy(vFogWorld));
{ float stGeoLen = length(stGeoC); stIsVertical = stGeoLen > 1e-10 && abs(stGeoC.y) < 0.75 * stGeoLen; }
if (uGroundUpgrade < 0.5) {
  if (vSurface < 0.5) diffuseColor.rgb = uLegacyRoad;
  else if (vSurface < 1.5 && !stIsMedianGrass) diffuseColor.rgb = uLegacySidewalk;
  else if (vSurface >= 1.5 && vSurface < 2.5) diffuseColor.rgb = uLegacyMarking;
}
{
  float m1 = sin(vFogWorld.x * 0.055 + vFogWorld.z * 0.041) * cos(vFogWorld.z * 0.062 - vFogWorld.x * 0.037);
  float m2 = sin(vFogWorld.x * 0.19 - vFogWorld.z * 0.23) * cos(vFogWorld.x * 0.14 + vFogWorld.z * 0.17);
  float m3 = sin(vFogWorld.x * 0.017 - vFogWorld.z * 0.021) * cos(vFogWorld.z * 0.019 + vFogWorld.x * 0.013);
  spRoadMacro = m1 * 0.55 + m2 * 0.30 + m3 * 0.15;
  float macroGain = uGroundUpgrade > 0.5 ? 1.0 : step(0.5, uCityUpgradeEnabled);
  if (macroGain > 0.5) {
    if (vSurface < 0.5) {
      // City-wide asphalt patina & subtle tire-wear sheen (IDOK-134 + IDOK-432)
      diffuseColor.rgb *= 1.0 + spRoadMacro * 0.115;
    } else if (vSurface < 1.5) {
      diffuseColor.rgb *= 1.0 + spRoadMacro * (stIsMedianGrass ? 0.10 : 0.075);
    } else if (vSurface < 2.5 && uGroundUpgrade > 0.5) {
      // Subtle traffic scuff weathering on zebra crossings & lane lines
      diffuseColor.rgb *= 0.975 + spRoadMacro * 0.045;
    }
  }
}
#endif`
    const uRainDecl = !building && !shader.fragmentShader.includes('uniform float uRain') ? ' uniform float uRain;' : ''
    const uMoDecl = !shader.fragmentShader.includes('uniform float uMaterialOverhaul') ? ' uniform float uMaterialOverhaul;' : ''
    const legacyTileBlock = hdMode
      ? (building
          ? ''
          : `if(stDist < ${tileConfig.radius.toFixed(1)}){
        float stNearFade = 1.0 - smoothstep(140.0, ${tileConfig.radius.toFixed(1)}, stDist);
        if(vSurface < 0.5){
          float micro = texture2D(uStreetMicroTex, vFogWorld.xz/6.8).r;
          gDetail = mix(1.0, 0.90 + micro * 0.18, stNearFade);
        }else if(vSurface < 1.5){
          if(stIsMedianGrass && uGroundUpgrade > 0.5){
            float tg = texture2D(uStreetMicroTex, vFogWorld.xz/3.8).g;
            float tg2 = texture2D(uStreetMicroTex, (mat2(0.8,-0.6,0.6,0.8)*vFogWorld.xz)/11.5).g;
            gDetail = mix(1.0, 0.86 + (tg * 0.68 + tg2 * 0.32) * 0.24, stNearFade);
            diffuseColor.rgb *= gDetail;
          }else if(stIsVertical){
            vec2 stCurbUv = abs(stGeoC.x) > abs(stGeoC.z) ? vFogWorld.zy : vFogWorld.xy;
            float cm = texture2D(uStreetMicroTex, stCurbUv / 3.2).r;
            diffuseColor.rgb *= mix(1.0, 0.86 + cm * 0.16, stNearFade);
          }else{
            float swMicro = texture2D(uStreetMicroTex, vFogWorld.xz/9.4).r;
            gDetail = mix(1.0, 0.92 + swMicro * 0.14, stNearFade);
          }
        }else if(vSurface < 2.5 && uGroundUpgrade > 0.5){
          float mk = texture2D(uStreetMicroTex, vFogWorld.xz/6.8).r;
          gDetail = mix(1.0, 0.92 + mk * 0.10, stNearFade);
          diffuseColor.rgb *= gDetail;
        }else if(vSurface > 10.5){}else if(vSurface > 9.5){
          float pl = texture2D(uStreetMicroTex, vFogWorld.xz/5.0).r;
          diffuseColor.rgb *= mix(1.0, 0.90 + pl * 0.16, 0.3 * stNearFade);
        }else if(vSurface > 6.5){}else if(vSurface > 5.5){
          float dots=length(fract(vFogWorld.xz*12.)-.5);float detail=1.-smoothstep(.02,.08,fwidth(vFogWorld.x)+fwidth(vFogWorld.z));diffuseColor.rgb*=mix(.92,1.12,(1.-smoothstep(.14,.32,dots))*detail);
        }}`)
      : `if(tilesReady && ${building?'distance(vFogWorld,cameraPosition)':'stDist'}<${tileConfig.radius.toFixed(1)}){${building?
        `if(vRoof>=.5){diffuseColor.rgb*=${sample('roof','vFogWorld.xz')};}else if(vKind<15.5){diffuseColor.rgb*=${sample('wall','vec2(vFacade,vFloor*3.1)')};}`:
        `float stNearFade = 1.0 - smoothstep(140.0, ${tileConfig.radius.toFixed(1)}, stDist);
        // vertical faces keep plain colour: the xz top-surface projection smears into streaks on walls (IDOK-961)
        if(vSurface<.5 && !stIsVertical){
          float rd = texture2D(tile_road, vFogWorld.xz/${tileConfig.metres.road.toFixed(2)}).r;
          if(uGroundUpgrade > 0.5){
            float micro = texture2D(uStreetMicroTex, vFogWorld.xz/6.8).r;
            gDetail = mix(1.0, rd * (0.94 + micro * 0.12), stNearFade);
            diffuseColor.rgb *= mix(0.92, 1.08, clamp((gDetail - 0.78) / 0.24, 0.0, 1.0)) * mix(1.0, rd, 0.45 * stNearFade);
          }else{
            gDetail = rd;
            diffuseColor.rgb *= vec3(rd);
          }
        }else if(vSurface>=.5 && vSurface<1.5){
          if(stIsMedianGrass && uGroundUpgrade > 0.5){
            float tg = texture2D(uStreetMicroTex, vFogWorld.xz/3.8).g;
            float tg2 = texture2D(uStreetMicroTex, (mat2(0.8,-0.6,0.6,0.8)*vFogWorld.xz)/11.5).g;
            float grassMix = tg * 0.68 + tg2 * 0.32;
            gDetail = mix(1.0, 0.86 + grassMix * 0.24, stNearFade);
            diffuseColor.rgb *= gDetail;
          }else if(stIsVertical){
            vec2 stCurbUv = abs(stGeoC.x) > abs(stGeoC.z) ? vFogWorld.zy : vFogWorld.xy;
            float cm = texture2D(uStreetMicroTex, stCurbUv / 3.2).r;
            diffuseColor.rgb *= mix(1.0, 0.86 + cm * 0.16, stNearFade);
          }else{
            float sw = texture2D(tile_sidewalk, vFogWorld.xz/${tileConfig.metres.sidewalk.toFixed(2)}).r;
            if(uGroundUpgrade > 0.5){
              float swMicro = texture2D(uStreetMicroTex, vFogWorld.xz/9.4).r;
              gDetail = mix(1.0, sw * (0.95 + swMicro * 0.10), stNearFade);
              diffuseColor.rgb *= gDetail;
            }else{
              gDetail = sw;
              diffuseColor.rgb *= vec3(sw);
            }
          }
        }else if(vSurface>=1.5 && vSurface<2.5 && !stIsVertical){
          if(uGroundUpgrade > 0.5){
            float mk = texture2D(tile_road, vFogWorld.xz/${tileConfig.metres.road.toFixed(2)}).r;
            gDetail = mix(1.0, 0.90 + mk * 0.10, stNearFade);
            diffuseColor.rgb *= gDetail;
          }
        }else if(vSurface>10.5){}else if(vSurface>9.5)diffuseColor.rgb*=mix(vec3(1.),${sample('sidewalk','vFogWorld.xz')},.3);else if(vSurface>6.5){}else if(vSurface>5.5){float dots=length(fract(vFogWorld.xz*12.)-.5);float detail=1.-smoothstep(.02,.08,fwidth(vFogWorld.x)+fwidth(vFogWorld.z));diffuseColor.rgb*=mix(.92,1.12,(1.-smoothstep(.14,.32,dots))*detail);}else if(vSurface>2.5){diffuseColor.rgb*=${sample('bank','vec2(vAlong,vFogWorld.y)')};}`}}`
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>\nuniform bool tilesReady;${uMoDecl}\n${hdDecls}\n${building?'':`uniform float uCityUpgradeEnabled; uniform float uGroundUpgrade; uniform float uWaterLevel;${uRainDecl} uniform sampler2D uStreetMicroTex; uniform vec3 uLegacyRoad, uLegacySidewalk, uLegacyMarking; uniform sampler2D uRailBed; varying float vSurface; varying float vAlong;`}${channels.map(key=>`uniform sampler2D tile_${key};`).join('')}`)
      .replace('#include <roughnessmap_fragment>',`float gDetail=1.;\nfloat stShoreRough=-1.;\nfloat stShoreW=0.;\nfloat stPuddle=0.;\nfloat hdCoverage=0.; vec2 hdUv=vec2(0.); vec3 hdNormal=vec3(0.,0.,1.), hdArm=vec3(1.);\n${roadMacro}\n#ifdef USE_FOG\n${building?'':`${railFar}${stationFinish}else if(vSurface>7.5){float k=abs(fract(vAlong/.6)-.5);diffuseColor.rgb*=mix(.74,1.,smoothstep(.15,.23,k));}`}${legacyTileBlock}
${hdMode ? `{
  float hdDist = ${building ? 'distance(vFogWorld, cameraPosition)' : 'stDist'};
  float hdWeight = (1.0 - smoothstep(75.0, 230.0, hdDist)) * step(0.5, uMaterialOverhaul);
  if (hdWeight > 0.001) {
    ${hdBranch}
  }
  if (hdCoverage > 0.001) {
    diffuseColor.rgb *= mix(1.0, hdArm.r, hdCoverage * 0.14);
  }
}` : ''}
${building?'':`if(uMaterialOverhaul > 0.5 && vSurface < 0.5 && !stIsVertical && stDist < 180.0){
  // IDOK-1156 Module D: World-Space Horizontal Asphalt Puddle Mask (0 DC; leaves vSurface≈1 bluestone 100% to IDOK-1039)
  float pdFade = 1.0 - smoothstep(75.0, 175.0, stDist);
  vec2 pdP = vFogWorld.xz;
  float pd1 = texture2D(uStreetMicroTex, pdP / 22.0).r;
  float pd2 = texture2D(uStreetMicroTex, (mat2(0.8,-0.6,0.6,0.8) * pdP) / 8.5).b;
  float pdField = pd1 * 0.62 + pd2 * 0.38 + spRoadMacro * 0.16;
  // Subtle damp pockets in humid Guilin clear weather; crisp mirror puddles in rain (roughness 0.035, flat normal)
  float dampClear = smoothstep(0.68, 0.80, pdField) * 0.22;
  float rainPool = smoothstep(0.52 - uRain * 0.08, 0.68 - uRain * 0.08, pdField) * uRain;
  stPuddle = clamp(max(dampClear, rainPool), 0.0, 1.0) * pdFade;
  // Overall rain-wet asphalt darkening + deeper mirror pools with crisp cool-silver Fresnel sky bounce
  if(uRain > 0.02){
    diffuseColor.rgb *= mix(1.0, 0.74, uRain * pdFade);
  }
  if(stPuddle > 0.01){
    float darkMul = mix(0.80, 0.52, smoothstep(0.05, 0.55, uRain));
    diffuseColor.rgb *= mix(1.0, darkMul, stPuddle);
    if(uRain > 0.05){
      vec3 pdV = normalize(cameraPosition - vFogWorld);
      float pdF = 0.06 + 0.88 * pow(1.0 - clamp(pdV.y, 0.0, 1.0), 4.0);
      vec3 pdSky = mix(vec3(0.30, 0.36, 0.43), vec3(0.48, 0.55, 0.62), clamp(pdV.y * 2.0, 0.0, 1.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, pdSky, stPuddle * pdF * uRain * 0.74);
    }
    gDetail = mix(gDetail, 1.0, stPuddle * mix(0.45, 0.98, uRain));
  }
}
if(uMaterialOverhaul > 0.5 && vSurface >= 2.5 && vSurface < 3.5){
  float bkH = vFogWorld.y - uWaterLevel;
  float bkAir = smoothstep(-0.55, -0.04, bkH);
  if(bkAir > 0.01 && bkH < 1.35){
    vec2 bkP = vFogWorld.xz;
    float bkN = sin(bkP.x * 0.31 + bkP.y * 0.17) * cos(bkP.y * 0.23 - bkP.x * 0.13) * 0.6 + sin(bkP.x * 0.83 - bkP.y * 0.61 + 1.7) * cos(bkP.x * 0.47 + bkP.y * 0.71) * 0.4;
    float bkHw = bkH + bkN * 0.14 + spRoadMacro * 0.08;
    float bkWet = (1.0 - smoothstep(0.30, 0.50, bkHw)) * bkAir;
    float bkDamp = (1.0 - smoothstep(0.72, 1.10, bkHw)) * bkAir;
    float bkMoss = smoothstep(0.22, 0.40, bkHw) * (1.0 - smoothstep(0.78, 1.10, bkHw)) * smoothstep(-0.10, 0.50, bkN * 0.6 + spRoadMacro * 0.4) * bkAir;
    diffuseColor.rgb *= mix(1.0, 0.68, bkDamp);
    diffuseColor.rgb *= mix(1.0, 0.40 / 0.68, bkWet);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.110, 0.050), bkMoss * 0.46);
    stShoreRough = mix(0.42, 0.14, bkWet);
    stShoreW = clamp(bkDamp * 0.88 + bkWet * 0.12, 0.0, 1.0);
  }
}`}\n#endif\n#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor+(1.-gDetail)*${building?'(vKind<15.5?1.2:0.0)':'2.1'}${building?'':'-spRoadMacro*0.14-(uGroundUpgrade>0.5&&vSurface<.5?0.10:0.0)'},0.32,1.);\nif(hdCoverage > 0.001) roughnessFactor = mix(roughnessFactor, clamp(hdArm.g * 0.84, 0.34, 0.86), hdCoverage * 0.38);\nif(stShoreRough >= 0.0) roughnessFactor = mix(roughnessFactor, stShoreRough, stShoreW);\n${building?'':'if(stPuddle > 0.01) roughnessFactor = mix(roughnessFactor, mix(0.20, 0.035, uRain), stPuddle);'}`)
      .replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>\nif(hdCoverage > 0.001) metalnessFactor = mix(metalnessFactor, hdArm.b, hdCoverage * 0.18);`)
      .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
{
  vec2 hdDu = dFdx(hdUv), hdDv = dFdy(hdUv);
  vec3 hdDp = dFdx(-vViewPosition), hdDq = dFdy(-vViewPosition);
  float hdDet = hdDu.x * hdDv.y - hdDv.x * hdDu.y;
  float hdNormScale = hdCoverage * ${building ? '(1.0 - smoothstep(25.0, 120.0, distance(vFogWorld, cameraPosition))) * 0.40' : '(1.0 - smoothstep(14.0, 52.0, stDist)) * (1.0 - smoothstep(0.05, 0.55, stPuddle)) * mix(1.0, 0.22, uRain) * 0.42'};
  if (hdNormScale > 0.005 && abs(hdDet) > 1e-8) {
    vec3 hdT = normalize((hdDp * hdDv.y - hdDq * hdDu.y) / hdDet);
    vec3 hdB = normalize((hdDq * hdDu.x - hdDp * hdDv.x) / hdDet);
    vec3 hdPert = normalize(normal * max(0.5, hdNormal.z) + (hdT * hdNormal.x + hdB * hdNormal.y) * hdNormScale);
    if (dot(hdPert, normal) > 0.18) normal = hdPert;
  }
}
${building?'':`{vec3 stDpx=dFdx(-vViewPosition),stDpy=dFdy(-vViewPosition);float stBumpFade=(1.-smoothstep(10.,36.,stDist))*(1.-stPuddle*.98)*mix(1.,.24,uRain);float stH=gDetail*${tileConfig.bump.toFixed(3)}*stBumpFade,stHx=dFdx(stH),stHy=dFdy(stH);if(gDetail<.999&&hdCoverage<0.5&&(abs(stHx)+abs(stHy)>1e-5)){vec3 stR1=cross(stDpy,normal),stR2=cross(normal,stDpx);float stDet=dot(stDpx,stR1);if(abs(stDet)>1e-7){vec3 stGrad=stHx*stR1+stHy*stR2;float stScale=max(abs(stDet),length(stGrad)*4.);normal=normalize(normal-sign(stDet)*stGrad/stScale);}}}`}`)
      // IDOK-1175: vertical street faces (skirts and roadbed sides, surfaces[3]; kerb and footway side faces, surfaces[1])
      // are lit like a 60 degree batter facing the viewer, not like a wall in its own shade, so the strip under a raised
      // path never reads as a black band.
      .replace('#include <normal_fragment_maps>',`${building?'':`#ifdef USE_FOG\nif(((vSurface>2.5&&vSurface<3.5)||(vSurface>.5&&vSurface<1.5))&&stIsVertical){vec3 stUp=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);normal=normalize(normal*.5+stUp*.87);}\n#endif\n`}#include <normal_fragment_maps>`)
      .replace('#include <opaque_fragment>',`${building?'':`#ifdef USE_FOG\n#if NUM_HEMI_LIGHTS > 0\nif(stIsVertical&&vSurface>=.5&&vSurface<1.5){outgoingLight=max(outgoingLight,diffuseColor.rgb*(hemisphereLights[0].skyColor*.45+hemisphereLights[0].groundColor*.35)*.72);}\n#endif\n#endif\n`}#include <opaque_fragment>`)
  }
}

export function wireFenceMaterial(material:THREE.Material){
  const previous=material.onBeforeCompile,cache=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>cache+'-wire-fence'
  material.onBeforeCompile=function(shader,renderer){
    previous.call(this,shader,renderer)
    shareAtmosphere(shader)
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute float aAlong; varying float vAlong;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvAlong=aAlong;')
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying float vAlong;')
      .replace('#include <roughnessmap_fragment>',`#ifdef USE_FOG
vec2 wire=abs(fract(vec2(vAlong*8.+vFogWorld.y*8.,vAlong*8.-vFogWorld.y*8.))-.5);
if(min(wire.x,wire.y)>.085)discard;
#endif
#include <roughnessmap_fragment>`)
  }
}
