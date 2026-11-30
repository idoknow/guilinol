// iOS kills a page that uses too much memory and silently reloads it: no pagehide, no error event (IDOK-481).
// A flag in sessionStorage survives that reload, while closing, navigating or backgrounding clears it first.
const ALIVE = 'glol.alive'
const REDUCED = 'glol.reduced'
const CRASHES = 'glol.crashes'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** True when the previous page in this tab died in the foreground. Reduced range then sticks for the tab; `crashes` counts them. */
export function takeCrash(store: Store): {crashed: boolean; reduced: boolean; crashes: number} {
  try {
    const crashed = store.getItem(ALIVE) === '1'
    let crashes = Number(store.getItem(CRASHES)) || 0
    if (crashed) {
      store.setItem(REDUCED, '1')
      store.setItem(CRASHES, String(++crashes))
    }
    store.removeItem(ALIVE)
    return {crashed, reduced: store.getItem(REDUCED) === '1', crashes}
  } catch { return {crashed: false, reduced: false, crashes: 0} }
}

/** Mark the page alive while visible. A background kill is normal on iOS and must not count. */
export function armCrashGuard(store: Store, page: {readonly hidden: boolean; on(type: 'hide' | 'change', run: () => void): void}) {
  const write = (on: boolean) => { try { if (on) store.setItem(ALIVE, '1'); else store.removeItem(ALIVE) } catch {} }
  write(!page.hidden)
  page.on('hide', () => write(false))
  page.on('change', () => write(!page.hidden))
}
