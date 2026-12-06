// Shopfronts on sloping ground: which storey of a shop building meets the street, per bay of each facade.
// Shared by the wall mesh (buildings.ts) and the offline bake (scripts/city-upgrade/ground-storefronts.ts),
// so the painted shopfront and the sign above it always use the same storey.

/** Packed walls start 3 m under the base; shop walls map [0..1] to the shop storey and 1 unit to each 3.1 m above. */
export const SKIRT=3, SHOP=3.8, STOREY=3.1
/** A shop storey lower than this has no headroom under its sign. */
const MIN_SHOP=2.6, MAX_SHOP=4.2, TALL_SHOP=3.2
/** The fascia hangs this far down from the top of the shop storey (2.58 m above a level street). */
const FASCIA_DROP=.42
/** Bay offset, in dm, for "no shopfront on this bay". */
export const NO_SHOP=999

export interface StorefrontBand {
  /** Street level, relative to the building base. */
  street:number
  /** Top of the painted shopfront. */
  shopTop:number
  /** Floor line the ordinary storeys continue from. */
  floorLine:number
  /** Underside of the sign. */
  fasciaBottom:number
}

/** vFloor of an ordinary (level) shop wall at `height` above its base, as the packed quad interpolates it. */
export function levelFloor(height:number,wallHeight:number){
  const low=-SKIRT/SHOP, top=wallHeight<=SHOP?wallHeight/SHOP:1+(wallHeight-SHOP)/STOREY
  return low+(height+SKIRT)*(top-low)/(wallHeight+SKIRT)
}

/** Height of floor line `n` (1 = top of the level shop storey) on an ordinary shop wall. */
export function floorLine(n:number,wallHeight:number){
  const slope=levelFloor(1,wallHeight)-levelFloor(0,wallHeight)
  return (n-levelFloor(0,wallHeight))/slope
}

/** The storey that meets a street `street` metres above the base, or null when the wall has no room for a shop. */
export function storefrontBand(street:number,wallHeight:number):StorefrontBand|null{
  const n=Math.ceil(levelFloor(street+MIN_SHOP,wallHeight)-1e-9)
  const line=floorLine(n,wallHeight)
  if(line>wallHeight+1e-6)return null
  const height=line-street, shopTop=height>MAX_SHOP?street+TALL_SHOP:line
  return {street,shopTop,floorLine:line,fasciaBottom:shopTop-FASCIA_DROP}
}

/**
 * Snap a city-upgrade wall edge's facade U span to integer half-bays (3.0m) or full bays (6.0m for
 * wide curtain/balcony layers L04/L07) so windows and ground shop doors never get sliced at corners.
 * Very short corner jogs (<1.8m) stay within [0..0.16] (solid masonry corner pier).
 */
export function edgeFacadeSpan(len:number,upper:number):number{
  if(len<1.8)return Math.min(len,0.16)
  const step=(upper===4||upper===7)?6.0:3.0
  return Math.max(1,Math.round(len/step))*step
}

export type FasciaTuple = readonly [number, number, number, number, number, number, number, number]

export interface MatchedFasciaBay {
  /** Viewer-left to viewer-right index (0, 1, 2, ...) matching shader bayIdx = floor(vFacade / 3.0) */
  index: number
  /** Full painted shopfront bay interval along edge s in [0..len] */
  bay0: number
  bay1: number
  /** Corner-safe interval strictly inset >= CORNER_INSET from wall ends for 3D awnings & shutter boxes */
  safe0: number
  safe1: number
  /** Real fascia board underside world Y */
  fasciaBot: number
  /** Fascia center projected along edge s */
  sCenter: number
  /** Fascia board width */
  width: number
}

export const SHOP_CORNER_INSET = 0.20

/**
 * Match real shard.fascias boards mounted on a specific wall edge and partition the edge into
 * 1:1 non-overlapping shop bays shared identically by buildings.ts (painted doors & night lighting)
 * and facade-details.ts (3D roller shutter boxes, side tracks, awnings & pier lightboxes).
 */
export function matchEdgeFascias(
  x: number,
  z: number,
  ex: number,
  ez: number,
  len: number,
  nx: number,
  nz: number,
  tileX: number,
  tileZ: number,
  baseY: number,
  level: number,
  fascias: readonly FasciaTuple[] | undefined,
): MatchedFasciaBay[] {
  if (!fascias?.length || len < 1.8) return []
  const dx = (ex - x) / len
  const dz = (ez - z) / len
  const wx0 = tileX + x
  const wz0 = tileZ + z
  const flipU = (ex - x) * nz - (ez - z) * nx < 0

  const hits: { s: number; w: number; fBot: number }[] = []
  for (let i = 0; i < fascias.length; i++) {
    const f = fascias[i]
    const fx = f[0], fy = f[1], fz = f[2], fyaw = f[3], fw = f[4], fh = f[5]
    if (fy < baseY - 3.5 || fy > level + 1.5) continue
    const fnx = Math.sin(fyaw), fnz = Math.cos(fyaw)
    if (fnx * nx + fnz * nz < 0.72) continue
    const perp = (fx - wx0) * nx + (fz - wz0) * nz
    if (perp < -0.50 || perp > 0.85) continue
    const s = (fx - wx0) * dx + (fz - wz0) * dz
    if (s < -0.25 || s > len + 0.25) continue
    hits.push({ s, w: fw, fBot: fy - fh * 0.5 })
  }
  if (!hits.length) return []

  hits.sort((a, b) => a.s - b.s)
  // Deduplicate overlapping stacked boards at virtually identical horizontal center
  const uniq: { s: number; w: number; fBot: number }[] = []
  for (const h of hits) {
    const prev = uniq[uniq.length - 1]
    if (prev && Math.abs(h.s - prev.s) < 0.55) {
      prev.fBot = Math.min(prev.fBot, h.fBot)
      prev.w = Math.max(prev.w, h.w)
    } else {
      uniq.push({ ...h })
    }
  }

  const bays0 = uniq.map(h => Math.max(0, h.s - h.w * 0.5))
  const bays1 = uniq.map(h => Math.min(len, h.s + h.w * 0.5))

  // Seamlessly join narrow pier gaps (<=0.65m) or resolve slight overlaps between adjacent fascias
  for (let i = 0; i + 1 < uniq.length; i++) {
    const gap = bays0[i + 1] - bays1[i]
    if (gap <= 0.65) {
      const mid = (bays1[i] + bays0[i + 1]) * 0.5
      bays1[i] = mid
      bays0[i + 1] = mid
    }
  }
  // Snap tiny edge-corner margins (<=0.35m) cleanly to corner for wall painting (3D safe0/safe1 stay inset!)
  if (bays0[0] <= 0.35) bays0[0] = 0
  if (len - bays1[bays1.length - 1] <= 0.35) bays1[bays1.length - 1] = len

  const n = uniq.length
  const out: MatchedFasciaBay[] = []
  for (let i = 0; i < n; i++) {
    const b0 = bays0[i], b1 = bays1[i]
    if (b1 - b0 < 1.0) continue
    out.push({
      index: flipU ? n - 1 - i : i,
      bay0: b0,
      bay1: b1,
      safe0: Math.max(SHOP_CORNER_INSET, b0),
      safe1: Math.min(len - SHOP_CORNER_INSET, b1),
      fasciaBot: uniq[i].fBot,
      sCenter: uniq[i].s,
      width: uniq[i].w,
    })
  }
  return out
}
