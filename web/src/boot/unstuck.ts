// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from main.ts (IDOK-1128)
// 复位按钮与快捷键（IDOK-234 / IDOK-1036）和联机「捞人」求助（长按复位）。IDOK-1128 从 main.ts 拆出。
import {registerPageUI} from '../capture-page'
import {getPlayMode} from '../game/play-mode'
import {plazaSpawn} from '../helicopter/site'
import {bindingLabel} from '../input/keymap'
import {safeStore} from '../lib/compat'
import {saveMpSpot} from '../mp-spot'
import {UNSTUCK_RANGE_M} from '../mp-travel'
import {requestRescueNow} from '../net'
import {findStairwellHazard} from '../safe-spot'
import {pushSpot, SOLO_SPOT_KEY} from '../spot-sync'
import {mpEnabled} from '../ui/mp-pref'
import {onPrefs} from '../ui/prefs'
import {hideRescueAsk, showRescueAsk} from '../ui/rescue-ask'
import {createRescueTrigger} from '../ui/rescue-trigger'
import type {AirportHall, Hospital, BootLive, ShowToast, Szj, WalkTo, Xxg} from './live'

export function mountUnstuck(ctx: {
  live: BootLive
  walkTo: WalkTo
  showToast: ShowToast
  exitIndoorForSurface: () => {x: number; z: number; yaw: number} | null
  xxg: () => Xxg
  szj: () => Szj
  aptHall: () => AirportHall
  hospital: () => Hospital
}) {
  const {live, walkTo, showToast} = ctx
  // IDOK-234 复位：卡进墙 / 掉进水里时，传送到最近的路面（附近没有路面时回最近的平地）。左上「复位」按钮 + 可改键（默认 R）。
  // 坐在车 / 船上时复位会把载具留在原地，所以要 3 秒内再按一次确认，免得骑车时误触。
  const unstuckButton = document.createElement('button')
  unstuckButton.type = 'button'
  unstuckButton.className = 'btn-unstuck'
  unstuckButton.innerHTML =
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.6 8.2A6 6 0 1 1 4 11.4"/><path d="M3.2 4.6l1.4 3.6 3.6-1.3"/><circle cx="10" cy="10.2" r="1.6"/></svg><span>复位</span><kbd class="hud-key" aria-hidden="true"></kbd>'
  const unstuckText = unstuckButton.querySelector('span')!
  const unstuckKey = unstuckButton.querySelector('kbd')!
  let unstuckArmedUntil = 0,
    unstuckTimer = 0
  const unstuckTitle = () => {
    unstuckKey.textContent = bindingLabel('unstuck').split(' / ')[0]
    unstuckButton.title = `复位：卡住或掉进水里时回到最近的路面（${bindingLabel('unstuck')}）`
    unstuckButton.setAttribute('aria-label', unstuckButton.title)
  }
  const disarmUnstuck = () => {
    unstuckArmedUntil = 0
    clearTimeout(unstuckTimer)
    unstuckButton.classList.remove('armed')
    unstuckText.textContent = '复位'
  }
  async function unstuck() {
    const player = live.walker
    if (!player?.active || live.switching) return
    const indoor = ctx.xxg().isIndoor() || ctx.szj().isIndoor() || ctx.aptHall().isIndoor() || ctx.hospital().isIndoor()
    if (!indoor && document.body.hasAttribute('data-aboard') && performance.now() > unstuckArmedUntil) {
      const what = document.body.dataset.ride === 'boat' ? '船' : '车'
      unstuckArmedUntil = performance.now() + 3000
      unstuckButton.classList.add('armed')
      unstuckText.textContent = `再点一次 · 弃${what}复位`
      clearTimeout(unstuckTimer)
      unstuckTimer = window.setTimeout(disarmUnstuck, 3000)
      showToast(`复位会把${what}留在原地，3 秒内再点一次「复位」或按 ${bindingLabel('unstuck')} 确认`, 3000)
      return
    }
    disarmUnstuck()
    live.surfaceTransitCount++
    try {
      const indoorLanding = ctx.exitIndoorForSurface()
      const p = player.position
      // 联机不能传送（只能坐龟龟打车）：复位只就近挪 ≤60 m（24 m 内本机直接挪，更远由服务端按它记的位置核对，
      // 见 net.ts），再远就不试
      const online = mpEnabled() && player.net?.status().state === 'online'
      const reachable = (x: number, z: number) => !online || Math.hypot(x - p.x, z - p.z) <= UNSTUCK_RANGE_M
      const stairwellHazard = !indoorLanding ? findStairwellHazard(p.x, p.z, 0.85) : null
      const preferred =
        [indoorLanding, stairwellHazard?.safeLanding].find(spot => spot && reachable(spot.x, spot.z)) ?? null
      let landed = false
      if (preferred) {
        landed = await walkTo(preferred.x, preferred.z, preferred.yaw, 'unstuck', '地面安全位置')
      }
      // IDOK-1036：复位先回最近的路面（路 / 人行道 / 桥面），再退回最近平地。
      const found = !landed ? player.findUnstuck() : null
      const spot = found && reachable(found.x, found.z) ? found : null
      const paved = !!spot && spot.rule !== 'unstuck-ground'
      if (!landed && spot && paved) landed = await walkTo(spot.x, spot.z, player.yaw, 'unstuck', '最近的路面')
      if (!landed) {
        if (spot && !paved) landed = await walkTo(spot.x, spot.z, player.yaw, 'unstuck', '最近的平地')
      }
      if (!landed && !online) {
        landed = await walkTo(plazaSpawn.x, plazaSpawn.z, plazaSpawn.yaw, 'unstuck', '中心广场')
      }
      if (!landed) {
        showToast(
          online
            ? `附近没找到能站稳的地方：长按「复位」向管理员求助，或按 ${bindingLabel('taxi')} 叫龟龟打车离开`
            : '附近没找到能站稳的地方，打开地图（M）换个地方',
          4200,
        )
        return
      }
      if (getPlayMode() === 'solo' && !mpEnabled() && live.walker?.active) {
        saveMpSpot(
          {x: live.walker.position.x, z: live.walker.position.z, yaw: live.walker.yaw},
          safeStore,
          Date.now(),
          SOLO_SPOT_KEY,
        )
        pushSpot('solo', true)
      }
    } finally {
      live.surfaceTransitCount = Math.max(0, live.surfaceTransitCount - 1)
    }
  }
  // 捞人：复位救不回来时给一条出路。只在联机模式弹——单机回存档点就够，
  // 而且复原位置这件事必须由服务端执行。
  const rescueTrigger = createRescueTrigger(() => {
    if (!mpEnabled()) return false
    if (!live.walker?.active) return false
    return showRescueAsk({
      onSubmit: async minutes => {
        const reply = await requestRescueNow(minutes)
        if (reply.ok) return {ok: true, message: '已上报，等待管理员确认'}
        if (reply.error === 'cooldown')
          return {ok: false, message: `刚申请过，请 ${Math.ceil((reply.retryAfterMs ?? 600) / 60)} 分钟后再试`}
        if (reply.error === 'no_history') return {ok: false, message: '刚进服还不到一分钟，没有可回退的位置'}
        if (reply.error === 'offline') return {ok: false, message: '已断开联机，重连后再试'}
        if (reply.error === 'timeout') return {ok: false, message: '服务端没响应，稍后再试'}
        if (reply.error === 'bad_minutes')
          return {ok: false, message: `分钟数要填 ${reply.min ?? 1}-${reply.max ?? 30} 之间的整数`}
        return {ok: false, message: '申请失败，请稍后再试'}
      },
    })
  })
  // 长按复位 = 一直按着不动，也算求助信号（触屏玩家更常用）。
  unstuckButton.addEventListener('pointerdown', () => rescueTrigger.onHoldStart())
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const)
    unstuckButton.addEventListener(ev, () => rescueTrigger.onHoldEnd())
  unstuckButton.onclick = () => {
    void unstuck().then(() => rescueTrigger.onPress())
  }
  // 联机断开后卡片必须收走：不然它会以 modal 身份留在顶层，玩家退到单机
  // 或切到别的界面都点不动。
  window.addEventListener('glol:mp-status', event => {
    const next = (event as CustomEvent<{state?: string}>).detail?.state
    if (next !== 'online') {
      hideRescueAsk()
      rescueTrigger.dispose()
    }
  })
  unstuckTitle()
  onPrefs(unstuckTitle)
  ;(document.querySelector('.hud-me') ?? document.body).append(unstuckButton)
  registerPageUI(unstuckButton, true)
}
