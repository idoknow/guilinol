// IDOK-1149：云存档同步胜负判定（web/src/game/cloud-resolve.ts）。npm run test:save 一起跑。
import assert from 'node:assert/strict'
import test from 'node:test'
import {createDefaultSave} from '../web/src/game/save.ts'
import {hasProgress, resolveCloudSave} from '../web/src/game/cloud-resolve.ts'
import {newcomerBlock} from '../web/src/onboarding/save-block.ts'

const played = (at, patch = {}) => {
  const save = createDefaultSave(at)
  save.money = 5000
  save.spotsFound = ['elephant-trunk', 'reed-flute']
  save.missionsDone = ['m1', 'm2', 'm3']
  save.economy.claimedSpotBounties = ['elephant-trunk']
  save.wardrobe.ownedItemIds = [...save.wardrobe.ownedItemIds]
  return Object.assign(save, patch)
}

test('a fresh default save has no progress; a played one does', () => {
  assert.equal(hasProgress(createDefaultSave(Date.now())), false)
  const onboarded = createDefaultSave(5)
  onboarded.onboarding = newcomerBlock(5)
  assert.equal(hasProgress(onboarded), false, 'a newcomer block alone is not progress')
  assert.equal(hasProgress(played(1)), true)
})

test('new device: a newer unplayed default never overwrites the cloud save', () => {
  const cloud = played(1_000)
  const fresh = createDefaultSave(9_999_999)
  fresh.onboarding = newcomerBlock(9_999_999)
  const out = resolveCloudSave(fresh, cloud, 10_000_000)
  assert.equal(out.itemsFrom, 'remote')
  assert.equal(out.upload, false, 'nothing to upload')
  assert.equal(out.save.spotsFound.length, 2)
  assert.equal(out.save.missionsDone.length, 3)
  assert.equal(out.save.money, 5000)
  assert.equal(out.save.onboarding, undefined, 'an old player does not become a newcomer')
})

test('both played, local newer: local items, progress union, uploaded', () => {
  const cloud = played(1_000, {spotsFound: ['a', 'b'], missionsDone: ['m1']})
  const local = played(2_000, {money: 777, spotsFound: ['b', 'c'], missionsDone: ['m2']})
  local.economy.claimedSpotBounties = ['c']
  const out = resolveCloudSave(local, cloud, 3_000)
  assert.equal(out.itemsFrom, 'local')
  assert.equal(out.upload, true)
  assert.equal(out.save.money, 777)
  assert.deepEqual([...out.save.spotsFound].sort(), ['a', 'b', 'c'])
  assert.deepEqual([...out.save.missionsDone].sort(), ['m1', 'm2'])
  assert.deepEqual([...out.save.economy.claimedSpotBounties].sort(), ['c', 'elephant-trunk'])
  assert.ok(out.save.updatedAt >= 2_000 && out.save.updatedAt > 1_000)
})

test('both played, cloud newer: cloud items; local-only progress is pushed back', () => {
  const cloud = played(5_000, {money: 900, spotsFound: ['a']})
  const local = played(1_000, {money: 100, spotsFound: ['z']})
  const out = resolveCloudSave(local, cloud, 6_000)
  assert.equal(out.itemsFrom, 'remote')
  assert.equal(out.save.money, 900)
  assert.deepEqual([...out.save.spotsFound].sort(), ['a', 'z'])
  assert.equal(out.upload, true)
  assert.equal(out.save.updatedAt, 5_001)
  // Nothing new locally: adopt the cloud save without a write.
  const same = resolveCloudSave(played(1_000, {money: 100, spotsFound: ['a']}), cloud, 6_000)
  assert.equal(same.upload, false)
  assert.equal(same.save.money, 900)
})

test('unplayed cloud save loses to real local progress even if newer', () => {
  const out = resolveCloudSave(played(1_000), createDefaultSave(50_000), 60_000)
  assert.equal(out.itemsFrom, 'local')
  assert.equal(out.upload, true)
  assert.equal(out.save.spotsFound.length, 2)
  assert.ok(out.save.updatedAt > 50_000)
})

test('newcomer tutorial progress on an unplayed save still merges forward', () => {
  const cloud = createDefaultSave(1_000)
  cloud.onboarding = newcomerBlock(1_000)
  const local = createDefaultSave(2_000)
  local.onboarding = {...newcomerBlock(1_000), pass: 'held'}
  const out = resolveCloudSave(local, cloud, 3_000)
  assert.equal(out.save.onboarding.pass, 'held')
  assert.equal(out.upload, true)
})

test('missing sides', () => {
  assert.equal(resolveCloudSave(null, null), null)
  assert.equal(resolveCloudSave(createDefaultSave(1), null).upload, true)
  assert.equal(resolveCloudSave(null, played(1)).upload, false)
})
