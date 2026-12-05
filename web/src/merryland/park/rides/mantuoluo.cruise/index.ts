import { Group, Matrix4, Mesh, Vector3, type BufferAttribute, type Points } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { floorAt } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import type { ModCtx, ParkMod } from '../../mods/host.ts'
import { boatFor, boatLights, ID } from './boat.ts'
import { boatMatrix } from './seat.ts'
import flow from './flow.ts'

const paddle = { x: -61, z: -173.3 }
const photo = { x: -55.5, z: -185, yaw: 1.76, kind: 'photo' }
const vertexCount = (b: Bucket) =>
  b.parts.reduce((sum, p) => sum + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)

function mount(ctx: ModCtx) {
  const boat = boatFor(ctx.toon)
  if (!boat) throw new Error('游湖码头未建造')
  const { bucket, run, root } = boat
  const mobile = ctx.tier === 'mobile'
  const range = mobile ? 40 : 70
  const firstPier = vertexCount(bucket)
  const k = new Kit(bucket)
  const stand = k.at(paddle.x, floorAt(paddle.x, paddle.z), paddle.z, 0.78)
  // 船桨架：朱漆双脚、原木横梁。鱼形铜桨绕销翻转，露出金鳞。
  for (const x of [-0.47, 0.47]) stand.block(0x914736, 0.12, 0.95, 0.14, x, 0, 0)
  stand.box(0x6c432e, 1.23, 0.12, 0.18, 0, 0.91, 0)
  const booth = k.at(photo.x, floorAt(photo.x, photo.z), photo.z, photo.yaw)
  booth.block(0x6c432e, 0.9, 0.82, 0.46)
  booth.box(0xd9ac4e, 1.04, 0.09, 0.59, 0, 0.85, 0)
  booth.box(0x924334, 0.7, 0.55, 0.1, 0, 1.11, -0.15)
  booth.box(0xe2cca3, 0.54, 0.4, 0.04, 0, 1.11, -0.08)
  booth.box(0x215d53, 0.34, 0.08, 0.05, 0, 1.04, -0.05)
  const firstFish = vertexCount(bucket)
  const pivot = new Vector3(paddle.x, floorAt(paddle.x, paddle.z) + 1.14, paddle.z)
  // 鱼形桨，底面贴一条金鳞；翻桨时从人行侧可见。
  const fish = k.at(pivot.x, pivot.y, pivot.z, 0.78)
  fish.box(0x985c36, 0.95, 0.12, 0.22)
  fish.box(0xdca13d, 0.4, 0.08, 0.32, 0.28, 0, 0)
  fish.box(0xffcf50, 0.38, 0.025, 0.21, 0.23, -0.073, 0)
  fish.box(0x84452e, 0.18, 0.08, 0.28, -0.5, 0, 0, 0.62)

  const geo = bucket.build()!
  const mesh = new Mesh(geo, ctx.toon.slot('toon', geo))
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  const group = new Group()
  group.add(mesh)
  group.userData.exitHook = photo
  const pos = geo.getAttribute('position') as BufferAttribute
  const nor = geo.getAttribute('normal') as BufferAttribute
  const pierPos = pos.array.slice(firstPier * 3)
  const pierNor = nor.array.slice(firstPier * 3)
  const lights = boatLights(root.getObjectByName('mld-glows') as Points | undefined)
  const inv = new Matrix4()
  const spin = new Matrix4()
  const v = new Vector3()
  let swing = 0
  let toast: string | null = null
  const previous = new Matrix4().makeScale(0, 0, 0)
  let previousAngle = NaN
  let previousVisible = false
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - paddle.x, ctx.player.z - paddle.z) < 2
  function step(dt: number, t: number) {
    boatMatrix(run.elapsed(t), mesh.matrix)
    mesh.matrixWorldNeedsUpdate = true
    const p = mesh.matrix.elements
    const shipVisible = Math.hypot(ctx.player.x - p[12], ctx.player.z - p[14]) <= range
    const pierVisible = Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) <= range
    group.visible = shipVisible || pierVisible
    geo.setDrawRange(shipVisible ? 0 : firstPier, pierVisible ? Infinity : firstPier)
    swing = Math.max(0, swing - dt)
    const angle = Math.PI * 2 * (1 - swing / 2.4)
    const moved = !previous.equals(mesh.matrix)
    if (moved || shipVisible !== previousVisible) lights(mesh.matrix, shipVisible)
    if (moved || angle !== previousAngle) {
      // 同一网格：船只动模型矩阵；几十个岸上陈设顶点做逆变换，保持原位。
      inv.copy(mesh.matrix).invert()
      spin.makeRotationX(angle)
      for (let i = firstPier; i < pos.count; i++) {
        const off = (i - firstPier) * 3
        v.fromArray(pierPos, off)
        if (i >= firstFish) v.sub(pivot).applyMatrix4(spin).add(pivot)
        v.applyMatrix4(inv)
        pos.setXYZ(i, v.x, v.y, v.z)
        v.fromArray(pierNor, off)
        if (i >= firstFish) v.transformDirection(spin)
        v.transformDirection(inv)
        nor.setXYZ(i, v.x, v.y, v.z)
      }
      pos.clearUpdateRanges()
      nor.clearUpdateRanges()
      pos.addUpdateRange(firstPier * 3, pierPos.length)
      nor.addUpdateRange(firstPier * 3, pierNor.length)
      pos.needsUpdate = nor.needsUpdate = true
    }
    previous.copy(mesh.matrix)
    previousAngle = angle
    previousVisible = shipVisible
  }
  step(0, 0)
  group.userData.easterEgg = { ...paddle, kind: 'fish-paddle' }
  const props: MldObstacle[] = [paddle, photo].map(({ x, z }) => ({
    kind: 'circle',
    x,
    z,
    r: 0.55,
    label: ID + '-prop',
  }))
  ctx.extra.push(...props)
  return {
    group,
    step,
    hud: () => (near() ? { prompt: '翻动鱼形船桨', act: '翻桨' } : null),
    interact() {
      if (!near()) return false
      swing = 2.4
      toast = '木桨翻身，桨底闪出一尾金鳞。'
      return true
    },
    takeToast() {
      const message = toast
      toast = null
      return message
    },
    reset() {
      run.reset()
      swing = 0
      toast = null
      step(0, 0)
    },
    dispose() {
      for (const prop of props) {
        const i = ctx.extra.indexOf(prop)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      geo.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: ID, flow, mount }
export default mod
