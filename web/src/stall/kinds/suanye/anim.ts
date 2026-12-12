/**
 * 酸嘢工作台的 3D 刷新：果块飞 / 切 / 滑 / 落袋的插值，写进实例池；三只摇盒、盒盖、刀、小勺、袋子的姿态。
 * 只读做单状态里的数字、推进动画计时，不做玩法判断（打包落袋那一刻回调 bench 结账）。
 */
import * as T from 'three'
import type {StallSfx} from '../../contract'
import type {BoothWork} from './booth'
import {PIECE_CAP} from './booth'
import {BAG_Y, FRUIT_SHAPE, PIECE_SHAPES, SCREEN_X, SHAPE_HALF, SY} from './layout'
import {bowlAt} from './models'
import {FRUITS, SEASONS} from './sim'
import {
  BOARD_C,
  BOARD_SLOTS,
  ease,
  KNIFE_HELD,
  KNIFE_REST,
  KNIFE_UP,
  LID_RESTS,
  type SyState,
  seasonHex,
  TUB_HOMES,
  TUB_POUR,
  tubMix,
} from './state'

const SHAPE_INDEX = FRUIT_SHAPE.map(sh => PIECE_SHAPES.indexOf(sh))

export function createAnim(s: SyState, w: BoothWork, sfx: (id: StallSfx) => void, onServe: () => void) {
  const m4 = new T.Matrix4()
  const q = new T.Quaternion()
  const v = new T.Vector3()
  const one = new T.Vector3(1, 1, 1)
  const col = new T.Color()
  const col2 = new T.Color()
  const spoonHome = new T.Vector3()
  const shapeCount = PIECE_SHAPES.map(() => 0)
  const wholeUsed = FRUITS.map(() => 0)
  const tubHex: number[] = s.tubs.map(() => 0)
  const tubMx: number[] = s.tubs.map(() => 0)

  function animatePieces(dt: number) {
    for (const p of s.pieces) {
      if (p.t >= p.dur) continue
      p.t += dt
      const k = Math.max(0, Math.min(1, p.t / p.dur))
      p.p.lerpVectors(p.from, p.to, ease(k))
      p.p.y += Math.sin(Math.PI * k) * p.arc
      if (p.at === 'fly' || p.at === 'slide' || p.at === 'fall') {
        p.rot.x += p.spin.x * dt
        p.rot.y += p.spin.y * dt
        p.rot.z += p.spin.z * dt
      }
      if (k >= 1) {
        if (p.at === 'fly') p.at = 'board'
        else if (p.at === 'slide') {
          // 进盒：换到盒子的局部坐标，之后跟着盒子甩、端
          p.at = 'tub'
          p.space = 'tub'
          p.p.sub(TUB_HOMES[p.tub])
          p.from.copy(p.p)
          p.to.copy(p.p)
        } else if (p.at === 'fall') p.at = 'bag'
      }
    }
    // 菜墩上排队的整果往前挪
    for (const [i, b] of s.board.entries()) {
      if (b.slot === i) continue
      b.slot = i
      for (const p of b.pieces) {
        if (p.at !== 'board') continue
        p.from.copy(p.p)
        p.to.copy(BOARD_C).add(BOARD_SLOTS[i]).add(p.home)
        p.t = 0
        p.dur = 0.2
        p.arc = 0.02
      }
    }
  }

  function writePieces() {
    for (const t of w.tubs) t.updateMatrix()
    w.bag.updateMatrix()
    s.tubs.forEach((t, i) => {
      tubHex[i] = seasonHex(t.season)
      tubMx[i] = tubMix(t)
    })
    shapeCount.fill(0)
    wholeUsed.fill(0)
    // 夹上来还没下刀：菜墩上是整果（跟着这一把果块的平均位置飞），第一刀后才是果块
    const wholes = s.board.filter(b => b.chops === 0)
    for (const b of wholes) {
      const k = wholeUsed[b.fruit]++
      const mesh = w.wholes[b.fruit][k]
      if (!mesh) continue
      mesh.visible = true
      mesh.position.set(0, 0, 0)
      let flying = 0
      for (const p of b.pieces) {
        mesh.position.add(p.p).sub(p.home)
        if (p.at === 'fly' && p.t < p.dur) flying++
      }
      mesh.position.divideScalar(b.pieces.length)
      const lead = b.pieces[0]
      const spin = flying ? Math.min(1, lead.t / lead.dur) : 1
      mesh.rotation.set(
        flying ? lead.rot.x * (1 - spin) : 0,
        0.35 + b.slot * 1.3 + (1 - spin) * 3,
        flying ? lead.rot.z * (1 - spin) : 0,
      )
    }
    w.wholes.forEach((list, f) => {
      for (let k = wholeUsed[f]; k < list.length; k++) if (list[k].visible) list[k].visible = false
    })
    for (const p of s.pieces) {
      if (p.at === 'fly' || p.at === 'board') {
        // 整果那几块不画
        const b = s.board.find(x => x.pieces.includes(p))
        if (b && b.chops === 0) continue
      }
      const si = SHAPE_INDEX[p.fruit]
      const mesh = w.pieces[si]
      const n = shapeCount[si]
      if (n >= PIECE_CAP) continue
      v.copy(p.p)
      if (p.space === 'tub') v.applyMatrix4(w.tubs[p.tub].matrix)
      else if (p.space === 'bag') v.applyMatrix4(w.bag.matrix)
      q.setFromEuler(p.rot)
      const sz = p.size
      const [hx, hy, hz] = SHAPE_HALF[FRUIT_SHAPE[p.fruit]]
      // 没下刀之前是一大块：按形状放大
      const big = p.size > 0.99 && (p.at === 'fly' || p.at === 'board') ? 1.25 : 1
      m4.compose(v, q, one.set(hx * sz * big, hy * sz * big, hz * sz * big))
      mesh.setMatrixAt(n, m4)
      const f = FRUITS[p.fruit]
      // 没下刀之前是整块带皮的，切开后露出果肉
      col.setHex(big > 1 ? f.skin : f.flesh)
      const hex = p.space === 'bag' ? p.mixHex : p.space === 'tub' ? tubHex[p.tub] : 0
      const mix = p.space === 'bag' ? p.mix : p.space === 'tub' ? tubMx[p.tub] : 0
      if (mix > 0 && hex) col.lerp(col2.setHex(hex), mix)
      mesh.setColorAt(n, col)
      shapeCount[si] = n + 1
    }
    w.pieces.forEach((mesh, i) => {
      if (mesh.count === 0 && shapeCount[i] === 0) return
      mesh.count = shapeCount[i]
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    })
  }

  function poseTubs(dt: number) {
    s.tubs.forEach((t, i) => {
      const pouring = s.pourBy !== null && s.pourTub === i && t.grams > 0
      const here = s.pourTub === i
      if (here) {
        if (pouring) s.pourLinger = 0
        else if (s.pourLinger > 0) s.pourLinger = t.grams > 0 ? s.pourLinger - dt : 0
      }
      const goal = pouring || (here && s.pourLinger > 0) ? 1 : 0
      t.carry += Math.sign(goal - t.carry) * Math.min(Math.abs(goal - t.carry), dt / 0.2)
      const tiltGoal = pouring || (here && s.pourTail > 0) ? 1 : 0.55
      t.tilt += Math.sign(tiltGoal - t.tilt) * Math.min(Math.abs(tiltGoal - t.tilt), dt / 0.12)
      if (pouring && t.lidGoal > 0.5) t.lidGoal = 0
      t.shakeKick *= Math.exp(-dt * 9)
      t.bump = Math.max(0, t.bump - dt / 0.28)
      const sway = t.shakeKick * 0.035 + t.drag
      const c = ease(t.carry)
      const g = w.tubs[i]
      g.position.lerpVectors(TUB_HOMES[i], TUB_POUR, c)
      g.position.x += sway * (1 - c)
      g.position.y += (Math.abs(t.shakeKick) * 0.03 + Math.sin(Math.PI * t.bump) * 0.025) * (1 - c)
      g.rotation.set(0, 0, 1.05 * c * t.tilt - sway * 3 * (1 - c))
      // 盒盖：扣在盒上就跟着盒走，打开时翻过来搁在盒后
      if (t.lidAutoOpen > 0) {
        t.lidAutoOpen -= dt
        if (t.lidAutoOpen <= 0) t.lidGoal = 0
      }
      t.lidOn += Math.sign(t.lidGoal - t.lidOn) * Math.min(Math.abs(t.lidGoal - t.lidOn), dt / 0.16)
      const l = ease(t.lidOn)
      g.updateMatrix()
      v.set(0, SY.tubs.h + 0.004, 0).applyMatrix4(g.matrix)
      const lid = w.lids[i]
      lid.position.lerpVectors(LID_RESTS[i], v, l)
      lid.position.y += Math.sin(Math.PI * t.lidOn) * 0.06
      lid.rotation.set(Math.PI * (1 - l), 0, g.rotation.z * l)
    })
    // 当前盒脚下的环跟着盒走（端去倒秤时留在原位）
    w.ring.position.set(TUB_HOMES[s.cur].x, 0.002, TUB_HOMES[s.cur].z)
  }

  function poseKnife(dt: number) {
    // 拿刀：刀举在菜墩上方；菜墩上有果又拿着刀才压低准备切
    const held = s.tool === 'knife'
    const goal = held ? 1 : 0
    s.knifeUp += Math.sign(goal - s.knifeUp) * Math.min(Math.abs(goal - s.knifeUp), dt / 0.18)
    if (s.knifeT < 1) s.knifeT = Math.min(1, s.knifeT + dt / 0.14)
    const u = ease(s.knifeUp)
    const ready = held && s.board.length > 0
    w.knife.position.lerpVectors(KNIFE_REST, ready ? KNIFE_UP : KNIFE_HELD, u)
    w.knife.position.y -= Math.sin(Math.PI * s.knifeT) * 0.085 * u
    w.knife.rotation.order = 'YXZ'
    w.knife.rotation.set((Math.PI / 2) * u, Math.PI, 0)
  }

  function poseSpoons(dt: number) {
    w.spoons.forEach((b, i) => {
      const [bx, bz] = bowlAt(i)
      const home = spoonHome.set(bx, SY.bowls.h, bz)
      if (s.spoonT[i] >= 1) {
        b.position.copy(home)
        b.rotation.set(0, 0, 0)
        return
      }
      s.spoonT[i] = Math.min(1, s.spoonT[i] + dt / 0.75)
      const t = s.spoonT[i]
      const to = TUB_HOMES[s.spoonTub[i]]
      const over = v.set(to.x + 0.01, 0.16, to.z + 0.02)
      const go = t < 0.25 ? ease(t / 0.25) : t > 0.75 ? 1 - ease((t - 0.75) / 0.25) : 1
      b.position.lerpVectors(home, over, go)
      // 勺子翻过来，轻轻抖几下
      b.position.y += t > 0.25 && t < 0.75 ? Math.sin((t - 0.25) * 40) * 0.012 : 0
      b.rotation.set(0, 0, 1.9 * go)
      if (t > 0.28 && t < 0.72) {
        s.spoonDust[i] -= dt
        if (s.spoonDust[i] <= 0) {
          s.spoonDust[i] = 0.06
          w.dust(to.x, 0.13, to.z, SEASONS[i].color, 4)
          if (t < 0.4) sfx('pour')
        }
      }
    })
  }

  function poseBag(dt: number) {
    if (s.bagIn < 1) {
      s.bagIn = Math.min(1, s.bagIn + dt / 0.22)
      w.bag.scale.setScalar(0.3 + 0.7 * ease(s.bagIn))
    }
    const pk = s.packing
    if (!pk) return
    pk.t += dt
    const t = pk.t
    if (t > 0.15 && !w.bagTied.visible) {
      w.bagOpen.visible = false
      w.bagTied.visible = true
      w.picks.visible = true
      sfx('tap')
    }
    if (t >= 0.32 && !pk.served) onServe()
    if (!s.packing) return
    if (t > 0.32) {
      // 递出去：越过玻璃柜往顾客那边
      const k = ease((t - 0.32) / 0.4)
      w.bag.position.set(
        SY.scale.x + (0 - SY.scale.x) * k,
        BAG_Y + Math.sin(Math.PI * Math.min(1, k)) * 0.5 + k * 0.2,
        SY.scale.z + (0.75 - SY.scale.z) * k,
      )
      w.bag.scale.setScalar(1 - 0.7 * k)
    }
    if (t > 0.75) {
      s.packing = null
      resetBag()
    }
  }

  function resetBag() {
    for (let i = s.pieces.length - 1; i >= 0; i--) if (s.pieces[i].space === 'bag') s.pieces.splice(i, 1)
    s.bag.grams = 0
    s.bag.fruits.clear()
    s.bag.season.clear()
    s.bag.shake = 1
    w.bag.position.set(SY.scale.x, BAG_Y, SY.scale.z)
    w.bag.rotation.set(0, 0, 0)
    w.bagOpen.visible = true
    w.bagTied.visible = false
    w.picks.visible = false
    s.bagIn = 0
  }

  return {
    update(dt: number) {
      animatePieces(dt)
      poseKnife(dt)
      poseTubs(dt)
      poseSpoons(dt)
      poseBag(dt)
      writePieces()
    },
    resetBag,
    /** 甩一下的晃动（屏幕方向）。 */
    kick(i: number, dir: number) {
      s.tubs[i].shakeKick = dir * SCREEN_X
    },
    dispose() {
      for (const list of w.wholes) for (const m of list) m.visible = false
      for (const m of w.pieces) m.count = 0
    },
  }
}
