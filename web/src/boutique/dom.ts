/** 漓尚界面的小工具：取模板里必有的节点、转义文本。 */

/** 取模板里必有的节点；缺了说明模板和代码对不上，直接报错，不静默。 */
export function el<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector)
  if (!node) throw new Error(`漓尚界面缺少节点 ${selector}`)
  return node
}

const ESC: Readonly<Record<string, string>> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}
export const esc = (s: string) => s.replace(/[&<>"]/g, c => ESC[c] ?? c)
