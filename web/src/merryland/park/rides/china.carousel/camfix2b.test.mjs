// 旋转木马（china.carousel）V2-CAMFIX 第二段 B 环绕镜头修复单测：
// 锁定环绕相机全程在柱圈内远离朱红柱、不进镜柱芯/不撞金杆/不进其他骑手身体框、carouselOrbitYaw 确定性与零状态、CAROUSEL_RINGS 与 rides.ts 互锁。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

// rides.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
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

const { carouselSeatSpots } = await import('../../lands/china/rides.ts')
const { carouselState } = await import('../../lands/china/spec.ts')

let cam = null
try {
  cam = await import('./cam.ts')
} catch {}

const ORBIT_PITCH = 0.28
const OLD_ORBIT_M = 6
const DECK_R = 7.0
const MAX_CAM_R = DECK_R - 0.5
const MIN_CAM_R = 2.5
const MIN_PILLAR_DIST = 1.5
const MIN_POLE_DIST = 0.25
const RIDER_BODY_R = 0.35
const RIDER_HEAD_CLEAR = 0.3
const HORSE_EYE_Y = 1.52 + 0.32 + 0.8
const STAND_EYE_Y = 0.45 + 0.16 + 1.6
const PILLAR_R = 7.8
const PILLAR_COUNT = 8
const POLE_FWD_OFFSET = 0.14
const SLOTS = 40
const T_START = 10
const T_STEP = 0.25
const T_STEPS = 320 // t ∈ [10, 90)，步长 0.25 s

const FALLBACK_RINGS = {
  desk: [[3.3, 6], [4.75, 8], [6.15, 10]],
  mobile: [[5.6, 10]],
}

const TIERS = [
  { name: '桌面', mobile: false },
  { name: '移动', mobile: true },
]

const PILLARS = Array.from({ length: PILLAR_COUNT }, (_, i) => {
  const a = Math.PI / 8 + (i * Math.PI) / 4
  return { i, x: PILLAR_R * Math.sin(a), z: PILLAR_R * Math.cos(a) }
})

const RIDE_SAMPLES = Array.from({ length: T_STEPS }, (_, step) => {
  const t = T_START + step * T_STEP
  return { t, angle: carouselState(t).angle }
})

const T0_ANGLE = carouselState(T_START).angle

function getTierSpots(mobile) {
  const rings = cam ? cam.CAROUSEL_RINGS : FALLBACK_RINGS
  return mobile ? carouselSeatSpots(rings.mobile, false) : carouselSeatSpots(rings.desk, true)
}

function getOrbitParams() {
  const orbitM = cam ? cam.CAROUSEL_ORBIT_M : OLD_ORBIT_M
  return {
    orbitM,
    h: orbitM * Math.cos(ORBIT_PITCH),
    dy: orbitM * Math.sin(ORBIT_PITCH),
  }
}

function getOrbitYaw(slot, t, sp) {
  if (cam) return cam.carouselOrbitYaw(slot, t)
  // 改前口径：无首选角，yaw 固定在上座时刻 t0=10 骑手身后（-fwd 方向）
  const A0 = T0_ANGLE + sp.a
  return Math.atan2(-Math.cos(A0), Math.sin(A0))
}

test('环绕相机全程在柱圈内、离朱红柱 ≥ 1.5 m（改前出盘擦柱失败、改后两档通过）', () => {
  // 未 mount 先读：惰性建桌面表（本文件第一次调用 cam，先于任何 setCarouselCamTier）
  if (cam) {
    const lazy = cam.carouselOrbitYaw(0, 10)
    assert.ok(typeof lazy === 'number' && Number.isFinite(lazy), `惰性建表后 carouselOrbitYaw(0, 10) 应为有限数，实际=${String(lazy)}`)
  }
  const { h } = getOrbitParams()

  for (const tier of TIERS) {
    if (cam) cam.setCarouselCamTier(tier.mobile)
    const spots = getTierSpots(tier.mobile)

    let worstR = { val: -Infinity, slot: -1, t: -1 }
    let worstPillar = { val: Infinity, slot: -1, t: -1, pillar: -1, camR: -1 }

    for (let slot = 0; slot < SLOTS; slot++) {
      const sp = spots[slot % spots.length]
      const riderR = sp.r + (sp.horse ? 0.15 : 0)

      for (let step = 0; step < RIDE_SAMPLES.length; step++) {
        const { t, angle } = RIDE_SAMPLES[step]
        const A = angle + sp.a
        // 眼位与座位回调同式：马上外移 0.15、沿前进方向后退 0.28
        const back = sp.horse ? 0.28 : 0
        const ex = riderR * Math.sin(A) - back * Math.cos(A)
        const ez = riderR * Math.cos(A) + back * Math.sin(A)
        const p = getOrbitYaw(slot, t, sp)
        assert.ok(
          typeof p === 'number' && Number.isFinite(p),
          `[${tier.name}] slot=${slot} t=${t} 返回非法 yaw=${String(p)}`
        )

        const cx = ex + Math.sin(p) * h
        const cz = ez + Math.cos(p) * h
        const camR = Math.hypot(cx, cz)

        if (camR > worstR.val) worstR = { val: camR, slot, t }

        for (let pi = 0; pi < PILLARS.length; pi++) {
          const pillar = PILLARS[pi]
          const dist = Math.hypot(cx - pillar.x, cz - pillar.z)
          if (dist < worstPillar.val) {
            worstPillar = { val: dist, slot, t, pillar: pillar.i, camR }
          }
        }
      }
    }

    assert.ok(
      worstR.val <= MAX_CAM_R,
      `[${tier.name}] 相机水平落点超出柱圈内安全半径：slot=${worstR.slot} t=${worstR.t} 实际 r=${worstR.val.toFixed(3)} m > 上限 ${MAX_CAM_R.toFixed(2)} m（最近朱红柱 ${worstPillar.val.toFixed(3)} m @ slot=${worstPillar.slot} t=${worstPillar.t}）`
    )
    assert.ok(
      worstPillar.val >= MIN_PILLAR_DIST,
      `[${tier.name}] 相机距朱红柱过近：slot=${worstPillar.slot} t=${worstPillar.t} 柱#${worstPillar.pillar} 实际距离=${worstPillar.val.toFixed(3)} m < 下限 ${MIN_PILLAR_DIST.toFixed(2)} m（camR=${worstPillar.camR.toFixed(3)} m）`
    )
  }
})

test('相机不进镜柱芯、不撞金杆、不进别的骑手身体框（桌面与移动两档）', () => {
  const { h, dy } = getOrbitParams()

  for (const tier of TIERS) {
    if (cam) cam.setCarouselCamTier(tier.mobile)
    const spots = getTierSpots(tier.mobile)
    const horses = spots.filter((sp) => sp.horse)

    let worstMinR = { val: Infinity, slot: -1, t: -1 }
    let worstPole = { val: Infinity, slot: -1, t: -1, poleIdx: -1 }
    let worstBody = null

    for (let step = 0; step < RIDE_SAMPLES.length; step++) {
      const { t, angle } = RIDE_SAMPLES[step]

      const riders = new Array(SLOTS)
      for (let s = 0; s < SLOTS; s++) {
        const sp = spots[s % spots.length]
        const A = angle + sp.a
        const R = sp.r + (sp.horse ? 0.15 : 0)
        const back = sp.horse ? 0.28 : 0
        riders[s] = {
          sp,
          x: R * Math.sin(A) - back * Math.cos(A),
          y: sp.horse ? HORSE_EYE_Y : STAND_EYE_Y,
          z: R * Math.cos(A) + back * Math.sin(A),
        }
      }

      const poles = new Array(horses.length)
      for (let j = 0; j < horses.length; j++) {
        const horse = horses[j]
        const A = horse.a + angle
        const sa = Math.sin(A)
        const ca = Math.cos(A)
        poles[j] = {
          x: sa * horse.r + ca * POLE_FWD_OFFSET,
          z: ca * horse.r - sa * POLE_FWD_OFFSET,
        }
      }

      for (let slot = 0; slot < SLOTS; slot++) {
        const self = riders[slot]
        const p = getOrbitYaw(slot, t, self.sp)
        assert.ok(
          typeof p === 'number' && Number.isFinite(p),
          `[${tier.name}] slot=${slot} t=${t} 返回非法 yaw=${String(p)}`
        )

        const cx = self.x + Math.sin(p) * h
        const cz = self.z + Math.cos(p) * h
        const cy = self.y + dy
        const camR = Math.hypot(cx, cz)

        if (camR < worstMinR.val) worstMinR = { val: camR, slot, t }

        for (let j = 0; j < poles.length; j++) {
          const dist = Math.hypot(cx - poles[j].x, cz - poles[j].z)
          if (dist < worstPole.val) worstPole = { val: dist, slot, t, poleIdx: j }
        }

        for (let other = 0; other < SLOTS; other++) {
          if (other === slot) continue
          const ro = riders[other]
          const dx = cx - ro.x
          const dz = cz - ro.z
          if (dx * dx + dz * dz < RIDER_BODY_R * RIDER_BODY_R) {
            const minClearY = ro.y + RIDER_HEAD_CLEAR
            const margin = cy - minClearY
            if (margin <= 0 && (!worstBody || margin < worstBody.margin)) {
              worstBody = {
                slot,
                other,
                t,
                dist: Math.hypot(dx, dz),
                cy,
                otherY: ro.y,
                minClearY,
                margin,
              }
            }
          }
        }
      }
    }

    assert.ok(
      worstMinR.val >= MIN_CAM_R,
      `[${tier.name}] 相机侵入镜柱芯禁区：slot=${worstMinR.slot} t=${worstMinR.t} 实际 r=${worstMinR.val.toFixed(3)} m < 下限 ${MIN_CAM_R.toFixed(2)} m`
    )
    assert.ok(
      worstPole.val >= MIN_POLE_DIST,
      `[${tier.name}] 相机距金杆过近：slot=${worstPole.slot} t=${worstPole.t} 金杆#${worstPole.poleIdx} 实际水平距离=${worstPole.val.toFixed(3)} m < 下限 ${MIN_POLE_DIST.toFixed(2)} m`
    )
    assert.strictEqual(
      worstBody,
      null,
      worstBody
        ? `[${tier.name}] 相机侵入其他骑手身体框：slot=${worstBody.slot} 撞到 other=${worstBody.other} @ t=${worstBody.t} 水平距离=${worstBody.dist.toFixed(3)} m (<${RIDER_BODY_R} m) 且相机高=${worstBody.cy.toFixed(3)} m ≤ 对方眼高+0.3=${worstBody.minClearY.toFixed(3)} m`
        : ''
    )
  }
})

test('carouselOrbitYaw 确定性、零状态、边界输入与切档切换座表', () => {
  if (!cam) assert.fail('改前无 carouselOrbitYaw')

  const samplePairs = [
    [0, 10],
    [7, 24.5],
    [18, 40],
    [29, 63.25],
    [39, 89.75],
  ]
  const nonFiniteTimes = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]
  const weirdSlots = [-1, -100, 0.4, 3.9, 40, 48, 999, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]

  for (const tier of TIERS) {
    cam.setCarouselCamTier(tier.mobile)

    for (const [slot, t] of samplePairs) {
      const y1 = cam.carouselOrbitYaw(slot, t)
      const y2 = cam.carouselOrbitYaw(slot, t)
      assert.ok(
        typeof y1 === 'number' && Number.isFinite(y1),
        `[${tier.name}] slot=${slot} t=${t} 应返回有限数，实际=${String(y1)}`
      )
      assert.strictEqual(
        y1,
        y2,
        `[${tier.name}] 同 (slot=${slot}, t=${t}) 连调两次结果须严格相等，实际 y1=${y1} y2=${y2}`
      )
      // 插入其他 (slot, t) 调用后再回查，验证零内部状态
      cam.carouselOrbitYaw((slot + 13) % SLOTS, t + 17.5)
      const y3 = cam.carouselOrbitYaw(slot, t)
      assert.strictEqual(
        y3,
        y1,
        `[${tier.name}] 插入其他调用后 (slot=${slot}, t=${t}) 结果漂移，原=${y1} 现=${y3}`
      )
    }

    for (const badT of nonFiniteTimes) {
      const res = cam.carouselOrbitYaw(0, badT)
      assert.strictEqual(
        res,
        null,
        `[${tier.name}] 非有限时间 t=${String(badT)} 应返回 null，实际=${String(res)}`
      )
    }

    for (const badSlot of weirdSlots) {
      let y = null
      assert.doesNotThrow(() => {
        y = cam.carouselOrbitYaw(badSlot, 40)
      }, `[${tier.name}] 异常 slot=${String(badSlot)} 不应抛错`)
      assert.ok(
        typeof y === 'number' && Number.isFinite(y),
        `[${tier.name}] 异常 slot=${String(badSlot)} 应返回有限数，实际=${String(y)}`
      )
    }
  }

  // 切档验证：桌面（三圈 48 座）与移动（一圈 40 座）在 t=40 按各自座表计算
  cam.setCarouselCamTier(false)
  const deskYaws = Array.from({ length: SLOTS }, (_, slot) => cam.carouselOrbitYaw(slot, 40))
  const deskSlot40 = cam.carouselOrbitYaw(40, 40)

  cam.setCarouselCamTier(true)
  const mobileYaws = Array.from({ length: SLOTS }, (_, slot) => cam.carouselOrbitYaw(slot, 40))
  const mobileSlot40 = cam.carouselOrbitYaw(40, 40)

  let diffCount = 0
  for (let slot = 0; slot < SLOTS; slot++) {
    if (deskYaws[slot] !== mobileYaws[slot]) diffCount++
  }
  assert.ok(
    diffCount > 0,
    `切档（桌面→移动）在 t=40 时 0..39 号位须按新座表变化，实际差异座位数=${diffCount}`
  )
  for (const slot of [10, 18, 20]) {
    assert.notStrictEqual(
      deskYaws[slot],
      mobileYaws[slot],
      `切档后 slot=${slot} 在 t=40 的 yaw 应随新座表改变，实际 desk=${deskYaws[slot]} mobile=${mobileYaws[slot]}`
    )
  }
  assert.notStrictEqual(
    deskSlot40,
    mobileSlot40,
    `切档后 slot=40 在 t=40 的取模结果应随座表长度(48 vs 40)改变，实际 desk=${deskSlot40} mobile=${mobileSlot40}`
  )

  // 校验切档后确实严格吻合移动档座表几何公式（马位 slot 0 计眼位后退 0.28 m，站位 slot 18 无后退）
  const mobileSpots = carouselSeatSpots(cam.CAROUSEL_RINGS.mobile, false)
  for (const k of [0, 18]) {
    const sp = mobileSpots[k]
    const r = sp.r + (sp.horse ? 0.15 : 0)
    const back = sp.horse ? 0.28 : 0
    const sk = cam.carouselSkew(Math.hypot(r, back))
    const a = carouselState(40).angle + sp.a - Math.atan2(back, r)
    const expected = Math.atan2(
      -Math.sin(a) * Math.cos(sk) + Math.cos(a) * Math.sin(sk),
      -Math.cos(a) * Math.cos(sk) - Math.sin(a) * Math.sin(sk)
    )
    assert.ok(
      Math.abs(mobileYaws[k] - expected) < 1e-12,
      `移动档 slot=${k}（${sp.horse ? '马位' : '站位'}）t=40 yaw 与移动座表推导不一致，实际=${mobileYaws[k]} 期望=${expected}`
    )
  }

  // 切回桌面档须严格复原
  cam.setCarouselCamTier(false)
  const restoredDesk18 = cam.carouselOrbitYaw(18, 40)
  assert.strictEqual(
    restoredDesk18,
    deskYaws[18],
    `切回桌面档后 slot=18 t=40 yaw 应恢复原值，实际=${restoredDesk18} 期望=${deskYaws[18]}`
  )
})

test('CAROUSEL_RINGS 与 lands/china/rides.ts 摆马 rings 互锁', () => {
  if (!cam) assert.fail('改前无 CAROUSEL_RINGS')

  const ridesUrl = new URL('../../lands/china/rides.ts', import.meta.url)
  const src = readFileSync(ridesUrl, 'utf8')
  const ringsRe =
    /const\s+rings(?:\s*:[^=]+)?\s*=\s*D\s*\?\s*(\[\s*(?:\[\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*\]\s*,?\s*)+\])(?:\s+as\s+const)?\s*:\s*(\[\s*(?:\[\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*\]\s*,?\s*)+\])/
  const match = src.match(ringsRe)
  assert.ok(match, '未在 lands/china/rides.ts 中匹配到旋转木马 const rings = D ? ... : ... 定义')

  const parsePairs = (raw) => {
    const out = []
    const pairRe = /\[\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]/g
    let m
    let guard = 0
    while ((m = pairRe.exec(raw)) !== null && guard < 64) {
      guard++
      out.push([Number(m[1]), Number(m[2])])
    }
    return out
  }

  const deskRings = parsePairs(match[1])
  const mobileRings = parsePairs(match[2])
  assert.ok(deskRings.length > 0, `rides.ts 解析到的桌面 rings 为空：raw=${match[1]}`)
  assert.ok(mobileRings.length > 0, `rides.ts 解析到的移动 rings 为空：raw=${match[2]}`)

  assert.deepStrictEqual(
    cam.CAROUSEL_RINGS.desk,
    deskRings,
    `CAROUSEL_RINGS.desk 与 rides.ts 摆马 rings 不一致：cam=${JSON.stringify(cam.CAROUSEL_RINGS.desk)} rides=${JSON.stringify(deskRings)}`
  )
  assert.deepStrictEqual(
    cam.CAROUSEL_RINGS.mobile,
    mobileRings,
    `CAROUSEL_RINGS.mobile 与 rides.ts 摆马 rings 不一致：cam=${JSON.stringify(cam.CAROUSEL_RINGS.mobile)} rides=${JSON.stringify(mobileRings)}`
  )
})
