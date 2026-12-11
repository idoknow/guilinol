import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

import { MeshBasicMaterial, Vector3 } from 'three'
import flow from './flow.ts'
import { castleSeat, chair, columns, facadeYaw, hall, loadAt, rows, siteXZ, unloadAt, world } from './seat.ts'
import { createCardPlan, riffleAt, riffleIndex } from './act-card.ts'
import { DOVE_ROUNDS, createDovePlan, doveAnswer, doveBeat } from './act-dove.ts'
import { createFloatPlan, createFloatState, hoopH, playFrom, stepFloat } from './act-float.ts'
import { TOTAL_ITEMS, act, beat, showSeconds } from './program.ts'
import { floorAt, focus, walkSeconds } from './stage.ts'
import { MLD_SITES } from '../../../contract.ts'
import { WEST_SPEC } from '../../lands/west/spec.ts'
const { default: mod } = await import('./index.ts')
const { buildHall, buildOutdoor } = await import('./hall.ts')
const { buildProps } = await import('./show-props.ts')
const { createCardMesh, createHoopMesh } = await import('./act-meshes.ts')
const { mldKeys } = await import('../../../keys.ts')
const { crownOf, figureTris, loadMagician, wave } = await import('./magician.ts')
const { Bucket, Kit } = await import('../../../kit.ts')
const { faceRoad } = await import('../../kits/legacy.ts')
const { createLocalLink } = await import('../../play/glol-link.ts')
const { readFileSync } = await import('node:fs')

const tris = o => (o.geometry ?? o).attributes.position.count / 3
const src = f => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')

test('城堡、闸后站点与八排观众席对齐：每座看向魔术桌', () => {
  const site = MLD_SITES.magicCastle
  const a = WEST_SPEC.attractions.find(a => a.id === mod.id)
  assert.equal(rows * columns, a.capacity)
  assert.equal(facadeYaw, faceRoad(site.x, site.z, site.r + 4))
  assert.ok(Math.hypot(site.x - flow.stationBox.x, site.z - flow.stationBox.z) < 3.3)
  assert.ok(Math.hypot(site.x - flow.load[0], site.z - flow.load[1]) < site.r)
  assert.ok(Math.hypot(flow.unload[0] - flow.load[0], flow.unload[1] - flow.load[1]) > 2.5, '上下客点分开')
  assert.ok(flow.exit[1] > flow.unload[1])
  const seen = new Set()
  const target = world(focus.x, focus.y, focus.z)
  for (let slot = 0; slot < a.capacity; slot++) {
    const eye = new Vector3(), forward = new Vector3()
    assert.ok(mod.flow.seat(0, eye, forward, { stage: 'ride', slot, rideT: 15 }))
    const c = chair(Math.floor(slot / columns), slot % columns)
    assert.ok(Math.abs(eye.y - c.y - 0.82) < 1e-6)
    assert.ok(Math.hypot(eye.x - site.x, eye.z - site.z) < site.r)
    assert.ok(forward.dot(target.clone().sub(eye).normalize()) > 0.99999)
    seen.add(eye.toArray().join(','))
  }
  assert.equal(seen.size, rows * columns)
  assert.equal(mod.flow.seat, castleSeat)
  // 穿环、大变活人两幕视线抬高（环在桌后 1.7–2.3 m、助手站在桌上）
  const e = new Vector3(), f0 = new Vector3(), f1 = new Vector3()
  castleSeat(0, e, f0, { stage: 'ride', slot: 0, rideT: 15 })
  castleSeat(0, e, f1, { stage: 'ride', slot: 0, rideT: act('float').from + 2 })
  assert.ok(f1.y > f0.y + 0.08, `穿环视线没抬：${f0.y.toFixed(3)} → ${f1.y.toFixed(3)}`)
})

test('座位路线：门楼红幕门前合幕 → 大厅里连续走进落座 → 连续走出幕门 → 出口拱门外开幕', () => {
  for (let slot = 0; slot < rows * columns; slot++) {
    const eye = new Vector3(), forward = new Vector3(), prev = new Vector3()
    castleSeat(0, eye, forward, { stage: 'seating', slot, rideT: 0 })
    assert.ok(Math.hypot(eye.x - loadAt[0], eye.z - loadAt[1]) < 1.6, '上座点就在门楼门前')
    castleSeat(0, prev, forward, { stage: 'ride', slot, rideT: 0 })
    for (let i = 1; i <= showSeconds * 10; i++) {
      castleSeat(i / 10, eye, forward, { stage: 'ride', slot, rideT: i / 10 })
      assert.ok(eye.distanceTo(prev) < 0.29, `slot ${slot} t ${i / 10} 跳 ${eye.distanceTo(prev).toFixed(3)} m`)
      assert.ok(Math.abs(forward.length() - 1) < 1e-6)
      prev.copy(eye)
    }
    castleSeat(41, eye, forward, { stage: 'landed', slot: 0, rideT: 40 })
    assert.ok(Math.hypot(eye.x - unloadAt[0], eye.z - unloadAt[1]) < 2.5, '散场站在出口拱门外、下客点旁')
  }
  // 走姿全程贴阶梯台面（不陷进台阶、不悬空），且不出墙
  for (let slot = 0; slot < rows * columns; slot++) {
    const eye = new Vector3(), forward = new Vector3()
    for (let i = 0; i <= showSeconds * 20; i++) {
      const ctx = { stage: 'ride', slot, rideT: i / 20, npc: true, pose: '' }
      castleSeat(0, eye, forward, ctx)
      if (ctx.pose !== 'walk') continue
      const dx = eye.x - hall.x, dz = eye.z - hall.z
      const lx = Math.cos(hall.yaw) * dx - Math.sin(hall.yaw) * dz
      const lz = Math.sin(hall.yaw) * dx + Math.cos(hall.yaw) * dz
      assert.ok(Math.abs(lx) <= 2.31, `slot ${slot} t ${i / 20} 出墙 ${lx.toFixed(2)}`)
      const off = eye.y - 1.6 - floorAt(lz)
      assert.ok(Math.abs(off) < 0.1, `slot ${slot} t ${i / 20} 脚离台面 ${off.toFixed(3)} m`)
    }
  }
  // NPC：入场最后一段坐、散场第一段坐，其余走
  const ctx = { stage: 'ride', slot: 7, rideT: 1, npc: true, pose: '' }
  castleSeat(0, new Vector3(), new Vector3(), ctx)
  assert.equal(ctx.pose, 'walk')
  ctx.rideT = walkSeconds + 3
  castleSeat(0, new Vector3(), new Vector3(), ctx)
  assert.equal(ctx.pose, 'sit')
})

test('魔术师：node 里不加载（空台，不退回方块人）；桌面 12000 / 移动 3000 △；禁八面体、保留主城捏人管线', async () => {
  assert.equal(await loadMagician('desktop'), null)
  assert.equal(figureTris.desktop, 12000)
  assert.equal(figureTris.mobile, 3000)
  assert.ok(wave.wand.x > 0.5 && wave.wand.y > 0.3, '魔杖斜指')
  assert.ok(wave.wand.y < Math.hypot(wave.wand.x, wave.wand.z), '斜举不竖直')
  for (const f of ['magician.ts', 'show.ts', 'show-props.ts', 'act-meshes.ts', 'hall.ts']) assert.ok(!src(f).includes('OctahedronGeometry'), `${f} 禁用 OctahedronGeometry`)
  const show = src('show.ts')
  assert.ok(show.includes('glolCrowdTemplates(') && show.includes('figureRest('), 'show.ts 保留主城捏人管线')
  for (const f of ['cards.ts', 'fx.ts']) assert.throws(() => src(f), /ENOENT/, `旧抽卡模块 ${f} 已删除`)
})

test('礼帽戴在头顶，不跟着举高的手飘', async () => {
  const { BufferAttribute, BufferGeometry } = await import('three')
  const pts = [[0, 1.76, 0.02], [0.05, 1.74, 0.02], [-0.05, 1.74, 0.02], [0, 1.6, 0.06], [-0.3, 2.05, 0.15], [-0.32, 1.9, 0.16]]
  const g = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(pts.flat()), 3))
  const [x, y, z] = crownOf(g, { x: 0, y: 1.55, z: 0 })
  assert.ok(Math.abs(y - 1.76) < 1e-6, `帽落 ${y}`)
  assert.ok(Math.abs(x) < 0.02 && Math.abs(z - 0.02) < 1e-6)
})

test('面数预算：门面 / 大厅 / 演出道具两档；道具分件连续、5 顶礼帽同面数、5 圈帽影同面数', () => {
  const budget = {
    mobile: { outdoor: 950, hall: 2750, props: 1350, hoop: 200, card: 4 },
    desktop: { outdoor: 1200, hall: 5200, props: 2400, hoop: 384, card: 4 },
  }
  for (const tier of ['mobile', 'desktop']) {
    const b = new Bucket()
    const [px, pz] = siteXZ(-7, 1.83)
    buildOutdoor(new Kit(b), tier, { poster: { x: px, y: 0, z: pz, yaw: facadeYaw }, photo: { x: 223.9, z: 71.55, yaw: -2.2 } }, () => 0)
    const outdoor = b.build()
    const h = new Bucket()
    buildHall(new Kit(h), tier)
    const room = h.build()
    const props = buildProps(tier)
    const hoop = createHoopMesh(tier), card = createCardMesh(tier)
    const itris = g => (g.index ? g.index.count : g.attributes.position.count) / 3
    const n = { outdoor: tris(outdoor), hall: tris(room), props: tris(props.geometry), hoop: itris(hoop.mesh.geometry), card: itris(card.mesh.geometry) }
    for (const k of Object.keys(n)) assert.ok(n[k] <= budget[tier][k], `${tier} ${k} ${n[k]} △ 超预算 ${budget[tier][k]}`)
    assert.equal(props.hats.length, 5)
    assert.equal(props.rings.length, 5)
    const pieces = [...props.hats, ...props.rings, props.body, ...props.wings, props.cloth, props.rod]
    assert.equal(pieces[0].start, 0)
    for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i].start, pieces[i - 1].end)
    assert.equal(pieces.at(-1).end, props.geometry.attributes.position.count)
    for (const set of [props.hats, props.rings]) {
      const sizes = set.map(p => p.end - p.start)
      assert.ok(sizes.every(s => s === sizes[0] && s > 0))
    }
    hoop.dispose()
    card.dispose()
    outdoor.dispose()
    room.dispose()
    props.geometry.dispose()
  }
})

/** 简易 localStorage：让本地钱包 / 档案在 node 里可读写，便于核对奖券入账。 */
function installStorage() {
  const store = new Map()
  const prev = globalThis.localStorage
  globalThis.localStorage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  }
  return () => {
    if (prev === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prev
  }
}

function mountAt(tier, ride) {
  const mat = new MeshBasicMaterial(), player = { x: 222, z: 66 }, extra = []
  const m = mod.mount({ tier, player, extra, blocked: () => false, toon: { slot: () => mat, make: () => mat }, ride: () => ride })
  return { m, mat, player, extra }
}

test('挂载：平时只画场外；距离裁剪；场外无 F 互动；释放干净', () => {
  for (const tier of ['mobile', 'desktop']) {
    const ride = { id: null, stage: 'idle', slot: -1 }
    const { m, mat, player, extra } = mountAt(tier, ride)
    assert.equal(m.group.children.length, 3)
    const [outdoor, room3d, showGroup] = m.group.children
    m.step(1 / 30, 0)
    assert.equal(outdoor.visible, true)
    assert.equal(room3d.visible, false, '不在演出段时大厅隐藏')
    assert.equal(showGroup.visible, false, '不在演出段时演出隐藏')
    assert.equal(m.hud(), null)
    assert.equal(m.busy(), false)
    assert.equal(m.interact(), false)
    assert.equal(m.keys(), null)
    assert.equal(m.group.userData.exitHook.kind, 'photo')
    assert.equal(extra.length, 1)
    player.x += 50
    m.step(0, 0)
    assert.equal(m.group.visible, tier === 'desktop')
    player.x += 30
    m.step(0, 0)
    assert.equal(m.group.visible, false)
    m.dispose()
    assert.equal(extra.length, 0)
    assert.equal(m.group.children.length, 0)
    mat.dispose()
  }
})

/** 仲裁器假键：node 里没有 KeyboardEvent。 */
const key = (code, repeat = false) => ({ code, repeat, target: null, preventDefault() {} })

test('五个戏法整场：1–5 押帽、F 喊停、空格按住穿环，五关全成 +8 券 + 成就；下一场不操作 0 券；landed 即让出', () => {
  const restore = installStorage()
  const realNow = Date.now
  Date.now = () => 1234560000
  try {
    const seed = Math.floor(Date.now() / 10000)
    const dPlan = createDovePlan(seed), cPlan = createCardPlan(seed), fPlan = createFloatPlan(seed)
    const ride = { id: 'west.castle', stage: 'ride', slot: 12 }
    const { m, mat } = mountAt('desktop', ride)
    const [outdoor, room3d, showGroup] = m.group.children
    const dt = 1 / 30
    const float = act('float')
    const play = input => {
      let clock = 0, t = 0, held = false
      const pressed = new Set(), sawKeys = new Set()
      const mirror = createFloatState()
      let shouted = false
      while (clock < showSeconds - 0.05) {
        const b = beat(clock)
        const k = m.keys()?.[0]?.k
        if (k) sawKeys.add(`${b.act}:${k}`)
        if (input && b.act === 'dove') {
          const d = doveBeat(b.local)
          if (d.phase === 'guess' && !pressed.has(d.round)) {
            pressed.add(d.round)
            // 先用 F 轮换押一顶错的，再用数字键改押答案
            assert.equal(m.interact(), true)
            const a = doveAnswer(dPlan, d.round)
            assert.equal(mldKeys.down(key(`Digit${a + 1}`)), 'west.castle')
            mldKeys.up(key(`Digit${a + 1}`))
          }
        }
        if (input && b.act === 'card' && !shouted && riffleIndex(b.local) >= 0 && cPlan.faces[riffleIndex(b.local)] === cPlan.target) {
          const i = riffleIndex(b.local)
          if (b.local - riffleAt[i] > 0.05) {
            shouted = true
            assert.equal(m.interact(), true)
          }
        }
        // 穿环：照着环的走向按住 / 松开空格（镜像一份同样的物理推算自己的高度）
        let want = false
        if (input && b.act === 'float') want = mirror.h < hoopH(fPlan, clock + dt - float.from - playFrom + 0.1)
        if (want !== held) {
          if (want) assert.equal(mldKeys.down(key('Space')), 'west.castle')
          else mldKeys.up(key('Space'))
          held = want
        }
        t += dt
        m.step(dt, t)
        clock += dt
        if (beat(clock).act === 'float') stepFloat(mirror, fPlan, clock - float.from, held)
        if (clock > 2 && clock < seatedOut) {
          assert.equal(room3d.visible, true)
          assert.equal(showGroup.visible, true)
          assert.equal(outdoor.visible, false, '坐进大厅时不画场外')
          assert.equal(m.busy(), true)
        }
      }
      if (held) mldKeys.up(key('Space'))
      for (const r of DOVE_ROUNDS.keys()) {
        const n = DOVE_ROUNDS[r].hats
        assert.ok(sawKeys.has(`dove:${Array.from({ length: n }, (_, i) => i + 1).join(' ')}`), `藏鸽第 ${r + 1} 轮底栏给 ${n} 顶`)
      }
      assert.ok(sawKeys.has('card:F') && sawKeys.has('float:空格'))
      return m.takeToast()
    }
    const seatedOut = showSeconds - walkSeconds
    const toast = play(true)
    assert.equal(toast, `魔术城堡 ${TOTAL_ITEMS}/${TOTAL_ITEMS} · +8 券 · 成就「魔术知音」`)
    assert.equal(createLocalLink(globalThis.localStorage).balance(), 8)
    // 散场
    ride.stage = 'landed'
    m.step(dt, 99)
    assert.equal(m.busy(), false, 'landed 必须让出 F')
    assert.equal(m.interact(), false)
    assert.equal(m.keys(), null)
    assert.equal(showGroup.visible, false)
    assert.equal(mldKeys.down(key('Digit1')), null, '散场后数字键不再归城堡')
    // 下一场：不操作
    ride.stage = 'idle'
    m.step(dt, 100)
    ride.stage = 'ride'
    const t2 = play(false)
    assert.match(t2, /魔术城堡 0\/5 · \+0 券$/)
    assert.equal(createLocalLink(globalThis.localStorage).balance(), 8)
    m.reset()
    assert.equal(m.takeToast(), null)
    m.dispose()
    mat.dispose()
  } finally {
    Date.now = realNow
    restore()
  }
})

test('实地图上道具让开入队互动范围，留影亭位于出口闸外', async () => {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { planQueueMazes, mazeObstacles, pathEdgeDist } = await import('../../dress/queue-maze.ts')
  const { planEnclosures, enclosureObstacles } = await import('../../dress/enclosure.ts')
  const { walkable } = await import('../../../collision.ts')
  const lands = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = await Promise.all(lands.map(async land =>
    Object.values(await import(`../../lands/${land}/spec.ts`)).find(s => s?.attractions)))
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery(), edgeDist = pathEdgeDist(paths)
  const mazes = planQueueMazes(attractions, paths, extra)
  const e = planEnclosures({ attractions, extra, mazes, edgeDist, flows: new Map([[mod.id, flow]]) }).get(mod.id)
  assert.deepEqual(e.load, flow.load)
  assert.deepEqual(e.unload, flow.unload)
  const obstacles = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...enclosureObstacles(e)]
  const own = [], mat = new MeshBasicMaterial()
  const m = mod.mount({ tier: 'mobile', player: { x: 0, z: 0 }, extra: own, toon: { slot: () => mat, make: () => mat } })
  for (const o of own) assert.ok(walkable(o.x, o.z, o.r, obstacles))
  const [photo] = own
  const gate = e.gates.find(g => g.kind === 'exit')
  assert.ok((photo.x - gate.x) * Math.sin(gate.yaw) + (photo.z - gate.z) * Math.cos(gate.yaw) > 1)
  for (const [x, z] of e.exitPath) assert.ok(Math.hypot(photo.x - x, photo.z - z) > 1)
  m.dispose()
  mat.dispose()
})
