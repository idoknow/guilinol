import {look} from '../look/config'

/** A deck underside lower than this above the feet is the walked deck itself rising ahead, not a bridge overhead. */
export const ROOF_HEADROOM = 1.8

/**
 * Underside of a bridge deck over the feet that the third-person camera must stay under, or Infinity.
 * IDOK-1214: a deck is a roof only with head room under it. Up an arched or ramped deck (观漪桥) the same deck rises
 * behind the car more than .55 m within the camera arm; its "underside" then lay below the feet and pushed the chase
 * camera under the deck and into the bank. The connectivity audit (category H) runs the same rule.
 */
export function deckRoof(deck: {y: number; thin?: boolean} | null, footY: number, headroom = ROOF_HEADROOM) {
  if (!deck || footY >= deck.y - 0.55) return Infinity
  const underside = deck.y - (deck.thin ? 0.6 : look.bridgeDepth)
  return underside > footY + headroom ? underside : Infinity
}
