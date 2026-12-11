// IDOK-644 V2 上下客镜头回归（12-06 统筹验收：过山车下客整屏棕面 / 轰天雷穿棚 / 海盗船·高空飞翔·梦幻旅程被壳挡）。
// 确定性步进（固定 dt，不读墙钟）：合成站台（甲板 D、顶棚、后立面）+ 真 rider（play/ride-flow.ts）+ 真 ride-camera，
// 接线同 flow-session.update（眼位 = rider 位姿；离座段脚下台面 = rider.standY − 站姿眼高）。
// 下客全序列逐帧：① 镜头中心 ≥ 甲板台面 + CAM_GROUND_M；② 镜头 → 人眼线段不穿站台壳（顶棚 / 立面三角）；
// ③ 落地停稳 → 离座交界前后逐帧位移有上限（不瞬移）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { MLD_PARK_Y } from '../contract.ts'
import { CAM_GROUND_M, TriGrid, armReach } from './cam-clear.ts'
import { createRider } from './play/ride-flow.ts'
import { createRideCamera } from './ride-camera.ts'

const DT = 1 / 60
/** 同 flow-session STAND_EYE_M：env.ground = 地面 + 站姿眼高。 */
const STAND_EYE_M = 1.6
/** 甲板台面（离地）与顶棚（离台面）。 */
const D = 1.2
const ROOF = D + 2.5
const Y = MLD_PARK_Y

/** 顶棚板厚（上下两面，闭合板：相机落在板里能判出挡区）。 */
const ROOF_T = 0.3
/** 站台壳：顶棚板（x −5..5、z −10..−3）+ 后立面（z = −10，地面到顶棚）+ 甲板顶面（台面 D，同范围）。 */
function shell() {
  const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d]
  const soup = [
    ...quad([-5, Y + ROOF, -10], [5, Y + ROOF, -10], [5, Y + ROOF, -3], [-5, Y + ROOF, -3]),
    ...quad([-5, Y + ROOF + ROOF_T, -3], [5, Y + ROOF + ROOF_T, -3], [5, Y + ROOF + ROOF_T, -10], [-5, Y + ROOF + ROOF_T, -10]),
    ...quad([-5, Y, -10], [5, Y, -10], [5, Y + ROOF, -10], [-5, Y + ROOF, -10]),
    ...quad([-5, Y + D, -10], [5, Y + D, -10], [5, Y + D, -3], [-5, Y + D, -3]),
  ]
  return TriGrid.fromSoup(Float32Array.from(soup), soup.length / 9)
}

const GEO = {
  queue: [[0, 0], [0, 4], [1.3, 4], [1.3, 8], [0, 8], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [0, -5]],
  exitPath: [[3, -5], [3, 5], [8, 5]],
  exitGate: [3, 3],
  loadY: D,
  // 座位 → 台沿 → 沿台沿横走 → 出口口（都在顶棚下、甲板上）
  unseatPath: () => [[-0.6, -6.6, D], [-0.6, -8.2, D], [3, -8.2, D], [3, -5, D]],
}

/** 座位：甲板上 (−1, −7.5)，坐姿眼高 = 台面 + 1.1。 */
const seat = { x: -1, y: D + 1.1, z: -7.5, yaw: -Math.PI / 2 }

/** 相邻两帧镜头位移上限（m）：离座收臂 / 转到人身后都是平滑过渡，超过这个就是瞬移。 */
const JUMP_M = 0.5
/**
 * 起身头 0.1 s（6 帧）的单帧上限：这里允许两种设计内的一步到位——
 * ① 落地时玩家把吊臂拖到台面以下（乘坐 / 停稳段环绕只认地形口径，不认站台甲板，V1 起如此），起身第一帧台面下限生效抬上来；
 * ② 臂从 orbitM 收到 3.2 m 途中扫进挡区（顶棚檐口），BoomSmoother 当帧越到挡区前沿（同跟拍，不停在壳里）。
 */
const KICK_JUMP_M = 1.5
const KICK_FRAMES = 6

/**
 * 跑一趟：ride 段切环绕（同验收脚本按 C；toggleAt = 'unseating' 则离座第一帧才切），离座全程逐帧记镜头与眼位。
 * yaw / pitch = 玩家此刻拖到的吊臂角（每帧写回，模拟一直按着拖）；yaw = null = 不拖，镜头自己吊到人身后。
 */
function run({ yaw, pitch, toggleAt = 'ride', zeroDtEvery = 0, recenterAt = -1 }) {
  const grid = shell()
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 200)
  const player = {
    yaw: yaw ?? 0,
    pitch: 0,
    cameraFloor: () => Y + CAM_GROUND_M,
    rideArm: (q, out, walk) => armReach(q, null, grid, out, walk ? () => Y + CAM_GROUND_M : null),
  }
  const cam = createRideCamera(camera, player)
  const r = createRider(GEO, {
    rideS: 4,
    auto: false,
    onEvent: ev => {
      // 首选角接线同 flow-session：离座走线 / 台面段（standY 有限）= 人的走向
      if (ev === 'seat') cam.enter({ mode: 'first', eyeY: 0, orbitM: 6, orbitYaw: () => (Number.isFinite(r.standY) ? r.pose.yaw : null) })
      if (ev === 'platform') cam.exit()
    },
  })
  const env = {
    moving: null,
    now: 0,
    ground: () => STAND_EYE_M,
    seat(out) {
      Object.assign(out, seat)
      return true
    },
  }
  r.join({ x: 0.4, y: STAND_EYE_M, z: 12, yaw: 0.3 }, 0)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const prev = new THREE.Vector3()
  let fresh = true
  const frames = []
  /** 落地停稳末段 + 离座全程的镜头位置（查瞬移）。 */
  const trail = []
  /** 零步长帧把镜头挪了的地方（应为空）。 */
  const zeros = []
  let uf = 0
  for (let i = 0; i < 200 / DT; i++) {
    env.now += DT
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(0)
    if (r.stage === 'load' && r.stageT > 0.5) r.seat(env)
    if (r.stage === 'landed' && r.stageT > 0.5) r.unseat(env)
    r.step(DT, env)
    const st = r.stage
    if (st === toggleAt && cam.mode === 'first') cam.toggle()
    // 回正之后松手（不再按住拖）
    if (cam.mode === 'orbit' && yaw !== null && !(recenterAt >= 0 && uf > recenterAt)) {
      player.yaw = yaw
      player.pitch = pitch
    }
    const riding = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
    if (riding) {
      const p = r.pose
      if (fresh) {
        prev.set(p.x, p.y, p.z)
        fresh = false
      }
      eye.set(p.x, p.y, p.z)
      fwd.set(0, 0, 0)
      if (st !== 'unseating') fwd.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw))
      if (fwd.lengthSq() < 1e-8) fwd.subVectors(eye, prev)
      prev.copy(eye)
      const stand = r.standY
      const feet = Number.isFinite(stand) ? stand - STAND_EYE_M : undefined
      // 离座中途回正（R 键）：方位角当帧换向
      if (st === 'unseating' && uf === recenterAt) cam.recenter()
      cam.frame(DT, eye, fwd, feet)
      const pos = camera.position.clone()
      if (st === 'unseating') {
        frames.push({ cam: pos, eye: new THREE.Vector3(p.x, p.y + Y, p.z) })
        // 零步长帧（flow-session.update(0)）：收臂途中同一眼位再调一次，镜头不该动
        if (zeroDtEvery > 0 && uf > 0 && uf % zeroDtEvery === 0) {
          cam.frame(0, eye, fwd, feet)
          const d0 = camera.position.distanceTo(pos)
          if (d0 > 1e-6) zeros.push(`#${uf} ${d0.toFixed(4)} m`)
        }
        uf++
      }
      if (st === 'landed' || st === 'unseating') trail.push(pos)
    }
    if (st === 'idle') break
  }
  return { frames, grid, trail: trail.slice(-frames.length - 30), kick: 30, turn: recenterAt >= 0 ? 30 + recenterAt : -1, zeros }
}

/** 镜头 → 眼位线段第一次碰壳的位置（null = 不穿）。 */
function pierce(grid, from, to) {
  const d = new THREE.Vector3().subVectors(to, from)
  const len = d.length()
  if (len < 1e-6) return null
  d.divideScalar(len)
  const t = grid.raycast(from.x, from.y, from.z, d.x, d.y, d.z, len - 1e-4)
  return t === Infinity ? null : t
}

const CASES = [
  { name: '吊臂朝顶棚外沿（默认俯角）', yaw: 0, pitch: -0.28 },
  { name: '吊臂朝后立面', yaw: Math.PI, pitch: -0.28 },
  { name: '拖成仰视（相机低于眼位）', yaw: Math.PI / 2, pitch: 0.3 },
  { name: '不拖：镜头自己吊到人身后', yaw: null, pitch: null },
  { name: '离座第一帧才切环绕（棚下落臂）', yaw: null, pitch: null, toggleAt: 'unseating' },
  { name: '收臂途中夹零步长帧（update(0)）', yaw: null, pitch: null, zeroDtEvery: 3 },
  { name: '拖到棚外后离座中途回正（R）', yaw: 0, pitch: -0.28, recenterAt: 20 },
]

for (const c of CASES) {
  test(`离座全序列逐帧：镜头 ≥ 甲板台面 + ${CAM_GROUND_M} m、镜头到人不穿站台壳 —— ${c.name}`, () => {
    const { frames, grid, trail, kick, turn, zeros } = run(c)
    assert.ok(frames.length > 60, `离座帧数 ${frames.length}`)
    const low = []
    const hit = []
    frames.forEach((f, i) => {
      // 台面下限按合成几何算（离座全程在甲板 D 上：起身段也站在甲板，不拿位姿推）
      const floor = Y + D + CAM_GROUND_M - 1e-6
      if (f.cam.y < floor) low.push(`#${i} cam.y=${(f.cam.y - Y).toFixed(3)} < ${(floor - Y).toFixed(3)}`)
      const t = pierce(grid, f.eye, f.cam)
      if (t !== null) hit.push(`#${i} 穿壳 @${t.toFixed(2)} m cam=(${f.cam.x.toFixed(2)}, ${(f.cam.y - Y).toFixed(2)}, ${f.cam.z.toFixed(2)})`)
    })
    assert.deepEqual(low.slice(0, 4), [], `低于台面 ${low.length}/${frames.length} 帧`)
    assert.deepEqual(hit.slice(0, 4), [], `穿壳 ${hit.length}/${frames.length} 帧`)
    // 切环绕那一帧之后才算（切镜头本身是 0.7 s 过渡，起点是第一视角）
    const jumps = []
    for (let i = 1; i < trail.length; i++) {
      // 回正那一帧是玩家按键当帧换向（设计内），只查它前后
      if (i === turn) continue
      const m = trail[i].distanceTo(trail[i - 1])
      const lim = i >= kick && i < kick + KICK_FRAMES ? KICK_JUMP_M : JUMP_M
      if (m > lim) jumps.push(`#${i} ${m.toFixed(2)} m > ${lim}`)
    }
    assert.deepEqual(jumps.slice(0, 4), [], `瞬移 ${jumps.length}/${trail.length} 帧`)
    assert.deepEqual(zeros.slice(0, 4), [], `零步长帧挪了镜头 ${zeros.length} 处`)
  })
}

test('离座镜头逐帧确定：同输入两次跑逐位一致（不读墙钟）', () => {
  const a = run(CASES[0]).frames
  const b = run(CASES[0]).frames
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) assert.ok(a[i].cam.equals(b[i].cam), `#${i}`)
})
