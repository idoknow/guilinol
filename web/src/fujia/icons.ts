/** 行动栏和大厅的线条图标：24 × 24，描边随字色。只放写死的 SVG，不拼外来字符串。 */
const PATHS = {
  // 经营：坡顶小楼，里面一个加号（盖楼）
  manage: '<path d="M3.5 10.5 12 4.5l8.5 6"/><path d="M6 9.2V19.5h12V9.2"/><path d="M12 11.6v5M9.5 14.1h5"/>',
  // 交易：一来一往两道箭头
  trade: '<path d="M4.5 8.5h14l-3.6-3.6"/><path d="M19.5 15.5h-14l3.6 3.6"/>',
  // 手牌：两张错开的牌，前一张盖住后一张
  hand:
    '<rect x="4.2" y="5.6" width="9.6" height="13.4" rx="1.6" transform="rotate(-11 9 12.3)"/>' +
    '<rect x="10" y="4.6" width="9.6" height="13.4" rx="1.6" transform="rotate(9 14.8 11.3)" class="fill"/>',
  // 绝技：一颗四角星，旁边一点小星
  skill:
    '<path d="M10.5 4c.55 3.9 2.6 5.95 6.5 6.5-3.9.55-5.95 2.6-6.5 6.5-.55-3.9-2.6-5.95-6.5-6.5 3.9-.55 5.95-2.6 6.5-6.5z"/>' +
    '<path d="M18 15.2c.2 1.5 1 2.3 2.5 2.5-1.5.2-2.3 1-2.5 2.5-.2-1.5-1-2.3-2.5-2.5 1.5-.2 2.3-1 2.5-2.5z"/>',
  // 密码桌：一把小锁
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/><path d="M12 14.3v2.2"/>',
} as const

export type IconName = keyof typeof PATHS

export function icon(name: IconName): HTMLSpanElement {
  const s = document.createElement('span')
  s.className = 'fj-ico'
  s.setAttribute('aria-hidden', 'true')
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`
  return s
}
