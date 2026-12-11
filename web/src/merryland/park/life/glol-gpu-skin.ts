/**
 * IDOK-644 阶段 1 模块二（方案 A）：GPU 实例化蒙皮 + 共享骨骼动画 DataTexture。
 *
 * - bakeAnimTexture：男（行偏移 0）/ 女（行偏移 46）各烘 idle 20 帧 + walk 24 帧 + sit 2 帧，
 *   共 92 行 × 78 列（26 核骨 × 3 行仿射矩阵，每行 1 个 RGBA32F 纹素）= 114,816 bytes。
 *   采样前场景绕 Y 转正（面朝 +Z，对齐园区人群坐标系），M = bone.matrixWorld × boneInverse，
 *   存前 3 行使顶点着色器 dot(r, vec4(pos,1)) 零开销重建。同时量坐姿髋高 / 眼高供贴座。
 * - createGpuSkinMaterial：MldToon 3 阶卡通 + 菲涅尔墨线 + 夜间提亮；WebGL2 texelFetch 按
 *   aSkinIdx / skinWeight 采最多 4 骨、两帧按 aAnim.z 线性插值（w ≤ 0.001 跳过省带宽）；
 *   aPart 分区染色（1 上衣 / 2 裤裙 / 3 肤 / 5 发 / 0 固定顶点色）。clearFix 走 kit.CAM_CLEAR_NPC_GLSL。
 * - createProtoALoader：crowd.ts 的异步模板 + 动画纹理加载器（?mldNpcMode=a）。
 * - Node 安全：主城 avatar-rig / character 只在异步函数里动态 import。
 */
import * as THREE from 'three'
import type { DisposeCounts } from '../../kit.ts'
import type { MldTier } from '../core/types.ts'
import type { ToonSet } from '../style/toon.ts'
import { FINGER_BONE, buildParkTemplates, parkTemplateIndex, type ParkTemplate } from './glol-merge.ts'
import { parkSeason } from './looks.ts'
import { isBrowserRuntime, waitWithTimeout, claimCrowdTemplates, bakedTemplatesOfPark, type GlolBakedTemplate } from './glol-people.ts'
import { HAIR_TONES, SKIN_TONES, TONE_STRIDE, paletteFn } from './mesh.ts'
import { SEAT_BACK_M, SEAT_BUTT_M, SEAT_EYE_M, SEAT_LOOK_DEAD } from './seated.ts'

export const ANIM_IDLE_FRAMES = 20
export const ANIM_WALK_FRAMES = 24
export const ANIM_SIT_FRAMES = 2
export const ANIM_PHOTO_FRAMES = 2
export const ANIM_WAVE_FRAMES = 4
export const ANIM_WALK_START = ANIM_IDLE_FRAMES
export const ANIM_SIT_START = ANIM_IDLE_FRAMES + ANIM_WALK_FRAMES
export const ANIM_PHOTO_START = ANIM_SIT_START + ANIM_SIT_FRAMES
export const ANIM_WAVE_START = ANIM_PHOTO_START + ANIM_PHOTO_FRAMES
export const FRAMES_PER_BODY = ANIM_IDLE_FRAMES + ANIM_WALK_FRAMES + ANIM_SIT_FRAMES + ANIM_PHOTO_FRAMES + ANIM_WAVE_FRAMES
export const CORE_BONE_COUNT = 26
export const ANIM_TEX_WIDTH = CORE_BONE_COUNT * 3
export const ANIM_TEX_HEIGHT = FRAMES_PER_BODY * 2

export interface AnimBake {
  readonly texture: THREE.DataTexture
  readonly bytes: number
  /** 坐姿髋关节世界高（未缩放模板，米）：贴座矩阵用。 */
  readonly sitHipY: { m: number; f: number }
  /** 坐姿眼位高（头骨 + 0.12 m，未缩放模板，米）。 */
  readonly sitEyeY: { m: number; f: number }
}

function coreOf(scene: THREE.Object3D): { bones: THREE.Bone[]; inverses: THREE.Matrix4[] } {
  const skinned: THREE.SkinnedMesh[] = []
  scene.traverse(o => {
    if (o instanceof THREE.SkinnedMesh) skinned.push(o)
  })
  skinned.sort((a, b) => b.skeleton.bones.length - a.skeleton.bones.length)
  const body = skinned[0]
  if (!body) throw new Error('bakeAnimTexture: no SkinnedMesh')
  const bones: THREE.Bone[] = []
  const inverses: THREE.Matrix4[] = []
  body.skeleton.bones.forEach((b, i) => {
    if (!FINGER_BONE.test(b.name)) {
      bones.push(b)
      inverses.push(body.skeleton.boneInverses[i])
    }
  })
  return { bones, inverses }
}

/** 烘一个性别的 46 行（idle / walk / sit），返回坐姿髋高 / 眼高。 */
async function bakeBody(
  scene: THREE.Object3D,
  clips: THREE.AnimationClip[],
  data: Float32Array,
  rowOffset: number,
): Promise<{ hipY: number; eyeY: number }> {
  const [{ ensureAvatarRig }, bakeMod] = await Promise.all([import('../../../walk/avatar-rig.ts'), import('./glol-bake.ts')])
  scene.position.set(0, 0, 0)
  scene.scale.set(1, 1, 1)
  scene.rotation.y = bakeMod.glolFacing(scene) < 0 ? Math.PI : 0
  scene.updateMatrixWorld(true)
  const { bones, inverses } = coreOf(scene)
  const m = new THREE.Matrix4()
  const writeFrame = (row: number) => {
    scene.updateMatrixWorld(true)
    for (let c = 0; c < bones.length; c++) {
      m.multiplyMatrices(bones[c].matrixWorld, inverses[c])
      const e = m.elements
      for (let r = 0; r < 3; r++) {
        const o = ((rowOffset + row) * ANIM_TEX_WIDTH + c * 3 + r) * 4
        data[o] = e[r]
        data[o + 1] = e[4 + r]
        data[o + 2] = e[8 + r]
        data[o + 3] = e[12 + r]
      }
    }
  }

  const mixer = new THREE.AnimationMixer(scene)
  const sample = (name: string, frames: number, start: number) => {
    const clip = clips.find(c => c.name === name)
    if (!clip) {
      // 缺动作段：用待机首帧填满，保证纹理行不越界。
      for (let f = 0; f < frames; f++) writeFrame(start + f)
      return
    }
    const action = mixer.clipAction(clip)
    action.reset().setLoop(THREE.LoopRepeat, Infinity).play()
    for (let f = 0; f < frames; f++) {
      action.time = (clip.duration * f) / frames
      mixer.update(0)
      writeFrame(start + f)
    }
    action.stop()
  }
  sample('idle', ANIM_IDLE_FRAMES, 0)
  sample('walk', ANIM_WALK_FRAMES, ANIM_WALK_START)
  mixer.stopAllAction()
  mixer.uncacheRoot(scene)

  // 坐姿（ensureAvatarRig 关节空间，同任务包规定角度）+ 2 帧呼吸。
  const rig = ensureAvatarRig(scene as THREE.Group)
  rig.joints.ThighL?.rotation.set(1.42, 0, -0.05)
  rig.joints.ThighR?.rotation.set(1.42, 0, 0.05)
  rig.joints.ShinL?.rotation.set(-1.38, 0, 0)
  rig.joints.ShinR?.rotation.set(-1.38, 0, 0)
  rig.joints.ArmL?.rotation.set(0.32, 0, -0.1)
  rig.joints.ArmR?.rotation.set(0.32, 0, 0.1)
  rig.joints.ForearmL?.rotation.set(0.55, 0, 0)
  rig.joints.ForearmR?.rotation.set(0.55, 0, 0)
  rig.joints.Torso?.rotation.set(-0.06, 0, 0)
  rig.syncPose()
  writeFrame(ANIM_SIT_START)
  const thigh = scene.getObjectByName('thigh_l')
  const head = scene.getObjectByName('head')
  const hipY = thigh ? thigh.getWorldPosition(new THREE.Vector3()).y : 0.5
  const eyeY = (head ? head.getWorldPosition(new THREE.Vector3()).y : 1.1) + 0.12
  rig.joints.Torso?.rotation.set(-0.045, 0, 0)
  rig.syncPose()
  writeFrame(ANIM_SIT_START + 1)

  // 举机拍照姿（2 帧微呼吸）：双手自然前抬屈肘捧手机于胸前，真骨骼蒙皮零肩部撕裂。
  rig.clearPose()
  rig.joints.Torso?.rotation.set(0.04, 0, 0)
  rig.joints.Head?.rotation.set(0.05, 0, 0)
  rig.joints.ArmR?.rotation.set(0.76, -0.22, 0.22)
  rig.joints.ForearmR?.rotation.set(1.12, -0.24, 0)
  rig.joints.ArmL?.rotation.set(0.72, 0.22, -0.22)
  rig.joints.ForearmL?.rotation.set(1.08, 0.24, 0)
  rig.syncPose()
  writeFrame(ANIM_PHOTO_START)
  rig.joints.Torso?.rotation.set(0.025, 0, 0)
  rig.joints.ArmR?.rotation.set(0.8, -0.22, 0.22)
  rig.joints.ArmL?.rotation.set(0.76, 0.22, -0.22)
  rig.syncPose()
  writeFrame(ANIM_PHOTO_START + 1)

  // 合影挥手 / 比耶姿（4 帧自然摆动）：左臂斜外上方举起 + 肘部自然微弯，头微倾，零穿脑、零脱臼。
  for (let wf = 0; wf < ANIM_WAVE_FRAMES; wf++) {
    const sway = Math.sin((wf / ANIM_WAVE_FRAMES) * Math.PI * 2) * 0.14
    rig.clearPose()
    rig.joints.Torso?.rotation.set(-0.03, 0.05, 0.03)
    rig.joints.Head?.rotation.set(-0.04, -0.05, -0.08)
    rig.joints.ArmR?.rotation.set(0.08, 0, 0.12)
    rig.joints.ForearmR?.rotation.set(0.24, 0, 0)
    rig.joints.ArmL?.rotation.set(0.26, 0.08, -2.02 + sway)
    rig.joints.ForearmL?.rotation.set(0.46, 0, -0.16 + sway * 1.2)
    rig.syncPose()
    writeFrame(ANIM_WAVE_START + wf)
  }

  rig.clearPose()
  scene.rotation.set(0, 0, 0)
  scene.updateMatrixWorld(true)
  return { hipY, eyeY }
}

/** 烘焙共享骨骼动画纹理（78 × 92 RGBA32F = 114,816 bytes）。调用方负责 dispose（loader.dispose 已入账）。 */
export async function bakeAnimTexture(
  maleScene: THREE.Object3D,
  maleClips: THREE.AnimationClip[],
  femaleScene: THREE.Object3D,
  femaleClips: THREE.AnimationClip[],
): Promise<AnimBake> {
  const data = new Float32Array(ANIM_TEX_WIDTH * ANIM_TEX_HEIGHT * 4)
  const male = await bakeBody(maleScene, maleClips, data, 0)
  const female = await bakeBody(femaleScene, femaleClips, data, FRAMES_PER_BODY)
  const texture = new THREE.DataTexture(data, ANIM_TEX_WIDTH, ANIM_TEX_HEIGHT, THREE.RGBAFormat, THREE.FloatType)
  texture.name = 'mld-crowd-gpu-skin-anim'
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return {
    texture,
    bytes: data.byteLength,
    sitHipY: { m: male.hipY, f: female.hipY },
    sitEyeY: { m: male.eyeY, f: female.eyeY },
  }
}

/**
 * gait（x 步相 / y 摆幅 / z 举机 / w 挥手）→ aAnim（row0 / row1 / frac）：
 * amp < 0 坐姿呼吸；站立且 rZ > 0.5 挥手/比耶真骨骼行；站立且 rX < -0.5 举机拍照真骨骼行；
 * amp ≈ 0 待机；其余走路。bodyOffset = 0（男）/ FRAMES_PER_BODY（女）。
 */
export function writeAnimRow(
  attr: THREE.InstancedBufferAttribute,
  i: number,
  phase: number,
  amp: number,
  clock: number,
  bodyOffset: number,
  rX = 0,
  rZ = 0,
): void {
  let row0: number, row1: number, frac: number
  if (amp < -0.5) {
    row0 = ANIM_SIT_START
    row1 = ANIM_SIT_START + 1
    frac = 0.5 + 0.5 * Math.sin(clock * 1.3 + i * 1.7)
  } else if (amp <= 0.08 && rZ > 0.5) {
    const t = (((clock * 1.15 + i * 0.37) % 1) + 1) % 1 * ANIM_WAVE_FRAMES
    const r = Math.floor(t)
    row0 = ANIM_WAVE_START + r
    row1 = ANIM_WAVE_START + ((r + 1) % ANIM_WAVE_FRAMES)
    frac = t - r
  } else if (amp <= 0.08 && rX < -0.5) {
    row0 = ANIM_PHOTO_START
    row1 = ANIM_PHOTO_START + 1
    frac = 0.5 + 0.5 * Math.sin(clock * 0.9 + i * 1.3)
  } else if (amp <= 0.02) {
    const t = (((clock * 0.32 + i * 0.618) % 1) + 1) % 1 * ANIM_IDLE_FRAMES
    row0 = Math.floor(t)
    row1 = (row0 + 1) % ANIM_IDLE_FRAMES
    frac = t - row0
  } else {
    const t = (((phase / (Math.PI * 2)) % 1) + 1) % 1 * ANIM_WALK_FRAMES
    const r = Math.floor(t)
    row0 = ANIM_WALK_START + r
    row1 = ANIM_WALK_START + ((r + 1) % ANIM_WALK_FRAMES)
    frac = t - r
  }
  attr.setXYZW(i, bodyOffset + row0, bodyOffset + row1, frac, 0)
}

/**
 * 坐姿实例矩阵（烘焙真坐姿版 seated.ts seatedMatrix）：髋高用纹理烘焙时量出的 sitHipY（未缩放模板值 × s），
 * 其余旋转 / 视线俯仰 / 沿用偏航逻辑同 seatedMatrix。返回本帧偏航。
 */
export function seatedSkinMatrix(
  out: Float32Array | number[], o: number,
  eye: { x: number; y: number; z: number }, fwd: { x: number; y: number; z: number },
  s: number, k: number, sitHipY: number, prevYaw: number,
): number {
  const fh = Math.hypot(fwd.x, fwd.z)
  let yaw = prevYaw
  let p = 0
  if (fh > 1e-4) {
    yaw = Math.atan2(fwd.x, fwd.z)
    p = Math.atan2(fwd.y, fh)
  } else if (Math.abs(fwd.y) > 1e-4) {
    p = fwd.y > 0 ? Math.PI / 2 : -Math.PI / 2
  }
  const pb = Math.sign(p) * Math.max(0, Math.abs(p) - SEAT_LOOK_DEAD)
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pb)
  const sp = Math.sin(pb)
  const ux = -sy * sp
  const uy = cp
  const uz = -cy * sp
  const fx = sy * cp
  const fy = sp
  const fz = cy * cp
  const up = -SEAT_EYE_M + SEAT_BUTT_M * s - sitHipY * s
  const back = -SEAT_BACK_M * s
  out[o] = cy * k
  out[o + 1] = 0
  out[o + 2] = -sy * k
  out[o + 3] = 0
  out[o + 4] = ux * k
  out[o + 5] = uy * k
  out[o + 6] = uz * k
  out[o + 7] = 0
  out[o + 8] = fx * k
  out[o + 9] = fy * k
  out[o + 10] = fz * k
  out[o + 11] = 0
  out[o + 12] = eye.x + ux * up + fx * back
  out[o + 13] = eye.y + uy * up + fy * back
  out[o + 14] = eye.z + uz * up + fz * back
  out[o + 15] = 1
  return yaw
}

const GPU_VERT_PARS = /* glsl */ `
attribute vec4 aSkinIdx;
attribute vec4 skinWeight;
attribute vec4 aAnim;
attribute float aPart;
attribute vec4 aShirt;
attribute vec4 aPants;
attribute vec4 aGait;
attribute vec4 aLimb;
uniform sampler2D uMldAnimTex;
vec4 mldSR0;
vec4 mldSR1;
vec4 mldSR2;
mat3 mldGripR;
vec3 mldGripP;
mat3 mldRotX( float a ) { float c = cos( a ); float s = sin( a ); return mat3( 1.0, 0.0, 0.0, 0.0, c, s, 0.0, - s, c ); }
mat3 mldRotZ( float a ) { float c = cos( a ); float s = sin( a ); return mat3( c, s, 0.0, - s, c, 0.0, 0.0, 0.0, 1.0 ); }
${paletteFn('mldSkinTone', SKIN_TONES)}
${paletteFn('mldHairTone', HAIR_TONES)}
`

const GPU_VERT_TINT = /* glsl */ `
{
  int mldPart = int( aPart + 0.5 );
  if ( mldPart == 1 ) vColor.rgb *= aShirt.rgb;
  else if ( mldPart == 2 ) vColor.rgb *= aPants.rgb;
  else if ( mldPart == 3 || mldPart == 5 ) {
    int mldTone = int( max( aShirt.w, 0.0 ) + 0.5 );
    int mldHair = mldTone / ${TONE_STRIDE};
    vColor.rgb *= mldPart == 3 ? mldSkinTone( mldTone - mldHair * ${TONE_STRIDE} ) : mldHairTone( mldHair );
  }
}
`

const GPU_VERT_NORMAL = /* glsl */ `
{
  vec4 r0 = vec4( 0.0 );
  vec4 r1 = vec4( 0.0 );
  vec4 r2 = vec4( 0.0 );
  int row0 = int( aAnim.x + 0.5 );
  int row1 = int( aAnim.y + 0.5 );
  float fr = aAnim.z;
  for ( int k = 0; k < 4; k ++ ) {
    float w = skinWeight[ k ];
    if ( w <= 0.001 ) continue;
    int bx = int( aSkinIdx[ k ] + 0.5 ) * 3;
    r0 += w * mix( texelFetch( uMldAnimTex, ivec2( bx, row0 ), 0 ), texelFetch( uMldAnimTex, ivec2( bx, row1 ), 0 ), fr );
    r1 += w * mix( texelFetch( uMldAnimTex, ivec2( bx + 1, row0 ), 0 ), texelFetch( uMldAnimTex, ivec2( bx + 1, row1 ), 0 ), fr );
    r2 += w * mix( texelFetch( uMldAnimTex, ivec2( bx + 2, row0 ), 0 ), texelFetch( uMldAnimTex, ivec2( bx + 2, row1 ), 0 ), fr );
  }
  mldSR0 = r0;
  mldSR1 = r1;
  mldSR2 = r2;
  objectNormal = normalize( transpose( mat3( r0.xyz, r1.xyz, r2.xyz ) ) * objectNormal );
}
{
  // 寻宝握铲等小幅显式肢旋：蒙皮后顶点已处于园区转正 (+Z) 空间，
  // 枢轴 aLimb.xyz 需按 mldFlip 翻正到 +Z 空间，但旋转角本身直接作用于 +Z 空间，严禁再乘 mldFlip（否则挥手穿脑、举机后扳）。
  // 日常拍照 / 挥手已走 uMldAnimTex 真骨骼动画行（零肩部撕裂），此处仅在 aGait.z/w 非零或握铲锁步相时叠加。
  int mldLimbI = int( aLimb.w + 0.5 ) / 10;
  float mldFlip = aAnim.w < -0.5 ? -1.0 : 1.0;
  float mldSw = max( aGait.y, 0.0 ) * sin( aGait.x );
  float mldArmSw = abs( aGait.x - 1.5707963 ) < 1e-5 ? mldSw : 0.0;
  mldGripR = mldLimbI == 3 ? mldRotX( -0.8 * mldArmSw )
    : mldLimbI == 4 ? mldRotZ( aGait.w ) * mldRotX( 0.8 * mldArmSw + aGait.z )
    : mat3( 1.0 );
  mldGripP = vec3( aLimb.x * mldFlip, aLimb.y, aLimb.z * mldFlip );
  objectNormal = mldGripR * objectNormal;
}
`

const GPU_VERT_POS = /* glsl */ `
{
  vec4 mldV4 = vec4( transformed, 1.0 );
  transformed = vec3( dot( mldSR0, mldV4 ), dot( mldSR1, mldV4 ), dot( mldSR2, mldV4 ) );
  int mldLimbI = int( aLimb.w + 0.5 ) / 10;
  if ( mldLimbI == 3 || mldLimbI == 4 ) transformed = mldGripP + mldGripR * ( transformed - mldGripP );
}
`

function inject(src: string, anchor: string, after: string): string {
  if (!src.includes(anchor)) {
    console.warn(`[mld-gpu-skin] 着色器锚点缺失：${anchor}`)
    return src
  }
  return src.replace(anchor, () => `${anchor}${after}`)
}

/**
 * 方案 A 材质：toon.make 全量卡通光照 + 墨线 + 夜间提亮；clearFix = true 时让镜换 npc 变体（去玩家视锥、0.55 m 近裁）。
 * noMoodWash：人物免疫建筑墙面 mood-wash / M1 工艺高光 / 天光 fresnel 加亮（否则白天整个人泛白过曝）；
 * 白天 lift = 0（0.16 × night），只留卡通三档光照，肤色衣色与主城一致。
 * 裙摆 DoubleSide（合并几何里 creator-skirt 原为双面）。lift 与 crowdMaterial 共用同一 uniform（日夜同步）。
 */
export function createGpuSkinMaterial(toon: ToonSet, animTex: THREE.Texture, clearFix: boolean, lift: THREE.IUniform<number>): THREE.MeshLambertMaterial {
  const material = toon.make({
    key: clearFix ? 'crowd-gpu-skin-fix' : 'crowd-gpu-skin',
    ink: true,
    noMoodWash: true,
    clear: true,
    clearMode: clearFix ? 'npc' : 'default',
    side: THREE.DoubleSide,
    uniforms: { uMldCrowdLift: lift, uMldAnimTex: { value: animTex } },
  })
  const base = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer)
    let v = shader.vertexShader
    v = inject(v, '#include <common>', `\n${GPU_VERT_PARS}`)
    v = inject(v, '#include <color_vertex>', `\n${GPU_VERT_TINT}`)
    v = inject(v, '#include <beginnormal_vertex>', `\n${GPU_VERT_NORMAL}`)
    v = inject(v, '#include <begin_vertex>', `\n${GPU_VERT_POS}`)
    shader.vertexShader = v
    let f = shader.fragmentShader
    f = inject(f, '#include <common>', '\nuniform float uMldCrowdLift;\n')
    f = inject(f, '#include <aomap_fragment>', '\ntotalEmissiveRadiance += diffuseColor.rgb * uMldCrowdLift;\n')
    shader.fragmentShader = f
  }
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${key}|gpu-skin-v1`
  material.needsUpdate = true
  return material
}

export interface ProtoALoader {
  readonly ready: boolean
  readonly templates: readonly ParkTemplate[]
  readonly anim: AnimBake | null
  start(): void
  wait(timeoutMs?: number): Promise<boolean>
  dispose(): DisposeCounts
}

/** 方案 A 异步加载器：16 / 10 套合并模板（穿本季衣橱） + 共享动画纹理（缺省 / ?mldNpcMode=a；Node / 失败时永远未就绪）。
 *  同时认领 glolCrowdTemplates 共享期约：就绪后公布合并模板转出的全量烘焙体（城堡 / 碰碰车 / 丢沙包 / 节庆小贩用），
 *  dispose 时释放认领并回收转出几何。 */
export function createProtoALoader(tier: MldTier): ProtoALoader {
  const index = parkTemplateIndex(tier)
  let ready = false
  let disposed = false
  let loading: Promise<boolean> | null = null
  let anim: AnimBake | null = null
  const templates: ParkTemplate[] = []
  const claim = claimCrowdTemplates()
  let shared: GlolBakedTemplate[] = []
  let disposePartsFn: ((root: THREE.Object3D) => void) | undefined

  return {
    get ready() {
      return ready
    },
    get templates() {
      return templates
    },
    get anim() {
      return anim
    },
    start() {
      if (disposed || loading || !isBrowserRuntime()) return
      loading = (async () => {
        try {
          const charMod = await import('../../../walk/character.ts')
          disposePartsFn = charMod.disposeCharacterParts
          const built = await buildParkTemplates(index, parkSeason())
          if (disposed) {
            for (const t of built) {
              t.merged.geometry.dispose()
              charMod.disposeCharacterParts(t.scene)
            }
            return false
          }
          templates.push(...built)
          const male = built.find(t => t.spec.body === 'm')
          const female = built.find(t => t.spec.body === 'f')
          if (male && female) anim = await bakeAnimTexture(male.scene, male.clips, female.scene, female.clips)
          if (disposed) {
            anim?.texture.dispose()
            return false
          }
          ready = !!anim
          if (ready && anim) {
            shared = bakedTemplatesOfPark(templates, {
              data: anim.texture.image.data as Float32Array,
              width: ANIM_TEX_WIDTH,
              framesPerBody: FRAMES_PER_BODY,
            })
            claim.publish(shared)
          }
          return ready
        } catch (err) {
          console.warn('Merryland proto-A load failed', err)
          return false
        }
      })()
    },
    wait(timeoutMs) {
      return waitWithTimeout(loading, ready, timeoutMs)
    },
    dispose(): DisposeCounts {
      if (disposed) return { geometries: 0, materials: 0, textures: 0 }
      disposed = true
      ready = false
      claim.release()
      let geometries = 0
      let materials = 0
      let textures = 0
      for (const b of shared) {
        b.geometry.dispose()
        geometries++
      }
      shared = []
      for (const t of templates) {
        t.merged.geometry.dispose()
        geometries++
        const geos = new Set<THREE.BufferGeometry>()
        const mats = new Set<THREE.Material>()
        t.scene.traverse(o => {
          if (o instanceof THREE.Mesh) {
            geos.add(o.geometry)
            for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m)
          }
          if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose()
        })
        disposePartsFn?.(t.scene)
        // 纹理不 dispose：laugh-face 的 CanvasTexture 是模块级共享缓存（同 npc-diag 口径）。
        for (const g of geos) g.dispose()
        for (const m of mats) m.dispose()
        geometries += geos.size
        materials += mats.size
      }
      if (anim) {
        anim.texture.dispose()
        textures++
        anim = null
      }
      templates.length = 0
      return { geometries, materials, textures }
    },
  }
}