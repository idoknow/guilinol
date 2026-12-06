/**
 * Apple 设备判定（含 iPhone / iPad / iPod / Mac）。
 *
 * 为什么单独要有这个：这些设备的 GPU 是共享内存的 Apple GPU，且 iPad 上
 * 页面一口气丢过三次 WebGL 上下文（实测三角形 298,882、FPS 恒为 0），
 * 属于「画质必须压到最低」的设备，不能和普通桌面同档。
 *
 * 两个坑：
 *
 * 1. **iPadOS 13+ 的 UA 伪装成 Macintosh。** 只靠 UA 里的 iPad 字样会把
 *    绝大多数 iPad 判成 Mac。必须用 `maxTouchPoints > 1` 才能把它们分开
 *    （真 Mac 的触控板 maxTouchPoints 是 0）。
 * 2. **接上妙控键盘/触控板的 iPad 会出现 `any-pointer: fine`**，所以
 *    `isStrictMobileDevice()`（要求 coarse 且没有 fine）会把它排除。
 *    这正是 iPad 落到 mid 档、渲染 30 万三角形然后崩掉的原因。
 */

/** 是否 Apple 平台（含 iPad 伪装成 Mac 的情况）。 */
export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/.test(ua)) return true
  // iPadOS 13+ 默认发 Macintosh UA，靠触点数把它和真 Mac 分开。
  const touchPoints = navigator.maxTouchPoints || 0
  if (/Macintosh/.test(ua) && touchPoints > 1) return true
  // WebKit 上 Apple Silicon 的 Mac 也会走到这里；仍然是 Apple GPU。
  return /Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)
}

/** Apple GPU 是否共享内存（iPad / iPhone）——共享内存设备必须压最低画质。 */
export function isAppleMobileGpu(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/.test(ua)) return true
  const touchPoints = navigator.maxTouchPoints || 0
  return /Macintosh/.test(ua) && touchPoints > 1
}
