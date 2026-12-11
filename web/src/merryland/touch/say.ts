// 笑满天触屏改写层（D5 12-09）：吐司 / 提示 / 气泡里的桌面键名 → 触屏说法，桌面原文不动。
// 统一出口：runtime.ts 的 toast()（全部插件吐司都从这里出）；各设施自绘 DOM 的少数几处在源头调 touchSay()。
// 只认「按 X」「X 键」「段首 X 动词」等明确是键位的写法，「A 票口」「C 位」「U 轨」这类不碰。本文件无依赖，Node 单测可直接 import。

const FLAG = '__mldTouchSay'

/** 触屏模式开关：touch/index.ts 随主城 input-mode 写入（挂 globalThis，热更新多载一份也同一个开关）。 */
export function setTouchSay(on: boolean): void {
  ;(globalThis as { [FLAG]?: boolean })[FLAG] = on
}

export function touchSayOn(): boolean {
  return (globalThis as { [FLAG]?: boolean })[FLAG] === true
}

/** 触屏时改写、桌面原样返回。 */
export function touchSay(s: string): string {
  return touchSayOn() ? touchKeys(s) : s
}

const ATTR = 'mldSay'

/** 设施自绘的静态文案：记下桌面原文，按当前模式写入；切换触屏 / 桌面时由 watchSay 统一重写。 */
export function sayText(el: HTMLElement, text: string): HTMLElement {
  el.dataset[ATTR] = text
  el.textContent = touchSay(text)
  return el
}

function refreshSay(): void {
  if (typeof document === 'undefined') return
  document.querySelectorAll<HTMLElement>('[data-mld-say]').forEach(el => {
    const v = touchSay(el.dataset[ATTR] ?? '')
    if (el.textContent !== v) el.textContent = v
  })
}

/** touch/index.ts 挂载时调用：跟 .mld-ui[data-touch] 同步开关（含指针事件即时切换），返回解绑。 */
export function watchSay(root: HTMLElement): () => void {
  const sync = () => {
    const on = root.dataset.touch === '1'
    if (on === touchSayOn()) return
    setTouchSay(on)
    refreshSay()
  }
  setTouchSay(root.dataset.touch === '1')
  refreshSay()
  if (typeof MutationObserver === 'undefined') return () => setTouchSay(false)
  const mo = new MutationObserver(sync)
  mo.observe(root, { attributes: true, attributeFilter: ['data-touch'] })
  return () => {
    mo.disconnect()
    setTouchSay(false)
  }
}

// 段首 / 动词前的边界：行首、空白、中文标点、中文字。
const B = '(^|[\\s·，,。；;：:！!？?、（(「『+—\\u4e00-\\u9fa5])'
// 键名之后：空白、中文、标点或行尾（排除「D-MAX」「F1」这类）。
const A = '(?![A-Za-z0-9-])'
const CJK = '[\\u4e00-\\u9fa5]'

const re = (src: string, flags = 'g') => new RegExp(src, flags)

/** 整句特例：通用规则说不顺的几句。 */
const PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/换牌（A\s*\/\s*D 切牌 · 空格定牌）/g, '换牌（点「定牌」锁定）'],
  [/按\s*F\s*或点「([^」]+)」/g, '点「$1」'],
  [/按\s*F\s*\/\s*点击/g, '点击'],
  [/F\s*\/\s*走动退出/g, '点互动键或走开退出'],
  // 攻略「坐设施」：桌面句里自带的手机注脚、「再按一次 F」「到站按 F」。
  [/按\s*F\s*[（(]手机点互动键[)）]/g, '点互动键'],
  [/再按一次\s*F(?![A-Za-z0-9-])/g, '再点一次互动键'],
  [/到站按\s*F\s*下来/g, '到站后点互动键下来'],
]

/** 纯改写（不看模式）：单测与 touchSay 共用。 */
export function touchKeys(s: string): string {
  if (!s || !/[A-Z]|空格|Space/.test(s)) return s
  let t = s
  for (const [p, r] of PHRASES) t = t.replace(p, r)
  // 本地快速流程（?verify / ?fastFlow）专用的 N 跳过：触屏无此键，整段去掉。
  t = t.replace(/\s*·\s*N\s*跳过下车/g, '')
  // 「按 F 或 Esc 关闭」：关闭靠互动键或界面上的关闭钮，Esc 去掉；按钮 / 标签尾巴上的「(G)」「（M）」键位注脚去掉。
  t = t.replace(/\s*或\s*Esc\s*/g, '')
  t = t.replace(/\s*[(（]\s*(?:[A-Z]|Esc)\s*[)）]/g, '')
  // 摇杆：A/D 左右、W/S 上下、WASD 全向、前推 W。
  t = t.replace(re(`(按\\s*)?A\\s*\\/\\s*D${A}\\s*`), '左右推摇杆')
  t = t.replace(re(`(按\\s*)?W\\s*\\/\\s*S${A}\\s*`), '上下推摇杆')
  t = t.replace(re(`(按\\s*)?W\\s*A\\s*S\\s*D${A}\\s*`), '推摇杆')
  t = t.replace(re(`${B}(按\\s*)?(前推\\s*)?W${A}\\s*(?=${CJK})`), '$1前推摇杆')
  // 空格：按住 = 「浮空」；换姿势 / 定牌 / 锁定 有同名触屏键。
  t = t.replace(/按住\s*(空格|Space)\s*键?\s*/g, '按住「浮空」')
  t = t.replace(/(按\s*)?(空格|Space)\s*键?\s*(换姿势|定牌|锁定)/g, (_m, _a, _b, v: string) => `点「${v === '锁定' ? '定牌' : v}」`)
  t = t.replace(/(空格|Space)\s*键?\s*浮空/g, '「浮空」')
  t = t.replace(/「浮空」浮空/g, '「浮空」')
  // G：放飞许愿 → 弧上「放飞」；燃礼花 → 设施自带「燃礼花」钮。
  t = t.replace(re(`${B}(按\\s*)?G${A}\\s*键?\\s*(${CJK}+)`), (m, pre: string, _a, v: string) => {
    if (/放飞|许愿/.test(v)) return `${pre}点「放飞」${v.replace('放飞', '') || ''}`
    if (/礼花/.test(v)) return `${pre}点「燃礼花」`
    return m
  })
  // P：拍票根 → 顶栏相机；其余留影 / 定格 / 拍照 → 弧上「拍照」。
  t = t.replace(re(`${B}(按\\s*)?P${A}\\s*键?\\s*(?=拍票根)`), '$1点相机')
  t = t.replace(re(`${B}(按\\s*)?P${A}\\s*键?\\s*(?=${CJK})`), '$1点「拍照」')
  t = t.replace(/点「拍照」拍照/g, '点「拍照」')
  // 乘坐视角板：C 换视角 → 「环绕」，R 回正 → 「回正」。
  t = t.replace(re(`${B}(按\\s*)?C${A}\\s*(?=换视角|换镜|切镜|切视角)`), '$1点「环绕」')
  t = t.replace(re(`${B}(按\\s*)?R${A}\\s*回正`), '$1点「回正」')
  // 地图 / 攻略。
  t = t.replace(re(`${B}按\\s*M${A}\\s*`), '$1点地图')
  t = t.replace(re(`${B}按\\s*H${A}\\s*`), '$1点「攻略」')
  // F：一律是右下互动键。
  t = t.replace(/F\s*键/g, '互动键')
  t = t.replace(/(准备|再)\s*F(?![A-Za-z0-9-])\s*/g, '$1点互动键')
  t = t.replace(re(`${B}按\\s*F${A}\\s*`), '$1点互动键')
  t = t.replace(re(`${B}F${A}\\s*(?=${CJK}|$|[，,。！!；;）)])`), '$1点互动键')
  t = t.replace(/点互动键\s*互动/g, '点互动键')
  return t
}
