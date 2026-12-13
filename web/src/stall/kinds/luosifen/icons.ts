/**
 * 螺蛳粉摊按键的图标（24×24 内联 SVG，自己画的，不用 emoji、不用单字）：
 * 物品栏的汤勺、拇指键的下粉 / 起锅 / 出餐（手、垃圾桶在 `kit/tool-icons.ts`）。图标自带深色描边，深色按键底和青柠高亮底上都看得清。
 */
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`

/** 物品栏：汤勺。 */
export const SAUCE_ICONS = {
  // 汤勺：舀着一勺红油骨汤
  soup: svg(
    '<path d="M14.4 9.6 21 2.4" stroke="#c9cfd4" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M14.4 9.6 21 2.4" stroke="#3a4248" stroke-width=".7" stroke-linecap="round"/>' +
      '<path d="M2.6 11.4h13.6c0 4.4-3 7.4-6.8 7.4s-6.8-3-6.8-7.4z" fill="#dfe4e8" stroke="#2a3238" stroke-width="1"/>' +
      '<path d="M3.6 12.2h11.6c-.2 1.6-1 3-2 3.8H5.6c-1-.8-1.8-2.2-2-3.8z" fill="#b23e12"/>' +
      '<g fill="#f08a2a"><circle cx="6.6" cy="13.2" r=".9"/><circle cx="10.6" cy="12.8" r="1.1"/><circle cx="12.6" cy="14.4" r=".7"/></g>' +
      '<path d="M9.4 20.6c0 1-.6 1.8-1.2 1.8s-1.2-.8-1.2-1.8c0-.8 1.2-2.2 1.2-2.2s1.2 1.4 1.2 2.2z" fill="#b23e12"/>',
  ),
} as const

/** 拇指键（空格）：下粉、起锅、出餐。 */
export const ACT_ICONS = {
  // 下粉：一把雪白米粉往下落进漏勺
  grab: svg(
    '<path d="M7.2 2.6c-.6 3 .8 5.4.2 8.4M10 2.2c-.4 3 1 5.6.4 8.6M12.8 2.4c-.6 3 .8 5.4.2 8.4M15.6 2.8c-.4 2.8.8 5 .2 7.8" stroke="#fffdf4" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
      '<path d="M7.2 2.6c-.6 3 .8 5.4.2 8.4M12.8 2.4c-.6 3 .8 5.4.2 8.4" stroke="#8a8270" stroke-width=".5" fill="none"/>' +
      '<path d="M4 13h14.4l-1.6 6.6c-.2.8-1 1.4-1.8 1.4H7.4c-.8 0-1.6-.6-1.8-1.4z" fill="#9aa4ab" stroke="#1e2428" stroke-width="1"/>' +
      '<path d="M5 15.4h12.4M5.6 17.8h11.2M8.4 13v7.8M11.2 13v8M14 13v7.8" stroke="#1e2428" stroke-width=".6"/>' +
      '<path d="M18.4 13.4 22 10.6" stroke="#c99a52" stroke-width="2" stroke-linecap="round"/>',
  ),
  // 起锅：漏勺往上提，水往下滴
  lift: svg(
    '<path d="M12 1.8v4.6M9.8 4l2.2-2.2L14.2 4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M4 8.2h14.4l-1.6 6.6c-.2.8-1 1.4-1.8 1.4H7.4c-.8 0-1.6-.6-1.8-1.4z" fill="#9aa4ab" stroke="#1e2428" stroke-width="1"/>' +
      '<path d="M4.6 8.4c1.6-1.6 11.6-1.6 13.2 0" fill="#fbf6e6" stroke="#1e2428" stroke-width=".8"/>' +
      '<path d="M5 10.6h12.4M5.6 13h11.2M8.4 8.4v7.6M11.2 8.4v7.8M14 8.4v7.6" stroke="#1e2428" stroke-width=".6"/>' +
      '<path d="M18.4 8.6 22 5.8" stroke="#c99a52" stroke-width="2" stroke-linecap="round"/>' +
      '<g fill="#8fd0e8" stroke="#2a5a70" stroke-width=".5"><path d="M8.6 18.6c0 .9-.5 1.6-1 1.6s-1-.7-1-1.6c0-.6 1-1.8 1-1.8s1 1.2 1 1.8z"/><path d="M13 20.6c0 .9-.5 1.6-1 1.6s-1-.7-1-1.6c0-.6 1-1.8 1-1.8s1 1.2 1 1.8z"/><path d="M17 18.4c0 .9-.5 1.6-1 1.6s-1-.7-1-1.6c0-.6 1-1.8 1-1.8s1 1.2 1 1.8z"/></g>',
  ),
  // 出餐：一碗红汤粉，冒热气
  serve: svg(
    '<path d="M7.6 7.2c-1-1.4.8-2.4-.2-4M12 6.8c-1-1.6 1-2.6-.2-4.4M16.4 7.2c-1-1.4.8-2.4-.2-4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/>' +
      '<path d="M2.4 11.4h19.2c-.6 5-4.6 8.4-9.6 8.4s-9-3.4-9.6-8.4z" fill="#f4f2ec" stroke="#1e2428" stroke-width="1"/>' +
      '<path d="M3.2 13.2h17.6" stroke="#2c5aa3" stroke-width="1.2"/>' +
      '<ellipse cx="12" cy="11.4" rx="9.2" ry="1.6" fill="#b23e12" stroke="#1e2428" stroke-width=".8"/>' +
      '<path d="M7 11.2c1.4-.6 2.4.4 3.8-.2M12.6 11.4c1.4-.6 2.6.4 4-.2" stroke="#fffdf4" stroke-width="1" fill="none" stroke-linecap="round"/>' +
      '<path d="M9.6 21.6h4.8" stroke="#1e2428" stroke-width="1.4" stroke-linecap="round"/>',
  ),
} as const
