// 笑满天时段天空加码 + 灵湖烟花大秀：高潮窗口 / 排程确定性与密度 / 日轨午间大太阳 / 黄昏贴地红日 / 天穹补丁锚点。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const {CLIMAX_STARTS, SLOT_S, ShellType, climaxAt, inFireworksWindow, shellsForSlot} = await import(
  './fireworks-schedule.ts'
)
const {PHASE_PRESETS, clonePreset, dayPresetAtMinute, realtimePresetAt} = await import('./mood-presets.ts')
const {patchSkySource} = await import('./sky-patch.ts')

const slotAt = (h, m, s = 0) => Math.floor((h * 3600 + m * 60 + s) / SLOT_S)
const countShells = (fromSlot, n, climax) => {
  const out = []
  let total = 0
  for (let i = 0; i < n; i++) total += shellsForSlot(fromSlot + i, climax, out).length
  return total
}

test('烟花高潮：20:30 / 21:00 / 21:30 起各 5 分钟，渐入渐出', () => {
  assert.deepEqual([...CLIMAX_STARTS], [1230, 1260, 1290])
  assert.equal(climaxAt(1215), 0)
  assert.equal(climaxAt(1229.9), 0)
  for (const s of CLIMAX_STARTS) {
    assert.equal(climaxAt(s + 0.5), 1)
    assert.equal(climaxAt(s + 4.9), 1)
    assert.ok(climaxAt(s + 5.1) > 0 && climaxAt(s + 5.1) < 1)
    assert.equal(climaxAt(s + 6), 0)
  }
  assert.ok(inFireworksWindow(1200) && inFireworksWindow(1319.9))
  assert.ok(!inFireworksWindow(1199.9) && !inFireworksWindow(1320))
})

test('烟花排程：同一时间槽确定性一致（多人同一片天）', () => {
  const s = slotAt(20, 31, 7)
  const a = shellsForSlot(s, 1, []).map(x => ({...x}))
  const b = shellsForSlot(s, 1, []).map(x => ({...x}))
  assert.deepEqual(a, b)
  for (let i = 0; i < 400; i++) {
    for (const sp of shellsForSlot(s + i, 1, [])) {
      assert.ok(sp.ts >= (s + i) * SLOT_S && sp.ts < (s + i + 1) * SLOT_S)
      assert.ok(sp.radius >= 14 && sp.radius <= 36)
      assert.ok(sp.life > 1 && sp.life < 6)
      if (sp.type === ShellType.Fan) assert.equal(sp.rise, 0)
      else assert.ok(sp.y > 30 && sp.rise > 1)
    }
  }
})

test('烟花密度：平时热烈 ≥ 1.4 发/秒，高潮 ≥ 平时 3 倍', () => {
  const n = 1500 // 5 分钟
  const normal = countShells(slotAt(20, 10), n, 0) / (n * SLOT_S)
  const climax = countShells(slotAt(20, 30), n, 1) / (n * SLOT_S)
  assert.ok(normal >= 1.4 && normal <= 2.6, `normal ${normal}`)
  assert.ok(climax >= normal * 3, `climax ${climax} vs ${normal}`)
})

test('白天日轨：正午大日轮 + 少云，早晨成团白云、天更饱和', () => {
  const morning = dayPresetAtMinute(600, clonePreset(PHASE_PRESETS.day))
  const noon = dayPresetAtMinute(750, clonePreset(PHASE_PRESETS.day))
  assert.ok(noon.sunDisc > morning.sunDisc + 0.8)
  assert.ok(noon.sunCorona > morning.sunCorona)
  assert.ok(noon.cloudCover < morning.cloudCover)
  assert.ok(noon.sunPower > morning.sunPower)
  assert.ok(morning.skySat > 1.1 && morning.cloudThick > 1)
  // 早上动漫蓝满权重、无眩光；正午日轮金黄 + 太阳眩光、受光更强、天光压低偏冷（明暗反差）
  const m1030 = dayPresetAtMinute(630, clonePreset(PHASE_PRESETS.day))
  assert.ok(m1030.skyAnime > 0.95 && m1030.sunWarm < 0.1, `morning anime ${m1030.skyAnime} warm ${m1030.sunWarm}`)
  assert.ok(m1030.sunGlare < 0.05 && noon.sunGlare > 0.9, `glare ${m1030.sunGlare} / ${noon.sunGlare}`)
  assert.ok(noon.sunWarm > 0.4 && noon.filmGrade[0] > 0.05)
  assert.ok(noon.sunPower > m1030.sunPower + 0.8 && noon.hemiPower < m1030.hemiPower - 0.2)
  assert.ok((noon.sunColor & 0xff) < (m1030.sunColor & 0xff) - 0x20, 'noon sun bluer than morning')
  // 天穹日轮仰角封顶 27°，方位与受光一致
  assert.ok(noon.skySunDir[1] <= Math.sin((27 * Math.PI) / 180) + 1e-9)
  assert.ok(
    Math.abs(Math.atan2(noon.skySunDir[0], -noon.skySunDir[2]) - Math.atan2(noon.sunDir[0], -noon.sunDir[2])) < 1e-9,
  )
})

test('黄昏：天穹太阳贴地平线，场景受光仍够高；烟花夜空压黑', () => {
  const dusk = realtimePresetAt(17 * 60 + 45, 'dusk', clonePreset(PHASE_PRESETS.day))
  assert.ok(dusk.skySunDir[1] < 0.13, `skySun y ${dusk.skySunDir[1]}`)
  assert.ok(dusk.sunDir[1] > 0.25)
  assert.ok(dusk.sunDisc > 1.5)
  const fw = PHASE_PRESETS.fireworks
  const lum = hex => ((hex >> 16) & 255) * 0.2126 + ((hex >> 8) & 255) * 0.7152 + (hex & 255) * 0.0722
  assert.ok(lum(fw.skyZenith) < 8 && lum(fw.skyHorizon) < 24)
  assert.ok(lum(fw.skyZenith) < lum(PHASE_PRESETS.evening.skyZenith))
  assert.equal(fw.skyNight, 1)
})

test('天穹补丁：sky-overhaul 源码锚点齐全，每处只插一次', () => {
  const src = readFileSync(new URL('../../../look/sky-overhaul.ts', import.meta.url), 'utf8')
  const out = patchSkySource(src)
  assert.ok(out)
  for (const k of [
    'uniform float uDiscGain;',
    'uniform vec4 uMldSun;',
    'uniform vec4 uMldGrade;',
    'uniform vec4 uMldFlash;',
    'uniform vec4 uMldFlashDir;',
  ]) {
    assert.equal(out.split(k).length - 1, 1, k)
  }
  for (const k of [
    'mieDay * uMldSun.w',
    'uMldSun.z - 0.0004',
    'mix(vec3(mldL), col, uMldGrade.x)',
    'uMldFlash.rgb * (0.14',
    '1.0 - exp(-up * 14.0)), uMldGrade.z)',
    'cShd = mix(cShd, vec3(0.44, 0.58, 0.86), uMldGrade.w * 0.75)',
    'vec3(1.0, 0.8, 0.34) * (1.0 + mldDisc * 0.15)',
  ]) {
    assert.equal(out.split(k).length - 1, 1, k)
  }
  assert.equal(out.split('* uDiscGain;').length - 1, 2) // fallback 日盘 + 月晕
  assert.equal(patchSkySource('void main() {}'), null)
})
