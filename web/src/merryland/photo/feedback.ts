/**
 * 快门反馈（12-09）：按下即白闪一下，随后正中一枚「冲洗中…」小签，出片后撤。
 *
 * 只用 opacity 动画（Web Animations，走合成线程：离屏出片同步占住主线程的那几百毫秒里闪光照样播完），
 * 自建自带内联样式的两个节点，不碰 merryland-ui.css；pointer-events: none，不拦任何触控。
 */

export interface ShutterFeedback {
  /** 出片结束（成功或失败）：小签淡出并移除节点。 */
  done(): void
}

const FLASH_CSS = 'position:fixed;inset:0;background:#fffaf0;opacity:0;pointer-events:none;z-index:2147483600;'
const CHIP_CSS = [
  'position:fixed',
  'left:50%',
  'top:50%',
  'transform:translate(-50%,-50%)',
  'padding:9px 18px 10px',
  'border-radius:999px',
  'background:var(--mld-cream-hi,#f7f1e5)',
  'color:var(--mld-ink,#1e1a18)',
  'font:600 15px/1 "Songti SC","STSong","Noto Serif SC",Georgia,serif',
  'letter-spacing:0.12em',
  'box-shadow:0 6px 18px rgba(10,14,28,0.28)',
  'opacity:0',
  'pointer-events:none',
  'z-index:2147483601',
].join(';')

function calm(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function shutterFeedback(text = '冲洗中…'): ShutterFeedback {
  if (typeof document === 'undefined') return { done() {} }
  const flash = document.createElement('div')
  flash.setAttribute('aria-hidden', 'true')
  flash.style.cssText = FLASH_CSS
  const chip = document.createElement('div')
  chip.setAttribute('role', 'status')
  chip.textContent = text
  chip.style.cssText = CHIP_CSS
  document.body.append(flash, chip)
  const quiet = calm()
  const peak = quiet ? 0.35 : 0.88
  const anim = flash.animate?.(
    [
      { opacity: 0 },
      { opacity: peak, offset: 0.12 },
      { opacity: 0 },
    ],
    { duration: quiet ? 260 : 460, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
  )
  if (anim) anim.onfinish = () => flash.remove()
  else setTimeout(() => flash.remove(), 480)
  chip.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 140, easing: 'ease-out', fill: 'forwards' })
  let closed = false
  return {
    done() {
      if (closed) return
      closed = true
      const out = chip.animate?.([{ opacity: Number(getComputedStyle(chip).opacity) || 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-in', fill: 'forwards' })
      if (out) out.onfinish = () => chip.remove()
      else chip.remove()
    },
  }
}
