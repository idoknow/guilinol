// 拍票根：通用请求规整、票根簿（按玩家、防刷、上限、坏数据）、横版出片规划。
import test from 'node:test'
import assert from 'node:assert/strict'
import {TICKET_TEXT_MAX, normalizeRequest, requestTicket} from './ticket-api.ts'
import {TICKET_BOOK_CAP, TICKET_MIN_GAP_MS, createTicketBook, parseRecord, parseShelf} from './ticket-book.ts'
import {PHOTO_LEVELS, PORTRAIT, TICKET_PHOTO_ASPECT, TILE_MAX, cropFor, planPhoto, portraitAim, portraitIdeal} from './plan.ts'
import {cocAt} from './lens.ts'

const memStore = () => {
  const m = new Map()
  return {m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v))}
}
const draft = (extra = {}) => ({source: 'snap', land: 'china', spot: '中华门', mood: 'off', ...extra})

test('ticket api: normalizeRequest clips text, clamps delay, defaults open', () => {
  const r = normalizeRequest({
    source: ' Balloon ',
    title: '一二三四五六七八九十十一',
    line: 'a\u0000b  c',
    stamp: '灵湖许愿放飞长长',
    delayMs: 99999,
    tag: {lane: 3, bad_key_that_is_too_long: 1, x: {y: 1}},
  })
  assert.equal(r.source, 'balloon')
  assert.equal(Array.from(r.title).length, TICKET_TEXT_MAX.title)
  assert.equal(r.line, 'a b c')
  assert.equal(Array.from(r.stamp).length, TICKET_TEXT_MAX.stamp)
  assert.equal(r.delayMs, 4000)
  assert.equal(r.open, true)
  assert.deepEqual(r.tag, {lane: 3})
  const d = normalizeRequest(null)
  assert.deepEqual(d, {source: 'snap', open: true, delayMs: 0})
  assert.equal(normalizeRequest({source: '<script>', open: false, delayMs: -5}).source, 'snap')
  assert.equal(normalizeRequest({open: false}).open, false)
  assert.equal(normalizeRequest({delayMs: -5}).delayMs, 0)
})

test('ticket api: frame 固定机位只收有限三元、距离合理，视角夹 15–80 度', () => {
  const ok = normalizeRequest({source: 'photo-group', frame: {eye: [1, 1.4, 2], at: [1, 1.1, 6], fovDeg: 120}})
  assert.deepEqual(ok.frame, {eye: [1, 1.4, 2], at: [1, 1.1, 6], fovDeg: 80})
  for (const frame of [
    {eye: [1, 1, NaN], at: [0, 0, 0], fovDeg: 40},
    {eye: [1, 1], at: [0, 0, 0], fovDeg: 40},
    {eye: [0, 0, 0], at: [0, 0.1, 0], fovDeg: 40},
    {eye: [0, 0, 0], at: [0, 0, 99], fovDeg: 40},
    {eye: [0, 0, 0], at: [0, 0, 3], fovDeg: '40'},
    'x',
  ])
    assert.equal(normalizeRequest({frame}).frame, undefined, JSON.stringify(frame))
})

test('ticket api: requestTicket outside browser is a no-op', () => {
  assert.equal(requestTicket({source: 'balloon'}), false)
})

test('ticket book: serial per owner, rate limit, persists and merges', () => {
  const s = memStore()
  const a = createTicketBook(s, 'local')
  const t0 = 1_800_000_000_000
  const r1 = a.add(draft(), t0)
  assert.equal(r1.no, 1)
  assert.equal(r1.id, 'local#1')
  assert.equal(a.add(draft(), t0 + 10), null, 'too soon')
  assert.equal(a.canAdd(t0 + TICKET_MIN_GAP_MS - 1), false)
  const r2 = a.add(draft({source: 'balloon', line: '愿望', stamp: '灵湖许愿'}), t0 + TICKET_MIN_GAP_MS)
  assert.equal(r2.no, 2)
  assert.equal(r2.line, '愿望')
  // 另一位玩家同一份存储：编号独立
  const b = createTicketBook(s, 'p:42')
  assert.equal(b.add(draft(), t0).no, 1)
  // 重开页面：从磁盘接着编号，旧的两位都在
  const a2 = createTicketBook(s, 'local')
  assert.equal(a2.list().length, 2)
  assert.equal(a2.add(draft(), t0 + 10_000).no, 3)
  const shelf = parseShelf(s.m.get('mld.postcards.v1'))
  assert.deepEqual(Object.keys(shelf.owners).sort(), ['local', 'p:42'])
  assert.equal(shelf.owners.local.list.length, 3)
})

test('ticket book: caps at TICKET_BOOK_CAP but keeps counting', () => {
  const book = createTicketBook(memStore(), 'local')
  let t = 1_800_000_000_000
  for (let i = 0; i < TICKET_BOOK_CAP + 5; i++) {
    t += TICKET_MIN_GAP_MS
    assert.ok(book.add(draft(), t))
  }
  assert.equal(book.list().length, TICKET_BOOK_CAP)
  assert.equal(book.total(), TICKET_BOOK_CAP + 5)
  assert.equal(book.list()[0].no, 6)
})

test('ticket book: bad owner / bad storage / bad records are contained', () => {
  const book = createTicketBook(
    {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
    },
    '../../evil',
  )
  assert.equal(book.owner, 'local')
  assert.equal(book.add(draft(), 1_800_000_000_000).no, 1, 'memory-only still works')
  assert.equal(parseRecord({no: 0, at: 1}), null)
  assert.equal(parseRecord({no: 1.5, at: 1}), null)
  assert.equal(parseRecord({no: 1, at: -1}), null)
  const r = parseRecord({no: 7, at: 5, owner: 'x y', source: 'BAD SOURCE!', stamps: [9, 3], title: 123})
  assert.equal(r.owner, 'local')
  assert.equal(r.source, 'snap')
  assert.equal(r.stamps, undefined)
  assert.equal(r.title, undefined)
  assert.deepEqual(parseShelf('{not json').owners, {})
  assert.deepEqual(parseShelf(JSON.stringify({v: 2, owners: {}})).owners, {})
  // 别人名下混进来的记录、重复编号都丢掉
  const sh = parseShelf(
    JSON.stringify({
      v: 1,
      owners: {
        local: {
          next: 2,
          list: [
            {no: 1, at: 5, owner: 'local'},
            {no: 1, at: 6, owner: 'local'},
            {no: 3, at: 7, owner: 'p:1'},
          ],
        },
      },
    }),
  )
  assert.equal(sh.owners.local.list.length, 1)
  assert.equal(sh.owners.local.next, 2)
})

test('photo plan: landscape crop and HD sizes', () => {
  assert.ok(TICKET_PHOTO_ASPECT > 1.5 && TICKET_PHOTO_ASPECT < 1.7)
  for (const [w, h] of [
    [1440, 900],
    [844, 390],
    [390, 844],
    [1920, 1080],
  ]) {
    const c = cropFor(w, h)
    assert.ok(Math.abs(c.w / c.h - TICKET_PHOTO_ASPECT) < 1e-6)
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= w + 1e-6 && c.y + c.h <= h + 1e-6)
  }
  const p = planPhoto(844, 390, PHOTO_LEVELS[0])
  assert.equal(p.outW, 2952)
  assert.equal(p.outH, 1791)
  for (const t of p.grid.tiles) assert.ok(t.w <= TILE_MAX && t.h <= TILE_MAX)
  const area = p.grid.tiles.reduce((n, t) => n + t.w * t.h, 0)
  assert.equal(area, p.outW * p.outH)
})

test('portrait aim: subject on the vertical third, feet at feetAt, too close = no move', () => {
  assert.equal(portraitAim(PORTRAIT.minD - 0.1), null)
  const a = portraitAim(99)
  assert.ok(a)
  assert.ok(Math.abs(a.d - portraitIdeal()) < 1e-9)
  const t = Math.tan(a.fov / 2)
  // 人在机位正前方：偏航后落在画面横向 NDC = 2x − 1（偏左三分线）
  assert.ok(Math.abs(Math.tan(a.yaw) / (t * TICKET_PHOTO_ASPECT) - (2 * PORTRAIT.x - 1)) < 1e-9)
  assert.ok(a.yaw < 0)
  // 脚底竖直 NDC = 1 − 2·feetAt
  const feet = Math.atan(-PORTRAIT.eye / a.d)
  assert.ok(Math.abs(Math.tan(feet - a.pitch) / t - (1 - 2 * PORTRAIT.feetAt)) < 1e-9)
  // 前方挡着：机位拉近、视角放宽，人仍占同样高度
  const b = portraitAim(PORTRAIT.minD + 0.2)
  assert.ok(b && b.d < a.d && b.fov > a.fov)
  assert.ok(Math.abs(2 * b.d * Math.tan(b.fov / 2) - 2 * a.d * Math.tan(a.fov / 2)) < 1e-9)
})

test('lens coc: sharp at focus, grows with defocus, clamped, bad input = full blur', () => {
  assert.equal(cocAt(5, 5), 0)
  assert.ok(cocAt(8, 5) > cocAt(6, 5))
  assert.ok(cocAt(40, 5) > cocAt(8, 5))
  assert.ok(cocAt(40, 5) <= 1 && cocAt(0.5, 5) === 1)
  assert.equal(cocAt(0, 5), 1)
  assert.equal(cocAt(5, 0), 1)
})
