/**
 * 进馆后的大厅：一个人开一局，或者开桌、进桌约人打。
 * 一张面板切页：门口 → 开桌 / 输房号 → 等人。等人页长轮询房间，房主开局了就把房间交给 index 开打。
 * 只是网络 IO 和 DOM，没有动画循环。
 */
import type {SeatLook} from './contract'
import {icon} from './icons'
import {type Reply, type Room, type RoomListing, listRooms, pollRoom, roomAct} from './net/api'
import type {PanelCtx} from './panels'
import {ROLES, type RoleId} from './roles'
import {button, el} from './sheets'

export type LobbyPick = {kind: 'solo'} | {kind: 'room'; room: Room} | {kind: 'leave'}

export interface LobbyDeps {
  c: PanelCtx
  fee: number
  wallet(): number
  look(): SeatLook
  color(role: RoleId): string
  /** 选角色弹层：taken 是别人选走的（角色 → 名字）；收起返回 null */
  role(taken: ReadonlyMap<RoleId, string>): Promise<RoleId | null>
  /** 一个人开局：扣茶位；扣不成返回原因 */
  solo(): Promise<string | null>
  /** 进门时带的一句话（上一桌为什么散了） */
  note?: string
}

const num = (n: number) => Math.round(n).toLocaleString('zh-CN')
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

const SAY: Record<string, string> = {
  NO_ROOM: '没有这一桌，或者已经散了',
  STARTED: '这一桌已经开打了',
  WRONG_PIN: '密码不对',
  LOCKED: '密码输错太多次，换一桌吧',
  FULL: '这一桌坐满了',
  BAD_PIN: '密码是 4 位数字',
  ROLE_TAKEN: '这个角色刚被人选走了',
  NO_ROLE: '先选角色',
  ALONE: '至少两个人才能开',
  NOT_READY: '还有人没准备好',
  NOT_SEATED: '你已经不在这一桌了',
}
const say = (code: string) => SAY[code] ?? '没办成，再试一次'

/** 一个只收数字的输入框 */
function digits(len: number, label: string): HTMLInputElement {
  const i = el('input', 'fj-field')
  i.inputMode = 'numeric'
  i.autocomplete = 'off'
  i.maxLength = len
  i.pattern = `\\d{${len}}`
  i.placeholder = label
  i.setAttribute('aria-label', label)
  i.addEventListener('input', () => {
    i.value = i.value.replace(/\D/g, '').slice(0, len)
  })
  return i
}

export function openLobby(d: LobbyDeps): Promise<LobbyPick> {
  const panel = d.c.overlay('fj-lobby')
  const veil = panel.parentElement as HTMLElement
  let page = 0
  let finish: (p: LobbyPick) => void = () => {}
  const done = new Promise<LobbyPick>(r => {
    finish = r
  })
  const close = (p: LobbyPick) => {
    page++
    veil.classList.add('fj-out')
    setTimeout(() => veil.remove(), 320)
    finish(p)
  }
  /** 切页：旧页上挂着的轮询、刷新看到 page 变了就停 */
  const show = (name: string, ...kids: Node[]) => {
    page++
    panel.dataset.page = name
    panel.replaceChildren(...kids)
    return page
  }
  const busy = async <T>(b: HTMLButtonElement, run: () => Promise<T>): Promise<T | null> => {
    if (b.disabled) return null
    b.disabled = true
    try {
      return await run()
    } catch {
      return null
    } finally {
      b.disabled = false
    }
  }

  // ───────── 门口 ─────────
  function door(note = ''): void {
    const wallet = d.wallet()
    const dl = el('dl')
    dl.append(
      el('dt', undefined, '茶位'),
      el('dd', undefined, `¥${num(d.fee)} / 人`),
      el('dt', undefined, '钱包'),
      el('dd', undefined, `¥${num(wallet)}`),
    )
    const msg = el('p', 'fj-msg', note || (wallet < d.fee ? '钱包不够，回主城赚点再来' : ''))
    const leave = button('改天'),
      solo = button('一个人开一局', true)
    solo.disabled = wallet < d.fee
    const row = el('div', 'fj-row')
    row.append(leave, solo)
    const tables = el('section', 'fj-tables')
    const at = show(
      'door',
      el('h1', undefined, '甲天下桌游馆'),
      el('p', 'fj-sub', '富甲天下 · 桂林游线三十二格'),
      dl,
      msg,
      row,
      tables,
    )
    leave.addEventListener('click', () => close({kind: 'leave'}))
    solo.addEventListener('click', async () => {
      const why = await busy(solo, d.solo)
      if (why === null) close({kind: 'solo'})
      else msg.textContent = why
    })

    // 约人打：开桌、输房号、等人的桌（没登录只能一个人玩）
    const open = button('开桌'),
      code = button('输房号进桌')
    const tools = el('div', 'fj-row fj-even')
    tools.append(open, code)
    const list = el('ul', 'fj-room-list')
    open.addEventListener('click', () => create())
    code.addEventListener('click', () => join())
    let shown = false
    const draw = (rooms: RoomListing[] | null) => {
      if (!rooms) {
        tables.replaceChildren(el('p', 'fj-wait', '登录后能开桌约人'))
        return
      }
      if (!shown) {
        shown = true
        tables.replaceChildren(tools, list)
      }
      const mine = rooms.find(r => r.mine)
      const rows = rooms.filter(r => !r.mine && r.players < 4).slice(0, 4)
      list.replaceChildren()
      if (mine) list.append(roomRow(mine, mine.playing ? '接着打' : '回桌'))
      for (const r of rows) list.append(roomRow(r, '进'))
      if (!list.childNodes.length) list.append(el('li', 'fj-wait', '眼下没人开桌'))
    }
    const roomRow = (r: RoomListing, label: string) => {
      const li = el('li')
      const who = el('span', 'fj-room-host', r.playing ? `第 ${r.id} 桌 · 打到一半` : `${r.host}的桌`)
      if (r.locked) who.append(icon('lock'))
      const go = button(label)
      go.addEventListener('click', () => {
        if (r.locked && !r.mine) join(r.id)
        else void enter(go, msg, {action: 'join', id: r.id, look: d.look()})
      })
      li.append(who, el('b', 'fj-num', `${r.players} / 4`), go)
      return li
    }
    // 门口开着就隔几秒刷一下等人的桌
    void (async () => {
      for (let first = true; page === at; first = false) {
        if (!first) await sleep(5000)
        if (page !== at) return
        const rooms = await listRooms()
        if (page !== at) return
        draw(rooms)
        if (!rooms) return
      }
    })()
  }

  /** 开桌、进桌都走这里：成了就进等人页 */
  async function enter(b: HTMLButtonElement, msg: HTMLElement, body: Record<string, unknown>): Promise<void> {
    const r = await busy(b, () => roomAct(body))
    if (!r) msg.textContent = '连不上，再试一次'
    else if (r.code !== 'OK' || !r.room) msg.textContent = say(r.code)
    else if (r.room.stage === 'playing') close({kind: 'room', room: r.room})
    else wait(r.room)
  }

  // ───────── 开桌 ─────────
  function create(): void {
    let locked = false
    const open = button('公开'),
      lock = button('设密码')
    const seg = el('div', 'fj-seg')
    seg.setAttribute('role', 'group')
    seg.append(open, lock)
    const pin = digits(4, '4 位数字密码')
    const set = (v: boolean) => {
      locked = v
      open.setAttribute('aria-pressed', String(!v))
      lock.setAttribute('aria-pressed', String(v))
      pin.hidden = !v
      if (v) pin.focus()
    }
    open.addEventListener('click', () => set(false))
    lock.addEventListener('click', () => set(true))
    const msg = el('p', 'fj-msg')
    const back = button('返回'),
      go = button('开桌', true)
    const row = el('div', 'fj-row')
    row.append(back, go)
    show('create', el('h1', undefined, '开一桌'), seg, pin, msg, row)
    set(false)
    back.addEventListener('click', () => door())
    go.addEventListener('click', () => {
      if (locked && !/^\d{4}$/.test(pin.value)) {
        msg.textContent = say('BAD_PIN')
        return
      }
      void enter(go, msg, {action: 'create', pin: locked ? pin.value : null, look: d.look()})
    })
  }

  // ───────── 输房号 ─────────
  function join(id = ''): void {
    const code = digits(6, '6 位房号')
    code.value = id
    const pin = digits(4, '密码（没有就空着）')
    const msg = el('p', 'fj-msg')
    const back = button('返回'),
      go = button('进桌', true)
    const row = el('div', 'fj-row')
    row.append(back, go)
    show('join', el('h1', undefined, '进桌'), code, pin, msg, row)
    ;(id ? pin : code).focus()
    back.addEventListener('click', () => door())
    const submit = () => {
      if (!/^\d{6}$/.test(code.value)) {
        msg.textContent = '房号是 6 位数字'
        return
      }
      void enter(go, msg, {action: 'join', id: code.value, pin: pin.value || null, look: d.look()})
    }
    go.addEventListener('click', submit)
    for (const i of [code, pin])
      i.addEventListener('keydown', e => {
        if (e.key === 'Enter') submit()
      })
  }

  // ───────── 等人 ─────────
  function wait(start: Room): void {
    let room = start
    const title = el('h1')
    const copy = button('复制房号')
    copy.classList.add('fj-link')
    const seats = el('ol', 'fj-room-seats')
    const sub = el('p', 'fj-sub')
    const msg = el('p', 'fj-msg')
    const leave = button('离桌'),
      pick = button('选角色')
    const row = el('div', 'fj-row fj-even')
    row.append(leave, pick)
    const main = button('准备', true)
    main.classList.add('fj-wide')
    const at = show('wait', title, copy, seats, sub, msg, row, main)
    const ctrl = new AbortController()

    const draw = () => {
      const me = room.seats[room.me]
      const host = room.me === room.host
      title.replaceChildren(`第 ${room.id} 桌`)
      if (room.locked) title.append(icon('lock'))
      seats.replaceChildren(
        ...room.seats.map((s, i) => {
          const li = el('li', s ? undefined : 'empty')
          const dot = el('i', 'fj-dot')
          if (s?.role) dot.style.setProperty('--c', d.color(s.role))
          const name = s ? (i === room.me ? `${s.name}（你）` : s.name) : '空位'
          const role = s?.role ? ROLES[s.role].name : s ? '还没选角色' : '开局时 AI 入座'
          const state = !s ? '' : i === room.host ? '房主' : s.ready ? '准备好了' : ''
          li.append(dot, el('span', 'fj-room-name', name), el('span', 'fj-room-role', role), el('b', undefined, state))
          return li
        }),
      )
      const people = room.seats.filter(Boolean).length
      sub.textContent = people < 2 ? '等人进桌，把房号发给朋友' : host ? '人齐了就开局' : '等房主开局'
      pick.textContent = me?.role ? '换角色' : '选角色'
      main.textContent = host ? '开局' : me?.ready ? '取消准备' : '准备'
      main.disabled = host
        ? people < 2 || room.seats.some((s, i) => s && i !== room.host && !s.ready)
        : !me?.role && !me?.ready
    }
    draw()

    const act = async (b: HTMLButtonElement, body: Record<string, unknown>): Promise<Reply | null> => {
      msg.textContent = ''
      const r = await busy(b, () => roomAct({...body, id: room.id}))
      if (page !== at) return null
      if (!r) msg.textContent = '连不上，再试一次'
      else if (r.code !== 'OK') msg.textContent = say(r.code)
      if (r?.room) {
        room = r.room
        draw()
      }
      return r
    }

    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(room.id)
        copy.textContent = '已复制'
      } catch {
        copy.textContent = room.id
      }
      setTimeout(() => {
        copy.textContent = '复制房号'
      }, 1600)
    })
    leave.addEventListener('click', async () => {
      ctrl.abort()
      await roomAct({action: 'leave', id: room.id}).catch(() => null)
      door()
    })
    pick.addEventListener('click', async () => {
      const taken = new Map(room.seats.flatMap((s, i) => (s?.role && i !== room.me ? [[s.role, s.name] as const] : [])))
      const role = await d.role(taken)
      if (role && page === at) await act(pick, {action: 'seat', role})
    })
    main.addEventListener('click', async () => {
      const me = room.seats[room.me]
      const enough = d.wallet() >= d.fee
      if (room.me === room.host) {
        if (!me?.role) {
          msg.textContent = say('NO_ROLE')
          return
        }
        if (!enough) {
          msg.textContent = `钱包不够 ¥${num(d.fee)} 茶位`
          return
        }
        if (!me.ready && !(await act(main, {action: 'seat', ready: true}))) return
        const r = await act(main, {action: 'start'})
        if (r?.code === 'OK' && r.room) {
          ctrl.abort()
          close({kind: 'room', room: r.room})
        }
        return
      }
      if (!me?.ready && !enough) {
        msg.textContent = `钱包不够 ¥${num(d.fee)} 茶位`
        return
      }
      await act(main, {action: 'seat', ready: !me?.ready})
    })

    // 长轮询：有人进出、选角色、准备、开局都会把它叫醒
    void (async () => {
      let fails = 0
      while (page === at) {
        let r: Reply
        try {
          r = await pollRoom(room.id, {after: room.n, v: room.v}, ctrl.signal)
          fails = 0
        } catch {
          if (page !== at || ctrl.signal.aborted) return
          if (++fails > 8) {
            door('连不上，回门口了')
            return
          }
          await sleep(Math.min(8000, 500 * 2 ** fails))
          continue
        }
        if (page !== at) return
        if (r.code !== 'OK' || !r.room) {
          door(say(r.code))
          return
        }
        room = r.room
        if (room.stage === 'playing') {
          ctrl.abort()
          close({kind: 'room', room})
          return
        }
        draw()
      }
    })()
  }

  door(d.note)
  return done
}
