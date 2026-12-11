/**
 * 高空飞翔 · 俯瞰认景（12-10）：升到高处后，镜头正前方扫过园里的大设施，就在它头顶标一块名牌、记一处「认出」。
 *
 * - 候选只取离塔 ≤ 160 m、50 m 高处看得清的大件（远了流式未必载入，名牌会飘在空地上）；坐标取 MLD_SITES（规划系）。
 * - 判定：投影在画面中央竖带（|ndc.x| < CONE_X、|ndc.y| < CONE_Y、在镜头前）停留 ≥ DWELL_S 即认出；转一圈 6.6 s，中央带扫过一处约 0.5 s。
 * - 同一时刻只标一块名牌（最靠画面中央的那处），已认出的扫过也照样标（导览），只是不再计数。
 * 纯逻辑：投影由调用方给（project 回调），Node 单测直接调。
 */
import type {MLD_SITES} from '../../../contract.ts'

export interface FlySight {
  readonly key: keyof typeof MLD_SITES
  readonly name: string
  /** 名牌离地高（m）：大约设施顶。 */
  readonly h: number
}

/** 认景候选（按离塔由近到远）。 */
export const FLY_SIGHTS: readonly FlySight[] = [
  {key: 'pirateShip', name: '海盗船', h: 14},
  {key: 'surfRock', name: '飞艇冲浪', h: 10},
  {key: 'joyTheatre', name: '欢乐剧场', h: 11},
  {key: 'screamSwing', name: '惊声尖叫', h: 24},
  {key: 'hongtianlei', name: '轰天雷', h: 30},
  {key: 'bungee', name: '蹦极跳', h: 30},
  {key: 'dreamCastle', name: '梦幻城堡', h: 18},
  {key: 'kart', name: 'D式漂移', h: 4},
  {key: 'coasterStation', name: '破浪过山车', h: 16},
  {key: 'magicCastle', name: '魔术城堡', h: 15},
  {key: 'carousel', name: '旋转木马', h: 9},
]

export const SIGHT_CONE_X = 0.3
export const SIGHT_CONE_Y = 0.8
export const SIGHT_DWELL_S = 0.3

/** 投影结果：ndc x / y（−1..1），front = 在镜头前。 */
export interface SightNdc {
  x: number
  y: number
  front: boolean
}

export interface SightSpotter {
  /** 已认出几处 / 共几处。 */
  readonly found: number
  readonly total: number
  /**
   * 推进一帧：active = 够高、第一视角在看；project(i, out) 把第 i 处名牌点投到 ndc。
   * 返回本帧要标名牌的那处下标（−1 = 不标）与是否刚认出。
   */
  step(
    dt: number,
    active: boolean,
    project: (i: number, out: SightNdc) => void,
  ): {readonly show: number; readonly fresh: boolean}
  reset(): void
}

export function createSightSpotter(list: readonly FlySight[] = FLY_SIGHTS): SightSpotter {
  const seen = new Uint8Array(list.length)
  const dwell = new Float32Array(list.length)
  const ndc: SightNdc = {x: 0, y: 0, front: false}
  let found = 0
  const res = {show: -1, fresh: false}
  return {
    get found() {
      return found
    },
    total: list.length,
    step(dt, active, project) {
      res.show = -1
      res.fresh = false
      if (!active) {
        dwell.fill(0)
        return res
      }
      let best = Infinity
      for (let i = 0; i < list.length; i++) {
        project(i, ndc)
        const inCone = ndc.front && Math.abs(ndc.x) < SIGHT_CONE_X && Math.abs(ndc.y) < SIGHT_CONE_Y
        if (!inCone) {
          dwell[i] = 0
          continue
        }
        dwell[i] += dt
        if (dwell[i]! < SIGHT_DWELL_S) continue
        const c = Math.abs(ndc.x)
        if (c < best) {
          best = c
          res.show = i
        }
        if (!seen[i]) {
          seen[i] = 1
          found++
          res.fresh = true
        }
      }
      return res
    },
    reset() {
      seen.fill(0)
      dwell.fill(0)
      found = 0
    },
  }
}
