/**
 * 画面上的大反应（只看不点）：掷骰点数、付钱 / 进账的大号钱数、买地那一下、路过十字街领工资，
 * 外加掷骰前前方几格的预告签。都钉在 3D 里的人头顶或格子上，每帧由 tick 对位；动画用 WAAPI，不起循环。
 */
import './cheer.css'
import {el} from './sheets'
import type {AheadTag} from './table'

type Pt = {x: number; y: number}
export interface CheerAnchor {
  tileScreen(tile: number): Pt | null
  headScreen(seat: number): Pt | null
}

interface Pin {
  node: HTMLElement
  seat?: number
  tile?: number
  dy: number
  last: Pt | null
  /** 钱数：和先冒出来的叠住了就往上让，让过就不再落回去 */
  stack?: boolean
  lift: number
  /** 自身宽高（第一次露面时量一次，夹边用） */
  size?: {w: number; h: number}
}

const num = (n: number) => Math.round(n).toLocaleString('zh-CN')
const EASE_POP = 'cubic-bezier(.2,1.4,.4,1)'
const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)'
const STACK_H = 50
const KIND_LABEL: Partial<Record<AheadTag['kind'], string>> = {buy: '买', salary: '工资'}

export function createCheer(stage: HTMLElement, o: {colors: () => readonly string[]; names: () => readonly string[]}) {
  const layer = el('div', 'fj-cheer')
  layer.setAttribute('aria-hidden', 'true')
  stage.append(layer)
  const pins = new Set<Pin>()
  let chips: {tag: AheadTag; pin: Pin}[] = []
  /** 竖屏：前方几格排成一列签条，贴在左侧胸像栏底下 */
  let list: {box: HTMLElement; rows: Map<number, HTMLElement>} | null = null
  let muted = false
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  function pin(inner: HTMLElement, at: {seat?: number; tile?: number; stack?: boolean}, dy = 0): Pin {
    const node = el('div', 'fj-pin')
    node.append(inner)
    node.style.visibility = 'hidden'
    layer.append(node)
    const p: Pin = {node, ...at, dy, last: null, lift: 0}
    pins.add(p)
    return p
  }
  function drop(p: Pin): void {
    pins.delete(p)
    p.node.remove()
  }
  /** 播完 keyframes 就拆掉。缓动按段给（每帧的 easing 管到下一帧），整段线性，停留段才停得住 */
  async function play(p: Pin, frames: Keyframe[], ms: number): Promise<void> {
    const ks = still()
      ? frames.map(f => ({opacity: f.opacity ?? 1, offset: f.offset}))
      : frames.map(f => ({easing: EASE_OUT, ...f}))
    const a = (p.node.firstElementChild as HTMLElement).animate(ks, {duration: ms, fill: 'forwards'})
    await a.finished.catch(() => undefined)
    drop(p)
  }

  function chipOf(tag: AheadTag): HTMLElement {
    const chip = el('div', `fj-ahead ${tag.kind}`)
    if (tag.color) chip.style.setProperty('--c', tag.color)
    chip.append(el('i', undefined, String(tag.steps)))
    const label = KIND_LABEL[tag.kind]
    if (label) chip.append(el('small', undefined, label))
    chip.append(el('b', undefined, tag.text))
    return chip
  }
  function dropList(ms: number): void {
    const l = list
    list = null
    if (!l) return
    if (still() || !ms) {
      l.box.remove()
      return
    }
    void l.box.animate([{opacity: 1}, {opacity: 0}], {duration: ms, fill: 'forwards'}).finished.then(
      () => l.box.remove(),
      () => l.box.remove(),
    )
  }
  function clearAhead(): void {
    dropList(180)
    for (const c of chips) {
      const n = c.pin.node.firstElementChild as HTMLElement
      void n.animate([{opacity: 1}, {opacity: 0}], {duration: 180, fill: 'forwards'}).finished.then(
        () => drop(c.pin),
        () => drop(c.pin),
      )
    }
    chips = []
  }

  return {
    /** 掷骰前：前方每格一张签（过路钱是地主的色，空地是价，十字街是工资） */
    ahead(tags: readonly AheadTag[]): void {
      clearAhead()
      if (muted || !tags.length) return
      const sorted = [...tags].sort((a, b) => a.steps - b.steps)
      if (stage.clientHeight > stage.clientWidth) {
        // 竖屏框不全前方的路：签排成一列，放在左侧胸像栏底下的空处
        const box = el('div', 'fj-ahead-list')
        const col = stage.parentElement?.querySelector('.fj-tl')?.getBoundingClientRect()
        const top = stage.getBoundingClientRect().top
        box.style.top = `${Math.round((col ? col.bottom - top : 96) + 12)}px`
        const rows = new Map<number, HTMLElement>()
        sorted.forEach((tag, i) => {
          const chip = chipOf(tag)
          rows.set(tag.tile, chip)
          box.append(chip)
          if (!still())
            chip.animate(
              [
                {opacity: 0, transform: 'translateX(-10px)'},
                {opacity: 1, transform: 'none'},
              ],
              {
                duration: 240,
                delay: i * 40,
                easing: EASE_OUT,
                fill: 'backwards',
              },
            )
        })
        layer.append(box)
        list = {box, rows}
        return
      }
      chips = sorted.map((tag, i) => {
        const chip = chipOf(tag)
        const p = pin(chip, {tile: tag.tile}, -6)
        if (!still())
          chip.animate(
            [
              {opacity: 0, transform: 'translateY(8px) scale(.7)'},
              {opacity: 1, transform: 'none'},
            ],
            {
              duration: 280,
              delay: i * 45,
              easing: EASE_POP,
              fill: 'backwards',
            },
          )
        return {tag, pin: p}
      })
    },
    /** 走到了：落脚那格的签亮一下，其余收掉 */
    land(tile: number): void {
      if (list) {
        const row = list.rows.get(tile)
        if (!row) {
          dropList(200)
          return
        }
        for (const [, r] of list.rows) if (r !== row) r.style.opacity = '.35'
        row.classList.add('hit')
        if (!still())
          row.animate([{transform: 'scale(1)'}, {transform: 'scale(1.12)', offset: 0.3}, {transform: 'scale(1)'}], {
            duration: 420,
            easing: EASE_OUT,
          })
        const l = list
        setTimeout(() => {
          if (list === l) dropList(260)
        }, 1100)
        return
      }
      const hit = chips.find(c => c.tag.tile === tile)
      for (const c of chips) if (c !== hit) void play(c.pin, [{opacity: 1}, {opacity: 0}], 200)
      chips = []
      if (!hit) return
      hit.pin.node.firstElementChild?.classList.add('hit')
      void play(
        hit.pin,
        [
          {transform: 'scale(1)', opacity: 1},
          {transform: 'scale(1.35)', opacity: 1, offset: 0.18},
          {transform: 'scale(1.2)', opacity: 1, offset: 0.75},
          {transform: 'scale(1.1) translateY(-10px)', opacity: 0},
        ],
        1300,
      )
    },
    clearAhead,
    /** 掷出几点：人头顶上一个大数字砸出来；对子 / 豹子底下再盖一块金牌 */
    dice(seat: number, total: number, mine: boolean, vals: readonly number[] = []): void {
      if (muted) return
      const same = vals.length >= 3 && vals.every(v => v === vals[0])
      const pair = !same && vals.some((v, i) => vals.indexOf(v) !== i)
      const box = el('div', 'fj-dice')
      const n = el('b', `fj-dice-n${mine ? '' : ' far'}`, String(total))
      box.style.setProperty('--c', o.colors()[seat] ?? '#fff')
      box.append(n)
      if (same || pair) box.append(el('small', 'fj-dice-tag', same ? '豹子' : '对子'))
      void play(
        pin(box, {seat}, -18),
        [
          {opacity: 0, transform: 'translateY(26px) scale(.3)', easing: EASE_POP},
          {opacity: 1, transform: 'translateY(0) scale(1.22)', offset: 0.22},
          {opacity: 1, transform: 'scale(1)', offset: 0.36},
          {opacity: 1, transform: 'scale(1)', offset: 0.8},
          {opacity: 0, transform: 'translateY(-14px) scale(.9)'},
        ],
        same || pair ? 1600 : 1200,
      )
    },
    /** 钱进出：头顶冒大号 +/−，往上飘着散 */
    money(seat: number, delta: number, label?: string, big = false): void {
      if (muted || !delta) return
      // 大额过路钱：字放大、掏钱的抖着冒「大出血」，收钱的冒「赚翻」
      if (big && !label) label = delta > 0 ? '赚翻' : '大出血'
      const box = el(
        'div',
        `fj-pop-cash ${big ? (delta > 0 ? 'gain big' : 'loss big') : label ? 'pay' : delta > 0 ? 'gain' : 'loss'}`,
      )
      box.append(el('b', undefined, `${delta > 0 ? '+' : '−'}${num(Math.abs(delta))}`))
      if (label) box.append(el('small', undefined, label))
      void play(
        pin(box, {seat, stack: true}, -8),
        [
          {opacity: 0, transform: 'translateY(10px) scale(.5)', easing: EASE_POP},
          {opacity: 1, transform: 'translateY(-6px) scale(1.15)', offset: 0.16},
          {opacity: 1, transform: 'translateY(-12px) scale(1)', offset: 0.3},
          {opacity: 1, transform: 'translateY(-30px) scale(1)', offset: 0.78},
          {opacity: 0, transform: 'translateY(-46px) scale(.96)'},
        ],
        1600,
      )
    },
    /** 买下 / 加盖：那格上弹一块主人色的牌子 */
    claim(tile: number, seat: number, text: string): void {
      if (muted) return
      const tag = el('div', 'fj-claim')
      tag.style.setProperty('--c', o.colors()[seat] ?? '#fff')
      tag.append(el('b', undefined, text), el('small', undefined, o.names()[seat] ?? ''))
      void play(
        pin(tag, {tile}, -14),
        [
          {opacity: 0, transform: 'translateY(18px) scale(.4) rotate(-6deg)', easing: EASE_POP},
          {opacity: 1, transform: 'translateY(0) scale(1.18) rotate(2deg)', offset: 0.2},
          {opacity: 1, transform: 'scale(1) rotate(0)', offset: 0.34},
          {opacity: 1, transform: 'scale(1)', offset: 0.82},
          {opacity: 0, transform: 'translateY(-12px) scale(.94)'},
        ],
        1700,
      )
    },
    /** 本机这家吃亏 / 进账：画面四周闪一圈红 / 金 */
    edge(kind: 'loss' | 'gain'): void {
      if (muted || still()) return
      const e = el('div', `fj-edge ${kind}`)
      layer.append(e)
      void e
        // 缓动按段给：亮起 130 ms、停 230 ms、再淡出（整段套缓动会让峰值一闪就过）
        .animate(
          [
            {opacity: 0, easing: 'cubic-bezier(.3,0,.3,1)'},
            {opacity: 1, offset: 0.15},
            {opacity: 1, offset: 0.4, easing: 'cubic-bezier(.4,0,.2,1)'},
            {opacity: 0},
          ],
          900,
        )
        .finished.then(
          () => e.remove(),
          () => e.remove(),
        )
    },
    /** 补历史快放时全关 */
    mute(on: boolean): void {
      muted = on
      if (!on) return
      dropList(0)
      chips = []
      for (const p of [...pins]) drop(p)
    },
    /** 每帧：钉子跟着人和格子走；人出了画面就停在最后看到的地方 */
    tick(at: CheerAnchor): void {
      const placed: Pt[] = []
      // 夹边：人走到画面边上时，字整块收回画面里；窄屏两侧让开胸像栏和小地图
      const W = layer.clientWidth,
        H = layer.clientHeight,
        side = W < 700 ? 84 : 24
      for (const p of pins) {
        const s = p.seat !== undefined ? at.headScreen(p.seat) : p.tile !== undefined ? at.tileScreen(p.tile) : null
        if (s) p.last = s
        const q = s ?? (p.tile !== undefined ? null : p.last)
        p.node.style.visibility = q ? '' : 'hidden'
        if (!q) continue
        let y = q.y + p.dy - p.lift
        if (p.stack) {
          // 同一处先后冒两笔（付钱的和收钱的站一块）：后来的往上让一行
          for (let k = 0; k < 4; k++) {
            const hit = placed.find(o => Math.abs(o.x - q.x) < 96 && Math.abs(o.y - y) < STACK_H)
            if (!hit) break
            y = hit.y - STACK_H
          }
          p.lift = Math.max(p.lift, q.y + p.dy - y)
          y = q.y + p.dy - p.lift
          placed.push({x: q.x, y})
        }
        if (!p.size) {
          const c = p.node.firstElementChild as HTMLElement
          p.size = {w: c.offsetWidth, h: c.offsetHeight}
        }
        const hw = p.size.w / 2
        const x = W > 2 * (side + hw) ? Math.min(W - side - hw, Math.max(side + hw, q.x)) : W / 2
        y = Math.min(H - 110, Math.max(p.size.h + 64, y))
        p.node.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`
      }
    },
    dispose(): void {
      dropList(0)
      pins.clear()
      chips = []
      layer.remove()
    },
  }
}

export type Cheer = ReturnType<typeof createCheer>
