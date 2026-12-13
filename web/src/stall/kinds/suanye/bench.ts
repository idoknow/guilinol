/**
 * 酸嘢摊工作台（docs/stall.md「酸嘢摊」）：在三轮车台面上真做一袋。
 *
 * 选中和操作分开：屏幕中间的小圆圈（准星）选中东西，手上的工具决定点了干什么。物品栏三件：
 *   手（Z）     对着坛子 = 夹一只整果到菜墩（连点连夹，菜墩排三只）；对着粉碗 = 小勺撒进当前盒；
 *               对着摇盒 = 选这盒 / 扣盖 / 甩（连点或左右拖）/ 按住往秤上的袋里倒；对着袋子 = 扎口打包
 *   刀（X）     对着菜墩上的果 = 切一刀，三刀切成小块，滑进当前盒
 *   垃圾桶（C） 点一下就倒：准星对着哪只盒 / 袋子 / 菜墩就倒哪个，没对着就倒当前盒
 * 三只摇盒（绿、红、蓝盖）各装各的，做多了留着卖给下一位（囤货），不用每单倒掉。
 *
 * 桌面快捷键：1–5 夹果、Q E R 撒粉、A D 甩、Enter 打包、Tab 换单、空格 = 这一步的主操作；
 * 触屏没有快捷键，右下大键 = 按准星对着的东西（没对着就做这一步，工具不对先换工具）。
 * 打分在 sim.ts：果子、粉、甩匀、斤两（±8% 算刚好，底座给小费）。
 *
 * 引导：底部步骤条 + 提示条；这一步要点的挂标注、光圈跳动，物品栏该换的工具发光；每次开摊第一单是教学单
 * （左上引导卡逐步讲，`host.rookie` / `graduate`）。
 */
import * as T from 'three'
import type {StallClick, StallHost, StallOrder, StallPad, StallPointer, StallTool, StallWorkbench} from '../../contract'
import {createAnim} from './anim'
import type {BoothWork} from './booth'
import {JAR_WATER, PIECE_CAP} from './booth'
import {ACT_ICONS, FRUIT_ICONS, SEASON_ICONS, TOOL_ICONS} from './icons'
import {FRUIT_SHAPE, PIECE_SHAPES, SY} from './layout'
import {
  CHOPS,
  EXACT,
  FRUITS,
  POUR_LINGER_S,
  POUR_TAIL_S,
  pourRate,
  SEASONS,
  SHAKES,
  type SuanyeSpec,
  scoreServe,
} from './sim'
import {
  BOARD_C,
  BOARD_MAX,
  BOARD_SLOTS,
  clearTub,
  jit,
  lidName,
  newState,
  type Piece,
  POUR_FRAME_MAX_S,
  POUR_SUB_S,
  seasonHex,
  type ToolId,
  TUB_HOMES,
  TUB_MAX,
  TUB_POUR,
  tubSpot,
  bagSpot,
} from './state'
import {SEASON_KEYS, type Step, STEPS, stepOf} from './steps'
import {createPanel} from './tickets'

const TOOL_KEYS: Record<string, ToolId | 'trash'> = {KeyZ: 'hand', KeyX: 'knife', KeyC: 'trash'}
const SHAPE_INDEX = FRUIT_SHAPE.map(sh => PIECE_SHAPES.indexOf(sh))

export function openSuanyeBench(host: StallHost<SuanyeSpec>, w: BoothWork): StallWorkbench {
  const s = newState()
  const v = new T.Vector3()
  const touch = () => host.touch()
  const ctx = {w, touch}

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
  const busy = () => !!s.packing && !s.packing.served
  const cur = () => s.tubs[s.cur]

  const anim = createAnim(s, w, id => host.sfx(id), finishServe)
  const panel = createPanel(host, id => {
    sel = id
    host.sfx('tap')
  })

  // ── 工具 ──
  function setTool(id: ToolId) {
    if (s.tool === id) return
    if (s.pourBy !== null) stopPour(s.pourBy)
    s.tool = id
    host.sfx('tap')
  }
  const toolSay = (id: ToolId) =>
    touch() ? `点物品栏的「${id === 'knife' ? '刀' : '手'}」` : `按 ${id === 'knife' ? 'X' : 'Z'}`
  function wrongTool(zone: string) {
    if (s.tool === 'knife') toast(`刀只能切菜墩上的果，要${zone}先换手（${toolSay('hand')}）`)
    else toast(`先拿刀（${toolSay('knife')}），再对准菜墩上的果切`)
  }

  // ── 夹果、切块 ──
  function grab(i: number) {
    if (busy()) return
    if (s.board.length >= BOARD_MAX) return toast('菜墩上排满三只了，先拿刀切')
    const f = FRUITS[i]
    const si = SHAPE_INDEX[i]
    if (s.pieces.filter(p => SHAPE_INDEX[p.fruit] === si).length + f.pieces > PIECE_CAP)
      return toast('台面太满了，先倒掉一盒')
    const slot = s.board.length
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
        tub: s.cur,
        p: top.clone(),
        from: top.clone().add(new T.Vector3(jit() * 0.02, 0, jit() * 0.02)),
        to: BOARD_C.clone().add(BOARD_SLOTS[slot]).add(home),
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
      s.pieces.push(p)
    }
    s.board.push({fruit: i, chops: 0, pieces: list, slot})
    w.dust(jx, SY.jars.h + 0.02, SY.jars.z - 0.05, JAR_WATER[i], 6)
    host.sfx('pop')
  }

  function chop() {
    const b = s.board[0]
    if (!b) return toast('菜墩上没果，先用手对准坛子夹一只')
    if (s.knifeT < 1 || b.pieces.some(p => p.at === 'fly')) return
    const f = FRUITS[b.fruit]
    const t = cur()
    if (b.chops === CHOPS - 1) {
      if (s.pourBy !== null) return
      if (t.grams + f.grams > TUB_MAX) return toast(`${lidName(s.cur)}那盒满了，先选一只空盒`)
    }
    s.knifeT = 0
    b.chops++
    host.sfx('chop')
    const spread = 0.022 + b.chops * 0.008
    for (const [k, p] of b.pieces.entries()) {
      const cx = k % 4
      const cy = Math.floor(k / 4)
      p.home.set((cx - 1.5) * spread, 0.012, (cy - 0.5) * spread * 1.4)
      p.from.copy(p.p)
      p.to.copy(BOARD_C).add(p.home)
      p.t = 0
      p.dur = 0.12
      p.arc = 0.012
      p.at = 'board'
      p.size = 1 - b.chops * 0.06
    }
    w.dust(BOARD_C.x, BOARD_C.y + 0.02, BOARD_C.z, f.flesh, 4)
    if (b.chops < CHOPS) return
    s.board.shift()
    t.lidGoal = 0
    const old = t.grams
    t.grams += f.grams
    t.fruits.add(f.id)
    t.shakes = Math.floor((t.shakes * old) / t.grams)
    const base = s.pieces.filter(p => p.tub === s.cur && (p.at === 'tub' || p.at === 'slide')).length
    const home = TUB_HOMES[s.cur]
    b.pieces.forEach((p, k) => {
      p.at = 'slide'
      p.tub = s.cur
      p.from.copy(BOARD_C).add(p.home)
      p.to.copy(tubSpot(base + k)).add(home)
      p.t = -0.18 - k * 0.025
      p.dur = 0.26
      p.arc = 0.07
    })
  }

  // ── 撒粉、选盒、扣盖、甩 ──
  function sprinkle(i: number) {
    if (busy()) return
    const t = cur()
    if (t.grams <= 0) return toast(`${lidName(s.cur)}那盒还是空的，先夹果切块`)
    if (s.spoonT[i] < 1) return
    t.lidGoal = 0
    s.spoonT[i] = 0
    s.spoonDust[i] = 0
    s.spoonTub[i] = s.cur
    const id = SEASONS[i].id
    if (!t.season.has(id)) {
      t.season.add(id)
      t.shakes = Math.floor(t.shakes / 2)
    }
  }

  function selectTub(i: number) {
    if (s.pourBy !== null || i === s.cur) return
    s.cur = i
    s.tubs[i].bump = 1
    s.lastKeyDir = 0
    host.sfx('tap')
  }

  function toggleLid(i: number) {
    if (s.pourBy !== null) return
    const t = s.tubs[i]
    if (s.pourTub === i) s.pourLinger = 0
    t.lidGoal = t.lidGoal > 0.5 ? 0 : 1
    t.lidAutoOpen = 0
    host.sfx('tap')
  }

  let tapDir = 1
  function shakeOnce(dir: number) {
    const t = cur()
    if (t.grams <= 0) return toast('盒里还没东西')
    anim.kick(s.cur, dir)
    if (t.shakes >= SHAKES) return
    t.shakes++
    host.sfx('shake')
    let k = 0
    for (const p of s.pieces) {
      if (p.tub !== s.cur || p.at !== 'tub') continue
      p.from.copy(p.p)
      p.to.copy(tubSpot(k++ + t.shakes * 3))
      p.t = 0
      p.dur = 0.16
      p.arc = 0.03
    }
    if (t.shakes >= SHAKES) {
      host.sfx('ding')
      t.lidAutoOpen = 0.45
    }
  }

  function shakeKey(dir: number) {
    const t = cur()
    if (t.grams <= 0) return toast('盒里还没东西')
    if (s.pourBy !== null) return
    if (s.pourTub === s.cur) s.pourLinger = 0
    if (t.lidGoal < 0.5) {
      t.lidGoal = 1
      host.sfx('tap')
      s.lastKeyDir = 0
    }
    if (t.lidOn < 0.9) return
    if (dir !== s.lastKeyDir) shakeOnce(dir)
    s.lastKeyDir = dir
  }

  // ── 倒秤 ──
  function startPour(by: 'key' | number) {
    if (busy()) return
    const t = cur()
    if (t.grams <= 0) return toast(`${lidName(s.cur)}那盒是空的`)
    if (s.pieces.some(p => p.at === 'slide' && p.tub === s.cur)) return
    // 上一盒松手后还在半空的尾巴先落完，再换这盒倒
    if (s.pourTail > 0) {
      transfer(s.pourTail)
      s.pourTail = 0
    }
    t.lidGoal = 0
    t.lidAutoOpen = 0
    s.pourBy = by
    s.pourTub = s.cur
    s.pourHeld = 0
  }
  function stopPour(by: 'key' | number) {
    if (s.pourBy !== by) return
    s.pourBy = null
    s.pourUpAt = performance.now()
    const t = s.tubs[s.pourTub]
    if (t.carry >= 0.95) {
      s.pourTail = Math.min(t.grams, pourRate(s.pourHeld, pourLeft()) * POUR_TAIL_S)
      s.pourLinger = POUR_LINGER_S
    }
  }

  /** 选中的单还差几克；没选单就不减速。 */
  function pourLeft() {
    const o = selected()
    return o ? o.spec.grams - s.bag.grams : Number.POSITIVE_INFINITY
  }

  function transfer(g: number) {
    const i = s.pourTub
    const t = s.tubs[i]
    const bag = s.bag
    const amt = Math.min(t.grams, g)
    if (amt <= 0) return
    const shake = t.shakes / SHAKES
    if (bag.grams <= 0) bag.shake = shake
    else bag.shake = Math.min(bag.shake, shake)
    for (const f of t.fruits) bag.fruits.add(f)
    for (const x of t.season) bag.season.add(x)
    t.grams -= amt
    bag.grams += amt
    s.pourDebt += amt
    // 果块跟着克数一块块落进袋里
    const inTub = s.pieces.filter(p => p.tub === i && p.at === 'tub')
    const hex = seasonHex(t.season)
    const mix = t.season.size ? 0.15 + 0.45 * shake : 0
    let k = s.pieces.filter(p => p.space === 'bag').length
    const m = w.tubs[i].matrix
    while (inTub.length && (s.pourDebt >= inTub[0].grams * 0.9 || t.grams < 1)) {
      const p = inTub.shift() as Piece
      s.pourDebt -= p.grams
      p.mix = mix
      p.mixHex = hex
      p.at = 'fall'
      p.space = 'bag'
      v.copy(p.p).applyMatrix4(m)
      p.from.copy(v).sub(w.bag.position)
      p.to.copy(bagSpot(k++))
      p.t = 0
      p.dur = 0.22
      p.arc = -0.02
    }
    if (t.grams < 1) {
      clearTub(t)
      s.pourDebt = 0
    }
  }

  function pour(dt: number) {
    const t = s.tubs[s.pourTub]
    if (s.pourBy !== null && t.grams > 0) {
      if (t.carry >= 0.95) {
        // 按 1/60 s 分步积分，且一帧最多倒 POUR_FRAME_MAX_S 秒的量：卡帧时玩家看不到秤、来不及松手，
        // 不能让一帧把「离斤两越近越慢」那段整个冲过去
        for (let rest = Math.min(dt, POUR_FRAME_MAX_S); rest > 1e-6 && t.grams > 0; rest -= POUR_SUB_S) {
          const h = Math.min(rest, POUR_SUB_S)
          s.pourHeld += h
          transfer(pourRate(s.pourHeld, pourLeft()) * h)
        }
        if (Math.random() < dt * 14) w.dust(TUB_POUR.x - 0.07, TUB_POUR.y - 0.02, TUB_POUR.z, 0xd8361e, 1) // rng:visual
      }
    } else if (s.pourTail > 0) {
      const g = Math.min(s.pourTail, (s.pourTail / 0.1) * Math.min(dt, POUR_FRAME_MAX_S) + 0.5)
      s.pourTail -= g
      transfer(g)
    }
    if (s.pourBy !== null && t.grams <= 0) s.pourBy = null
    const o = selected()
    const target = o?.spec.grams ?? 0
    w.setScale(s.bag.grams, target, target > 0 && Math.abs(s.bag.grams - target) <= target * EXACT)
  }

  // ── 倒掉 ──
  function dumpTub(i: number) {
    // 正在扎口也能倒盒：袋子已经离秤，盒里的货不牵扯这一单
    if (s.pourBy !== null && s.pourTub === i) s.pourBy = null
    if (s.pourTub === i) s.pourTail = 0
    for (let k = s.pieces.length - 1; k >= 0; k--) {
      const p = s.pieces[k]
      if (p.tub === i && (p.at === 'tub' || p.at === 'slide')) s.pieces.splice(k, 1)
    }
    clearTub(s.tubs[i])
    host.sfx('tap')
    toast(`倒掉了${lidName(i)}那盒`)
  }
  function dumpBag() {
    if (busy()) return toast('正在扎口递给客人，等一下')
    if (s.pourBy !== null) stopPour(s.pourBy)
    s.pourTail = 0
    anim.resetBag()
    s.bagIn = 1
    host.sfx('tap')
    toast('袋子倒掉了，重新装')
  }
  function dumpBoard() {
    for (const b of s.board) for (const p of b.pieces) s.pieces.splice(s.pieces.indexOf(p), 1)
    s.board.length = 0
    host.sfx('tap')
    toast('菜墩清干净了')
  }
  /** 垃圾桶：准星对着谁倒谁；没对着就按这一步要倒的，再不然倒当前盒。 */
  function trash() {
    const at = host.target?.() ?? null
    const tubAt = at && /^(?:tub|lid):(\d)$/.exec(at)
    if (tubAt && s.tubs[Number(tubAt[1])].grams > 0) return dumpTub(Number(tubAt[1]))
    if (at === 'bag' && s.bag.grams > 0) return dumpBag()
    if (at === 'board' && s.board.length) return dumpBoard()
    // 正在扎口：没对准具体哪盒就先不倒，免得顺手把当前盒倒了
    if (busy()) return toast('正在扎口递给客人，要倒哪盒先把准星对准它')
    const st = stepOf(s, selected(), ctx)
    if (st.id === 'dump') return st.tub < 0 ? dumpBag() : dumpTub(st.tub)
    if (cur().grams > 0) return dumpTub(s.cur)
    if (s.bag.grams > 0) return dumpBag()
    toast('准星对准要倒的盒子或袋子，再点垃圾桶')
  }

  // ── 打包、结账 ──
  function pack() {
    if (s.packing) return
    if (s.bag.grams < 1) return toast('袋里还是空的：拿手对准摇盒，按住往袋里倒')
    const o = selected()
    if (!o) return toast('还没人点单')
    // 还在半空的尾巴先落进这袋再扎口：算进这单的斤两，也不会漏进下一位的空袋
    if (s.pourBy !== null) stopPour(s.pourBy)
    if (s.pourTail > 0) {
      transfer(s.pourTail)
      s.pourTail = 0
    }
    s.packing = {t: 0, orderId: o.id, served: false}
    s.pourLinger = 0
    host.sfx('bag')
  }

  // 教学单：每次开摊第一单
  let tutor = !!host.rookie
  /** 出师提示等上一条收钱提示放完再出（秒）。 */
  let gradIn = 0

  function finishServe() {
    const pk = s.packing
    if (!pk) return
    const o = orders().find(x => x.id === pk.orderId) ?? selected()
    // 没递出去：解开袋口，袋里的留着（给下一位，或记账没写上时再递一次）
    const untie = () => {
      w.bagOpen.visible = true
      w.bagTied.visible = false
      w.picks.visible = false
      s.packing = null
    }
    if (!o) {
      toast('客人走了，这袋留给下一位')
      return untie()
    }
    const bag = s.bag
    const score = scoreServe(o.spec, {
      fruits: [...bag.fruits],
      season: [...bag.season],
      shake: bag.shake,
      grams: bag.grams,
    })
    const out = host.serve(o.id, score)
    if (!out) return untie()
    pk.served = true
    const head = score.exact ? '刚刚好！' : ''
    toast(`${head}${score.remark} · 收 ¥${out.paid}${out.tip ? ` · 小费 ¥${out.tip}` : ''}`, 2800)
    if (tutor) {
      tutor = false
      host.graduate?.()
      host.guide?.(null)
      host.calm?.(false)
      gradIn = 2.9
    }
    waited.delete(o.id)
    if (sel === o.id) pickHead()
  }

  // ── 摇盒上点一下（手）：没选中就选中；选中了按盒子现状扣盖 / 甩 / 开盖 / 倒 ──
  type TubAct = 'pick' | 'lid' | 'shake' | 'open' | 'pour' | 'empty'
  function tubAct(i: number, onLid = false): TubAct {
    if (i !== s.cur) return 'pick'
    const t = s.tubs[i]
    if (onLid && t.lidGoal < 0.5) return 'lid'
    if (t.grams <= 0) return 'empty'
    if (t.lidGoal > 0.5) return t.shakes < SHAKES ? 'shake' : 'open'
    return t.season.size && t.shakes < SHAKES ? 'lid' : 'pour'
  }
  const TUB_ACT_TEXT: Record<TubAct, string> = {
    pick: '选这盒',
    lid: '扣盖',
    shake: '甩',
    open: '开盖',
    pour: '按住倒',
    empty: '',
  }

  // ── 台面上能点的东西：准星对上时显示「拿着现在的工具点了干什么 · 是什么」 ──
  const hitOf = (zone: string) => w.hits.find(h => h.userData.zone === zone)
  const boardAnchor = hitOf('board') ?? w.jars[0]
  const jarClicks = FRUITS.map(
    (f, i): StallClick => ({
      id: `jar:${i}`,
      at: w.jars[i],
      r: SY.jars.r * 1.3,
      drop: SY.jars.h / 2 + 0.02,
      text: `${f.name}坛`,
      key: String(i + 1),
      act: '',
    }),
  )
  const boardClick: StallClick = {id: 'board', at: boardAnchor, r: SY.board.r + 0.03, drop: 0.07, text: '菜墩', act: ''}
  const bowlClicks = SEASONS.map(
    (sn, i): StallClick => ({
      id: `bowl:${i}`,
      at: w.bowls[i],
      r: SY.bowls.r * 1.35,
      drop: SY.bowls.h / 2,
      text: sn.name,
      key: SEASON_KEYS[i],
      act: '',
    }),
  )
  const tubClicks = s.tubs.map(
    (_, i): StallClick => ({
      id: `tub:${i}`,
      at: w.tubs[i],
      hit: hitOf(`tub:${i}`),
      r: SY.tubs.r * 1.35,
      text: lidName(i),
      act: '',
    }),
  )
  const bagClick: StallClick = {id: 'bag', at: w.bag, hit: hitOf('bag'), r: 0.1, text: '袋子', key: 'Enter', act: ''}
  host.clicks?.([...jarClicks, boardClick, ...bowlClicks, ...tubClicks, bagClick])

  const tubWords = (i: number) => {
    const t = s.tubs[i]
    if (t.grams <= 0) return `${lidName(i)} · 空盒`
    const fr = [...t.fruits].map(f => FRUITS.find(x => x.id === f)?.name ?? f).join('')
    const se = [...t.season].map(x => (SEASONS.find(y => y.id === x)?.name ?? x).replace('粉', '')).join('')
    return `${lidName(i)} · ${fr}${se ? ` ${se}` : ''} ${Math.round(t.grams)}克${t.shakes >= SHAKES ? ' 已甩匀' : ''}`
  }
  function syncClicks() {
    const hand = s.tool === 'hand'
    const knife = s.tool === 'knife'
    for (const c of jarClicks) c.act = hand && s.board.length < BOARD_MAX && !busy() ? '夹一只' : ''
    const head = s.board[0]
    boardClick.text = head ? `${FRUITS[head.fruit].name} ${head.chops}/${CHOPS}` : '菜墩'
    boardClick.act = knife && head ? '切' : ''
    for (const c of bowlClicks) c.act = hand && cur().grams > 0 ? `撒进${lidName(s.cur)}` : ''
    tubClicks.forEach((c, i) => {
      c.text = tubWords(i)
      c.act = hand && s.pourBy === null ? TUB_ACT_TEXT[tubAct(i)] : ''
    })
    bagClick.text = s.bag.grams >= 1 ? `袋子 ${Math.round(s.bag.grams)}克` : '袋子'
    bagClick.act = hand && s.bag.grams >= 1 && selected() && !s.packing ? '打包' : ''
  }

  // ── 物品栏 ──
  let toolSig = ''
  function syncTools(st: Step) {
    const want = st.tool
    const sig = `${s.tool}|${want}`
    if (sig === toolSig) return
    toolSig = sig
    const list: StallTool[] = [
      {id: 'hand', text: '手', icon: TOOL_ICONS.hand, key: 'Z', hot: want === 'hand' && s.tool !== 'hand'},
      {id: 'knife', text: '刀', icon: TOOL_ICONS.knife, key: 'X', hot: want === 'knife' && s.tool !== 'knife'},
      {id: 'trash', text: '倒掉', icon: TOOL_ICONS.trash, key: 'C', instant: true, hot: want === 'trash'},
    ]
    host.tools?.(list, s.tool)
  }

  // ── 主操作（空格 / 触屏右下大键没对着东西时）：这一步该干的；工具不对先换工具 ──
  function needTool(st: Step): ToolId | null {
    if (st.tool === 'knife' && s.tool !== 'knife') return 'knife'
    if (st.tool === 'hand' && s.tool !== 'hand') return 'hand'
    return null
  }
  const markIndex = (st: Step) => Number(st.marks[0]?.id.split(':')[1] ?? 0)
  let mainHeld = false
  function mainDown() {
    if (mainHeld) return
    mainHeld = true
    const st = stepOf(s, selected(), ctx)
    const swap = needTool(st)
    if (swap) return setTool(swap)
    switch (st.id) {
      case 'chop':
        return chop()
      case 'grab':
        return grab(markIndex(st))
      case 'season':
        return sprinkle(markIndex(st))
      case 'pick':
        return selectTub(st.tub)
      case 'lid':
        return toggleLid(s.cur)
      case 'shake':
        return shakeKey(s.lastKeyDir > 0 ? -1 : 1)
      case 'pour':
      case 'top':
        if (s.pourBy !== 'key') startPour('key')
        return
      case 'pack':
        if (performance.now() - s.pourUpAt > 350) pack()
        return
      case 'dump':
        return st.tub < 0 ? dumpBag() : dumpTub(st.tub)
      default:
        toast('等客人点单')
    }
  }
  function mainUp() {
    mainHeld = false
    stopPour('key')
  }

  const thumbOf = (st: Step, o: StallOrder<SuanyeSpec> | null): StallPad => {
    const pad = (text: string, icon: string, hot = true): StallPad => ({
      code: 'Space',
      text,
      key: '空格',
      icon,
      hot,
      dim: !hot,
    })
    const swap = needTool(st)
    if (swap) return pad(swap === 'knife' ? '拿刀' : '换手', TOOL_ICONS[swap])
    const t = cur()
    switch (st.id) {
      case 'chop':
        return pad(`切 ${s.board[0]?.chops ?? 0}/${CHOPS}`, ACT_ICONS.chop)
      case 'grab': {
        const i = markIndex(st)
        return pad(`夹${FRUITS[i].name}`, FRUIT_ICONS[i])
      }
      case 'season': {
        const i = markIndex(st)
        return pad(`撒${SEASONS[i].name.replace('粉', '')}`, SEASON_ICONS[i])
      }
      case 'pick':
        return pad(`选${lidName(st.tub)}`, ACT_ICONS.lid)
      case 'lid':
        return pad('扣盖', ACT_ICONS.lid)
      case 'shake':
        return pad(`甩 ${t.shakes}/${SHAKES}`, ACT_ICONS.shake)
      case 'pour':
        return pad('按住倒', ACT_ICONS.pour)
      case 'top':
        return pad('补一点', ACT_ICONS.pour)
      case 'pack':
        return pad(o ? `打包 ¥${o.price}` : '打包', ACT_ICONS.pack, !s.packing)
      case 'dump':
        return pad('倒掉', TOOL_ICONS.trash)
      default:
        return pad('等客人', ACT_ICONS.wait, false)
    }
  }
  function padsFor(st: Step, o: StallOrder<SuanyeSpec> | null) {
    const hot = new Set(st.id === 'grab' || st.id === 'season' ? st.marks.map(m => m.id) : [])
    return {
      mid: FRUITS.map(
        (f, i): StallPad => ({
          code: `Digit${i + 1}`,
          text: f.name,
          key: String(i + 1),
          icon: FRUIT_ICONS[i],
          hot: hot.has(`jar:${i}`),
        }),
      ),
      right: SEASONS.map(
        (sn, i): StallPad => ({
          code: `Key${SEASON_KEYS[i]}`,
          text: sn.name,
          key: SEASON_KEYS[i],
          icon: SEASON_ICONS[i],
          hot: hot.has(`bowl:${i}`),
        }),
      ),
      thumb: thumbOf(st, o),
    }
  }

  // ── 每帧面板、标注、引导 ──
  let markKey = ''
  function renderPanel() {
    const o = selected()
    const st = stepOf(s, o, ctx)
    panel.render(s, st, orders(), sel, id => waited.get(id) ?? 0)
    // 标注只挂这一步要点的；文字变了才重建
    const mk = st.marks.map(m => `${m.id}:${m.text}:${m.key ?? ''}`).join('|')
    if (mk !== markKey) {
      markKey = mk
      host.marks?.(st.marks)
    }
    host.hot?.(st.marks[0]?.id ?? null)
    if (tutor && st.guide) host.guide?.({step: st.n, of: STEPS.length, ...st.guide})
    else host.guide?.(null)
    host.calm?.(tutor && !!o)
    host.pads?.(padsFor(st, o))
    syncTools(st)
    syncClicks()
  }

  // ── 指针：准星（或手指点到的）对着什么、手上拿什么，决定干什么 ──
  let ptr: {id: number; zone: string; x0: number; lastX: number; dir: number; travel: number; counted: boolean} | null =
    null
  function zoneAt(r: T.Raycaster): string | null {
    const hit = r.intersectObjects(w.hits, false)[0]
    return (hit?.object.userData.zone as string) ?? null
  }
  function press(zone: string, id: number) {
    const [kind, n] = zone.split(':')
    const i = Number(n)
    if (kind === 'board') {
      if (s.tool === 'knife') chop()
      else wrongTool('切')
      return zone
    }
    if (s.tool !== 'hand') {
      wrongTool(kind === 'jar' ? '夹果' : kind === 'bowl' ? '撒粉' : kind === 'bag' ? '打包' : '动盒子')
      return zone
    }
    if (kind === 'jar') grab(i)
    else if (kind === 'bowl') sprinkle(i)
    else if (kind === 'bag') pack()
    else if (kind === 'tub' || kind === 'lid') {
      const act = tubAct(i, kind === 'lid')
      if (act === 'pick') selectTub(i)
      else if (act === 'lid' || act === 'open') toggleLid(i)
      else if (act === 'shake') {
        tapDir = -tapDir
        shakeOnce(tapDir)
        return 'shake'
      } else if (act === 'pour') {
        startPour(id)
        return 'pour'
      } else toast(`${lidName(i)}那盒是空的，先夹果切块`)
    }
    return zone
  }

  return {
    fixedUpdate(dt) {
      orders().forEach((o, i) => {
        waited.set(o.id, (waited.get(o.id) ?? 0) + dt * (i === 0 ? 1 : 0.5))
      })
    },
    update(dt) {
      if (gradIn > 0) {
        gradIn -= dt
        if (gradIn <= 0) toast('第一单出师！做多的留在盒里，下一位点同样的直接倒', 4200)
      }
      pour(dt)
      anim.update(dt)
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
        s.pourBy = null
        mainHeld = false
        ptr = null
        for (const t of s.tubs) t.drag = 0
        markKey = ''
        host.marks?.([])
        host.guide?.(null)
      } else {
        if (!sel || !orders().some(x => x.id === sel)) pickHead()
        panel.reset()
        toolSig = ''
      }
    },
    onTool(id) {
      if (id === 'trash') trash()
      else if (id === 'hand' || id === 'knife') setTool(id)
    },
    onPointer(e: StallPointer) {
      if (e.type === 'down') {
        if (ptr) return true
        const zone = zoneAt(e.ray)
        // 没点到东西：交给底座环顾
        if (!zone) return false
        ptr = {id: e.id, zone: '', x0: e.x, lastX: e.x, dir: 0, travel: 0, counted: false}
        ptr.zone = press(zone, e.id)
        return true
      }
      if (!ptr || e.id !== ptr.id) return
      if (e.type === 'move') {
        if (ptr.zone !== 'shake') return
        const dx = e.x - ptr.lastX
        ptr.lastX = e.x
        if (Math.abs(dx) < 0.5) return
        const sg = Math.sign(dx)
        if (sg !== ptr.dir) {
          ptr.dir = sg
          ptr.travel = 0
          ptr.counted = false
        }
        ptr.travel += dx
        if (!ptr.counted && Math.abs(ptr.travel) >= 14) {
          ptr.counted = true
          shakeOnce(sg)
        }
        cur().drag = Math.max(-0.045, Math.min(0.045, -(e.x - ptr.x0) * 0.0008))
        return
      }
      // up / cancel
      if (ptr.zone === 'pour') stopPour(ptr.id)
      cur().drag = 0
      ptr = null
    },
    onKey(code, down) {
      const digit = /^(?:Digit|Numpad)([1-5])$/.exec(code)
      if (digit) {
        if (down) grab(Number(digit[1]) - 1)
        return true
      }
      const tool = TOOL_KEYS[code]
      if (tool) {
        if (down) {
          if (tool === 'trash') trash()
          else setTool(tool)
        }
        return true
      }
      switch (code) {
        case 'Space':
          if (down) mainDown()
          else mainUp()
          return true
        case 'KeyQ':
        case 'KeyE':
        case 'KeyR':
          if (down) sprinkle(SEASON_KEYS.indexOf(code.slice(3) as (typeof SEASON_KEYS)[number]))
          return true
        case 'KeyA':
        case 'ArrowLeft':
          if (down) shakeKey(-1)
          return true
        case 'KeyD':
        case 'ArrowRight':
          if (down) shakeKey(1)
          return true
        case 'Enter':
        case 'NumpadEnter':
          if (down) pack()
          return true
        case 'Backspace':
        case 'Delete':
          if (down) trash()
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
      host.pads?.({})
      host.clicks?.([])
      host.tools?.([], null)
      anim.dispose()
      panel.dispose()
      s.pieces.length = 0
      host.calm?.(false)
    },
  }
}
