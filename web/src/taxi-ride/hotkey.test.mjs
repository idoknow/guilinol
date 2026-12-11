// IDOK-1022: H 叫车键与开汽车喇叭键共用 KeyH 的判定。node --import tsx --test web/src/taxi-ride/hotkey.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {taxiHotkeyAction} from './hotkey.ts'

test('H while driving a car honks: no taxi toast, no preventDefault', () => {
  assert.equal(taxiHotkeyAction('car', 'car'), 'horn')
  // ride 状态优先：哪怕 vehicle 读数异常，开汽车中仍交给喇叭
  assert.equal(taxiHotkeyAction('car', 'foot'), 'horn')
  assert.equal(taxiHotkeyAction('car', undefined), 'horn')
})

test('H on an e-moto is its horn (ride HUD: H 喇叭); a bicycle prompts to dismount', () => {
  assert.equal(taxiHotkeyAction('bike', 'bike'), 'horn')
  assert.equal(taxiHotkeyAction('bicycle', 'bicycle'), 'toast')
})

test('H on foot hails a taxi', () => {
  assert.equal(taxiHotkeyAction(undefined, 'foot'), 'hail')
  assert.equal(taxiHotkeyAction('foot', 'foot'), 'hail')
})

test('H while riding as a non-car passenger prompts to dismount', () => {
  assert.equal(taxiHotkeyAction('boat', 'boat'), 'toast')
  assert.equal(taxiHotkeyAction(undefined, 'bike'), 'toast')
})
