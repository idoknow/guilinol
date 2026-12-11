// 仅笑满天生效的天气遮罩（look/time.ts weatherShelter）：进园按中性正午 + 晴朗求值，出园按原值恢复。
import test from 'node:test'
import assert from 'node:assert/strict'
import {atmo, env, evaluate, realWorld, setWeatherShelter, weatherShelter} from './time.ts'
import {look} from './config.ts'

const mix = () => Object.values(env.mix).map(v => Math.round(v * 1e6) / 1e6)

test('园内：雨、雾、实时降水与冷暖调色都不进园，等于正午晴朗', () => {
  for (const weather of ['rain', 'mist']) {
    setWeatherShelter(false)
    Object.assign(realWorld, {enabled: true, temp: 4, humidity: 90, precip: 12})
    evaluate(21.5, weather, 1)
    assert.ok(env.rain > 0 && env.night === 1, `${weather}：城市原本有雨、是夜里`)

    setWeatherShelter(true)
    evaluate(21.5, weather, 0.01)
    assert.equal(env.weather, 'clear')
    assert.equal(env.rain, 0)
    assert.equal(atmo.uRain.value, 0)
    assert.equal(env.night, 0)
    assert.equal(env.hour, 13.5)
    assert.equal(env.exposure, look.exposure)
    assert.deepEqual(mix(), [1, 0, 0, 1, 0, 0])

    // 与「城市正午 + 晴 + 无实时天气」逐项一致：没有另留一层灰调或压暗。
    const sheltered = {
      sun: env.sunPower,
      grade: [...atmo.uGrade.value.toArray()],
      fog: [...atmo.uFog.value.toArray()],
      zenith: env.zenith.getHex(),
      sunColor: env.sunColor.getHexString(),
      clouds: env.clouds,
    }
    Object.assign(realWorld, {enabled: false, temp: null, precip: null})
    evaluate(13.5, 'clear', 1)
    assert.deepEqual(
      {
        sun: env.sunPower,
        grade: [...atmo.uGrade.value.toArray()],
        fog: [...atmo.uFog.value.toArray()],
        zenith: env.zenith.getHex(),
        sunColor: env.sunColor.getHexString(),
        clouds: env.clouds,
      },
      sheltered,
    )
    assert.deepEqual(atmo.uGrade.value.toArray(), [...look.gradeDay])
  }
})

test('出园：原时辰、原天气、原实时降水一次到位，不拖一段过渡', () => {
  setWeatherShelter(true)
  evaluate(13.5, 'clear', 1)
  Object.assign(realWorld, {enabled: true, temp: 4, precip: 12})

  setWeatherShelter(false)
  evaluate(21.5, 'rain', 0.01)
  assert.equal(weatherShelter.on, false)
  assert.equal(env.weather, 'rain')
  assert.equal(env.hour, 21.5)
  assert.equal(env.night, 1)
  assert.ok(env.rain >= 0.25, '实时降水照常给雨丝')
  assert.deepEqual(mix(), [0.5, 1.2, 0.62, 0.5, 0.55, 1])

  // 恢复后照旧走城市自己的天气过渡。
  evaluate(21.5, 'clear', 0.5)
  assert.ok(env.mix.grey > 0 && env.mix.grey < 0.62)

  // 重复设置不置位 snap，不给城市每帧添额外分支。
  evaluate(21.5, 'clear', 0.5)
  setWeatherShelter(false)
  assert.equal(weatherShelter.snap, false)
  Object.assign(realWorld, {enabled: false, temp: null, precip: null})
})
