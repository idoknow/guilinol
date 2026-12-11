/**
 * 把店里的模拟状态画出来：客人走进来坐下喝茶、锅里的东西、茶槌翻炒捶打、水壶倒水、倾锅滤茶、撒料、端碗上桌、镜头推拉。
 * 只读 shop 的状态和事件，不改模拟。
 */
import * as THREE from 'three'
import type {Shop, ShopEvent} from './shop'
import {POT_MAX, ROAST_WINDOW, poundCharge, type Sprinkle, type Topping, must} from './rules'
import type {ShopScene} from './scene'
import {createGuestPool, type Guest} from './scene/guests'
import {ease} from './scene/kit'
import {
  POT,
  STOVE,
  TABLES,
  TOPPING_BOWLS,
  TRAY,
  TRAY_BOWLS,
  WOOD,
  KETTLE,
  routeTo,
  tableBowlSpot,
  type CamName,
  type Seat,
} from './scene/layout'
import type {Bowl} from './scene/stove'

const SH = STOVE.h
const TOP_COLOR: Record<Topping, [number, number, number]> = {
  mihua: [0.95, 0.92, 0.82],
  peanut: [0.7, 0.45, 0.25],
  scallion: [0.4, 0.75, 0.25],
  cilantro: [0.2, 0.5, 0.18],
  baba: [0.95, 0.88, 0.7],
}
const LEAF_GREEN = new THREE.Color().setHex(0x4f7424, THREE.SRGBColorSpace)
const LEAF_ROAST = new THREE.Color().setHex(0x34401a, THREE.SRGBColorSpace)
const LEAF_GINGER = new THREE.Color().setHex(0xd9be78, THREE.SRGBColorSpace)
const OIL = new THREE.Color().setHex(0x3a2408, THREE.SRGBColorSpace)
const PASTE = new THREE.Color().setHex(0x2a3510, THREE.SRGBColorSpace)
const TEA = new THREE.Color().setHex(0x6b5320, THREE.SRGBColorSpace)
const LEAF_N = 44

interface Figure {
  guests: Guest[]
  /** 错开进门 / 出门：delay 到了才走 */
  pending: {g: Guest; seat: Seat; delay: number; out: boolean}[]
  /** 点头：到点开始 */
  nods: number[]
  bowls: Bowl[]
  baba: THREE.Object3D | null
  leaving: boolean
  done: number
}

interface Flight {
  obj: THREE.Object3D
  from: THREE.Vector3
  to: THREE.Vector3
  t: number
  dur: number
  arc: number
}

export function createView(ss: ShopScene, shop: Shop) {
  const st = shop.station
  const stove = ss.stove
  const pool = createGuestPool()
  const figures = new Map<number, Figure>()
  let made = 0
  let time = 0

  // ── 碗池 ──
  const freeBowls: Bowl[] = stove.bowls.slice()
  let tray: Bowl[] = []
  const babaPool: THREE.Object3D[] = []
  let trayBaba: THREE.Object3D | null = null
  const flights: Flight[] = []
  const takeBowl = (): Bowl | null => {
    const b = freeBowls.shift() ?? null
    if (b) {
      b.reset()
      b.group.visible = true
      b.group.rotation.set(0, 0, 0)
    }
    return b
  }
  const giveBowl = (b: Bowl) => {
    b.reset()
    b.group.visible = false
    freeBowls.push(b)
  }
  const takeBaba = (): THREE.Object3D => {
    const o = babaPool.pop() ?? stove.baba.clone()
    if (!o.parent) stove.group.add(o)
    o.visible = true
    return o
  }
  const giveBaba = (o: THREE.Object3D) => {
    o.visible = false
    babaPool.push(o)
  }
  function clearTray(): void {
    for (const b of tray) giveBowl(b)
    tray = []
    if (trayBaba) giveBaba(trayBaba)
    trayBaba = null
  }

  // ── 客人 ──
  function makeFigure(id: number): Figure {
    let f = figures.get(id)
    if (!f) {
      f = {guests: [], pending: [], nods: [], bowls: [], baba: null, leaving: false, done: 0}
      figures.set(id, f)
    }
    return f
  }
  function populate(partyId: number, walking: boolean): void {
    const p = shop.parties.find(x => x.id === partyId)
    const f = makeFigure(partyId)
    if (!p || f.guests.length || !pool.ready) return
    p.seats.forEach((seat, i) => {
      const g = pool.make(made++)
      if (!g) return
      ss.scene.add(g.root)
      f.guests.push(g)
      if (walking) {
        const [ox, oz] = routeTo(seat)[0]
        g.place(ox + (i - 1) * 0.35, oz - i * 0.3, Math.PI)
        f.pending.push({g, seat, delay: i * 0.45, out: false})
      } else {
        g.place(seat.x, seat.z, seat.yaw)
        g.sit(seat)
      }
    })
  }
  function sendHome(f: Figure, seats: Seat[]): void {
    f.leaving = true
    f.pending = f.guests.map((g, i) => ({g, seat: seats[i] ?? seats[0], delay: i * 0.35, out: true}))
  }
  function walkOut(f: Figure, g: Guest, seat: Seat): void {
    const route = routeTo(seat)
    const near = Math.hypot(g.root.position.x - seat.x, g.root.position.z - seat.z) < 0.3
    // 还没坐下的（刚进门就关店）直接回门口
    const path = near ? route.slice(0, -1).reverse() : route.slice(0, 2).reverse()
    g.standUp()
    g.walkTo(path, () => {
      g.dispose()
      f.done++
    })
  }

  // ── 镜头 ──
  const camFor = (): CamName => {
    switch (st.step) {
      case 'roast':
      case 'pound':
      case 'boil':
        return 'pot'
      case 'strain':
        return 'strain'
      case 'top':
        return 'top'
      default:
        return 'room'
    }
  }

  // ── 锅里 ──
  const leafBase: {a: number; r: number; s: number; ginger: boolean}[] = []
  for (let i = 0; i < LEAF_N; i++) {
    const a = i * 2.39996 // rng:visual
    leafBase.push({a, r: Math.sqrt((i + 0.5) / LEAF_N), s: 0.75 + ((i * 37) % 11) / 22, ginger: i % 7 === 3})
  }
  const leafColor = new THREE.Color()
  const roastCol = new THREE.Color()
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const v = new THREE.Vector3()
  const v2 = new THREE.Vector3()
  const sc = new THREE.Vector3()
  let swirl = 0
  let strikeT = 9
  let strikeHeavy = false
  let potShake = 0
  let kettleK = 0
  let liftK = 0
  let tiltNow = 0
  let logT = 9
  let heatKick = 0
  /** 撒料落进碗里再显示：倒数秒 */
  let topLand = -1
  const potBase = new THREE.Vector3(POT.x, POT.y, POT.z)
  const potPos = potBase.clone()
  const spoutLocal = new THREE.Vector3(-POT.r - 0.07, -0.01, 0)
  const kettleRest = {pos: new THREE.Vector3(KETTLE.x, SH, KETTLE.z), yaw: Math.PI * 0.85}
  const kettlePour = {pos: new THREE.Vector3(POT.x - 0.34, POT.y + 0.2, POT.z - 0.04), yaw: 0}
  const malletRest = new THREE.Vector3(POT.x + 0.52, SH + 0.035, POT.z - 0.34)
  const strainerRest = new THREE.Vector3(TRAY.x + 0.34, SH + 0.02, TRAY.z - 0.1)

  /** 液面在锅里的高度：0 底 1 口 */
  const levelOf = (bowls: number) => 0.1 + Math.min(1, bowls / POT_MAX) * 0.8

  function placeContents(level: number): void {
    const c = stove.contents
    c.visible = true
    c.position.y = -POT.depth + 0.006 + level * (POT.depth - 0.006)
    const r = stove.innerRadius(level) - 0.002
    // 锅倾着倒茶时液面仍水平：往锅嘴那边挤，倾向上收窄，免得戳出锅壁
    const t = Math.min(1, tiltNow * 1.6)
    c.scale.set(r * (1 - t * 0.5), 1, r * (1 - t * 0.16))
    c.position.x = -r * t * 0.38
    stove.leaves.position.x = c.position.x
    stove.leaves.scale.set(1 - t * 0.5, 1, 1 - t * 0.16)
  }

  function drawLeaves(
    level: number,
    k: {scale: number; spread: number; lift: number; color: THREE.Color; scorch: number; bob: number},
  ): void {
    const L = stove.leaves
    L.count = LEAF_N
    const y0 = -POT.depth + 0.006 + level * (POT.depth - 0.006)
    const R = stove.innerRadius(level) * 0.82 * k.spread
    for (let i = 0; i < LEAF_N; i++) {
      const b = leafBase[i]
      const a = b.a + swirl * (0.6 + b.r * 0.5)
      const r = b.r * R
      const hop = Math.max(0, Math.sin(time * 9 + i * 1.7)) * k.bob
      v.set(Math.cos(a) * r, y0 + 0.004 + (1 - b.r) * k.lift + hop * 0.02, Math.sin(a) * r)
      q.setFromEuler(e.set(Math.sin(i + time * k.bob * 6) * 0.5 * k.bob, a * 2 + i, Math.cos(i * 3) * 0.3))
      const s = b.s * k.scale
      sc.set(s * (b.ginger ? 0.8 : 1), s, s * (b.ginger ? 1.3 : 1))
      L.setMatrixAt(i, m4.compose(v, q, sc))
      leafColor.copy(b.ginger ? LEAF_GINGER : k.color)
      L.setColorAt(i, leafColor)
    }
    L.instanceMatrix.needsUpdate = true
    if (L.instanceColor) L.instanceColor.needsUpdate = true
    stove.leafMat.uniforms.uScorch.value = k.scorch
  }

  function puff(x: number, y: number, z: number, k = 1, dark = 0): void {
    ss.steam.spawn({
      x: x + (Math.random() - 0.5) * 0.3 * k, // rng:visual
      y,
      z: z + (Math.random() - 0.5) * 0.3 * k, // rng:visual
      vx: (Math.random() - 0.5) * 0.06, // rng:visual
      vy: 0.18 + Math.random() * 0.12, // rng:visual
      vz: (Math.random() - 0.5) * 0.06, // rng:visual
      life: 1.1 + Math.random() * 0.8, // rng:visual
      size: 0.05 + Math.random() * 0.04, // rng:visual
      grow: 0.2,
      rot: Math.random() * 6, // rng:visual
      spin: (Math.random() - 0.5) * 0.6, // rng:visual
      r: 0.6 - dark * 0.42,
      g: 0.53 - dark * 0.4,
      b: 0.46 - dark * 0.37,
      a: 0.09 + dark * 0.16,
      drag: 0.6,
      lift: 0.1,
    })
  }

  function splash(x: number, y: number, z: number, rgb: [number, number, number], n: number, speed = 0.7): void {
    for (let i = 0; i < n; i++)
      ss.bits.spawn({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * speed, // rng:visual
        vy: 0.4 + Math.random() * speed, // rng:visual
        vz: (Math.random() - 0.5) * speed, // rng:visual
        life: 0.45 + Math.random() * 0.3, // rng:visual
        size: 0.012 + Math.random() * 0.01, // rng:visual
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        a: 1,
        drag: 0.8,
        lift: -3.2,
      })
  }

  function sprinkle(t: Topping): void {
    const i = ['mihua', 'peanut', 'scallion', 'cilantro', 'baba'].indexOf(t)
    const [fx, fz] = TOPPING_BOWLS[i]
    const rgb = TOP_COLOR[t]
    for (const b of tray) {
      const to = b.group.position
      for (let k = 0; k < (t === 'baba' ? 0 : 10); k++) {
        const dur = 0.45 + Math.random() * 0.15 // rng:visual
        const dx = to.x - fx,
          dz = to.z - fz
        ss.bits.spawn({
          x: fx + (Math.random() - 0.5) * 0.05, // rng:visual
          y: SH + 0.12,
          z: fz + (Math.random() - 0.5) * 0.05, // rng:visual
          vx: dx / dur + (Math.random() - 0.5) * 0.12, // rng:visual
          vy: 1.6 * dur * 1.7,
          vz: dz / dur + (Math.random() - 0.5) * 0.12, // rng:visual
          life: dur,
          size: 0.012,
          r: rgb[0],
          g: rgb[1],
          b: rgb[2],
          a: 1,
          drag: 0,
          lift: -5.4,
        })
      }
    }
  }

  // ── 事件 ──
  function onEvent(ev: ShopEvent): void {
    switch (ev.type) {
      case 'arrive':
        populate(ev.party.id, ev.party.t < ev.party.enterTime)
        break
      case 'leave': {
        const f = makeFigure(ev.party.id)
        for (const b of f.bowls) giveBowl(b)
        f.bowls = []
        if (f.baba) giveBaba(f.baba)
        f.baba = null
        sendHome(f, ev.party.seats)
        break
      }
      case 'step':
        ss.setCam(camFor())
        if (ev.step === 'strain') {
          clearTray()
          for (let i = 0; i < (ev.ticket?.bowls ?? 0); i++) {
            const b = takeBowl()
            if (!b) break
            const [x, z] = TRAY_BOWLS[i]
            b.group.position.set(x, SH + 0.025, z)
            tray.push(b)
          }
        }
        break
      case 'abort':
        clearTray()
        break
      case 'dump':
        for (let i = 0; i < 6; i++) puff(POT.x, POT.y, POT.z, 1)
        break
      case 'strike': {
        strikeT = 0
        strikeHeavy = ev.heavy
        potShake = ev.heavy ? 1 : 0.5
        ss.shake(ev.heavy ? 0.012 : 0.005)
        const rgb: [number, number, number] = ev.hit === 'miss' ? [0.3, 0.38, 0.14] : [0.28, 0.42, 0.12]
        splash(POT.x, POT.y - 0.08, POT.z, rgb, ev.heavy ? 14 : 6, ev.heavy ? 0.9 : 0.55)
        if (ev.heavy) for (let i = 0; i < 3; i++) puff(POT.x, POT.y, POT.z, 0.6)
        break
      }
      case 'fuel':
        logT = 0
        break
      case 'roastDone':
        for (let i = 0; i < (ev.burnt ? 10 : 4); i++) puff(POT.x, POT.y, POT.z, 0.7, ev.burnt ? 1 : 0)
        break
      case 'topping':
        if (ev.verdict === 'again') break
        sprinkle(ev.topping)
        if (ev.topping === 'baba' && !trayBaba) {
          trayBaba = takeBaba()
          trayBaba.position.set(TRAY.x, SH + 0.025, TRAY.z + 0.12)
        } else if (ev.topping !== 'baba') {
          topLand = 0.42
        }
        break
      case 'serve': {
        const f = makeFigure(ev.party.id)
        for (const b of f.bowls) giveBowl(b)
        f.bowls = []
        tray.forEach((b, i) => {
          const seat = ev.party.seats[i] ?? ev.party.seats[0]
          const [x, y, z] = tableBowlSpot(seat)
          flights.push({
            obj: b.group,
            from: b.group.position.clone(),
            to: new THREE.Vector3(x, y, z),
            t: -i * 0.08,
            dur: 0.75,
            arc: 0.55,
          })
          f.bowls.push(b)
        })
        if (trayBaba) {
          if (f.baba) giveBaba(f.baba)
          const [tx, tz] = TABLES[ev.party.table]
          flights.push({
            obj: trayBaba,
            from: trayBaba.position.clone(),
            to: new THREE.Vector3(tx, 0.56 + 0.012, tz),
            t: -0.2,
            dur: 0.8,
            arc: 0.5,
          })
          f.baba = trayBaba
          trayBaba = null
        }
        tray = []
        break
      }
      case 'react': {
        const f = figures.get(ev.party.id)
        if (f && (ev.party.mood === 'great' || ev.party.mood === 'good')) f.nods = f.guests.map((_, i) => i * 0.12)
        break
      }
    }
  }

  // ── 每帧 ──
  function update(dt: number): void {
    time += dt
    for (const ev of shop.events) onEvent(ev)

    // 竖屏大堂：镜头横移到最该招呼的那桌（等接单的 > 正在做的 > 等上茶的）
    const focus =
      shop.parties.find(p => p.phase === 'order' || p.phase === 'ask') ??
      shop.parties.find(p => p.id === st.ticket?.party) ??
      shop.parties.find(p => p.phase === 'wait')
    ss.pan(focus ? TABLES[focus.table][0] * 0.78 : 0)

    // 客人
    for (const p of shop.parties)
      if (!figures.get(p.id)?.guests.length && p.phase !== 'leave') populate(p.id, p.phase === 'enter')
    for (const [id, f] of figures) {
      for (let i = f.pending.length - 1; i >= 0; i--) {
        const it = f.pending[i]
        it.delay -= dt
        if (it.delay > 0) continue
        f.pending.splice(i, 1)
        const seat = it.seat
        if (it.out) walkOut(f, it.g, seat)
        else it.g.walkTo(routeTo(seat).slice(1), () => it.g.sit(seat))
      }
      for (let i = 0; i < f.nods.length; i++) {
        if (f.nods[i] < 0) continue
        f.nods[i] -= dt
        if (f.nods[i] < 0 && f.guests[i]) f.guests[i].nodK = 0.001
      }
      const p = shop.parties.find(x => x.id === id)
      f.guests.forEach((g, i) => {
        if (p && !f.leaving) {
          const drink = p.phase === 'drink' ? p.t : -1
          const k =
            drink < 0
              ? 0
              : drink < 0.5
                ? 0
                : drink < 1.2
                  ? ease.inOut((drink - 0.5) / 0.7)
                  : drink < 2.6
                    ? 1
                    : drink < 3.2
                      ? 1 - ease.inOut((drink - 2.6) / 0.6)
                      : 0
          g.drinkK = k * (0.85 + 0.15 * Math.sin(i * 2.1))
          const waiting = p.phase === 'order' || p.phase === 'wait' || p.phase === 'ask'
          g.lookK += ((waiting && p.patience / p.patienceMax < 0.4 ? 1 : 0) - g.lookK) * Math.min(1, dt * 2)
          // 端起碗：碗跟手
          const b = f.bowls[i]
          if (b && !flights.some(fl => fl.obj === b.group)) {
            const [x, y, z] = tableBowlSpot(p.seats[i] ?? p.seats[0])
            if (g.drinkK > 0.01) {
              g.hand.getWorldPosition(v2)
              v2.y -= 0.06
              b.group.position.set(x, y, z).lerp(v2, Math.min(1, g.drinkK * 1.1))
              b.group.rotation.x = -g.drinkK * 0.5 * Math.cos(seatYaw(p.seats[i]))
            } else {
              b.group.position.set(x, y, z)
              b.group.rotation.set(0, 0, 0)
            }
            // 喝完碗见底
            if (p.phase === 'drink' && p.t > 2.4) b.setFill(Math.max(0.08, 0.95 - (p.t - 2.4) * 1.2))
            if (p.phase === 'ask' || p.phase === 'wait') b.setFill(0.06)
          }
        }
        if (g.nodK > 0) g.nodK = g.nodK >= 1 ? 0 : Math.min(1, g.nodK + dt * 2.2)
        g.update(dt, time)
      })
      if (f.leaving && f.done >= f.guests.length) figures.delete(id)
    }

    if (topLand >= 0) {
      topLand -= dt
      if (topLand < 0) {
        const added = [...(st.top?.added ?? [])].filter((x): x is Sprinkle => x !== 'baba')
        for (const b of tray) b.setToppings(added)
      }
    }

    // 飞的碗
    for (let i = flights.length - 1; i >= 0; i--) {
      const fl = flights[i]
      fl.t += dt
      const k = Math.max(0, Math.min(1, fl.t / fl.dur))
      const kk = ease.inOut(k)
      fl.obj.position.lerpVectors(fl.from, fl.to, kk)
      fl.obj.position.y += Math.sin(k * Math.PI) * fl.arc
      if (k >= 1) flights.splice(i, 1)
    }

    // 灶火
    let heat = 0.42
    if (st.step === 'roast') heat = 0.72
    else if (st.step === 'pound') heat = 0.5
    else if (st.step === 'boil' && st.boil) heat = Math.min(1, st.boil.fuel / 1.1)
    else if (shop.potLevel() > 0.2) heat = 0.38
    logT += dt
    if (logT < 0.55) {
      const k = ease.inOut(logT / 0.55)
      const L = stove.log
      L.visible = true
      L.position.set(
        WOOD.x + (POT.x + 0.05 - WOOD.x) * k,
        SH + 0.12 + Math.sin(k * Math.PI) * 0.22 - k * 0.2,
        WOOD.z + (POT.z + 0.4 - WOOD.z) * k,
      )
      L.rotation.set(0, k * 1.4, 0)
      L.scale.setScalar(1 - k * 0.6)
      if (logT + dt >= 0.55) {
        heatKick = 1
        for (let i = 0; i < 12; i++)
          ss.sparks.spawn({
            x: POT.x + (Math.random() - 0.5) * 0.3, // rng:visual
            y: SH + 0.04,
            z: POT.z + 0.32,
            vx: (Math.random() - 0.5) * 0.8, // rng:visual
            vy: 0.8 + Math.random() * 1.2, // rng:visual
            vz: Math.random() * 0.4, // rng:visual
            life: 0.5 + Math.random() * 0.6, // rng:visual
            size: 0.014,
            r: 1,
            g: 0.6,
            b: 0.2,
            a: 1,
            drag: 1.2,
            lift: -1,
          })
      }
    } else stove.log.visible = false
    heatKick *= Math.exp(-dt * 3)
    ss.heat = Math.min(1.15, heat + heatKick * 0.35)

    drawPot(dt)
    drawTools(dt)
    ss.render(dt)
  }

  const seatYaw = (s?: Seat) => s?.yaw ?? 0

  function drawPot(dt: number): void {
    const U = stove.contentsMat.uniforms
    U.uTime.value = time
    const lvl = shop.potLevel()
    stove.leaves.count = 0
    if (st.step === 'roast' && st.roast) {
      const r = st.roast
      if (st.holding) swirl += dt * (2 + st.stir * 9)
      placeContents(0.12)
      ;(U.uColor.value as THREE.Color).copy(OIL)
      U.uGrain.value = 0
      U.uBoil.value = 0
      U.uFoam.value = 0
      U.uSheen.value = 1.2
      const k = Math.min(1, r.done / ROAST_WINDOW[1])
      roastCol.copy(LEAF_GREEN).lerp(LEAF_ROAST, k)
      drawLeaves(0.12, {
        scale: 1,
        spread: 1,
        lift: 0.02,
        color: roastCol,
        scorch: Math.max(r.scorch * 0.8, r.burnt ? 0.85 : 0),
        bob: st.holding ? 0.6 + st.stir : 0,
      })
      const smoke = st.holding && Math.random() < dt * (2.5 + st.stir * 5) // rng:visual
      if (smoke) puff(POT.x, POT.y - 0.04, POT.z, 0.5, Math.min(1, r.scorch))
    } else if (st.step === 'pound' && st.pound) {
      const p = st.pound
      const hit = p.beats.filter(b => b.hit && b.hit !== 'miss').length / p.beats.length
      placeContents(0.14)
      ;(U.uColor.value as THREE.Color).copy(LEAF_ROAST).lerp(PASTE, hit)
      U.uGrain.value = 0.6 + hit * 0.4
      U.uBoil.value = 0
      U.uFoam.value = 0
      U.uSheen.value = 0.5
      drawLeaves(0.14, {
        scale: 1 - hit * 0.7,
        spread: 1 - hit * 0.25,
        lift: 0.02 * (1 - hit),
        color: LEAF_ROAST,
        scorch: st.roast?.burnt ? 0.85 : 0,
        bob: 0,
      })
    } else if (st.step === 'boil' && st.boil) {
      const b = st.boil
      const l = levelOf(Math.max(0.6, b.water))
      placeContents(l)
      const cook = Math.min(1, Math.max(0, (b.temp - 0.35) / 0.6)) * Math.min(1, b.water / 2)
      ;(U.uColor.value as THREE.Color).copy(PASTE).lerp(TEA, cook)
      U.uGrain.value = (1 - cook) * 0.6
      const boil = b.waterDone ? Math.max(0, Math.min(1, (b.temp - 0.55) / 0.4)) : 0
      U.uBoil.value = boil
      U.uFoam.value = b.waterDone && b.temp > 1 ? Math.min(1, (b.temp - 1) * 4) : 0
      U.uSheen.value = 0.8
      if (b.water > 0.3)
        drawLeaves(l, {scale: 0.35, spread: 0.7, lift: 0, color: LEAF_ROAST, scorch: 0, bob: boil * 0.3})
      swirl += dt * (0.3 + boil * 1.2)
      if (Math.random() < dt * (b.waterDone ? 1.5 + b.temp * 7 : 1.5)) puff(POT.x, POT.y, POT.z, 0.8) // rng:visual
      const foamPop = U.uFoam.value > 0.3 && Math.random() < dt * 8 // rng:visual
      if (foamPop) splash(POT.x - 0.2, POT.y + 0.01, POT.z + 0.1, [0.85, 0.8, 0.65], 2, 0.3)
    } else if (lvl > 0.05) {
      placeContents(levelOf(lvl))
      ;(U.uColor.value as THREE.Color).copy(TEA)
      U.uGrain.value = 0
      U.uBoil.value = 0.25
      U.uFoam.value = 0
      U.uSheen.value = 0.9
      if (Math.random() < dt * 3) puff(POT.x, POT.y, POT.z, 0.8) // rng:visual
    } else stove.contents.visible = false
    U.uSwirl.value = swirl * 0.2
  }

  function drawTools(dt: number): void {
    // 锅：滤茶时抬起来，嘴对着当前这只碗倾
    const straining = st.step === 'strain' && !!st.strain && !st.strain.over
    liftK += ((straining ? 1 : 0) - liftK) * Math.min(1, dt * 6)
    const wantTilt = straining ? (st.holding ? 0.16 + st.tilt * 0.56 : 0.1) : 0
    tiltNow += (wantTilt - tiltNow) * Math.min(1, dt * 10)
    const pot = stove.pot
    pot.rotation.set(0, -0.32, tiltNow)
    stove.contents.rotation.z = -tiltNow
    stove.leaves.rotation.z = -tiltNow
    const cur = straining ? tray[Math.min(tray.length - 1, must(st.strain).current)] : null
    if (cur) {
      pot.updateMatrixWorld()
      v.copy(spoutLocal).applyEuler(pot.rotation)
      v2.copy(cur.group.position)
        .add(v.negate())
        .add(sc.set(0, 0.15, 0))
      potPos.lerp(v2, Math.min(1, dt * 7))
    } else potPos.lerp(potBase, Math.min(1, dt * 7))
    pot.position.lerpVectors(potBase, potPos, Math.min(1, liftK * 1.2))
    if (potShake > 0) {
      pot.position.y -= Math.sin(potShake * Math.PI) * 0.006
      potShake = Math.max(0, potShake - dt * 6)
    }

    // 滤网、茶流
    const strainer = stove.strainer
    if (cur) {
      v.copy(cur.group.position).add(sc.set(0, 0.1, 0))
      strainer.position.lerp(v, Math.min(1, dt * 10))
      strainer.rotation.y = -0.4
      stove.potSpout.getWorldPosition(v)
      const flow = st.holding ? Math.max(0, st.tilt - 0.12) : 0
      v2.copy(cur.group.position).add(sc.set(0, 0.07, 0))
      ss.tea.set(v, v2, 0.006 + flow * 0.012, flow > 0 && must(st.strain).pot > 0 ? 0.95 : 0)
      for (const [i, f] of must(st.strain).fills.entries()) tray[i]?.setFill(f)
      if (flow > 0 && Math.random() < dt * 10) puff(v2.x, v2.y + 0.02, v2.z, 0.15) // rng:visual
    } else {
      strainer.position.lerp(strainerRest, Math.min(1, dt * 8))
      strainer.rotation.y = 0
      ss.tea.set(v, v, 0, 0)
    }
    strainer.visible = st.step === 'strain' || strainer.position.distanceTo(strainerRest) > 0.02

    // 水壶
    const pouring = st.step === 'boil' && !!st.boil && !st.boil.waterDone
    kettleK += ((pouring ? 1 : 0) - kettleK) * Math.min(1, dt * 6)
    const kt = stove.kettle
    kt.position.lerpVectors(kettleRest.pos, kettlePour.pos, ease.inOut(kettleK))
    kt.position.y += Math.sin(kettleK * Math.PI) * 0.06
    kt.rotation.set(0, kettleRest.yaw + (kettlePour.yaw - kettleRest.yaw) * ease.inOut(kettleK), 0)
    const tip = pouring && must(st.boil).pouring ? 1 : 0
    kt.rotation.z = -tip * 0.55 * kettleK
    if (tip && kettleK > 0.8) {
      stove.kettleSpout.getWorldPosition(v)
      v2.set(POT.x - 0.06, POT.y - POT.depth + 0.006 + levelOf(must(st.boil).water) * (POT.depth - 0.006), POT.z)
      ss.water.set(v, v2, 0.012, 0.85)
      if (Math.random() < dt * 14) splash(v2.x, v2.y + 0.01, v2.z, [0.85, 0.9, 0.95], 1, 0.4) // rng:visual
    } else ss.water.set(v, v, 0, 0)

    // 茶槌
    const ml = stove.mallet
    strikeT += dt
    if (st.step === 'roast') {
      const a = swirl
      ml.position.set(POT.x + Math.cos(a) * 0.1, POT.y - 0.1, POT.z + Math.sin(a) * 0.08)
      ml.rotation.set(0.6, 0, -0.35 + Math.sin(a) * 0.15)
    } else if (st.step === 'pound' && st.pound) {
      const charge = poundCharge(st.pound)
      let h = 0.14 + charge * 0.18
      if (strikeT < 0.05) h = (0.14 + (strikeHeavy ? 0.18 : 0)) * (1 - strikeT / 0.05)
      else if (strikeT < 0.3) h = 0.14 * ease.out((strikeT - 0.05) / 0.25)
      ml.position.set(POT.x - 0.02, POT.y - 0.115 + h, POT.z + 0.02)
      ml.rotation.set(0.35 - charge * 0.25, 0, 0.1)
    } else {
      ml.position.lerp(malletRest, Math.min(1, dt * 8))
      ml.rotation.set(Math.PI / 2, 0, 0.9)
    }
  }

  return {
    update,
    /** 托盘上第 i 只碗（滤茶时环形表跟着它） */
    trayBowl(i: number): THREE.Object3D | null {
      return tray[i]?.group ?? null
    },
    /** 一桌客人头顶（气泡锚点，世界坐标） */
    head(partyId: number, out: THREE.Vector3): THREE.Vector3 | null {
      const f = figures.get(partyId)
      const p = shop.parties.find(x => x.id === partyId)
      if (!p) return null
      const g = f?.guests.find(x => !x.walking) ?? f?.guests[0]
      if (g) return g.headWorld(out)
      const s = p.seats[0]
      return out.set(s.x, 1.55, s.z)
    },
    /** 点到哪桌客人：屏幕坐标附近的那桌 */
    partyAt(x: number, y: number): number | null {
      const tmp = {x: 0, y: 0, on: false}
      let best: number | null = null
      let bestD = 90
      for (const p of shop.parties) {
        if (p.phase === 'leave') continue
        const [tx, tz] = TABLES[p.table]
        ss.project(v.set(tx, 0.9, tz), tmp)
        const d = Math.hypot(tmp.x - x, tmp.y - y)
        if (tmp.on && d < bestD) {
          bestD = d
          best = p.id
        }
      }
      return best
    },
    dispose(): void {
      for (const f of figures.values()) for (const g of f.guests) g.dispose()
      figures.clear()
      pool.dispose()
    },
  }
}

export type View = ReturnType<typeof createView>
