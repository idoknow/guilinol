/**
 * 棋盘外的天地：天穹（日、月、星）、云海、云团、四圈水墨峰林。
 * 开场入盘时 inside 从 0 到 1：桌游馆的暗屋退掉，云海从下面涌上来，峰林从云里升起。
 * 全部 fog:false，自己按距离往天色里融；4 个 draw call。
 */
import * as THREE from 'three'
import {S} from './layout'
import type {Sky} from './light'
import {mistPuff} from './textures'
import {type Bin, lerp, rng} from './util'

/** 云海顶面：棋盘地层剖面下半截没进云里 */
export const CLOUD_Y = -3.2

export interface SkyWorld {
  group: THREE.Group
  update(dt: number, sky: Sky, camera: THREE.Camera, inside: number, mist: number, rain: number): void
}

const NOISE = /* glsl */ `
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3. - 2. * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float a = .5, s = 0.;
    for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; }
    return s;
  }
`

export function buildSkyWorld(bin: Bin, lite: boolean): SkyWorld {
  const group = new THREE.Group()
  group.name = 'skyworld'
  const r = rng(1210)

  const u = {
    uZen: {value: new THREE.Color()},
    uHor: {value: new THREE.Color()},
    uSun: {value: new THREE.Vector3(0, 1, 0)},
    uSunCol: {value: new THREE.Color()},
    uRoom: {value: new THREE.Color()},
    uNight: {value: 0},
    uInside: {value: 0},
    uMist: {value: 0},
    uRain: {value: 0},
    uTime: {value: 0},
  }

  // ── 天穹：跟着镜头走，画在最远处 ──
  const dome = new THREE.Mesh(
    bin.add(new THREE.SphereGeometry(1, 48, 24)),
    bin.add(
      new THREE.ShaderMaterial({
        uniforms: u,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.);
            gl_Position = p.xyww;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uZen, uHor, uSun, uSunCol, uRoom;
          uniform float uNight, uInside, uMist, uRain, uTime;
          varying vec3 vDir;
          float h31(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          void main() {
            vec3 d = normalize(vDir);
            float h = d.y;
            vec3 c = mix(uHor, uZen, pow(clamp((h + .03) / .75, 0., 1.), .6));
            float s = max(dot(d, uSun), 0.);
            float clear = 1. - max(uMist * .7, uRain * .85);
            // 太阳：一圈暖晕 + 圆盘；夜里同一处是月亮，冷白、晕小
            c += uSunCol * (pow(s, 5.) * .22 + pow(s, 60.) * .5) * mix(1., .35, uNight) * clear;
            float disc = smoothstep(.99935, .9997, s);
            vec3 discCol = mix(uSunCol * 7., vec3(1.6, 1.62, 1.7), uNight);
            c = mix(c, discCol, disc * clear);
            // 星：每格一颗，偏到格里随机位置，夜里才有
            vec3 q = d * 220.;
            vec3 cell = floor(q);
            float st = h31(cell);
            vec3 at = cell + .25 + .5 * vec3(h31(cell + 3.1), h31(cell + 7.7), h31(cell + 1.3));
            float dot0 = smoothstep(.22, 0., length(q - at));
            float tw = .55 + .45 * sin(uTime * (1.5 + st * 3.) + st * 50.);
            c += vec3(.92, .94, 1.) * step(.985, st) * dot0 * tw * uNight * smoothstep(.04, .3, h) * clear * 2.2;
            c = mix(uRoom, c, uInside);
            gl_FragColor = vec4(c, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    ),
  )
  dome.scale.setScalar(1500)
  dome.frustumCulled = false
  dome.renderOrder = -10
  group.add(dome)

  // ── 云海：大圆盘，fbm 滚动，向天边融进天色 ──
  const seaU = {...u, uLift: {value: 0}}
  const sea = new THREE.Mesh(
    bin.add(new THREE.CircleGeometry(1600, 96)),
    bin.add(
      new THREE.ShaderMaterial({
        uniforms: seaU,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vW;
          void main() {
            vec4 w = modelMatrix * vec4(position, 1.);
            vW = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uZen, uHor, uSun, uSunCol;
          uniform float uNight, uInside, uMist, uRain, uTime;
          varying vec3 vW;
          ${NOISE}
          void main() {
            vec2 p = vW.xz * .014;
            float t = uTime * .018;
            float n = fbm(p + vec2(t, t * .6));
            float m = fbm(p * 2.3 - vec2(t * 1.7, -t) + n * 1.4);
            float b = smoothstep(.28, .86, n * .6 + m * .55);
            vec3 lit = uSunCol * .55 * (1. - uNight * .6) + uHor * .75;
            vec3 shade = uHor * .62 + uZen * .18;
            vec3 c = mix(shade, lit, b);
            // 逆光那一侧的云边亮
            vec3 v = normalize(vW - cameraPosition);
            c += uSunCol * pow(max(dot(v, uSun), 0.), 8.) * .35 * b * (1. - uRain);
            c = mix(c, uHor * .8, uRain * .5);
            float dist = length(vW.xz - cameraPosition.xz);
            c = mix(c, uHor, smoothstep(220., 1300., dist) * .9);
            float a = uInside * mix(.86, 1., b) * smoothstep(1600., 1200., length(vW.xz));
            gl_FragColor = vec4(c, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    ),
  )
  sea.rotation.x = -Math.PI / 2
  sea.position.y = CLOUD_Y
  sea.renderOrder = 2
  sea.frustumCulled = false
  group.add(sea)

  // ── 四圈峰林：桂林的圆头孤峰，近浓远淡，脚下没进云海 ──
  const RINGS = (lite ? [230, 420, 720] : [220, 340, 500, 720]).map(R => R * (0.6 + S * 0.4))
  {
    const pos: number[] = [],
      ring: number[] = [],
      vy: number[] = [],
      idx: number[] = []
    RINGS.forEach((R, k) => {
      const cols = Math.round(R * 1.6)
      const peaks: {a: number; w: number; h: number}[] = []
      const n = Math.round(R * 0.42)
      for (let i = 0; i < n; i++) {
        const h = R * (0.035 + r() * r() * 0.11) * (k === 0 ? 1.15 : 1)
        // 宽高比 0.7–1.4：瘦高的笔架峰和矮胖的馒头峰都有
        const w = (h * (0.55 + r() * 0.7)) / R
        peaks.push({a: r() * Math.PI * 2, w, h})
      }
      const base = R * 0.012
      const bottom = CLOUD_Y - 6
      const start = pos.length / 3
      for (let j = 0; j <= cols; j++) {
        const a = (j / cols) * Math.PI * 2
        let top = base * (0.6 + Math.sin(a * 7 + k) * 0.4)
        for (const p of peaks) {
          let d = Math.abs(a - p.a)
          if (d > Math.PI) d = Math.PI * 2 - d
          const x = d / p.w
          if (x < 1) top = Math.max(top, p.h * (1 - x ** 2.6) ** 0.42)
        }
        const x = Math.cos(a) * R,
          z = Math.sin(a) * R
        pos.push(x, bottom, z, x, CLOUD_Y + top, z)
        ring.push(k / (RINGS.length - 1), k / (RINGS.length - 1))
        vy.push(0, top / (R * 0.15))
        if (j < cols) {
          const v = start + j * 2
          idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3)
        }
      }
    })
    const geo = bin.add(new THREE.BufferGeometry())
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('aRing', new THREE.Float32BufferAttribute(ring, 1))
    geo.setAttribute('aY', new THREE.Float32BufferAttribute(vy, 1))
    geo.setIndex(idx)
    const ringU = {...u, uRise: {value: 0}}
    const mesh = new THREE.Mesh(
      geo,
      bin.add(
        new THREE.ShaderMaterial({
          uniforms: ringU,
          side: THREE.DoubleSide,
          transparent: true,
          vertexShader: /* glsl */ `
            attribute float aRing, aY;
            uniform float uRise;
            varying float vRing, vY;
            varying vec3 vW;
            void main() {
              vRing = aRing; vY = aY;
              vec3 p = position;
              p.y -= uRise * (1. + aRing * 3.);
              vec4 w = modelMatrix * vec4(p, 1.);
              vW = w.xyz;
              gl_Position = projectionMatrix * viewMatrix * w;
            }`,
          fragmentShader: /* glsl */ `
            uniform vec3 uZen, uHor, uSun, uSunCol;
            uniform float uNight, uInside, uMist, uRain;
            varying float vRing, vY;
            varying vec3 vW;
            ${NOISE}
            void main() {
              // 墨色：近处一圈最浓，越远越淡、越偏天色（空气透视）
              vec3 ink = mix(vec3(.035, .05, .055), uZen * .25, uNight * .3);
              float far = clamp(vRing * .78 + .12 + uMist * .35 + uRain * .2, 0., .96);
              vec3 c = mix(ink, uHor, far);
              // 山脚泡在雾里；山头一道浓墨边
              c = mix(c, uHor, (1. - smoothstep(0., .5, vY)) * (.55 + uMist * .3));
              // 干笔皴：竖向的墨痕
              float br = fbm(vec2(atan(vW.z, vW.x) * 90., vW.y * .05));
              c *= mix(.9, 1.08, br) ;
              // 逆光：太阳低、在山后时山体透一点暖光
              vec3 v = normalize(vW - cameraPosition);
              float back = pow(max(dot(v, uSun), 0.), 6.) * (1. - uNight) * (1. - uRain);
              c = mix(c, uSunCol * .7 + uHor * .3, back * (.25 + far * .4));
              gl_FragColor = vec4(c, uInside);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }`,
        }),
      ),
    )
    mesh.renderOrder = 1
    mesh.frustumCulled = false
    mesh.userData.u = ringU
    group.add(mesh)
    group.userData.rings = mesh
  }

  // ── 云团：一圈大云朵贴着云海慢慢转，一个 draw call ──
  const PUFFS = lite ? 22 : 46
  const puffTex = bin.add(mistPuff())
  const puffU = {...u, uMap: {value: puffTex}}
  const puffs = new THREE.InstancedMesh(
    bin.add(new THREE.PlaneGeometry(1, 0.62)),
    bin.add(
      new THREE.ShaderMaterial({
        uniforms: puffU,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vFade;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * instanceMatrix * vec4(0., 0., 0., 1.);
            float sc = length(instanceMatrix[0].xyz);
            mv.xy += position.xy * sc;
            // 贴脸的云淡掉，别糊住镜头
            vFade = smoothstep(18., 60., -mv.z);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          uniform vec3 uZen, uHor, uSunCol;
          uniform float uNight, uInside, uRain;
          varying vec2 vUv;
          varying float vFade;
          void main() {
            float a = texture2D(uMap, vUv).a;
            vec3 lit = uSunCol * .5 * (1. - uNight * .6) + uHor * .8;
            vec3 c = mix(uHor * .66 + uZen * .12, lit, smoothstep(.15, .85, vUv.y));
            c = mix(c, uHor * .8, uRain * .45);
            gl_FragColor = vec4(c, a * .9 * uInside * vFade);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    ),
    PUFFS,
  )
  {
    const m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      s = new THREE.Vector3(),
      p = new THREE.Vector3()
    for (let i = 0; i < PUFFS; i++) {
      const a = r() * Math.PI * 2
      // 椭圆：棋盘南北长，云团也绕着长边
      const rad = 1 + r() * 1.6
      p.set(Math.cos(a) * (62 + 58 * rad) * S, CLOUD_Y + 0.5 + r() * r() * 9, Math.sin(a) * (96 + 70 * rad) * S)
      m.compose(p, q, s.setScalar(30 + r() * 60))
      puffs.setMatrixAt(i, m)
    }
  }
  puffs.renderOrder = 3
  puffs.frustumCulled = false
  group.add(puffs)

  const rings = group.userData.rings as THREE.Mesh
  const ringU = rings.userData.u as {uRise: {value: number}}
  const tmp = new THREE.Color()
  return {
    group,
    update(dt, sky, camera, inside, mist, rain) {
      u.uTime.value += dt
      const day = 1 - sky.night
      u.uHor.value.copy(sky.haze).lerp(tmp.setRGB(0.42, 0.45, 0.47), rain * 0.45)
      u.uZen.value
        .copy(sky.hemiSky)
        .multiplyScalar(lerp(0.9, 0.62, day))
        .lerp(u.uHor.value, mist * 0.5 + rain * 0.3)
      u.uSun.value.copy(sky.sun).normalize()
      u.uSunCol.value.copy(sky.sunColor)
      u.uRoom.value.copy(sky.room)
      u.uNight.value = sky.night
      u.uInside.value = inside
      u.uMist.value = mist
      u.uRain.value = rain
      dome.position.copy(camera.position)
      const e = 1 - inside
      sea.position.y = CLOUD_Y - e * e * 60
      ringU.uRise.value = e * 70
      puffs.position.y = -e * 50
      puffs.rotation.y += dt * 0.004
      group.visible = inside > 0.001
    },
  }
}
