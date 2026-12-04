import * as THREE from 'three'
import {Pass} from 'postprocessing'
import {env} from './time'

// IDOK-924: 低成本体积云层。常见的屏幕空间半分辨率 raymarch：只积分相机到云层底/顶之间的
// 那一段，6 步 + 抖动 + 3 倍频值噪声，再和场景深度比较做遮挡，最后合成回主画面。
// 云底/云顶高度、覆盖率、风漂移都是按真实尺度取的本地常量，没有照搬第三方源码。

const MARCH = `
varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 uInverseProjection;
uniform mat4 uCameraWorld;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform vec3 uCloudColor;
uniform float uTime;

float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){
  vec2 i=floor(p);vec2 f=fract(p);f=f*f*(3.0-2.0*f);
  float a=hash(i),b=hash(i+vec2(1.0,0.0)),c=hash(i+vec2(0.0,1.0)),d=hash(i+vec2(1.0,1.0));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
float fbm(vec2 p){float v=0.0;float a=0.5;for(int i=0;i<3;i++){v+=a*noise(p);p=p*2.03+11.0;a*=0.5;}return v;}

void main(){
  float depth=texture2D(tDepth,vUv).x;
  vec4 view=uInverseProjection*vec4(vUv*2.0-1.0,depth*2.0-1.0,1.0);
  vec3 viewPos=view.xyz/view.w;
  vec3 dir=normalize(mat3(uCameraWorld)*viewPos);
  vec3 cam=uCameraWorld[3].xyz;
  float sceneDist=depth>=0.99999?1e9:length(viewPos);
  float base=620.0,top=1150.0;
  if(dir.y<=0.001||cam.y>=top){gl_FragColor=vec4(0.0);return;}
  float t0=(base-cam.y)/dir.y,t1=(top-cam.y)/dir.y;
  float tStart=max(min(t0,t1),0.0);
  float tEnd=max(t0,t1);
  tEnd=min(tEnd,min(sceneDist,9000.0));
  if(tEnd<=tStart){gl_FragColor=vec4(0.0);return;}
  float steps=6.0,stepLen=(tEnd-tStart)/steps;
  float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  vec3 p=cam+dir*(tStart+stepLen*jitter);
  float dens=0.0;
  for(int i=0;i<6;i++){
    float h=clamp((p.y-base)/(top-base),0.0,1.0);
    float shape=fbm(p.xz*0.0009+vec2(uTime*0.004,uTime*0.0016))-0.52+0.18*(1.0-h);
    dens+=max(shape,0.0)*stepLen;
    p+=dir*stepLen;
  }
  float alpha=1.0-exp(-dens*0.0022);
  alpha*=smoothstep(0.0,60.0,tStart);
  float sun=pow(max(dot(dir,uSunDirection),0.0),4.0);
  vec3 col=mix(uCloudColor,uSunColor,clamp(sun*0.5,0.0,1.0));
  gl_FragColor=vec4(col,clamp(alpha,0.0,0.85));
}`

const COMPOSITE = `
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tCloud;
void main(){
  vec4 c=texture2D(tCloud,vUv);
  vec4 base=texture2D(tColor,vUv);
  gl_FragColor=vec4(mix(base.rgb,c.rgb,clamp(c.a,0.0,1.0)),base.a);
}`

const quadScene=new THREE.Scene()
const quadCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1)
const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2))
quad.frustumCulled=false
quadScene.add(quad)

function fullscreenMaterial(fragment:string,uniforms:Record<string,THREE.IUniform>){
  return new THREE.ShaderMaterial({
    uniforms,vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
    fragmentShader:fragment,depthTest:false,depthWrite:false,blending:THREE.NoBlending,
  })
}

// 横向 1/2、纵向 1/2 的像素数：raymarch 的像素成本降到 1/4，上采样交给硬件双线性。
const SCALE=.5

export class CloudPass extends Pass {
  readonly upscale:number
  private readonly target:THREE.WebGLRenderTarget
  private readonly march:THREE.ShaderMaterial
  private readonly composite:THREE.ShaderMaterial
  private readonly viewCamera:THREE.PerspectiveCamera
  private readonly sunLight:THREE.DirectionalLight
  private readonly tint=new THREE.Color()
  private depth:THREE.Texture|null=null

  constructor(camera:THREE.PerspectiveCamera,light:THREE.DirectionalLight){
    super('Clouds')
    this.viewCamera=camera
    this.sunLight=light
    this.needsDepthTexture=true
    this.needsSwap=true
    this.upscale=SCALE
    this.target=new THREE.WebGLRenderTarget(1,1,{depthBuffer:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter})
    this.target.texture.generateMipmaps=false
    this.target.texture.colorSpace=THREE.NoColorSpace
    this.march=fullscreenMaterial(MARCH,{
      tDepth:{value:null},uInverseProjection:{value:camera.projectionMatrixInverse},uCameraWorld:{value:camera.matrixWorld},
      uSunDirection:{value:new THREE.Vector3()},uSunColor:{value:new THREE.Color()},uCloudColor:{value:new THREE.Color()},uTime:{value:0},
    })
    this.composite=fullscreenMaterial(COMPOSITE,{tColor:{value:null},tCloud:{value:this.target.texture}})
  }

  override setSize(width:number,height:number){
    this.target.setSize(Math.max(2,Math.round(width*this.upscale)),Math.max(2,Math.round(height*this.upscale)))
  }

  override setDepthTexture(texture:THREE.Texture|null){
    this.depth=texture
    return this
  }

  override render(renderer:THREE.WebGLRenderer,inputBuffer:THREE.WebGLRenderTarget,outputBuffer:THREE.WebGLRenderTarget){
    const depth=this.depth
    if(!depth)return
    const uniforms=this.march.uniforms
    uniforms.tDepth.value=depth
    uniforms.uInverseProjection.value=this.viewCamera.projectionMatrixInverse
    uniforms.uCameraWorld.value=this.viewCamera.matrixWorld
    uniforms.uSunDirection.value.copy(env.sunDir)
    uniforms.uSunColor.value.copy(this.sunLight.color)
    uniforms.uTime.value=env.hour*3600
    // 云体色取中性灰混一点日光色，夜里自然变暗，不额外做一套夜间配色。
    this.tint.setRGB(.74,.78,.84).lerp(this.sunLight.color,.3)
    uniforms.uCloudColor.value.copy(this.tint)
    const color=new THREE.Color()
    renderer.getClearColor(color)
    const alpha=renderer.getClearAlpha()
    quad.material=this.march
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000,0)
    renderer.clear(true,false,false)
    renderer.render(quadScene,quadCamera)
    renderer.setClearColor(color,alpha)
    this.composite.uniforms.tColor.value=inputBuffer.texture
    quad.material=this.composite
    renderer.setRenderTarget(this.renderToScreen?null:outputBuffer)
    renderer.render(quadScene,quadCamera)
  }

  dispose(){
    this.target.dispose()
    this.march.dispose()
    this.composite.dispose()
  }
}

export function createCloudPass(camera:THREE.PerspectiveCamera,light:THREE.DirectionalLight){
  return {pass:new CloudPass(camera,light)}
}
