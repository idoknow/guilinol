/**
 * 物品栏通用工具图标（24×24 内联 SVG，自己画的）：手、垃圾桶、夹子。螺蛳粉、烧烤共用。
 * 跟摊种按键图标一个画法：实色块 + 深色描边，深色键底和青柠高亮底上都看得清。
 */
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`

export const TOOL_ICONS = {
  // 手：张开的右手掌，四指并拢、拇指张开
  hand: svg(
    '<path d="M7.6 21.4C6 19.8 4.6 17.4 3.9 15.2c-.3-1 .4-1.8 1.3-1.6.7.2 1.2.7 1.6 1.4l.8 1.4V6.4c0-.8.6-1.4 1.3-1.4s1.3.6 1.3 1.4v5.2V4.4c0-.8.6-1.4 1.3-1.4s1.3.6 1.3 1.4v7.2V5.2c0-.8.6-1.4 1.3-1.4s1.3.6 1.3 1.4V12V7.4c0-.8.6-1.4 1.3-1.4s1.3.6 1.3 1.4v7.4c0 3.6-2.4 6.6-6 6.6z" fill="#f1c9a0" stroke="#1e2428" stroke-width="1" stroke-linejoin="round"/>' +
      '<path d="M8.6 17.6c1.2.8 3.2 1 4.8.2" stroke="#b98a62" stroke-width=".8" fill="none" stroke-linecap="round"/>',
  ),
  // 垃圾桶：带提手的铁皮泔水桶，三道竖棱
  trash: svg(
    '<path d="M9.4 5.6c0-1.4 1.2-2.2 2.6-2.2s2.6.8 2.6 2.2" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M5.2 7.8h13.6l-1.4 12c-.1 1-1 1.8-2 1.8H8.6c-1 0-1.9-.8-2-1.8z" fill="#8a969e" stroke="#1e2428" stroke-width="1" stroke-linejoin="round"/>' +
      '<path d="M3.8 7.6h16.4" stroke="#1e2428" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M3.8 7.6h16.4" stroke="#c4ccd2" stroke-width=".9" stroke-linecap="round"/>' +
      '<path d="M9.4 10.6v8.2M12 10.6v8.6M14.6 10.6v8.2" stroke="#1e2428" stroke-width=".9" stroke-linecap="round"/>',
  ),
  // 夹子：两根不锈钢长臂，尾端一个环，头上齿口张开
  tongs: svg(
    '<path d="M5.2 19 17.6 3.6M5.2 19 20.6 7" stroke="#1e2428" stroke-width="3.2" stroke-linecap="round"/>' +
      '<path d="M5.2 19 17.6 3.6M5.2 19 20.6 7" stroke="#dde2e5" stroke-width="1.6" stroke-linecap="round"/>' +
      '<circle cx="4.6" cy="19.6" r="2.2" fill="none" stroke="#1e2428" stroke-width="2.8"/>' +
      '<circle cx="4.6" cy="19.6" r="2.2" fill="none" stroke="#dde2e5" stroke-width="1.2"/>' +
      '<path d="M16.4 3.4l1.6 1.4M19.8 6l1.4 1.6" stroke="#1e2428" stroke-width="1.2" stroke-linecap="round"/>',
  ),
} as const
