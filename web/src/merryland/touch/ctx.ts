// 笑满天触屏情境键登记处（D 12-09）：桌面专用键的触屏替身（G 放飞许愿、乘坐中 P 拍照、空格定牌……）。
// 插件（park/rides、park/extras）mount 时登记一个取数函数，只在「此刻可用」时返回键，dispose 时注销；
// 弧形区（arc.ts）每 250 ms 取一次：有键才在右拇指弧上出现，点一下调 run()。
// 插件不要派 KeyboardEvent（合成键盘事件会把主城 input-mode 切回桌面布局）。本文件无依赖，Node 单测可直接 import。
// 设施自带的屏上按钮若与这里登记的键同一动作（秋千「影」= 乘坐中「拍照」），给那枚按钮标 data-tk-twin：
// 触屏下由 touch/style.ts 藏起，同屏只留弧上情境键；桌面照旧。

export type TouchCtxIcon = 'wish' | 'photo' | 'pick'

export interface TouchCtxKey {
  /** 稳定 id（同一动作跨帧不变，按钮按它复用）。 */
  readonly id: string
  /** 按钮字：中文动词，两字为宜（「放飞」「拍照」「定牌」）。 */
  readonly label: string
  /** 线描小像；缺省 = 通用星点。 */
  readonly icon?: TouchCtxIcon
  run(): void
}

export type TouchCtxSource = () => TouchCtxKey | readonly TouchCtxKey[] | null | undefined

/** 弧上最多几枚情境键：步行时 1 枚（视角 / 空格情境 / 地图三格之外只多一格），乘坐中 2 枚（借空出的两格）。 */
export const CTX_MAX_WALK = 1
export const CTX_MAX_FLOW = 2

const REG = '__mldTouchCtx'

/** 挂在 globalThis：Vite 热更新偶尔把本模块载两份，登记处仍只有一个。 */
function reg(): Map<string, TouchCtxSource> {
  const g = globalThis as { [REG]?: Map<string, TouchCtxSource> }
  return (g[REG] ??= new Map())
}

/** 登记一个情境键来源（owner 唯一，重复登记 = 覆盖）；返回注销函数。 */
export function provideTouchKeys(owner: string, src: TouchCtxSource): () => void {
  const m = reg()
  m.set(owner, src)
  return () => {
    if (m.get(owner) === src) m.delete(owner)
  }
}

/** 此刻全部可用的情境键（按登记先后；单个来源抛错只跳过它）。 */
export function touchCtxKeys(): TouchCtxKey[] {
  const out: TouchCtxKey[] = []
  for (const src of reg().values()) {
    let r: ReturnType<TouchCtxSource>
    try {
      r = src()
    } catch {
      continue
    }
    if (!r) continue
    for (const k of Array.isArray(r) ? (r as readonly TouchCtxKey[]) : [r as TouchCtxKey]) {
      if (k && k.id && k.label && typeof k.run === 'function') out.push(k)
    }
  }
  return out
}
