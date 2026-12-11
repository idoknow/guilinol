/**
 * 酸嘢摊工作台（docs/stall.md「酸嘢摊」）：在三轮车台面上真做一袋。
 *
 *   点坛子      夹一大块果到砧板（键 1–5）
 *   点砧板      切一刀，三刀切成小块，自己滑进摇盒（空格）
 *   点粉瓶      往盒里撒粉：辣椒粉 / 酸梅粉 / 盐（Z X C）
 *   点盒盖      扣上 / 打开（Q）；扣上后左右拖动摇盒 = 甩，甩六下果块挂满粉变色（A D 交替）
 *   按住摇盒    盒盖开着时把盒端到秤上往袋里倒，按得越久倒得越快，看秤上的克数松手（按住 E）
 *   点袋子      扎口、插竹签、递给客人（Enter）；倒掉重来（Backspace）；换单（Tab）
 *
 * 打分在 sim.ts：果子、粉、甩匀、斤两（±5% 算刚好，底座给小费）。
 */
import * as T from 'three'
import type {StallHost, StallOrder, StallPointer, StallWorkbench} from '../../contract'
import type {BoothWork} from './booth'
import {PIECE_CAP} from './booth'
import {BAG_Y, SCREEN_X, SY} from './layout'
import {
  CHOPS,
  EXACT,
  FRUITS,
  type FruitId,
  grabsFor,
  POUR_LINGER_S,
  POUR_TAIL_S,
  pourRate,
  SEASONS,
  type SeasonId,
  SHAKES,
  type SuanyeSpec,
  scoreServe,
  weightName,
} from './sim'

type Space = 'root' | 'box' | 'bag'

interface Piece {
  fruit: number
  /** 克：这一大块的克数平均分给它的小块。 */
  grams: number
  at: 'fly' | 'board' | 'slide' | 'box' | 'fall' | 'bag'
  space: Space
  p: T.Vector3
  from: T.Vector3
  to: T.Vector3
  t: number
  dur: number
  arc: number
  rot: T.Euler
  spin: T.Vector3
  size: number
  /** 板上整块时的相对位置（切开后按刀数散开）。 */
  home: T.Vector3
  /** 挂粉程度 0–1 与粉色（落袋时定格）。 */
  mix: number
  mixHex: number
}

const BOX_HOME = new T.Vector3(SY.box.x, 0, SY.box.z)
/** 倒秤积分步长（秒），跟帧率无关。 */
const POUR_SUB_S = 1 / 60
/** 卡帧时一帧最多倒这么多秒的量（秒）。 */
const POUR_FRAME_MAX_S = 1 / 20
const BOX_POUR = new T.Vector3(SY.scale.x + 0.11, 0.2, SY.scale.z)
const LID_REST = new T.Vector3(SY.lidRest.x, 0.012, SY.lidRest.z)
const BOARD_C = new T.Vector3(SY.board.x + 0.02, SY.board.t, SY.board.z + 0.01)
const KNIFE_REST = new T.Vector3(SY.board.x + 0.13, SY.board.t + 0.004, SY.board.z - 0.075)
const KNIFE_UP = new T.Vector3(SY.board.x + 0.08, SY.board.t + 0.1, SY.board.z + 0.01)
/** 盒子最多装多少克。 */
const BOX_MAX = 900

const SEASON_HEX: Record<SeasonId, number> = {chili: 0xc8321e, plum: 0x6e3236, salt: 0xf4efe2}

/** 粉的混合色：辣椒最显色、酸梅其次，盐只让颜色发白一点。 */
const hexCache = new Map<string, number>()
function seasonHex(s: ReadonlySet<SeasonId>): number {
  if (!s.size) return 0
  const key = [...s].sort().join()
  const hit = hexCache.get(key)
  if (hit != null) return hit
  const c = new T.Color(0, 0, 0)
  let w = 0
  for (const id of s) {
    const k = id === 'chili' ? 1 : id === 'plum' ? 0.7 : 0.25
    c.add(new T.Color(SEASON_HEX[id]).multiplyScalar(k))
    w += k
  }
  const hex = c.multiplyScalar(1 / w).getHex()
  hexCache.set(key, hex)
  return hex
}

const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3
const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)

export function openSuanyeBench(host: StallHost<SuanyeSpec>, w: BoothWork): StallWorkbench {
  const pieces: Piece[] = []
  const m4 = new T.Matrix4()
  const q = new T.Quaternion()
  const v = new T.Vector3()
  const one = new T.Vector3(1, 1, 1)
  const col = new T.Color()
  const col2 = new T.Color()
  const bottleHome = new T.Vector3()

  // ── 做单状态 ──
  let board: {fruit: number; chops: number; pieces: Piece[]; anim: number} | null = null
  const box = {grams: 0, fruits: new Set<FruitId>(), season: new Set<SeasonId>(), shakes: 0}
  const bag = {grams: 0, fruits: new Set<FruitId>(), season: new Set<SeasonId>(), shake: 1}
  let lidOn = 0 // 0 打开（靠在旁边） … 1 扣在盒上
  let lidGoal = 0
  let lidAutoOpen = 0
  let carry = 0 // 0 盒在原位 … 1 端到秤上倾倒
  let pourBy: 'key' | number | null = null
  let pourHeld = 0
  let pourTail = 0
  let pourLinger = 0 // 松手后盒子还在秤上停的秒数
  let tilt = 0 // 盒子倾倒角度 0…1（停在秤上时半倾）
  let pourDebt = 0
  let shakeKick = 0
  let dragOffset = 0
  let lastKeyDir = 0
  let knifeT = 1 // 一刀的动画 0..1
  let knifeUp = 0
  const bottleT = [1, 1, 1]
  const bottleDust = [0, 0, 0]
  let packing: {t: number; orderId: string; served: boolean} | null = null
  let bagIn = 1 // 新袋子冒出来

  // ── 订单 ──
  let sel: string | null = null
  const waited = new Map<string, number>()
  const orders = () => host.orders() as readonly StallOrder<SuanyeSpec>[]
  const selected = () => orders().find(o => o.id === sel) ?? null
  const pickHead = () => {
    sel = orders()[0]?.id ?? null
  }
  pickHead()

  let lastToast = ''
  let lastToastAt = 0
  const toast = (text: string, ms = 2200) => {
    const now = performance.now()
    if (text === lastToast && now - lastToastAt < 1200) return
    lastToast = text
    lastToastAt = now
    host.toast(text, ms)
  }

  // ── 果块（摆放、翻滚的抖动是纯视觉随机） ──
  const jit = () => Math.random() - 0.5 // rng:visual
  const boxSpot = (i: number) =>
    new T.Vector3(
      Math.cos(i * 2.4) * (0.012 + ((i * 7) % 5) * 0.011),
      0.016 + Math.floor(i / 9) * 0.014 + jit() * 0.006,
      Math.sin(i * 2.4) * (0.012 + ((i * 7) % 5) * 0.011),
    )
  const bagSpot = (i: number) =>
    new T.Vector3(
      Math.cos(i * 2.1) * (0.01 + ((i * 5) % 4) * 0.012),
      0.016 + Math.floor(i / 7) * 0.013 + jit() * 0.006,
      Math.sin(i * 2.1) * (0.008 + ((i * 5) % 4) * 0.009),
    )
  const inSpace = (s: Space) => pieces.filter(p => p.space === s && (p.at === 'box' || p.at === 'bag'))

  function grab(i: number) {
    if (packing && !packing.served) return
    if (board) return toast('先把砧板上这块切完')
    if (box.grams + FRUITS[i].grams > BOX_MAX) return toast('盒子装不下了，先倒进袋里')
    const f = FRUITS[i]
    if (pieces.length + f.pieces > PIECE_CAP) return toast('台面太满了')
    const jx = SY.jars.xs[i]
    const top = new T.Vector3(jx, SY.jars.h + 0.08, SY.jars.z)
    const list: Piece[] = []
    for (let k = 0; k < f.pieces; k++) {
      const cx = k % 4
      const cy = Math.floor(k / 4)
      const home = new T.Vector3((cx - 1.5) * 0.024, 0.012 + cy * 0.018, (cy - 0.5) * 0.01)
      const p: Piece = {
        fruit: i,
        grams: f.grams / f.pieces,
        at: 'fly',
        space: 'root',
        p: top.clone(),
        from: top.clone().add(new T.Vector3(jit() * 0.02, 0, jit() * 0.02)),
        to: BOARD_C.clone().add(home),
        t: -k * 0.012,
        dur: 0.32,
        arc: 0.12,
        rot: new T.Euler(jit(), jit(), jit()),
        spin: new T.Vector3(jit() * 8, jit() * 8, jit() * 8),
        size: 1,
        home,
        mix: 0,
        mixHex: 0,
      }
      list.push(p)
      pieces.push(p)
    }
    board = {fruit: i, chops: 0, pieces: list, anim: 0}
    w.dust(jx, SY.jars.h + 0.02, SY.jars.z - 0.05, 0xd8361e, 6)
    host.sfx('pop')
  }

  function chop() {
    if (!board) return toast('先点坛子夹一块果')
    if (knifeT < 1 || board.pieces.some(p => p.at === 'fly')) return
    knifeT = 0
    board.chops++
    host.sfx('chop')
    const spread = 0.022 + board.chops * 0.008
    for (const [k, p] of board.pieces.entries()) {
      const cx = k % 4
      const cy = Math.floor(k / 4)
      p.home.set((cx - 1.5) * spread, 0.012, (cy - 0.5) * spread * 1.4)
      p.from.copy(p.p)
      p.to.copy(BOARD_C).add(p.home)
      p.t = 0
      p.dur = 0.12
      p.arc = 0.012
      p.at = 'board'
      p.size = 1 - board.chops * 0.06
    }
    w.dust(BOARD_C.x, BOARD_C.y + 0.02, BOARD_C.z, FRUITS[board.fruit].flesh, 4)
    if (board.chops >= CHOPS) {
      const b = board
      board = null
      const f = FRUITS[b.fruit]
      lidGoal = 0
      const old = box.grams
      box.grams += f.grams
      box.fruits.add(f.id)
      box.shakes = Math.floor((box.shakes * old) / box.grams)
      const base = inSpace('box').length
      b.pieces.forEach((p, k) => {
        p.at = 'slide'
        p.from.copy(BOARD_C).add(p.home)
        p.to.copy(boxSpot(base + k)).add(BOX_HOME)
        p.t = -0.18 - k * 0.025
        p.dur = 0.26
        p.arc = 0.07
      })
    }
  }

  function sprinkle(i: number) {
    if (packing && !packing.served) return
    if (box.grams <= 0) return toast('盒里还没果，先夹果切块')
    if (bottleT[i] < 1) return
    lidGoal = 0
    bottleT[i] = 0
    bottleDust[i] = 0
    const id = SEASONS[i].id
    if (!box.season.has(id)) {
      box.season.add(id)
      box.shakes = Math.floor(box.shakes / 2)
    }
  }

  function toggleLid() {
    if (pourBy !== null) return
    pourLinger = 0
    lidGoal = lidGoal > 0.5 ? 0 : 1
    host.sfx('tap')
  }

  function shakeOnce(dir: number) {
    if (box.grams <= 0) return toast('盒里还没东西')
    shakeKick = dir * SCREEN_X
    if (box.shakes >= SHAKES) return
    box.shakes++
    host.sfx('shake')
    for (const [k, p] of inSpace('box').entries()) {
      p.from.copy(p.p)
      p.to.copy(boxSpot(k + box.shakes * 3))
      p.t = 0
      p.dur = 0.16
      p.arc = 0.03
      p.at = 'box'
    }
    if (box.shakes >= SHAKES) {
      host.sfx('ding')
      lidAutoOpen = 0.45
    }
  }

  function shakeKey(dir: number) {
    if (box.grams <= 0) return toast('盒里还没东西')
    if (pourBy !== null) return
    pourLinger = 0
    if (lidGoal < 0.5) {
      lidGoal = 1
      host.sfx('tap')
      lastKeyDir = 0
    }
    if (lidOn < 0.9) return
    if (dir !== lastKeyDir) shakeOnce(dir)
    lastKeyDir = dir
  }

  function startPour(by: 'key' | number) {
    if (packing && !packing.served) return
    if (box.grams <= 0) return toast('盒里空了，先夹果')
    if (pieces.some(p => p.at === 'slide')) return
    lidGoal = 0
    pourBy = by
    pourHeld = 0
  }
  function stopPour(by: 'key' | number) {
    if (pourBy !== by) return
    pourBy = null
    if (carry >= 0.95) {
      pourTail = Math.min(box.grams, pourRate(pourHeld, pourLeft()) * POUR_TAIL_S)
      pourLinger = POUR_LINGER_S
    }
  }

  /** 选中的单还差几克；没选单就不减速。 */
  function pourLeft() {
    const o = selected()
    return o ? o.spec.grams - bag.grams : Number.POSITIVE_INFINITY
  }

  function transfer(g: number) {
    const amt = Math.min(box.grams, g)
    if (amt <= 0) return
    const shake = box.shakes / SHAKES
    if (bag.grams <= 0) bag.shake = shake
    else bag.shake = Math.min(bag.shake, shake)
    for (const f of box.fruits) bag.fruits.add(f)
    for (const s of box.season) bag.season.add(s)
    box.grams -= amt
    bag.grams += amt
    pourDebt += amt
    // 果块跟着克数一块块落进袋里
    const inBox = inSpace('box')
    const hex = seasonHex(box.season)
    const mix = box.season.size ? 0.15 + 0.45 * shake : 0
    let k = inSpace('bag').length
    while (inBox.length && (pourDebt >= inBox[0].grams * 0.9 || box.grams < 1)) {
      const p = inBox.shift() as Piece
      pourDebt -= p.grams
      p.mix = mix
      p.mixHex = hex
      p.at = 'fall'
      p.space = 'bag'
      v.copy(p.p).applyMatrix4(w.box.matrix)
      p.from.copy(v).sub(w.bag.position)
      p.to.copy(bagSpot(k++))
      p.t = 0
      p.dur = 0.22
      p.arc = -0.02
    }
    if (box.grams < 1) {
      box.grams = 0
      box.fruits.clear()
      box.season.clear()
      box.shakes = 0
      pourDebt = 0
    }
  }

  function dump() {
    if (packing && !packing.served) return
    pieces.length = 0
    board = null
    box.grams = 0
    box.fruits.clear()
    box.season.clear()
    box.shakes = 0
    bag.grams = 0
    bag.fruits.clear()
    bag.season.clear()
    bag.shake = 1
    pourDebt = 0
    pourTail = 0
    host.sfx('tap')
    toast('倒掉了，重新来')
  }

  function pack() {
    if (packing) return
    if (bag.grams < 1) return toast('袋里还是空的：按住摇盒往袋里倒')
    const o = selected()
    if (!o) return toast('还没人点单')
    // 还在半空的尾巴先落进这袋再扎口：算进这单的斤两，也不会漏进下一位的空袋
    if (pourBy !== null) stopPour(pourBy)
    if (pourTail > 0) {
      transfer(pourTail)
      pourTail = 0
    }
    packing = {t: 0, orderId: o.id, served: false}
    pourLinger = 0
    host.sfx('bag')
  }

  function finishServe() {
    if (!packing) return
    const o = orders().find(x => x.id === packing?.orderId) ?? selected()
    if (!o) {
      toast('客人走了，这袋留给下一位')
      w.bagOpen.visible = true
      w.bagTied.visible = false
      w.picks.visible = false
      packing = null
      return
    }
    const score = scoreServe(o.spec, {
      fruits: [...bag.fruits],
      season: [...bag.season],
      shake: bag.shake,
      grams: bag.grams,
    })
    const out = host.serve(o.id, score)
    packing.served = true
    if (out) {
      const head = score.exact ? '刚刚好！' : ''
      toast(`${head}${score.remark} · 收 ¥${out.paid}${out.tip ? ` · 小费 ¥${out.tip}` : ''}`, 2800)
    }
    waited.delete(o.id)
    if (sel === o.id) pickHead()
  }

  function resetBag() {
    for (let i = pieces.length - 1; i >= 0; i--) if (pieces[i].space === 'bag') pieces.splice(i, 1)
    bag.grams = 0
    bag.fruits.clear()
    bag.season.clear()
    bag.shake = 1
    w.bag.position.set(SY.scale.x, BAG_Y, SY.scale.z)
    w.bag.rotation.set(0, 0, 0)
    w.bagOpen.visible = true
    w.bagTied.visible = false
    w.picks.visible = false
    bagIn = 0
  }

  // ── 面板 ──
  const root = document.createElement('div')
  root.className = 'sy'
  root.innerHTML = `
    <div class="sy-tix"></div>
    <div class="sy-row">
      <div class="sy-hint"><b class="sy-hint__n"></b><span class="sy-hint__t"></span><kbd class="sy-hint__k"></kbd></div>
      <button type="button" class="sy-btn" data-act="dump">倒掉<kbd>⌫</kbd></button>
      <button type="button" class="sy-btn is-main" data-act="pack"><span class="sy-btn__t">打包</span><kbd>Enter</kbd></button>
    </div>`
  host.panel.append(root)
  const tix = root.querySelector('.sy-tix') as HTMLElement
  const hintN = root.querySelector('.sy-hint__n') as HTMLElement
  const hintT = root.querySelector('.sy-hint__t') as HTMLElement
  const hintK = root.querySelector('.sy-hint__k') as HTMLElement
  const packBtn = root.querySelector('[data-act="pack"]') as HTMLButtonElement
  const packT = root.querySelector('.sy-btn__t') as HTMLElement
  root.addEventListener('click', e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-id]')
    if (!t) return
    if (t.dataset.act === 'dump') dump()
    else if (t.dataset.act === 'pack') pack()
    else if (t.dataset.id) {
      sel = t.dataset.id
      host.sfx('tap')
    }
  })

  interface TixRow {
    el: HTMLElement
    bar: HTMLElement
    chips: HTMLElement[]
    keys: string[]
    left: number
  }
  let tixKey = ''
  const rows = new Map<string, TixRow>()
  const fruitName = (id: FruitId) => FRUITS.find(f => f.id === id)?.name ?? id
  const seasonName = (id: SeasonId) => (SEASONS.find(s => s.id === id)?.name ?? id).replace('粉', '')

  function renderTickets() {
    const list = orders()
    const key = `${list.map(o => o.id).join(',')}|${sel}`
    if (key === tixKey) return
    tixKey = key
    rows.clear()
    tix.innerHTML = ''
    for (const o of list) {
      const s = o.spec
      const el = document.createElement('button')
      el.type = 'button'
      el.className = `sy-tk${o.id === sel ? ' is-sel' : ''}`
      el.dataset.id = o.id
      const chipKeys = [...s.fruits.map(f => `f:${f}`), ...s.season.map(x => `s:${x}`), 'shake', 'w']
      const chipText = [
        ...s.fruits.map(fruitName),
        ...s.season.map(seasonName),
        '甩匀',
        `${weightName(s.grams)} ${s.grams}克`,
      ]
      el.innerHTML = `<span class="sy-tk__top"><b>${esc(o.label)}</b><em>¥${o.price}</em></span><span class="sy-tk__chips">${chipText
        .map((t, i) => `<i data-k="${chipKeys[i]}">${esc(t)}</i>`)
        .join('')}</span><span class="sy-tk__bar"><i></i></span>`
      tix.append(el)
      rows.set(o.id, {
        el,
        bar: el.querySelector('.sy-tk__bar i') as HTMLElement,
        chips: Array.from(el.querySelectorAll<HTMLElement>('.sy-tk__chips i')),
        keys: chipKeys,
        left: -1,
      })
    }
  }

  let hintKey = ''
  function step(o: StallOrder<SuanyeSpec> | null): [string, string, string] {
    if (packing && !packing.served) return ['5', '扎好口，递给客人', '']
    if (board) return ['1', `切块 ${board.chops}/${CHOPS}${host.touch() ? '：点砧板' : ''}`, '空格']
    if (!o) return ['', box.grams > 0 || bag.grams > 0 ? '等客人点单' : '等客人点单，可以先夹果切好', '']
    const s = o.spec
    const have = (f: FruitId) => box.fruits.has(f) || bag.fruits.has(f)
    const missing = s.fruits.filter(f => !have(f))
    const lo = s.grams * (1 - EXACT)
    if (missing.length || box.grams + bag.grams < lo) {
      const names = (missing.length ? missing : s.fruits).map(fruitName).join('、')
      return ['1', `点坛子夹${names}（${weightName(s.grams)}约夹 ${grabsFor(s.grams)} 块）`, '1–5']
    }
    const needS = s.season.filter(x => !box.season.has(x) && !bag.season.has(x))
    if (needS.length && box.grams > 0)
      return ['2', `撒${needS.map(x => SEASONS.find(y => y.id === x)?.name).join('、')}`, 'Z X C']
    if (box.grams > 0 && box.shakes < SHAKES) {
      if (lidGoal < 0.5) return ['3', '扣上盒盖，左右甩匀', 'Q']
      return ['3', `左右拖动摇盒甩匀 ${box.shakes}/${SHAKES}`, 'A D']
    }
    if (bag.grams < lo && box.grams > 0) {
      const left = Math.round(s.grams - bag.grams)
      if (bag.grams > 0 && left <= 40) return ['4', `还差 ${left} 克，点一下摇盒补一点`, '点 E']
      return ['4', `按住摇盒往袋里倒，要 ${s.grams} 克`, '按住 E']
    }
    const e = (bag.grams - s.grams) / s.grams
    if (Math.abs(e) <= EXACT) return ['5', '刚好！点袋子打包', 'Enter']
    if (e > 0) return ['5', '称多了，打包算送的', 'Enter']
    return ['4', `还差 ${Math.round(s.grams - bag.grams)} 克`, '按住 E']
  }

  function renderPanel() {
    renderTickets()
    const o = selected()
    const [n, t, k] = step(o)
    const hk = `${n}|${t}|${k}`
    if (hk !== hintKey) {
      hintKey = hk
      hintN.textContent = n
      hintN.hidden = !n
      hintT.textContent = t
      hintK.textContent = k
      hintK.hidden = !k
    }
    const can = bag.grams >= 1 && !!o && !packing
    if (packBtn.disabled === can) packBtn.disabled = !can
    const pt = o && bag.grams >= 1 ? `打包 ¥${o.price}` : '打包'
    if (packT.textContent !== pt) packT.textContent = pt
    for (const ord of orders()) {
      const r = rows.get(ord.id)
      if (!r) continue
      const left = Math.max(0, 1 - (waited.get(ord.id) ?? 0) / Math.max(1, ord.patience))
      const lq = Math.round(left * 50) / 50
      if (lq !== r.left) {
        r.left = lq
        r.bar.style.setProperty('--left', String(lq))
        r.el.classList.toggle('is-late', lq < 0.3)
      }
      if (ord.id !== sel) continue
      const s = ord.spec
      r.keys.forEach((key, i) => {
        let ok = false
        if (key.startsWith('f:'))
          ok = box.fruits.has(key.slice(2) as FruitId) || bag.fruits.has(key.slice(2) as FruitId)
        else if (key.startsWith('s:'))
          ok = box.season.has(key.slice(2) as SeasonId) || bag.season.has(key.slice(2) as SeasonId)
        else if (key === 'shake') ok = (box.grams > 0 && box.shakes >= SHAKES) || (bag.grams > 0 && bag.shake >= 1)
        else {
          ok = Math.abs(bag.grams - s.grams) <= s.grams * EXACT
          // 倒秤时这一格跟着秤走：已倒 / 要多少
          const wt = bag.grams >= 1 ? `${Math.round(bag.grams)} / ${s.grams}克` : `${weightName(s.grams)} ${s.grams}克`
          if (r.chips[i].textContent !== wt) r.chips[i].textContent = wt
        }
        if (r.chips[i].classList.contains('is-ok') !== ok) r.chips[i].classList.toggle('is-ok', ok)
      })
    }
  }

  // ── 3D 刷新 ──
  function animatePieces(dt: number) {
    for (const p of pieces) {
      if (p.t < p.dur) {
        p.t += dt
        const k = Math.max(0, Math.min(1, p.t / p.dur))
        const e = ease(k)
        p.p.lerpVectors(p.from, p.to, e)
        p.p.y += Math.sin(Math.PI * k) * p.arc
        if (p.at === 'fly' || p.at === 'slide' || p.at === 'fall') {
          p.rot.x += p.spin.x * dt
          p.rot.y += p.spin.y * dt
          p.rot.z += p.spin.z * dt
        }
        if (k >= 1) {
          if (p.at === 'fly') p.at = 'board'
          else if (p.at === 'slide') {
            // 进盒：换到盒子的局部坐标，之后跟着盒子甩、端
            p.at = 'box'
            p.space = 'box'
            p.p.sub(BOX_HOME)
            p.from.copy(p.p)
            p.to.copy(p.p)
          } else if (p.at === 'fall') p.at = 'bag'
        }
      }
    }
  }

  function writePieces() {
    w.box.updateMatrix()
    w.bag.updateMatrix()
    const boxHex = seasonHex(box.season)
    const boxMix = box.season.size ? 0.15 + 0.45 * (box.shakes / SHAKES) : 0
    let n = 0
    for (const p of pieces) {
      if (n >= PIECE_CAP) break
      v.copy(p.p)
      if (p.space === 'box') v.applyMatrix4(w.box.matrix)
      else if (p.space === 'bag') v.applyMatrix4(w.bag.matrix)
      q.setFromEuler(p.rot)
      const s = p.size
      m4.compose(v, q, one.set(0.02 * s, 0.014 * s, 0.017 * s))
      w.pieces.setMatrixAt(n, m4)
      const f = FRUITS[p.fruit]
      // 没下刀之前是整块带皮的，切开后露出果肉
      col.setHex(p.size > 0.99 && (p.at === 'fly' || p.at === 'board') ? f.skin : f.flesh)
      const hex = p.space === 'bag' ? p.mixHex : boxHex
      const mix = p.space === 'bag' ? p.mix : p.space === 'box' ? boxMix : 0
      if (mix > 0 && hex) col.lerp(col2.setHex(hex), mix)
      w.pieces.setColorAt(n, col)
      n++
    }
    w.pieces.count = n
    w.pieces.instanceMatrix.needsUpdate = true
    if (w.pieces.instanceColor) w.pieces.instanceColor.needsUpdate = true
  }

  function poseBox(dt: number) {
    const pouring = pourBy !== null && box.grams > 0
    if (pouring) pourLinger = 0
    else if (pourLinger > 0) pourLinger = box.grams > 0 ? pourLinger - dt : 0
    const goal = pouring || pourLinger > 0 ? 1 : 0
    carry += Math.sign(goal - carry) * Math.min(Math.abs(goal - carry), dt / 0.2)
    const tiltGoal = pouring || pourTail > 0 ? 1 : 0.55
    tilt += Math.sign(tiltGoal - tilt) * Math.min(Math.abs(tiltGoal - tilt), dt / 0.12)
    if (pourBy !== null && lidGoal > 0.5) lidGoal = 0
    shakeKick *= Math.exp(-dt * 9)
    const sway = shakeKick * 0.035 + dragOffset
    const c = ease(carry)
    w.box.position.lerpVectors(BOX_HOME, BOX_POUR, c)
    w.box.position.x += sway * (1 - c)
    w.box.position.y += Math.abs(shakeKick) * 0.03 * (1 - c)
    w.box.rotation.set(0, 0, 1.05 * c * tilt - sway * 3 * (1 - c))
    // 盒盖：扣在盒上就跟着盒走，打开时斜靠在旁边
    if (lidAutoOpen > 0) {
      lidAutoOpen -= dt
      if (lidAutoOpen <= 0) lidGoal = 0
    }
    lidOn += Math.sign(lidGoal - lidOn) * Math.min(Math.abs(lidGoal - lidOn), dt / 0.16)
    const l = ease(lidOn)
    w.box.updateMatrix()
    v.set(0, SY.box.h + 0.004, 0).applyMatrix4(w.box.matrix)
    w.lid.position.lerpVectors(LID_REST, v, l)
    w.lid.position.y += Math.sin(Math.PI * lidOn) * 0.06
    w.lid.rotation.set(Math.PI * (1 - l), 0, w.box.rotation.z * l)
  }

  function poseKnife(dt: number) {
    const goal = board ? 1 : 0
    knifeUp += Math.sign(goal - knifeUp) * Math.min(Math.abs(goal - knifeUp), dt / 0.18)
    if (knifeT < 1) knifeT = Math.min(1, knifeT + dt / 0.14)
    const u = ease(knifeUp)
    w.knife.position.lerpVectors(KNIFE_REST, KNIFE_UP, u)
    w.knife.position.y -= Math.sin(Math.PI * knifeT) * 0.085 * u
    w.knife.rotation.order = 'YXZ'
    w.knife.rotation.set((Math.PI / 2) * u, Math.PI, 0)
  }

  function poseBottles(dt: number) {
    w.bottles.forEach((b, i) => {
      const home = bottleHome.set(SY.bottles.xs[i], 0, SY.bottles.z)
      if (bottleT[i] >= 1) {
        b.position.copy(home)
        b.rotation.set(0, 0, 0)
        return
      }
      bottleT[i] = Math.min(1, bottleT[i] + dt / 0.75)
      const t = bottleT[i]
      const over = v.set(SY.box.x + 0.02, 0.2, SY.box.z + 0.03)
      const go = t < 0.25 ? ease(t / 0.25) : t > 0.75 ? 1 - ease((t - 0.75) / 0.25) : 1
      b.position.lerpVectors(home, over, go)
      const shake = t > 0.25 && t < 0.75 ? Math.sin((t - 0.25) * 40) * 0.025 : 0
      b.position.y += shake
      b.rotation.set(0, 0, 2.5 * go)
      if (t > 0.28 && t < 0.72) {
        bottleDust[i] -= dt
        if (bottleDust[i] <= 0) {
          bottleDust[i] = 0.06
          w.dust(SY.box.x, 0.13, SY.box.z, SEASONS[i].color, 4)
          if (t < 0.4) host.sfx('pour')
        }
      }
    })
  }

  function poseBag(dt: number) {
    if (bagIn < 1) {
      bagIn = Math.min(1, bagIn + dt / 0.22)
      w.bag.scale.setScalar(0.3 + 0.7 * ease(bagIn))
    }
    if (!packing) return
    packing.t += dt
    const t = packing.t
    if (t > 0.15 && !w.bagTied.visible) {
      w.bagOpen.visible = false
      w.bagTied.visible = true
      w.picks.visible = true
      host.sfx('tap')
    }
    if (t >= 0.32 && !packing.served) finishServe()
    if (!packing) return
    if (t > 0.32) {
      // 递出去：越过玻璃柜往顾客那边
      const k = ease((t - 0.32) / 0.4)
      w.bag.position.set(
        SY.scale.x + (0 - SY.scale.x) * k,
        BAG_Y + Math.sin(Math.PI * Math.min(1, k)) * 0.5 + k * 0.2,
        SY.scale.z + (0.75 - SY.scale.z) * k,
      )
      w.bag.scale.setScalar(1 - 0.7 * k)
    }
    if (t > 0.75) {
      packing = null
      resetBag()
    }
  }

  function pour(dt: number) {
    if (pourBy !== null && box.grams > 0) {
      if (carry >= 0.95) {
        // 按 1/60 s 分步积分，且一帧最多倒 POUR_FRAME_MAX_S 秒的量：卡帧时玩家看不到秤、来不及松手，
        // 不能让一帧把「离斤两越近越慢」那段整个冲过去
        for (let rest = Math.min(dt, POUR_FRAME_MAX_S); rest > 1e-6 && box.grams > 0; rest -= POUR_SUB_S) {
          const h = Math.min(rest, POUR_SUB_S)
          pourHeld += h
          transfer(pourRate(pourHeld, pourLeft()) * h)
        }
        if (Math.random() < dt * 14) w.dust(BOX_POUR.x - 0.07, BOX_POUR.y - 0.02, BOX_POUR.z, 0xd8361e, 1) // rng:visual
      }
    } else if (pourTail > 0) {
      const g = Math.min(pourTail, (pourTail / 0.1) * Math.min(dt, POUR_FRAME_MAX_S) + 0.5)
      pourTail -= g
      transfer(g)
    }
    if (pourBy !== null && box.grams <= 0) pourBy = null
    const o = selected()
    const target = o?.spec.grams ?? 0
    w.setScale(bag.grams, target, target > 0 && Math.abs(bag.grams - target) <= target * EXACT)
  }

  // ── 指针 ──
  let ptr: {id: number; zone: string; x0: number; lastX: number; dir: number; travel: number; counted: boolean} | null =
    null
  function zoneAt(r: T.Raycaster): string | null {
    const hit = r.intersectObjects(w.hits, false)[0]
    return (hit?.object.userData.zone as string) ?? null
  }

  return {
    fixedUpdate(dt) {
      const list = orders()
      list.forEach((o, i) => {
        waited.set(o.id, (waited.get(o.id) ?? 0) + dt * (i === 0 ? 1 : 0.5))
      })
    },
    update(dt) {
      animatePieces(dt)
      poseKnife(dt)
      pour(dt)
      poseBox(dt)
      poseBottles(dt)
      poseBag(dt)
      writePieces()
      if (host.focused) renderPanel()
    },
    onOrder(o) {
      if (!sel || !orders().some(x => x.id === sel)) sel = o.id
    },
    onCancel(id) {
      waited.delete(id)
      if (sel === id) sel = orders().find(o => o.id !== id)?.id ?? null
    },
    onFocus(on) {
      if (!on) {
        pourBy = null
        ptr = null
        dragOffset = 0
      } else {
        if (!sel || !orders().some(x => x.id === sel)) pickHead()
        tixKey = ''
      }
    },
    onPointer(e: StallPointer) {
      if (e.type === 'down') {
        if (ptr) return
        const zone = zoneAt(e.ray)
        if (!zone) return
        ptr = {id: e.id, zone, x0: e.x, lastX: e.x, dir: 0, travel: 0, counted: false}
        if (zone.startsWith('jar:')) grab(Number(zone.slice(4)))
        else if (zone === 'board') chop()
        else if (zone === 'lid') toggleLid()
        else if (zone.startsWith('bottle:')) sprinkle(Number(zone.slice(7)))
        else if (zone === 'bag') pack()
        else if (zone === 'box') {
          if (lidGoal > 0.5) ptr.zone = 'shake'
          else startPour(e.id)
        }
        return
      }
      if (!ptr || e.id !== ptr.id) return
      if (e.type === 'move') {
        if (ptr.zone !== 'shake') return
        const dx = e.x - ptr.lastX
        ptr.lastX = e.x
        if (Math.abs(dx) < 0.5) return
        const s = Math.sign(dx)
        if (s !== ptr.dir) {
          ptr.dir = s
          ptr.travel = 0
          ptr.counted = false
        }
        ptr.travel += dx
        if (!ptr.counted && Math.abs(ptr.travel) >= 14) {
          ptr.counted = true
          shakeOnce(s)
        }
        dragOffset = Math.max(-0.045, Math.min(0.045, SCREEN_X * (e.x - ptr.x0) * 0.0008))
        return
      }
      // up / cancel
      if (ptr.zone === 'box') stopPour(ptr.id)
      dragOffset = 0
      ptr = null
    },
    onKey(code, down) {
      const digit = /^(?:Digit|Numpad)([1-5])$/.exec(code)
      if (digit) {
        if (down) grab(Number(digit[1]) - 1)
        return true
      }
      switch (code) {
        case 'Space':
          if (down) chop()
          return true
        case 'KeyZ':
        case 'KeyX':
        case 'KeyC':
          if (down) sprinkle('ZXC'.indexOf(code.slice(3)))
          return true
        case 'KeyQ':
          if (down) toggleLid()
          return true
        case 'KeyA':
        case 'ArrowLeft':
          if (down) shakeKey(-1)
          return true
        case 'KeyD':
        case 'ArrowRight':
          if (down) shakeKey(1)
          return true
        case 'KeyE':
          if (down && pourBy !== 'key') startPour('key')
          else if (!down) stopPour('key')
          return true
        case 'Enter':
        case 'NumpadEnter':
          if (down) pack()
          return true
        case 'Backspace':
        case 'Delete':
          if (down) dump()
          return true
        case 'Tab': {
          if (!down) return true
          const list = orders()
          if (list.length) {
            const i = list.findIndex(o => o.id === sel)
            sel = list[(i + 1) % list.length].id
            host.sfx('tap')
          }
          return true
        }
      }
      return false
    },
    dispose() {
      root.remove()
      pieces.length = 0
      w.pieces.count = 0
    },
  }
}
