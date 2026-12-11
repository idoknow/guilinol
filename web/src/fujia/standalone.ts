/** 富甲天下直达页：没有城市主循环，自己一条 rAF 驱动 playModules.pausedFrame。 */
import '../ui/theme.css'
import {loadLocalSave} from '../game/save'
import {playModules} from '../play-module'
import {createFujia} from './index'

loadLocalSave()
const params = new URLSearchParams(location.search)
const fujia = createFujia(document.body, {
  onLeave() {
    playModules.exit(fujia)
    location.href = './'
  },
  // 只在本地开发时可跳过茶位，线上构建里恒为 false
  free: import.meta.env.DEV && params.has('free'),
  lobby: params.has('lobby'),
  seed: params.has('seed') ? Number(params.get('seed')) : undefined,
})
playModules.enter(fujia, undefined)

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
