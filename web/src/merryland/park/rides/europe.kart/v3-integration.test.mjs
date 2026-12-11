// D式漂移插件总装集成测试（index.ts，12-10 自查重做后）：
// 验证 mount / step / 热替换 mld-europe-karts / 乘坐全流程 / dispose 100% 还原 + sim-board 源码契约；
// 另锁死 12-10 自查删掉的 V3 外壳不再挂回来（俱乐部 / 币 / 战报 / 发光贴片 / 展台 / 粒子 / 英雄驾驶舱），镜头默认车后跟拍、2 圈。
import { register } from 'node:module'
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

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'

const { default: kartMod } = await import('./index.ts')
const { createToonSet } = await import('../../style/toon.ts')
const { kartHelm } = await import('./helm.ts')
const { rideMovingHook } = await import('../../play/ride-flow.ts')
const { RACE_LAPS } = await import('./race.ts')
const { ORBIT_TRAIL } = await import('../../ride-camera.ts')

test('12-10 自查：V3 外壳不再引用；默认车后跟拍、停稳 3 s 离座、比赛 2 圈', () => {
  // 去掉注释再查（头注释里会写「删了哪些」）
  const idx = readFileSync(new URL('./index.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const m of ['career', 'club-ui', 'poster', 'vfx', 'hero-rig']) assert.ok(!idx.includes(`from './${m}.ts'`), `index.ts 又引用了 ${m}.ts`)
  for (const f of ['createTrackAtmosphere', 'createTrophyShowcase', 'grantTickets', 'captureWebglFrame']) assert.ok(!idx.includes(f), `index.ts 又用了 ${f}`)
  assert.ok(!/释放氮气|D-MAX|KM\/H|排位赛|大奖赛冠军/.test(idx), 'index.ts 又出现黑话文案')
  const cam = kartMod.flow.camera
  assert.equal(cam.mode, 'orbit')
  assert.ok(Number.isNaN(cam.orbitYaw(0, 0)) && Number.isNaN(ORBIT_TRAIL))
  assert.equal(kartMod.flow.autoUnseatS, 3)
  assert.equal(RACE_LAPS, 2)
})

test('sim-board.test.mjs 四条源码契约正则在 index.ts 中原样成立', () => {
  const idx = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
  assert.match(idx, /const npc = createKartNpcHook\(seats\)/)
  assert.match(idx, /const res = live \? race\.pose\(k, t, out, v1u\) : null\n\s+npc\.log\(k, t, v1u, res\)/)
  assert.match(idx, /kartHelm\.pose = helmPose\n\s+rideMovingHook\.set\(RIDE_ID, npc\.moving\)/)
  assert.match(idx, /if \(rideMovingHook\.get\(RIDE_ID\) === npc\.moving\) rideMovingHook\.delete\(RIDE_ID\)/)
})

test('全目录 europe.kart/*.ts 严守 no-blocky 红线（无 skin 标识符 / 无 OctahedronGeometry / 无禁用肤色 hex）', async () => {
  const { readdirSync } = await import('node:fs')
  const dir = new URL('./', import.meta.url)
  const files = readdirSync(dir).filter(f => f.endsWith('.ts'))
  const skinHex = /0x(?:e0b48f|e8b894|f3d7bf|e9c3a1|dcb08a|c99772|a97b58|e6c2a0|f3d2b4|e8b48a|f0c8a0)\b/i
  for (const f of files) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
    assert.ok(!/\bOctahedronGeometry\b/.test(src), `${f} 命中 OctahedronGeometry`)
    assert.ok(!skinHex.test(src), `${f} 命中禁用肤色 hex`)
    assert.ok(!/\b[A-Za-z_$][\w$]*skin[\w$]*\b/i.test(src), `${f} 含 skin 标识符`)
  }
})

test('index.ts 挂载、热替换 mld-europe-karts、step 步进、乘坐与 dispose 100% 还原', () => {
  for (const tier of ['desktop', 'mobile']) {
    const toon = createToonSet(tier)
    const root = new THREE.Group()
    const modsGroup = new THREE.Group()
    root.add(modsGroup)

    // 模拟 lands/europe/karts.ts 的旧方块车 InstancedMesh
    const legacyRig = new THREE.Group()
    legacyRig.name = 'mld-europe-karts'
    const origBodyGeo = new THREE.BoxGeometry(1, 0.5, 2)
    const origLightGeo = new THREE.BoxGeometry(0.4, 0.1, 0.1)
    const bodyMesh = new THREE.InstancedMesh(origBodyGeo, toon.slot('toon'), 10)
    bodyMesh.name = 'mld-europe-karts-body'
    const lightsMesh = new THREE.InstancedMesh(origLightGeo, toon.slot('night'), 10)
    lightsMesh.name = 'mld-europe-karts-lights'
    const c = new THREE.Color(0xd8262a)
    for (let i = 0; i < 10; i++) bodyMesh.setColorAt(i, c)
    legacyRig.add(bodyMesh, lightsMesh)
    root.add(legacyRig)

    const extra = [
      // 模拟框架出口闸两根 r=0.12 柱
      { kind: 'circle', x: 11.4, z: -7.7, r: 0.12, label: 'flow:europe.kart' },
      { kind: 'circle', x: 13.0, z: -7.7, r: 0.12, label: 'flow:europe.kart' },
      // 模拟牌坊双柱
      { kind: 'box', x: 7.0, z: -13.4, hw: 0.25, hd: 0.25, label: 'queue:europe.kart' },
      { kind: 'box', x: 9.2, z: -13.4, hw: 0.25, hd: 0.25, label: 'queue:europe.kart' },
    ]
    let stage = 'idle'
    const player = { x: 12.2, z: -9.5, walkTo() {}, stopWalk() {} }
    const inst = kartMod.mount({
      toon,
      tier,
      player,
      agents: [],
      paths: null,
      extra,
      blocked: () => false,
      ride: () => ({ id: stage === 'idle' ? null : 'europe.kart', stage, slot: 0 }),
    })
    assert.ok(inst.group)
    modsGroup.add(inst.group)

    // 步进前几帧：热替换生效且不崩溃
    inst.step(1 / 60, 0.1, 0)
    assert.notEqual(bodyMesh.geometry, origBodyGeo, `${tier} 未热替换高精车身`)
    assert.notEqual(lightsMesh.geometry, origLightGeo, `${tier} 未热替换高精车灯`)
    const st = inst.group.userData.raceState()
    assert.equal(st.patched, true)
    // 组里只剩：静态陈设 1 + 计时牌 1 + 胎印 1（没有展台 / 光带 / 粒子 / 驾驶舱）
    assert.ok(inst.group.children.length <= 3, `${tier} 组里多了 ${inst.group.children.map(o => o.name).join(',')}`)
    assert.ok(inst.group.userData.budget.dc <= 1)
    // 不在乘坐段：没有底栏 / 提示（彩蛋灯柱离玩家远时）
    assert.equal(inst.keys(), null)

    // 进入乘坐段，模拟倒数→开车→漂移→冲刺
    stage = 'ride'
    const out = { x: 0, z: 0, yaw: 0, roll: 0 }
    for (let i = 1; i <= 180; i++) {
      const t = 0.1 + i / 30
      inst.axis(i > 80 ? 1 : 0, 1)
      kartHelm.pose?.(0, t, out, Math.max(0, t - 0.5))
      inst.step(1 / 30, t, 0.8)
    }
    // 乘坐段：底栏 4 键（不含常驻 F）；看灯 / 名次 / 圈在顶中小牌（Node 无 DOM = 不建），底部提示只在开头和漂移时出
    const keys = inst.keys()
    assert.ok(keys && keys.length === 4 && keys.every(k => k.k !== 'F'))
    const rs = inst.group.userData.raceState()
    assert.equal(rs.stage, 'ride')
    assert.ok(rs.view && rs.view.laps === 2)
    const h = inst.hud()
    if (h) assert.ok(!/释放|D-MAX|DRIFT/.test(h.prompt), h.prompt)

    // 远距裁切隐藏
    stage = 'idle'
    player.x = 200
    player.z = 200
    inst.step(1 / 60, 10, 1)
    assert.equal(inst.group.visible, false, `${tier} 超距应隐藏`)

    // dispose 100% 还原原几何、清钩子、清障碍
    inst.dispose()
    assert.equal(bodyMesh.geometry, origBodyGeo, `${tier} dispose 未还原原车身`)
    assert.equal(lightsMesh.geometry, origLightGeo, `${tier} dispose 未还原原车灯`)
    assert.equal(kartHelm.pose, null)
    assert.equal(rideMovingHook.has('europe.kart'), false)
    assert.equal(extra.filter(o => o.label === 'mod:europe.kart').length, 0)
    origBodyGeo.dispose()
    origLightGeo.dispose()
  }
})
