import { Color, Group, Mesh } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'

const BOOK = { x: 240.79, z: -39.70 }
// 城堡台阶挪正对正门（relief dream-castle x 228.5）后，排队引道栏从台阶顶斜上，原位 (228.87, −59.15) 离栏 0.54 m；西挪 0.57 m
const PHOTO = { x: 228.3, z: -59.2 }
const cream = 0xffedcb
const roof = 0x538fbc
const gold = 0xe2ad45

const mod: ParkMod = {
  id: 'dream.castle',
  flow,
  mount(ctx) {
    const bucket = new Bucket()
    const kit = new Kit(bucket)
    // 出口路肩的拱窗相框，取景朝向城堡。
    const frame = kit.at(PHOTO.x, groundHeight(PHOTO.x, PHOTO.z), PHOTO.z)
    for (const x of [-0.36, 0.36]) {
      frame.block(cream, 0.12, 1.45, 0.18, x, 0, 0)
      frame.cone(roof, 0.18, 0.32, 6, x, 1.45, 0)
    }
    frame.box(gold, 0.75, 0.09, 0.12, 0, 1.37, 0)
    frame.box(cream, 0.84, 0.13, 0.26, 0, 0.67, 0)

    // 牌坊边的立体书：合页上立着一座缩小的鱼鳞顶城堡。
    const book = kit.at(BOOK.x, groundHeight(BOOK.x, BOOK.z), BOOK.z)
    book.cyl(cream, 0.36, 0.25, 0.83, 6)
    for (const side of [-1, 1]) {
      book.box(roof, 0.5, 0.08, 0.72, side * 0.24, 0.87, 0, 0, 0, side * 0.08)
      book.box(cream, 0.46, 0.06, 0.66, side * 0.24, 0.94, 0, 0, 0, side * 0.08)
    }
    for (const x of [-0.29, 0, 0.29]) {
      const h = x === 0 ? 0.59 : 0.36
      book.cyl(0xf2c776, 0.12, 0.12, h, 8, x, 0.97, 0)
      book.cone(roof, 0.16, 0.24, 8, x, 0.97 + h, 0)
    }
    const windowsStart = bucket.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
    for (const x of [-0.29, 0, 0.29]) {
      const height = x === 0 ? 1.34 : 1.17
      for (const z of [-0.12, 0.12]) book.box(roof, 0.11, 0.16, 0.025, x, height, z)
    }

    const geo = bucket.build()!
    const group = new Group()
    group.add(new Mesh(geo, ctx.toon.slot('cutout', geo)))
    group.userData.exitHook = { ...PHOTO, yaw: Math.PI, kind: 'photo' }
    const colors = geo.getAttribute('color')
    const paint = new Color()
    let lit = 0
    const setWindows = (count: number) => {
      if (count === lit) return
      lit = count
      const perTower = (colors.count - windowsStart) / 3
      for (let i = windowsStart; i < colors.count; i++) {
        paint.setHex(i < windowsStart + count * perTower ? gold : roof)
        colors.setXYZ(i, paint.r, paint.g, paint.b)
      }
      colors.needsUpdate = true
    }
    const posts = [BOOK, PHOTO].map(p => ({ ...p, kind: 'circle' as const, r: 0.48, label: 'mod:dream.castle' }))
    ctx.extra.push(...posts)
    const distance = (p: typeof BOOK) => Math.hypot(ctx.player.x - p.x, ctx.player.z - p.z)
    const canTurn = () => !ctx.blocked() && distance(BOOK) < 1.65
    return {
      group,
      hud: () => canTurn() ? { prompt: '翻开城堡立体书', act: '翻页' } : null,
      interact() {
        if (!canTurn()) return false
        setWindows((lit + 1) % 4)
        return true
      },
      step() { group.visible = Math.min(distance(BOOK), distance(PHOTO)) <= (ctx.tier === 'mobile' ? 40 : 70) },
      reset() { setWindows(0) },
      dispose() {
        for (const post of posts) {
          const i = ctx.extra.indexOf(post)
          if (i >= 0) ctx.extra.splice(i, 1)
        }
        geo.dispose()
        group.clear()
      },
    }
  },
}

export default mod
