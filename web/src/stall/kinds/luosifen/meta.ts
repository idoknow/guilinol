import type {StallKindMeta} from '../../contract'

/** 螺蛳粉摊：选择界面用的元数据（同步加载，要小）。 */
const meta: StallKindMeta = {
  id: 'luosifen',
  name: '螺蛳粉摊',
  blurb: '酸笋飘香，夜宵一碗',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12h17a8.5 7 0 0 1-17 0Z"/><path d="M9 20h6"/><path d="M8 9.5c0-1.6 1.6-1.6 1.6-3.2S8 4.7 8 3.1M12 9.5c0-1.6 1.6-1.6 1.6-3.2S12 4.7 12 3.1M16 9.5c0-1.6 1.6-1.6 1.6-3.2S16 4.7 16 3.1"/></svg>',
  accent: '#c42d24',
  order: 20,
  stock: {cost: 120, portions: 30},
  settleRef: 'stall_luosifen',
}
export default meta
