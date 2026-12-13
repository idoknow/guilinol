/**
 * 出摊选点（docs/stall.md「选点」）：三轮车停的地方和顾客站的那一侧都要合法。
 * 不许摆：机动车道、水面、桥面、学校安静区（含缓冲）、十字街禁行人核心、三轮车行门前。
 * 返回第一条不合法的理由，给 toast 用。
 */
import {isPointInQuietZone} from '../../game/quiet-zones'
import {isInShizijieNoPedZone} from '../../shizijie-zone'
import {inRentalFrontage} from '../rental/site'

export interface SpotDeps {
  /** 地表种类（`stream.surfaceAt`）：0 车行道、1 人行道、4 绿化、5 非机动车道、6 广场；没加载返回 undefined。 */
  surfaceAt(x: number, z: number): readonly number[] | undefined
  /** 水面高度（`stream.waterLevelAt`），没水 undefined。 */
  waterAt(x: number, z: number): number | undefined
  /** 桥 / 高架桥面（`sim.surface(x, z, 'deck')`）。 */
  onDeck(x: number, z: number, y: number): boolean
}

export type SpotVerdict = {ok: true} | {ok: false; why: string}

/**
 * `points`：车身中心、后斗、顾客站位几个世界坐标点（x, z），`y` 是车停的地面高度。
 */
export function checkSpot(deps: SpotDeps, points: readonly (readonly [number, number])[], y: number): SpotVerdict {
  for (const [x, z] of points) {
    if (isPointInQuietZone(x, z)) return {ok: false, why: '学校附近不能摆摊'}
    if (isInShizijieNoPedZone(x, z)) return {ok: false, why: '十字街核心区不让摆摊，往外挪挪'}
    if (inRentalFrontage(x, z)) return {ok: false, why: '别堵在车行门口，骑去人多的地方摆'}
  }
  for (const [x, z] of points) {
    const w = deps.waterAt(x, z)
    if (w != null && w > y - 0.3) return {ok: false, why: '这里挨着水，换个地方'}
    if (deps.onDeck(x, z, y)) return {ok: false, why: '桥上不能摆摊'}
  }
  const [cx, cz] = points[0] ?? [0, 0]
  const kinds = deps.surfaceAt(cx, cz)
  if (kinds?.includes(0) && !kinds.includes(1) && !kinds.includes(6))
    return {ok: false, why: '停在机动车道上了，靠边停到人行道或路边'}
  for (const [x, z] of points.slice(1)) {
    const k = deps.surfaceAt(x, z)
    if (k?.includes(0) && !k.includes(1) && !k.includes(6))
      return {ok: false, why: '顾客那边是车道，掉个头让摊位朝人行道'}
  }
  return {ok: true}
}
