// IDOK-1128 从 main.ts 拆出。
import {breadcrumb} from '../sentry'

// 火忘式预加载（进模式前预热 chunk）：失败只记 breadcrumb，不能让 unhandledrejection 变成 Sentry error（IDOK-715 C/P）
export function preloadQuietly(label: string, run: () => Promise<unknown>) {
  try {
    return run().catch(error => {
      breadcrumb('preloadFailed', {label, message: error instanceof Error ? error.message : String(error)})
    })
  } catch (error) {
    breadcrumb('preloadFailed', {label, message: error instanceof Error ? error.message : String(error)})
    return Promise.resolve()
  }
}
