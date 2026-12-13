import type {StallKindMeta} from '../../contract'

/** 酸嘢摊：选择界面用的元数据（同步加载，要小）。 */
const meta: StallKindMeta = {
  id: 'suanye',
  name: '酸嘢摊',
  blurb: '鲜果现切，称斤卖',
  // 鱼缸玻璃坛：实心盖、描线坛身、一道泡水线，坛里一块菠萝角和一颗青梅
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="6.2" y="3.6" width="11.6" height="2.6" rx="1.3" fill="currentColor" stroke="none"/><path d="M7.4 7.6h9.2v1.3c1.9 1 2.9 2.8 2.9 4.9v4.8a2.4 2.4 0 0 1-2.4 2.4H6.9a2.4 2.4 0 0 1-2.4-2.4v-4.8c0-2.1 1-3.9 2.9-4.9Z"/><path d="M5.8 12.4h12.4" stroke-width="1"/><path d="M7.6 18.6h4l-2.2-4.4Z" fill="currentColor" stroke="none"/><circle cx="14.6" cy="17.2" r="1.9" fill="currentColor" stroke="none"/></svg>',
  accent: '#9ad41c',
  order: 10,
  stock: {cost: 30, portions: 20},
  settleRef: 'stall_suanye',
}
export default meta
