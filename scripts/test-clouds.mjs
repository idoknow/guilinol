// 云海优化 + 无人机升限的纯逻辑单测（node --import tsx --test）。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {computeDrift} from '../web/src/look/clouds.ts'
import {MAX_AGL} from '../web/src/drone/flight.ts'

test('云漂移：无风保留横向偏置，风速线性缩放并夹到上限', () => {
  const out = new THREE.Vector2()
  computeDrift({x: 0, z: 0, w: 0}, out)
  assert.deepEqual(out.toArray(), [2.2, 2.2], '静风时仍有横向偏置，云层交错')

  computeDrift({x: 1, z: 0, w: 11}, out)
  assert.ok(out.x > 2.2 && out.y === 2.2, '风向 x 分量推动漂移，且写回复用向量')

  computeDrift({x: 0, z: -1, w: 60}, out)
  assert.ok(out.y < 2.2, '负 z 分量反向')
  const cappedX = out.x
  computeDrift({x: 0, z: -1, w: 600}, out)
  assert.equal(out.x, cappedX, '风速夹到 60 km/h，不会随极端风无限加速')
})

test('升限高于云层顶部：可手动飞上去俯瞰云海', () => {
  // 云团中心 BASE_Y=760，塔云最高约 +320，puff 再叠 ~250 => 云顶约 1300+；
  // 升限以起飞点为基准，地面约 y≈136，故 1100 m AGL 足够穿到云层上方。
  assert.ok(MAX_AGL >= 1000, `升限 ${MAX_AGL} 太低，到不了云层`)
  assert.ok(MAX_AGL <= 1500, `升限 ${MAX_AGL} 过高，超出铭牌 6000 m 的合理子集`)
})

test('云材质的 uniform 不和 atmo 撞名：编译时并入 atmo 后，update 不会写坏共享风向和天际线色', async () => {
  const {createClouds} = await import('../web/src/look/clouds.ts')
  const {shareAtmosphere} = await import('../web/src/look/atmosphere.ts')
  const {atmo, setWind} = await import('../web/src/look/time.ts')
  setWind(18, 90)
  atmo.uHorizon.value.setRGB(0.5, 0.4, 0.3)
  const wind = atmo.uWind.value.toArray(),
    horizon = atmo.uHorizon.value.toArray()
  const clouds = createClouds()
  const material = clouds.children[0].material
  // 与 installAtmosphere 装在 Material.prototype 上的 onBeforeCompile 相同：shader.uniforms 就是材质自己的 uniforms
  shareAtmosphere({uniforms: material.uniforms})
  for (let i = 0; i < 5; i++) clouds.update(1 / 60)
  assert.deepEqual(atmo.uWind.value.toArray(), wind, '共享风向保持原值，没有被云的漂移量覆盖')
  assert.deepEqual(atmo.uHorizon.value.toArray(), horizon, '共享天际线色保持原值')
  assert.ok(material.uniforms.uDrift.value.toArray().every(Number.isFinite), '云漂移量是有限数')
  const shared = new Set(['uTime', 'uSun', 'uNight'])
  for (const key of Object.keys(atmo)) {
    if (shared.has(key) || !(key in material.uniforms)) continue
    assert.equal(material.uniforms[key], atmo[key], `${key} 只能是并入的共享对象，云自己不能定义同名 uniform`)
  }
})
