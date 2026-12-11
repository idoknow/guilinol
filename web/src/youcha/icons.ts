/** 打油茶店界面用的小图标：24×24，白色线面，跟着 currentColor 走 */
import type {Topping} from './rules'

const svg = (body: string, cls = '') => `<svg class="yc-i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`

export const TOPPING_ICON: Readonly<Record<Topping, string>> = {
  // 炒米花：三粒鼓起的米
  mihua: svg(
    '<g fill="currentColor"><ellipse cx="8.2" cy="13.2" rx="3.4" ry="2.4" transform="rotate(-28 8.2 13.2)"/><ellipse cx="15.4" cy="9.6" rx="3.3" ry="2.3" transform="rotate(22 15.4 9.6)"/><ellipse cx="15" cy="16.6" rx="3.1" ry="2.2" transform="rotate(-8 15 16.6)"/></g>',
  ),
  // 花生：葫芦形壳
  peanut: svg(
    '<g transform="rotate(35 12 12)" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3.2c2.7 0 4.5 2 4.5 4.4 0 1.7-1 2.7-1 4.4s1 2.7 1 4.4c0 2.4-1.8 4.4-4.5 4.4s-4.5-2-4.5-4.4c0-1.7 1-2.7 1-4.4s-1-2.7-1-4.4c0-2.4 1.8-4.4 4.5-4.4z"/><path d="M10.2 7.2h3.6M10.2 16.8h3.6" stroke-width="1.3" stroke-linecap="round"/></g>',
  ),
  // 葱花：几圈切片
  scallion: svg(
    '<g fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="8" cy="9" r="3.2"/><circle cx="16" cy="10.6" r="3"/><circle cx="10.6" cy="16.8" r="3.1"/></g><g fill="currentColor"><circle cx="8" cy="9" r="1"/><circle cx="16" cy="10.6" r=".9"/><circle cx="10.6" cy="16.8" r=".9"/></g>',
  ),
  // 香菜：一枝三叶
  cilantro: svg(
    '<path d="M12 21.5V12.5M12 15.2 7.6 11.4M12 13.4l4.2-4.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><g fill="currentColor"><path d="M12 3.2c2.3 1.3 2.6 4.2.4 6.3-2.4-1.6-2.4-4.6-.4-6.3z"/><path d="M4 9c2.6-.6 5 1 5 3.6-2.8.5-4.9-1.1-5-3.6z"/><path d="M20 5.6c-.1 2.7-2.3 4.5-4.9 4.1.1-2.7 2.3-4.5 4.9-4.1z"/></g>',
  ),
  // 粑粑：叶子上一块圆饼
  baba: svg(
    '<path d="M2.8 14.6c3.4 5 14.4 5.6 18.4-.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><ellipse cx="12" cy="12" rx="7.4" ry="4.6" fill="currentColor"/><ellipse cx="10.6" cy="10.8" rx="3" ry="1.3" fill="#000" opacity=".22"/>',
  ),
}

/** 铜钱 */
export const COIN = svg(
  '<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="9.5" y="9.5" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.6"/>',
)
/** 离店：门框 + 往外的箭头 */
export const LEAVE = svg(
  '<path d="M13 4.5H6.5v15H13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M11 12h9.5M17 8.5l3.5 3.5-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
)
/** 加柴：两根交叉的柴，上面一簇火 */
export const LOG = svg(
  '<path d="M4 19.5 18 13M6 13l14 6.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M12 2.8c1.9 2 3 3.5 3 5.2a3 3 0 0 1-6 0c0-1.1.5-1.9 1.2-2.6.1 1 .6 1.6 1.3 1.9-.2-1.6 0-3 .5-4.5z" fill="currentColor"/>',
)
/** 上茶：一碗冒热气 */
export const BOWL = svg(
  '<path d="M3.5 11.5h17a8.5 8.5 0 0 1-17 0z" fill="currentColor"/><path d="M9 3.5c-1 1.2 1 2.2 0 3.6M14 3.5c-1 1.2 1 2.2 0 3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
)
/** 好了 */
export const CHECK = svg(
  '<path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
)
