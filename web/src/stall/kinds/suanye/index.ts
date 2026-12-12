import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import type {StallBenchView, StallDemand, StallKind, StallRig} from '../../contract'
import {openSuanyeBench} from './bench'
import {buildSuanyeBooth, type SuanyeBooth} from './booth'
import meta from './meta'
import {paintSuanyeSign} from './sign'
import {FRUIT_BY_ID, MENU, makeOrder, type SuanyeSpec} from './sim'

/**
 * 三轮车酸嘢摊（docs/stall.md「酸嘢摊」）。道具见 booth.ts，做单交互见 bench.ts，订单和打分见 sim.ts。
 * 放学后和傍晚到夜里最好卖（底座另给 17–22 点 ×1.35）；下雨天凉果卖得差；颜色鲜，路过的人容易被勾过来。
 */
const demand: StallDemand = {
  base: 1,
  //        0    1    2    3    4    5    6    7    8    9   10   11   12   13   14   15   16   17   18   19   20   21   22   23
  hourly: [
    0.5, 0.3, 0.2, 0.1, 0.1, 0.1, 0.2, 0.4, 0.5, 0.6, 0.7, 0.9, 1.0, 0.9, 0.9, 1.0, 1.25, 1.4, 1.4, 1.3, 1.3, 1.2, 1.0,
    0.7,
  ],
  rain: 0.75,
  // 步行街、东西巷逛街的人边走边吃；江边游客多；火车站赶车的人顾不上
  zones: {
    zhengyang_pedestrian: 1.3,
    dongxixiang_wangcheng: 1.25,
    shizijie_hub: 1.15,
    binjiang_riverside: 1.1,
    guilin_station_hub: 0.9,
  },
  patience: 0.9,
}

/** 站摊主身后、略高，五只坛、砧板、摇盒、秤一眼看全。 */
/** 摊主站在车后的人眼高度：台面在下半屏，隔着坛子和玻璃柜看得到排队的客人和街面。 */
const benchView: StallBenchView = {eye: [0, 0.64, -0.86], at: [0, 0.06, 0.55], fov: 58, look: {yaw: 1.0, pitch: 0.4}}

const booths = new WeakMap<StallRig, SuanyeBooth>()

/** 顾客拎走的一小袋：扎口透明袋，看得见彩色果块，插两根竹签。材质每袋自建（底座走时连材质一起释放）。 */
function takeaway(spec: SuanyeSpec): T.Object3D {
  const g = new T.Group()
  g.name = 'suanye-takeaway'
  const bag = new T.Mesh(
    new T.LatheGeometry(
      [
        [0.001, 0],
        [0.05, 0],
        [0.062, 0.03],
        [0.056, 0.075],
        [0.016, 0.1],
        [0.01, 0.115],
        [0.024, 0.14],
        [0.001, 0.145],
      ].map(([x, y]) => new T.Vector2(x, y)),
      10,
    ).scale(1, 1, 0.75),
    new T.MeshStandardMaterial({
      color: 0xf6f8f9,
      roughness: 0.3,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      side: T.DoubleSide,
    }),
  )
  bag.renderOrder = 3
  const parts: T.BufferGeometry[] = []
  const color = new T.Color()
  const paint = (geo: T.BufferGeometry, hex: number) => {
    const n = geo.attributes.position.count
    const a = new Float32Array(n * 3)
    color.setHex(hex)
    for (let i = 0; i < n; i++) a.set([color.r, color.g, color.b], i * 3)
    geo.setAttribute('color', new T.BufferAttribute(a, 3))
    geo.deleteAttribute('uv')
    parts.push(geo)
  }
  const hues = spec.fruits.map(f => FRUIT_BY_ID[f].flesh)
  const dusted = spec.season.includes('chili') ? 0xc8462a : spec.season.includes('plum') ? 0x8a4a40 : 0
  for (let i = 0; i < 9; i++) {
    const a = i * 2.3
    const r = 0.015 + (i % 3) * 0.012
    const hex = hues[i % hues.length]
    paint(
      new T.BoxGeometry(0.022, 0.016, 0.02)
        .rotateY(a)
        .rotateX(i * 0.7)
        .translate(Math.cos(a) * r, 0.014 + Math.floor(i / 4) * 0.016, Math.sin(a) * r * 0.75),
      dusted && i % 2 ? new T.Color(hex).lerp(new T.Color(dusted), 0.5).getHex() : hex,
    )
  }
  paint(new T.CylinderGeometry(0.002, 0.002, 0.15, 4).rotateZ(0.12).translate(-0.01, 0.1, 0), 0xd8b878)
  paint(new T.CylinderGeometry(0.002, 0.002, 0.14, 4).rotateZ(-0.16).translate(0.012, 0.1, 0.004), 0xd8b878)
  const merged = mergeGeometries(parts.map(p => (p.index ? p.toNonIndexed() : p)))
  for (const p of parts) p.dispose()
  const chunks = new T.Mesh(merged, new T.MeshStandardMaterial({vertexColors: true, roughness: 0.5, flatShading: true}))
  g.add(chunks, bag)
  g.position.y = -0.11
  return g
}

const kind: StallKind<SuanyeSpec> = {
  meta,
  menu: MENU,
  demand,
  aura: {radius: 10, lure: 0.25, repel: 0},
  benchView,
  paintSign: paintSuanyeSign,
  buildProps(rig, opts) {
    const booth = buildSuanyeBooth(rig, opts)
    if (!opts.remote) booths.set(rig, booth)
    return booth
  },
  order: makeOrder,
  takeaway,
  open(host) {
    const work = booths.get(host.rig)?.work
    if (!work) throw new Error('suanye: open() 之前没有 buildProps')
    return openSuanyeBench(host, work)
  },
}
export default kind
