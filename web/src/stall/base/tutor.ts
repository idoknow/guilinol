/**
 * 新手引导「看过 / 做过」的记号（docs/stall.md「新手引导」）。只是界面提示，不进存档：
 * 换设备再看一遍教学没有损失，省得为几个布尔值动存档结构。
 */
const KEY = 'glol.stall.tutor.v1'

function read(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** 这一项引导已经看过 / 做过。 */
export function tutorDone(id: string): boolean {
  return read().has(id)
}

/** 记下这一项引导已完成。 */
export function tutorMark(id: string): void {
  const s = read()
  if (s.has(id)) return
  s.add(id)
  try {
    localStorage.setItem(KEY, JSON.stringify([...s]))
  } catch {
    // 隐私模式写不进去：下次再引导一遍，不影响玩
  }
}

/** 调试 / 验收：清掉记号，重新走一遍引导。 */
export function tutorReset(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // 同上
  }
}
