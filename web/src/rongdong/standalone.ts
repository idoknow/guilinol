/** 七彩溶洞直达页（开发、出片用）：没有城市主循环，自己一条 rAF 驱动 playModules.pausedFrame。 */
import '../ui/theme.css'
// 主题里的手机规则按 <html data-input-mode> 生效（input-mode-media.ts），直达页也要写上这个属性
import '../ui/input-mode'
import {loadLocalSave} from '../game/save'
import {playModules} from '../play-module'
import {createRongdong} from './index'

loadLocalSave()
const cave = createRongdong(document.body, {
  onLeave() {
    playModules.exit(cave.module)
    location.href = './'
  },
})
playModules.enter(cave.module, undefined)
;(window as Window & {__rongdong?: typeof cave}).__rongdong = cave

let running = true
const next = (): void => void requestAnimationFrame(tick)
function tick(now: number): void {
  if (!running) return
  playModules.pausedFrame(now)
  next()
}
next()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) running = false
  else if (!running) {
    running = true
    next()
  }
})
