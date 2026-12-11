/**
 * 镭射战船舰队（2 DC · InstancedMesh）：充气碰碰战船，12 艘（手机 10 艘）共用一份几何，instanceColor 区分阵营 / 玩家涂装。
 *
 * - DC 1（hull）：8 瓣深浅相间充气胶圈 + 船斗 + 船头圆罩 + 座椅与阵营色靠背 + 方向盘 + 双联短炮 + 船尾三角旗。
 *   驾驶位上方不放顶棚立柱：第一视角眼位 (0, 1.3, -0.3) 视野开阔，后上方跟拍看得到座位。
 * - DC 2（glow）：炮口两圈 + 尾旗顶灯 + 仪表一条，命中 / 冲刺 / 超载只改这层颜色。
 * - 下层 lands/pacific/boats.ts 的 drawLaserBoat 低模（远景兜底）完整包在本船体内。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { MldTier } from '../../core/types.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { LASER_CAPACITY, LASER_FLEET, LASER_RADIUS, berthAngle, laserHelm, laserRigBridge } from './seat.ts'
import { bgBoatAt, type Battle } from './battle.ts'
import { skinById, type SkinId } from './catalog.ts'

/** NPC 阵营涂装色板（高明度南太平洋鎏金部族色，配合 MldToon 保持青铜/黑曜立体层次，杜绝廉价荧光绿）。 */
const NPC_HULLS = [
  0xe8b848, // 太阳鎏金
  0x3db5a8, // 礁湖孔雀玉
  0xdc6244, // 火山朱砂
  0x4c89c4, // 南洋曜蓝
  0xea9340, // 落日琥珀
  0xe6d6b5, // 象牙贝金
  0xc85a48, // 珊瑚赤铜
  0x48a8ba, // 晴海碧青
] as const

const NPC_GLOWS = [
  0xffe074,
  0x5ef5de,
  0xff884d,
  0x7ed4ff,
  0xffbe5c,
  0xffe8a3,
  0xff9466,
  0x7cf2ff,
] as const

export interface LaserFleetMesh {
  readonly group: THREE.Group
  readonly hullMesh: THREE.InstancedMesh
  readonly glowMesh: THREE.InstancedMesh
  readonly count: number
  readonly tri: number
  /** 每帧同步 12/10 艘战船矩阵与染色。 */
  update(opts: {
    readonly t: number
    readonly night: number
    readonly battle: Battle | null
    readonly poolX: number
    readonly poolZ: number
    readonly playerSlot: number
    readonly playerSkin: SkinId
    readonly boostFlash?: number
  }): void
  dispose(): void
}

/** 平放的圆环（TorusGeometry 原生在 XY 平面，转到 XZ 平面；arc 可截一段弧）。 */
function ring(R: number, tube: number, radial: number, tubular: number, arc = Math.PI * 2): THREE.BufferGeometry {
  return new THREE.TorusGeometry(R, tube, radial, tubular, arc).rotateX(-Math.PI / 2)
}

/** 炮管仰角（cyl 以底面为轴心绕 x 转；π/2 = 平指 +z）：对齐 view.ts 光束起点（船头 1.04 m、左右 ±0.25 m、水面上约 1.08 m）。 */
const GUN_RX = Math.PI / 2.25
const GUN_Y = 0.96
const GUN_Z = 0.52

/**
 * 单艘碰碰战船几何（局部系：原点在水面，+z 船头；全船 z ∈ [-1.07, +1.07]，8 船泊位弦长 2.306 m 不互插）。
 * 白件 0xffffff 吃 instanceColor 阵营色（胶圈 / 船头罩 / 靠背 / 尾旗），浅灰件 = 同色暗一档（船斗、胶圈分瓣），深色件基本不随阵营变。
 * 驾驶位上方全空（第一视角眼位 (0, 1.3, -0.3)），后上方跟拍能看到座位与方向盘。
 */
export function buildHullGeometry(mobile: boolean): THREE.BufferGeometry {
  const b = new Bucket()
  const k = new Kit(b)
  const seg = mobile ? 8 : 12

  const PAINT = 0xffffff
  const PAINT_LO = 0xb4ab9e
  const TUB = 0xd8d0c3
  const RUBBER = 0x2f323a
  const GUN = 0x3a3e47
  const SEAT = 0x46392f
  const BRASS = 0xd2ad62

  // 1. 充气胶圈（外径 1.07）：8 瓣深浅相间，一眼是充气船
  const petals = 8
  const tubular = mobile ? 2 : 3
  for (let i = 0; i < petals; i++) {
    k.geo(i % 2 === 0 ? PAINT : PAINT_LO, ring(0.84, 0.23, mobile ? 6 : 7, tubular, (Math.PI * 2) / petals).rotateY((i / petals) * Math.PI * 2), 0, 0.22, 0)
  }
  // 2. 船斗（侧壁开口，水下不画底）+ 深色舱底
  k.cyl(TUB, 0.74, 0.74, 0.62, seg, 0, -0.08, 0, 0, 0, 0, true)
  k.geo(RUBBER, new THREE.CircleGeometry(0.74, seg).rotateX(-Math.PI / 2), 0, 0.54, 0)

  // 3. 船头圆罩（马达罩兼炮座），压在胶圈前沿
  k.ball(PAINT, 0.42, 0, 0.5, 0.42, mobile ? 8 : 10, mobile ? 5 : 6, 0.62, 1.12, 0.86)

  // 4. 座椅 + 阵营色靠背（后上方跟拍时最显眼的一块）
  k.box(SEAT, 0.52, 0.16, 0.4, 0, 0.64, -0.3)
  k.box(PAINT, 0.64, 0.5, 0.14, 0, 0.94, -0.56, 0, -0.18, 0)

  // 5. 方向盘 + 转向柱
  if (!mobile) {
    k.geo(GUN, new THREE.TorusGeometry(0.15, 0.024, 3, 10), 0, 0.88, 0.12, 0, 0.7, 0)
    k.beam(GUN, new THREE.Vector3(0, 0.62, 0.3), new THREE.Vector3(0, 0.86, 0.13), 0.05)
  }

  // 6. 双联炮：横梁炮架 + 两根短粗炮管 + 黄铜炮口箍
  k.box(GUN, 0.66, 0.12, 0.24, 0, 0.9, GUN_Z)
  for (const s of [-1, 1] as const) {
    k.cyl(GUN, 0.085, 0.07, 0.5, mobile ? 5 : 6, s * 0.25, GUN_Y, GUN_Z, 0, GUN_RX, 0)
    if (!mobile) k.cyl(BRASS, 0.1, 0.1, 0.07, 6, s * 0.25, GUN_Y + 0.42 * Math.cos(GUN_RX), GUN_Z + 0.42 * Math.sin(GUN_RX), 0, GUN_RX, 0, true)
  }

  // 7. 船尾细旗杆 + 阵营色三角旗（15 m 外认人）
  k.beam(GUN, new THREE.Vector3(0, 0.5, -0.8), new THREE.Vector3(0, 1.78, -0.84), 0.035)
  k.geo(PAINT, flagGeo(), 0, 1.72, -0.84)

  return b.build()!
}

/** 三角旗（竖在 yz 平面，旗尖朝船尾 -z，双面）。 */
function flagGeo(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  const v = [0, 0, 0, 0, -0.3, 0, 0, -0.15, -0.22]
  g.setAttribute('position', new THREE.Float32BufferAttribute([...v, v[0]!, v[1]!, v[2]!, v[6]!, v[7]!, v[8]!, v[3]!, v[4]!, v[5]!], 3))
  g.computeVertexNormals()
  return g
}

/**
 * 单艘战船发光件（纯白顶点色 × instanceColor 光色）：只留炮口两圈 + 尾旗顶灯 + 仪表一条，不铺满船发光条。
 */
export function buildGlowGeometry(mobile: boolean): THREE.BufferGeometry {
  const b = new Bucket()
  const k = new Kit(b)
  const W = 0xffffff
  for (const s of [-1, 1] as const) {
    k.cyl(W, 0.074, 0.07, 0.04, mobile ? 4 : 6, s * 0.25, GUN_Y + 0.49 * Math.cos(GUN_RX), GUN_Z + 0.49 * Math.sin(GUN_RX), 0, GUN_RX, 0, true)
  }
  k.ball(W, 0.06, 0, 1.8, -0.84, mobile ? 5 : 6, 4)
  if (!mobile) k.box(W, 0.2, 0.03, 0.03, 0, 0.8, 0.3)
  return b.build()!
}

export function createLaserFleetMesh(tier: MldTier, toon?: ModCtx['toon']): LaserFleetMesh {
  const mobile = tier === 'mobile'
  const count = LASER_FLEET[tier]
  const hullGeo = buildHullGeometry(mobile)
  const glowGeo = buildGlowGeometry(mobile)

  // 接入全园 MldToon（与 ringtoss / karts 同源），告别塑料高光，融进南太平洋明暗！
  const ownedHullMat = !toon
  const hullMat: THREE.Material = toon
    ? toon.slot('toon', hullGeo)
    : new THREE.MeshLambertMaterial({ name: 'pacific-laser-fleet-hull', vertexColors: true })
  const glowMat = new THREE.MeshBasicMaterial({
    name: 'pacific-laser-fleet-glow',
    vertexColors: true,
    toneMapped: false,
  })

  const hullMesh = new THREE.InstancedMesh(hullGeo, hullMat, count)
  hullMesh.name = 'pacific.laser-fleet-hull'
  hullMesh.castShadow = false
  hullMesh.receiveShadow = false
  hullMesh.frustumCulled = false

  const glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, count)
  glowMesh.name = 'pacific.laser-fleet-glow'
  glowMesh.castShadow = false
  glowMesh.receiveShadow = false
  glowMesh.frustumCulled = false

  const group = new THREE.Group()
  group.name = 'pacific.laser-fleet'
  group.add(hullMesh, glowMesh)

  const triPerBoat =
    Math.round(hullGeo.attributes.position.count / 3) +
    Math.round(glowGeo.attributes.position.count / 3)

  const mat = new THREE.Matrix4()
  const tmp1 = new THREE.Matrix4()
  const col = new THREE.Color()
  const white = new THREE.Color(0xffffff)
  const boostCol = new THREE.Color(0x54fff0)
  const goldCol = new THREE.Color(0xffe066)

  // 初始化所有实例色与位姿
  for (let i = 0; i < count; i++) {
    hullMesh.setMatrixAt(i, mat)
    glowMesh.setMatrixAt(i, mat)
    hullMesh.setColorAt(i, col.setHex(NPC_HULLS[i % NPC_HULLS.length]!))
    glowMesh.setColorAt(i, col.setHex(NPC_GLOWS[i % NPC_GLOWS.length]!))
  }
  hullMesh.instanceMatrix.needsUpdate = true
  glowMesh.instanceMatrix.needsUpdate = true
  if (hullMesh.instanceColor) hullMesh.instanceColor.needsUpdate = true
  if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true

  /** 回退推算非对战期位姿（当单测或桥未注册时仍能准确落位）。 */
  const fallbackPose = (t: number, i: number, px: number, pz: number, out: THREE.Matrix4) => {
    if (i < LASER_CAPACITY) {
      const a = berthAngle(i)
      const yaw = a + Math.PI / 2
      out.makeRotationY(yaw)
      out.setPosition(px + Math.sin(a) * LASER_RADIUS, WATER_Y + 0.05, pz + Math.cos(a) * LASER_RADIUS)
    } else {
      const g = bgBoatAt(t, i, count, 0)
      out.makeRotationY(g.yaw)
      out.multiply(tmp1.makeRotationX(0.018 * Math.sin(t + i)))
      out.setPosition(px + g.x, WATER_Y + 0.05 + 0.025 * Math.sin(2 * t + i), pz + g.z)
    }
  }

  return {
    group,
    hullMesh,
    glowMesh,
    count,
    tri: triPerBoat * count,
    update({ t, night, battle, poolX, poolZ, playerSlot, playerSkin }) {
      const skin = skinById(playerSkin)
      const glowGain = 0.78 + 0.72 * night

      for (let i = 0; i < count; i++) {
        let hitFlash = 0
        let recoil = 0
        let boosting = false
        let charged = false

        if (battle && i < LASER_CAPACITY) {
          const b = battle.boats[i]!
          hitFlash = b.hitFlash
          recoil = b.recoil
          boosting = b.boostT > 0
          charged = b.charge >= 100
        }

        // 单一真源位姿：优先走 laserRigBridge.pose（含对战期间自动回调 laserHelm.pose），保证覆壳/原船/座位/第一人称相机比特级同源！
        if (laserRigBridge.pose) {
          laserRigBridge.pose(t, i, mat)
        } else if (!laserHelm.pose?.(i, mat)) {
          fallbackPose(t, i, poolX, poolZ, mat)
        }

        hullMesh.setMatrixAt(i, mat)
        // 发光层与船体严格共用同一矩阵（不做平移/拉伸避免炮口环与尾焰脱离船体），后坐/冲刺只做能量色高亮脉冲
        glowMesh.setMatrixAt(i, mat)

        const isPlayer = i === playerSlot && playerSlot >= 0
        // 停泊展示期默认把 0 号泊位也染成玩家已装备涂装，让游客在岸边切换皮肤时立刻看到实船变色！
        const showSkin = isPlayer || (!battle && i === 0)
        const baseHullHex = showSkin ? skin.palette.hull : NPC_HULLS[i % NPC_HULLS.length]!
        const baseGlowHex = showSkin ? skin.palette.glow : NPC_GLOWS[i % NPC_GLOWS.length]!

        col.setHex(baseHullHex)
        // 夜场给鎏金舰队补一抹微弱暖金环境提亮，避免停泊战船在星空下黑成纯剪影
        if (night > 0.05) col.lerp(goldCol, night * (showSkin ? 0.24 : 0.14))
        if (hitFlash > 0.02) col.lerp(white, hitFlash * 0.78)
        hullMesh.setColorAt(i, col)

        col.setHex(baseGlowHex)
        if (boosting) col.lerp(boostCol, 0.72)
        if (recoil > 0.05) col.lerp(white, recoil * 0.55)
        else if (charged) {
          const pulse = 0.5 + 0.5 * Math.sin(t * 9.0)
          col.lerp(goldCol, 0.45 + 0.45 * pulse)
        }
        if (hitFlash > 0.02) col.lerp(white, hitFlash)
        col.multiplyScalar(glowGain + (boosting ? 0.55 : charged ? 0.35 : 0))
        glowMesh.setColorAt(i, col)
      }

      hullMesh.instanceMatrix.needsUpdate = true
      glowMesh.instanceMatrix.needsUpdate = true
      if (hullMesh.instanceColor) hullMesh.instanceColor.needsUpdate = true
      if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true
    },
    dispose() {
      hullGeo.dispose()
      glowGeo.dispose()
      if (ownedHullMat) hullMat.dispose()
      glowMat.dispose()
      hullMesh.dispose()
      glowMesh.dispose()
    },
  }
}
