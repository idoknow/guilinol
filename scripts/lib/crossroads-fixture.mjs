// Shared crossroads fixture for traffic-core scenario tests (test-traffic-rules, test-ped-rules).
// Crossroads at (0,0) with four 200 m arms; x east, z south; lanes are offset to the right of travel.
import {buildNetwork} from '../../lib/traffic-core/vehicles.mjs'

export const ARMS = {
  W: [2, -200, 0],
  E: [3, 200, 0],
  N: [4, 0, -200],
  S: [5, 0, 200],
}
export const AXIS = {W: 'ew', E: 'ew', N: 'ns', S: 'ns'}

/** Crossroads at (0,0); `lanes` per direction; returns the network and lookup helpers. */
export function crossroads({
  lanes = 1,
  cls = {ew: 'tertiary', ns: 'tertiary'},
  signal = true,
  crosswalks = true,
  stopBack = 10,
} = {}) {
  const nodes = [{id: 1, x: 0, z: 0}]
  const raw = []
  let id = 100
  const inbound = {},
    outbound = {}
  for (const [arm, [nid, x, z]] of Object.entries(ARMS)) {
    nodes.push({id: nid, x, z})
    inbound[arm] = []
    outbound[arm] = []
    for (let i = 0; i < lanes; i++) {
      const common = {
        offset: 1.5 + 3 * i,
        width: 3,
        kind: 'motor',
        limit: 50,
        cls: cls[AXIS[arm]],
      }
      const a = {id: id++, from: nid, to: 1, ...common}
      const b = {id: id++, from: 1, to: nid, ...common}
      raw.push(a, b)
      inbound[arm].push(a)
      outbound[arm].push(b)
    }
  }
  const dir = arm => {
    const [, x, z] = ARMS[arm]
    const l = Math.hypot(x, z)
    return [x / l, z / l]
  }
  const approaches = []
  for (const arm of Object.keys(ARMS)) {
    const [ix, iz] = dir(arm).map(v => -v)
    const flat = []
    for (const exitArm of Object.keys(ARMS)) {
      const [ox, oz] = dir(exitArm)
      const cross = ix * oz - iz * ox,
        dot = ix * ox + iz * oz
      const move = exitArm === arm ? 1 : dot > 0.7 ? 2 : cross > 0 ? 3 : 0
      inbound[arm].forEach((_lane, idx) => {
        const allowed = lanes === 1 ? 'LUSR' : idx === 0 ? 'LUS' : idx === lanes - 1 ? 'SR' : 'S'
        if (!allowed.includes('LUSR'[move])) return
        const exits = outbound[exitArm]
        const exit =
          move === 0 || move === 1
            ? exits[0]
            : move === 3
              ? exits[exits.length - 1]
              : exits[Math.min(idx, exits.length - 1)]
        flat.push(exit.id, move + 4 * idx)
      })
    }
    approaches.push([inbound[arm].map(l => l.id), 200 - stopBack, flat])
  }
  const cws = []
  if (crosswalks)
    for (const arm of Object.keys(ARMS)) {
      const [dx, dz] = dir(arm)
      const qx = dx * 6,
        qz = dz * 6
      const h = lanes * 3 + 1
      cws.push({
        a: [qx + dz * h, qz - dx * h],
        b: [qx - dz * h, qz + dx * h],
      })
    }
  const junction = {id: 1, r: 2, a: approaches, crosswalks: cws}
  if (signal) junction.signal = 1
  const net = buildNetwork({nodes, lanes: raw, junctions: [junction]})
  const axisOf = new Map()
  for (const arm of Object.keys(ARMS)) for (const lane of inbound[arm]) axisOf.set(lane.id, AXIS[arm])
  return {
    net,
    in: (arm, i = 0) => inbound[arm][i].id,
    out: arm => net.linkByKey.get(`1>${ARMS[arm][0]}`),
    axisOf,
    crosswalk: arm => cws[Object.keys(ARMS).indexOf(arm)],
    junction,
    raw,
    nodes,
  }
}

