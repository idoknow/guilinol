// 老 WebKit / 国产壳浏览器的 HTMLMediaElement.play() 返回 undefined 而不是 Promise
// （Sentry GUILIN-FRONTEND-2D：`undefined is not an object (evaluating 't.play().then')`，
// 9 次，集中在百度浏览器 iOS / 微信 iOS）。直接 `.then()` 会整帧抛错，
// 所以统一走这个包装：返回值不是 thenable 时当成「已开始播放」。
export type PlayResult = { then: (ok: () => void, fail?: (error: unknown) => void) => unknown }

/** 播放并返回一个一定有 then 的对象，永远不抛。 */
export function safePlay(media: Pick<HTMLMediaElement, 'play'> | null | undefined): PlayResult {
  const none: PlayResult = { then: (ok) => { ok(); return undefined } }
  if (!media || typeof media.play !== 'function') return none
  let result: unknown
  try {
    result = media.play()
  } catch (error) {
    // 同步抛（老实现）也要吞掉，调用方的「播放失败」分支不会因此中断
    return { then: (_ok, fail) => { fail?.(error); return undefined } }
  }
  if (result && typeof (result as Promise<void>).then === 'function') {
    return result as unknown as PlayResult
  }
  return none
}
