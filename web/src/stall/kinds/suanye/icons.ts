/**
 * 酸嘢摊屏幕按键的图标（24×24 内联 SVG，自己画的，不用 emoji）：五样果、三样粉、拇指键的几个动作。
 * 按键底色有深色和青柠两种，图标自带描边，两种底上都看得清。
 */
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`

/** 顺序同 FRUITS：青芒、菠萝、木瓜、黄瓜、李子。 */
export const FRUIT_ICONS = [
  svg(
    '<ellipse cx="11.5" cy="14" rx="6.6" ry="8.2" transform="rotate(-28 11.5 14)" fill="#86c23a" stroke="#1f3a12" stroke-width="1"/>' +
      '<ellipse cx="13.2" cy="15.6" rx="3.6" ry="4.8" transform="rotate(-28 13.2 15.6)" fill="#e2dc56"/>' +
      '<path d="M14.6 6.2c1.2-2.6 3.8-3.6 6.4-3-1 2.4-3.4 3.8-6.4 3z" fill="#3f7a2c" stroke="#1f3a12" stroke-width=".8"/>',
  ),
  svg(
    '<path d="M12 8.6 9 2.6l2.2 1.6L12 1.4l.8 2.8L15 2.6z M12 8.6 6.6 4.4l3 .4z M12 8.6l5.4-4.2-3 .4z" fill="#4f9a35" stroke="#1f3a12" stroke-width=".8" stroke-linejoin="round"/>' +
      '<ellipse cx="12" cy="15.2" rx="5.8" ry="7.2" fill="#e8ac2e" stroke="#5a3a10" stroke-width="1"/>' +
      '<path d="M7.4 11.4l9.2 7.6M6.6 15.4l7 5.8M9.6 8.8l7.6 6.2M16.6 11.4l-9.2 7.6M17.4 15.4l-7 5.8M14.4 8.8l-7.6 6.2" stroke="#8a5a1c" stroke-width=".9" fill="none"/>',
  ),
  svg(
    '<ellipse cx="12" cy="12.5" rx="7.4" ry="10" fill="#8fb840" stroke="#2c4a14" stroke-width="1"/>' +
      '<ellipse cx="12" cy="12.5" rx="5.8" ry="8.4" fill="#f28a3a"/>' +
      '<ellipse cx="12" cy="13" rx="2.6" ry="4.6" fill="#c8521f"/>' +
      '<g fill="#1d1714"><circle cx="11.2" cy="10.4" r="1"/><circle cx="12.9" cy="11.6" r="1"/><circle cx="11.3" cy="12.9" r="1"/><circle cx="12.8" cy="14.3" r="1"/><circle cx="11.4" cy="15.6" r="1"/></g>',
  ),
  svg(
    '<rect x="2.4" y="9" width="19.2" height="6.6" rx="3.3" transform="rotate(-24 12 12.3)" fill="#3a8a2c" stroke="#16330f" stroke-width="1"/>' +
      '<g fill="#a6d46a"><circle cx="8" cy="13.6" r=".7"/><circle cx="11" cy="12.6" r=".7"/><circle cx="14" cy="11" r=".7"/><circle cx="9.8" cy="15.2" r=".7"/><circle cx="13" cy="13.6" r=".7"/></g>' +
      '<ellipse cx="4.6" cy="16.6" rx="2" ry="3" transform="rotate(-24 4.6 16.6)" fill="#dcefb0" stroke="#16330f" stroke-width=".8"/>' +
      '<circle cx="20.2" cy="7.6" r="1.6" fill="#f0cf3a"/>',
  ),
  svg(
    '<circle cx="8.6" cy="15.2" r="5.2" fill="#9c2340" stroke="#3a0a16" stroke-width="1"/>' +
      '<circle cx="15.6" cy="14.2" r="5.6" fill="#b02a4a" stroke="#3a0a16" stroke-width="1"/>' +
      '<ellipse cx="14" cy="12" rx="1.6" ry="1" fill="#f2a6b8" opacity=".7"/>' +
      '<path d="M15.6 8.6c0-2 .6-3.6 1.6-4.6" stroke="#5a3b22" stroke-width="1.3" fill="none" stroke-linecap="round"/>' +
      '<path d="M17 4.4c2.4-.8 4.2 0 5 1.4-2.2.8-4 .4-5-1.4z" fill="#3f7a2c"/>',
  ),
] as const

const bowl = (mound: string, extra = '') =>
  svg(
    `<path d="M3.4 13.2c4.4-5.8 12.8-5.8 17.2 0z" fill="${mound}" stroke="#2a1a14" stroke-width=".9"/>` +
      '<path d="M2.4 13h19.2c-.6 4.8-4.6 7.6-9.6 7.6S3 17.8 2.4 13z" fill="#f4f2ec" stroke="#2a3440" stroke-width="1"/>' +
      '<path d="M3 14.6h18" stroke="#2c5aa0" stroke-width="1.2"/>' +
      extra,
  )

/** 顺序同 SEASONS：辣椒粉、酸梅粉、盐。 */
export const SEASON_ICONS = [
  bowl(
    '#d2301c',
    '<path d="M15.6 2.6c2.6.4 4.6 2.6 4.4 6-1.6-2-3.4-3-5.4-3.4z" fill="#b01c12" stroke="#3a0a08" stroke-width=".8"/><path d="M15.6 2.6l-1.6-.8" stroke="#3f7a2c" stroke-width="1.4" stroke-linecap="round"/>',
  ),
  bowl(
    '#7a3a3c',
    '<circle cx="18" cy="5.4" r="2.6" fill="#3e1a1c" stroke="#1a0808" stroke-width=".8"/><path d="M16.8 4.6c.6.4 1.6.4 2.2 0" stroke="#7a4a44" stroke-width=".7" fill="none"/>',
  ),
  bowl(
    '#e9e5da',
    '<g fill="#fff" stroke="#6a7480" stroke-width=".6"><rect x="15.2" y="3" width="2.6" height="2.6" transform="rotate(20 16.5 4.3)"/><rect x="18.4" y="5.6" width="2.2" height="2.2" transform="rotate(-15 19.5 6.7)"/><rect x="14.6" y="6.6" width="1.8" height="1.8"/></g>',
  ),
] as const

/** 拇指键（空格）的动作。 */
export const ACT_ICONS = {
  chop: svg(
    '<path d="M4 4.6h11.4v9.8H6.2c-1.2 0-2.2-1-2.2-2.2z" fill="#dfe5ea" stroke="#1f2730" stroke-width="1.1"/>' +
      '<path d="M4.4 12.6h11" stroke="#fff" stroke-width="1.2"/>' +
      '<circle cx="12.6" cy="7" r="1.1" fill="#1f2730"/>' +
      '<path d="M15.4 6.6h4.6c.8 0 1.4.6 1.4 1.4v1.8c0 .8-.6 1.4-1.4 1.4h-4.6z" fill="#7a4a24" stroke="#2a1608" stroke-width="1"/>' +
      '<path d="M5 18.6h14" stroke="#c99a63" stroke-width="2.4" stroke-linecap="round"/>',
  ),
  lid: svg(
    '<path d="M4.4 12.4h15.2l-1.6 7.2H6z" fill="#eef6fa" stroke="#2a3440" stroke-width="1"/>' +
      '<path d="M3.4 8.6c2-3.6 15.2-3.6 17.2 0z" fill="#9ad12e" stroke="#2a3a0a" stroke-width="1"/>' +
      '<path d="M12 2.2v3.2M10.2 3.8 12 5.6l1.8-1.8" stroke="#2a3a0a" stroke-width="1.2" fill="none" stroke-linecap="round"/>',
  ),
  shake: svg(
    '<path d="M6.6 9.4h10.8l-1.2 9H7.8z" fill="#eef6fa" stroke="#2a3440" stroke-width="1"/>' +
      '<path d="M6 9.6c1.4-3 10.6-3 12 0z" fill="#9ad12e" stroke="#2a3a0a" stroke-width="1"/>' +
      '<path d="M3.4 8.4c-1.4 2.4-1.4 5.2 0 7.6M20.6 8.4c1.4 2.4 1.4 5.2 0 7.6" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/>' +
      '<g fill="#d2301c"><circle cx="10" cy="14" r="1.1"/><circle cx="13.6" cy="15.4" r="1.1"/><circle cx="12" cy="12.6" r=".9"/></g>',
  ),
  pour: svg(
    '<path d="M3.4 4.2l8.8-2 1.6 7-8.6 2z" fill="#eef6fa" stroke="#2a3440" stroke-width="1"/>' +
      '<g fill="#e8ac2e" stroke="#5a3a10" stroke-width=".6"><rect x="12.6" y="10" width="2.4" height="2.4"/><rect x="14.2" y="13" width="2.2" height="2.2"/></g>' +
      '<path d="M10.6 14.4h10l-1.4 7.2h-7.2z" fill="#f4f6f7" stroke="#2a3440" stroke-width="1"/>' +
      '<path d="M11.2 17.4h9" stroke="#d8261c" stroke-width="1.4"/>',
  ),
  pack: svg(
    '<path d="M5.4 8.4h13.2l1.2 12.4H4.2z" fill="#f4f6f7" stroke="#2a3440" stroke-width="1.1"/>' +
      '<path d="M8.4 8.6c0-4 1.2-5.6 2.4-5.6M15.6 8.6c0-4-1.2-5.6-2.4-5.6" stroke="#2a3440" stroke-width="1.2" fill="none"/>' +
      '<path d="M4.8 13.4h14.4" stroke="#d8261c" stroke-width="1.6"/>' +
      '<path d="M10 3l1-2.4M14 3l1.4-2.2" stroke="#b48a4a" stroke-width="1.1" stroke-linecap="round"/>',
  ),
  wait: svg(
    '<circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
      '<path d="M12 7v5.4l3.4 2" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/>',
  ),
} as const

/** 物品栏：手（夹果、撒粉、选盒、甩、倒、打包）、刀（只切菜墩上的果）、垃圾桶（点一下倒掉准星对着的盒 / 袋）。用 currentColor。 */
export const TOOL_ICONS = {
  hand: svg(
    '<path d="M8.2 12.4V5.6a1.4 1.4 0 0 1 2.8 0v5.6M11 5.2V3.9a1.4 1.4 0 0 1 2.8 0v7.3M13.8 5.4a1.4 1.4 0 0 1 2.8 0v6.2M16.6 8.2a1.4 1.4 0 0 1 2.8 0v6.4c0 4-2.9 7-6.6 7h-1.3c-2 0-3.6-.9-4.7-2.5l-3-4.4a1.5 1.5 0 0 1 2.4-1.8l2 2.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
  knife: svg(
    '<path d="M2.8 5.2h11.6v8.6H5.4a2.6 2.6 0 0 1-2.6-2.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<path d="M3.4 11.6h10.6" stroke="currentColor" stroke-width="1" opacity=".55"/>' +
      '<circle cx="11.6" cy="7.8" r="1.1" fill="currentColor"/>' +
      '<path d="M14.4 7.4h5.8c.7 0 1.2.5 1.2 1.2v1.8c0 .7-.5 1.2-1.2 1.2h-5.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<path d="M4 18.6h13" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".55"/>',
  ),
  trash: svg(
    '<path d="M4 6.8h16M9.4 6.6V4.2h5.2v2.4M6 6.8l1.1 13.4h9.8L18 6.8M10 10.6v6.2M14 10.6v6.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
} as const
