// 水枪大战：规则（分队、计分、NPC 上炮台对喷、小黄鸭彩蛋、收局）+ 落点（梦幻世界可走地面，不压园路 / 围合 / 出口通道 / 小游戏占位）+ 进出场路线不穿自家实体。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PLAYER, MLD_SITES } from '../../../contract.ts'
import { isWater, walkable, zoneAt } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { EXIT_HALF_M, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { RAT_SITE, gameClaims } from '../../play/games/sites.ts'
import { reliefHeight, reliefMark } from '../../relief.ts'
import { groundHeight } from '../../terrain.ts'
import { LOOK, SETTLE, WG, WG_ROOM, clampLook, createWaterFight, dampLook, postOfSeat, settling, ticketsFor } from './rules.ts'
import { FAN_GAIN, createTouchRouter, mouseChord } from './input.ts'
import {
  IN_OUT,
  JOIN_R,
  LEAVE_M,
  OUT_OUT,
  POSTS,
  TURRET_V,
  WG_SITE as S,
  blockGap,
  blocks,
  insideLocal,
  routeFrom,
  routeInLocal,
  routeOutLocal,
  standLocal,
  teamOfPost,
  toWorld,
} from './site.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

const run = (g, s, each, dt = 0.05) => {
  const evs = []
  for (let t = 0; t < s && !g.done; t += dt) {
    each?.(g)
    evs.push(...g.step(dt))
  }
  return evs
}
const fx = (evs, kind) => evs.filter(e => e.type === 'fx' && e.fx.kind === kind).map(e => e.fx)

test('分队：按入座顺序轮流蓝 / 粉，座位不重复；奖券按胜负 + 最高分', () => {
  const posts = Array.from({ length: 6 }, (_, i) => postOfSeat(i))
  assert.equal(new Set(posts).size, 6)
  for (const n of [2, 4, 6]) {
    const t = posts.slice(0, n).map(teamOfPost)
    assert.equal(t.filter(x => x === 0).length, n / 2, `${n} 人两队人数相等`)
  }
  assert.ok(ticketsFor(1, false) > ticketsFor(0, false) && ticketsFor(0, false) > ticketsFor(-1, false))
  assert.equal(ticketsFor(-1, true), ticketsFor(-1, false) + 1)
  assert.ok(WG.durationS >= 60 && WG.durationS <= 90)
  assert.ok(WG_ROOM.min === 2 && WG_ROOM.max === 6 && WG_ROOM.npcFill >= 4)
})

test('路线：进场 / 离场 / 任意门外起点都不穿围栏、水渠、炮台、泡泡靶', () => {
  const bs = blocks(S)
  const r = MLD_PLAYER.radius - 0.05
  const check = (pts, what) => {
    for (let i = 1; i < pts.length; i++) {
      const [au, av] = pts[i - 1]
      const [bu, bv] = pts[i]
      const n = Math.max(2, Math.ceil(Math.hypot(bu - au, bv - av) / 0.1))
      for (let k = 0; k <= n; k++) {
        const u = au + ((bu - au) * k) / n
        const v = av + ((bv - av) * k) / n
        for (const b of bs) assert.ok(blockGap(b, u, v) >= r, `${what} 段 ${i} (${u.toFixed(2)},${v.toFixed(2)}) 擦到 ${b.label}`)
      }
    }
  }
  for (let i = 0; i < POSTS; i++) {
    check(routeInLocal(i), `进场 ${i}`)
    check(routeOutLocal(i), `离场 ${i}`)
    const end = routeInLocal(i).at(-1)
    assert.deepEqual([...end], [...standLocal(i)])
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
      const from = [Math.sin(a) * (S.L + 2.5), Math.cos(a) * (S.H + 2.5)]
      check(routeFrom(S, i, from), `门外 ${a.toFixed(1)} → ${i}`)
    }
    check(routeFrom(S, i, [0.4, S.H - 0.8]), `场内 → ${i}`)
  }
  assert.ok(!insideLocal(S, IN_OUT[0], IN_OUT[1]) && !insideLocal(S, OUT_OUT[0], OUT_OUT[1]))
  assert.ok(JOIN_R > 1.5 && LEAVE_M > Math.hypot(S.L, S.H) + 5)
})

test('对喷：4 个 NPC 自己走进场、上炮台、打破泡泡靶，80 s 收局', () => {
  for (const seed of [1, 7, 42]) {
    const ids = ['npc:a', 'npc:b', 'npc:c', 'npc:d']
    const g = createWaterFight({ seed, ids, bots: new Set(ids) })
    const early = run(g, 16)
    for (const s of g.shooters.values()) assert.ok(s.mounted, `seed ${seed} ${s.id} 16 s 内没上炮台`)
    const evs = [...early, ...run(g, WG.durationS)]
    assert.ok(g.done)
    const done = evs.find(e => e.type === 'done')
    assert.ok(done && done.rows.length === 4)
    assert.ok(fx(evs, 'pop').length >= 3, `seed ${seed} 打破靶 ${fx(evs, 'pop').length}`)
    const [a, b] = g.teamScores()
    assert.ok(a + b > 0)
    for (const row of done.rows) assert.equal(row.rank, g.outcome(row.id) >= 0 ? 1 : 2)
  }
})

test('本机：上炮台、按住喷水打破对面靶 +3，浇中对面的人 +1 / 对方 −1 并硬直', () => {
  const ids = ['me', 'npc:a', 'npc:b', 'npc:c']
  const g = createWaterFight({ seed: 3, ids, bots: new Set(ids.slice(1)) })
  const me = g.shooters.get('me')
  assert.equal(me.team, 0)
  const [su, sv] = standLocal(me.post)
  assert.ok(!g.canMount('me', su + 3, sv))
  assert.ok(g.canMount('me', su + 0.3, sv) && g.mount('me'))
  assert.ok(!g.spraying('me'))
  const target = g.boards.find(b => b.team !== me.team)
  const pops = fx(
    run(g, 6, () => {
      g.aim('me', target.at[0], target.at[1])
      g.hold('me', true)
    }),
    'pop',
  ).filter(f => f.by === 'me')
  assert.ok(pops.length >= 1, '按住 6 s 没打破靶')
  assert.ok(me.score >= WG.popPts)
  g.hold('me', false)
  // 等对面上炮台，再浇人
  run(g, 12)
  const enemy = [...g.shooters.values()].find(s => s.team !== me.team && s.mounted)
  assert.ok(enemy, '对面没人上炮台')
  const before = me.score
  const soaks = fx(
    run(g, 4, () => {
      const [eu, ev] = standLocal(enemy.post)
      g.aim('me', eu, ev)
      g.hold('me', true)
    }),
    'soak',
  ).filter(f => f.by === 'me')
  assert.ok(soaks.length >= 1, '4 s 没浇中对面的人')
  assert.ok(me.score > before)
})

test('彩蛋：同一个人浇中小黄鸭 3 次，鸭子回头喷他一口再潜水', () => {
  const ids = ['me', 'npc:a']
  const g = createWaterFight({ seed: 9, ids, bots: new Set() })
  g.mount('me')
  const evs = run(g, 8, () => {
    g.aim('me', g.duck.u, g.duck.v)
    g.hold('me', true)
  })
  const hits = fx(evs, 'duckHit').filter(f => f.by === 'me')
  const egg = fx(evs, 'duck').filter(f => f.by === 'me')
  assert.ok(hits.length >= WG.duckHits - 1, `鸭子被浇 ${hits.length} 次`)
  assert.equal(egg.length, 1, '彩蛋只触发一次（潜水期间打不中）')
  assert.ok(fx(evs, 'duckSoak').some(f => f.who === 'me'), '鸭子没喷回来')
  assert.ok(g.duck.dive > 0 || fx(evs, 'duck').length === 1)
})

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const q = getPathQuery()
  const mazes0 = planQueueMazes(attractions, q, extra)
  const ed = pathEdgeDist(q)
  const enc = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions })
  withEnclosureExits(mazes0, enc)
  const parts = []
  for (const [id, e] of enc) {
    for (const sg of [...e.fence, ...e.corridor]) parts.push({ id, pts: [sg.a, sg.b], pad: 0 })
    parts.push({ id, pts: e.queue, pad: 0.45 }, { id, pts: e.board, pad: 0.45 }, { id, pts: e.exitPath, pad: EXIT_HALF_M }, { id, pts: [e.arch], pad: 0 })
  }
  cache = { ed, parts }
  return cache
}

function polyGap(x, z, pts) {
  if (pts.length === 1) return Math.hypot(x - pts[0][0], z - pts[0][1])
  let best = Infinity
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1]
    const dx = pts[i][0] - ax
    const dz = pts[i][1] - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}
function boxGap(x, z, c) {
  if (c.kind === 'circle' || c.r) return Math.hypot(x - c.x, z - c.z) - c.r
  const rot = c.rot ?? 0
  const dx = x - c.x
  const dz = z - c.z
  const lx = dx * Math.cos(rot) - dz * Math.sin(rot)
  const lz = dx * Math.sin(rot) + dz * Math.cos(rot)
  return Math.hypot(Math.max(Math.abs(lx) - c.hw, 0), Math.max(Math.abs(lz) - c.hd, 0))
}

test('落点：场地 + 1 m 外沿 + 进出口门外都在梦幻世界可走地面，不压园路 / 围合 / 出口通道 / 设施 / 小游戏占位', async () => {
  const { ed, parts } = await setup()
  const pts = []
  for (let u = -S.L - 1; u <= S.L + 1 + 1e-6; u += 0.5) for (let v = -S.H - 1; v <= S.H + 1 + 1e-6; v += 0.5) pts.push(toWorld(S, u, v))
  for (const p of [IN_OUT, OUT_OUT]) pts.push(toWorld(S, p[0], p[1] + 0.5))
  const claims = gameClaims()
  // 实际地面（自然起伏 + 施工高度）：场子 + 外沿 + 门外起伏 ≤ 0.3 m（只比 reliefHeight 会放过林丘坡上的落点）
  const hs = pts.map(([x, z]) => groundHeight(x, z))
  assert.ok(Math.max(...hs) - Math.min(...hs) <= 0.3, `场地地面起伏 ${(Math.max(...hs) - Math.min(...hs)).toFixed(2)} m`)
  for (const [x, z] of pts) {
    const at = `${x.toFixed(1)},${z.toFixed(1)}`
    assert.equal(zoneAt(x, z), 'dream', `${at} 出了梦幻世界`)
    assert.ok(!isWater(x, z) && walkable(x, z, 0.3), `${at} 落水 / 压实体`)
    assert.equal(reliefMark(x, z), 0, `${at} 压挡墙 / 坡道 / 台阶`)
    assert.ok(Math.abs(reliefHeight(x, z) - reliefHeight(S.at[0], S.at[1])) < 0.05, `${at} 和场心不在同一高度`)
    assert.ok(ed(x, z) >= 0.5, `${at} 压园路`)
    for (const p of parts) assert.ok(polyGap(x, z, p.pts) - p.pad >= 3, `${at} 贴着 ${p.id} 围合 / 排队 / 出口通道`)
    for (const c of claims) assert.ok(boxGap(x, z, c) >= 1.5, `${at} 压 ${c.label}`)
    for (const [k, s] of Object.entries(MLD_SITES)) if (!/Plaza$/.test(k) && (s.r || s.hw)) assert.ok(boxGap(x, z, s) >= 3, `${at} 贴着 ${k}`)
  }
  // 离打竹鼠摊、欢乐剧场台前广场够远
  for (const p of [RAT_SITE.c, [132.4, -86.35]]) assert.ok(Math.hypot(S.at[0] - p[0], S.at[1] - p[1]) >= 20)
})

test('V2 炮台转头：偏航 ±60°、俯仰 ±15° 夹住（跨 ±π 也对），阻尼追、不一帧跳', () => {
  const base = 3.0
  assert.deepEqual(clampLook(base, base, -0.16, -0.16), [0, 0])
  const [y1, p1] = clampLook(base, base + 2, -0.16, 0.5)
  assert.ok(Math.abs(y1 - LOOK.yaw) < 1e-9 && Math.abs(p1 - LOOK.pitch) < 1e-9)
  const [y2, p2] = clampLook(base, base - 2, -0.16, -0.9)
  assert.ok(Math.abs(y2 + LOOK.yaw) < 1e-9 && Math.abs(p2 + LOOK.pitch) < 1e-9)
  // 跨 ±π：base 3.0、yaw −3.0（差 0.28 rad，不是 −6）
  const [y3] = clampLook(base, -3.0, 0, 0)
  assert.ok(Math.abs(y3 - (2 * Math.PI - 6)) < 1e-9, `wrap ${y3}`)
  assert.ok(Math.abs(LOOK.yaw - Math.PI / 3) < 1e-9 && Math.abs(LOOK.pitch - Math.PI / 12) < 1e-9)
  // 阻尼：一帧只追一小段，0.5 s 内追到 99%
  const dt = 1 / 60
  let c = dampLook(0, 1, dt)
  assert.ok(c > 0.05 && c < 0.25, `一帧 ${c}`)
  for (let t = dt; t < 0.5; t += dt) c = dampLook(c, 1, dt)
  assert.ok(c > 0.99)
  assert.equal(dampLook(0.4, 0.4, dt), 0.4)
})

test('V2 键盘走开：站岗位往后退（围栏）/ 往两侧都能走出 standOff 下炮台', () => {
  const fenceIn = S.L - 0.08
  for (let i = 0; i < POSTS; i++) {
    const [su, sv] = standLocal(i)
    // 身后围栏内侧 − 人身半径 = 最多能退多远
    const back = fenceIn - MLD_PLAYER.radius - Math.abs(su)
    assert.ok(back > WG.standOff + 0.05, `炮台 ${i} 往后只能退 ${back.toFixed(2)} m < standOff ${WG.standOff}`)
    // 两侧：离相邻站岗位 / 场边都比 standOff 远
    const side = Math.min(...[0, 1, 2].filter(j => TURRET_V[j] !== sv).map(j => Math.abs(TURRET_V[j] - sv)), S.H - 0.08 - MLD_PLAYER.radius - Math.abs(sv))
    assert.ok(side > WG.standOff + 0.05, `炮台 ${i} 侧移只有 ${side.toFixed(2)} m`)
  }
})

test('V2 鼠标左右键和弦：两种按下顺序 × 两种松开顺序都不卡喷水 / 转头；锁定时右键不归插件；面板上新按的不认领', () => {
  const run = (seq, locked = false) => {
    let st = { spray: false, look: false }
    const out = []
    for (const [buttons, own] of seq) {
      // 宿主：pointerdown / 已在手里的 pointermove 传 own = true，pointerup 传 false
      st = mouseChord(buttons, own, locked, st)
      out.push(`${st.spray ? 'S' : '-'}${st.look ? 'L' : '-'}`)
    }
    return out.join(' ')
  }
  // 左先按 → 右和弦（move）→ 先松左（move，buttons 只剩 2）→ 松右（up）
  assert.equal(run([[1, true], [3, true], [2, true], [0, false]]), 'S- SL -L --')
  // 左先按 → 右和弦 → 先松右（move）→ 松左（up）
  assert.equal(run([[1, true], [3, true], [1, true], [0, false]]), 'S- SL S- --')
  // 右先按 → 左和弦 → 先松右 → 松左
  assert.equal(run([[2, true], [3, true], [1, true], [0, false]]), '-L SL S- --')
  // 右先按 → 左和弦 → 先松左 → 松右
  assert.equal(run([[2, true], [3, true], [2, true], [0, false]]), '-L SL -L --')
  // 指针锁定：右键交给 ui，只认左
  assert.equal(run([[1, true], [3, true], [2, true], [0, false]], true), 'S- S- -- --')
  // 没在手里的新按键（按在面板上）不认领；已按着的照样认
  assert.equal(mouseChord(1, false, false, { spray: false, look: false }).spray, false)
  assert.equal(mouseChord(3, false, false, { spray: true, look: false }).spray, true)
  assert.equal(mouseChord(3, false, false, { spray: true, look: false }).look, false)
})

test('V2 上炮台自动站正：到位 + 转正就交还；直线被挡住最多 SETTLE.maxS 秒也交还移动键', () => {
  assert.equal(settling(0.05, 1, 1, 0), false)
  assert.equal(settling(0.05, 1, 1 + SETTLE.face * 2, 0.1), true)
  assert.equal(settling(0.05, Math.PI - 0.02, -Math.PI + 0.02, 0.1), false) // 跨 ±π 也算转正
  assert.equal(settling(0.8, 0, 0, 1), true)
  assert.equal(settling(0.8, 0, 0, SETTLE.maxS), false)
  assert.ok(SETTLE.maxS > WG.mountR / MLD_PLAYER.walk + 0.6, '超时要够从上炮台半径边上正常走到位')
})

test('V2 收尾二 触屏单指转头：转头扇单指拖只改 yaw / pitch、不喷；画面单指照旧喷；两指（喷 + 画面第二指）照旧交给宿主', () => {
  const r = createTouchRouter()
  // 玩家 look 同 player.ts（触屏每像素弧度），转头量按炮台基准夹进 LOOK
  const pl = { yaw: 0.4, pitch: -0.2 }
  const base = { ...pl }
  const look = ([dx, dy]) => {
    pl.yaw -= dx * MLD_PLAYER.touchLookRadPerPx
    pl.pitch -= dy * MLD_PLAYER.touchLookRadPerPx
  }
  // 1) 单指按扇面拖：只转头，喷水指数始终 0
  assert.equal(r.down(1, 'fan', 90, 600), 'turn')
  assert.equal(r.spraying, 0)
  let moved = 0
  for (let i = 1; i <= 10; i++) {
    const d = r.move(1, 90 + i * 12, 600 + i * 2)
    assert.ok(Array.isArray(d), '扇面指 move 给转头增量')
    look(d)
    moved++
    assert.equal(r.spraying, 0, '扇面拖动不进喷水')
  }
  assert.equal(moved, 10)
  const [wy, wp] = clampLook(base.yaw, pl.yaw, base.pitch, pl.pitch)
  assert.ok(wy < -0.5, `往右拖一扇宽多一点 → 右转 ${((wy * 180) / Math.PI).toFixed(1)}°（> 28°）`)
  assert.ok(wy >= -LOOK.yaw && Math.abs(wp) <= LOOK.pitch, '仍夹在炮台转头范围内')
  assert.ok(Math.abs(120 * FAN_GAIN * MLD_PLAYER.touchLookRadPerPx - Math.abs(base.yaw - pl.yaw)) < 1e-9, '增量 = 像素 × FAN_GAIN × 触屏每像素弧度')
  assert.equal(r.up(1), 'turn')
  assert.equal(r.turning, false)
  // 2) 画面单指 = 喷水 + 准星跟手（不变）
  assert.equal(r.down(2, 'layer', 200, 300), 'spray')
  assert.equal(r.spraying, 1)
  assert.equal(r.move(2, 210, 310), 'aim')
  // 3) 已在喷，画面第二指 → 交给宿主画面层拖拽转头（V2 旧两指手势不回退），不多算一指喷
  assert.equal(r.down(3, 'layer', 260, 300), 'host')
  assert.equal(r.spraying, 1)
  assert.equal(r.move(3, 300, 300), null)
  assert.equal(r.up(3), null)
  // 4) 边喷边用扇面转头（左手扇、右手喷）
  assert.equal(r.down(4, 'fan', 90, 600), 'turn')
  assert.deepEqual(r.move(4, 100, 600), [10 * FAN_GAIN, 0])
  assert.equal(r.spraying, 1)
  // 扇面已被一指占着，再按吞掉；按在按钮 / 面板上的交给宿主
  assert.equal(r.down(5, 'fan', 120, 600), 'none')
  assert.equal(r.down(6, 'other', 10, 10), 'host')
  assert.equal(r.up(2), 'spray')
  assert.equal(r.spraying, 0)
  assert.equal(r.up(4), 'turn')
  // 5) 收水清空：残留指头不粘
  r.down(7, 'layer', 1, 1)
  r.down(8, 'fan', 1, 1)
  r.clear()
  assert.equal(r.spraying, 0)
  assert.equal(r.turning, false)
  assert.equal(r.owns(7) || r.owns(8), false)
})
