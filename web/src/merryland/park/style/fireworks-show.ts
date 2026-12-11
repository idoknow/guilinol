/**
 * 灵湖烟花大秀（替换 festival-mood 原 7 朵循环烟花）：
 *
 * 1) 排程按北京时间确定性生成（0.2 s 一个时间槽，槽号哈希出发射与否 / 壳型 / 发射台 / 颜色 / 大小）：
 *    同一时刻所有玩家看到同一场烟花；中途进园按当前时刻补齐空中正在飞的那几发。
 *    - 平时（20:00–22:00）约 1.6 发/秒 + 每 18 s 三连齐射，热烈；
 *    - 20:30 / 21:00 / 21:30 起各 5 分钟高潮：约 5.2 发/秒 + 每 7 s 五连齐射 + 湖面扇形喷花低空层，壳更大更高；
 *    - 10 s 夜场预览 / 灵湖烟花位终曲按高潮档放。
 *    调时暂停（?mldBjTime / 时间弹层暂停）时排程时钟按本机帧时间继续走，烟花不停。
 * 2) GPU 粒子：一个 Points、一次 draw（+ 灵湖倒影 pass）。每个池位 4 个 vec4 uniform 描述一发烟花，
 *    粒子位置全在顶点着色器里按时间解析求出，逐帧零顶点上传；壳型：牡丹 / 变色菊 / 金垂柳 / 环 / 爱心 / 棕榈 / 闪烁 / 双层 / 水面扇。
 * 3) 闪光：CPU 按同一排程汇总每发烟花的爆闪包络 → 线性 RGB + 方向，由 festival-mood 叠进环境光、雾、天穹、水面，整屏随烟花颜色闪。
 */
import * as THREE from 'three'
import {REFLECT_LAYER, REFLECT_LEAN_LAYER} from '../build.ts'
import {WATER_Y} from '../terrain.ts'
import {SLOT_S, climaxAt, shellsForSlot, type ShellSpec} from './fireworks-schedule.ts'

// ── GPU 粒子 ─────────────────────────────────────────────────────────────

export interface FireworksFlash {
  /** 线性 RGB（已软限幅）。 */
  readonly rgb: THREE.Color
  /** 相机 → 烟花加权方向（世界）。 */
  readonly dir: THREE.Vector3
  /** 总闪光量（未限幅）。 */
  amount: number
}

export interface FireworksShow {
  readonly points: THREE.Points
  readonly mat: THREE.ShaderMaterial
  readonly flash: FireworksFlash
  /** t = 本机帧时间（秒）；msOfDay = 北京时间当日毫秒；strength = 时段权重；boost = 预览 / 终曲（按高潮放）。 */
  update(t: number, msOfDay: number, strength: number, boost: number, cam: THREE.Vector3 | null): FireworksFlash
  setViewport(scale: number, heightPx: number): void
}

function vertexShader(slots: number, strands: number, tails: number, rise: number): string {
  return /* glsl */ `
    uniform vec4 uShell[${slots * 4}];
    uniform float uTime;
    uniform float uScale;
    uniform float uMaxPx;
    uniform float uFlashPx;
    uniform float uGain;
    attribute float aRole;
    varying vec3 vColor;
    varying float vKind;
    varying float vA;
    vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
    vec3 rotX(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
    float h1(float n) { return fract(sin(n) * 43758.5453); }
    void main() {
      int slot = int(position.x + 0.5);
      float i = position.y;
      float td = position.z;
      vec4 s0 = uShell[slot * 4];
      vec4 s1 = uShell[slot * 4 + 1];
      vec4 s2 = uShell[slot * 4 + 2];
      vec4 s3 = uShell[slot * 4 + 3];
      float age = uTime - s0.w;
      float tau = age - s1.y;
      int type = int(s1.w + 0.5);
      float R = s1.x;
      float life = s1.z;
      float seed = s2.w;
      vec3 P = s0.xyz;
      vec3 col = s2.rgb;
      float a = 0.0;
      float sz = 0.0;
      vKind = 0.0;
      if (aRole > 1.5) {
        // 爆点大闪光：瞬间白热 → 烟花色柔光
        if (tau >= 0.0 && tau < 0.9) {
          a = type == 8 ? 0.0 : exp(-tau / 0.07) * 0.62 + exp(-tau / 0.3) * 0.1;
          sz = R * 1.5 * s3.w;
          col = mix(s2.rgb, vec3(1.0, 0.96, 0.9), 0.45 * exp(-tau / 0.15));
          vKind = 1.0;
        }
      } else if (aRole > 0.5) {
        // 升空拖尾（金色火星，略带摆动）
        float ta = age - td * 0.05;
        if (s1.y > 0.01 && ta > 0.0 && tau < 0.0) {
          float u = clamp(ta / s1.y, 0.0, 1.0);
          float e = 1.0 - (1.0 - u) * (1.0 - u);
          vec3 pad = vec3(s0.x + (h1(seed * 7.1) - 0.5) * 6.0, ${(WATER_Y + 0.6).toFixed(2)}, s0.z);
          P = mix(pad, s0.xyz, e) + vec3(sin(u * 23.0 + seed * 9.0) * 0.25, 0.0, 0.0);
          a = (1.0 - td / ${rise}.0) * 0.95;
          sz = mix(1.8, 0.6, td / ${rise}.0);
          col = vec3(1.0, 0.78, 0.42);
        }
      } else {
        float tailDt = type == 2 ? 0.11 : (type == 1 || type == 5 ? 0.075 : 0.05);
        float tt = tau - td * tailDt;
        if (tau >= 0.0 && tt > 0.0 && tt < life) {
          float n = ${strands}.0;
          float lf = tt / life;
          vec3 dir;
          float layer = 0.9 + 0.1 * h1(i * 1.37 + seed * 11.0);
          float grav = 2.2;
          float k = 2.3;
          float szMul = 1.0;
          bool show = true;
          if (type == 8) {
            // 湖面扇形喷花：竖直扇面朝观景位，抛物线落回湖面
            float ph = mix(-1.05, 1.05, (i + 0.5) / n);
            dir = rotY(vec3(sin(ph), cos(ph), 0.0), (seed - 0.5) * 0.6);
            float v = sqrt(18.0 * R) * (0.85 + 0.15 * h1(i + seed));
            show = mod(i, 2.0) < 0.5; // 稀一半：一根根金线，不糊成白色半球
            szMul = 0.8;
            P = s0.xyz + dir * v * tt - vec3(0.0, 4.5 * tt * tt, 0.0);
          } else {
            if (type == 3) {
              float th = 6.2831853 * (i + 0.5) / n;
              dir = rotY(rotX(vec3(cos(th), 0.0, sin(th)), 0.5 + seed * 0.9), seed * 6.2831853);
              layer = 1.0;
            } else if (type == 4) {
              float th = 6.2831853 * (i + 0.5) / n;
              float sx = sin(th);
              dir = rotY(vec3(sx * sx * sx, (13.0 * cos(th) - 5.0 * cos(2.0 * th) - 2.0 * cos(3.0 * th) - cos(4.0 * th)) / 16.0, 0.0), (seed - 0.5) * 0.5);
              layer = 1.0;
              grav = 0.6;
            } else {
              float y = 1.0 - 2.0 * (i + 0.5) / n;
              float r = sqrt(max(0.0, 1.0 - y * y));
              float th = 2.39996323 * i + seed * 6.2831853;
              dir = vec3(cos(th) * r, y, sin(th) * r);
            }
            if (type == 2) { k = 1.5; grav = 4.8; }
            if (type == 5) { show = mod(i, 8.0) < 0.5; k = 1.8; grav = 4.0; szMul = 1.8; }
            if (type == 7 && mod(i, 3.0) < 0.5) { layer *= 0.55; col = s3.rgb; }
            float ex = (1.0 - exp(-k * tt)) * R * layer;
            P = s0.xyz + dir * ex - vec3(0.0, 0.5 * grav * tt * tt, 0.0);
          }
          P.y = max(P.y, ${(WATER_Y + 0.8).toFixed(2)});
          if (show) {
            float head = td < 0.5 ? 1.0 : 0.8 * pow(1.0 - td / ${tails}.0, 1.3);
            a = pow(1.0 - lf, 1.3) * head;
            if (type == 1) col = mix(s2.rgb, s3.rgb, smoothstep(0.35, 0.62, lf));
            if (type == 2 || type == 5) col = mix(s2.rgb, s3.rgb * 0.8, lf);
            col = mix(col, vec3(1.0, 0.97, 0.9), exp(-tt * 5.0) * 0.6);
            if (type == 6 && lf > 0.35) a *= step(0.5, h1(i * 3.7 + floor(uTime * 14.0 + h1(i) * 7.0))) * 1.7;
            else if (lf > 0.6) a *= 0.75 + 0.25 * sin(uTime * 25.0 + i * 2.3);
            sz = (td < 0.5 ? 2.5 : 1.7 * (1.0 - td / ${tails + 1}.0)) * (1.0 - 0.35 * lf) * szMul * s3.w * sqrt(R / 20.0);
          }
        }
      }
      vColor = col;
      vA = a * uGain;
      if (vA < 0.003) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        return;
      }
      vec4 mv = modelViewMatrix * vec4(P, 1.0);
      float z = max(-mv.z, 1.2);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = clamp(sz * uScale / z, 0.0, vKind > 0.5 ? uFlashPx : uMaxPx);
    }
  `
}

const FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vKind;
  varying float vA;
  void main() {
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;
    vec3 col = vColor;
    float a;
    if (vKind > 0.5) {
      a = exp(-r2 * 4.0) * vA * 0.9;
    } else {
      float core = exp(-r2 * 7.0);
      float halo = pow(max(0.0, 1.0 - sqrt(r2)), 2.6);
      a = clamp((halo * 0.5 + core * 0.85) * vA, 0.0, 1.6);
      col = mix(col, vec3(1.0, 0.97, 0.9), core * 0.35);
    }
    gl_FragColor = vec4(col * a, a);
  }
`

/** 拖尾最后一颗熄灭的余量（秒）：tailDt ≤ 0.11 × 6。 */
const TAIL_PAD = 0.7
const TYPE_FLASH = [1, 1, 1.25, 0.9, 0.8, 1.1, 1, 1.1, 0] as const
/** 闪光饱和上限（线性）：多发叠加也不把夜空冲成白天。 */
const FLASH_CAP = 0.5

export function createFireworksShow(group: THREE.Group, mobile: boolean): FireworksShow {
  // 池位 × 4 个 vec4 uniform：手机 96 + 内置 ≈ 13 < WebGL 下限 128；桌面 128 + 13
  const SLOTS = mobile ? 24 : 32
  const STRANDS = mobile ? 48 : 100
  const TAILS = mobile ? 4 : 6
  const RISE = mobile ? 6 : 8
  const per = STRANDS * TAILS + RISE + 1
  const total = SLOTS * per
  const pos = new Float32Array(total * 3)
  const role = new Float32Array(total)
  let v = 0
  for (let s = 0; s < SLOTS; s++) {
    for (let i = 0; i < STRANDS; i++) {
      for (let td = 0; td < TAILS; td++, v++) {
        pos[v * 3] = s
        pos[v * 3 + 1] = i
        pos[v * 3 + 2] = td
        role[v] = 0
      }
    }
    for (let k = 0; k < RISE; k++, v++) {
      pos[v * 3] = s
      pos[v * 3 + 1] = 0
      pos[v * 3 + 2] = k
      role[v] = 1
    }
    pos[v * 3] = s
    role[v] = 2
    v++
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aRole', new THREE.BufferAttribute(role, 1))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(105, 40, 50), 400)

  const shellU = Array.from({length: SLOTS * 4}, () => new THREE.Vector4(0, -1e4, 0, -1e5))
  const mat = new THREE.ShaderMaterial({
    name: 'mld-fireworks-show',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uShell: {value: shellU},
      uTime: {value: 0},
      uScale: {value: 420},
      uMaxPx: {value: 24},
      uFlashPx: {value: 300},
      uGain: {value: 1},
    },
    vertexShader: vertexShader(SLOTS, STRANDS, TAILS, RISE),
    fragmentShader: FRAG,
  })
  const points = new THREE.Points(geo, mat)
  points.name = 'mld-fireworks-show'
  points.frustumCulled = false
  points.renderOrder = 8
  points.layers.enable(REFLECT_LAYER)
  points.layers.enable(REFLECT_LEAN_LAYER)
  points.visible = false
  group.add(points)

  // CPU 镜像（闪光汇总 / 池位回收）
  const tLaunch = new Float64Array(SLOTS).fill(-1e9)
  const endAt = new Float64Array(SLOTS).fill(-1e9)
  const meta: {
    rise: number
    life: number
    type: number
    radius: number
    gain: number
    x: number
    y: number
    z: number
    c: THREE.Color
  }[] = Array.from({length: SLOTS}, () => ({
    rise: 0,
    life: 0,
    type: 0,
    radius: 0,
    gain: 0,
    x: 0,
    y: 0,
    z: 0,
    c: new THREE.Color(),
  }))
  const tmpC = new THREE.Color()
  const tmpC2 = new THREE.Color()
  const toDir = new THREE.Vector3()
  const specs: ShellSpec[] = []
  const flash: FireworksFlash = {rgb: new THREE.Color(0, 0, 0), dir: new THREE.Vector3(0, 1, 0), amount: 0}

  let lastT = -1
  let schedS = -1
  let lastClockS = -1
  let lastSlot = -1
  let wasOn = false
  let alive = 0

  const launch = (sp: ShellSpec, tLocal: number) => {
    let pick = 0
    for (let s = 1; s < SLOTS; s++) if (endAt[s] < endAt[pick]) pick = s
    const end = tLocal + sp.rise + sp.life + TAIL_PAD
    tLaunch[pick] = tLocal
    endAt[pick] = end
    const m = meta[pick]
    m.rise = sp.rise
    m.life = sp.life
    m.type = sp.type
    m.radius = sp.radius
    m.gain = sp.gain
    m.x = sp.x
    m.y = sp.y
    m.z = sp.z
    tmpC.setHex(sp.c1)
    // 闪光色 = 主色再提饱和（整屏染色看得出是红 / 绿 / 蓝，而不是一片奶白）
    const l = tmpC.r * 0.2126 + tmpC.g * 0.7152 + tmpC.b * 0.0722
    m.c.setRGB(
      Math.max(0, l + (tmpC.r - l) * 1.3),
      Math.max(0, l + (tmpC.g - l) * 1.3),
      Math.max(0, l + (tmpC.b - l) * 1.3),
    )
    tmpC2.setHex(sp.c2)
    shellU[pick * 4].set(sp.x, sp.y, sp.z, tLocal)
    shellU[pick * 4 + 1].set(sp.radius, sp.rise, sp.life, sp.type)
    shellU[pick * 4 + 2].set(tmpC.r, tmpC.g, tmpC.b, sp.seed)
    shellU[pick * 4 + 3].set(tmpC2.r, tmpC2.g, tmpC2.b, sp.gain)
  }

  const clearPool = () => {
    for (let s = 0; s < SLOTS; s++) {
      tLaunch[s] = -1e9
      endAt[s] = -1e9
      shellU[s * 4].w = -1e5
    }
  }

  const update = (
    t: number,
    msOfDay: number,
    strength: number,
    boost: number,
    cam: THREE.Vector3 | null,
  ): FireworksFlash => {
    if (t === lastT) return flash
    const dt = lastT >= 0 ? Math.min(0.25, Math.max(0, t - lastT)) : 0
    lastT = t
    const clockS = msOfDay / 1000
    // 调时暂停（时钟冻结）时排程按帧时间继续走、高潮强度按冻结时刻；正常走时与北京时间逐槽对齐
    const paused = schedS >= 0 && clockS === lastClockS
    let resync = schedS < 0
    if (paused) schedS += dt
    else if (!resync && Math.abs(clockS - schedS) > 3) resync = true
    else schedS = clockS
    lastClockS = clockS
    if (resync) {
      schedS = clockS
      clearPool()
      lastSlot = Math.floor((schedS - 6) / SLOT_S)
    }
    const on = strength > 0.01 || boost > 0.01
    const nowSlot = Math.floor(schedS / SLOT_S)
    // 刚开演 / 中途进园：补齐过去 6 s 按排程已升空的烟花（与其他玩家同一片天）
    if (on && !wasOn) lastSlot = Math.min(lastSlot, nowSlot - 30)
    wasOn = on
    if (on) {
      const from = Math.max(lastSlot + 1, nowSlot - 40)
      for (let slot = from; slot <= nowSlot; slot++) {
        const c = boost > 0.01 ? 1 : climaxAt((paused ? clockS : slot * SLOT_S) / 60)
        shellsForSlot(slot, c, specs)
        for (const sp of specs) {
          const tl = t - (schedS - sp.ts)
          if (tl + sp.rise + sp.life + TAIL_PAD < t) continue
          launch(sp, tl)
        }
      }
    }
    lastSlot = nowSlot

    // 闪光汇总
    const gain = Math.min(1.2, Math.max(strength, boost > 0.01 ? 1 : 0))
    let r = 0,
      g = 0,
      b = 0,
      sum = 0
    toDir.set(0, 0, 0)
    alive = 0
    for (let s = 0; s < SLOTS; s++) {
      if (endAt[s] < t) continue
      alive++
      const m = meta[s]
      const tau = t - tLaunch[s] - m.rise
      if (tau < 0 || tau > m.life) continue
      let w =
        (Math.exp(-tau / 0.11) + 0.04 * Math.exp(-tau / 0.7)) * TYPE_FLASH[m.type] * (m.radius / 20) ** 1.2 * m.gain
      if (cam) {
        const dx = m.x - cam.x,
          dy = m.y - cam.y,
          dz = m.z - cam.z
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1
        w *= Math.min(1.2, Math.max(0.25, 170 / d))
        toDir.x += (dx / d) * w
        toDir.y += (dy / d) * w
        toDir.z += (dz / d) * w
      }
      w *= gain
      r += m.c.r * w
      g += m.c.g * w
      b += m.c.b * w
      sum += w
    }
    const mx = Math.max(r, g, b)
    const lim = mx > 1e-6 ? (FLASH_CAP * (1 - Math.exp(-mx / FLASH_CAP))) / mx : 0
    flash.rgb.setRGB(r * lim, g * lim, b * lim)
    flash.amount = sum
    if (toDir.lengthSq() > 1e-8) flash.dir.copy(toDir).normalize()
    else flash.dir.set(0, 0.6, -0.8)

    points.visible = alive > 0 && gain > 0.01
    mat.uniforms.uTime.value = t
    mat.uniforms.uGain.value = gain
    return flash
  }

  return {
    points,
    mat,
    flash,
    update,
    setViewport(scale, heightPx) {
      mat.uniforms.uScale.value = scale
      mat.uniforms.uMaxPx.value = Math.min(40, Math.max(12, heightPx * 0.035))
      mat.uniforms.uFlashPx.value = Math.max(120, heightPx * (mobile ? 0.36 : 0.45))
    },
  }
}
