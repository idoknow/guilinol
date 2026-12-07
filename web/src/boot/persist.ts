// 记住玩家停在哪：飞行模式存上次视角、单机存落点（节流 15 s，离开页面时强制写），丢上下文重载前也写一次。
// IDOK-1128 从 main.ts 拆出；返回的 persistView 由 `gameplay` 槽每帧调用（深链接时为 null）。
import {isDeepLink} from '../deeplink'
import {getPlayMode} from '../game/play-mode'
import {saveLastView} from '../lastview'
import {safeStore} from '../lib/compat'
import type {Host} from '../play/host'
import {pushSpot} from '../spot-sync'
import type {ContextLossHooks} from './webgl-context'

export function installPersistence({
  openParams,
  host,
  saveSolo,
  hooks,
}: {
  openParams: URLSearchParams
  host: Host
  saveSolo: (exit?: boolean) => void
  hooks: ContextLossHooks
}) {
  // IDOK-105: declare before `animate` and `publishViewer` so `viewer.resume()` during shader warm-up never hits TDZ.
  const persistView = isDeepLink(openParams)
    ? null
    : (() => {
        let lastWrite = 0
        const write = (force = false) => {
          if (!force && Date.now() - lastWrite < 15000) return
          lastWrite = Date.now()
          if (getPlayMode() === 'tour')
            void host
              .lastView()
              .then(view => {
                if (getPlayMode() === 'tour') {
                  saveLastView(view, safeStore)
                  pushSpot('tour', force)
                }
              })
              .catch(() => {})
          else saveSolo(force)
        }
        addEventListener('pagehide', () => write(true))
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') write(true)
        })
        return write
      })()
  hooks.saveStateBeforeReload = () => {
    try {
      if (getPlayMode() === 'solo') saveSolo(true)
      else persistView?.(true)
    } catch {
      // Never block recovery reload on save errors.
    }
  }
  return persistView
}
