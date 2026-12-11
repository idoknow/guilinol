// 笑满天触屏顶栏：长文案压短 + 全屏提示文案（纯函数，Node 单测直接 import）。

export const FS_HINT_IOS = '点分享 → 添加到主屏幕，即可全屏玩'
export const FS_HINT_NONE = '当前浏览器不支持全屏'

/** 「北京 10:05」→「10:05」；认不出时刻就原样。 */
export function shortClock(label: string): string {
  const m = /\d{1,2}:\d{2}/.exec(label)
  return m ? m[0] : label.trim()
}

/** 夜场情境键（runtime.ts 的 ClockBarView.action）：可点预览只留月亮图标；倒计时 →「7s」；烟花位 →「烟花」；
 *  清场 / 开闭园只读签 →「3分返城」「10:00开园」「已闭园」。 */
export function shortNight(label: string, kind: string): string {
  const s = label.trim()
  if (kind === 'preview') {
    const m = /(\d+)\s*s/.exec(s)
    return s.startsWith('预览中') && m ? `${m[1]}s` : ''
  }
  if (kind === 'live') return '烟花'
  // 直达模式（direct.ts）把清场签写成「…分后闭园」：照它压短，不硬写返城。
  const clear = /清场\D*(\d+)\s*分后?(闭园)?/.exec(s)
  if (clear) return `${clear[1]}分${clear[2] ?? '返城'}`
  const open = /(\d{1,2}:\d{2})\s*开园/.exec(s)
  if (open) return `${open[1]}开园`
  if (s.includes('闭园')) return '已闭园'
  return s
}

/** iPhone / iPod / iPad（iPadOS 桌面 UA 靠多点触控认出）。 */
export function isIos(ua: string, platform: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1)
}

/** 全屏键点了却进不去时给哪句：iOS 教加主屏幕，其余说不支持。 */
export function fsHint(ios: boolean): string {
  return ios ? FS_HINT_IOS : FS_HINT_NONE
}
