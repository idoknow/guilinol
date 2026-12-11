// 笑满天园内北京时间营业闭环单测：全时段边界 + 跨午夜 + 清场广播分级 + URL 覆盖解析。
import assert from 'node:assert/strict'
import test from 'node:test'

const {
  BJ_UTC_OFFSET_MS,
  CLEARING_BROADCASTS,
  DEFAULT_LOCAL_TIME_MIN,
  PARK_OPEN_MIN,
  beijingMsOfDay,
  msUntilParkOpen,
  parkClockAt,
  parseBjTimeOverride,
  phaseAtMs,
} = await import('./park-clock.ts')

/** 用覆盖分钟数直喂（可带小数秒），绕开真实时钟。 */
const at = (h, m, s = 0) => parkClockAt(0, h * 60 + m + s / 60)
/** 用真实 epoch ms 喂（北京时间 h:m:s）。 */
const atEpoch = (h, m, s = 0) => parkClockAt(Date.UTC(2026, 11, 7, h, m, s) - BJ_UTC_OFFSET_MS)

test('六个时段的基本归属', () => {
  assert.equal(at(14, 25).phase, 'day')
  assert.equal(at(17, 30).phase, 'dusk')
  assert.equal(at(19, 30).phase, 'evening')
  assert.equal(at(20, 30).phase, 'fireworks')
  assert.equal(at(22, 10).phase, 'clearing')
  assert.equal(at(23, 30).phase, 'closed')
})

test('时段边界：左闭右开（北京时间 10:00 开园）', () => {
  assert.equal(PARK_OPEN_MIN, 10 * 60)
  assert.equal(DEFAULT_LOCAL_TIME_MIN, 10 * 60)
  assert.equal(at(9, 59, 59).phase, 'closed')
  assert.equal(at(9, 59, 59).beforeOpen, true)
  assert.equal(at(10, 0).phase, 'day')
  assert.equal(at(10, 0).beforeOpen, false)
  assert.equal(at(16, 59, 59).phase, 'day')
  assert.equal(at(17, 0).phase, 'dusk')
  assert.equal(at(18, 59, 59).phase, 'dusk')
  assert.equal(at(19, 0).phase, 'evening')
  assert.equal(at(19, 59, 59).phase, 'evening')
  assert.equal(at(20, 0).phase, 'fireworks')
  assert.equal(at(21, 59, 59).phase, 'fireworks')
  assert.equal(at(22, 0).phase, 'clearing')
  assert.equal(at(22, 29, 59).phase, 'clearing')
  assert.equal(at(22, 30).phase, 'closed')
  assert.equal(at(22, 30).beforeOpen, false)
  // 距开园倒计时：09:30 差 30 分，23:00 差 11 小时，10:00 营业中为 0
  assert.equal(msUntilParkOpen(0, 9 * 60 + 30), 30 * 60_000)
  assert.equal(msUntilParkOpen(0, 23 * 60), 11 * 3_600_000)
  assert.equal(msUntilParkOpen(0, 10 * 60), 0)
})

test('19:59 → 20:00：烟花准点开演', () => {
  const before = at(19, 59, 59)
  const after = at(20, 0)
  assert.equal(before.fireworksLive, false)
  assert.equal(after.fireworksLive, true)
  assert.equal(after.statusLabel, '灵湖烟花盛典')
})

test('21:59 → 22:00：烟花结束进入清场，首条广播到点', () => {
  assert.equal(at(21, 59, 59).fireworksLive, true)
  const c = at(22, 0)
  assert.equal(c.phase, 'clearing')
  assert.equal(c.clearingStage, 0)
  assert.equal(c.clearingBroadcast, CLEARING_BROADCASTS[0].text)
  assert.equal(c.secondsToClose, 1800)
})

test('22:29 → 22:30：最后一分钟广播后闭园强制返程', () => {
  const last = at(22, 29, 59)
  assert.equal(last.phase, 'clearing')
  assert.equal(last.clearingStage, 3)
  assert.equal(last.secondsToClose, 1)
  assert.equal(last.shouldForceExit, false)
  const closed = at(22, 30)
  assert.equal(closed.phase, 'closed')
  assert.equal(closed.shouldForceExit, true)
  assert.equal(closed.secondsToClose, null)
  assert.equal(closed.clearingStage, -1)
})

test('跨午夜 00:30 与上午 10:00 前未开园闭园', () => {
  for (const [h, m] of [[0, 30], [2, 0], [5, 59], [9, 0], [9, 59]]) {
    const v = at(h, m)
    assert.equal(v.phase, 'closed')
    assert.equal(v.shouldForceExit, true)
    assert.equal(v.beforeOpen, true)
  }
})

test('清场广播四级分级与倒计时文案', () => {
  assert.equal(at(22, 14, 59).clearingStage, 0)
  assert.equal(at(22, 15).clearingStage, 1)
  assert.equal(at(22, 24, 59).clearingStage, 1)
  assert.equal(at(22, 25).clearingStage, 2)
  assert.equal(at(22, 28, 59).clearingStage, 2)
  assert.equal(at(22, 29).clearingStage, 3)
  assert.equal(at(22, 12).clearingLabel, '22:30 清场返城 · 剩 18 分')
  assert.equal(at(22, 29, 30).clearingLabel, '22:30 清场返城 · 剩 1 分')
  assert.equal(at(14, 0).clearingLabel, null)
  assert.equal(at(14, 0).clearingBroadcast, null)
})

test('真实 epoch ms → 北京时间 UTC+8（无覆盖）', () => {
  // 2026-12-07 12:00 UTC = 北京 20:00 → 烟花盛典
  const v = parkClockAt(Date.UTC(2026, 11, 7, 12, 0, 0))
  assert.equal(v.hhmm, '20:00')
  assert.equal(v.phase, 'fireworks')
  assert.equal(v.clockLabel, '北京 20:00')
  // 16:30 UTC = 北京次日 00:30 → 闭园（跨午夜取模）
  const w = parkClockAt(Date.UTC(2026, 11, 7, 16, 30, 0))
  assert.equal(w.hhmm, '00:30')
  assert.equal(w.phase, 'closed')
  assert.equal(atEpoch(14, 25).clockLabel, '北京 14:25')
  assert.equal(atEpoch(22, 29, 59).secondsToClose, 1)
})

test('URL 覆盖优先于真实时钟', () => {
  const real = Date.UTC(2026, 11, 7, 6, 0, 0) // 北京 14:00 day
  assert.equal(parkClockAt(real).phase, 'day')
  assert.equal(parkClockAt(real, 20 * 60 + 5).phase, 'fireworks')
  assert.equal(parkClockAt(real, 22 * 60 + 30).shouldForceExit, true)
})

test('?mldBjTime 解析：合法 / 非法 / 缺省', () => {
  assert.equal(parseBjTimeOverride('?mldBjTime=20:00'), 1200)
  assert.equal(parseBjTimeOverride('?mldBjTime=06:05&verify=1'), 365)
  assert.equal(parseBjTimeOverride('mldBjTime=9:07'), 547)
  assert.equal(parseBjTimeOverride('?mldBjTime=23:59'), 1439)
  assert.equal(parseBjTimeOverride('?mldBjTime=24:00'), null)
  assert.equal(parseBjTimeOverride('?mldBjTime=12:60'), null)
  assert.equal(parseBjTimeOverride('?mldBjTime=8'), null)
  assert.equal(parseBjTimeOverride('?mldBjTime=abc'), null)
  assert.equal(parseBjTimeOverride('?other=1'), null)
  assert.equal(parseBjTimeOverride(''), null)
})

test('beijingMsOfDay / phaseAtMs 取模与非法输入兜底', () => {
  assert.equal(beijingMsOfDay(0), BJ_UTC_OFFSET_MS)
  assert.equal(beijingMsOfDay(-1), BJ_UTC_OFFSET_MS - 1)
  assert.equal(beijingMsOfDay(Number.NaN), BJ_UTC_OFFSET_MS)
  assert.equal(beijingMsOfDay(0, 25 * 60), 60 * 60_000) // 25:00 → 次日 01:00
  assert.equal(phaseAtMs(0), 'closed')
  assert.equal(phaseAtMs(86_400_000 - 1), 'closed')
})

test('夜场色调标记', () => {
  assert.equal(at(14, 0).night, false)
  assert.equal(at(17, 30).night, false)
  assert.equal(at(19, 30).night, true)
  assert.equal(at(20, 30).night, true)
  assert.equal(at(22, 10).night, true)
  assert.equal(at(23, 0).night, true)
})