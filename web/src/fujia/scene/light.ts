/** 昼夜：按钟点插值的一组光照参数。沙盘有自己的「太阳灯」，屋子始终是暗的。 */
import * as THREE from 'three'
import {lerp} from './util'

export interface Sky {
  /** 太阳 / 月亮方向（指向光源） */
  sun: THREE.Vector3
  sunColor: THREE.Color
  sunI: number
  hemiSky: THREE.Color
  hemiGround: THREE.Color
  hemiI: number
  /** 水面映的天色 */
  skyRefl: THREE.Color
  /** 雾色、背景色 */
  haze: THREE.Color
  room: THREE.Color
  /** 0 白天 … 1 深夜：窗、灯笼、萤火 */
  night: number
  exposure: number
  envI: number
  /** 屋里灯笼的亮度（白天也亮一点） */
  lantern: number
}

interface Key {
  h: number
  az: number
  el: number
  sun: string
  sunI: number
  sky: string
  ground: string
  hemiI: number
  refl: string
  haze: string
  room: string
  night: number
  exp: number
  env: number
  lantern: number
}

// az：0 = 东，π/2 = 南（朝镜头），π = 西。el：仰角。
const KEYS: Key[] = [
  {
    h: 0,
    az: 2.4,
    el: 0.9,
    sun: '#7d94d6',
    sunI: 0.55,
    sky: '#1b2442',
    ground: '#0d0a10',
    hemiI: 0.45,
    refl: '#1a2747',
    haze: '#121a2c',
    room: '#06070c',
    night: 1,
    exp: 1.05,
    env: 0.25,
    lantern: 1,
  },
  {
    h: 4.5,
    az: 2.6,
    el: 0.6,
    sun: '#7d94d6',
    sunI: 0.45,
    sky: '#1d2644',
    ground: '#0d0a10',
    hemiI: 0.42,
    refl: '#1d2a4c',
    haze: '#151c30',
    room: '#06070c',
    night: 1,
    exp: 1.05,
    env: 0.25,
    lantern: 1,
  },
  {
    h: 6,
    az: 0.25,
    el: 0.12,
    sun: '#ffb38a',
    sunI: 1.6,
    sky: '#9fb3cc',
    ground: '#4a3b35',
    hemiI: 0.7,
    refl: '#c9c6c9',
    haze: '#c8c3bd',
    room: '#0d0b0b',
    night: 0.35,
    exp: 1,
    env: 0.45,
    lantern: 0.7,
  },
  {
    h: 8,
    az: 0.45,
    el: 0.45,
    sun: '#ffe0b8',
    sunI: 2.6,
    sky: '#aac4dc',
    ground: '#5a4a3a',
    hemiI: 0.8,
    refl: '#b8d0dc',
    haze: '#bfcbd0',
    room: '#0f0c0a',
    night: 0,
    exp: 1,
    env: 0.55,
    lantern: 0.45,
  },
  {
    h: 12,
    az: 1.35,
    el: 1.05,
    sun: '#fff3e0',
    sunI: 3.1,
    sky: '#b9d2e6',
    ground: '#5d5040',
    hemiI: 0.85,
    refl: '#c3dbe6',
    haze: '#cfd8da',
    room: '#100d0b',
    night: 0,
    exp: 0.95,
    env: 0.6,
    lantern: 0.4,
  },
  {
    h: 16,
    az: 2.3,
    el: 0.55,
    sun: '#ffd9a6',
    sunI: 2.7,
    sky: '#b4c6d6',
    ground: '#5d4a38',
    hemiI: 0.8,
    refl: '#c6d0d4',
    haze: '#cfcbc0',
    room: '#100c0a',
    night: 0,
    exp: 0.98,
    env: 0.55,
    lantern: 0.45,
  },
  {
    h: 18,
    az: 2.85,
    el: 0.16,
    sun: '#ff9a52',
    sunI: 2.4,
    sky: '#c99a86',
    ground: '#4b3328',
    hemiI: 0.7,
    refl: '#e0a982',
    haze: '#d39f7e',
    room: '#120b09',
    night: 0.25,
    exp: 1.02,
    env: 0.45,
    lantern: 0.7,
  },
  {
    h: 19.5,
    az: 3.05,
    el: 0.03,
    sun: '#e2604a',
    sunI: 0.9,
    sky: '#5a4c6e',
    ground: '#24181a',
    hemiI: 0.5,
    refl: '#7a5a6e',
    haze: '#4a3e52',
    room: '#0a080b',
    night: 0.75,
    exp: 1.05,
    env: 0.35,
    lantern: 0.9,
  },
  {
    h: 21,
    az: 2.2,
    el: 0.8,
    sun: '#8ea2e0',
    sunI: 0.6,
    sky: '#1e2747',
    ground: '#0e0b10',
    hemiI: 0.45,
    refl: '#1f2c50',
    haze: '#161e34',
    room: '#06070c',
    night: 1,
    exp: 1.05,
    env: 0.25,
    lantern: 1,
  },
  {
    h: 24,
    az: 2.4,
    el: 0.9,
    sun: '#7d94d6',
    sunI: 0.55,
    sky: '#1b2442',
    ground: '#0d0a10',
    hemiI: 0.45,
    refl: '#1a2747',
    haze: '#121a2c',
    room: '#06070c',
    night: 1,
    exp: 1.05,
    env: 0.25,
    lantern: 1,
  },
]

const c1 = new THREE.Color(),
  c2 = new THREE.Color()
const mixC = (out: THREE.Color, a: string, b: string, t: number) => out.copy(c1.set(a)).lerp(c2.set(b), t)

export function newSky(): Sky {
  return {
    sun: new THREE.Vector3(),
    sunColor: new THREE.Color(),
    sunI: 0,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiI: 0,
    skyRefl: new THREE.Color(),
    haze: new THREE.Color(),
    room: new THREE.Color(),
    night: 0,
    exposure: 1,
    envI: 0.5,
    lantern: 0.5,
  }
}

/** hour 0–24 → 光照 */
export function skyAt(hour: number, out: Sky): Sky {
  const h = ((hour % 24) + 24) % 24
  let i = 0
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++
  const a = KEYS[i],
    b = KEYS[i + 1]
  const t = (h - a.h) / (b.h - a.h || 1)
  // 方位角走最短路
  let daz = b.az - a.az
  if (daz > Math.PI) daz -= Math.PI * 2
  if (daz < -Math.PI) daz += Math.PI * 2
  const az = a.az + daz * t,
    el = lerp(a.el, b.el, t)
  out.sun.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize()
  mixC(out.sunColor, a.sun, b.sun, t)
  out.sunI = lerp(a.sunI, b.sunI, t)
  mixC(out.hemiSky, a.sky, b.sky, t)
  mixC(out.hemiGround, a.ground, b.ground, t)
  out.hemiI = lerp(a.hemiI, b.hemiI, t)
  mixC(out.skyRefl, a.refl, b.refl, t)
  mixC(out.haze, a.haze, b.haze, t)
  mixC(out.room, a.room, b.room, t)
  out.night = lerp(a.night, b.night, t)
  out.exposure = lerp(a.exp, b.exp, t)
  out.envI = lerp(a.env, b.env, t)
  out.lantern = lerp(a.lantern, b.lantern, t)
  return out
}

export function blendSky(a: Sky, b: Sky, t: number, out: Sky): Sky {
  out.sun.copy(a.sun).lerp(b.sun, t).normalize()
  out.sunColor.copy(a.sunColor).lerp(b.sunColor, t)
  out.sunI = lerp(a.sunI, b.sunI, t)
  out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t)
  out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t)
  out.hemiI = lerp(a.hemiI, b.hemiI, t)
  out.skyRefl.copy(a.skyRefl).lerp(b.skyRefl, t)
  out.haze.copy(a.haze).lerp(b.haze, t)
  out.room.copy(a.room).lerp(b.room, t)
  out.night = lerp(a.night, b.night, t)
  out.exposure = lerp(a.exposure, b.exposure, t)
  out.envI = lerp(a.envI, b.envI, t)
  out.lantern = lerp(a.lantern, b.lantern, t)
  return out
}
