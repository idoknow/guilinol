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
import {createStallAudio} from '../luosifen/kit/audio'
import {Clickables} from '../luosifen/kit/clickables'
import {HitZones} from '../luosifen/kit/hit'
import {Puffs} from '../luosifen/kit/puffs'
import {ICON_PLATE, type TicketChip, TicketPanel, type TicketView} from '../luosifen/kit/tickets'
import {TOOL_ICONS as HAND_ICONS} from '../luosifen/kit/tool-icons'
import type {BbqBooth} from './booth'
import {ACT_ICONS, ITEM_ICONS, TOOL_ICONS} from './icons'
import {BBQ, ITEM, ITEMS, type ItemId, rackCell, slotX} from './layout'
import type {Skewer} from './skewer'
import {
  type BbqSpec,
  type GrillSkewer,
  HEAT,
  SPICE_NAME,
  type SideState,
  cookLook,
  cookSkewer,
  flip,
  freshSkewer,
  remarkOf,
  scorePlate,
  sideState,
  skewerState,
  slotHeat,
  stepHeat,
} from './sim'

/**
 * 烧烤工作台：一条炭槽同时管好几串。先在底中物品栏拿工具，再用屏幕正中的圆圈对准串点（连点连做）：
 *
 *   手      点串 = 装盘（拖串 = 换位置 / 拖进盘子 / 拖出台面扔掉）
 *   夹子    点串 = 翻面（签把那头两个小点 = 两面火候：白生、黄欠、绿好、橙过、红焦）
 *   油刷    点串 = 刷朝上那面，翻下去油滴进炭里窜火，熟得快
 *   孜然 / 辣椒面   点串撒一次，按着扫过一排连着撒
 *   垃圾桶  点了直接扔：圆圈对着的串，没对着就扔焦串
 *
 * 不分工具：点冷柜 = 拿一串上架（自动放到最旺的空位）；按住炭火 / 扇子 = 扇火（炭越旺烤得越快，也越容易焦）；
 * 点盘子 = 出餐（按单从盘里挑最好的那几串，多出来的留给下一单）；点调料罐 = 拿起 / 放下那件工具。
 *
 * 桌面快捷键：Q 手、W 夹子、E 油刷、R 孜然、T 辣椒面、退格 扔掉；1–8 八样串直接上架；Enter 出餐；
 * 空格（触屏是右下主键、圆圈没对着东西时）= 这一步的主操作：救快焦的串、刷 / 撒一排、装盘、翻面、出餐、
 * 扔焦串、上缺的串，没别的事就按住扇火。触屏不显示快捷键。每次开摊的第一单是教学单，左列引导卡一步步带。
 */

/** 调料罐：点它拿起 / 放下对应工具。 */
type Jar = 'oil' | 'cumin' | 'chili'
/** 拿在手上的工具（垃圾桶点了直接扔，不拿在手上）。 */
type Tool = 'hand' | 'tongs' | Jar
type Zone = `rack:${number}` | `slot:${number}` | 'fan' | 'coals' | Jar | 'plate'

interface Live {
  sim: GrillSkewer
  view: Skewer
  /** 在第几个串位；-1 = 在盘里。 */
  slot: number
  /** 飞行动画：起点、进度（≥1 落定）。 */
  from: THREE.Vector3
  fly: number
  /** 翻面动画 0..1（1 = 落定）。 */
  turn: number
  /** 撒料冷却（秒）。 */
  cool: number
  /** 这面刚好时叮过了没有。 */
  dinged: [boolean, boolean]
  smokeAcc: number
  dripAcc: number
  /** 被拖着。 */
  held: boolean
  /** 扔掉：往外落、缩小，到 1 移除。 */
  gone: number
}

interface Press {
  zone: Zone | null
  x: number
  y: number
  moved: boolean
  /** 拖串：串当前的台面坐标。 */
  drag: THREE.Vector3 | null
  live: Live | null
  /** 拿着工具扫过的串（一下只算一次）。 */
  swept: Set<Live>
}

const FLY_T = 0.28
const TURN_T = 0.2
const PLATE_MAX = 12
const DOT: Record<SideState, number> = {raw: 0xf2efe8, under: 0xf2c46d, ok: 0x7fd8b0, over: 0xff9a3c, burnt: 0xff4a3a}
const TOOL_NAME: Record<Tool, string> = {hand: '手', tongs: '夹子', oil: '油刷', cumin: '孜然', chili: '辣椒面'}
const TOOLS: readonly Tool[] = ['hand', 'tongs', 'oil', 'cumin', 'chili']
const TOOL_KEY: Record<string, Tool | 'trash'> = {
  KeyQ: 'hand',
  KeyW: 'tongs',
  KeyE: 'oil',
  KeyR: 'cumin',
  KeyT: 'chili',
  Backspace: 'trash',
}
const TOOL_CAP: Record<Tool, string> = {hand: 'Q', tongs: 'W', oil: 'E', cumin: 'R', chili: 'T'}
const TOOL_ICON: Record<Tool, string> = {
  hand: HAND_ICONS.hand,
  tongs: HAND_ICONS.tongs,
  oil: TOOL_ICONS.oil,
  cumin: TOOL_ICONS.cumin,
  chili: TOOL_ICONS.chili,
}
const isJar = (t: Tool): t is Jar => t === 'oil' || t === 'cumin' || t === 'chili'
const SHORT = (id: ItemId) => ITEM[id].name.replace(/串|片$/, '')
const fanQ = new THREE.Quaternion()
const fanSwing = new THREE.Quaternion()
/** 扇子自身的 x 轴：绕它转 = 扇面朝炭火那边一下下扇。 */
const fanAxis = new THREE.Vector3(1, 0, 0)

export interface BbqBench extends StallWorkbench {
  aura(): number
  /** 调试页和无头验收用：架上、盘里每串的状态。 */
  debug(): {slot: number; id: ItemId; sides: [number, number]; down: 0 | 1; turning: boolean}[]
}

export function openBbqBench(host: StallHost<BbqSpec>, booth: BbqBooth): BbqBench {
  const counter = booth.counter
  const audio = createStallAudio()
  const owned: THREE.Object3D[] = []
  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.Material[] = []
  const add = <T extends THREE.Object3D>(o: T): T => {
    counter.add(o)
    owned.push(o)
    return o
  }
  const G = BBQ.grill

  // ── 点击区 ──
  const zones = new HitZones<Zone>(counter)
  ITEMS.forEach((_, k) => {
    const c = rackCell(k)
    zones.add(`rack:${k}`, [c.x, 0.04, c.z], [c.w, 0.1, c.d])
  })
  for (let i = 0; i < BBQ.slots; i++) zones.add(`slot:${i}`, [slotX(i), G.y + 0.01, G.z + 0.02], [0.085, 0.07, 0.34], 1)
  zones.add('fan', [BBQ.fan.x, 0.1, BBQ.fan.z], [0.1, 0.22, 0.28], 1)
  zones.add('coals', [(G.x0 + G.x1) / 2, G.y - 0.03, G.z], [G.x1 - G.x0 + 0.06, 0.1, G.d + 0.04])
  zones.add('oil', [BBQ.oil.x, 0.06, BBQ.oil.z], [0.11, 0.14, 0.11], 1)
  zones.add('cumin', [BBQ.cumin.x, 0.06, BBQ.cumin.z], [0.09, 0.14, 0.09], 1)
  zones.add('chili', [BBQ.chili.x, 0.06, BBQ.chili.z], [0.09, 0.14, 0.09], 1)
  zones.add('plate', [BBQ.plate.x, 0.03, BBQ.plate.z], [0.22, 0.08, 0.17])

  // ── 能点的东西（光圈 + 准星名字 + 这一步的标注）。串位只在上面有串时登记 ──
  const clicks = new Clickables<Zone>(counter, zones)
  clicks.set([
    ...ITEMS.map((id, k) => {
      const c = rackCell(k)
      return {
        id: `rack:${k}` as Zone,
        text: ITEM[id].name,
        key: String(k + 1),
        r: Math.min(c.w, c.d) * 0.46,
        at: [c.x, 0.07, c.z] as const,
      }
    }),
    ...[...Array(BBQ.slots).keys()].map(i => ({
      id: `slot:${i}` as Zone,
      text: '串',
      r: 0.045,
      at: [slotX(i), G.y + 0.014, G.z] as const,
    })),
    {id: 'fan', text: '扇子', r: 0.09, at: [BBQ.fan.x, 0.004, BBQ.fan.z]},
    {id: 'oil', text: '油刷', key: 'E', r: 0.06, at: [BBQ.oil.x, 0.004, BBQ.oil.z]},
    {id: 'cumin', text: '孜然', key: 'R', r: 0.05, at: [BBQ.cumin.x, 0.004, BBQ.cumin.z]},
    {id: 'chili', text: '辣椒面', key: 'T', r: 0.05, at: [BBQ.chili.x, 0.004, BBQ.chili.z]},
    {id: 'plate', text: '出餐', key: 'Enter', r: 0.12, at: [BBQ.plate.x, 0.004, BBQ.plate.z]},
  ])
  let clickSig = ''
  /** 底座的可点表：空串位不登记（免得空架子上一排光圈），有串的写上串名；每件带上「拿着现在的工具点它会怎样」。 */
  function clickList(): StallClick[] {
    return clicks.list().flatMap(c => {
      const act = actOf(c.id as Zone)
      if (!c.id.startsWith('slot:')) return [{...c, act}]
      const l = bySlot[Number(c.id.slice(5))]
      return l ? [{...c, text: ITEM[l.sim.id].name, act}] : []
    })
  }

  // ── 两面火候小点（签把那头），一个 InstancedMesh ──
  const dotGeo = new THREE.CircleGeometry(0.011, 14).rotateX(-Math.PI / 2)
  const dotMat = new THREE.MeshBasicMaterial({transparent: true, depthWrite: false})
  geos.push(dotGeo)
  mats.push(dotMat)
  const dots = add(new THREE.InstancedMesh(dotGeo, dotMat, BBQ.slots * 2))
  dots.renderOrder = 4
  dots.frustumCulled = false
  const dotM = new THREE.Matrix4()
  const dotC = new THREE.Color()

  // ── 选中工具的标记圈 ──
  const markGeo = new THREE.RingGeometry(0.052, 0.062, 32).rotateX(-Math.PI / 2)
  const markMat = new THREE.MeshBasicMaterial({color: 0xfff1d6, transparent: true, opacity: 0.6, depthWrite: false})
  geos.push(markGeo)
  mats.push(markMat)
  const mark = add(new THREE.Mesh(markGeo, markMat))
  mark.visible = false

  // ── 撒料的粉 ──
  const grains = new Puffs(60, 'soft', {seed: 53, name: 'bbq-grains'})
  add(grains.mesh)
  const cuminCol = new THREE.Color(0x8a6a34)
  const chiliCol = new THREE.Color(0xc0280c)
  const oilCol = new THREE.Color(0xffd27a)
  const still = new THREE.Vector3()

  // ── 状态 ──
  const lives: Live[] = []
  const bySlot: (Live | null)[] = new Array(BBQ.slots).fill(null)
  const plate: Live[] = []
  let tool: Tool = 'hand'
  /** 教学单：这次开摊还没做完一单（每次开摊都带一遍）。 */
  let tutor = !!host.rookie
  const aimRay = new THREE.Raycaster()
  const center = new THREE.Vector2()
  let fanHold = 0
  let fanKey = false
  let fanPhase = 0
  let fanAcc = 0
  let target = ''
  let time = 0
  /** 油刷正在刷哪一串（刷一下 0.3 秒）。 */
  let brushAt: Live | null = null
  let brushT = 1
  const presses = new Map<number, Press>()
  const tmp = new THREE.Vector3()
  const tmp2 = new THREE.Vector3()
  /** 最旺的串位在前。 */
  const hotOrder = [...Array(BBQ.slots).keys()].sort((a, b) => slotHeat(b) - slotHeat(a))

  const panel = new TicketPanel(
    host.panel,
    ICON_PLATE,
    {
      serve: () => serve(),
      pick: id => {
        target = id
        audio.play('clink', 0.5, 1.3)
      },
    },
    {side: host.side, serve: !host.side},
  )
  let markSig = ''
  let padSig = ''
  const toast = (s: string) => host.toast(s, 1600)

  // ── 位置 ──
  const slotPos = (i: number, out: THREE.Vector3) => out.set(slotX(i), G.y + 0.012, G.z)
  const platePos = (k: number, out: THREE.Vector3) => {
    // 横着并排码：一层 6 根沿 z 排开，第二层错半格叠上去
    const layer = Math.floor(k / 6),
      j = k % 6
    return out.set(
      BBQ.plate.x + (j % 2 ? 0.008 : -0.008),
      0.022 + layer * 0.016,
      BBQ.plate.z - 0.034 + j * 0.0136 + layer * 0.007,
    )
  }

  // ── 动作 ──
  function load(id: ItemId): void {
    const i = hotOrder.find(k => !bySlot[k])
    if (i === undefined) {
      toast('炭槽满了')
      return
    }
    const view = booth.skewer(id)
    counter.add(view.mesh)
    const c = rackCell(ITEMS.indexOf(id))
    const l: Live = {
      sim: freshSkewer(id),
      view,
      slot: i,
      from: new THREE.Vector3(c.x, 0.06, c.z),
      fly: 0,
      turn: 1,
      cool: 0,
      dinged: [false, false],
      smokeAcc: 0,
      dripAcc: 0,
      held: false,
      gone: 0,
    }
    lives.push(l)
    bySlot[i] = l
    audio.play('flip', 0.5, 0.9)
  }

  function turn(l: Live): void {
    if (l.slot < 0 || l.fly < 1 || l.turn < 1) return
    flip(l.sim)
    l.turn = 0
    audio.play('flip', 0.8)
    // 刷过油的那面翻下去：油滴到炭上，窜一下火
    if (l.sim.oiled[l.sim.down]) {
      booth.flare(slotX(l.slot), 0.8)
      audio.play('flare', 0.7)
    } else audio.play('crackle', 0.4)
  }

  function apply(l: Live, t: Tool): void {
    if (l.slot < 0 || l.cool > 0 || l.fly < 1) return
    l.cool = 0.35
    const s = l.sim
    const up = s.down === 0 ? 1 : 0
    const p = slotPos(l.slot, tmp)
    if (t === 'oil') {
      s.oiled[up] = true
      audio.play('pour', 0.35, 1.6)
      sprinkle(p, oilCol, 3, 0.004)
      brushAt = l
      brushT = 0
    } else {
      if (t === 'cumin') s.cumin = Math.min(4, s.cumin + 1)
      else s.chili = Math.min(4, s.chili + 1)
      audio.play('shake', 0.55, t === 'chili' ? 1.15 : 1)
      sprinkle(p, t === 'cumin' ? cuminCol : chiliCol, 10, 0.006)
    }
  }

  function sprinkle(p: THREE.Vector3, col: THREE.Color, n: number, size: number): void {
    for (let i = 0; i < n; i++)
      grains.spawn({
        pos: {x: p.x + grains.sym() * 0.025, y: p.y + 0.12, z: p.z + grains.sym() * 0.08},
        vel: {x: 0, y: -0.2, z: 0},
        life: 0.32,
        size0: size,
        size1: size * 0.8,
        color: col,
        alpha: 0.95,
        drag: 0,
        buoy: -3,
        windy: 0,
      })
  }

  function setTool(t: Tool): void {
    if (tool === t) return
    tool = t
    audio.play('clink', 0.4, t === 'hand' ? 1.1 : 1.5)
  }

  /** 点调料罐 / 按它的键：拿起；已经拿着就放下（换回手）。 */
  function pickTool(t: Tool): void {
    setTool(tool === t && t !== 'hand' ? 'hand' : t)
  }

  function onTool(id: string): void {
    if (id === 'trash') trashAt(aimedZone())
    else if ((TOOLS as readonly string[]).includes(id)) setTool(id as Tool)
  }

  /** 圆圈（屏幕正中）对着的东西：锁鼠标 / 触屏时才有；放出光标时没有。 */
  /** 准星（放出光标时是光标）对着的东西：底座给就用底座的，旧底座退回自己从屏幕正中打射线。 */
  function aimedZone(): Zone | null {
    if (host.target) return host.target() as Zone | null
    if (!document.pointerLockElement && !host.touch()) return null
    aimRay.setFromCamera(center, host.camera)
    return zones.pick(aimRay.ray)?.id ?? null
  }

  /** 垃圾桶：扔圆圈对着的串；没对着就扔一串焦的。 */
  function trashAt(z: Zone | null): void {
    const l = liveAt(z)
    if (l && l.gone === 0) {
      discard(l)
      return
    }
    const black = lives.find(x => x.slot >= 0 && x.gone === 0 && burnt(x)) ?? plate.find(burnt)
    if (black) {
      discard(black)
      return
    }
    toast(host.touch() ? '圆圈对准要扔的串，再点垃圾桶' : '准星对准要扔的串，再按退格')
  }

  /** 拿着现在的工具点这件东西会怎样（准星旁和触屏主键上显示；空串 = 现在点了没用）。 */
  function actOf(z: Zone): string {
    if (z.startsWith('rack:')) return bySlot.some(x => !x) ? '上架' : ''
    if (z === 'fan' || z === 'coals') return '按住扇火'
    if (z === 'plate') return plate.length && host.orders().length ? '出餐' : ''
    if (z === 'oil' || z === 'cumin' || z === 'chili') return tool === z ? '放下' : `拿${TOOL_NAME[z]}`
    const l = liveAt(z)
    if (!l || l.gone > 0) return ''
    if (tool === 'hand') return plate.length < PLATE_MAX ? '装盘' : ''
    if (tool === 'tongs') return '翻面'
    if (tool === 'oil') return '刷油'
    const n = tool === 'cumin' ? l.sim.cumin : l.sim.chili
    return n >= 4 ? '' : tool === 'cumin' ? '撒孜然' : '撒辣椒'
  }

  function toolsFor(need: Tool | null): StallTool[] {
    return [
      ...TOOLS.map(t => ({
        id: t,
        text: TOOL_NAME[t],
        icon: TOOL_ICON[t],
        key: TOOL_CAP[t],
        hot: need === t && tool !== t,
      })),
      {id: 'trash', text: '垃圾桶', icon: HAND_ICONS.trash, key: '退格', instant: true},
    ]
  }

  function moveTo(l: Live, slot: number): void {
    const other = slot >= 0 ? bySlot[slot] : null
    const from = l.view.mesh.position.clone()
    if (l.slot >= 0) bySlot[l.slot] = null
    else plate.splice(plate.indexOf(l), 1)
    if (other && other !== l) {
      // 换位：对方去我原来的位置
      const back = l.slot
      if (back >= 0) {
        other.from.copy(other.view.mesh.position)
        other.fly = 0
        other.slot = back
        bySlot[back] = other
      }
    }
    l.from.copy(from)
    l.fly = 0
    l.slot = slot
    if (slot >= 0) bySlot[slot] = l
    audio.play('flip', 0.45, 1.1)
  }

  function toPlate(l: Live): void {
    if (plate.length >= PLATE_MAX) {
      toast('盘里放不下了')
      return
    }
    if (l.slot >= 0) bySlot[l.slot] = null
    l.from.copy(l.view.mesh.position)
    l.fly = 0
    l.slot = -1
    plate.push(l)
    audio.play('clink', 0.55, 1.2)
  }

  function discard(l: Live): void {
    if (l.slot >= 0) bySlot[l.slot] = null
    else if (plate.includes(l)) plate.splice(plate.indexOf(l), 1)
    l.slot = -2
    l.gone = 0.0001
    l.from.copy(l.view.mesh.position)
    audio.play('plop', 0.4, 0.7)
  }

  function remove(l: Live): void {
    lives.splice(lives.indexOf(l), 1)
    l.view.dispose()
  }

  function targetOrder(): StallOrder<BbqSpec> | undefined {
    const list = host.orders()
    return list.find(o => o.id === target) ?? list[0]
  }

  function serve(): void {
    const o = targetOrder()
    if (!o) {
      toast('还没有客人点单')
      return
    }
    if (!plate.length) {
      toast('盘里还是空的')
      return
    }
    const sc = scorePlate(
      o.spec,
      plate.map(l => l.sim),
    )
    if (!sc.picked.length) {
      toast('盘里没有这位点的')
      return
    }
    const remark = remarkOf(sc)
    const out = host.serve(o.id, {quality: sc.quality, remark})
    if (!out) {
      // 单子还在 = 底座没记上账（存档写不进），它已弹提示让再递；这里只管客人真走了的情况
      if (!host.orders().some(x => x.id === o.id)) toast('这位客人已经走了')
      return
    }
    host.sfx('coin')
    audio.play('clink', 0.8, 0.9)
    toast(out.tip > 0 ? `${remark}  ¥${out.paid} + 小费 ¥${out.tip}` : `${remark}  ¥${out.paid}`)
    // 挑走的串端走：往顾客那边滑出去
    const taken = sc.picked.map(i => plate[i])
    for (const l of taken) {
      plate.splice(plate.indexOf(l), 1)
      l.slot = -3
      l.gone = 0.0001
      l.from.copy(l.view.mesh.position)
    }
    plate.forEach(l => {
      l.from.copy(l.view.mesh.position)
      l.fly = 0
    })
    target = ''
    if (tutor) {
      tutor = false
      host.graduate?.()
      host.guide?.(null)
      host.calm?.(false)
    }
  }

  // ── 每步 ──
  function fixedUpdate(dt: number): void {
    time += dt
    const fanning = fanKey || fanHold > 0
    booth.heat = stepHeat(booth.heat, fanning ? 1 : 0, dt)
    if (fanning) {
      fanPhase += dt * 9
      fanAcc += dt * 9
      if (fanAcc > Math.PI) {
        fanAcc = 0
        audio.play('fan', 0.55)
      }
    }
    let onGrill = 0
    for (const l of [...lives]) {
      if (l.cool > 0) l.cool -= dt
      if (l.fly < 1) l.fly = Math.min(1, l.fly + dt / FLY_T)
      if (l.turn < 1) l.turn = Math.min(1, l.turn + dt / TURN_T)
      if (l.gone > 0) {
        l.gone += dt / 0.45
        if (l.gone >= 1) remove(l)
        continue
      }
      if (l.slot < 0 || l.held || l.fly < 1) continue
      onGrill++
      const s = l.sim
      cookSkewer(s, booth.heat, l.slot, dt)
      const d = s.down
      const st = sideState(s.sides[d])
      if (st === 'ok' && !l.dinged[d]) {
        l.dinged[d] = true
        audio.play('clink', 0.35, 1.7)
      }
      if (st === 'burnt') {
        l.smokeAcc += dt
        if (l.smokeAcc > 0.35) {
          l.smokeAcc = 0
          booth.scorch(slotX(l.slot))
        }
      }
      if (s.oiled[d]) {
        // 油面朝下：隔一会儿滴一滴、窜一小下
        l.dripAcc += dt * booth.heat
        if (l.dripAcc > 1.4) {
          l.dripAcc = 0
          booth.flare(slotX(l.slot), 0.35)
          audio.play('crackle', 0.5, 1.2)
        }
      }
    }
    booth.load = onGrill
    if (fanHold > 0) fanHold = Math.max(0, fanHold - dt)
  }

  // ── 每帧展示 ──
  function update(dt: number): void {
    let n = 0
    for (const l of lives) {
      const m = l.view.mesh
      const s = l.sim
      l.view.set({
        cookA: cookLook(s.sides[0]),
        cookB: cookLook(s.sides[1]),
        oil: (s.oiled[0] ? 0.5 : 0) + (s.oiled[1] ? 0.5 : 0),
        cumin: Math.min(1, s.cumin / 2),
        chili: Math.min(1, s.chili / 2.5),
      })
      if (l.gone > 0) {
        const k = ease(l.gone)
        if (l.slot === -3) m.position.set(l.from.x, l.from.y + Math.sin(k * Math.PI) * 0.04, l.from.z + k * 0.5)
        else m.position.set(l.from.x, l.from.y - k * 0.25, l.from.z + k * 0.2)
        m.scale.setScalar(1 - k * 0.5)
        continue
      }
      const dest = l.slot >= 0 ? slotPos(l.slot, tmp) : platePos(plate.indexOf(l), tmp)
      const drag = l.held ? [...presses.values()].find(p => p.live === l)?.drag : null
      if (drag) {
        m.position.set(drag.x, G.y + 0.05, drag.z)
      } else if (l.fly < 1) {
        const k = ease(l.fly)
        m.position.lerpVectors(l.from, dest, k)
        m.position.y += Math.sin(k * Math.PI) * 0.08
      } else m.position.copy(dest)
      // 签把朝摊主（-z）；在盘里横放
      const flat = l.slot < 0 ? Math.PI / 2 + ((plate.indexOf(l) % 6) - 2.5) * 0.035 : 0
      m.rotation.y = flat
      const tk = ease(l.turn)
      const restZ = s.down === 0 ? Math.PI : 0
      const fromZ = s.down === 0 ? 0 : Math.PI
      m.rotation.z = l.turn < 1 ? fromZ + (restZ - fromZ) * tk : restZ
      if (l.turn < 1) m.position.y += Math.sin(tk * Math.PI) * 0.035
      m.scale.setScalar(l.slot < 0 ? 0.85 : 1)
      // 火候小点：签把那头，朝下那面的点在前、会呼吸
      if (l.slot >= 0 && !l.held) {
        const bx = m.position.x,
          bz = G.z - G.d / 2 - 0.035
        for (let side = 0; side < 2; side++) {
          const isDown = side === s.down
          const st = sideState(s.sides[side])
          const pulse = isDown ? 1 + 0.18 * Math.sin(time * 8) : 0.8
          dotM.makeScale(pulse, 1, pulse).setPosition(bx + (side ? 0.014 : -0.014), G.y + 0.004, bz)
          dots.setMatrixAt(n, dotM)
          dots.setColorAt(n, dotC.setHex(DOT[st]).multiplyScalar(isDown ? 1 : 0.7))
          n++
        }
      }
    }
    dots.count = n
    dots.instanceMatrix.needsUpdate = true
    if (dots.instanceColor) dots.instanceColor.needsUpdate = true

    // 扇子：就在槽头原地拿起来，朝炭火一下下扇（不挡串和火候点）
    const fanning = fanKey || fanHold > 0
    const f = booth.fan
    const fk = Math.min(1, dt * 14)
    if (fanning) {
      f.position.lerp(tmp2.copy(booth.fanRest.position).setY(booth.fanRest.position.y + 0.05), fk)
      fanSwing.setFromAxisAngle(fanAxis, -0.35 + Math.sin(fanPhase) * 0.5)
      f.quaternion.slerp(fanQ.copy(booth.fanRest.quaternion).multiply(fanSwing), fk)
    } else {
      f.position.lerp(booth.fanRest.position, fk)
      f.quaternion.slerp(booth.fanRest.quaternion, fk)
    }
    // 油刷：刷那一下抹过串，然后悬在手边
    const B = booth.brush
    if (tool === 'oil') {
      if (brushAt && brushT < 1 && brushAt.slot >= 0) {
        brushT = Math.min(1, brushT + dt / 0.3)
        const p = slotPos(brushAt.slot, tmp)
        B.position.set(p.x, p.y + 0.05, p.z - 0.08 + brushT * 0.16)
        B.rotation.set(0.9, 0, 0)
      } else {
        B.position.lerp(tmp2.set(BBQ.oil.x - 0.02, 0.14, BBQ.oil.z + 0.05), Math.min(1, dt * 10))
        B.rotation.set(0.6, 0, 0)
      }
    } else {
      B.position.lerp(booth.brushRest, Math.min(1, dt * 10))
      B.rotation.set(0.3, 0, 0.27)
    }
    // 拿着的调料罐底下一圈
    mark.visible = isJar(tool)
    if (isJar(tool)) {
      const at = BBQ[tool]
      mark.position.set(at.x, 0.003, at.z)
      markMat.opacity = 0.45 + 0.25 * Math.sin(time * 4)
    }
    grains.update(dt, still, time)

    // 声音：架上越多、火越旺，滋滋声越大
    audio.loop('sizzle', Math.min(1, booth.load * 0.12) * (0.6 + 0.4 * booth.heat))

    // 面板
    const orders = host.orders()
    const tgt = targetOrder()
    const views: TicketView[] = orders.map(o => ({
      id: o.id,
      label: o.label,
      price: o.price,
      chips:
        o === tgt
          ? chipsFor(
              o.spec,
              plate.map(l => l.sim),
            )
          : [],
      patience: patienceOf(o),
    }))
    panel.render(views, tgt?.id ?? '')
    panel.setServe(!!tgt && plate.length > 0, tgt?.price ?? null)
    const list = clickList()
    const occ = list.map(c => `${c.id}${c.text}${c.act}`).join(',')
    if (occ !== clickSig) {
      clickSig = occ
      host.clicks?.(list)
    }
    const st = stepFor(tgt)
    panel.setHint(st.hint)
    const sig = st.marks.map(m => `${m.id}:${m.text}:${m.key ?? ''}`).join('|')
    if (sig !== markSig) {
      markSig = sig
      host.marks?.(st.marks)
      host.hot?.(st.marks[0]?.id ?? null)
    }
    host.tools?.(toolsFor(st.need), tool)
    // 拇指键只在字、亮、暗变了才交给底座（图标跟着字走）
    const th = thumbPad(tgt)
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
            of: 5,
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

  // ── 这一步：拇指键干什么、提示、标注、屏幕按键 ──
  const onGrill = () => lives.filter(l => l.slot >= 0 && l.gone === 0 && l.fly >= 1 && !l.held && l.turn >= 1)
  const done = (d: number) => {
    const st = sideState(d)
    return st === 'ok' || st === 'over' || st === 'burnt'
  }
  const downOf = (l: Live) => sideState(l.sim.sides[l.sim.down])
  const upDone = (l: Live) => done(l.sim.sides[1 - l.sim.down])
  const burnt = (l: Live) => skewerState(l.sim) === 'burnt'

  /** 这单还缺哪几样（盘里 + 架上不算焦的都算上）。 */
  function lackOf(o: StallOrder<BbqSpec> | undefined): ItemId[] {
    if (!o) return []
    const have = (id: ItemId) =>
      plate.filter(l => l.sim.id === id).length +
      lives.filter(l => l.slot >= 0 && l.gone === 0 && l.sim.id === id && !burnt(l)).length
    return o.spec.items.filter(it => have(it.id) < it.n).map(it => it.id)
  }

  function plateReady(o: StallOrder<BbqSpec>): boolean {
    return o.spec.items.every(it => plate.filter(l => l.sim.id === it.id && !burnt(l)).length >= it.n)
  }

  type ThumbAct =
    | {kind: 'flip'; l: Live; urgent: boolean}
    | {kind: 'plate'; l: Live}
    | {kind: 'tool'; t: Jar}
    | {kind: 'serve'}
    | {kind: 'toss'; l: Live}
    | {kind: 'load'; id: ItemId}
    | {kind: 'fan'}

  /** 拇指键（空格）此刻干什么：救快焦的 > 刷 / 撒一排 > 装盘 > 翻面 > 出餐 > 扔焦串 > 上缺的串 > 按住扇火。 */
  function thumbAct(): ThumbAct {
    const g = onGrill()
    const live = g.filter(l => !burnt(l))
    const urgent = live.find(l => downOf(l) === 'over')
    if (urgent) return upDone(urgent) ? {kind: 'plate', l: urgent} : {kind: 'flip', l: urgent, urgent: true}
    if (isJar(tool)) return {kind: 'tool', t: tool}
    const ready = live.find(l => done(l.sim.sides[l.sim.down]) && upDone(l))
    if (ready && plate.length < PLATE_MAX) return {kind: 'plate', l: ready}
    const turnable = live.find(l => downOf(l) === 'ok' && !upDone(l))
    if (turnable) return {kind: 'flip', l: turnable, urgent: false}
    const o = targetOrder()
    if (o && plateReady(o)) return {kind: 'serve'}
    const black = g.find(burnt)
    if (black) return {kind: 'toss', l: black}
    const lack = lackOf(o)[0]
    if (lack && bySlot.some(x => !x)) return {kind: 'load', id: lack}
    return {kind: 'fan'}
  }

  /** 空格按下：按住扇火的话松开才停。 */
  function thumbDown(): void {
    const a = thumbAct()
    if (a.kind === 'fan') fanKey = true
    else if (a.kind === 'flip') turn(a.l)
    else if (a.kind === 'plate') toPlate(a.l)
    else if (a.kind === 'serve') serve()
    else if (a.kind === 'toss') discard(a.l)
    else if (a.kind === 'load') load(a.id)
    else {
      const g = onGrill()
      if (!g.length) {
        toast('架上还没有串')
        return
      }
      for (const l of g) apply(l, a.t)
    }
  }

  function thumbPad(o: StallOrder<BbqSpec> | undefined): StallPad {
    const a = thumbAct()
    const base = {code: 'Space', key: '空格'}
    switch (a.kind) {
      case 'flip':
        return {...base, text: a.urgent ? '快翻面' : '翻面', icon: ACT_ICONS.flip, hot: true}
      case 'plate':
        return {...base, text: '装盘', icon: ACT_ICONS.plate, hot: true}
      case 'tool':
        return {
          ...base,
          text: a.t === 'oil' ? '刷一排' : a.t === 'cumin' ? '撒孜然' : '撒辣椒',
          icon: TOOL_ICONS[a.t],
          hot: onGrill().length > 0,
        }
      case 'serve':
        return {...base, text: '出餐', icon: ACT_ICONS.serve, hot: true}
      case 'toss':
        return {...base, text: '扔焦串', icon: ACT_ICONS.toss, hot: true}
      case 'load':
        return {...base, text: `上${SHORT(a.id)}`, icon: ITEM_ICONS[a.id], hot: true}
      default:
        return {
          ...base,
          text: '按住扇火',
          icon: ACT_ICONS.fan,
          hot: !o || (onGrill().length > 0 && booth.heat < 0.9),
        }
    }
  }

  const MARK_LIFT: Record<string, number> = {
    rack: 0.07,
    slot: 0.07,
    fan: 0.24,
    oil: 0.17,
    cumin: 0.19,
    chili: 0.19,
    plate: 0.07,
  }
  const mk = (id: Zone, text: string, key?: string): StallMark =>
    clicks.mark(id, text, key, MARK_LIFT[id.replace(/:.*$/, '')] ?? 0.08)
  const slotId = (l: Live): Zone => `slot:${l.slot}`

  interface Step {
    hint: string
    marks: StallMark[]
    /** 教学单第几步（1 上串、2 翻面、3 撒料、4 装盘、5 出餐；0 没单）。 */
    n: number
    /** 这一步该拿的工具（物品栏里它发光）；null = 拿什么都行。 */
    need: Tool | null
  }

  /** 一行提示 + 台面上要点的东西（第一个光圈跳得最亮）+ 该拿的工具。跟拇指键同一套判断。 */
  /** 这几串还差的料（辣椒面先、孜然后）；拿着那罐料时直接标串。 */
  function seasonStep(o: StallOrder<BbqSpec>, mine: readonly Live[]): Step | null {
    const kk = (k: string) => (host.touch() ? '' : `（${k}）`)
    const lackChili = o.spec.spice > 0 ? mine.find(l => l.sim.chili < o.spec.spice) : undefined
    const lackCumin = o.spec.cumin ? mine.find(l => l.sim.cumin === 0) : undefined
    const t: 'chili' | 'cumin' | null = lackChili ? 'chili' : lackCumin ? 'cumin' : null
    if (!t) return null
    const l = (lackChili ?? lackCumin) as Live
    if (tool === t)
      return {hint: `点串撒${TOOL_NAME[t]}`, marks: [mk(slotId(l), `撒${TOOL_NAME[t]}`, '空格')], n: 3, need: t}
    return t === 'chili'
      ? {
          hint: `要${SPICE_NAME[o.spec.spice]}：拿辣椒面${kk('T')}撒架上的串`,
          marks: [mk('chili', '辣椒面', 'T')],
          n: 3,
          need: 'chili',
        }
      : {hint: `趁热拿孜然${kk('R')}撒一撒`, marks: [mk('cumin', '孜然', 'R')], n: 3, need: 'cumin'}
  }

  function stepFor(o: StallOrder<BbqSpec> | undefined): Step {
    const touch = host.touch()
    const kk = (k: string) => (touch ? '' : `（${k}）`)
    const a = thumbAct()
    switch (a.kind) {
      case 'flip': {
        const name = ITEM[a.l.sim.id].name
        const how = tool === 'tongs' ? '点串翻面' : `拿夹子${kk('W')}翻面`
        return a.urgent
          ? {hint: `${name}要焦了！${how}`, marks: [mk(slotId(a.l), '快翻面', '空格')], n: 2, need: 'tongs'}
          : {hint: `下面那面好了（绿点），${how}`, marks: [mk(slotId(a.l), '翻面', '空格')], n: 2, need: 'tongs'}
      }
      case 'plate': {
        // 这串是当前单要的、架上这单的串还没撒够料：一次撒完再装（装盘后就撒不上了，也不来回跳）
        const season = o?.spec.items.some(it => it.id === a.l.sim.id)
          ? seasonStep(
              o,
              onGrill().filter(l => o.spec.items.some(it => it.id === l.sim.id)),
            )
          : null
        if (season) return season
        return {
          hint: `${ITEM[a.l.sim.id].name}两面都好了，${tool === 'hand' ? '点串装盘' : `换手${kk('Q')}装盘`}`,
          marks: [mk(slotId(a.l), '装盘', '空格')],
          n: 4,
          need: 'hand',
        }
      }
      case 'tool': {
        const g = onGrill()
        const verb = a.t === 'oil' ? '刷油' : `撒${TOOL_NAME[a.t]}`
        if (!g.length)
          return {
            hint: `拿着${TOOL_NAME[a.t]}，点罐子放下`,
            marks: [mk(a.t, '放下', TOOL_CAP[a.t])],
            n: 0,
            need: 'hand',
          }
        return {
          hint:
            a.t === 'oil'
              ? '点串刷朝上那面，翻下去会窜火、熟得快'
              : `点串${verb}${touch ? '，一串点一下' : '，按着扫过一排连着撒'}`,
          marks: [mk(slotId(g[0]), verb, '空格')],
          n: 3,
          need: a.t,
        }
      }
      case 'serve':
        return {hint: '齐了，点盘子出餐', marks: [mk('plate', '出餐', '空格')], n: 5, need: null}
      case 'toss':
        return {
          hint: `烤焦了，对准它点垃圾桶${kk('退格')}扔掉重来`,
          marks: [mk(slotId(a.l), '扔掉', '空格')],
          n: 2,
          need: null,
        }
      case 'load': {
        const lack = lackOf(o)
        return {
          hint: `冷柜里拿${lack.map(id => ITEM[id].name).join('、')}上架`,
          marks: lack.map(id => mk(`rack:${ITEMS.indexOf(id)}`, ITEM[id].name, String(ITEMS.indexOf(id) + 1))),
          n: 1,
          need: null,
        }
      }
    }
    if (!o)
      return {
        hint:
          booth.heat > 1.15
            ? '火旺了，客人闻着烟就来'
            : `没客人？${touch ? '对准扇子按住右下键' : '按住扇子'}扇火，烟飘远些`,
        marks: [mk('fan', '扇火', '按住空格')],
        n: 0,
        need: null,
      }
    const g = onGrill()
    const mine = g.filter(l => o.spec.items.some(it => it.id === l.sim.id))
    const season = seasonStep(o, mine)
    if (season) return season
    if (g.length && booth.heat < 0.9)
      return {
        hint: `火小了，${touch ? '对准扇子按住右下键' : '按住扇子'}扇一扇`,
        marks: [mk('fan', '扇火', '按住空格')],
        n: 2,
        need: null,
      }
    if (g.length) {
      const next = g.reduce((x, y) => (y.sim.sides[y.sim.down] > x.sim.sides[x.sim.down] ? y : x))
      return {hint: '烤着呢，签把边下面那个点变绿就翻面', marks: [mk(slotId(next), '等变绿')], n: 2, need: 'tongs'}
    }
    return {hint: '盘里有就出餐，不够再上串', marks: [mk('plate', '出餐', 'Enter')], n: 5, need: null}
  }

  // ── 指针 ──
  function liveAt(zone: Zone | null): Live | null {
    if (!zone?.startsWith('slot:')) return null
    return bySlot[Number(zone.slice(5))] ?? null
  }

  function onPointer(e: StallPointer) {
    if (e.type === 'down') {
      // 没点到东西：交给底座（桌面锁鼠标转头，触屏拖动环顾）
      const zone = zones.pick(e.ray.ray)?.id
      if (!zone) return false
      const live = liveAt(zone)
      const pr: Press = {zone, x: e.x, y: e.y, moved: false, drag: null, live, swept: new Set()}
      presses.set(e.id, pr)
      if (zone === 'fan' || zone === 'coals' || (zone.startsWith('slot:') && !live)) {
        fanHold = 1e9
      }
      if ((tool === 'cumin' || tool === 'chili') && live) {
        apply(live, tool)
        pr.swept.add(live)
      }
      return true
    }
    const pr = presses.get(e.id)
    if (!pr) return
    if (e.type === 'move') {
      if (!pr.moved && Math.hypot(e.x - pr.x, e.y - pr.y) > 10) pr.moved = true
      if (fanHold > 1) return
      if (!pr.moved) return
      if (tool === 'cumin' || tool === 'chili') {
        // 拿着撒料罐扫过一排串
        const l = liveAt(zones.pick(e.ray.ray)?.id ?? null)
        if (l && !pr.swept.has(l)) {
          pr.swept.add(l)
          apply(l, tool)
        }
        return
      }
      if (pr.live && (tool === 'hand' || tool === 'tongs')) {
        const p = zones.onPlane(e.ray.ray, G.y, new THREE.Vector3())
        if (p) {
          pr.drag = p
          pr.live.held = true
        }
      }
      return
    }
    presses.delete(e.id)
    if (fanHold > 1) fanHold = 0.15
    if (e.type === 'cancel') {
      if (pr.live) pr.live.held = false
      return
    }
    if (pr.drag && pr.live) {
      drop(pr.live, pr.drag)
      return
    }
    if (!pr.moved) tap(pr.zone, pr)
  }

  function drop(l: Live, p: THREE.Vector3): void {
    l.held = false
    const off = Math.abs(p.x) > 0.8 || p.z > 0.45 || p.z < -0.5
    if (off) {
      discard(l)
      return
    }
    if (Math.abs(p.x - BBQ.plate.x) < 0.14 && Math.abs(p.z - BBQ.plate.z) < 0.12) {
      toPlate(l)
      return
    }
    if (p.x > G.x0 - 0.05 && p.x < G.x1 + 0.05 && Math.abs(p.z - G.z) < 0.22) {
      let best = 0,
        bd = Infinity
      for (let i = 0; i < BBQ.slots; i++) {
        const d = Math.abs(slotX(i) - p.x)
        if (d < bd) {
          bd = d
          best = i
        }
      }
      if (best !== l.slot) moveTo(l, best)
      else {
        l.from.copy(l.view.mesh.position)
        l.fly = 0
      }
      return
    }
    // 落在别处：回原位
    l.from.copy(l.view.mesh.position)
    l.fly = 0
  }

  function tap(zone: Zone | null, pr: Press): void {
    if (!zone) return
    if (zone.startsWith('rack:')) load(ITEMS[Number(zone.slice(5))])
    else if (zone.startsWith('slot:')) {
      const l = liveAt(zone)
      if (!l) return
      if (tool === 'hand') toPlate(l)
      else if (tool === 'tongs') turn(l)
      else if (tool === 'oil') apply(l, 'oil')
      else if (!pr.swept.has(l)) apply(l, tool)
    } else if (zone === 'oil' || zone === 'cumin' || zone === 'chili') pickTool(zone)
    else if (zone === 'plate') serve()
  }

  /** 按着的键：一次性的动作不吃键盘连发。 */
  const held = new Set<string>()
  function onKey(code: string, down: boolean): boolean {
    const t = TOOL_KEY[code]
    if (!(code === 'Space' || t || /^Digit[1-8]$/.test(code) || code === 'Enter' || code === 'NumpadEnter'))
      return false
    if (!down) {
      held.delete(code)
      if (code === 'Space') fanKey = false
      return true
    }
    if (held.has(code)) return true
    held.add(code)
    if (code === 'Space') thumbDown()
    else if (t === 'trash') trashAt(aimedZone())
    else if (t) pickTool(t)
    else if (code.startsWith('Digit')) load(ITEMS[Number(code.slice(5)) - 1])
    else serve()
    return true
  }

  return {
    fixedUpdate,
    update,
    onPointer,
    onKey,
    onTool,
    onCancel(id) {
      if (target === id) target = ''
    },
    aura: () => Math.min(1, 0.3 + booth.load * 0.06 + Math.max(0, booth.heat - 1) * 0.6),
    debug: () =>
      lives
        .filter(l => l.gone === 0)
        .map(l => ({
          slot: l.slot,
          id: l.sim.id,
          sides: [...l.sim.sides] as [number, number],
          down: l.sim.down,
          turning: l.turn < 1 || l.fly < 1,
        })),
    dispose() {
      for (const l of [...lives]) remove(l)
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
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
      grains.dispose()
      booth.heat = HEAT.rest
      booth.load = 0
      booth.brush.position.copy(booth.brushRest)
      booth.brush.rotation.set(0.3, 0, 0.27)
      booth.fan.position.copy(booth.fanRest.position)
      booth.fan.quaternion.copy(booth.fanRest.quaternion)
    },
  }
}

/** 教学单引导卡：每步一句「怎么做」，桌面写键位，触屏写点哪里。 */
const GUIDE: Record<number, {title: string; text: (touch: boolean) => string; key?: string}> = {
  1: {
    title: '上串',
    text: t =>
      t
        ? '圆圈对准冷柜里要的串，按右下圆键拿一串上架，自动放到最旺的空位'
        : '准星对准冷柜里要的串点左键，拿一串上架，自动放到最旺的空位；数字键 1–8 也能直接上',
    key: '1–8',
  },
  2: {
    title: '翻面',
    text: t =>
      `${t ? '物品栏拿夹子' : '按 W 拿夹子'}，对准串点一下翻面。签把边两个点是两面火候：黄欠、绿好、红焦，焦了用垃圾桶扔`,
    key: 'W',
  },
  3: {
    title: '撒料',
    text: t =>
      `${t ? '物品栏拿' : '按 R / T 拿'}孜然或辣椒面，对准串点一下撒一次${t ? '' : '，按着扫过一排连着撒'}；油刷刷了翻下去会窜火`,
    key: 'R / T',
  },
  4: {
    title: '装盘',
    text: t => `两个点都绿了，${t ? '换回手' : '按 Q 换回手'}，对准串点一下装盘${t ? '' : '；按住拖能挪位置'}`,
    key: 'Q',
  },
  5: {title: '出餐', text: t => `盘里凑齐了，对准盘子点一下出餐${t ? '' : '，或按 Enter'}，客人付钱`, key: 'Enter'},
}

/** 当前单的进度小签：每样「羊肉 2/3」（盘里够数且火候好为绿，有焦的为红），最后是辣度。 */
export function chipsFor(spec: BbqSpec, plate: readonly GrillSkewer[]): TicketChip[] {
  const chips: TicketChip[] = spec.items.map(it => {
    const got = plate.filter(s => s.id === it.id)
    const good = got.filter(s => skewerState(s) === 'ok').length
    const bad = got.length > 0 && got.every(s => skewerState(s) === 'burnt' || skewerState(s) === 'raw')
    return {
      text: `${ITEM[it.id].name.replace(/串|片$/, '')} ${Math.min(got.length, it.n)}/${it.n}`,
      state: bad ? 'bad' : good >= it.n ? 'done' : undefined,
    }
  })
  const want = spec.items.reduce((a, it) => a + it.n, 0)
  const avg = plate.length ? plate.reduce((a, s) => a + s.chili, 0) / plate.length : 0
  const dc = avg - spec.spice
  chips.push({
    text: SPICE_NAME[spec.spice],
    state: plate.length < want ? undefined : dc > 0.8 ? 'bad' : Math.abs(dc) <= 0.8 ? 'done' : undefined,
  })
  if (!spec.cumin) chips.push({text: '不要孜然', state: plate.some(s => s.cumin > 0) ? 'bad' : undefined})
  return chips
}

function ease(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
}
