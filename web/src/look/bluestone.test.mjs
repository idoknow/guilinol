import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {
  BLUESTONE_STYLE,
  bluestoneLandmarkMaterial,
  bluestoneStreetSurface,
  bluestoneUrbanGround,
  classifyBluestoneZone,
  getPavingQuality,
  resolveLandmarkBluestoneStyle,
  setPavingQuality,
  sharedBluestoneTexture,
  upgradeBluestoneLandmark,
} from './bluestone.ts'
import {nightLit, nightStreets} from './night.ts'
import {urbanGround} from './urban-ground.ts'

function makeStandardShaderStub() {
  return {
    uniforms: {},
    vertexShader: `#include <common>\n#include <begin_vertex>\n`,
    fragmentShader: [
      '#include <common>',
      '#include <map_fragment>',
      '#include <color_fragment>',
      '#include <roughnessmap_fragment>',
      '#include <metalnessmap_fragment>',
      '#include <normal_fragment_begin>',
      '#include <emissivemap_fragment>',
      '#include <lights_fragment_end>',
    ].join('\n'),
  }
}

test('sharedBluestoneTexture creates one 512x512 opaque tileable DataTexture', () => {
  const texA = sharedBluestoneTexture()
  const texB = sharedBluestoneTexture()
  assert.equal(texA, texB)
  assert.equal(texA.image.width, 512)
  assert.equal(texA.image.height, 512)
  assert.equal(texA.colorSpace, THREE.NoColorSpace)
  assert.equal(texA.wrapS, THREE.RepeatWrapping)
  assert.equal(texA.wrapT, THREE.RepeatWrapping)
  assert.equal(texA.generateMipmaps, true)
  assert.equal(texA.minFilter, THREE.LinearMipmapLinearFilter)

  const data = texA.image.data
  assert.equal(data.length, 512 * 512 * 4)
  let minR = 255
  let maxR = 0
  let minG = 255
  let maxG = 0
  let minB = 255
  let maxB = 0
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i + 3], 255, 'alpha channel must stay 255 for safe GPU mipmaps')
    if (data[i] < minR) minR = data[i]
    if (data[i] > maxR) maxR = data[i]
    if (data[i + 1] < minG) minG = data[i + 1]
    if (data[i + 1] > maxG) maxG = data[i + 1]
    if (data[i + 2] < minB) minB = data[i + 2]
    if (data[i + 2] > maxB) maxB = data[i + 2]
  }
  assert.ok(maxR - minR > 60, 'R channel must carry visible chisel & grain contrast')
  assert.ok(maxG - minG > 80, 'G channel must carry calcite veins & micro-pits')
  assert.ok(maxB - minB > 80, 'B channel must carry macro basin & puddle variation')

  // Seamless periodic wrap verification on B channel (smooth low-frequency field)
  let maxWrapDelta = 0
  for (let y = 0; y < 512; y++) {
    const left = data[(y * 512 + 0) * 4 + 2]
    const right = data[(y * 512 + 511) * 4 + 2]
    maxWrapDelta = Math.max(maxWrapDelta, Math.abs(left - right))
  }
  assert.ok(maxWrapDelta < 32, `B channel horizontal wrap seam too large: ${maxWrapDelta}`)
})

test('setPavingQuality maps low/mid/high tiers deterministically', () => {
  const initial = getPavingQuality()
  setPavingQuality('low')
  assert.equal(getPavingQuality(), 0)
  setPavingQuality('mid')
  assert.equal(getPavingQuality(), 1)
  setPavingQuality('high')
  assert.equal(getPavingQuality(), 2)
  setPavingQuality(initial === 2 ? 'high' : initial === 0 ? 'low' : 'mid')
})

test('resolveLandmarkBluestoneStyle whitelists historic paving and protects ruinGlass & shanhu_pagodas', () => {
  assert.equal(resolveLandmarkBluestoneStyle('wangcheng_market', 'pave'), BLUESTONE_STYLE.MAIN_STREET)
  assert.equal(resolveLandmarkBluestoneStyle('wangcheng_market', 'edgeStone'), BLUESTONE_STYLE.EDGESTONE)
  assert.equal(resolveLandmarkBluestoneStyle('dongxixiang', 'pave'), BLUESTONE_STYLE.NARROW_ALLEY)
  assert.equal(resolveLandmarkBluestoneStyle('duxiu', 'pave'), BLUESTONE_STYLE.COURTYARD)
  assert.equal(resolveLandmarkBluestoneStyle('xiaoyao_tower', 'court_pave'), BLUESTONE_STYLE.COURTYARD)
  assert.equal(resolveLandmarkBluestoneStyle('fubo', 'pave'), BLUESTONE_STYLE.RIVERSIDE)
  assert.equal(resolveLandmarkBluestoneStyle('diecai', 'pave'), BLUESTONE_STYLE.RIVERSIDE)
  assert.equal(resolveLandmarkBluestoneStyle('wangcheng_mall', 'wangcheng_pave'), BLUESTONE_STYLE.MAIN_STREET)

  assert.equal(BLUESTONE_STYLE.OLD_CITY_SIDEWALK, 6)
  // Protected / unrelated materials must return null
  assert.equal(resolveLandmarkBluestoneStyle('wangcheng_market', 'ruinGlass'), null)
  assert.equal(resolveLandmarkBluestoneStyle('wangcheng_market', 'A_surfaces'), null)
  assert.equal(resolveLandmarkBluestoneStyle('dongxixiang', 'brick'), null)
  assert.equal(resolveLandmarkBluestoneStyle('shanhu_pagodas', 'pave'), null)
  assert.equal(resolveLandmarkBluestoneStyle('shizijie', 'B_plaza_pave'), null)
})

test('classifyBluestoneZone separates scenic quarters, old-city sidewalks, and outer modern granite', () => {
  const dongxi = classifyBluestoneZone(-584, -142)
  assert.ok(dongxi.mainStreet > 0.9, `dongxi mainStreet=${dongxi.mainStreet}`)
  assert.ok(dongxi.oldCitySidewalk < 0.05, `dongxi should stay scenic, got oldCity=${dongxi.oldCitySidewalk}`)

  const zhengyang = classifyBluestoneZone(-612, -80)
  assert.ok(zhengyang.mainStreet > 0.9, `zhengyang mainStreet=${zhengyang.mainStreet}`)

  const jiangnan = classifyBluestoneZone(-415, -225)
  assert.ok(jiangnan.narrowAlley > 0.9, `jiangnan narrowAlley=${jiangnan.narrowAlley}`)

  const jingjiang = classifyBluestoneZone(-584, -260)
  assert.ok(jingjiang.courtyard > 0.9, `jingjiang courtyard=${jingjiang.courtyard}`)

  const ronghu = classifyBluestoneZone(-1412, 122)
  assert.ok(ronghu.riverside > 0.9, `ronghu riverside=${ronghu.riverside}`)

  const binjiang = classifyBluestoneZone(-268, -140)
  assert.ok(binjiang.riverside > 0.9, `binjiang riverside=${binjiang.riverside}`)

  // Guilin old-city municipal sidewalks (Shizijie, Zhongshan, Jiefang West, Taiping, Lequn, Yiwu, Wenming)
  for (const [name, x, z] of [
    ['shizijie', -880, -162],
    ['zhongshan_mid', -900, 180],
    ['jiefang_west', -1120, -170],
    ['taiping', -1240, -60],
    ['lequn', -1150, -450],
    ['yiwu', -1060, -240],
    ['wenming', -760, 320],
  ]) {
    const w = classifyBluestoneZone(x, z)
    assert.ok(w.oldCitySidewalk > 0.9, `${name} should be old-city bluestone, got ${w.oldCitySidewalk}`)
    assert.ok(w.historic < 0.05, `${name} should not be scenic historic, got ${w.historic}`)
  }

  // Outer modern suburbs stay clean modern granite
  for (const [name, x, z] of [
    ['east_modern', 900, 0],
    ['west_outer', -2200, 0],
    ['south_outer', -900, 1700],
  ]) {
    const w = classifyBluestoneZone(x, z)
    assert.ok(w.oldCitySidewalk < 0.05 && w.historic < 0.05, `${name} should stay modern granite`)
  }
})

test('shader chains compose cleanly without duplicate uniforms and stay IDOK-1156 IBL compatible', () => {
  // 1) Shared street surface chain: nightStreets -> simulated tileMaterial -> bluestoneStreetSurface
  const streetMat = new THREE.MeshStandardMaterial({vertexColors: true})
  const furnMat = new THREE.MeshStandardMaterial()
  nightStreets(streetMat, furnMat)
  const prevTile = streetMat.onBeforeCompile
  streetMat.onBeforeCompile = function (shader, renderer) {
    prevTile.call(this, shader, renderer)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nuniform float uGroundUpgrade; varying float vSurface; varying float vAlong;',
    )
  }
  bluestoneStreetSurface(streetMat)
  bluestoneStreetSurface(streetMat) // idempotent

  const streetShader = makeStandardShaderStub()
  streetMat.onBeforeCompile(streetShader, null)
  assert.match(streetMat.customProgramCacheKey(), /-bluestone-street-v2$/)
  assert.match(streetShader.fragmentShader, /glolPavingWetOverride = 1\.0;/)
  assert.match(streetShader.fragmentShader, /bsOldCityEnvelope\(/)
  assert.match(streetShader.fragmentShader, /vSurface >= 5\.5 && vSurface < 6\.5/)
  assert.match(streetShader.fragmentShader, /isOldCityTactile/)
  assert.match(streetShader.fragmentShader, /#ifdef USE_ENVMAP/)
  assert.match(streetShader.fragmentShader, /bsAnalyticReflection\(/)
  assert.equal((streetShader.fragmentShader.match(/uniform float uRain;/g) ?? []).length, 1)
  assert.equal((streetShader.fragmentShader.match(/uniform sampler2D uBluestoneTex;/g) ?? []).length, 1)

  // 2) Landmark bluestone chain: nightLit -> upgradeBluestoneLandmark (skips ruinGlass)
  const group = new THREE.Group()
  const paveMat = new THREE.MeshStandardMaterial({name: 'pave'})
  const glassMat = new THREE.MeshStandardMaterial({name: 'ruinGlass'})
  nightLit(paveMat)
  nightLit(glassMat)
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), paveMat))
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glassMat))
  assert.equal(upgradeBluestoneLandmark('wangcheng_market', group), 1)
  assert.equal(upgradeBluestoneLandmark('wangcheng_market', group), 0) // idempotent
  assert.equal(bluestoneLandmarkMaterial(paveMat, BLUESTONE_STYLE.MAIN_STREET), false)
  assert.equal(glassMat.userData.__bluestonePatched, undefined)

  const lmShader = makeStandardShaderStub()
  paveMat.onBeforeCompile(lmShader, null)
  assert.match(paveMat.customProgramCacheKey(), /-bluestone-lm-s0-v1$/)
  assert.match(lmShader.fragmentShader, /glolPavingWetOverride = 1\.0;/)
  assert.match(lmShader.fragmentShader, /#ifdef USE_ENVMAP/)
  assert.equal((lmShader.fragmentShader.match(/uniform float uRain;/g) ?? []).length, 1)

  // 3) Urban ground chain: urbanGround -> bluestoneUrbanGround (zero edits to urban-ground.ts)
  const ugMat = new THREE.MeshStandardMaterial()
  urbanGround(ugMat)
  bluestoneUrbanGround(ugMat)
  bluestoneUrbanGround(ugMat) // idempotent
  const ugShader = makeStandardShaderStub()
  ugMat.onBeforeCompile(ugShader, null)
  assert.match(ugMat.customProgramCacheKey(), /-bluestone-ug-v1$/)
  assert.match(ugShader.fragmentShader, /#ifdef USE_ENVMAP/)
  assert.equal((ugShader.fragmentShader.match(/uniform float uRain;/g) ?? []).length, 1)
})
