import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_OBSTACLES, MLD_PLAYER } from '../../contract.ts'
import { insideObstacle, pushOutObstacles, reliefObstacles, walkable } from '../../collision.ts'
import { AtlasOverflowError, packAtlas, validateSignText } from '../atlas/pack.ts'

/** 独立确定性 PRNG（Mulberry32，不依赖 park/build.ts 运行时）。 */
function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle(arr, rnd) {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

function makeSign(key, w, h, text = '桂林乐满地') {
  return {
    key,
    lines: [{ text, script: 'sc' }],
    px: [w, h],
    style: 'gold-frame-plaque',
    lit: true,
    ref: 'test',
  }
}

function assertValidAtlas(rects, signs, W, H) {
  assert.equal(rects.size, signs.length)
  const items = []
  for (const s of signs) {
    const r = rects.get(s.key)
    assert.ok(r, `缺少招牌 ${s.key}`)
    assert.ok(r.u0 >= 0 && r.u1 <= 1 && r.u0 < r.u1, `u 越界: ${s.key}`)
    assert.ok(r.v0 >= 0 && r.v1 <= 1 && r.v0 < r.v1, `v 越界: ${s.key}`)
    assert.ok(Math.abs((r.u1 - r.u0) * W - s.px[0]) < 1e-6, `宽度不符: ${s.key}`)
    assert.ok(Math.abs((r.v1 - r.v0) * H - s.px[1]) < 1e-6, `高度不符: ${s.key}`)
    items.push({ key: s.key, r })
  }
  const eps = 1e-9
  for (let i = 0; i < items.length; i++) {
    const a = items[i].r
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j].r
      const overlap = a.u0 < b.u1 - eps && b.u0 < a.u1 - eps && a.v0 < b.v1 - eps && b.v0 < a.v1 - eps
      assert.equal(overlap, false, `矩形重叠: ${items[i].key} 与 ${items[j].key}`)
    }
  }
}

// ── 招牌图集装箱 ─────────────────────────────────────────────────────────

test('atlas: 确定性 shelf 装箱不重叠、按高降序同高按 key 排序且输入顺序无关', () => {
  const signs = [
    makeSign('china.plaque-b', 256, 128, '欢乐中国城'),
    makeSign('china.plaque-a', 256, 128, '风味楼'),
    makeSign('gate.main', 512, 256, '乐满地主题乐园'),
    makeSign('west.saloon', 320, 192, 'SALOON'),
    makeSign('dream.castle', 384, 256, '梦幻世界'),
    makeSign('pirate.tavern', 192, 160, '海盗村'),
    makeSign('europe.tower', 128, 320, '欧洲区'),
    makeSign('pacific.stage', 240, 128, '南太平洋区'),
    makeSign('mantuoluo.pavilion', 160, 96, '曼佗罗园'),
    makeSign('gate.warn-1', 128, 64, '请勿翻越'),
    makeSign('gate.warn-2', 128, 64, '小心台阶'),
    makeSign('bridge.name', 192, 64, '风雨桥'),
  ]

  const base = packAtlas(signs, [1024, 1024])
  assertValidAtlas(base, signs, 1024, 1024)

  // 同高 256：dream.castle 字典序早于 gate.main，应排在更靠左（或更先分配）的位置
  const rDream = base.get('dream.castle')
  const rGate = base.get('gate.main')
  assert.equal(rDream.v0, rGate.v0)
  assert.ok(rDream.u0 < rGate.u0)

  // 多次打乱与反序，结果逐项严格一致
  const rnd = seeded(202601)
  for (const variant of [[...signs].reverse(), shuffle(signs, rnd), shuffle(signs, rnd), shuffle(signs, rnd)]) {
    const packed = packAtlas(variant, [1024, 1024])
    assert.deepEqual([...packed.entries()], [...base.entries()])
  }
})

test('atlas: 总面积 <= 80% 时装箱成功且不重叠', () => {
  // 场景 A：多档标准招牌精确占 79.88%（1024×1024）
  const tiered = []
  for (let i = 0; i < 4; i++) tiered.push(makeSign(`t.h256.${i}`, 256, 256))
  for (let i = 0; i < 8; i++) tiered.push(makeSign(`t.h128.${i}`, 256, 128))
  for (let i = 0; i < 12; i++) tiered.push(makeSign(`t.h96.${i}`, 256, 96))
  for (let i = 0; i < 3; i++) tiered.push(makeSign(`t.h48.${i}`, 128, 48))
  const areaA = tiered.reduce((acc, s) => acc + s.px[0] * s.px[1], 0)
  assert.ok(areaA / (1024 * 1024) > 0.79 && areaA / (1024 * 1024) <= 0.8)
  assertValidAtlas(packAtlas(tiered, [1024, 1024]), tiered, 1024, 1024)

  // 场景 B：固定种子随机混合招牌（宽 64..256，高 48..160）填充至 ~79.5%–80%（2048×2048）
  const W = 2048
  const H = 2048
  const target = Math.floor(W * H * 0.8)
  const rnd = seeded(90817)
  const mixed = []
  let areaB = 0
  let idx = 0
  while (true) {
    const w = 64 + Math.floor(rnd() * 13) * 16 // 64..256
    const h = 48 + Math.floor(rnd() * 8) * 16  // 48..160
    if (areaB + w * h > target) break
    areaB += w * h
    mixed.push(makeSign(`park.sign-${String(idx++).padStart(3, '0')}`, w, h))
  }
  const ratio = areaB / (W * H)
  assert.ok(ratio >= 0.78 && ratio <= 0.8, `期望填充率在 78%–80%，实得 ${(ratio * 100).toFixed(2)}%`)
  assertValidAtlas(packAtlas(mixed, [W, H]), mixed, W, H)
})

test('atlas: 放不下时抛错并给出缺口面积，重复 key 抛错', () => {
  const over = [
    makeSign('a.1', 256, 256),
    makeSign('a.2', 256, 256),
    makeSign('a.3', 256, 256),
    makeSign('a.4', 256, 256),
    makeSign('a.5', 256, 256),
  ]
  assert.throws(
    () => packAtlas(over, [512, 512]),
    err => {
      assert.ok(err instanceof AtlasOverflowError)
      assert.match(err.message, /缺口面积/)
      assert.equal(err.deficitArea, 512 * 256)
      assert.equal(err.unplacedArea, 256 * 256)
      assert.deepEqual(err.unplacedKeys, ['a.5'])
      return true
    },
  )

  // 单张宽度超图集
  assert.throws(
    () => packAtlas([makeSign('wide.1', 600, 100)], [512, 512]),
    err => {
      assert.ok(err instanceof AtlasOverflowError)
      assert.ok(err.deficitArea > 0)
      assert.equal(err.unplacedArea, 60000)
      return true
    },
  )

  // 重复 key
  assert.throws(() => packAtlas([makeSign('dup.1', 64, 64), makeSign('dup.1', 64, 64)], [256, 256]), /重复/)
})

test('atlas: validateSignText 拒绝自造文案且不误杀正常原型文案', () => {
  const forbidden = [
    '桂林 OL',
    '桂林OL',
    '桂 林 o l',
    '桂林　ＯＬ',
    '桂林-OL 欢迎您',
    '桂林Online',
    '桂林在线',
    'GLOL',
    'glol',
    'g l o l',
    'GL-OL 主题区',
    'ＧＬＯＬ',
    'Guilin OL',
    'GUILINOL',
    'guilin online',
  ]
  for (let i = 0; i < forbidden.length; i++) {
    const list = [makeSign(`bad.${i}`, 128, 64, forbidden[i])]
    assert.throws(() => validateSignText(list), `应拒绝禁用文案: ${forbidden[i]}`)
    assert.throws(() => packAtlas(list, [512, 512]), `packAtlas 应拒绝禁用文案: ${forbidden[i]}`)
  }

  const valid = [
    '桂林乐满地',
    '乐满地主题乐园',
    '欢乐中国城',
    'GUILIN MERRYLAND',
    'BIG LOLLIPOP',
    'GUILIN OLD STREET',
    'GOLD RUSH SALOON',
  ].map((text, i) => makeSign(`ok.${i}`, 128, 64, text))
  assert.doesNotThrow(() => validateSignText(valid))
  assertValidAtlas(packAtlas(valid, [512, 512]), valid, 512, 512)
})

// ── 碰撞 16 m 网格哈希 vs 暴力版对照 ─────────────────────────────────────

function bruteObstaclePush(o, x, z, r) {
  if (o.kind === 'circle') {
    const dx = x - o.x
    const dz = z - o.z
    const d = Math.hypot(dx, dz)
    const min = o.r + r
    if (d >= min) return null
    if (d < 1e-6) return { x: o.x + min, z: o.z }
    return { x: o.x + (dx / d) * min, z: o.z + (dz / d) * min }
  }
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  const dx = x - o.x
  const dz = z - o.z
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  const qx = Math.min(o.hw, Math.max(-o.hw, lx))
  const qz = Math.min(o.hd, Math.max(-o.hd, lz))
  let nx
  let nz
  const ox = lx - qx
  const oz = lz - qz
  const d = Math.hypot(ox, oz)
  if (d > 1e-6) {
    if (d >= r) return null
    nx = qx + (ox / d) * r
    nz = qz + (oz / d) * r
  } else {
    const px = o.hw - Math.abs(lx)
    const pz = o.hd - Math.abs(lz)
    if (px < pz) {
      nx = Math.sign(lx || 1) * (o.hw + r)
      nz = lz
    } else {
      nx = lx
      nz = Math.sign(lz || 1) * (o.hd + r)
    }
  }
  return { x: o.x + nx * c + nz * s, z: o.z - nx * s + nz * c }
}

function brutePushOutObstacles(x, z, r = MLD_PLAYER.radius, extra = []) {
  let px = x
  let pz = z
  for (let pass = 0; pass < 2; pass++) {
    for (const list of [MLD_OBSTACLES, reliefObstacles(), extra]) {
      for (const o of list) {
        const hit = bruteObstaclePush(o, px, pz, r)
        if (hit) {
          px = hit.x
          pz = hit.z
        }
      }
    }
  }
  return { x: px, z: pz }
}

function bruteInsideObstacle(x, z, r = 0, extra = []) {
  for (const list of [MLD_OBSTACLES, reliefObstacles(), extra]) {
    for (const o of list) {
      if (bruteObstaclePush(o, x, z, r)) return o.label
    }
  }
  return null
}

test('collision: 16m 网格哈希与暴力版在 2000 个固定种子随机点上结果一致', () => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const o of MLD_OBSTACLES) {
    const rad = o.kind === 'circle' ? o.r : Math.hypot(o.hw, o.hd)
    if (o.x - rad < minX) minX = o.x - rad
    if (o.x + rad > maxX) maxX = o.x + rad
    if (o.z - rad < minZ) minZ = o.z - rad
    if (o.z + rad > maxZ) maxZ = o.z + rad
  }
  if (!Number.isFinite(minX)) {
    minX = -300
    maxX = 300
    minZ = -300
    maxZ = 300
  } else {
    minX -= 20
    maxX += 20
    minZ -= 20
    maxZ += 20
  }

  const rnd = seeded(20261129)
  const boxKind = MLD_OBSTACLES.find(o => o.kind !== 'circle')?.kind ?? 'box'

  // 构造小 extra（走线性分支）和大 extra（走 WeakMap 缓存的 16 m 网格分支）
  const makeExtra = count => {
    const out = []
    for (let i = 0; i < count; i++) {
      const x = minX + rnd() * (maxX - minX)
      const z = minZ + rnd() * (maxZ - minZ)
      if (i % 3 === 0) {
        out.push({
          kind: boxKind,
          x,
          z,
          hw: 0.6 + rnd() * 4.5,
          hd: 0.6 + rnd() * 4.5,
          rot: rnd() * Math.PI,
          label: `extra-box-${i}`,
        })
      } else {
        out.push({
          kind: 'circle',
          x,
          z,
          r: 0.35 + rnd() * 2.5,
          label: `extra-cir-${i}`,
        })
      }
    }
    return out
  }

  const smallExtra = makeExtra(8)
  const largeExtra = makeExtra(80)

  // 生成 2000 个采样点：1000 全域均匀 + 1000 贴近静态/附加障碍物（重点覆盖边角、内部推出与跨格边界）
  const points = []
  for (let i = 0; i < 1000; i++) {
    points.push([minX + rnd() * (maxX - minX), minZ + rnd() * (maxZ - minZ)])
  }
  const pool = [...MLD_OBSTACLES, ...reliefObstacles(), ...largeExtra]
  for (let i = 0; i < 1000; i++) {
    const o = pool[Math.floor(rnd() * pool.length)]
    points.push([o.x + (rnd() - 0.5) * 24, o.z + (rnd() - 0.5) * 24])
  }

  const r = MLD_PLAYER.radius
  const eps = 1e-12
  for (const extra of [[], smallExtra, largeExtra]) {
    for (let i = 0; i < points.length; i++) {
      const [x, z] = points[i]
      const gotPush = pushOutObstacles(x, z, r, extra)
      const expPush = brutePushOutObstacles(x, z, r, extra)
      assert.ok(
        Math.abs(gotPush.x - expPush.x) <= eps && Math.abs(gotPush.z - expPush.z) <= eps,
        `pushOutObstacles 不一致 (extra=${extra.length}, i=${i}): got=(${gotPush.x},${gotPush.z}) exp=(${expPush.x},${expPush.z})`,
      )

      const gotIn = insideObstacle(x, z, r, extra)
      const expIn = bruteInsideObstacle(x, z, r, extra)
      assert.equal(gotIn, expIn, `insideObstacle 不一致 (extra=${extra.length}, i=${i})`)
    }
  }

  // 超出单格预膨胀半径（r = 3.5 > 1.6）时的多格回退一致性 + walkable 障碍一致
  for (let i = 0; i < 200; i++) {
    const [x, z] = points[1000 + i]
    const gotPush = pushOutObstacles(x, z, 3.5, largeExtra)
    const expPush = brutePushOutObstacles(x, z, 3.5, largeExtra)
    assert.ok(Math.abs(gotPush.x - expPush.x) <= eps && Math.abs(gotPush.z - expPush.z) <= eps)
    assert.equal(insideObstacle(x, z, 3.5, largeExtra), bruteInsideObstacle(x, z, 3.5, largeExtra))
    if (bruteInsideObstacle(x, z, r * 0.92, largeExtra)) {
      assert.equal(walkable(x, z, r, largeExtra), false)
    }
  }
})
