/**
 * 金龍寨打油茶：进店后的全屏副玩法（PlayModule）。自带画布和渲染器，城市暂停期间照跑。
 * 帧由主循环给：只实现 update(dt)，里面按 1/60 s 固定步长推进 shop（每帧最多 6 步），再画。
 * 见 docs/youcha.md。
 */
import type {PlayModule} from '../play-module'
import {resetCharacterLight, setCharacterLight} from '../walk/character-light'
import {createShopAudio} from './audio'
import {createHud} from './hud'
import {TOPPINGS, type Topping} from './rules'
import {createShopScene, type ShopScene} from './scene'
import {createShop, type Shop} from './shop'
import {createTill, type Creditor, type Till} from './till'
import {createView} from './view'

export interface YouchaOptions {
  /** 离店（按钮、Esc）：门口负责 playModules.exit */
  onLeave(): void
  /** 主城时钟（0–24） */
  hour: number
  /** 这个钟点商业区人流系数、店门口热度：决定来客快慢 */
  tide: number
  heat: number
  /** 模拟用的随机流（simRandom.stream('youcha')） */
  rng: () => number
  credit: Creditor
}

const DT = 1 / 60
const SHOP_LIGHT = {
  keyFrom: [0.15, 0.62, 0.77] as [number, number, number],
  rim: 0.42,
  rimColor: '#ff8a52',
  rimFrom: [-0.2, 0.55, -0.81] as [number, number, number],
  shade: '#b98f86',
  lit: '#ffd9ae',
  contrast: 0.36,
  sheen: 0.16,
  level: 0.56,
}
const MAX_STEPS = 6

export interface Youcha {
  module: PlayModule
  till: Till
  /** 这一趟客人一共付了多少 */
  readonly earned: number
  /** 验收脚本读状态用（进店后才有） */
  inspect(): {shop: Shop; scene: ShopScene} | null
}

export function createYoucha(host: HTMLElement, opts: YouchaOptions): Youcha {
  const till = createTill({credit: opts.credit})
  let earned = 0
  let teardown: (() => void) | null = null
  let live: {shop: Shop; scene: ShopScene} | null = null

  const module: PlayModule = {
    name: 'youcha-shop',
    runsWhileCityPaused: true,
    resources: {owner: 'module', renderer: 'own'},

    enter() {
      const root = document.createElement('div')
      root.className = 'yc'
      root.style.opacity = '0'
      const canvas = document.createElement('canvas')
      canvas.className = 'yc-gl'
      root.appendChild(canvas)
      host.appendChild(root)

      const lowPower =
        document.documentElement.dataset.inputMode === 'touch' || (navigator.hardwareConcurrency ?? 8) <= 4
      const ss = createShopScene(canvas, {lowPower})
      // 人物是卡通着色，不吃场景灯：进店换成火塘暖光（灶在镜头这边），灯笼红勾边；离店还给街上
      setCharacterLight(SHOP_LIGHT)
      ss.setHour(opts.hour)
      ss.setCam('room', true)
      const shop = createShop({
        rng: opts.rng,
        hour: opts.hour,
        tide: opts.tide,
        heat: opts.heat,
        openSeated: 1,
        firstArrival: 9,
      })
      const view = createView(ss, shop)
      const audio = createShopAudio(shop)
      const hud = createHud(root, shop, view, ss, {
        leave: () => opts.onLeave(),
        accept: id => shop.accept(id),
        topping: t => shop.topping(t),
        fuel: () => shop.fuel(),
        done: () => shop.finishTop(),
        serve: () => shop.serve(),
      })
      live = {shop, scene: ss}
      requestIdle(() => (root.style.opacity = '1'))

      // ── 输入 ──
      let pointerId: number | null = null
      let startY = 0
      let lastX = 0
      let lastY = 0
      let moved = 0
      let spaceHeld = false
      let spaceT = 0
      const st = shop.station
      const local = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect()
        return [e.clientX - r.left, e.clientY - r.top] as const
      }

      function down(e: PointerEvent): void {
        if (pointerId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return
        audio.resume()
        const [x, y] = local(e)
        // 大堂镜头：点客人 = 接单 / 上茶
        if (st.step === 'idle' || st.step === 'serve' || st.next) {
          const id = view.partyAt(x, y)
          if (id !== null) {
            const p = shop.parties.find(q => q.id === id)
            if (p && (p.phase === 'order' || p.phase === 'ask')) shop.accept(id)
            else if (st.step === 'serve' && !st.next) shop.serve(id)
            return
          }
          if (st.step !== 'serve') return
        }
        // 配料：点料碗
        if (st.step === 'top') {
          const hit = ss.pick(e.clientX, e.clientY, ss.stove.picks.toppings)
          const i = hit ? ss.stove.picks.toppings.indexOf(hit) : -1
          if (i >= 0) shop.topping(TOPPINGS[i])
          return
        }
        pointerId = e.pointerId
        canvas.setPointerCapture?.(e.pointerId)
        startY = y
        lastX = x
        lastY = y
        moved = 0
        if (st.step === 'strain') shop.setTilt(0.3)
        shop.press()
      }
      function move(e: PointerEvent): void {
        if (e.pointerId !== pointerId) return
        const [x, y] = local(e)
        moved += Math.hypot(x - lastX, y - lastY)
        lastX = x
        lastY = y
        if (st.step === 'strain') shop.setTilt(0.3 + (startY - y) / Math.max(120, ss.size.h * 0.22))
      }
      function up(e: PointerEvent): void {
        if (e.pointerId !== pointerId) return
        pointerId = null
        shop.release()
      }
      const press = (k: Topping) => shop.topping(k)
      function keydown(e: KeyboardEvent): void {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        let used = true
        if (e.code === 'Space') {
          if (!e.repeat && !spaceHeld) {
            audio.resume()
            spaceHeld = true
            spaceT = 0
            if (st.step === 'strain') shop.setTilt(0.3)
            shop.press()
          }
        } else if (e.key === 'Enter') {
          if (!e.repeat) shop.primary()
        } else if (e.key === 'Escape') {
          if (!e.repeat) opts.onLeave()
        } else if (e.key === 'f' || e.key === 'F') {
          if (!e.repeat) shop.fuel()
        } else if (/^[1-5]$/.test(e.key)) {
          if (!e.repeat) press(TOPPINGS[Number(e.key) - 1])
        } else used = false
        if (used) {
          e.preventDefault()
          e.stopPropagation()
        }
      }
      function keyup(e: KeyboardEvent): void {
        if (e.code === 'Space' && spaceHeld) {
          spaceHeld = false
          shop.release()
          e.preventDefault()
          e.stopPropagation()
        }
      }
      function lose(): void {
        if (spaceHeld || pointerId !== null) shop.release()
        spaceHeld = false
        pointerId = null
      }
      canvas.addEventListener('pointerdown', down)
      canvas.addEventListener('pointermove', move)
      canvas.addEventListener('pointerup', up)
      canvas.addEventListener('pointercancel', up)
      window.addEventListener('keydown', keydown, true)
      window.addEventListener('keyup', keyup, true)
      window.addEventListener('blur', lose)
      const contextMenu = (e: Event) => e.preventDefault()
      root.addEventListener('contextmenu', contextMenu)

      // ── 每帧 ──
      let acc = 0
      let stir = 0
      let flushT = 0
      update = (dt: number) => {
        const d = Math.min(dt, 0.1)
        // 翻炒快慢：指针画圈的速度；空格按住给中速
        if (st.step === 'roast') {
          const pot = ss.potScreen()
          const raw = pointerId !== null ? moved / Math.max(d, 1e-3) / Math.max(40, pot.r * 5) : spaceHeld ? 0.55 : 0
          stir += (Math.min(1, raw) - stir) * Math.min(1, d * 6)
          shop.setStir(spaceHeld && pointerId === null ? 0.55 : stir)
        }
        moved = 0
        // 空格倾锅：越按越倒得快
        if (spaceHeld && st.step === 'strain') {
          spaceT += d
          shop.setTilt(0.3 + Math.min(0.38, spaceT * 0.3))
        }
        acc += d
        let n = 0
        while (acc >= DT && n < MAX_STEPS) {
          shop.step(DT)
          acc -= DT
          n++
        }
        if (n === MAX_STEPS) acc = 0
        for (const ev of shop.events) if (ev.type === 'react' && ev.amount > 0) till.add(ev.amount)
        view.update(d)
        hud.update(d)
        audio.update(d, ss.heat)
        shop.drain()
        earned = shop.earned
        flushT -= d
        if (flushT <= 0) {
          flushT = 1
          till.flush()
        }
      }

      teardown = () => {
        canvas.removeEventListener('pointerdown', down)
        canvas.removeEventListener('pointermove', move)
        canvas.removeEventListener('pointerup', up)
        canvas.removeEventListener('pointercancel', up)
        window.removeEventListener('keydown', keydown, true)
        window.removeEventListener('keyup', keyup, true)
        window.removeEventListener('blur', lose)
        root.removeEventListener('contextmenu', contextMenu)
        shop.closeUp()
        till.flush()
        hud.dispose()
        audio.dispose()
        view.dispose()
        ss.dispose()
        resetCharacterLight()
        root.remove()
        update = null
        live = null
      }
    },

    update(dt) {
      update?.(dt)
    },

    dispose() {
      teardown?.()
      teardown = null
    },
  }
  let update: ((dt: number) => void) | null = null

  return {
    module,
    till,
    get earned() {
      return earned
    },
    inspect: () => live,
  }
}

/** 下一个空闲时机（不起动画循环） */
function requestIdle(fn: () => void): void {
  setTimeout(fn, 30)
}
