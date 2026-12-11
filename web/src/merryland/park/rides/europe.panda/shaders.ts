/**
 * 熊猫城堡（europe.panda）电影级自定义 GLSL 视觉奇观引擎。
 *
 * 宋瓷翡翠青玉 × 欧洲皇室古铜暖金 × 深靛月夜星穹。整组仅 3 个 Renderable：
 * wonderMesh（5 合 1 静态奇观，1 DC）、particlePoints（GPU 星尘竹灵，0△）、
 * activeMesh（星钥 / 熊猫仙官 / 共鸣弧光，仅乘坐 / FEVER / 叩门爆发时可见）。
 * 全部挂载城堡局部坐标系，由 site / baseY / ry / ky 定位；无全屏后处理、无自建循环。
 */
import * as THREE from 'three'
import { CAM_CLEAR, CAM_CLEAR_GLSL } from '../../../kit.ts'

export interface StarVisual {
  readonly id: number
  readonly pos: readonly [number, number, number]
  readonly active: boolean
  readonly ringScale: number
  readonly state: 'pending' | 'active' | 'perfect' | 'good' | 'missed'
  readonly focused: boolean
}

export interface PandaFxState {
  readonly time: number
  readonly night: number
  readonly vip: number
  readonly fever: number
  readonly combo: number
  readonly aimX: number
  readonly riding: boolean
  readonly mirrorPulse: readonly [number, number, number]
  readonly stars: readonly StarVisual[]
  readonly beam: {
    readonly active: boolean
    readonly age: number
    readonly from: readonly [number, number, number]
    readonly to: readonly [number, number, number]
  } | null
}

export interface PandaShadersHandle {
  readonly group: THREE.Group
  readonly wonderMesh: THREE.Mesh
  readonly particlePoints: THREE.Points
  readonly activeMesh: THREE.Mesh
  readonly triangles: { readonly wonder: number; readonly active: number }
  readonly particleCount: number
  burst(localPos: readonly [number, number, number], hexColor: number): void
  update(state: PandaFxState, dt: number): void
  dispose(): void
}

// ── 共享 GLSL ────────────────────────────────────────────────────────────

const PALETTE_GLSL = /* glsl */ `
const vec3 JADE = vec3( 0.302, 0.722, 0.612 );
const vec3 AMBER = vec3( 0.949, 0.796, 0.447 );
const vec3 INDIGO = vec3( 0.059, 0.102, 0.220 );
const vec3 SKY = vec3( 0.494, 0.796, 0.878 );
const vec3 GOLD = vec3( 1.000, 0.749, 0.302 );
const vec3 WARMWHITE = vec3( 1.000, 0.941, 0.745 );
const vec3 EMERALD = vec3( 0.282, 0.812, 0.659 );
const vec3 CRIMSON = vec3( 0.902, 0.361, 0.290 );
const float PI = 3.14159265;
`

const NOISE_GLSL = /* glsl */ `
float hash21( vec2 p ) {
  p = fract( p * vec2( 234.34, 435.345 ) );
  p += dot( p, p + 34.23 );
  return fract( p.x * p.y );
}
float vnoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = hash21( i ), b = hash21( i + vec2( 1.0, 0.0 ) );
  float c = hash21( i + vec2( 0.0, 1.0 ) ), d = hash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
float fbm( vec2 p ) {
  float a = 0.5, s = 0.0;
  for ( int i = 0; i < 3; i++ ) {
    s += a * vnoise( p );
    p = p * 2.03 + vec2( 11.7, 5.3 );
    a *= 0.5;
  }
  return s;
}
float starCell( vec2 q, float t, float density ) {
  vec2 id = floor( q ), f = fract( q ) - 0.5;
  float h = hash21( id );
  vec2 o = vec2( hash21( id + 13.1 ), hash21( id + 27.7 ) ) - 0.5;
  float d = length( f - o * 0.7 );
  float tw = 0.55 + 0.45 * sin( t * ( 1.5 + h * 3.0 ) + h * 40.0 );
  return pow( max( 0.0, 1.0 - d * 3.0 ), 5.0 ) * step( 1.0 - density, h ) * tw;
}
vec2 rot2( vec2 p, float a ) {
  float c = cos( a ), s = sin( a );
  return vec2( c * p.x - s * p.y, s * p.x + c * p.y );
}
`

// ── wonderMesh：5 合 1 静态奇观 ──────────────────────────────────────────

const WONDER_VERT = /* glsl */ `
attribute float aKind;
attribute vec3 aParam;
attribute vec3 aLocalPos;
uniform float uTime, uCombo, uVip;
varying float vKind;
varying vec3 vParam, vLocal, vWorld, vN;
varying vec2 vUv, vQuad;
vec3 rotAxis( vec3 p, vec3 ax, float a ) {
  float c = cos( a ), s = sin( a );
  return p * c + cross( ax, p ) * s + ax * dot( ax, p ) * ( 1.0 - c );
}
void main() {
  vKind = aKind; vParam = aParam; vLocal = aLocalPos; vUv = uv; vQuad = position.xy;
  // kind 4 灯珠：视平面公告板（aLocalPos = 灯位中心，position = 角点偏移）
  if ( aKind > 3.5 && abs( aParam.y - 4.0 ) > 0.5 ) {
    vec4 wp = modelMatrix * vec4( aLocalPos, 1.0 );
    vec4 mv = viewMatrix * wp;
    float size = aParam.y < 0.5 ? 0.44 : ( aParam.y < 1.5 ? 0.48 : ( aParam.y < 2.5 ? 0.56 : 0.48 ) );
    mv.xy += position.xy * size;
    vWorld = wp.xyz; vN = vec3( 0.0, 1.0, 0.0 );
    gl_Position = projectionMatrix * mv;
    return;
  }
  vec3 p = position, n = normal;
  if ( aKind > 2.5 && aKind < 3.5 ) {
    float sub = aParam.x;
    if ( sub < 2.5 ) {
      // 三重错角公转星象仪环：绕三维斜轴优雅旋转（横桥 y=3.38 下方）
      float sp = sub < 0.5 ? 0.30 : ( sub < 1.5 ? -0.22 : 0.16 );
      vec3 ax = normalize( sub < 0.5 ? vec3( 0.35, 1.0, 0.15 )
        : ( sub < 1.5 ? vec3( -0.45, 1.0, 0.30 ) : vec3( 0.15, 1.0, -0.5 ) ) );
      float ang = uTime * sp * ( 1.0 + uVip * 0.6 ) + uCombo * 0.12 + sub * 2.1;
      p = rotAxis( p, ax, ang ); n = rotAxis( n, ax, ang );
      p += vec3( 0.0, 1.75, -0.90 );
    } else if ( sub < 4.5 ) {
      // 22 m 塔顶极光皇冠双层缓转星环
      float dir = sub < 3.5 ? 1.0 : -1.0;
      vec3 ax = normalize( vec3( 0.12 * dir, 1.0, 0.08 ) );
      float ang = uTime * 0.12 * dir;
      p = rotAxis( p, ax, ang ); n = rotAxis( n, ax, ang );
      p += vec3( 0.0, 22.8, -0.90 );
    }
  } else if ( aKind > 1.5 && aKind < 2.5 ) {
    // 苍穹微微穹隆（只向上鼓，绝不压低净空）
    vec2 rel = p.xz - vec2( 0.0, -0.55 );
    float rr = length( rel ) / 2.75;
    p.y += ( 1.0 - rr * rr ) * 0.16;
  }
  vec4 wp = modelMatrix * vec4( p, 1.0 );
  vWorld = wp.xyz;
  vN = normalize( mat3( modelMatrix ) * n );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const WONDER_FRAG = /* glsl */ `
uniform float uTime, uNight, uVip, uFever, uPulse, uAimX;
uniform vec3 uMirrorPulse;
varying float vKind;
varying vec3 vParam, vLocal, vWorld, vN;
varying vec2 vUv, vQuad;
${PALETTE_GLSL}
${NOISE_GLSL}
${CAM_CLEAR_GLSL}
void main() {
  // 苍穹与星环 / 神光不做挡镜挖切，防高空与柔光体被视锥误挖
  if ( ( vKind < 1.5 || vKind > 3.5 ) && mldClearCut( vWorld ) ) discard;
  vec3 V = normalize( cameraPosition - vWorld );
  vec3 N = normalize( vN );
  float royal = max( uVip, smoothstep( 0.5, 1.0, uFever ) );
  vec3 col = vec3( 0.0 );
  float alpha = 1.0;
  if ( vKind < 0.5 ) {
    // 九重星穹琉璃水晶球：真实折射偏移 + 双层螺旋星云 + 星点 + 金竹叶暗纹 + 菲涅尔虹彩
    vec3 Nf = gl_FrontFacing ? N : -N;
    vec3 R = refract( -V, Nf, 0.72 );
    vec2 refUV = vLocal.xy + R.xy * 0.45;
    float t = uTime * 0.10;
    vec2 rq = rot2( refUV, t );
    float neb1 = fbm( rq * 3.2 + vec2( 0.0, uTime * 0.03 ) );
    float neb2 = fbm( refUV * 6.5 - vec2( uTime * 0.05, 0.0 ) );
    float stars = starCell( refUV * 9.0, uTime, 0.18 )
                + 0.6 * starCell( refUV * 17.0 + 4.7, uTime * 1.3, 0.12 );
    vec2 bq = rot2( refUV, t * 0.7 ) * 2.4;
    vec2 cf = fract( bq ) - 0.5;
    vec2 lq = rot2( cf, hash21( floor( bq ) ) * 6.2831 );
    float leaf = smoothstep( 0.30, 0.10, length( vec2( lq.x * 2.6, lq.y * 0.9 ) ) );
    vec3 base = INDIGO * 0.85 + mix( JADE, SKY, neb2 ) * pow( neb1, 1.6 ) * 1.15;
    base += mix( WARMWHITE, SKY, 0.4 ) * stars * ( 0.5 + 0.7 * uNight );
    base *= 1.0 - leaf * 0.22;
    base += AMBER * leaf * 0.10 * ( 0.4 + 0.6 * uNight );
    float fres = pow( 1.0 - max( dot( Nf, V ), 0.0 ), 2.6 );
    base += mix( JADE, GOLD, royal ) * fres * ( 0.7 + 0.6 * uNight + 0.5 * uFever );
    base += mix( JADE, GOLD, royal ) * uPulse * ( 0.35 + 0.4 * fres );
    base += WARMWHITE * exp( -length( refUV - vec2( uAimX * 0.10, 0.0 ) ) * 6.0 ) * 0.14;
    // 严格柔和限幅，夜间压柔 0.78×，确保星云与金环轮廓纤毫毕现、零刺眼白斑
    col = min( base * ( 1.0 - 0.22 * uNight ), vec3( 0.78, 0.84, 0.88 ) ); alpha = 1.0;
  } else if ( vKind < 1.5 ) {
    // 三生万花筒立体星镜：6 折极坐标镜像折叠 + 视角视差深隧道（100% 严密覆盖旧死白魔镜板）
    float mx = vParam.x;
    vec2 uv = vec2( vLocal.x / 0.90 + 0.5, vLocal.y / 2.48 );
    vec2 p = uv * 2.0 - 1.0;
    p.x *= 0.90 / 2.48;
    float spring = 2.02;
    float ad = length( vec2( vLocal.x, max( vLocal.y - spring, 0.0 ) ) ) / 0.45;
    float d = vLocal.y > spring ? ad : abs( vLocal.x ) / 0.45;
    float mask = 1.0 - smoothstep( 0.95, 1.0, d );
    float trim = smoothstep( 0.87, 0.95, d ) * ( 1.0 - smoothstep( 0.95, 1.0, d ) );
    float ang = atan( p.y, p.x ), r = length( p );
    float fold = abs( mod( ang, PI / 3.0 ) - PI / 6.0 );
    vec2 q = vec2( cos( fold ), sin( fold ) ) * r;
    vec3 vt = normalize( ( viewMatrix * vec4( V, 0.0 ) ).xyz );
    vec3 c = INDIGO * 0.6;
    for ( int i = 0; i < 3; i++ ) {
      float fi = float( i );
      vec2 k = q * ( 1.6 + fi * 0.9 ) + vt.xy * ( 0.05 + fi * 0.09 );
      vec3 layer;
      if ( mx < 0.5 ) {
        // 左镜 · 漓江翠竹星河
        float stalk = pow( 0.5 + 0.5 * sin( k.x * 9.0 + fi * 1.3 ), 6.0 );
        float nodes = pow( 0.5 + 0.5 * sin( k.y * 14.0 + fi ), 8.0 );
        float water = starCell( k * 6.0 + fi * 3.1, uTime, 0.20 );
        layer = INDIGO * 0.3 + JADE * stalk * ( 0.45 + 0.3 * nodes ) * 0.8
              + SKY * water * 0.55;
      } else if ( mx < 1.5 ) {
        // 中镜 · 熊猫金殿神谕（uAimX 光束偏转 + uMirrorPulse.y 涟漪金环）
        vec2 ak = rot2( k, uAimX * 0.3 );
        float wheel = pow( 0.5 + 0.5 * sin( atan( ak.y, ak.x ) * 8.0 + length( ak ) * 4.0 - uTime * 0.5 ), 3.0 );
        vec2 ap = rot2( p, uAimX * 0.12 );
        float head = smoothstep( 0.30, 0.26, length( ap - vec2( 0.0, -0.08 ) ) );
        float ears = smoothstep( 0.11, 0.09, min( length( ap - vec2( -0.22, 0.16 ) ), length( ap - vec2( 0.22, 0.16 ) ) ) );
        float panda = max( head, ears );
        float rp = uMirrorPulse.y;
        float ring = exp( -pow( ( r - ( 1.0 - rp ) * 1.2 ) * 5.0, 2.0 ) ) * rp;
        float streak = exp( -abs( p.x - uAimX * 0.35 ) * 8.0 ) * 0.3;
        layer = INDIGO * 0.3 + GOLD * wheel * 0.5 + AMBER * panda * 0.8
              + GOLD * ring * 1.2 + GOLD * streak;
      } else {
        // 右镜 · 桂林云海极光
        float aur = fbm( vec2( k.x * 1.5, k.y * 3.0 - uTime * 0.15 ) + fi * 2.7 );
        float ribbon = pow( aur, 2.2 );
        float ridge = vnoise( vec2( k.x * 2.0 + fi * 3.7, 5.0 ) ) * 0.6 - 0.55;
        float peak = smoothstep( ridge + 0.03, ridge - 0.03, k.y );
        float rim = smoothstep( 0.05, 0.0, abs( k.y - ridge ) );
        layer = mix( JADE, GOLD, royal ) * ribbon * 0.8 + INDIGO * peak * 0.8 + SKY * rim * 0.4;
      }
      c = mix( c, layer, 0.55 - fi * 0.12 );
    }
    c = mix( c, c * 0.4 + GOLD * 0.65, royal * 0.45 );
    float mp = mx < 0.5 ? uMirrorPulse.x : ( mx < 1.5 ? uMirrorPulse.y : uMirrorPulse.z );
    c += GOLD * mp * exp( -r * 2.0 ) * 0.55;
    float trimGlow = trim * ( 0.6 + 0.4 * sin( uTime * 2.0 + uv.y * 8.0 ) );
    c += mix( AMBER, GOLD, royal ) * trimGlow * ( 0.45 + 0.55 * uNight + royal * 0.5 );
    // 严格限幅防夜景门洞死白过曝，且全实心不透明盖死背后旧蓝板
    col = min( c * mask + mix( AMBER, GOLD, royal ) * trim * ( 0.5 + 0.45 * uNight ), vec3( 1.15 ) );
    alpha = mask > 0.02 ? 1.0 : trim;
  } else if ( vKind < 2.5 ) {
    // 流动星河极光苍穹：旋转旋臂 + 双频 irregular 星屑 + 丝绸绿金极光
    vec2 p = vLocal.xz / 2.75;
    float r = length( p ), ang = atan( p.y, p.x );
    float swirl = ang + uTime * 0.05 + r * 2.8;
    float arms = 0.5 + 0.5 * sin( swirl * 2.0 - r * 6.0 );
    vec3 c = INDIGO * 0.75;
    c += mix( JADE, SKY, 0.5 ) * arms * exp( -r * 1.4 ) * 0.5;
    c += GOLD * exp( -r * 3.0 ) * 0.25 * ( 0.5 + royal );
    float s1 = starCell( p * 16.0, uTime, 0.16 );
    float s2 = starCell( rot2( p, 0.7 ) * 29.0 + 7.3, uTime * 1.4, 0.10 );
    c += mix( WARMWHITE, SKY, 0.35 ) * ( s1 + 0.7 * s2 ) * ( 0.35 + 0.85 * uNight );
    float aur = fbm( vec2( ang * 1.2 + r * 2.0, r * 3.0 - uTime * 0.12 ) );
    float ribbon = pow( aur, 2.5 ) * smoothstep( 0.25, 0.7, r );
    c += mix( EMERALD, GOLD, royal * 0.7 ) * ribbon * ( 0.3 + 0.9 * uNight + 0.6 * uFever );
    col = c;
    alpha = ( 1.0 - smoothstep( 0.92, 1.0, r ) ) * ( 0.55 + 0.4 * uNight );
  } else if ( vKind < 3.5 ) {
    // 星象仪环 / 塔顶极光皇冠 / 体积神光：视向边缘柔化，白昼克制、夜晚与高潮绚烂
    float sub = vParam.x;
    float ndv = abs( dot( N, V ) );
    float soft = pow( ndv, 0.65 );
    float glow = 0.30 + 0.70 * uNight + royal * 0.8 + uFever * 0.5;
    if ( sub < 4.5 ) {
      float ang = atan( vLocal.y, vLocal.x );
      float spd = sub < 2.5 ? 1.0 + sub * 0.3 : 0.4;
      float band = pow( 0.5 + 0.5 * sin( ang * 3.0 - uTime * spd + sub * 2.0 ), 4.0 );
      float rune = step( 0.93, hash21( vec2( floor( ang * 9.0 ), sub ) ) )
                 * ( 0.5 + 0.5 * sin( uTime * 2.5 + ang * 5.0 ) );
      vec3 base = sub < 2.5 ? mix( JADE, AMBER, 0.55 ) : mix( EMERALD, GOLD, 0.5 );
      vec3 c = base * 0.35 + GOLD * band * ( 0.8 + royal ) + WARMWHITE * rune * 0.6;
      c += mix( JADE, GOLD, royal ) * uPulse * 0.8;
      col = c;
      alpha = soft * ( sub < 2.5 ? 0.30 + 0.55 * glow : 0.25 + 0.60 * glow );
    } else if ( sub < 5.5 || abs( sub - 8.0 ) < 0.5 ) {
      // 塔顶极光丝幕 & 平视黄金视野(y=3.6..7.2)极光星瀑天幕（普通夜景月华淡翠，VIP 瞬间暴燃帝王熔金盛典！）
      float isBanner = abs( sub - 8.0 ) < 0.5 ? 1.0 : 0.0;
      float wave = fbm( vec2( vUv.x * 5.0 + uTime * 0.18, vUv.y * 2.4 - uTime * 0.35 ) );
      float strands = pow( 0.5 + 0.5 * sin( vUv.x * 28.0 + wave * 7.0 ), 2.0 );
      float fall = smoothstep( 0.0, 0.22, vUv.y ) * smoothstep( 1.0, 0.68, vUv.y );
      float edgeX = isBanner > 0.5 ? smoothstep( 0.0, 0.14, vUv.x ) * smoothstep( 1.0, 0.86, vUv.x ) : 1.0;
      // 招牌避让窗口（仅保留极淡星纱不遮挡正中「熊猫城堡」招牌字）
      float signMask = isBanner > 0.5 ? ( 1.0 - 0.55 * smoothstep( 0.26, 0.14, abs( vUv.x - 0.5 ) ) * smoothstep( 0.35, 0.15, abs( vUv.y - 0.42 ) ) ) : 1.0;
      vec3 nightCol = mix( EMERALD * 0.7, SKY * 0.6, 0.35 + 0.25 * wave );
      vec3 vipCol = mix( vec3( 1.0, 0.72, 0.22 ) * 1.25, EMERALD * 0.95, 0.28 + 0.25 * sin( vUv.x * 9.0 - uTime * 1.2 ) ) + AMBER * strands * 0.45;
      vec3 c = mix( nightCol, vipCol, royal );
      col = min( c * ( 0.55 + strands * 1.15 ), vec3( 1.15, 0.96, 0.72 ) );
      // 普通夜景极克制月华微光，VIP 暴燃帝王熔金盛典，拉开极致奢华级差！
      float vis = isBanner > 0.5 ? ( 0.02 + 0.11 * uNight + 0.62 * royal ) : ( 0.10 + 0.24 * uNight + 0.46 * royal );
      alpha = clamp( fall * edgeX * signMask * mix( soft, 1.0, isBanner * 0.85 ) * vis, 0.0, 0.82 );
    } else if ( abs( sub - 9.0 ) < 0.5 ) {
      // 正门拱顶鎏金星光拱带 & 双塔环腰金环（普通夜温柔古铜金，VIP 璀璨熔金流光）
      float flow = 0.5 + 0.5 * sin( vUv.x * 22.0 - uTime * 3.2 + vLocal.y * 2.5 );
      vec3 baseC = mix( vec3( 0.92, 0.66, 0.22 ), vec3( 1.0, 0.76, 0.24 ), royal );
      vec3 c = baseC * ( 0.45 + 0.45 * uNight + royal * 0.95 ) + AMBER * pow( flow, 3.0 ) * ( 0.12 + royal * 0.55 );
      col = min( c, vec3( 1.18, 0.94, 0.56 ) );
      alpha = clamp( 0.35 + 0.28 * uNight + royal * 0.48, 0.0, 0.92 );
    } else if ( abs( sub - 10.0 ) < 0.5 ) {
      // 极通透纯正暖琥珀洗墙薄纱（绝不泛白糊雾，保留双熊猫黑白分明轮廓与灯珠细节！）
      float edge = smoothstep( 0.0, 0.32, vUv.x ) * smoothstep( 1.0, 0.68, vUv.x )
                 * smoothstep( 0.0, 0.32, vUv.y ) * smoothstep( 1.0, 0.68, vUv.y );
      col = vec3( 0.95, 0.62, 0.16 );
      alpha = edge * ( 0.015 + 0.095 * uNight + 0.075 * royal );
    } else {
      // 体积神光锥 / 厅内神光柱：高透菲涅尔柔边，绝不刺眼
      float fr = pow( 1.0 - ndv, 1.5 );
      float body = pow( ndv, 1.2 );
      float g = sub > 6.5 ? ( 0.06 + 0.10 * uNight + 0.10 * uPulse )
                          : ( 0.08 + 0.38 * uNight + 0.48 * royal + 0.30 * uFever );
      vec3 c = sub > 6.5 ? mix( JADE, WARMWHITE, 0.3 ) : mix( AMBER, GOLD * 1.2, 0.6 + royal * 0.4 );
      float flick = 0.85 + 0.15 * sin( uTime * 1.7 + vLocal.y * 2.0 );
      col = c * ( 1.0 + royal * 0.5 );
      alpha = clamp( ( body * 0.6 + fr * 0.5 ) * g * flick, 0.0, 0.78 );
    }
  } else {
    // 门廊星辰花环灯珠 / 双塔轮廓灯带 / 宫灯琉璃芯 / 迎宾光晕（饱满暖琥珀金，彻底告别白灰小点！）
    float breathe = 0.86 + 0.14 * sin( uTime * 1.6 + vParam.x * 6.2831 );
    if ( abs( vParam.y - 4.0 ) < 0.5 ) {
      float rr = length( vUv * 2.0 - 1.0 );
      float band = smoothstep( 0.38, 0.68, rr ) * ( 1.0 - smoothstep( 0.86, 1.0, rr ) );
      col = mix( AMBER, GOLD * 1.25, 0.45 + royal * 0.55 ) * ( 1.0 + royal * 1.0 ) * band;
      alpha = clamp( band * ( 0.32 + 0.55 * uNight + royal * 0.4 ) * breathe, 0.0, 0.96 );
    } else {
      float gain = ( 0.78 + 0.55 * uNight ) * mix( 1.0, 1.55, uNight );
      float r = length( vQuad ) * 2.0;
      float core = exp( -r * r * 6.0 );
      float halo = exp( -r * 2.1 );
      vec3 amberTint = vec3( 1.0, 0.70, 0.20 );
      col = min( ( WARMWHITE * core * 0.85 + mix( amberTint, vec3( 1.0, 0.76, 0.22 ), royal ) * halo * 1.1 )
          * gain * breathe * ( 1.0 + royal * 0.65 ), vec3( 1.25, 0.98, 0.62 ) );
      alpha = clamp( core + halo * 0.72, 0.0, 1.0 ) * breathe;
    }
  }
  gl_FragColor = vec4( col, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

// ── particlePoints：GPU 星尘竹灵（0△） ───────────────────────────────────

const PARTICLE_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uNight, uVip, uFever, uBurstAge;
uniform vec3 uBurstPos, uBurstColor;
varying vec3 vColor;
varying float vFade, vShape, vRot;
${PALETTE_GLSL}
vec3 hashDir( vec2 s ) {
  float a = s.x * 6.2831, z = s.y * 2.0 - 1.0;
  float r = sqrt( max( 0.0, 1.0 - z * z ) );
  return vec3( cos( a ) * r, z, sin( a ) * r );
}
void main() {
  float type = aSeed.w;
  vec3 p = vec3( 0.0 );
  float size = 7.0, fade = 1.0;
  vShape = step( 0.55, aSeed.x );
  vRot = aSeed.x * 6.2831 + uTime * 0.4;
  if ( type < 0.5 ) {
    // 室内螺旋星尘：绕水晶球缓旋
    float ang = aSeed.x * 6.2831 + uTime * ( 0.25 + aSeed.y * 0.2 );
    float r = 0.62 + aSeed.y * 0.55;
    p = vec3( cos( ang ) * r, 1.05 + aSeed.z * 1.5 + sin( uTime * 0.6 + aSeed.x * 9.0 ) * 0.12, -0.90 + sin( ang ) * r );
    vColor = mix( JADE, SKY, aSeed.y ) * ( 0.55 + 0.65 * uNight + 0.4 * uFever );
    size = 6.5;
  } else if ( type < 1.5 ) {
    // 广场萤火竹灵（VIP 开启后升腾为满场璀璨金翠星雨！）
    float drift = sin( uTime * 0.3 + aSeed.x * 20.0 ) * 0.55;
    float rise = mod( aSeed.z * 3.8 + uTime * ( 0.25 + uVip * 0.45 ), 4.2 + uVip * 4.5 );
    p = vec3( ( aSeed.x - 0.5 ) * 7.6 + drift, 0.45 + rise + sin( uTime * 0.8 + aSeed.y * 12.0 ) * 0.22, 2.7 + aSeed.y * 3.8 );
    float tw = 0.5 + 0.5 * sin( uTime * ( 1.3 + aSeed.y ) + aSeed.x * 30.0 );
    vColor = mix( mix( AMBER * 0.75, EMERALD * 0.8, aSeed.z * 0.45 ), vec3( 1.0, 0.76, 0.26 ) * 1.35, uVip ) * ( 0.28 + 0.62 * uNight + uVip * 1.05 ) * ( 0.45 + 0.55 * tw );
    vShape = step( 0.4, aSeed.y );
    size = 6.5 + uVip * 6.0;
  } else if ( type < 2.5 ) {
    // 塔顶极光星瀑
    float ang = aSeed.x * 6.2831 + uTime * 0.3;
    float r = 0.5 + aSeed.y * 1.9;
    float fall = mod( aSeed.z * 3.0 + uTime * ( 0.35 + aSeed.y * 0.3 ), 2.6 );
    p = vec3( cos( ang ) * r, 22.8 - fall, -0.90 + sin( ang ) * r );
    fade = smoothstep( 2.6, 2.0, fall ) * smoothstep( 0.0, 0.3, fall );
    vColor = mix( EMERALD, WARMWHITE, aSeed.y ) * ( 0.45 + 0.75 * uNight + 0.5 * uVip );
    size = 7.5;
  } else {
    // 爆裂礼花池：烟花球壳 + 螺旋竹叶，缓缓飘落消散
    float age = uBurstAge;
    if ( age >= 2.2 ) {
      gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
      gl_PointSize = 0.0;
      vFade = 0.0; vColor = vec3( 0.0 );
      return;
    }
    vec3 dir = hashDir( aSeed.xy );
    float shell = ( 1.0 - exp( -age * 2.2 ) ) * ( 1.1 + aSeed.y * 0.9 );
    if ( aSeed.z > 0.6 ) {
      float sp = age * 2.5 + aSeed.x * 6.2831;
      dir = vec3( dir.x * cos( sp ) - dir.z * sin( sp ), dir.y, dir.x * sin( sp ) + dir.z * cos( sp ) );
      vShape = 1.0;
    }
    p = uBurstPos + dir * shell + vec3( 0.0, -age * age * 0.35, 0.0 );
    fade = 1.0 - age / 2.2;
    vColor = uBurstColor * ( 0.9 + 0.6 * uNight ) + WARMWHITE * 0.15;
    size = 10.0;
  }
  vFade = fade;
  vec4 mv = viewMatrix * modelMatrix * vec4( p, 1.0 );
  gl_PointSize = clamp( size * 30.0 / max( 0.5, -mv.z ), 1.5, 30.0 );
  gl_Position = projectionMatrix * mv;
}
`

const PARTICLE_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vFade, vShape, vRot;
${PALETTE_GLSL}
${NOISE_GLSL}
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = length( c );
  float glow;
  if ( vShape < 0.5 ) {
    // 四芒星芒水晶闪光
    float core = exp( -r * r * 10.0 );
    float a1 = exp( -abs( c.x ) * 7.0 ) * exp( -abs( c.y ) * 2.0 );
    float a2 = exp( -abs( c.y ) * 7.0 ) * exp( -abs( c.x ) * 2.0 );
    glow = core + ( a1 + a2 ) * 0.7;
  } else {
    // 柔和纤细竹叶光羽
    vec2 q = rot2( c, vRot );
    q = vec2( q.x * 1.1, q.y * 2.8 );
    float d = length( q );
    glow = smoothstep( 1.0, 0.45, d ) * 0.8 + exp( -abs( q.x ) * 8.0 ) * smoothstep( 1.0, 0.3, d ) * 0.3;
  }
  float a = clamp( glow, 0.0, 1.0 ) * vFade;
  if ( a < 0.01 ) discard;
  gl_FragColor = vec4( vColor, a );
  #include <colorspace_fragment>
}
`

// ── activeMesh：星钥晶体 / 熊猫仙官 / 共鸣弧光（uniform 驱动，零 CPU 重建） ──

const ACTIVE_VERT = /* glsl */ `
const float PI = 3.14159265;
attribute float aPartId;
uniform vec4 uStars[12];
uniform vec4 uStarFx[12];
uniform float uTime, uRise, uBeamOn, uBeamAge;
uniform vec3 uBeamFrom, uBeamTo;
varying float vPart;
varying vec4 vFx;
varying vec3 vLocal, vWorld, vN;
varying vec2 vUv;
vec3 rotY( vec3 p, float a ) {
  float c = cos( a ), s = sin( a );
  return vec3( c * p.x + s * p.z, p.y, -s * p.x + c * p.z );
}
void main() {
  vPart = aPartId; vLocal = position; vUv = uv; vFx = vec4( 0.0 );
  vec3 p = position, n = normal;
  if ( aPartId < 11.5 ) {
    int i = int( clamp( floor( aPartId + 0.5 ), 0.0, 11.0 ) );
    vec4 s = uStars[i];
    vFx = uStarFx[i];
    if ( vFx.x < 0.5 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
    float spin = uTime * 0.8 + float( i ) * 1.7;
    p = rotY( p, spin ); n = rotY( n, spin );
    p += s.xyz + vec3( 0.0, sin( uTime * 1.3 + float( i ) * 2.3 ) * 0.03, 0.0 );
  } else if ( aPartId < 23.5 ) {
    int i = int( clamp( floor( aPartId - 12.0 + 0.5 ), 0.0, 11.0 ) );
    vec4 s = uStars[i];
    vFx = uStarFx[i];
    if ( vFx.x < 0.5 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
    float sc = mix( 2.3, 1.0, s.w ) * 0.16;
    p = p * sc + s.xyz;
  } else if ( aPartId < 24.5 ) {
    vFx = vec4( uRise, 0.0, 0.0, 0.0 );
    if ( uRise < 0.01 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
    float sway = sin( uTime * 0.7 ) * 0.10;
    p = rotY( p, sway ); n = rotY( n, sway );
    p.y -= ( 1.0 - uRise ) * 1.05;
    p += vec3( 0.0, 2.15, -2.35 );
  } else {
    if ( uBeamOn < 0.5 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
    float t = uv.x, side = uv.y * 2.0 - 1.0;
    float head = clamp( uBeamAge / 0.38, 0.0, 1.0 );
    p = mix( uBeamFrom, uBeamTo, t ) + vec3( 0.0, sin( t * PI ) * 0.45, 0.0 );
    vec3 dir = normalize( uBeamTo - uBeamFrom + vec3( 0.0, 0.001, 0.0 ) );
    vec3 perp = normalize( cross( dir, vec3( 0.0, 1.0, 0.0 ) ) );
    p += perp * side * 0.055 * ( 1.0 - 0.45 * t );
    vFx = vec4( head, t, 0.0, 0.0 );
  }
  vec4 wp = modelMatrix * vec4( p, 1.0 );
  vWorld = wp.xyz;
  vN = normalize( mat3( modelMatrix ) * n );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const ACTIVE_FRAG = /* glsl */ `
uniform float uTime, uNight, uVip, uFever, uPulse, uBeamAge;
varying float vPart;
varying vec4 vFx;
varying vec3 vLocal, vWorld, vN;
varying vec2 vUv;
${PALETTE_GLSL}
void main() {
  vec3 V = normalize( cameraPosition - vWorld );
  vec3 N = normalize( vN );
  float ndv = abs( dot( N, V ) );
  float fres = pow( 1.0 - ndv, 2.0 );
  float royal = max( uVip, smoothstep( 0.5, 1.0, uFever ) );
  vec3 col = vec3( 0.0 );
  float a = 0.0;
  if ( vPart < 11.5 ) {
    // 翡翠星钥晶体：命中绽放金光，missed 绯红黯灭
    float flash = ( vFx.y > 1.5 && vFx.y < 3.5 ) ? 1.0 : 0.0;
    vec3 base = mix( EMERALD, JADE, 0.4 );
    col = base * ( 0.45 + 0.55 * ndv ) + GOLD * fres * ( 0.7 + royal );
    col += WARMWHITE * pow( ndv, 6.0 ) * 0.4;
    col = mix( col, GOLD * 1.4, flash * uPulse );
    col += GOLD * vFx.z * 0.35;
    a = 0.55 + 0.35 * fres + 0.3 * flash * uPulse;
    if ( vFx.y > 3.5 ) { col = mix( col, CRIMSON, 0.5 ); a *= 0.35; }
  } else if ( vPart < 23.5 ) {
    // 共鸣收缩光环
    float rr = length( vUv * 2.0 - 1.0 );
    float band = smoothstep( 0.78, 0.86, rr ) * ( 1.0 - smoothstep( 0.94, 1.0, rr ) );
    float flash = ( vFx.y > 1.5 && vFx.y < 3.5 ) ? uPulse : 0.0;
    col = mix( GOLD, WARMWHITE, flash );
    a = band * ( 0.30 + 0.5 * vFx.z + 0.6 * flash ) * ( 0.8 + 0.5 * uNight );
  } else if ( vPart < 24.5 ) {
    // 全息翡翠金冠熊猫仙官：水平扫描微光 + 菲涅尔翠金轮廓
    float scan = 0.85 + 0.15 * sin( vWorld.y * 60.0 - uTime * 3.0 );
    float eye = min( length( vLocal - vec3( 0.085, 0.83, 0.16 ) ), length( vLocal - vec3( -0.085, 0.83, 0.16 ) ) );
    float nose = length( vLocal - vec3( 0.0, 0.75, 0.24 ) );
    float muzzle = length( vLocal - vec3( 0.0, 0.73, 0.14 ) );
    float ear = step( 0.92, vLocal.y ) * step( 0.10, abs( vLocal.x ) );
    float crown = step( 1.0, vLocal.y ) * step( length( vLocal.xz ), 0.20 );
    float staff = step( abs( vLocal.x - 0.35 ), 0.03 );
    vec3 c = EMERALD * 0.7;
    c = mix( c, WARMWHITE * 0.9, smoothstep( 0.12, 0.08, muzzle ) );
    c = mix( c, INDIGO * 1.6, smoothstep( 0.055, 0.035, eye ) );
    c = mix( c, INDIGO * 1.6, smoothstep( 0.025, 0.015, nose ) );
    c = mix( c, JADE * 0.35, ear * 0.7 );
    c = mix( c, GOLD, max( crown, staff ) );
    col = c * scan + mix( JADE, GOLD, royal ) * fres * 1.1 + GOLD * uPulse * 0.3;
    a = ( 0.30 + 0.45 * fres ) * vFx.x * scan;
  } else {
    // 玩家共鸣翡翠鎏金弧光能量束：0.38s 射达，流光尾迹渐隐
    float head = vFx.x, t = vFx.y;
    float trail = ( 1.0 - smoothstep( head - 0.30, head, t ) )
                * ( 1.0 - smoothstep( 0.38, 0.62, uBeamAge ) );
    float across = 1.0 - abs( vUv.y * 2.0 - 1.0 );
    col = mix( EMERALD, GOLD, t ) * 1.2;
    a = trail * pow( across, 1.5 ) * 0.9;
  }
  gl_FragColor = vec4( col, a );
  #include <colorspace_fragment>
}
`

// ── 几何构建 ─────────────────────────────────────────────────────────────

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

interface WonderBatch {
  pos: number[]
  nor: number[]
  uv: number[]
  kind: number[]
  param: number[]
  local: number[]
  sources: THREE.BufferGeometry[]
}

function bakeWonder(
  b: WonderBatch, geo: THREE.BufferGeometry, kind: number,
  param: readonly [number, number, number], matrix?: THREE.Matrix4,
  localCenter?: readonly [number, number, number],
): void {
  const g = geo.index ? geo.toNonIndexed() : geo
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const n = g.getAttribute('normal') as THREE.BufferAttribute | undefined
  const u = g.getAttribute('uv') as THREE.BufferAttribute | undefined
  const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null
  const v = new THREE.Vector3(), nv = new THREE.Vector3()
  for ( let i = 0; i < p.count; i++ ) {
    v.fromBufferAttribute( p, i )
    b.local.push( localCenter ? localCenter[0] : v.x, localCenter ? localCenter[1] : v.y, localCenter ? localCenter[2] : v.z )
    if ( matrix ) v.applyMatrix4( matrix )
    b.pos.push( v.x, v.y, v.z )
    if ( n ) nv.fromBufferAttribute( n, i ); else nv.set( 0, 1, 0 )
    if ( nm ) nv.applyMatrix3( nm ).normalize()
    b.nor.push( nv.x, nv.y, nv.z )
    b.uv.push( u ? u.getX( i ) : 0, u ? u.getY( i ) : 0 )
    b.kind.push( kind )
    b.param.push( param[0], param[1], param[2] )
  }
  if ( g !== geo ) g.dispose()
  b.sources.push( geo )
}

/** 顶棚圆盘 / 穹隆网格（XZ 平面、法线朝下）。rings = 中心扇形外的环带数。 */
function discGrid(radius: number, rings: number, segs: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = []
  const pt = (r: number, a: number): [number, number, number] =>
    [Math.cos( a ) * r, 0, Math.sin( a ) * r]
  const tri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    for ( const p of [a, b, c] ) {
      pos.push( p[0], p[1], p[2] )
      nor.push( 0, -1, 0 )
      uv.push( p[0] / radius * 0.5 + 0.5, p[2] / radius * 0.5 + 0.5 )
    }
  }
  const steps = rings + 1
  for ( let s = 0; s < segs; s++ ) {
    const a0 = ( s / segs ) * Math.PI * 2, a1 = ( ( s + 1 ) / segs ) * Math.PI * 2
    const r1 = radius / steps
    tri( [0, 0, 0], pt( r1, a1 ), pt( r1, a0 ) )
    for ( let r = 1; r < steps; r++ ) {
      const r0 = ( r / steps ) * radius, r1b = ( ( r + 1 ) / steps ) * radius
      tri( pt( r0, a0 ), pt( r0, a1 ), pt( r1b, a1 ) )
      tri( pt( r0, a0 ), pt( r1b, a1 ), pt( r1b, a0 ) )
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) )
  geo.setAttribute( 'normal', new THREE.Float32BufferAttribute( nor, 3 ) )
  geo.setAttribute( 'uv', new THREE.Float32BufferAttribute( uv, 2 ) )
  return geo
}

function buildWonder(mobile: boolean, lampAnchors: readonly (readonly [number, number, number])[]): { geo: THREE.BufferGeometry; tris: number } {
  const b: WonderBatch = { pos: [], nor: [], uv: [], kind: [], param: [], local: [], sources: [] }
  const T = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation( x, y, z )

  // kind 0 · 九重星穹琉璃水晶球（r = 0.56 m 严密包覆旧 0.46 m 马赛克紫球）
  bakeWonder( b, new THREE.SphereGeometry( 0.56, mobile ? 14 : 20, mobile ? 10 : 14 ), 0, [0, 0, 0], T( 0, 1.75, -0.90 ) )

  // kind 1 · 三生万花筒立体星镜幕墙（加宽加高 0.90×2.48 100% 严密盖死旧死白魔镜板）
  const mirror = new THREE.Shape()
  mirror.moveTo( -0.45, 0 )
  mirror.lineTo( 0.45, 0 )
  mirror.lineTo( 0.45, 2.02 )
  mirror.absarc( 0, 2.02, 0.45, 0, Math.PI, false )
  mirror.closePath()
  for ( let m = 0; m < 3; m++ ) {
    const geo = new THREE.ShapeGeometry( mirror, mobile ? 3 : 5 )
    bakeWonder( b, geo, 1, [m, 0, 0], T( ( m - 1 ) * 0.95, 0.78, -2.95 ) )
  }

  // kind 2 · 流动星河极光苍穹（紧贴顶棚 y=4.98，底面朝下）
  const disc = mobile ? new THREE.CircleGeometry( 2.75, 18 ) : discGrid( 2.75, 2, 24 )
  if ( mobile ) disc.rotateX( Math.PI / 2 )
  bakeWonder( b, disc, 2, [0, 0, 0], T( 0, 4.98, -0.55 ) )

  // kind 3 · 三重错角公转星象仪环（横桥 y=3.38 下方，不穿螺旋踏道）
  const ringSegs = mobile ? 10 : 18
  for ( let r = 0; r < 3; r++ ) {
    const geo = new THREE.TorusGeometry( 0.62 + r * 0.077, 0.02, 3, ringSegs )
    geo.rotateX( Math.PI / 2 )
    bakeWonder( b, geo, 3, [r, 0, 0] )
  }
  // 塔顶极光皇冠：双层星环 + 极光丝幕 + 冲天体积神光锥（钟楼尖顶之上，不挡招牌与钟面）
  for ( let r = 0; r < 2; r++ ) {
    const geo = new THREE.TorusGeometry( r === 0 ? 2.2 : 1.4, 0.035, 3, mobile ? 8 : 16 )
    geo.rotateX( Math.PI / 2 )
    bakeWonder( b, geo, 3, [3 + r, 0, 0] )
  }
  bakeWonder( b, new THREE.CylinderGeometry( 2.2, 2.35, 1.6, mobile ? 6 : 10, 1, true ), 3, [5, 0, 0], T( 0, 22.0, -0.90 ) )
  bakeWonder( b, new THREE.ConeGeometry( 0.9, 3.2, mobile ? 5 : 8, 1, true ), 3, [6, 0, 0], T( 0, 22.6, -0.90 ) )
  // 厅内水晶球顶部垂向柔和神光柱（y 2.3..4.95）
  bakeWonder( b, new THREE.CylinderGeometry( 0.38, 0.14, 2.65, mobile ? 5 : 8, 1, true ), 3, [7, 0, 0], T( 0, 3.625, -0.90 ) )
  // 平视黄金视野极光星瀑天幕（y 3.7..7.1, z=2.56，100% 落在 12m 平视主视口上半部，VIP 瞬间暴燃帝王熔金极光！）
  const banner = new THREE.PlaneGeometry( 7.8, 3.4, mobile ? 4 : 8, 2 )
  bakeWonder( b, banner, 3, [8, 0, 0], T( 0, 5.4, 2.56 ) )
  // 正门拱框连续鎏金星光拱带（r=1.22, y=2.9, z=2.55）+ 左右前塔低腰鎏金光环（y=3.1 与 5.15，平视 100% 清晰！）
  bakeWonder( b, new THREE.TorusGeometry( 1.22, 0.07, 3, mobile ? 6 : 10, Math.PI ), 3, [9, 0, 0], T( 0, 2.9, 2.55 ) )
  for ( const sx of [-1, 1] ) {
    const tRing = new THREE.TorusGeometry( 1.22, 0.065, 3, mobile ? 6 : 10, Math.PI )
    tRing.rotateX( Math.PI / 2 )
    bakeWonder( b, tRing, 3, [9, 0, 0], T( sx * 2.65, 3.15, 2.45 ) )
    const tRingHi = new THREE.TorusGeometry( 1.22, 0.065, 3, mobile ? 6 : 10, Math.PI )
    tRingHi.rotateX( Math.PI / 2 )
    bakeWonder( b, tRingHi, 3, [9, 0, 0], T( sx * 2.65, 5.15, 2.45 ) )
    // 双塔下层正面暖金洗墙光膜 + 门口双熊猫柔和面光补亮罩（彻底消灭夜间黑墙与熊猫黑脸！）
    bakeWonder( b, new THREE.PlaneGeometry( 2.2, 4.4 ), 3, [10, 0, 0], T( sx * 2.65, 2.8, 3.70 ) )
    bakeWonder( b, new THREE.PlaneGeometry( 1.45, 2.15 ), 3, [10, 0, 0], T( sx * 1.40, 1.50, 3.88 ) )
  }

  // kind 4 · 饱满暖琥珀灯珠（公告板四边形）与迎宾贴地双光晕环
  const lamps: Array<{ c: [number, number, number]; type: number }> = []
  const gateN = mobile ? 7 : 11
  for ( let i = 0; i < gateN; i++ ) {
    const a = ( i / ( gateN - 1 ) ) * Math.PI
    lamps.push( { c: [Math.cos( a ) * 1.24, 2.9 + Math.sin( a ) * 1.24, 2.58], type: 1 } )
  }
  const waistN = mobile ? 4 : 6
  for ( const sx of [-1, 1] ) {
    for ( const yRing of mobile ? [3.15, 5.15] : [1.8, 3.15, 5.15] ) {
      for ( let i = 0; i < waistN; i++ ) {
        const a = -Math.PI / 2 + ( i / ( waistN - 1 ) ) * Math.PI
        lamps.push( { c: [sx * 2.65 + Math.sin( a ) * 1.24, yRing, 2.45 + Math.cos( a ) * 1.24], type: 2 } )
      }
    }
  }
  const cornN = mobile ? 5 : 9
  for ( let i = 0; i < cornN; i++ ) {
    lamps.push( { c: [-2.4 + ( i / ( cornN - 1 ) ) * 4.8, 9.55, 2.48], type: 3 } )
  }
  lamps.push( { c: [-2.65, 3.55, 3.10], type: 5 } )
  for ( const a of lampAnchors.slice( 0, mobile ? 4 : 8 ) ) lamps.push( { c: [a[0], a[1], a[2]], type: 0 } )
  const quad = new THREE.PlaneGeometry( 1, 1 )
  lamps.forEach( ( lamp, i ) => {
    const g = quad.clone()
    bakeWonder( b, g, 4, [( i * 0.618 ) % 1, lamp.type, 0], undefined, lamp.c )
  } )
  b.sources.push( quad )
  for ( const sx of [-1, 1] ) {
    const halo = new THREE.RingGeometry( 0.42, 0.66, mobile ? 8 : 12, 1 )
    halo.rotateX( -Math.PI / 2 )
    bakeWonder( b, halo, 4, [sx > 0 ? 0.31 : 0.77, 4, 0], T( sx * 1.40, 0.05, 3.25 ) )
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute( 'position', new THREE.Float32BufferAttribute( b.pos, 3 ) )
  geo.setAttribute( 'normal', new THREE.Float32BufferAttribute( b.nor, 3 ) )
  geo.setAttribute( 'uv', new THREE.Float32BufferAttribute( b.uv, 2 ) )
  geo.setAttribute( 'aKind', new THREE.Float32BufferAttribute( b.kind, 1 ) )
  geo.setAttribute( 'aParam', new THREE.Float32BufferAttribute( b.param, 3 ) )
  geo.setAttribute( 'aLocalPos', new THREE.Float32BufferAttribute( b.local, 3 ) )
  for ( const s of b.sources ) s.dispose()
  return { geo, tris: b.pos.length / 9 }
}

function buildParticles(mobile: boolean): { geo: THREE.BufferGeometry; count: number } {
  const count = mobile ? 140 : 320
  const rand = seeded( 20261207 )
  const pos = new Float32Array( count * 3 )
  const seeds = new Float32Array( count * 4 )
  const cuts = mobile ? [56, 98, 119] : [128, 224, 272]
  for ( let i = 0; i < count; i++ ) {
    const type = i < cuts[0] ? 0 : i < cuts[1] ? 1 : i < cuts[2] ? 2 : 3
    seeds[i * 4] = rand()
    seeds[i * 4 + 1] = rand()
    seeds[i * 4 + 2] = rand()
    seeds[i * 4 + 3] = type
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute( 'position', new THREE.BufferAttribute( pos, 3 ) )
  geo.setAttribute( 'aSeed', new THREE.BufferAttribute( seeds, 4 ) )
  return { geo, count }
}

interface ActiveBatch {
  pos: number[]
  nor: number[]
  uv: number[]
  part: number[]
  sources: THREE.BufferGeometry[]
}

function bakeActive(b: ActiveBatch, geo: THREE.BufferGeometry, part: number, matrix?: THREE.Matrix4): void {
  const g = geo.index ? geo.toNonIndexed() : geo
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const n = g.getAttribute('normal') as THREE.BufferAttribute | undefined
  const u = g.getAttribute('uv') as THREE.BufferAttribute | undefined
  const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null
  const v = new THREE.Vector3(), nv = new THREE.Vector3()
  for ( let i = 0; i < p.count; i++ ) {
    v.fromBufferAttribute( p, i )
    if ( matrix ) v.applyMatrix4( matrix )
    b.pos.push( v.x, v.y, v.z )
    if ( n ) nv.fromBufferAttribute( n, i ); else nv.set( 0, 1, 0 )
    if ( nm ) nv.applyMatrix3( nm ).normalize()
    b.nor.push( nv.x, nv.y, nv.z )
    b.uv.push( u ? u.getX( i ) : 0, u ? u.getY( i ) : 0 )
    b.part.push( part )
  }
  if ( g !== geo ) g.dispose()
  b.sources.push( geo )
}

function buildActive(mobile: boolean): { geo: THREE.BufferGeometry; tris: number } {
  const b: ActiveBatch = { pos: [], nor: [], uv: [], part: [], sources: [] }
  const T = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation( x, y, z )

  // 12 枚翡翠星钥晶体：六棱长晶柱双尖拼合 + 共鸣收缩光环
  const open = mobile
  const coneA = new THREE.CylinderGeometry( 0, 0.06, 0.17, 6, 1, open )
  const coneB = coneA.clone().rotateZ( Math.PI )
  const ring = new THREE.RingGeometry( 0.8, 1.0, mobile ? 5 : 8, 1 )
  ring.rotateX( -Math.PI / 2 )
  for ( let i = 0; i < 12; i++ ) {
    bakeActive( b, coneA.clone(), i, T( 0, 0.085, 0 ) )
    bakeActive( b, coneB.clone(), i, T( 0, -0.085, 0 ) )
    bakeActive( b, ring.clone(), 12 + i )
  }
  b.sources.push( coneA, coneB, ring )

  // 全息翡翠金冠熊猫仙官（局部原点起，高约 1.1 m，Shader 升至中镜前 (0,2.15,-2.35)）
  const bs = mobile ? 6 : 9, bh = mobile ? 4 : 6
  const es = mobile ? 4 : 5, eh = mobile ? 2 : 3
  const body = new THREE.SphereGeometry( 0.29, bs, bh )
  body.scale( 1, 0.85, 0.9 )
  bakeActive( b, body, 24, T( 0, 0.34, 0 ) )
  bakeActive( b, new THREE.SphereGeometry( 0.22, bs, bh ), 24, T( 0, 0.80, 0 ) )
  for ( const sx of [-1, 1] ) bakeActive( b, new THREE.SphereGeometry( 0.07, es, eh ), 24, T( sx * 0.17, 0.98, 0 ) )
  const muzzle = new THREE.SphereGeometry( 0.09, es, eh )
  muzzle.scale( 1, 0.8, 0.7 )
  bakeActive( b, muzzle, 24, T( 0, 0.73, 0.18 ) )
  const armSeg = mobile ? 4 : 5
  for ( const sx of [-1, 1] ) {
    const arm = new THREE.CylinderGeometry( 0.045, 0.045, 0.34, armSeg, 1, true )
    arm.rotateZ( sx * 0.5 )
    bakeActive( b, arm, 24, T( sx * 0.28, 0.46, 0.06 ) )
  }
  const crown = new THREE.TorusGeometry( 0.12, 0.02, 3, mobile ? 6 : 8 )
  crown.rotateX( Math.PI / 2 )
  bakeActive( b, crown, 24, T( 0, 1.06, 0 ) )
  bakeActive( b, new THREE.CylinderGeometry( 0.015, 0.015, 1.05, mobile ? 3 : 5, 1, true ), 24, T( 0.35, 0.55, 0.09 ) )

  // 玩家共鸣弧光能量束：弧线段带（uv.x = 弧长 t，uv.y = 侧边）
  const segs = mobile ? 8 : 12
  for ( let i = 0; i < segs; i++ ) {
    const t0 = i / segs, t1 = ( i + 1 ) / segs
    for ( const [t, s] of [[t0, 0], [t1, 0], [t1, 1], [t0, 0], [t1, 1], [t0, 1]] as const ) {
      b.pos.push( 0, 0, 0 )
      b.nor.push( 0, 1, 0 )
      b.uv.push( t, s )
      b.part.push( 25 )
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute( 'position', new THREE.Float32BufferAttribute( b.pos, 3 ) )
  geo.setAttribute( 'normal', new THREE.Float32BufferAttribute( b.nor, 3 ) )
  geo.setAttribute( 'uv', new THREE.Float32BufferAttribute( b.uv, 2 ) )
  geo.setAttribute( 'aPartId', new THREE.Float32BufferAttribute( b.part, 1 ) )
  for ( const s of b.sources ) s.dispose()
  return { geo, tris: b.pos.length / 9 }
}

// ── 工厂 ─────────────────────────────────────────────────────────────────

const STAR_STATE_CODE = { pending: 0, active: 1, perfect: 2, good: 3, missed: 4 } as const

export function createPandaShaders(opts: {
  site: { x: number; z: number }
  baseY: number
  ry: number
  ky: number
  mobile: boolean
  lampAnchors: readonly (readonly [number, number, number])[]
}): PandaShadersHandle {
  const { mobile } = opts
  const wonder = buildWonder( mobile, opts.lampAnchors )
  const particles = buildParticles( mobile )
  const active = buildActive( mobile )

  const shared = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uVip: { value: 0 },
    uFever: { value: 0 },
    uPulse: { value: 0 },
    uCombo: { value: 0 },
    uAimX: { value: 0 },
    uMirrorPulse: { value: new THREE.Vector3() },
    uMldClearP: CAM_CLEAR.uMldClearP,
    uMldClearF: CAM_CLEAR.uMldClearF,
  }
  const burstU = {
    uBurstPos: { value: new THREE.Vector3( 0, 1.75, -0.90 ) },
    uBurstAge: { value: 9 },
    uBurstColor: { value: new THREE.Color( 0xffbf4d ) },
  }
  const starsU = Array.from( { length: 12 }, () => new THREE.Vector4() )
  const starFxU = Array.from( { length: 12 }, () => new THREE.Vector4() )
  const activeU = {
    uStars: { value: starsU },
    uStarFx: { value: starFxU },
    uRise: { value: 0 },
    uBeamOn: { value: 0 },
    uBeamAge: { value: 0 },
    uBeamFrom: { value: new THREE.Vector3() },
    uBeamTo: { value: new THREE.Vector3() },
  }

  const wonderMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { ...shared },
    vertexShader: WONDER_VERT,
    fragmentShader: WONDER_FRAG,
  })
  const particleMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { ...shared, ...burstU },
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
  })
  const activeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { ...shared, ...activeU },
    vertexShader: ACTIVE_VERT,
    fragmentShader: ACTIVE_FRAG,
  })

  const wonderMesh = new THREE.Mesh( wonder.geo, wonderMat )
  wonderMesh.name = 'panda-wonder'
  wonderMesh.renderOrder = 10
  wonderMesh.frustumCulled = false
  const particlePoints = new THREE.Points( particles.geo, particleMat )
  particlePoints.name = 'panda-particles'
  particlePoints.renderOrder = 11
  particlePoints.frustumCulled = false
  const activeMesh = new THREE.Mesh( active.geo, activeMat )
  activeMesh.name = 'panda-active'
  activeMesh.renderOrder = 12
  activeMesh.frustumCulled = false
  activeMesh.visible = false

  const group = new THREE.Group()
  group.name = 'panda-shaders'
  group.position.set( opts.site.x, opts.baseY, opts.site.z )
  group.rotation.y = opts.ry
  group.scale.set( 1, opts.ky, 1 )
  group.add( wonderMesh, particlePoints, activeMesh )

  return {
    group,
    wonderMesh,
    particlePoints,
    activeMesh,
    triangles: { wonder: wonder.tris, active: active.tris },
    particleCount: particles.count,
    burst( localPos, hexColor ) {
      burstU.uBurstPos.value.set( localPos[0], localPos[1], localPos[2] )
      burstU.uBurstColor.value.setHex( hexColor )
      burstU.uBurstAge.value = 0
    },
    update( state, dt ) {
      shared.uTime.value = state.time
      shared.uNight.value = clamp01( state.night )
      shared.uVip.value = clamp01( state.vip )
      shared.uFever.value = clamp01( state.fever )
      shared.uCombo.value = state.combo
      shared.uAimX.value = Math.max( -1, Math.min( 1, state.aimX ) )
      shared.uMirrorPulse.value.set( state.mirrorPulse[0], state.mirrorPulse[1], state.mirrorPulse[2] )
      const beam = state.beam
      const beamPulse = beam?.active ? clamp01( 1 - beam.age / 0.5 ) : 0
      shared.uPulse.value = Math.max( state.mirrorPulse[0], state.mirrorPulse[1], state.mirrorPulse[2], beamPulse )
      burstU.uBurstAge.value = Math.min( 9, burstU.uBurstAge.value + dt )
      for ( let i = 0; i < 12; i++ ) {
        const s = state.stars[i]
        if ( s ) {
          starsU[i].set( s.pos[0], s.pos[1], s.pos[2], clamp01( s.ringScale ) )
          starFxU[i].set( s.active && s.state !== 'pending' ? 1 : 0, STAR_STATE_CODE[s.state], s.focused ? 1 : 0, 0 )
        } else {
          starsU[i].set( 0, 0, 0, 0 )
          starFxU[i].set( 0, 0, 0, 0 )
        }
      }
      activeU.uRise.value = clamp01( Math.max( state.fever, state.vip ) * 1.2 + ( state.riding ? 0.3 : 0 ) )
      activeU.uBeamOn.value = beam?.active ? 1 : 0
      if ( beam ) {
        activeU.uBeamAge.value = beam.age
        activeU.uBeamFrom.value.set( beam.from[0], beam.from[1], beam.from[2] )
        activeU.uBeamTo.value.set( beam.to[0], beam.to[1], beam.to[2] )
      }
      activeMesh.visible = state.riding || state.fever > 0.02 || beam?.active === true || burstU.uBurstAge.value < 2.2
    },
    dispose() {
      wonder.geo.dispose()
      particles.geo.dispose()
      active.geo.dispose()
      wonderMat.dispose()
      particleMat.dispose()
      activeMat.dispose()
      group.clear()
    },
  }
}