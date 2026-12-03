/** 当前登录身份（IDOK-835）。
 *  Sentry 与自建遥测共用这一份，避免两处各存一套、登出后还残留。
 *  设备指纹由私有覆盖层（反作弊）注入，公开仓库里没有指纹算法。 */
export type Identity = { uid?: string; nickname?: string; fp?: string }

let current: Identity | null = null

export function setIdentity(next: Identity | null) {
  current = next && (next.uid || next.nickname || next.fp) ? { ...next } : null
}

/** 只补一个字段（例如私有层在登录前就算出了设备指纹）。 */
export function patchIdentity(patch: Identity) {
  current = { ...(current ?? {}), ...patch }
}

export function getIdentity(): Identity | null {
  return current
}

/** Sentry tag 只能是 string，空值不占 tag 位。 */
export function identityTags(): Record<string, string> {
  const out: Record<string, string> = {}
  if (!current) return out
  if (current.uid) out.uid = current.uid
  if (current.nickname) out.nick = current.nickname
  if (current.fp) out.device_fp = current.fp
  return out
}
