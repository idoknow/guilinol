// 极限旋转（china.spin）乘坐提示单测（12-10 重做）：底栏三键、提示带一句话、触屏互动键字。
import assert from 'node:assert/strict'
import test from 'node:test'
import {spinRideKeys, spinRidePrompt} from './hud.ts'

test('底栏只有 F / C / R 三键，F 的字跟手的状态反着说', () => {
  for (const up of [false, true]) {
    const keys = spinRideKeys(up)
    assert.deepEqual(
      keys.map(k => k.k),
      ['F', 'C', 'R'],
    )
    assert.equal(keys[0].label, up ? '握杠' : '举手')
  }
})

test('提示带：倒数 > 快门 > 等起摆 > 手的状态；触屏键字同 F', () => {
  assert.deepEqual(spinRidePrompt({handsUp: false, count: 3, waiting: false}), {
    prompt: '车上抓拍 3 · 举手',
    act: '举手',
  })
  assert.deepEqual(spinRidePrompt({handsUp: true, count: 1, waiting: false}), {
    prompt: '车上抓拍 1 · 举着别放',
    act: '握杠',
  })
  assert.equal(spinRidePrompt({handsUp: true, count: 0, waiting: true}).prompt, '咔嚓')
  assert.equal(spinRidePrompt({handsUp: false, count: -1, waiting: true}).prompt, '压杠已落锁 · 马上起摆')
  assert.equal(spinRidePrompt({handsUp: true, count: -1, waiting: false}).prompt, '双手离把')
  assert.equal(spinRidePrompt({handsUp: false, count: -1, waiting: false}).prompt, '紧握压杠')
})

test('提示带不超一行（≤ 14 字），不带分数 / 券 / G 值', () => {
  for (const handsUp of [false, true]) {
    for (const count of [-1, 0, 1, 2, 3]) {
      for (const waiting of [false, true]) {
        const h = spinRidePrompt({handsUp, count, waiting})
        assert.ok(h.prompt.length <= 14, h.prompt)
        assert.doesNotMatch(h.prompt, /[券分G]/)
      }
    }
  }
})
