// 笑满天首次进园（触屏）提示：摇杆上方「轻推走 · 推到边跑」，右侧「右半屏拖动 转视角」；几秒后淡出，每台设备只出一次。
export const TK_HINT_STORE = 'glol.mld.touchHint.v1'

function seen(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TK_HINT_STORE) === '1'
  } catch {
    return true
  }
}
function markSeen(): void {
  try {
    localStorage.setItem(TK_HINT_STORE, '1')
  } catch {
    /* 隐私模式：本次照样只出一次 */
  }
}

/** 园区可见且为触屏时出一次提示；返回解绑。 */
export function watchTouchHint(root: HTMLElement, park: HTMLElement): () => void {
  if (typeof MutationObserver !== 'function') return () => {}
  let done = seen()
  const nodes: HTMLElement[] = []
  const show = () => {
    if (done || park.hidden || root.dataset.touch !== '1' || park.dataset.flow || park.dataset.photo) return
    done = true
    markSeen()
    for (const [cls, text] of [
      ['mld-tk-hint mld-tk-hint--stick', '轻推走 · 推到边跑'],
      ['mld-tk-hint mld-tk-hint--look', '右半屏拖动 转视角'],
    ] as const) {
      const n = document.createElement('div')
      n.className = cls
      n.textContent = text
      n.setAttribute('aria-hidden', 'true')
      n.addEventListener('animationend', () => n.remove(), { once: true })
      park.append(n)
      nodes.push(n)
    }
    mo.disconnect()
  }
  const mo = new MutationObserver(show)
  if (!done) {
    mo.observe(park, { attributes: true, attributeFilter: ['hidden'] })
    mo.observe(root, { attributes: true, attributeFilter: ['data-touch'] })
    show()
  }
  return () => {
    mo.disconnect()
    for (const n of nodes) n.remove()
  }
}
