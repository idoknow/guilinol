import type {StallKindMeta} from '../../contract'

/** 烧烤摊：选择界面用的元数据（同步加载，要小）。 */
const meta: StallKindMeta = {
  id: 'bbq',
  name: '烧烤摊',
  blurb: '炭火现烤，夜宵最旺',
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3.5 13 15.5M9.5 3 16.5 14M14 2.5 20 12.5"/><path d="M6.2 5.3l1.6-1M8.4 8.6l1.6-1M11.4 5l1.6-1M13.4 8.2l1.6-1M15.8 4.4l1.6-1M17.6 7.6l1.6-1"/><path d="M3 18.5h18M5.5 18.5 4.5 21.5M18.5 18.5l1 3"/></svg>',
  accent: '#e0892a',
  order: 30,
  stock: {cost: 150, portions: 40},
  settleRef: 'stall_bbq',
}
export default meta
