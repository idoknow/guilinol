/**
 * 烧烤摊屏幕按键的图标（24×24 内联 SVG，自己画的，不用 emoji、不用单字）：
 * 八样串、三样调料工具、拇指键的扇火 / 翻面 / 装盘 / 出餐。图标自带深色描边，深色底和青柠高亮底上都看得清。
 */
import type {ItemId} from './layout'

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`

/** 竹签：从左下到右上斜穿。 */
const STICK =
  '<path d="M2.2 21.8 21.4 2.6" stroke="#5a3a18" stroke-width="2.2" stroke-linecap="round"/><path d="M2.2 21.8 21.4 2.6" stroke="#e0c08a" stroke-width="1.1" stroke-linecap="round"/>'

export const ITEM_ICONS: Record<ItemId, string> = {
  // 羊肉串：四块红褐肉夹两块白肥油
  yangrou: svg(
    STICK +
      '<g stroke="#2a0e06" stroke-width=".8" stroke-linejoin="round">' +
      '<rect x="4.4" y="13.8" width="5" height="5" rx="1" transform="rotate(-45 6.9 16.3)" fill="#8a3418"/>' +
      '<rect x="8.6" y="11.2" width="3.4" height="3.4" rx=".8" transform="rotate(-45 10.3 12.9)" fill="#f2e6cc"/>' +
      '<rect x="10.4" y="7.8" width="5" height="5" rx="1" transform="rotate(-45 12.9 10.3)" fill="#9a3c1c"/>' +
      '<rect x="14.6" y="5.2" width="3.4" height="3.4" rx=".8" transform="rotate(-45 16.3 6.9)" fill="#f2e6cc"/>' +
      '<rect x="15.6" y="2.6" width="4.4" height="4.4" rx="1" transform="rotate(-45 17.8 4.8)" fill="#7e2e14"/>' +
      '</g>' +
      '<g fill="#d9a05a"><circle cx="6.4" cy="15.4" r=".6"/><circle cx="12.4" cy="9.6" r=".6"/><circle cx="13.6" cy="10.8" r=".5"/></g>',
  ),
  // 鸡翅：一只金黄的翅中，两根签，烤痕
  jichi: svg(
    '<path d="M3 20 18.4 4.6M6 21.4 21.4 6" stroke="#5a3a18" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path d="M5.6 15.4c-1.4-3.4 1.4-7.8 6-9.6 4.2-1.6 8.2-.4 8.8 2.4.6 2.6-2 4.4-4.6 5.8-2.8 1.6-4.4 4.6-7.4 4.6-1.4 0-2.4-1.4-2.8-3.2z" fill="#d48a2e" stroke="#4a2408" stroke-width=".9"/>' +
      '<path d="M9 9.6l2.6 2.6M11.8 7.8l2.6 2.6M14.8 6.6l2.4 2.4M7.6 12.8l2.4 2.4" stroke="#6a3410" stroke-width="1.1" stroke-linecap="round"/>' +
      '<path d="M8.4 8.6c1.4-1.4 3.4-2.4 5.4-2.6" stroke="#f6c878" stroke-width=".9" fill="none" stroke-linecap="round"/>',
  ),
  // 韭菜：一把绿叶，签子穿过根部
  jiucai: svg(
    '<path d="M2.6 20.6 9.4 13.8" stroke="#5a3a18" stroke-width="2" stroke-linecap="round"/>' +
      '<g stroke="#1d3a10" stroke-width=".7" stroke-linejoin="round">' +
      '<path d="M7.6 15.2 20.4 2.4l.8.8L8.6 16.2z" fill="#4f9a35"/>' +
      '<path d="M8.2 16.4 21.6 6.2l.4 1L9.2 17.4z" fill="#3f8a2a"/>' +
      '<path d="M6.6 14.6 16.8 1.8l1 .4-10 13.4z" fill="#5aa83c"/>' +
      '<path d="M8.8 17 20.6 10.6l.2 1.1-11.2 6.2z" fill="#4a9230"/>' +
      '</g>' +
      '<path d="M6.4 15.6l3 3" stroke="#e8f2c8" stroke-width="2.2" stroke-linecap="round"/>',
  ),
  // 茄子：对半剖开，紫皮、浅黄肉、上面铺蒜末葱花
  qiezi: svg(
    '<path d="M3.4 13.6c0-4.2 3.8-7.6 9.4-8.6 3.6-.6 6.4.4 7.4 2.2.6 1.2.2 2.6-1 3.6-2.6 2.2-5 5.6-8.6 7-3.6 1.4-7.2-.4-7.2-4.2z" fill="#4a2a5a" stroke="#1a0a22" stroke-width=".9"/>' +
      '<path d="M5.4 13.4c0-3 3-5.6 7.6-6.4 2.8-.4 5 .2 5.6 1.4.4.8 0 1.6-.8 2.2-2.4 1.8-4.4 4.6-7.4 5.6-2.6.8-5-.2-5-2.8z" fill="#e2c88a"/>' +
      '<g fill="#f6efd8"><circle cx="9" cy="12.4" r=".8"/><circle cx="11.6" cy="10.6" r=".8"/><circle cx="14.2" cy="9.6" r=".7"/><circle cx="8.4" cy="14.6" r=".7"/></g>' +
      '<g fill="#5aa83c"><circle cx="10.4" cy="13.6" r=".7"/><circle cx="13" cy="11.8" r=".7"/><circle cx="15.6" cy="10" r=".6"/></g>' +
      '<g fill="#c83a1a"><circle cx="12" cy="13" r=".5"/><circle cx="9.8" cy="11" r=".5"/></g>' +
      '<path d="M20.2 7.2c.8-1 1.6-2.4 1.6-3.8" stroke="#3a6a24" stroke-width="1.6" stroke-linecap="round"/>',
  ),
  // 玉米：一根金黄玉米棒，粒子成格
  yumi: svg(
    '<path d="M2.4 21.6 6 18" stroke="#5a3a18" stroke-width="2" stroke-linecap="round"/>' +
      '<rect x="4" y="8.4" width="18" height="7.2" rx="3.6" transform="rotate(-45 13 12)" fill="#f0c23a" stroke="#6a4808" stroke-width=".9"/>' +
      '<path d="M8.6 12.8l6.4-6.4M10.8 15 17.2 8.6M7.6 10.4l4 4M10 8l4 4M12.4 5.6l4 4M14.8 3.8l3.4 3.4" stroke="#b8861a" stroke-width=".7"/>' +
      '<path d="M7.4 13.4c2-2.6 5.6-6.2 8.4-8" stroke="#fff2b0" stroke-width=".9" fill="none" stroke-linecap="round"/>' +
      '<g fill="#7a5a1c"><circle cx="10" cy="12" r=".7"/><circle cx="14.4" cy="8.6" r=".7"/></g>',
  ),
  // 香肠：一根红肠，斜切花刀
  xiangchang: svg(
    STICK +
      '<rect x="3.4" y="9" width="17.2" height="6" rx="3" transform="rotate(-45 12 12)" fill="#c0402a" stroke="#3a0e06" stroke-width=".9"/>' +
      '<path d="M7.6 14.2l2.6.6M9.8 12l2.6.6M12 9.8l2.6.6M14.2 7.6l2.6.6" stroke="#f2c0a0" stroke-width="1" stroke-linecap="round"/>' +
      '<path d="M6.8 13.6c2.4-2.6 5-5.2 7.6-7.4" stroke="#e8785a" stroke-width=".8" fill="none" stroke-linecap="round"/>',
  ),
  // 馒头片：三片方块，烤得金边
  mantou: svg(
    STICK +
      '<g stroke="#5a3a10" stroke-width=".9" stroke-linejoin="round">' +
      '<rect x="3.6" y="13.2" width="6.4" height="6.4" rx="1.2" transform="rotate(-45 6.8 16.4)" fill="#f2e6c8"/>' +
      '<rect x="8.8" y="8" width="6.4" height="6.4" rx="1.2" transform="rotate(-45 12 11.2)" fill="#eedcb0"/>' +
      '<rect x="14" y="2.8" width="6.4" height="6.4" rx="1.2" transform="rotate(-45 17.2 6)" fill="#f2e6c8"/>' +
      '</g>' +
      '<path d="M6.8 13.4l3 3M12 8.2l3 3M17.2 3l3 3" stroke="#d99a3c" stroke-width="1.3" stroke-linecap="round"/>',
  ),
  // 鱿鱼：一条鱿鱼身子 + 几根须，刷着酱
  youyu: svg(
    STICK +
      '<path d="M8 15.6 15.8 4c1.4-1.6 4-1.2 4.6.6.4 1-.2 2-1 2.6L9.4 17.4z" fill="#f2dcc4" stroke="#4a2410" stroke-width=".9" stroke-linejoin="round"/>' +
      '<path d="M10.2 13.2 16.6 6M12 14.6 18.4 7.4" stroke="#d2702e" stroke-width="1.1" stroke-linecap="round"/>' +
      '<path d="M8.6 16.2c-1.6.2-3 1.4-3.8 3M9 17c-1 1.2-1.4 2.6-1.2 4M7.8 15.8c-1.6-.6-3.4-.2-4.6 1" stroke="#e8b48a" stroke-width="1.2" fill="none" stroke-linecap="round"/>' +
      '<path d="M8.6 16.2c-1.6.2-3 1.4-3.8 3M9 17c-1 1.2-1.4 2.6-1.2 4M7.8 15.8c-1.6-.6-3.4-.2-4.6 1" stroke="#4a2410" stroke-width=".4" fill="none"/>',
  ),
}

/** 物品栏：E 油刷、R 孜然、T 辣椒面（手、夹子、垃圾桶在 `../luosifen/kit/tool-icons.ts`）。 */
export const TOOL_ICONS = {
  // 油刷：白毛刷头蘸着金黄的油
  oil: svg(
    '<path d="M14 10 21.4 2.6" stroke="#7a4a20" stroke-width="2.2" stroke-linecap="round"/>' +
      '<path d="M8.6 9.6l3.8-1.2 3.2 3.2-1.2 3.8z" fill="#6b6b6b" stroke="#1e1e1e" stroke-width=".8"/>' +
      '<path d="M8.6 9.6 3.4 15.2c-.6.6-.6 1.6 0 2.2l3.2 3.2c.6.6 1.6.6 2.2 0l5.6-5.2z" fill="#ecd6a0" stroke="#4a3410" stroke-width=".9"/>' +
      '<path d="M4.6 16.4l3 3M6 14.8l3.2 3.2M7.4 13.4l3.2 3.2" stroke="#c9a868" stroke-width=".7"/>' +
      '<path d="M3.4 17.6c-.6.6-1 1.6-.6 2.6.4 1 1.8 1.4 2.6.6z" fill="#f2b42a" stroke="#6a4808" stroke-width=".6"/>' +
      '<path d="M3 22.2c0 .8-.4 1.2-.8 1.2s-.8-.4-.8-1.2.8-1.6.8-1.6.8.8.8 1.6z" fill="#f2b42a"/>',
  ),
  // 孜然：铁皮筒 + 带孔盖，撒出褐色籽
  cumin: svg(
    '<path d="M9.6 8.4h9.2v12.4c0 .9-.7 1.6-1.6 1.6h-6c-.9 0-1.6-.7-1.6-1.6z" fill="#cfd5da" stroke="#1e2428" stroke-width="1"/>' +
      '<path d="M9.6 12.6h9.2v5.4H9.6z" fill="#c8b48a"/>' +
      '<path d="M9 5.6h10.4v3H9z" fill="#7a5a2a" stroke="#1e2428" stroke-width="1" stroke-linejoin="round"/>' +
      '<g fill="#1e2428"><circle cx="11.6" cy="7.1" r=".5"/><circle cx="14.2" cy="7.1" r=".5"/><circle cx="16.8" cy="7.1" r=".5"/></g>' +
      '<g fill="#8a6a34" stroke="#3a2a10" stroke-width=".4"><ellipse cx="5.4" cy="5" rx="1" ry=".55" transform="rotate(30 5.4 5)"/><ellipse cx="3.6" cy="8.6" rx="1" ry=".55" transform="rotate(-20 3.6 8.6)"/><ellipse cx="6.4" cy="10.4" rx="1" ry=".55" transform="rotate(50 6.4 10.4)"/><ellipse cx="4" cy="12.8" rx="1" ry=".55"/></g>',
  ),
  // 辣椒面：红盖铁皮筒，撒出红粉，旁边一只干辣椒
  chili: svg(
    '<path d="M9.6 8.4h9.2v12.4c0 .9-.7 1.6-1.6 1.6h-6c-.9 0-1.6-.7-1.6-1.6z" fill="#cfd5da" stroke="#1e2428" stroke-width="1"/>' +
      '<path d="M9.6 12.6h9.2v5.4H9.6z" fill="#d25a3a"/>' +
      '<path d="M9 5.6h10.4v3H9z" fill="#b8261a" stroke="#1e2428" stroke-width="1" stroke-linejoin="round"/>' +
      '<g fill="#1e2428"><circle cx="11.6" cy="7.1" r=".5"/><circle cx="14.2" cy="7.1" r=".5"/><circle cx="16.8" cy="7.1" r=".5"/></g>' +
      '<g fill="#d8301c"><circle cx="5.4" cy="4.6" r=".7"/><circle cx="3.6" cy="7.4" r=".6"/><circle cx="6.2" cy="8.6" r=".7"/><circle cx="4.4" cy="10.6" r=".6"/></g>' +
      '<path d="M2.4 20.4c1.6-.4 3.8-1.8 5-4.6" stroke="#b01c12" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="M7.4 15.8l.8-1.2" stroke="#3f7a2c" stroke-width="1.4" stroke-linecap="round"/>',
  ),
} as const

/** 拇指键（空格）：扇火（按住）、翻面、装盘、扔掉、出餐。 */
export const ACT_ICONS = {
  // 蒲扇 + 三道风
  fan: svg(
    '<path d="M7.6 16.4 2.4 21.6" stroke="#7a4a20" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M8 16c-2-3.6-1-8.4 2.6-11 3.6-2.6 8.4-2.4 10.4.4 1.6 2.4.4 6-2.6 8.6-3 2.6-7.4 3.8-10.4 2z" fill="#e2c88a" stroke="#5a3a10" stroke-width="1"/>' +
      '<path d="M8 16 11 5.4M8 16l6-10.4M8 16 17.4 8M8 16l11.4-4.2" stroke="#b8995a" stroke-width=".7"/>' +
      '<path d="M15.8 19.2c1.6.4 3.2 0 4.4-1M13 22c2.4.6 5 .2 7-1.4M18.8 16.2c1.2.2 2.2-.2 3-.8" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/>',
  ),
  // 翻面：一串 + 绕着转的箭头
  flip: svg(
    '<path d="M4 12h16" stroke="#e0c08a" stroke-width="1.4" stroke-linecap="round"/>' +
      '<g stroke="#2a0e06" stroke-width=".8"><rect x="6.6" y="9.4" width="4" height="5.2" rx=".8" fill="#9a3c1c"/><rect x="11.4" y="9.4" width="4" height="5.2" rx=".8" fill="#c27a2e"/></g>' +
      '<path d="M4.6 7.4C6.4 4.2 10 2.8 13.4 3.6c2 .4 3.6 1.6 4.6 3" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
      '<path d="M18.6 3.6 18 6.8 14.8 6" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M19.4 16.6c-1.8 3.2-5.4 4.6-8.8 3.8-2-.4-3.6-1.6-4.6-3" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
      '<path d="M5.4 20.4 6 17.2l3.2.8" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
  // 装盘：一串落进椭圆铁盘
  plate: svg(
    '<path d="M12 1.8v5.4M9.6 4.8 12 7.2l2.4-2.4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<ellipse cx="12" cy="17.4" rx="10" ry="4" fill="#c9cfd4" stroke="#1e2428" stroke-width="1"/>' +
      '<ellipse cx="12" cy="17" rx="7.6" ry="2.6" fill="#dfe4e8"/>' +
      '<path d="M4.6 15.4 19.4 12.4" stroke="#e0c08a" stroke-width="1.2" stroke-linecap="round"/>' +
      '<g stroke="#2a0e06" stroke-width=".7"><rect x="8" y="12.6" width="3.2" height="3" rx=".6" transform="rotate(-11 9.6 14.1)" fill="#7a3418"/><rect x="11.6" y="11.9" width="3.2" height="3" rx=".6" transform="rotate(-11 13.2 13.4)" fill="#8a3c1c"/></g>',
  ),
  // 扔掉：一串焦黑的往外飞
  toss: svg(
    '<path d="M3 19 13.4 8.6" stroke="#5a3a18" stroke-width="1.6" stroke-linecap="round"/>' +
      '<g stroke="#000" stroke-width=".7"><rect x="5" y="13.4" width="3.6" height="3.6" rx=".7" transform="rotate(-45 6.8 15.2)" fill="#2a1610"/><rect x="8.4" y="10" width="3.6" height="3.6" rx=".7" transform="rotate(-45 10.2 11.8)" fill="#3a1a10"/></g>' +
      '<path d="M7 9.6c-.6-1.2.4-2-.2-3.2M10.4 6.6c-.6-1.2.4-2-.2-3.2" stroke="#8a8a8a" stroke-width="1.1" fill="none" stroke-linecap="round"/>' +
      '<path d="M15 14.4 21 20.4M21 15.6v4.8h-4.8" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
  // 出餐：一盘烤串冒着香气
  serve: svg(
    '<path d="M8 7.4c-1-1.4.8-2.4-.2-4M12 7c-1-1.6 1-2.6-.2-4.4M16 7.4c-1-1.4.8-2.4-.2-4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/>' +
      '<ellipse cx="12" cy="16.8" rx="10" ry="4.2" fill="#c9cfd4" stroke="#1e2428" stroke-width="1"/>' +
      '<path d="M4.4 15.8 18.6 11M5.4 17.8l14.2-4.6" stroke="#e0c08a" stroke-width="1.1" stroke-linecap="round"/>' +
      '<g stroke="#2a0e06" stroke-width=".6"><rect x="8.4" y="12.4" width="3" height="2.6" rx=".5" transform="rotate(-18 9.9 13.7)" fill="#7a3418"/><rect x="12.4" y="11.2" width="3" height="2.6" rx=".5" transform="rotate(-18 13.9 12.5)" fill="#8a3c1c"/><rect x="9.6" y="14.4" width="3" height="2.6" rx=".5" transform="rotate(-18 11.1 15.7)" fill="#f0c23a"/><rect x="13.6" y="13.2" width="3" height="2.6" rx=".5" transform="rotate(-18 15.1 14.5)" fill="#c0402a"/></g>',
  ),
} as const
