import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {createFittingStage, FITTING_LIGHT, resolveFittingFraming, solveFittingCameraFrame} from './fitting-stage.ts'
import {characterLight, STREET_LIGHT} from './character-light.ts'

test('solveFittingCameraFrame centers character in unobstructed safe rect across desktop/portrait/landscape', () => {
  // Desktop 1280x720: left 876px stage, top 60px, bottom 650px
  const desk = solveFittingCameraFrame(1280, 720, {left: 0, top: 60, right: 876, bottom: 650}, 2.1, 1.06, 1)
  assert.ok(desk.offsetX > 150 && desk.offsetX < 250, `desktop offsetX should shift left into stage, got ${desk.offsetX}`)
  assert.ok(desk.dist >= 3.5 && desk.dist <= 6.5, `desktop dist should show full body cleanly, got ${desk.dist}`)

  // Portrait 390x844: top 44% stage (371px) minus top bar & bottom draft bar -> safe [60..295]
  const port = solveFittingCameraFrame(390, 844, {left: 0, top: 60, right: 390, bottom: 295}, 2.1, 1.06, 1)
  assert.equal(port.offsetX, 0)
  assert.ok(port.offsetY > 200, `portrait offsetY should push subject into top safe band, got ${port.offsetY}`)
  assert.ok(port.dist < 28 && port.dist > 8, `portrait dist must stay inside backdrop dome (r=60m), got ${port.dist}`)

  // Landscape 844x390: left 56% stage (472px) minus top & bottom bars -> safe [50..332]
  const land = solveFittingCameraFrame(844, 390, {left: 0, top: 50, right: 472, bottom: 332}, 2.1, 1.06, 1)
  assert.ok(land.offsetX > 150, `landscape offsetX should shift left into 56% stage, got ${land.offsetX}`)
  assert.ok(land.dist >= 3.5 && land.dist <= 8.0, `landscape dist reasonable, got ${land.dist}`)
})

test('resolveFittingFraming turns back for bag tab and adjusts height for hat/shoes', () => {
  const presets = resolveFittingFraming('presets', 1.72)
  const hat = resolveFittingFraming('hat', 1.72)
  const shoes = resolveFittingFraming('shoes', 1.72)
  const bag = resolveFittingFraming('bag', 1.72)

  assert.ok(hat.focusY > presets.focusY, 'hat framing must focus higher than full-body')
  assert.ok(hat.spanY < presets.spanY, 'hat framing should zoom closer than full-body')
  assert.ok(shoes.focusY < presets.focusY, 'shoes framing must focus lower than full-body')
  assert.ok(bag.preferredYaw !== undefined && Math.abs(bag.preferredYaw - Math.PI) < 0.7, 'bag tab should rotate to 3/4 back view')
})

test('createFittingStage isolates subject from world scene, updates rotation/zoom, and restores parent & lighting on close', () => {
  const worldScene = new THREE.Scene()
  const figure = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.72, 0.3))
  body.position.y = 0.86
  figure.add(body)
  figure.position.set(-924.3, 151.75, -104.9)
  worldScene.add(figure)

  const stage = createFittingStage()
  stage.open(figure, {soleOffset: 0.02, mode: 'shop', initialTab: 'presets', reducedMotion: true})

  assert.equal(stage.isActive(), true)
  assert.notEqual(figure.parent, worldScene, 'figure must be detached from shared world scene while fitting room is open')
  assert.equal(stage.getProbe().inFittingScene, true)
  assert.equal(stage.getProbe().peerCount, 0)
  assert.equal(characterLight.uLevel.value, FITTING_LIGHT.level)
  assert.equal(characterLight.uRim.value, FITTING_LIGHT.rim)

  // Drag 360° & zoom & switch to bag (back view) & reset
  const initialYaw = stage.getProbe().subjectYaw
  stage.drag(120, 20)
  stage.update(0.016)
  assert.ok(stage.getProbe().subjectYaw > initialYaw, 'positive dx drag must rotate character smoothly')
  assert.ok(stage.getProbe().pitch > 0.08, 'positive dy drag must increase pitch')

  stage.zoom(-150)
  stage.update(0.016)
  assert.ok(stage.getProbe().zoomScale < 1, 'negative wheel delta must zoom in')

  stage.setTab('bag')
  stage.update(0.016)
  assert.ok(Math.abs(stage.getProbe().subjectYaw - (Math.PI - 0.56)) < 0.05, 'bag tab must rotate to 3/4 back view')

  stage.turnTo('front')
  stage.update(0.016)
  assert.ok(Math.abs(stage.getProbe().subjectYaw - 0.28) < 0.05, 'front preset must restore 3/4 front view')

  stage.turnTo('reset')
  stage.update(0.016)
  assert.equal(stage.getProbe().zoomScale, 1, 'reset preset must restore zoomScale=1')

  // Close must restore figure back into worldScene and restore STREET_LIGHT
  stage.close(worldScene)
  assert.equal(stage.isActive(), false)
  assert.equal(figure.parent, worldScene, 'closing fitting room must restore figure back to world scene')
  assert.equal(characterLight.uRim.value, STREET_LIGHT.rim)
  assert.equal(characterLight.uLevel.value, STREET_LIGHT.level)

  stage.dispose()
  body.geometry.dispose()
  body.material.dispose()
})

test('facing state stays in sync when switching front/back tabs after turnTo("back") or manual 360 drag', () => {
  const worldScene = new THREE.Scene()
  const figure = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.72, 0.3))
  body.position.y = 0.86
  figure.add(body)
  worldScene.add(figure)

  const facingEvents = []
  const stage = createFittingStage()
  stage.open(figure, {
    soleOffset: 0.02,
    mode: 'shop',
    initialTab: 'presets',
    reducedMotion: true,
    onFacingChange: back => facingEvents.push(back),
  })
  assert.equal(stage.isFacingBack(), false)
  assert.deepEqual(facingEvents, [false])

  // Click 看背面 -> switch to top/presets/hat must rotate back to FRONT_YAW and report facingBack=false
  stage.turnTo('back')
  stage.update(0.016)
  assert.equal(stage.isFacingBack(), true)
  assert.ok(Math.cos(stage.getProbe().subjectYaw) < -0.5, 'turnTo("back") must face back')

  stage.setTab('bottom')
  stage.update(0.016)
  assert.equal(stage.isFacingBack(), true, 'neutral tab (bottom) preserves back view')
  assert.ok(Math.cos(stage.getProbe().subjectYaw) < -0.5)

  stage.setTab('top')
  stage.update(0.016)
  assert.equal(stage.isFacingBack(), false, 'explicit front tab (top) after turnTo("back") must turn back to front')
  assert.ok(Math.cos(stage.getProbe().subjectYaw) > 0.85, `expected front yaw, got ${stage.getProbe().subjectYaw}`)

  // Manual 180-degree drag to back -> button syncs to back -> switching to hat returns to front
  stage.drag(280, 0)
  stage.update(0.016)
  assert.equal(stage.isFacingBack(), true, 'manual drag past 180° must sync facingBack=true')

  stage.setTab('hat')
  stage.update(0.016)
  assert.equal(stage.isFacingBack(), false, 'hat tab after manual back drag must rotate back to front')
  assert.ok(Math.cos(stage.getProbe().subjectYaw) > 0.85)

  stage.close(worldScene)
  stage.dispose()
  body.geometry.dispose()
  body.material.dispose()
})
