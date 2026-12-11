/** Legacy PoseWire field order. Do not reorder: the binary indexes are protocol. */
export const POSE_FIELDS = Object.freeze('id x y z yaw v foot bike bx bz byaw vk vp vl vo vid vh vs kd hb hx hz hyaw mv cr gr dn pn wl hp sc sb sp br ss sd sr bu em es'.split(' '))

const finite = (value, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const text = (value, fallback = '') => typeof value === 'string' ? value : fallback
const integer = (value, fallback = 0) => Number.isSafeInteger(value) ? value : fallback
const bool = (value, fallback = false) => typeof value === 'boolean' ? value : fallback

function requiredPosition(state, prefix = '') {
  const source = prefix ? state[prefix] : state
  if (!source || !['x', 'y', 'z'].every(key => finite(source[key], NaN) === source[key])) {
    throw new TypeError(`invalidPose: ${prefix || 'actor'} position must be finite`)
  }
  return source
}

/**
 * Convert the authoritative driver state to the existing renderer/PoseWire segment.
 * Actor seat coordinates and vehicle-body coordinates stay independent; this function
 * never invents a second vehicle or accepts an alternate client pose.
 */
export function poseView(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new TypeError('invalidPose: state is required')
  const actor = requiredPosition(state)
  const mode = text(state.mode, 'foot')
  const hasVehicle = mode !== 'foot'
  const vehicle = hasVehicle ? requiredPosition(state, 'vehicle') : actor
  const yaw = finite(actor.yaw)
  const vehicleYaw = finite(vehicle.yaw, yaw)
  const kind = text(state.profileKind, mode === 'boat' ? 'rowboat' : mode)
  const vehicleKind = mode === 'car' || mode === 'bike' || mode === 'bicycle' ? mode : mode === 'boat' ? kind : ''
  const sharedVehicleId = text(state.sharedVehicleId)
  const busCode = text(state.busCode)
  const grounded = bool(state.grounded, mode === 'foot')
  const pose = {
    id: text(state.id, text(state.actorId)),
    x: actor.x,
    y: actor.y,
    z: actor.z,
    yaw,
    v: Math.max(0, finite(state.v)),
    foot: mode === 'foot',
    bike: mode === 'bike' || mode === 'bicycle' ? mode : mode === 'aircraft' ? 'heli' : '',
    bx: vehicle.x,
    bz: vehicle.z,
    byaw: vehicleYaw,
    vk: vehicleKind,
    vp: integer(state.paint),
    vl: finite(vehicle.roll),
    vo: hasVehicle ? vehicle.y - actor.y : 0,
    vid: text(state.parkingId, text(state.vehicleId).startsWith('spot:') ? state.vehicleId : ''),
    vh: sharedVehicleId,
    vs: sharedVehicleId || busCode ? integer(state.seat) : 0,
    kd: integer(state.knockedDown),
    hb: finite(state.heliBody?.x ?? state.hb?.x ?? state.hb),
    hx: finite(state.heliBody?.x ?? state.hx),
    hz: finite(state.heliBody?.z ?? state.hz),
    hyaw: finite(state.heliBody?.yaw ?? state.hyaw),
    mv: integer(state.moving, Math.abs(finite(state.v)) > 0.05 ? 1 : 0),
    cr: integer(state.crouching),
    gr: grounded ? 1 : 0,
    dn: integer(state.down),
    pn: integer(state.punching),
    wl: integer(state.waterLevel),
    hp: finite(state.health, 100),
    sc: finite(state.smoke?.count ?? state.sc),
    sb: finite(state.smoke?.boost ?? state.sb),
    sp: finite(state.smoke?.phase ?? state.sp),
    br: finite(state.breath ?? state.br),
    ss: finite(state.swim?.stroke ?? state.ss),
    sd: finite(state.swim?.dive ?? state.sd),
    sr: finite(state.swim?.roll ?? state.sr),
    bu: busCode,
    em: integer(state.emote),
    es: integer(state.emoteSeq),
  }
  if (!pose.id) throw new TypeError('invalidPose: id is required')
  // Keep this assertion next to the table so an accidental extra render field cannot
  // silently become a different wire protocol. Non-finite optional values are canonicalized.
  if (Object.keys(pose).length !== POSE_FIELDS.length || !POSE_FIELDS.every((key, i) => Object.keys(pose)[i] === key)) {
    throw new Error('poseView field table mismatch')
  }
  return pose
}
