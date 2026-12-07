import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PerspectiveCamera, Vector3} from 'three'
import {createCameraRig} from '../web/src/walk/camera.ts'

for (const fps of [30, 60, 120]) test(`wall edge at ${fps} fps`, t => {
  globalThis.document = {body:{hasAttribute:()=>false}}
  t.after(()=>delete globalThis.document)
  let wall=false
  const rig=createCameraRig({hasDeck:()=>false,surface:()=>null,world:{
    castRay:()=>null,castShape:()=>wall?{time_of_impact:1.02}:null,
  }})
  const camera=new PerspectiveCamera(),foot=new Vector3(0,156,0),dt=1/fps
  const frame=()=>rig.update(camera,foot,.7,.28,11,dt)
  frame(); assert.equal(rig.distance,11)
  for(let index=0;index<fps;index++){
    wall=index%2===0;frame();assert.equal(rig.distance,1,'a brief gap must not pump the arm')
  }
  wall=false
  for(let index=0;index<fps*4;index++){
    const previous=rig.distance;frame();assert.ok(rig.distance>=previous && rig.distance-previous<=6*dt+1e-8)
  }
  assert.ok(rig.distance>10.99)
  wall=true;frame();assert.equal(rig.distance,1,'never delay an inward collision correction')
  wall=false;rig.reset(11);frame();assert.equal(rig.distance,11)
})

test('surface swim ignores water-level ground collider and stays above surface', t => {
  globalThis.document = {body:{hasAttribute:()=>false}}
  t.after(()=>delete globalThis.document)
  const waterY = 148
  const groundColl = {handle: 1}
  const buildingColl = {handle: 2}
  const kinds = new Map([[1, 'ground'], [2, 'building']])
  let hitBuilding = false
  const rig = createCameraRig({
    kinds,
    hasDeck: () => false,
    surface: (_x, _z, kind) => (kind === 'ground' ? {y: waterY} : null),
    world: {
      castRay: (_ray, _max, _solid, _f1, _f2, _exc, _exr, filter) => {
        if (filter?.(groundColl)) return {timeOfImpact: 0.05}
        if (hitBuilding && filter?.(buildingColl)) return {timeOfImpact: 1.4}
        return null
      },
      castShape: (_pos, _rot, _dir, _shape, _t0, _max, _stop, _f1, _f2, _exc, _exr, filter) => {
        if (filter?.(groundColl)) return {time_of_impact: 0}
        if (hitBuilding && filter?.(buildingColl)) return {time_of_impact: 1.4}
        return null
      },
    },
  })
  const camera = new PerspectiveCamera()
  const swimmerPos = new Vector3(0, waterY - 0.12, 0)
  // Forward swimming on surface with grazing/low pitch must never snap inward on water-surface `'ground'`
  // and must keep camera cleanly above waterY + camRadius (no 3rd <-> 1st <-> underwater fighting).
  for (let i = 0; i < 60; i++) {
    rig.update(camera, swimmerPos, 0, -0.05, 4.1, 1 / 60, false, false, false, 0.8, true, NaN, waterY)
    assert.ok(rig.distance >= 4.09, `expected steady surface arm, got ${rig.distance}`)
    assert.ok(camera.position.y >= waterY + 0.29, `camera dipped too low: ${camera.position.y}`)
  }
  // Real buildings/piers must still pull the camera in cleanly.
  hitBuilding = true
  rig.update(camera, swimmerPos, 0, 0.2, 4.1, 1 / 60, false, false, false, 0.8, true, NaN, waterY)
  assert.ok(rig.distance < 1.5, `expected building obstruction pull-in, got ${rig.distance}`)
})
