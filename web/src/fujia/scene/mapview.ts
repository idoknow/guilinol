/**
 * 界面要的两样 3D 派生物：小地图底图（从 layout 取俯视轮廓）和每个座位的胸像。
 * 胸像在 ready 后拍一次、换配饰时重拍那一家：把角色身体借到一个小影棚里，用主渲染器在画布角上渲一格、立刻拷进 2D 画布。
 */
import * as THREE from 'three'
import type {MapPt, MapShape} from '../contract'
import type {Actor} from './actors'
import {CHANNEL_CURVE, LAKES, LOT_POS, OUTLINE, ROUTE, STREAM_CURVE, TILE_POS, riverCurve} from './layout'

const xz = (p: THREE.Vector3): MapPt => [p.x, p.z]

export function mapShape(): MapShape {
  return {
    outline: OUTLINE.map(([x, z]) => [x, z] as MapPt),
    rivers: [riverCurve.getSpacedPoints(180), CHANNEL_CURVE.getSpacedPoints(40), STREAM_CURVE.getSpacedPoints(30)].map(
      pts => pts.map(xz),
    ),
    lakes: LAKES.map(l => ({...l})),
    route: ROUTE.getSpacedPoints(320).map(xz),
    tiles: TILE_POS.map(xz),
    lots: LOT_POS.map(xz),
  }
}

/**
 * 拍胸像：每格一个人，背景是自家颜色压暗。size 是 CSS 像素边长。
 * 构图统一：按头骨高度对位，取头顶往下约 0.9 m，斗笠、肩上的鸬鹚、背篓口、举到胸前的东西都进画。
 */
export function shootPortraits(
  renderer: THREE.WebGLRenderer,
  shots: readonly {actor: Actor; color: string}[],
  size = 128,
): string[] {
  const studio = new THREE.Scene()
  const hemi = new THREE.HemisphereLight(0xfff3e2, 0x2a2119, 1.5)
  const key = new THREE.DirectionalLight(0xfff0dc, 2.6)
  key.position.set(1.4, 2.6, 2.4)
  const rim = new THREE.DirectionalLight(0xd8e4ff, 1.6)
  rim.position.set(-2.2, 2, -1.6)
  studio.add(hemi, key, rim)
  const cam = new THREE.PerspectiveCamera(20, 1, 0.1, 30)
  const canvas = renderer.domElement
  const pr = renderer.getPixelRatio()
  const px = Math.round(size * pr)
  const bg = new THREE.Color()
  const out: string[] = []
  const pos = new THREE.Vector3(),
    quat = new THREE.Quaternion(),
    scl = new THREE.Vector3(),
    hp = new THREE.Vector3()
  const prevTarget = renderer.getRenderTarget()
  const prevAuto = renderer.autoClear
  renderer.setRenderTarget(null)
  renderer.autoClear = true
  for (const {actor: a, color} of shots) {
    const body = a.body,
      parent = body.parent,
      shown = body.visible
    body.visible = true
    pos.copy(body.position)
    quat.copy(body.quaternion)
    scl.copy(body.scale)
    body.position.set(0, 0, 0)
    body.quaternion.identity()
    body.scale.set(1, 1, 1)
    studio.add(body)
    studio.updateMatrixWorld(true)
    studio.background = bg.set(color).multiplyScalar(0.42)
    // 头骨（脖子顶）高度；没有骨骼的棋子按 1.5 m
    const head = a.rig?.attachments.head
    const h = head ? head.getWorldPosition(hp).y : a.height - 0.23
    cam.position.set(0.7, h + 0.2, 2.75)
    cam.lookAt(0.02, h - 0.03, 0)
    renderer.setViewport(0, 0, size, size)
    renderer.setScissor(0, 0, size, size)
    renderer.setScissorTest(true)
    renderer.render(studio, cam)
    const c = document.createElement('canvas')
    c.width = c.height = px
    c.getContext('2d')?.drawImage(canvas, 0, canvas.height - px, px, px, 0, 0, px, px)
    out.push(c.toDataURL('image/png'))
    studio.remove(body)
    parent?.add(body)
    body.position.copy(pos)
    body.quaternion.copy(quat)
    body.scale.copy(scl)
    body.visible = shown
  }
  renderer.setScissorTest(false)
  renderer.setViewport(0, 0, canvas.width / pr, canvas.height / pr)
  renderer.setRenderTarget(prevTarget)
  renderer.autoClear = prevAuto
  hemi.dispose()
  key.dispose()
  rim.dispose()
  return out
}
