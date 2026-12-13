import * as THREE from 'three'
import type {
  StallClick,
  StallHost,
  StallMark,
  StallOrder,
  StallPad,
  StallPointer,
  StallTool,
  StallWorkbench,
} from '../../contract'
import type {LuosifenBooth} from './booth'
import {buildBowlGeometry, pieceOf} from './bowl'
import {ACT_ICONS, SAUCE_ICONS} from './icons'
import {createStallAudio} from './kit/audio'
import {Clickables} from './kit/clickables'
import {HitZones} from './kit/hit'
import {stallMaterial} from './kit/lit'
import {Mesher, hash01} from './kit/mesher'
import {Puffs} from './kit/puffs'
import {ICON_BOWL, type TicketChip, TicketPanel, type TicketView} from './kit/tickets'
import {TOOL_ICONS} from './kit/tool-icons'
import {BOWL, LSF, TOPPINGS, TOPPING_NAME, type ToppingId, trayX} from './layout'
import {
  COOK_OK,
  type BowlContents,
  type LsfSpec,
  SPICE_NAME,
  cookState,
  emptyBowl,
  noodleDoneness,
  remarkOf,
  scoreBowl,
} from './sim'

/**
 * 螺蛳粉工作台：在三轮车台面上真做一碗。先在底中物品栏拿工具，再用屏幕正中的圆圈对准东西点（连点连做）：
 *
 *   手      点粉筐 = 抓一把粉下锅（两只漏勺可以同时烫）；点漏勺 = 起锅倒进当前碗（漏勺上的圈：白→黄→绿刚好→红烂）；
 *           点料盆 = 加一份；点辣油罐 = 浇一勺（微辣 1、中辣 2、特辣 3 勺）；
 *           点另一只碗 = 换当前碗；点当前碗 = 出餐（也可以把碗往顾客那边拖）；点汤桶 = 拿起汤勺
 *   汤勺    点汤桶 = 舀一勺进当前碗（三勺正好）；按住 = 搅汤，臭味冒得更浓、飘得更远；点碗 = 舀进这碗
 *   垃圾桶  点了直接倒：圆圈对着的碗 / 漏勺里的粉，没对着就倒当前碗
 *
 * 桌面快捷键：Q 手、W 汤勺、退格 倒掉；1–6 六样料、E 一勺辣油、按住 R 搅汤、Tab 换碗、Enter 出餐；
 * 空格（触屏是右下主键、圆圈没对着东西时）= 这一步的主操作（下粉 / 起锅 / 出餐）。触屏不显示快捷键。
 * 每次开摊的第一单是教学单：左列引导卡一步步带（`host.rookie` / `graduate`）。
 */

type Zone = 'noodles' | 'basket0' | 'basket1' | 'soup' | 'chili' | 'bowl0' | 'bowl1' | `tray:${ToppingId}`
/** 拿在手上的工具（垃圾桶点了直接倒，不拿在手上）。 */
type Tool = 'hand' | 'ladle'

interface Basket {
  /** idle 空着；cook 在烫；lift 起锅倒粉中；back 回锅。 */
  state: 'idle' | 'cook' | 'lift' | 'back'
  cook: number
  /** 起锅动画进度（秒）与目标碗。 */
  anim: number
  slot: number
  doneness: number
  noodle: THREE.Mesh
  noodleMat: THREE.MeshStandardMaterial
  ring: THREE.Mesh
  ringMat: THREE.ShaderMaterial
  dinged: boolean
}

interface Slot {
  bowl: BowlContents
  mesh: THREE.Mesh
  /** 碗内容版本，变了才重建几何。 */
  key: string
  seed: number
  /** 进场（从碗摞滑过来）/ 出场（端给顾客）动画 0..1。 */
  enter: number
  leave: number
  /** 这次出场是倒掉（往摊主脚下落），不是端走。 */
  dump: boolean
}

interface Flyer {
  mesh: THREE.Mesh
  from: THREE.Vector3
  slot: number
  id: ToppingId
  t: number
}

interface Press {
  zone: Zone | null
  x: number
  y: number
  moved: boolean
  /** 搅汤：上一帧指针在汤面上的角度。 */
  angle: number | null
  /** 拖碗：碗当前被拖到的台面坐标。 */
  drag: THREE.Vector3 | null
  /** 拿汤勺按在汤桶上多久了（秒）：过 `STIR_HOLD` 算搅汤，松手不再舀。 */
  hold: number
}

const LIFT_T = 1.55
const LADLE_T = 1.05
const SOUP_PER_LADLE = 0.31
/** 粉没熟就起锅：第一下只提醒，这么多秒内再点才起。 */
const RAW_ARM_S = 2.5
/** 一碗汤的上限：再多算舀多了（小票「汤」变红）。 */
const SOUP_FULL = 1.05
/** 一勺辣油：0–0.25 s 勺子挪到碗上，0.25–0.6 s 倒（0.5 s 那一刻算进碗），0.6–0.85 s 收回。 */
const CHILI_IN = 0.25
const CHILI_POUR = 0.5
const CHILI_OUT = 0.6
const CHILI_DONE = 0.85
const FLY_T = 0.3
/** 拿汤勺按住汤桶超过这么久（秒）= 搅汤。 */
const STIR_HOLD = 0.3
const TOOL_NAME: Record<Tool, string> = {hand: '手', ladle: '汤勺'}
const TOOL_KEY: Record<string, Tool | 'trash'> = {KeyQ: 'hand', KeyW: 'ladle', Backspace: 'trash'}
const SERVE_Z = 0.3

const RING_VS = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`
const RING_FS = /* glsl */ `
uniform float uProg;
uniform vec3 uCol;
uniform float uAlpha;
varying vec2 vP;
void main() {
  float a = atan(vP.x, vP.y) / 6.2831853 + 0.5;
  float on = step(a, uProg);
  vec3 c = mix(vec3(0.85), uCol, on);
  gl_FragColor = vec4(c, uAlpha * (0.28 + 0.72 * on));
}`

export function openLuosifenBench(host: StallHost<LsfSpec>, booth: LuosifenBooth): StallWorkbench {
  const counter = booth.counter
  const audio = createStallAudio()
  const owned: THREE.Object3D[] = []
  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.Material[] = []
  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = counter): T => {
    parent.add(o)
    owned.push(o)
    return o
  }

  // ── 点击区 ──
  const zones = new HitZones<Zone>(counter)
  zones.add('noodles', [LSF.noodles.x, 0.05, LSF.noodles.z], [0.2, 0.12, 0.2])
  LSF.baskets.forEach((p, i) => {
    zones.add(i ? 'basket1' : 'basket0', [p.x, 0.2, p.z], [0.13, 0.22, 0.13], 2)
  })
  zones.addCyl('soup', [LSF.soup.x, 0, LSF.soup.z], LSF.soup.r + 0.012, LSF.soup.stove + LSF.soup.h + 0.02)
  zones.add('chili', [LSF.chili.x, 0.07, LSF.chili.z], [0.13, 0.16, 0.13], 1)
  LSF.slots.forEach((p, i) => {
    zones.add(i ? 'bowl1' : 'bowl0', [p.x, 0.05, p.z], [0.21, 0.11, 0.21], 1)
  })
  for (const id of TOPPINGS) zones.add(`tray:${id}`, [trayX(id), 0.04, LSF.trayZ], [LSF.trayW, 0.1, LSF.trayD])
  const clicks = new Clickables<Zone>(counter, zones)

  // ── 漏勺里的粉、熟度圈 ──
  const noodleGeo = noodleBundle()
  const ringGeo = new THREE.RingGeometry(0.074, 0.088, 40).rotateX(-Math.PI / 2)
  geos.push(noodleGeo, ringGeo)
  const baskets: Basket[] = booth.baskets.map((b, i) => {
    const noodleMat = stallMaterial(booth.lamps, {roughness: 0.55, noVertexColor: true})
    noodleMat.color.setHex(0xf7f4ec)
    const noodle = new THREE.Mesh(noodleGeo, noodleMat)
    noodle.visible = false
    b.add(noodle)
    owned.push(noodle)
    const ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VS,
      fragmentShader: RING_FS,
      uniforms: {uProg: {value: 0}, uCol: {value: new THREE.Color()}, uAlpha: {value: 0}},
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const ring = add(new THREE.Mesh(ringGeo, ringMat))
    ring.position.set(LSF.baskets[i].x, LSF.boil.stove + LSF.boil.h + 0.012, LSF.baskets[i].z)
    ring.renderOrder = 3
    ring.visible = false
    mats.push(noodleMat, ringMat)
    return {state: 'idle', cook: 0, anim: 0, slot: 0, doneness: 0, noodle, noodleMat, ring, ringMat, dinged: false}
  })

  // ── 两只碗 ──
  const slots: Slot[] = LSF.slots.map((p, i) => {
    const mesh = add(new THREE.Mesh(new THREE.BufferGeometry(), booth.material))
    mesh.name = `lsf-bowl-${i}`
    mesh.position.set(p.x, 0, p.z)
    return {bowl: emptyBowl(), mesh, key: '', seed: 1 + i * 7, enter: 1, leave: 0, dump: false}
  })
  let active = 0
  {
    const {soup, chili, noodles: nd} = LSF
    clicks.set([
      {id: 'noodles', text: '米粉', r: 0.12, at: [nd.x, 0, nd.z]},
      ...booth.baskets.map((b, i) => ({
        id: (i ? 'basket1' : 'basket0') as Zone,
        text: '漏勺',
        r: 0.075,
        at: [0, 0.1, 0] as const,
        on: b,
      })),
      {id: 'soup', text: '汤桶', r: soup.r + 0.03, at: [soup.x, soup.stove + soup.h + 0.006, soup.z]},
      {id: 'chili', text: '辣油', key: 'E', r: 0.075, at: [chili.x, 0, chili.z]},
      ...slots.map((s, i) => ({
        id: (i ? 'bowl1' : 'bowl0') as Zone,
        text: '碗',
        r: BOWL.r + 0.045,
        at: [0, 0, 0] as const,
        on: s.mesh,
      })),
      ...TOPPINGS.map((id, k) => ({
        id: `tray:${id}` as Zone,
        text: TOPPING_NAME[id],
        key: String(k + 1),
        r: 0.1,
        at: [trayX(id), 0.058, LSF.trayZ] as const,
      })),
    ])
  }
  // 当前碗底下一圈淡光，告诉玩家料会加到哪只碗里
  const markGeo = new THREE.RingGeometry(BOWL.r + 0.006, BOWL.r + 0.016, 40).rotateX(-Math.PI / 2)
  const markMat = new THREE.MeshBasicMaterial({color: 0xfff1d6, transparent: true, opacity: 0.55, depthWrite: false})
  geos.push(markGeo)
  mats.push(markMat)
  const mark = add(new THREE.Mesh(markGeo, markMat))
  mark.position.y = 0.002

  // ── 料飞进碗 ──
  const pieceGeo = new Map<ToppingId, THREE.BufferGeometry>()
  for (const id of TOPPINGS) {
    const m = new Mesher()
    const n = id === 'huasheng' || id === 'cong' ? 7 : 4
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      pieceOf(m, id, [Math.cos(a) * 0.016, (i % 2) * 0.006, Math.sin(a) * 0.016], a, hash01(i * 3.3))
    }
    const g = m.build()
    pieceGeo.set(id, g)
    geos.push(g)
  }
  const flyers: Flyer[] = []

  // ── 汤流、辣油流、滴水 ──
  const streamGeo = new THREE.CylinderGeometry(0.0045, 0.006, 1, 6, 1, true).translate(0, -0.5, 0)
  const soupMat = stallMaterial(booth.lamps, {roughness: 0.2, noVertexColor: true, transparent: true, opacity: 0.85})
  soupMat.color.setHex(0x9a3c14)
  geos.push(streamGeo)
  mats.push(soupMat)
  const stream = add(new THREE.Mesh(streamGeo, soupMat))
  stream.visible = false
  const drips = new Puffs(40, 'soft', {seed: 41, name: 'lsf-drips'})
  add(drips.mesh)
  const dripCol = new THREE.Color(0xe8e2d2)
  const chiliCol = new THREE.Color(0xc0280c)

  // ── 状态 ──
  let ladleT = -1
  let ladleSlot = 0
  let ladleQueue = 0
  let chiliHold = 0
  let chiliSlot = 0
  /** 倒着一勺时又点了几下：倒完接着倒。 */
  let chiliQueue = 0
  let stirring = false
  let stirKey = false
  let stirAngle = 0
  let stirAcc = 0
  /** 味浓度 0..1：臭气烟团的浓淡；经 `aura()` 给底座，招客倍率和过路人闻味反应都按它缩放。 */
  let smell = 0.35
  let target = ''
  const still = new THREE.Vector3()
  const presses = new Map<number, Press>()
  const tmp = new THREE.Vector3()
  const tmp2 = new THREE.Vector3()
  let time = 0
  let tool: Tool = 'hand'
  /** 教学单：这次开摊还没做完一单（每次开摊都带一遍）。 */
  let tutor = !!host.rookie
  let clickSig = ''
  const aimRay = new THREE.Raycaster()
  const center = new THREE.Vector2()

  const panel = new TicketPanel(
    host.panel,
    ICON_BOWL,
    {
      serve: () => serve(active),
      pick: id => {
        target = id
        audio.play('clink', 0.5, 1.3)
      },
    },
    {side: host.side, serve: !host.side},
  )
  let markSig = ''
  let padSig = ''

  // ── 动作 ──
  const toast = (s: string) => host.toast(s, 1600)

  function grabNoodles(): void {
    const b = baskets.find(x => x.state === 'idle')
    if (!b) {
      toast('两只漏勺都在烫')
      return
    }
    b.state = 'cook'
    b.cook = 0
    b.dinged = false
    b.noodle.visible = true
    audio.play('plop', 0.8, 1.1)
    const i = baskets.indexOf(b)
    booth.burst('steam', LSF.baskets[i].x, LSF.boil.stove + LSF.boil.h, LSF.baskets[i].z, 4)
  }

  /** 没熟就起锅的二次确认窗口（秒）。 */
  const rawArm = [0, 0]
  /** 粉还在往这只碗里倒时点了出餐：倒完自动出（-1 = 没有）。 */
  let serveAfterLift = -1

  function liftBasket(i: number): void {
    const b = baskets[i]
    if (b.state === 'idle') {
      grabNoodles()
      return
    }
    if (b.state !== 'cook') return
    const s = bowlFor(b)
    if (s === undefined) {
      toast('两碗都有粉了，先出餐')
      return
    }
    // 容错：圈还没变绿时第一下只提醒，2.5 s 内再点一下才硬起锅
    if (cookState(noodleDoneness(b.cook)) === 'raw' && rawArm[i] <= 0) {
      rawArm[i] = RAW_ARM_S
      toast('还没熟，圈变绿再起；真要现在起就再点一下')
      return
    }
    rawArm[i] = 0
    b.state = 'lift'
    b.anim = 0
    b.slot = s
    b.doneness = noodleDoneness(b.cook)
    audio.play('pour', 0.5, 0.8)
    booth.burst('steam', LSF.baskets[i].x, LSF.boil.stove + LSF.boil.h + 0.05, LSF.baskets[i].z, 10)
  }

  /** 起锅倒进哪只碗：当前碗；当前碗已有粉就找另一只空碗。 */
  function bowlFor(b: Basket): number | undefined {
    return [active, 1 - active].find(
      k =>
        slots[k].bowl.noodles <= 0 &&
        slots[k].leave === 0 &&
        !baskets.some(o => o !== b && o.state === 'lift' && o.slot === k),
    )
  }

  /** 这碗汤算上还在路上的几勺（正舀的那勺没倒完的部分 + 排队的）。 */
  function soupSoon(i: number): number {
    let v = slots[i].bowl.soup
    if (ladleT >= 0 && ladleSlot === i) v += SOUP_PER_LADLE * clamp01((0.85 - ladleT) / 0.25)
    if (i === active) v += SOUP_PER_LADLE * ladleQueue
    return v
  }

  function scoop(): void {
    if (soupSoon(active) + SOUP_PER_LADLE > SOUP_FULL) {
      toast('三勺够了，再舀就漫出来了')
      return
    }
    if (ladleT >= 0) {
      ladleQueue = Math.min(2, ladleQueue + 1)
      return
    }
    ladleT = 0
    ladleSlot = active
    audio.play('ladle', 0.8)
  }

  function addTopping(id: ToppingId): void {
    const s = active
    if ((slots[s].bowl.toppings[id] ?? 0) + flyers.filter(f => f.slot === s && f.id === id).length >= 3) {
      toast(`${TOPPING_NAME[id]}已经三勺了`)
      return
    }
    const mesh = add(new THREE.Mesh(pieceGeo.get(id), booth.material))
    mesh.position.set(trayX(id), 0.06, LSF.trayZ)
    flyers.push({mesh, from: mesh.position.clone(), slot: s, id, t: 0})
    audio.play('clink', 0.35, 1.6)
  }

  function setActive(i: number): void {
    if (active === i) return
    active = i
    audio.play('bowl', 0.35, 1.15)
  }

  function targetOrder(): StallOrder<LsfSpec> | undefined {
    const list = host.orders()
    return list.find(o => o.id === target) ?? list[0]
  }

  function serve(i: number): void {
    const s = slots[i]
    if (s.leave > 0 || s.enter < 1) return
    const o = targetOrder()
    if (!o) {
      toast('还没有客人点单')
      return
    }
    if (s.bowl.noodles <= 0) {
      // 粉正往这碗里倒：倒进去就自动出餐，不用等
      if (baskets.some(b => b.state === 'lift' && b.slot === i && b.anim < 1.15)) {
        serveAfterLift = i
        toast('粉倒进碗就出餐')
      } else toast('碗里还没粉')
      return
    }
    const sc = scoreBowl(o.spec, s.bowl)
    const remark = remarkOf(sc)
    const out = host.serve(o.id, {quality: sc.quality, remark})
    if (!out) {
      // 单子还在 = 底座没记上账（存档写不进），它已弹提示让再递；这里只管客人真走了的情况
      if (!host.orders().some(x => x.id === o.id)) toast('这位客人已经走了')
      return
    }
    host.sfx('coin')
    audio.play('bowl', 0.7)
    toast(out.tip > 0 ? `${remark}  ¥${out.paid} + 小费 ¥${out.tip}` : `${remark}  ¥${out.paid}`)
    smell = Math.min(1, smell + 0.25)
    booth.smellBoost = 2.2
    s.leave = 0.0001
    target = ''
    if (tutor) {
      tutor = false
      host.graduate?.()
      host.guide?.(null)
      host.calm?.(false)
    }
  }

  // ── 工具 ──
  function setTool(t: Tool): void {
    if (tool === t) return
    tool = t
    audio.play('clink', 0.4, t === 'ladle' ? 1.2 : 1.6)
  }

  function onTool(id: string): void {
    if (id === 'trash') dumpAt(aimedZone())
    else if (id === 'hand' || id === 'ladle') setTool(id)
  }

  /** 圆圈（屏幕正中）对着的东西：锁鼠标 / 触屏时才有；放出光标时没有。 */
  /** 准星（放出光标时是光标）对着的东西：底座给就用底座的，旧底座退回自己从屏幕正中打射线。 */
  function aimedZone(): Zone | null {
    if (host.target) return host.target() as Zone | null
    if (!document.pointerLockElement && !host.touch()) return null
    aimRay.setFromCamera(center, host.camera)
    return zones.pick(aimRay.ray)?.id ?? null
  }

  function bowlEmpty(i: number): boolean {
    const b = slots[i].bowl
    return (
      b.noodles <= 0 &&
      b.soup <= 0.01 &&
      b.chili <= 0 &&
      TOPPINGS.every(t => !(b.toppings[t] ?? 0)) &&
      !flyers.some(f => f.slot === i)
    )
  }

  /** 垃圾桶：倒掉对着的漏勺里的粉 / 对着的碗；没对着就倒当前碗。 */
  function dumpAt(z: Zone | null): void {
    if (z === 'basket0' || z === 'basket1') {
      const i = z === 'basket1' ? 1 : 0
      const b = baskets[i]
      if (b.state === 'cook') {
        b.state = 'idle'
        b.cook = 0
        b.noodle.visible = false
        audio.play('plop', 0.6, 0.7)
        booth.burst('steam', LSF.baskets[i].x, LSF.boil.stove + LSF.boil.h, LSF.baskets[i].z, 6)
        toast('这勺粉倒掉了')
        return
      }
    }
    const i = z === 'bowl0' ? 0 : z === 'bowl1' ? 1 : active
    const s = slots[i]
    if (s.leave > 0 || s.enter < 1) return
    if (baskets.some(b => b.state === 'lift' && b.slot === i)) {
      toast('粉正倒进这碗')
      return
    }
    if (bowlEmpty(i)) {
      toast('碗是空的')
      return
    }
    for (let k = flyers.length - 1; k >= 0; k--) {
      if (flyers[k].slot !== i) continue
      flyers[k].mesh.removeFromParent()
      owned.splice(owned.indexOf(flyers[k].mesh), 1)
      flyers.splice(k, 1)
    }
    if (chiliHold > 0 && chiliSlot === i) {
      chiliHold = 0
      chiliQueue = 0
    }
    if (serveAfterLift === i) serveAfterLift = -1
    s.dump = true
    s.leave = 0.0001
    audio.play('plop', 0.7, 0.6)
    toast('倒掉了，重新做一碗')
  }

  /** 这碗的辣油算上正倒、排队的几勺。 */
  const chiliSoon = (i: number) =>
    Math.round(slots[i].bowl.chili) +
    (chiliHold > 0 && chiliHold < CHILI_POUR && chiliSlot === i ? 1 : 0) +
    (i === active ? chiliQueue : 0)
  const canChili = () => Math.round(slots[active].bowl.chili) + chiliQueue + (chiliHold > 0 ? 1 : 0) < 4

  /** 拿着现在的工具点这件东西会怎样（准星旁和触屏主键上显示；空串 = 现在点了没用）。 */
  function actOf(z: Zone): string {
    const bi = z === 'bowl0' ? 0 : z === 'bowl1' ? 1 : -1
    const ready = (i: number) => slots[i].leave === 0 && slots[i].enter >= 1
    if (tool === 'ladle') {
      if (z === 'soup') return '舀一勺'
      return bi >= 0 && ready(bi) ? '舀一勺' : ''
    }
    if (z === 'noodles') return baskets.some(b => b.state === 'idle') ? '下粉' : ''
    if (z === 'basket0' || z === 'basket1') {
      const b = baskets[z === 'basket1' ? 1 : 0]
      if (b.state === 'idle') return '下粉'
      return b.state === 'cook' && bowlFor(b) !== undefined ? '起锅' : ''
    }
    if (z === 'soup') return '拿汤勺'
    if (z === 'chili') return canChili() ? '浇一勺' : ''
    if (bi >= 0) {
      if (!ready(bi)) return ''
      if (bi !== active) return '选这碗'
      return slots[bi].bowl.noodles > 0 && host.orders().length ? '出餐' : ''
    }
    return have(active, z.slice(5) as ToppingId) < 3 ? '加一份' : ''
  }

  /** 可点表带上动作，动作变了才重传。 */
  function syncClicks(): void {
    const list: StallClick[] = clicks.list().map(c => ({...c, act: actOf(c.id as Zone)}))
    const sig = list.map(c => c.act).join('|')
    if (sig === clickSig) return
    clickSig = sig
    host.clicks?.(list)
  }

  function toolsFor(need: Tool | null): StallTool[] {
    return [
      {id: 'hand', text: TOOL_NAME.hand, icon: TOOL_ICONS.hand, key: 'Q', hot: need === 'hand' && tool !== 'hand'},
      {id: 'ladle', text: TOOL_NAME.ladle, icon: SAUCE_ICONS.soup, key: 'W', hot: need === 'ladle' && tool !== 'ladle'},
      {id: 'trash', text: '垃圾桶', icon: TOOL_ICONS.trash, key: '退格', instant: true},
    ]
  }

  // ── 每步 ──
  function fixedUpdate(dt: number): void {
    time += dt
    rawArm[0] = Math.max(0, rawArm[0] - dt)
    rawArm[1] = Math.max(0, rawArm[1] - dt)
    // 漏勺
    for (const b of baskets) {
      if (b.state === 'cook') {
        b.cook += dt
        const st = cookState(noodleDoneness(b.cook))
        if (st === 'ok' && !b.dinged) {
          b.dinged = true
          audio.play('clink', 0.55, 1.05)
        }
      } else if (b.state === 'lift') {
        const before = b.anim
        b.anim += dt
        if (before < 0.55 && b.anim >= 0.55) audio.play('drip', 0.5, 1.2)
        if (before < 0.75 && b.anim >= 0.75) audio.play('drip', 0.4, 0.9)
        if (before < 1.15 && b.anim >= 1.15) {
          // 倒进碗
          const s = slots[b.slot]
          s.bowl.noodles = b.doneness
          b.noodle.visible = false
          audio.play('plop', 1, 0.9)
          const p = LSF.slots[b.slot]
          booth.burst('steam', p.x, 0.08, p.z, 8)
          if (serveAfterLift === b.slot) {
            serveAfterLift = -1
            serve(b.slot)
          }
        }
        if (b.anim >= LIFT_T) {
          b.state = 'back'
          b.anim = 0
        }
      } else if (b.state === 'back') {
        b.anim += dt
        if (b.anim >= 0.35) b.state = 'idle'
      }
    }
    // 汤勺：舀（0–.3）→ 移到碗上（.3–.6）→ 倒（.6–.85）→ 回（.85–1.05）
    if (ladleT >= 0) {
      const before = ladleT
      ladleT += dt
      if (before < 0.6 && ladleT >= 0.6) audio.play('pour', 0.8)
      if (ladleT >= 0.6 && before < 0.85) {
        const k = (Math.min(ladleT, 0.85) - Math.max(before, 0.6)) / 0.25
        const s = slots[ladleSlot]
        s.bowl.soup = Math.min(1.3, s.bowl.soup + SOUP_PER_LADLE * k)
      }
      if (ladleT >= LADLE_T) {
        ladleT = -1
        smell = Math.min(1, smell + 0.05)
        if (ladleQueue > 0) {
          ladleQueue--
          scoop()
        }
      }
    }
    // 辣油
    if (chiliHold > 0) {
      const was = chiliHold
      chiliHold += dt
      if (was < CHILI_POUR && chiliHold >= CHILI_POUR) {
        const s = slots[chiliSlot]
        s.bowl.chili = Math.min(4, Math.round(s.bowl.chili) + 1)
        audio.play('drip', 0.6, 0.7)
      }
      if (chiliHold >= CHILI_DONE) {
        chiliHold = 0
        if (chiliQueue > 0) {
          chiliQueue--
          startChili()
        }
      }
    }
    // 料飞行
    for (let k = flyers.length - 1; k >= 0; k--) {
      const f = flyers[k]
      f.t += dt
      if (f.t >= FLY_T) {
        const s = slots[f.slot]
        s.bowl.toppings[f.id] = (s.bowl.toppings[f.id] ?? 0) + 1
        audio.play('plop', 0.35, 1.8)
        f.mesh.removeFromParent()
        owned.splice(owned.indexOf(f.mesh), 1)
        flyers.splice(k, 1)
      }
    }
    // 搅汤：键盘按住 R / 拿汤勺按住汤桶，勺子自己转；拖着画圈也算
    if (stirKey) stirBy(dt * 7)
    for (const p of presses.values()) {
      if (p.zone !== 'soup' || tool !== 'ladle' || p.moved) continue
      p.hold += dt
      if (p.hold >= STIR_HOLD) stirBy(dt * 7)
    }
    stirring =
      stirKey || [...presses.values()].some(p => p.zone === 'soup' && (p.angle !== null || p.hold >= STIR_HOLD))
    smell += ((stirring ? 1 : 0.35) - smell) * Math.min(1, dt * (stirring ? 0.6 : 0.08))
    // 碗进出场
    slots.forEach((s, i) => {
      if (s.leave > 0) {
        s.leave += dt / 0.45
        if (s.leave >= 1) {
          s.bowl = emptyBowl()
          s.seed += 13
          s.leave = 0
          s.enter = 0
          s.dump = false
          audio.play('bowl', 0.45, 1.25)
          if (active !== i && slots[active].bowl.noodles <= 0) active = i
        }
      } else if (s.enter < 1) s.enter = Math.min(1, s.enter + dt / 0.4)
    })
  }

  function stirBy(da: number): void {
    stirAngle += da
    stirAcc += Math.abs(da)
    smell = Math.min(1, smell + Math.abs(da) * 0.02)
    if (stirAcc > Math.PI) {
      stirAcc = 0
      audio.play('stir', 0.6)
      booth.smellBoost = Math.min(3, booth.smellBoost + 0.6)
      booth.burst('smell', LSF.soup.x + 0.08, LSF.soup.stove + LSF.soup.h + 0.1, LSF.soup.z + 0.08, 2)
    }
  }

  // ── 每帧展示 ──
  function update(dt: number): void {
    // 漏勺位置
    baskets.forEach((b, i) => {
      const obj = booth.baskets[i],
        rest = booth.basketRest[i]
      const d = noodleDoneness(b.cook)
      if (b.state === 'cook') {
        obj.position.copy(rest)
        obj.position.y += Math.sin(time * 5 + i) * 0.003
        obj.rotation.set(0, 0, 0)
        b.noodleMat.color.setHex(d < COOK_OK[0] ? 0xf7f4ec : d <= COOK_OK[1] ? 0xf1e4c2 : 0xe2d0a6)
      } else if (b.state === 'lift') {
        const p = LSF.slots[b.slot]
        const t = b.anim
        // 起（0–.35）、抖水（.35–.75）、移过去（.75–1.05）、倒（1.05–1.3）、停（1.3–1.55）
        const up = ease(clamp01(t / 0.35))
        const move = ease(clamp01((t - 0.75) / 0.3))
        const tip = ease(clamp01((t - 1.0) / 0.25)) * (1 - ease(clamp01((t - 1.3) / 0.25)))
        const shake = t > 0.35 && t < 0.75 ? Math.sin((t - 0.35) * 60) * 0.012 * (1 - (t - 0.35) / 0.4) : 0
        tmp.set(rest.x, rest.y + up * 0.22, rest.z).lerp(tmp2.set(p.x, 0.17, p.z - 0.01), move)
        obj.position.copy(tmp)
        obj.position.y += shake
        obj.rotation.set(-tip * 1.9, 0, 0)
        if (t > 0.35 && t < 0.8) {
          // 沥下来的水
          drips.spawn({
            pos: {
              x: obj.position.x + drips.sym() * 0.04,
              y: obj.position.y - 0.01,
              z: obj.position.z + drips.sym() * 0.04,
            },
            vel: {x: 0, y: -0.2, z: 0},
            life: 0.35,
            size0: 0.008,
            size1: 0.005,
            color: dripCol,
            alpha: 0.7,
            drag: 0,
            buoy: -6,
            windy: 0,
          })
        }
      } else if (b.state === 'back') {
        const k = ease(clamp01(b.anim / 0.35))
        obj.position.lerp(rest, k)
        obj.rotation.x *= 1 - k
      } else {
        obj.position.copy(rest)
        obj.rotation.set(0, 0, 0)
      }
      // 熟度圈
      b.ring.visible = b.state === 'cook'
      if (b.ring.visible) {
        const st = cookState(d)
        b.ringMat.uniforms.uProg.value = Math.min(1, d / COOK_OK[1])
        ;(b.ringMat.uniforms.uCol.value as THREE.Color).setHex(
          st === 'raw' ? (d > 0.6 ? 0xf2c46d : 0xffffff) : st === 'ok' ? 0x7fd8b0 : 0xff6a5a,
        )
        b.ringMat.uniforms.uAlpha.value =
          st === 'ok' ? 0.75 + 0.25 * Math.sin(time * 9) : st === 'soft' ? 0.6 + 0.4 * Math.sin(time * 16) : 0.7
      }
    })
    // 碗
    slots.forEach((s, i) => {
      const p = LSF.slots[i]
      const key = `${s.seed}|${s.bowl.noodles > 0 ? Math.round(s.bowl.noodles * 4) : 0}|${Math.round(s.bowl.soup * 12)}|${Math.round(s.bowl.chili * 4)}|${TOPPINGS.map(t => s.bowl.toppings[t] ?? 0).join('')}`
      if (key !== s.key) {
        s.key = key
        s.mesh.geometry.dispose()
        s.mesh.geometry = buildBowlGeometry(s.bowl, s.seed, false)
      }
      s.mesh.rotation.x = 0
      if (s.leave > 0) {
        const k = ease(s.leave)
        if (s.dump) {
          s.mesh.position.set(p.x - k * 0.04, 0.06 * Math.sin(k * Math.PI) - k * k * 0.32, p.z - k * 0.34)
          s.mesh.rotation.x = -k * 1.6
        } else s.mesh.position.set(p.x, k * 0.08, p.z + k * 0.55)
        s.mesh.scale.setScalar(1 - k * 0.3)
      } else if (s.enter < 1) {
        const k = ease(s.enter)
        s.mesh.position.set(lerp(LSF.bowlStack.x, p.x, k), 0.09 * Math.sin(k * Math.PI), lerp(LSF.bowlStack.z, p.z, k))
        s.mesh.scale.setScalar(1)
      } else {
        const drag = [...presses.values()].find(pr => pr.zone === (i ? 'bowl1' : 'bowl0') && pr.drag)
        if (drag?.drag) s.mesh.position.set(drag.drag.x, 0.03, drag.drag.z)
        else s.mesh.position.set(p.x, 0, p.z)
        s.mesh.scale.setScalar(1)
      }
    })
    const am = slots[active].mesh.position
    mark.position.set(am.x, 0.002, am.z)
    mark.visible = slots[active].leave === 0
    markMat.opacity = 0.35 + 0.2 * Math.sin(time * 3)
    // 料飞行（抛物线）
    for (const f of flyers) {
      const k = f.t / FLY_T
      const p = slots[f.slot].mesh.position
      f.mesh.position.lerpVectors(f.from, tmp.set(p.x, 0.06, p.z), ease(k))
      f.mesh.position.y += Math.sin(k * Math.PI) * 0.12
      f.mesh.rotation.y = k * 3
    }
    // 汤勺
    const L = booth.ladle,
      LR = booth.ladleRest
    stream.visible = false
    if (ladleT >= 0) {
      const p = LSF.slots[ladleSlot]
      const t = ladleT
      const dip = Math.sin(clamp01(t / 0.3) * Math.PI) * 0.06
      const move = ease(clamp01((t - 0.3) / 0.3)) * (1 - ease(clamp01((t - 0.85) / 0.2)))
      const tip = ease(clamp01((t - 0.6) / 0.08)) * (1 - ease(clamp01((t - 0.82) / 0.08)))
      tmp.copy(LR).lerp(tmp2.set(p.x - 0.05, 0.2, p.z + 0.01), move)
      tmp.y -= dip
      L.position.copy(tmp)
      L.rotation.set(0, 0, tip * 1.2)
      if (tip > 0.4) {
        stream.visible = true
        soupMat.color.setHex(0x9a3c14)
        stream.position.set(L.position.x + 0.035, L.position.y + 0.01, L.position.z)
        stream.scale.set(1, Math.max(0.02, L.position.y - 0.05), 1)
      }
    } else if (stirring) {
      L.position.set(LSF.soup.x + Math.cos(stirAngle) * 0.07, LR.y + 0.02, LSF.soup.z + Math.sin(stirAngle) * 0.07)
      L.rotation.set(0, -stirAngle, 0)
    } else if (tool === 'ladle') {
      L.position.lerp(tmp.set(LR.x, LR.y + 0.07, LR.z), Math.min(1, dt * 10))
      L.rotation.set(0, 0, 0.25 + Math.sin(time * 2.4) * 0.04)
    } else {
      L.position.lerp(LR, Math.min(1, dt * 10))
      L.rotation.set(0, 0, 0)
    }
    // 辣油勺
    const C = booth.chiliSpoon,
      CR = booth.chiliSpoonRest
    if (chiliHold > 0) {
      const p = LSF.slots[chiliSlot]
      const h = chiliHold
      const k =
        h < CHILI_IN
          ? ease(h / CHILI_IN)
          : h < CHILI_OUT
            ? 1
            : ease(clamp01(1 - (h - CHILI_OUT) / (CHILI_DONE - CHILI_OUT)))
      C.position.copy(CR).lerp(tmp.set(p.x - 0.03, 0.16, p.z), k)
      C.rotation.set(0, 0, k * 1.1)
      if (h >= CHILI_IN && h < CHILI_OUT) {
        stream.visible = true
        soupMat.color.setHex(0xb3200c)
        stream.position.set(C.position.x + 0.012, C.position.y + 0.004, C.position.z)
        stream.scale.set(0.5, Math.max(0.02, C.position.y - 0.06), 0.5)
        if (drips.rnd() < dt * 14)
          drips.spawn({
            pos: {x: p.x + drips.sym() * 0.025, y: 0.07, z: p.z + drips.sym() * 0.025},
            vel: {x: 0, y: 0.05, z: 0},
            life: 0.4,
            size0: 0.012,
            size1: 0.02,
            color: chiliCol,
            alpha: 0.6,
            drag: 3,
            buoy: 0,
            windy: 0,
          })
      }
    } else {
      C.position.lerp(CR, Math.min(1, dt * 10))
      C.rotation.set(0, 0, 0)
    }
    // 声音
    const cooking = baskets.filter(b => b.state === 'cook').length
    audio.loop('boil', 0.35 + cooking * 0.3)
    drips.update(dt, still, time)
    // 面板
    const orders = host.orders()
    const tgt = targetOrder()
    const views: TicketView[] = orders.map(o => ({
      id: o.id,
      label: o.label,
      price: o.price,
      chips: o === tgt ? chipsFor(o.spec, slots[active].bowl) : [],
      patience: patienceOf(o),
    }))
    panel.render(views, tgt?.id ?? '')
    const s = slots[active]
    panel.setServe(!!tgt && s.bowl.noodles > 0 && s.leave === 0, tgt?.price ?? null)
    const st = stepFor(tgt, s.bowl)
    panel.setHint(st.hint)
    const sig = st.marks.map(m => `${m.id}:${m.text}:${m.key ?? ''}`).join('|')
    if (sig !== markSig) {
      markSig = sig
      host.marks?.(st.marks)
      host.hot?.(st.marks[0]?.id ?? null)
    }
    syncClicks()
    host.tools?.(toolsFor(st.need), tool)
    // 拇指键只在字、亮、暗变了才交给底座（图标跟着字走）
    const th = thumbPad()
    const ps = `${th.text}${th.hot ? 1 : 0}${th.dim ? 1 : 0}`
    if (ps !== padSig) {
      padSig = ps
      host.pads?.({thumb: th})
    }
    // 教学单：引导卡跟着这一步走
    const g = tutor && tgt && st.n ? GUIDE[st.n] : null
    host.guide?.(
      g
        ? {
            step: st.n,
            of: 6,
            title: g.title,
            text: g.text(host.touch()),
            target: st.marks[0]?.id,
            key: host.touch() ? undefined : g.key,
          }
        : null,
    )
    host.calm?.(tutor && !!tgt)
  }

  function patienceOf(o: StallOrder): number {
    const waited = (performance.now() - o.placedAt) / 1000
    return o.patience > 0 ? 1 - waited / o.patience : 1
  }

  /** 当前碗里某样料的勺数（含正在飞过去的）。 */
  function have(slot: number, t: ToppingId): number {
    return (slots[slot].bowl.toppings[t] ?? 0) + flyers.filter(f => f.slot === slot && f.id === t).length
  }

  /** 这碗按单做齐了（粉、汤、料、辣）。 */
  function bowlReady(spec: LsfSpec, slot: number): boolean {
    const b = slots[slot].bowl
    return (
      b.noodles > 0 &&
      b.soup >= 0.78 &&
      TOPPINGS.every(t => have(slot, t) >= spec.want[t]) &&
      b.chili >= spec.spice - 0.3
    )
  }

  const MARK_LIFT: Record<string, number> = {
    noodles: 0.15,
    basket: 0.17,
    soup: 0.07,
    chili: 0.17,
    bowl: 0.12,
    tray: 0.1,
  }
  const mk = (id: Zone, text: string, key?: string): StallMark =>
    clicks.mark(id, text, key, MARK_LIFT[id.replace(/[0-9]|:.*$/g, '')] ?? 0.08)
  const basketId = (b: Basket): Zone => (baskets.indexOf(b) ? 'basket1' : 'basket0')

  interface Step {
    hint: string
    marks: StallMark[]
    /** 教学单第几步（1 下粉、2 舀汤、3 加料、4 辣油、5 起锅、6 出餐；0 没单）。 */
    n: number
    /** 这一步该拿的工具（物品栏里它发光）。 */
    need: Tool
  }

  /** 这一步：一行提示 + 台面上要点的东西（标注 + 光圈跳，第一个最亮）+ 该拿的工具。 */
  function stepFor(o: StallOrder<LsfSpec> | undefined, b: BowlContents): Step {
    const touch = host.touch()
    // 拿着汤勺但这一步要用手：提示先换手
    const hand = (hint: string) => (tool === 'hand' ? hint : `${touch ? '换回手' : '按 Q 换回手'}，${hint}`)
    // 别的漏勺里的粉快烂了：先救粉
    const soft = baskets.find(x => x.state === 'cook' && cookState(noodleDoneness(x.cook)) === 'soft')
    if (soft) return {hint: hand('粉要烂了！快起锅'), marks: [mk(basketId(soft), '快起锅', '空格')], n: 5, need: 'hand'}
    if (!o)
      return {
        hint: stirring
          ? '味飘出去了，等客人闻着来'
          : tool === 'ladle'
            ? `没客人？对准汤桶${touch ? '按住右下键' : '按住'}搅一搅，味飘得更远`
            : '没客人？拿汤勺搅一搅汤，味飘得更远',
        marks: [mk('soup', '搅一搅', '按住 R')],
        n: 0,
        need: 'ladle',
      }
    const cooking = baskets.find(x => x.state === 'cook')
    let wait = ''
    if (b.noodles <= 0 && !baskets.some(x => x.state === 'lift' && x.slot === active)) {
      if (!cooking) return {hint: hand('抓一把粉下锅'), marks: [mk('noodles', '下粉', '空格')], n: 1, need: 'hand'}
      if (cookState(noodleDoneness(cooking.cook)) === 'ok')
        return {hint: hand('粉好了，起锅倒进碗'), marks: [mk(basketId(cooking), '起锅', '空格')], n: 5, need: 'hand'}
      wait = '粉在烫，先'
    }
    if (soupSoon(active) < 0.78)
      return tool === 'ladle'
        ? {hint: `${wait}点汤桶舀汤，三勺正好`, marks: [mk('soup', '舀汤')], n: 2, need: 'ladle'}
        : {hint: `${wait}拿汤勺舀汤，三勺正好`, marks: [mk('soup', '拿汤勺', 'W')], n: 2, need: 'ladle'}
    const miss = TOPPINGS.filter(t => have(active, t) < o.spec.want[t])
    if (miss.length)
      return {
        hint: hand(`${wait}加${miss.map(t => TOPPING_NAME[t]).join('、')}`),
        marks: miss.map(t => mk(`tray:${t}`, TOPPING_NAME[t], String(TOPPINGS.indexOf(t) + 1))),
        n: 3,
        need: 'hand',
      }
    if (chiliSoon(active) < o.spec.spice - 0.3)
      return {
        hint: hand(`${wait}${SPICE_NAME[o.spec.spice]}：辣油 ${Math.round(b.chili)}/${o.spec.spice} 勺`),
        marks: [mk('chili', '浇一勺', 'E')],
        n: 4,
        need: 'hand',
      }
    if (wait && cooking)
      return {hint: '粉在烫，圈变绿就起锅', marks: [mk(basketId(cooking), '等变绿')], n: 5, need: 'hand'}
    return {hint: hand('好了，出餐'), marks: [mk(active ? 'bowl1' : 'bowl0', '出餐', 'Enter')], n: 6, need: 'hand'}
  }

  type ThumbAct =
    | {kind: 'lift'; i: number; ready: boolean; soft: boolean}
    | {kind: 'serve'; ready: boolean}
    | {kind: 'grab'; need: boolean}

  /** 拇指键（空格）此刻干什么：救粉 > 出做好的碗 > 还差粉就下粉 > 等粉 > 出餐 > 下粉。 */
  function thumbAct(): ThumbAct {
    const doneness = (b: Basket) => cookState(noodleDoneness(b.cook))
    let i = baskets.findIndex(b => b.state === 'cook' && doneness(b) === 'soft')
    if (i < 0) i = baskets.findIndex(b => b.state === 'cook' && doneness(b) === 'ok')
    if (i >= 0) return {kind: 'lift', i, ready: true, soft: doneness(baskets[i]) === 'soft'}
    const o = targetOrder()
    const s = slots[active]
    if (o && s.leave === 0 && s.enter >= 1 && bowlReady(o.spec, active)) return {kind: 'serve', ready: true}
    const cooking = baskets.filter(b => b.state === 'cook').length
    const lifting = baskets.filter(b => b.state === 'lift').length
    const filled = slots.filter(x => x.bowl.noodles > 0 && x.leave === 0).length
    const free = slots.filter(
      (x, k) => x.bowl.noodles <= 0 && x.leave === 0 && !baskets.some(b => b.state === 'lift' && b.slot === k),
    ).length
    const need = host.orders().length > filled + cooking + lifting
    if (need && free > cooking && baskets.some(b => b.state === 'idle')) return {kind: 'grab', need: true}
    if (cooking) return {kind: 'lift', i: baskets.findIndex(b => b.state === 'cook'), ready: false, soft: false}
    if (s.bowl.noodles > 0 && s.leave === 0) return {kind: 'serve', ready: false}
    return {kind: 'grab', need: false}
  }

  function thumb(): void {
    const a = thumbAct()
    if (a.kind === 'lift') {
      if (a.ready) liftBasket(a.i)
      else toast('粉还生，圈变绿再起锅')
    } else if (a.kind === 'serve') serve(active)
    else grabNoodles()
  }

  function thumbPad(): StallPad {
    const a = thumbAct()
    const base = {code: 'Space', key: '空格'}
    if (a.kind === 'lift')
      return a.ready
        ? {...base, text: a.soft ? '快起锅' : '起锅', icon: ACT_ICONS.lift, hot: true}
        : {...base, text: '烫粉中', icon: ACT_ICONS.lift, dim: true}
    if (a.kind === 'serve') return {...base, text: '出餐', icon: ACT_ICONS.serve, hot: a.ready}
    return {...base, text: '下粉', icon: ACT_ICONS.grab, hot: a.need}
  }

  // ── 指针 ──
  function onPointer(e: StallPointer) {
    if (e.type === 'down') {
      // 没点到东西：交给底座（桌面锁鼠标转头，触屏拖动环顾）
      const zone = zones.pick(e.ray.ray)?.id
      if (!zone) return false
      presses.set(e.id, {zone, x: e.x, y: e.y, moved: false, angle: null, drag: null, hold: 0})
      return true
    }
    const pr = presses.get(e.id)
    if (!pr) return
    if (e.type === 'move') {
      if (!pr.moved && Math.hypot(e.x - pr.x, e.y - pr.y) > 10) pr.moved = true
      if (!pr.moved) return
      if (pr.zone === 'soup' && tool === 'ladle') {
        const p = zones.onPlane(e.ray.ray, LSF.soup.stove + LSF.soup.h, tmp)
        if (p) {
          const a = Math.atan2(p.z - LSF.soup.z, p.x - LSF.soup.x)
          if (pr.angle !== null) {
            let da = a - pr.angle
            if (da > Math.PI) da -= Math.PI * 2
            if (da < -Math.PI) da += Math.PI * 2
            stirBy(da)
          }
          pr.angle = a
        }
      } else if ((pr.zone === 'bowl0' || pr.zone === 'bowl1') && tool === 'hand') {
        const i = pr.zone === 'bowl1' ? 1 : 0
        if (slots[i].leave === 0 && slots[i].enter >= 1) {
          const p = zones.onPlane(e.ray.ray, 0.03, new THREE.Vector3())
          if (p) pr.drag = p
          setActive(i)
        }
      }
      return
    }
    presses.delete(e.id)
    if (e.type === 'cancel') return
    if (pr.drag) {
      const i = pr.zone === 'bowl1' ? 1 : 0
      if (pr.drag.z > SERVE_Z) serve(i)
      return
    }
    if (pr.zone === 'soup' && (pr.moved || pr.hold >= STIR_HOLD)) return
    if (pr.moved) return
    tap(pr.zone)
  }

  /** 点一下：拿什么工具就按什么工具处理。 */
  function tap(zone: Zone | null): void {
    if (!zone) return
    const bi = zone === 'bowl0' ? 0 : zone === 'bowl1' ? 1 : -1
    if (tool === 'ladle') {
      if (bi >= 0) setActive(bi)
      if (zone === 'soup' || bi >= 0) scoop()
      else toast(host.touch() ? '拿着汤勺呢：在下面换回手' : '拿着汤勺呢：按 Q 换回手')
      return
    }
    if (zone === 'noodles') grabNoodles()
    else if (zone === 'basket0' || zone === 'basket1') liftBasket(zone === 'basket1' ? 1 : 0)
    else if (zone === 'soup') setTool('ladle')
    else if (zone === 'chili') startChili()
    else if (bi >= 0) {
      if (bi !== active) setActive(bi)
      else serve(bi)
    } else if (zone.startsWith('tray:')) addTopping(zone.slice(5) as ToppingId)
  }

  /** 浇一勺辣油进当前碗；正倒着就排队，一碗最多 4 勺。 */
  function startChili(): void {
    const s = slots[active]
    if (Math.round(s.bowl.chili) + chiliQueue + (chiliHold > 0 ? 1 : 0) >= 4) {
      toast('够辣了，再辣客人受不了')
      return
    }
    if (chiliHold > 0) {
      chiliQueue++
      return
    }
    chiliHold = 0.0001
    chiliSlot = active
    audio.play('clink', 0.3, 2)
  }

  /** 按着的键：一次性的动作不吃键盘连发。 */
  const held = new Set<string>()
  function onKey(code: string, down: boolean): boolean {
    if (code === 'KeyR') {
      stirKey = down
      return true
    }
    const mine = /^(Digit[1-6]|KeyQ|KeyW|KeyE|Backspace|Space|Tab|Enter|NumpadEnter)$/.test(code)
    if (!down) {
      held.delete(code)
      return mine
    }
    if (!mine) return false
    if (held.has(code)) return true
    held.add(code)
    const t = TOOL_KEY[code]
    if (t) onTool(t)
    else if (code === 'KeyE') startChili()
    else if (code === 'Space') thumb()
    else if (code === 'Tab') setActive(1 - active)
    else if (code === 'Enter' || code === 'NumpadEnter') serve(active)
    else addTopping(TOPPINGS[Number(code.slice(5)) - 1])
    return true
  }

  const bench: StallWorkbench & {aura(): number} = {
    fixedUpdate,
    update,
    onPointer,
    onKey,
    onTool,
    onCancel(id) {
      if (target === id) target = ''
    },
    aura: () => smell,
    dispose() {
      audio.dispose()
      panel.dispose()
      host.tools?.([], null)
      host.guide?.(null)
      host.calm?.(false)
      host.clicks?.([])
      host.marks?.([])
      host.hot?.(null)
      host.pads?.({})
      clicks.dispose()
      for (const o of owned) o.removeFromParent()
      for (const s of slots) s.mesh.geometry.dispose()
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
      drips.dispose()
      baskets.forEach((_, i) => {
        booth.baskets[i].position.copy(booth.basketRest[i])
        booth.baskets[i].rotation.set(0, 0, 0)
      })
      booth.ladle.position.copy(booth.ladleRest)
      booth.ladle.rotation.set(0, 0, 0)
      booth.chiliSpoon.position.copy(booth.chiliSpoonRest)
      booth.chiliSpoon.rotation.set(0, 0, 0)
    },
  }
  return bench
}

/** 教学单引导卡：每步一句「怎么做」，桌面写键位，触屏写点哪里。 */
const GUIDE: Record<number, {title: string; text: (touch: boolean) => string; key?: string}> = {
  1: {
    title: '下粉',
    text: t => `圆圈对准米粉筐，${t ? '按右下圆键' : '点左键'}抓一把粉进漏勺。粉要烫一会儿，这时先去舀汤`,
    key: '左键',
  },
  2: {
    title: '舀汤',
    text: t =>
      `${t ? '在下面物品栏拿汤勺' : '按 W 拿汤勺'}，对准汤桶点三下，三勺正好；${t ? '对准汤桶按住右下键' : '按住不放'}是搅汤，味飘得更远`,
    key: 'W',
  },
  3: {
    title: '加料',
    text: t => `${t ? '换回手' : '按 Q 换回手'}，看小票要什么，对准料盆点一下加一份，连点连加`,
    key: '1–6',
  },
  4: {title: '辣油', text: () => '对准辣油罐点一下浇一勺：微辣 1、中辣 2、特辣 3，小票上数着勺数', key: 'E'},
  5: {
    title: '起锅',
    text: () => '漏勺上的圈变绿就是烫好了，对准漏勺点一下，粉倒进碗；圈变红就烫烂了',
    key: '空格',
  },
  6: {title: '出餐', text: t => `做齐了，对准碗点一下出餐${t ? '' : '，或按 Enter'}，客人付钱`, key: 'Enter'},
}

/** 当前单的进度小签：粉、汤、料、辣（做对绿，做错红）。 */
export function chipsFor(spec: LsfSpec, b: BowlContents): TicketChip[] {
  const st = b.noodles > 0 ? cookState(b.noodles) : null
  const chips: TicketChip[] = [{text: '粉', state: st === null ? undefined : st === 'ok' ? 'done' : 'bad'}]
  chips.push({text: '汤', state: b.soup > SOUP_FULL ? 'bad' : b.soup >= 0.78 ? 'done' : undefined})
  let bad = false,
    all = true
  for (const t of TOPPINGS) {
    const g = b.toppings[t] ?? 0
    if (spec.want[t] === 0 && g > 0) bad = true
    if (g < spec.want[t]) all = false
  }
  chips.push({text: '料', state: bad ? 'bad' : all ? 'done' : undefined})
  // 辣度按勺数：「中辣 1/2」一眼看出还差几勺
  const spoons = Math.round(b.chili)
  chips.push({
    text: spec.spice ? `${SPICE_NAME[spec.spice]} ${spoons}/${spec.spice}` : SPICE_NAME[0],
    state: spoons > spec.spice ? 'bad' : spoons === spec.spice && (spec.spice > 0 || b.soup > 0) ? 'done' : undefined,
  })
  return chips
}

/** 一把米粉：一团白色细条。 */
function noodleBundle(): THREE.BufferGeometry {
  const m = new Mesher()
  m.ball(0.046, 0xffffff, [0, 0.03, 0], 1, {scale: [1, 0.55, 1], keepColor: true})
  for (let i = 0; i < 9; i++) {
    const a = hash01(i * 2.3) * Math.PI * 2,
      r = 0.02 + hash01(i * 4.1) * 0.022
    const y = 0.045 + hash01(i * 5.7) * 0.02
    m.rod(
      [Math.cos(a) * r, y, Math.sin(a) * r],
      [Math.cos(a + 1.4) * r, y + 0.006, Math.sin(a + 1.4) * r],
      0.004,
      0xffffff,
      4,
    )
  }
  return m.build()
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}
function ease(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
