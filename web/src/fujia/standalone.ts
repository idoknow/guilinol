/** 富甲天下直达页：没有城市主循环，自己一条 rAF 驱动 playModules.pausedFrame。 */
import '../ui/theme.css'
// 主题里的手机规则按 <html data-input-mode> 生效（input-mode-media.ts），直达页也要写上这个属性
import '../ui/input-mode'
import {loadLocalSave} from '../game/save'
import {playModules} from '../play-module'
import {createFujia} from './index'

loadLocalSave()
/** 本机开黑包（npm run fujia:party 构建时带 VITE_FUJIA_PARTY=1）：不扣茶位、直接进大厅约人；线上构建里恒为 false */
const party = import.meta.env.VITE_FUJIA_PARTY === '1'
const params = new URLSearchParams(location.search)
const fujia = createFujia(document.body, {
  onLeave() {
    playModules.exit(fujia)
    location.href = './'
  },
  // 只在本地开发时可跳过茶位，线上构建里恒为 false
  free: party || (import.meta.env.DEV && params.has('free')),
  lobby: party || params.has('lobby'),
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
