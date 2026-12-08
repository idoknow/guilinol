/**
 * 管理后台「经济与流水」页（IDOK-934 / IDOK-1130）：
 * - 查玩家：按 UID / 账号 id / 昵称查服务端钱包、完整流水、被拒绝的提交；冲正、调整余额。
 * - 全服经济：此刻的存量与分布、区间内钱的创造与销毁（按来源拆分）、实时流水、最近被拒绝的提交，每 10 秒自动刷新。
 * 接口：GET admin/economy/ledger?q=&before=、GET admin/economy/overview?from&to&bucket&tz、GET admin/economy/feed?after=&limit=、
 * POST admin/economy/reverse {txId,note}、POST admin/economy/adjust {userId,delta,note}。口径见 docs/economy.md「全服统计」。
 * 后台的 h/card/api/图表等工具函数由 admin.ts 注入，避免继续加长 admin.ts。
 */
type Child = Node | string | number | null | undefined | false | Child[]
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>
type Fmt = (value: number | null) => string
type Series = {name: string; points: {t: Date; v: number}[]}

export interface EconomyPageDeps {
  main: HTMLElement
  h: <K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]) => HTMLElementTagNameMap[K]
  card: (title: Child, body: Child | Child[], opts?: {actions?: Child | Child[]; className?: string; sub?: string}) => HTMLElement
  api: <T = any>(path: string, data?: unknown, method?: string) => Promise<T>
  toast: (text: string, kind?: 'ok' | 'error') => void
  emptyState: (text: string, hint?: string) => HTMLElement
  errorState: (error: unknown, retry?: () => void) => HTMLElement
  skeleton: (rows?: number) => HTMLElement
  segmented: (value: string, options: [string, string][], onpick: (value: string) => void, aria: string) => HTMLElement
  lineChart: (series: Series[], format: Fmt, opts?: {height?: number; bucket: string; compact?: boolean}) => HTMLElement
  bars: (rows: {label: string; value: number; note?: string}[], format: Fmt) => HTMLElement
  /** 顶栏选中的时间窗口（每次调用按当前时间重算）。 */
  range: () => {key: string; label: string; from: string; to: string; bucket: string}
  /** 页面级定时刷新：换页时由 admin.ts 清掉；页面不可见时不跑。 */
  every: (run: () => void, ms: number) => void
  /** 当前地址参数里的 `q`。 */
  query: string | null
  /** 把查询词写回地址栏（便于分享、返回）。 */
  setQuery: (q: string) => void
  userLink: (id: string, text: string) => Child
}

type Tx = {seq: number; txId: string; key: string; kind: string; source: string; delta: number; balanceAfter: number; refId: string
  clientAt: number | null; serverAt: number; actor: string | null; reversalOf: string | null; reversed: boolean; note: string}
type Reject = {key: string; kind: string; delta: number; refId: string; code: string; clientAt: number | null; serverAt: number}
type Ledger = {user: {id: string; uid: number; nickname: string}; wallet: {balance: number; updatedAt: number} | null; txs: Tx[]; rejects: Reject[]}

const KIND: Record<string, string> = {
  purchase: '购买', service: '服务', fine: '罚款', refund: '退款', reward: '奖励',
  // guest_merge：IDOK-1117 已删除游客合并，只用于显示历史流水。
  opening: '期初', guest_merge: '游客合并', adjust: '后台调整', reversal: '冲正',
}
const SOURCE: Record<string, string> = {
  mission_delivery: '米粉外卖', mission_first_clear: '任务首通', mission_taxi: '出租', mission_race: '夜赛', mission_errand: '跑腿',
  spot_bounty: '观景点赏金', achievement: '成就', fishing: '钓鱼', cards: '打牌', shared_ebike_compensation: '共享电单车赔偿',
  helicopter_tour: '直升机', bus: '公交', drone_repair: '无人机维修', drink: '奶茶', taxi: '打车', outfit_item: '服装', outfit_preset: '套装', ebike_model: '电动车',
  ebike_upgrade: '电动车改装', ebike_visual: '电动车外观', ebike_service: '电动车维修', cigarette_pack: '香烟', title: '称号',
  opening: '期初', guest_merge: '游客合并', adjust: '后台', reversal: '冲正',
}
const REJECT: Record<string, string> = {
  UNKNOWN_SOURCE: '未登记的来源', KIND_MISMATCH: '种类与金额方向不符', OVER_TX_CAP: '超过单笔上限', OVER_DAY_CAP: '超过每天上限',
  TOO_SOON: '间隔太短', ALREADY_CLAIMED: '已经领过', TOO_FAST: '用时不可能这么短', BAD_TIME: '时间不合理或缺证据',
  NO_PURCHASE: '没有对应的扣款', INSUFFICIENT_FUNDS: '余额不足', PRICE_MISMATCH: '低于目录价', UNKNOWN_ITEM: '目录里没有这个商品',
  WORLD_HOUR: '时辰与服务端不符', WORLD_WEATHER: '天气与服务端不符', WORLD_SESSION: '见证不在联机会话内', WORLD_TIME: '见证时刻不合理',
}
const yuan = (v: number) => `¥${v.toLocaleString('zh-CN')}`
const when = (ms: number | null) => ms == null ? '—' : new Date(ms).toLocaleString('zh-CN', {hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'})

export function economyPage(d: EconomyPageDeps): void {
  const {h, card, api, toast} = d
  const input = h('input', {type: 'search', class: 'adm-input', placeholder: '玩家 UID、账号 id 或昵称', 'aria-label': '玩家 UID、账号 id 或昵称', value: d.query ?? '', maxlength: 64})
  const form = h('form', {class: 'adm-search', role: 'search'}, input, h('button', {class: 'adm-btn', type: 'submit'}, '查看'))
  const slot = h('div', {class: 'adm-stack'})
  form.addEventListener('submit', event => {
    event.preventDefault()
    const q = input.value.trim()
    if (!q) return
    d.setQuery(q)
    void load(q)
  })
  const search = card('查找玩家', [form, h('p', {class: 'adm-sub'}, '服务端钱包是余额的唯一来源；每一笔入账、扣款、冲正都在这里。')])
  d.main.append(search, slot)
  if (d.query) void load(d.query)
  else slot.append(d.emptyState('输入玩家 UID 或昵称查看个人流水', '也可以点下面实时流水、排行里的玩家，或从「用户与权限」的用户详情跳过来'))
  globalEconomy(d, (id: string) => {
    input.value = id
    d.setQuery(id)
    void load(id)
    search.scrollIntoView({behavior: 'smooth', block: 'start'})
  })

  let rows: Tx[] = []
  async function load(q: string, before?: number) {
    if (!before) slot.replaceChildren(d.skeleton(4))
    let data: Ledger
    try {
      data = await api<Ledger>(`admin/economy/ledger?q=${encodeURIComponent(q)}${before ? `&before=${before}` : ''}`)
    } catch (error) {
      slot.replaceChildren(d.errorState(error, () => void load(q)))
      return
    }
    rows = before ? [...rows, ...data.txs] : data.txs
    paint(q, data)
  }

  function paint(q: string, data: Ledger) {
    const {user, wallet} = data
    const summary = card(
      [d.userLink(user.id, user.nickname || '（未设置昵称）'), h('span', {class: 'adm-sub'}, ` · UID ${user.uid}`)],
      [
        h('div', {class: 'adm-now-big'}, h('b', null, wallet ? yuan(wallet.balance) : '—'), h('span', null, wallet ? '当前余额' : '还没有钱包（第一次结算时按云存档建立）')),
        wallet && h('p', {class: 'adm-sub'}, `更新于 ${when(wallet.updatedAt)}`),
        adjustForm(q, user.id),
      ],
      {className: 'adm-eco-summary'},
    )
    const table = rows.length
      ? h('div', {class: 'adm-table-wrap'}, h('table', {class: 'adm-table adm-eco-table'},
        h('thead', null, h('tr', null, ...['时间', '种类', '来源 / 引用', '金额', '余额', '备注', ''].map(t => h('th', null, t)))),
        h('tbody', null, ...rows.map(tx => h('tr', {class: tx.reversed ? 'is-reversed' : ''},
          h('td', {class: 'adm-eco-time'}, when(tx.serverAt)),
          h('td', null, KIND[tx.kind] ?? tx.kind),
          h('td', null, h('span', null, SOURCE[tx.source] ?? tx.source), h('code', {class: 'adm-eco-ref'}, tx.refId)),
          h('td', {class: `adm-eco-amt ${tx.delta > 0 ? 'is-in' : tx.delta < 0 ? 'is-out' : ''}`}, (tx.delta > 0 ? '+' : '') + tx.delta.toLocaleString('zh-CN')),
          h('td', {class: 'adm-eco-amt'}, tx.balanceAfter.toLocaleString('zh-CN')),
          h('td', {class: 'adm-eco-note'}, [tx.note, tx.actor && `操作人 ${tx.actor}`, tx.reversed && '已冲正'].filter(Boolean).join(' · ') || '—'),
          h('td', null, tx.kind !== 'reversal' && !tx.reversed && tx.delta !== 0
            ? h('button', {class: 'adm-btn adm-btn--ghost adm-btn--sm', type: 'button', onclick: (() => void reverse(q, tx)) as EventListener}, '冲正')
            : null),
        )))))
      : d.emptyState('还没有流水')
    const more = data.txs.length >= 200
      ? h('button', {class: 'adm-btn adm-btn--ghost', type: 'button', onclick: (() => void load(q, rows.at(-1)!.seq)) as EventListener}, '加载更早的流水')
      : null
    const rejects = data.rejects.length
      ? h('div', {class: 'adm-table-wrap'}, h('table', {class: 'adm-table adm-eco-table'},
        h('thead', null, h('tr', null, ...['时间', '种类', '引用', '提交金额', '原因'].map(t => h('th', null, t)))),
        h('tbody', null, ...data.rejects.map(r => h('tr', null,
          h('td', {class: 'adm-eco-time'}, when(r.serverAt)),
          h('td', null, KIND[r.kind] ?? r.kind),
          h('td', null, h('code', {class: 'adm-eco-ref'}, r.refId)),
          h('td', {class: 'adm-eco-amt'}, r.delta.toLocaleString('zh-CN')),
          h('td', null, REJECT[r.code] ?? r.code))))))
      : d.emptyState('没有被拒绝的提交')
    slot.replaceChildren(
      summary,
      card('流水', [table, more], {sub: `新到旧，共显示 ${rows.length} 笔`}),
      card('被拒绝的提交', rejects, {sub: '客户端提交但服务端没有入账的交易（最近 100 笔），可用来发现伪造请求'}),
    )
  }

  function adjustForm(q: string, userId: string) {
    const amount = h('input', {type: 'number', class: 'adm-input adm-eco-delta', step: 1, placeholder: '金额，扣款填负数', 'aria-label': '调整金额'})
    const note = h('input', {type: 'text', class: 'adm-input', maxlength: 200, placeholder: '原因（必填，写进流水）', 'aria-label': '调整原因'})
    const form = h('form', {class: 'adm-search adm-eco-adjust'}, amount, note, h('button', {class: 'adm-btn', type: 'submit'}, '调整余额'))
    form.addEventListener('submit', async event => {
      event.preventDefault()
      const delta = Number(amount.value)
      if (!Number.isSafeInteger(delta) || delta === 0) return toast('金额要是非 0 的整数', 'error')
      if (!note.value.trim()) return toast('请写调整原因', 'error')
      if (!confirm(`给这个玩家${delta > 0 ? '加' : '扣'} ${yuan(Math.abs(delta))}？`)) return
      try {
        const res = await api<{balance: number}>('admin/economy/adjust', {userId, delta, note: note.value.trim()})
        toast(`已调整，余额 ${yuan(res.balance)}`)
        void load(q)
      } catch (error) { toast(error instanceof Error ? error.message : '调整失败', 'error') }
    })
    return form
  }

  async function reverse(q: string, tx: Tx) {
    const note = prompt(`冲正这笔 ${KIND[tx.kind] ?? tx.kind} ${tx.delta > 0 ? '+' : ''}${tx.delta}？请写原因：`)
    if (note === null) return
    if (!note.trim()) return toast('请写冲正原因', 'error')
    try {
      const res = await api<{balance: number; delta: number}>('admin/economy/reverse', {txId: tx.txId, note: note.trim()})
      toast(`已冲正 ${res.delta > 0 ? '+' : ''}${res.delta}，余额 ${yuan(res.balance)}`)
      void load(q)
    } catch (error) { toast(error instanceof Error ? error.message : '冲正失败', 'error') }
  }
}

/* ───────────── 全服经济（IDOK-1130） ───────────── */
type FeedTx = {seq: number; txId: string; kind: string; source: string; delta: number; balanceAfter: number; refId: string; at: number
  actor: string | null; reversalOf: string | null; note: string; user: {id: string; uid: number; nickname: string}}
type Flow = {cat: string; kinds: string[]; n: number; users: number; amount: number; admin: boolean}
type Overview = {
  at: number
  stock: {wallets: number; holders: number; total: number; max: number; median: number; p90: number; p99: number; top1pct: {players: number; amount: number}}
  top: {id: string; uid: number; nickname: string; balance: number; updatedAt: number}[]
  distribution: {lo: number; hi: number | null; players: number; amount: number}[]
  flow: {created: number; adminCreated: number; destroyed: number; adminDestroyed: number; opening: number; txs: number; users: number; earners: number; spenders: number}
  series: {t: number; created: number; destroyed: number; opening: number; n: number; users: number}[]
  sources: {created: Flow[]; destroyed: Flow[]}
  rejects: {code: string; n: number; users: number; amount: number}[]
  recentRejects: {kind: string; delta: number; refId: string; code: string; at: number; user: {id: string; uid: number; nickname: string}}[]
}

const ADMIN_NAME: Record<string, string> = {adjust: '后台调整', admin_grant: '后台发放', reversal: '冲正'}
const BUCKET_MS: Record<string, number> = {'5m': 300e3, '1h': 3600e3, '1d': 86400e3}
const FEED_FILTERS: [string, string][] = [['all', '全部'], ['in', '创造'], ['out', '销毁'], ['admin', '后台']]
const FEED_KEEP = 300, FEED_SHOW = 80, TICK_MS = 5000, OVERVIEW_EVERY = 6

const int = (v: number) => Math.round(v).toLocaleString('zh-CN')
/** 金额：100 万以上用「万」，坐标轴和紧凑处用。 */
const money = (v: number) => {
  const a = Math.round(Math.abs(v)), sign = v < 0 ? '−' : ''
  if (a >= 9.995e7) return `${sign}¥${(a / 1e8).toFixed(a >= 9.95e8 ? 1 : 2).replace(/\.?0+$/, '')}亿`
  if (a >= 1e6) return `${sign}¥${(a / 1e4).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '')}万`
  return `${sign}¥${a.toLocaleString('zh-CN')}`
}
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + `¥${Math.abs(v).toLocaleString('zh-CN')}`
const pct = (n: number, d: number) => !(d > 0) ? '—' : n > 0 && n / d < .001 ? '<0.1%' : `${(n / d * 100).toFixed(n / d < .1 ? 1 : 0)}%`
const hms = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', {hour12: false})
const catName = (f: {cat: string; admin?: boolean}) => ADMIN_NAME[f.cat] ?? SOURCE[f.cat] ?? f.cat
const playerName = (u: {nickname: string; uid: number}) => u.nickname || `UID ${u.uid}`
const short = (v: number) => v >= 1e4 ? `${v / 1e4}万` : String(v)
const bucketLabel = (lo: number, hi: number | null) => hi === null ? `¥${short(lo)} 以上` : hi - lo === 1 ? `¥${short(lo)}` : lo >= 1e4 ? `¥${lo / 1e4}–${hi / 1e4}万` : `¥${lo}–${hi >= 1e4 ? short(hi) : hi - 1}`

function globalEconomy(d: EconomyPageDeps, pick: (id: string) => void) {
  const {h, card} = d
  const svgNs = 'http://www.w3.org/2000/svg'
  const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string) => {
    const node = document.createElementNS(svgNs, tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
    if (text != null) node.textContent = text
    return node
  }
  const who = (u: {id: string; uid: number; nickname: string}) =>
    h('button', {type: 'button', class: 'adm-eco-who', title: `查看 UID ${u.uid} 的流水`, onclick: (() => pick(String(u.uid))) as EventListener},
      playerName(u), h('small', null, ` ${u.uid}`))
  const tile = (label: string, value: string, hint?: Child, tone?: 'good' | 'bad' | null) =>
    h('div', {class: `adm-kpi adm-kpi--static ${tone ? `adm-eco-${tone}` : ''}`},
      h('span', {class: 'adm-kpi-label'}, label), h('b', null, value), hint ? h('span', {class: 'adm-delta'}, hint) : null)

  const stamp = h('span', {class: 'adm-eco-stamp'}, '加载中…')
  const head = h('div', {class: 'adm-eco-live'}, h('i', {class: 'adm-live-dot'}), stamp)
  const kpiSlot = h('div', {class: 'adm-stack'}, d.skeleton(3))
  const flowSlot = h('div', null, d.skeleton(5))
  const activitySlot = h('div', null, d.skeleton(4))
  const createdSlot = h('div', null, d.skeleton(4)), destroyedSlot = h('div', null, d.skeleton(4))
  const distSlot = h('div', null, d.skeleton(4)), topSlot = h('div', null, d.skeleton(4))
  const rejectSlot = h('div', null, d.skeleton(3))
  const feedBody = h('div', null, d.skeleton(6))
  let feedFilter = 'all', paused = false
  const feedSeg = h('div')
  const pauseBtn = h('button', {type: 'button', class: 'adm-btn adm-btn--ghost adm-btn--sm'}, '暂停')
  pauseBtn.addEventListener('click', () => {
    paused = !paused
    pauseBtn.textContent = paused ? '继续' : '暂停'
    if (!paused) void pollFeed()
  })
  const paintSeg = () => feedSeg.replaceChildren(d.segmented(feedFilter, FEED_FILTERS, value => { feedFilter = value; paintSeg(); paintFeed() }, '流水筛选'))
  paintSeg()

  const r0 = d.range()
  d.main.append(
    card('全服经济', [head, kpiSlot], {sub: `存量是此刻所有玩家钱包；流动统计顶栏选的 ${r0.label}。期初导入（上线服务端钱包时按云存档建账）不算创造`}),
    card('钱的创造与销毁', flowSlot, {sub: '向上 = 创造（玩家赚到的钱，含后台发放），向下 = 销毁（花掉、罚款、后台扣减），黑线 = 净变化。悬停看明细'}),
    h('div', {class: 'adm-grid-2'},
      card('钱从哪来', createdSlot, {sub: '按来源合计创造金额；后面是笔数 · 人数'}),
      card('钱到哪去', destroyedSlot, {sub: '按去向合计销毁金额；后面是笔数 · 人数'})),
    card('交易活跃度', activitySlot, {sub: '每个时间段的交易笔数和有交易的玩家数（不含期初）'}),
    card('实时流水', feedBody, {actions: [feedSeg, pauseBtn], sub: `全服最新的入账和扣款，每 ${TICK_MS / 1000} 秒刷新，新到的一笔会高亮；点玩家看他的完整流水`}),
    h('div', {class: 'adm-grid-2'},
      card('余额分布', distSlot, {sub: '按此刻余额分档的玩家数；后面是这一档合计持有'}),
      card('最富的玩家', topSlot, {sub: '此刻余额前 10；异常高的余额优先核查'})),
    card('被拒绝的提交', rejectSlot, {sub: '客户端提交但服务端没有入账的交易：区间内按原因汇总 + 全服最近 20 笔'}),
  )

  /* 存量与流动 */
  let lastOverview: Overview | null = null
  async function loadOverview() {
    const r = d.range()
    const bucket = BUCKET_MS[r.bucket] ?? 3600e3
    const q = new URLSearchParams({from: r.from, to: r.to, bucket: String(bucket), tz: String(-new Date().getTimezoneOffset())})
    try {
      const data = await d.api<Overview>('admin/economy/overview?' + q)
      lastOverview = data
      paintOverview(data, r, bucket)
    } catch (error) {
      if (!lastOverview) kpiSlot.replaceChildren(d.errorState(error, () => void loadOverview()))
    }
  }

  function paintOverview(o: Overview, r: ReturnType<EconomyPageDeps['range']>, bucket: number) {
    const {stock: st, flow: f} = o
    const net = f.created - f.destroyed
    kpiSlot.replaceChildren(
      h('section', {class: 'adm-kpi-group'}, h('h2', null, '此刻存量'),
        h('div', {class: 'adm-kpis adm-kpis--server'},
          tile('流通总额', money(st.total), `${int(st.wallets)} 个钱包 · ${int(st.holders)} 个有钱`),
          tile('中位余额', money(st.median), `一半玩家不超过这个数`),
          tile('P90 余额', money(st.p90), `P99 ${money(st.p99)}`),
          tile('最富 1% 持有', pct(st.top1pct.amount, st.total), `${int(st.top1pct.players)} 人共 ${money(st.top1pct.amount)}`, st.total && st.top1pct.amount / st.total > .5 ? 'bad' : null),
          tile('去掉最富 1% 后', money(st.total - st.top1pct.amount), `人均 ${money(st.wallets > st.top1pct.players ? (st.total - st.top1pct.amount) / (st.wallets - st.top1pct.players) : 0)}`),
          tile('最高余额', money(st.max), o.top[0] ? `${yuan(st.max)} · ${playerName(o.top[0])}` : undefined))),
      h('section', {class: 'adm-kpi-group'}, h('h2', null, `近 ${r.label}流动`),
        h('div', {class: 'adm-kpis adm-kpis--server'},
          tile('创造', signed(f.created), f.adminCreated ? `其中后台 ${money(f.adminCreated)}` : `${int(f.earners)} 人赚到钱`, 'good'),
          tile('销毁', signed(-f.destroyed), f.adminDestroyed ? `其中后台 ${money(f.adminDestroyed)}` : `${int(f.spenders)} 人花了钱`, 'bad'),
          tile('净变化', signed(net), net > 0 ? '钱在变多（通胀）' : net < 0 ? '钱在变少（通缩）' : '持平', net > 0 ? 'good' : net < 0 ? 'bad' : null),
          tile('回收率', pct(f.destroyed, f.created), '销毁 ÷ 创造；低于 100% 说明钱在累积'),
          tile('交易笔数', int(f.txs), f.users ? `人均 ${(f.txs / f.users).toFixed(1)} 笔` : undefined),
          tile('活跃玩家', int(f.users), `赚钱 ${int(f.earners)} · 花钱 ${int(f.spenders)}`),
          tile('被拒提交', int(o.rejects.reduce((a, x) => a + x.n, 0)), `${int(o.rejects.reduce((a, x) => a + x.users, 0))} 人次`, o.rejects.length ? 'bad' : null),
          f.opening ? tile('期初导入', money(f.opening), '上线服务端钱包时按云存档建账，不算创造') : null)),
    )
    const step = bucket, off = -new Date().getTimezoneOffset() * 60000
    const align = (t: number) => step >= 86400e3 ? Math.floor((t + off) / step) * step - off : Math.floor(t / step) * step
    const have = new Map(o.series.map(x => [x.t, x]))
    const filled: Overview['series'] = []
    for (let t = align(Date.parse(r.from)); t < Date.parse(r.to); t += step)
      filled.push(have.get(t) ?? {t, created: 0, destroyed: 0, opening: 0, n: 0, users: 0})
    // 服务端钱包 2026-12-06 才上线：窗口开头整段没有流水时从第一笔前一段开始画，免得柱子挤在最右边
    const first = filled.findIndex(x => x.created || x.destroyed || x.n)
    const shown = first > 1 ? filled.slice(first - 1) : filled
    const any = first >= 0
    flowSlot.replaceChildren(...[any ? flowChart(shown, step) : d.emptyState('这段时间没有钱的流动', '换一个更长的时间范围看看'),
      any && shown.length < filled.length ? h('p', {class: 'adm-sub'}, `${when(shown[0].t)} 之前没有流水，图从这里开始`) : null].filter((x): x is HTMLElement => !!x))
    activitySlot.replaceChildren(o.series.length
      ? d.lineChart([
        {name: '交易笔数', points: shown.map(x => ({t: new Date(x.t), v: x.n}))},
        {name: '有交易的玩家', points: shown.map(x => ({t: new Date(x.t), v: x.users}))},
      ], v => v == null ? '—' : int(v), {bucket: r.bucket, height: 180})
      : d.emptyState('这段时间没有交易'))
    const flowBars = (rows: Flow[], empty: string) => rows.length
      ? d.bars(rows.map(x => ({label: catName(x), value: x.amount, note: ` ${int(x.n)} 笔 · ${int(x.users)} 人`})), v => money(v ?? 0))
      : d.emptyState(empty)
    createdSlot.replaceChildren(flowBars(o.sources.created, '这段时间没有创造'))
    destroyedSlot.replaceChildren(flowBars(o.sources.destroyed, '这段时间没有销毁'))
    distSlot.replaceChildren(st.wallets
      ? d.bars(o.distribution.map(x => ({label: bucketLabel(x.lo, x.hi), value: x.players, note: ` ${pct(x.players, st.wallets)} · 共 ${money(x.amount)}`})), v => `${int(v ?? 0)} 人`)
      : d.emptyState('还没有钱包'))
    topSlot.replaceChildren(o.top.length
      ? h('div', {class: 'adm-table-wrap adm-eco-compact'}, h('table', {class: 'adm-table adm-eco-table'},
        h('thead', null, h('tr', null, ...['#', '玩家', '余额', '占全服', '更新'].map(t => h('th', null, t)))),
        h('tbody', null, ...o.top.map((u, i) => h('tr', null,
          h('td', {'data-label': '#'}, String(i + 1)),
          h('td', {'data-label': '玩家'}, who(u)),
          h('td', {class: 'adm-eco-amt', 'data-label': '余额'}, yuan(u.balance)),
          h('td', {class: 'adm-eco-amt', 'data-label': '占全服'}, pct(u.balance, st.total)),
          h('td', {class: 'adm-eco-time', 'data-label': '更新'}, when(u.updatedAt)))))))
      : d.emptyState('还没有钱包'))
    rejectSlot.replaceChildren(...[
      o.rejects.length
        ? d.bars(o.rejects.map(x => ({label: REJECT[x.code] ?? x.code, value: x.n, note: ` ${int(x.users)} 人次 · 提交 ${money(x.amount)}`})), v => `${int(v ?? 0)} 笔`)
        : d.emptyState(`近 ${r.label}没有被拒绝的提交`),
      o.recentRejects.length
        ? h('div', {class: 'adm-table-wrap adm-eco-gap adm-eco-compact'}, h('table', {class: 'adm-table adm-eco-table'},
          h('thead', null, h('tr', null, ...['时间', '玩家', '种类', '来源', '提交金额', '原因'].map(t => h('th', null, t)))),
          h('tbody', null, ...o.recentRejects.map(x => h('tr', null,
            h('td', {class: 'adm-eco-time', 'data-label': '时间'}, when(x.at)),
            h('td', {'data-label': '玩家'}, who(x.user)),
            h('td', {'data-label': '种类'}, KIND[x.kind] ?? x.kind),
            h('td', {'data-label': '来源'}, h('code', {class: 'adm-eco-ref'}, x.refId)),
            h('td', {class: 'adm-eco-amt', 'data-label': '提交金额'}, signed(x.delta)),
            h('td', {'data-label': '原因'}, REJECT[x.code] ?? x.code))))))
        : null,
    ].filter((x): x is HTMLElement => !!x))
    paintStamp()
  }

  /** 创造向上、销毁向下的镜像柱状图，黑线是每段的净变化。 */
  function flowChart(series: Overview['series'], step: number) {
    const wrap = h('div', {class: 'adm-chart adm-eco-flow'})
    const tip = h('div', {class: 'adm-tip', hidden: true})
    const legend = h('div', {class: 'adm-legend'},
      h('span', null, h('i', {style: 'background:var(--ui-jade-700)'}), '创造'),
      h('span', null, h('i', {style: 'background:var(--ui-seal)'}), '销毁'),
      h('span', null, h('i', {style: 'background:var(--ui-ink)'}), '净变化'))
    const draw = () => {
      const width = Math.max(300, wrap.clientWidth || 640), height = 260
      const pad = {l: 70, r: 12, t: 12, b: 26}
      wrap.querySelector('svg')?.remove()
      const peak = Math.max(1, ...series.map(x => Math.max(x.created, x.destroyed)))
      const mag = 10 ** Math.floor(Math.log10(peak)), top = [1, 2, 2.5, 5, 10].map(m => m * mag).find(m => m >= peak)!
      const mid = pad.t + (height - pad.t - pad.b) / 2, half = (height - pad.t - pad.b) / 2
      const y = (v: number) => mid - (v / top) * half
      const band = (width - pad.l - pad.r) / series.length
      const x = (i: number) => pad.l + i * band
      const root = svg('svg', {viewBox: `0 0 ${width} ${height}`, width, height, role: 'img', 'aria-label': '钱的创造与销毁'})
      for (const v of [top, top / 2, 0, -top / 2, -top]) {
        root.append(svg('line', {x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), class: v ? 'adm-grid' : 'adm-eco-zero'}))
        root.append(svg('text', {x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'adm-axis'}, v ? (v > 0 ? '+' : '') + money(v) : '0'))
      }
      const w = Math.max(1, band * .72), gap = (band - w) / 2
      series.forEach((p, i) => {
        if (p.created) root.append(svg('rect', {x: x(i) + gap, y: y(p.created), width: w, height: Math.max(1, mid - y(p.created)), class: 'adm-eco-bar-in', rx: Math.min(2, w / 3)}))
        if (p.destroyed) root.append(svg('rect', {x: x(i) + gap, y: mid, width: w, height: Math.max(1, y(-p.destroyed) - mid), class: 'adm-eco-bar-out', rx: Math.min(2, w / 3)}))
      })
      root.append(svg('path', {class: 'adm-eco-net', d: series.map((p, i) => `${i ? 'L' : 'M'}${(x(i) + band / 2).toFixed(1)},${y(p.created - p.destroyed).toFixed(1)}`).join('')}))
      const labels = Math.min(series.length, Math.max(2, Math.floor(width / 110)))
      for (let k = 0; k < labels; k++) {
        const i = Math.round(k * (series.length - 1) / Math.max(1, labels - 1)), dt = new Date(series[i].t)
        const text = step >= 86400e3 ? `${dt.getMonth() + 1}/${dt.getDate()}`
          : series.length * step > 86400e3 * 1.5 ? `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}时`
          : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
        root.append(svg('text', {x: x(i) + band / 2, y: height - 6, 'text-anchor': k === 0 ? 'start' : k === labels - 1 ? 'end' : 'middle', class: 'adm-axis'}, text))
      }
      const cursor = svg('rect', {y: pad.t, height: height - pad.t - pad.b, width: band, class: 'adm-eco-cursor', visibility: 'hidden'})
      root.prepend(cursor)
      const point = (event: PointerEvent) => {
        const box = root.getBoundingClientRect()
        const i = Math.max(0, Math.min(series.length - 1, Math.floor((((event.clientX - box.left) / box.width) * width - pad.l) / band)))
        const p = series[i]
        cursor.setAttribute('x', String(x(i)))
        cursor.setAttribute('visibility', 'visible')
        tip.hidden = false
        tip.replaceChildren(h('b', null, when(p.t)),
          h('span', null, h('i', {style: 'background:var(--ui-jade-700)'}), `创造 ${signed(p.created)}`),
          h('span', null, h('i', {style: 'background:var(--ui-seal)'}), `销毁 ${signed(-p.destroyed)}`),
          h('span', null, h('i', {style: 'background:var(--ui-ink)'}), `净 ${signed(p.created - p.destroyed)}`),
          h('span', null, `${int(p.n)} 笔 · ${int(p.users)} 人`),
          ...(p.opening ? [h('span', null, `期初导入 ${money(p.opening)}`)] : []))
        const left = ((x(i) + band / 2) / width) * box.width
        tip.style.left = `${Math.min(Math.max(left, 80), box.width - 80)}px`
      }
      root.addEventListener('pointermove', point)
      root.addEventListener('pointerdown', point)
      root.addEventListener('pointerleave', event => {
        if (event.pointerType === 'touch') return
        cursor.setAttribute('visibility', 'hidden')
        tip.hidden = true
      })
      wrap.prepend(root)
    }
    wrap.append(tip, legend)
    new ResizeObserver(() => draw()).observe(wrap)
    requestAnimationFrame(draw)
    return wrap
  }

  /* 实时流水 */
  let feed: FeedTx[] = [], fresh = new Set<number>(), feedAt = 0, feedError: unknown = null, feedBusy = false
  async function pollFeed() {
    if (feedBusy || paused) return
    feedBusy = true
    try {
      const after = feed[0]?.seq
      const data = await d.api<{at: number; txs: FeedTx[]}>(`admin/economy/feed?limit=${after ? 200 : 120}${after ? `&after=${after}` : ''}`)
      fresh = new Set(after ? data.txs.map(t => t.seq) : [])
      if (data.txs.length || !after) feed = [...data.txs, ...feed].slice(0, FEED_KEEP)
      feedAt = data.at
      feedError = null
      if (data.txs.length || !after) paintFeed()
      paintStamp()
    } catch (error) {
      feedError = error
      if (!feed.length) feedBody.replaceChildren(d.errorState(error, () => void pollFeed()))
      paintStamp()
    } finally { feedBusy = false }
  }
  function paintFeed() {
    const keep = (t: FeedTx) => feedFilter === 'all' ? true
      : feedFilter === 'admin' ? !!ADMIN_NAME[t.kind] || t.kind === 'admin_grant'
      : feedFilter === 'in' ? t.delta > 0 : t.delta < 0
    const rows = feed.filter(keep).slice(0, FEED_SHOW)
    if (!rows.length) return feedBody.replaceChildren(d.emptyState(feed.length ? '没有符合筛选的流水' : '还没有流水'))
    const inSum = rows.reduce((a, t) => a + Math.max(0, t.delta), 0), outSum = rows.reduce((a, t) => a + Math.min(0, t.delta), 0)
    const span = rows.length > 1 ? rows[0].at - rows[rows.length - 1].at : 0
    feedBody.replaceChildren(
      h('p', {class: 'adm-sub adm-eco-feedsum'},
        `显示最近 ${rows.length} 笔${span ? `（约 ${span >= 3600e3 ? `${(span / 3600e3).toFixed(1)} 小时` : `${Math.max(1, Math.round(span / 60e3))} 分钟`}）` : ''}：`,
        h('span', {class: 'adm-eco-amt is-in'}, signed(inSum)), ' / ', h('span', {class: 'adm-eco-amt is-out'}, signed(outSum))),
      h('div', {class: 'adm-table-wrap adm-eco-feed adm-eco-compact'}, h('table', {class: 'adm-table adm-eco-table'},
        h('thead', null, h('tr', null, ...['时间', '玩家', '种类', '来源', '金额', '余额'].map(t => h('th', null, t)))),
        h('tbody', null, ...rows.map(t => h('tr', {class: fresh.has(t.seq) ? 'is-new' : ''},
          h('td', {class: 'adm-eco-time', 'data-label': '时间'}, when(t.at)),
          h('td', {'data-label': '玩家'}, who(t.user)),
          h('td', {'data-label': '种类'}, KIND[t.kind] ?? ADMIN_NAME[t.kind] ?? t.kind),
          h('td', {'data-label': '来源', title: [t.refId, t.note, t.actor && `操作人 ${t.actor}`].filter(Boolean).join('\n')},
            SOURCE[t.source] ?? SOURCE[t.refId.split(':')[0]] ?? t.source ?? '', t.note ? h('small', {class: 'adm-eco-ref'}, t.note) : null),
          h('td', {class: `adm-eco-amt ${t.delta > 0 ? 'is-in' : t.delta < 0 ? 'is-out' : ''}`, 'data-label': '金额'}, signed(t.delta)),
          h('td', {class: 'adm-eco-amt', 'data-label': '余额'}, int(t.balanceAfter))))))),
    )
  }
  function paintStamp() {
    const parts = [feedAt && `流水更新于 ${hms(feedAt)}`, lastOverview && `统计更新于 ${hms(lastOverview.at)}`].filter(Boolean)
    stamp.textContent = (paused ? '已暂停 · ' : '实时 · ') + (parts.join(' · ') || '加载中…') + (feedError ? ' · 刷新失败，稍后自动重试' : '')
    head.classList.toggle('is-paused', paused || !!feedError)
  }

  void loadOverview()
  void pollFeed()
  let tick = 0
  d.every(() => {
    tick++
    void pollFeed()
    if (tick % OVERVIEW_EVERY === 0) void loadOverview()
  }, TICK_MS)
}
